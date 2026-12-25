/**
 * A table setting on the Configuration card (NTP servers and keys, syslog servers, AAA servers, SNMP users …): one row per
 * entry, the columns a row must have in sight and its rare ones (`advanced`) behind the row's Options, whose line says in a
 * few words what is set there ("TLS · port 6514"). Every change hands the whole list on (`commit`); a refusal stands at its
 * row and nothing is written. A new row is a draft of the card until its required columns are filled. A row that holds only
 * its plain column is written back as plain text (`checkValue` does that).
 *
 * DOM only. Model text reaches the page as text nodes and control values; a secret column shows its reference, and the
 * Options line only says that there is one.
 */
import { Lookup, SYSLOG_PORTS, SettingDef, SettingRow, SettingValue, TableColumn, ValueProblem, checkValue } from '../model/settings-catalog';
import { isSecretRef } from '../model/secret-ref';
import { el } from './dom';

/** What a card remembers of its folds and drafts over a redraw. */
export interface CardFolds {
  /** the open More… folds, by group */
  more: string[];
  /** the rows whose Options are open: "<setting> <index>" */
  rows: string[];
  /** a row being added, by setting: what its columns hold so far (nothing written) */
  drafts: Map<string, Map<string, string>>;
}

export const newFolds = (): CardFolds => ({ more: [], rows: [], drafts: new Map() });

export interface SettingsTableHost {
  doc: Document;
  readOnly: string;
  folds: CardFolds;
  look: Lookup;
  /** the messages of the setting's problems: a row that one names has its Options open */
  problems: readonly string[];
  /** the value comes from a profile: a change writes the device's own list */
  inherited: boolean;
  /** the key of a control, unique on the page */
  key(part: string): string;
  /** hand a checked value on (undefined: no row is left) */
  commit(value: SettingValue | undefined, focus: string): void;
  /** redraw the card (nothing was written) and focus a control by its key */
  redraw(focus: string): void;
}

type TableType = Extract<SettingDef['type'], { kind: 'table' }>;

const LABELS: { readonly [id: string]: string } = {
  id: 'Number', nts: 'NTS', ca: 'Trusted CA', peer_name: 'Certificate name', fast_start: 'Fast start', auth: 'Authentication', auth_key: 'Authentication key',
  priv: 'Encryption', priv_key: 'Encryption key',
};
/** A column's name in the form. */
export const columnLabel = (id: string): string => LABELS[id] || (id.charAt(0).toUpperCase() + id.slice(1)).replace(/_/g, ' ');

const WORDS: { readonly [v: string]: string } = { udp: 'UDP', tcp: 'TCP', tls: 'TLS', radius: 'RADIUS', tacacs: 'TACACS+' };
const word = (v: string): string => WORDS[v] || v;

/** What the Options of a row hold, in a few words; a secret only by its column's name. */
export function optionsText(columns: readonly TableColumn[], row: ReadonlyMap<string, unknown>): string {
  const out: string[] = [];
  for (const c of columns) {
    const v = row.get(c.id);
    if (!c.advanced || v === undefined || v === '') continue;
    if (c.type === 'bool') out.push(v === true ? columnLabel(c.id) : `${columnLabel(c.id)}: no`);
    else if (c.type === 'secret') out.push(columnLabel(c.id));
    else if (c.type === 'enum' && c.id === 'transport') out.push(word(String(v)));
    else out.push(`${columnLabel(c.id).toLowerCase()} ${word(String(v))}`);
  }
  return out.join(' · ');
}

/** The rows of a value: a plain entry as a row of its plain column. */
function rowsOf(t: TableType, v: SettingValue | undefined): SettingRow[] {
  if (!Array.isArray(v)) return [];
  return (v as unknown[]).map((x) => (x instanceof Map ? new Map(x as SettingRow) : (new Map([[t.plain || t.columns[0].id, String(x)]]) as SettingRow)));
}

/** Do the TLS columns apply to a row? They show with TLS, and while they are written. */
const tlsOnly = (id: string): boolean => id === 'ca' || id === 'peer_name';

export function settingsTable(h: SettingsTableHost, s: SettingDef, id: string, value: SettingValue | undefined): HTMLElement {
  const d = h.doc;
  const t = s.type as TableType;
  const ro = !!h.readOnly;
  const rows = rowsOf(t, value);
  const item = s.label.replace(/ies$/, 'y').replace(/s$/, '');
  const box = el(d, 'div', { class: 'cfg-table', id, role: 'group', 'aria-label': s.label });

  /** A checked list goes to the model; a refusal is shown at its row, or at the row that was changed. */
  const commit = (next: SettingRow[], at: number, errs: HTMLElement[], focus: string, done?: () => void): void => {
    errs.forEach((e) => (e.textContent = ''));
    if (!next.length) return h.commit(undefined, focus);
    const r = checkValue(s, next);
    const bad = r.problems.find((p: ValueProblem) => p.severity === 'error');
    if (!bad) {
      if (done) done();
      if (r.value !== undefined) h.commit(r.value, focus);
      return;
    }
    const e = errs[bad.at ? bad.at - 1 : at] || errs[at];
    let m = bad.message.replace(/^(?:entry|row) \d+: /, '');
    const c = t.columns.find((x) => m.indexOf(`${x.id}: `) === 0 || m.indexOf(`${x.id} is `) === 0);
    if (c) m = columnLabel(c.id) + m.slice(c.id.length);
    e.textContent = m;
  };

  const errs: HTMLElement[] = [];
  const list = el(d, 'ul', { class: 'cfg-trows' });

  const field = (c: TableColumn, k: number, row: ReadonlyMap<string, unknown>, set: (v: string | boolean, focus: string) => void, solo: boolean): HTMLElement => {
    const cid = `${id}-${k}-${c.id}`;
    const key = h.key(`${s.id} ${k} ${c.id}`);
    const name = `${columnLabel(c.id)} of ${item} ${k + 1}`;
    const attrs = { id: cid, 'data-cfg-key': key, 'data-cfg-col': c.id, 'aria-label': name, 'aria-describedby': `${id}-${k}-err${c.help ? ` ${cid}-help` : ''}` };
    const v = row.get(c.id);
    const help = c.help ? el(d, 'span', { class: 'cfg-colhelp muted small', id: `${cid}-help` }, [c.help]) : null;
    if (c.type === 'bool') {
      const cb = el(d, 'input', { ...attrs, type: 'checkbox' }) as HTMLInputElement;
      cb.checked = v === true;
      cb.disabled = ro;
      cb.addEventListener('change', () => set(cb.checked, key));
      return el(d, 'div', { class: 'cfg-col cfg-col-check' }, [el(d, 'label', { class: 'check', for: cid }, [cb, ` ${columnLabel(c.id)}`]), help]);
    }
    let ctl: HTMLInputElement | HTMLSelectElement;
    const keys = s.id === 'logging.ntp_servers' && c.id === 'key' ? ntpKeys(h.look) : null;
    if (c.type === 'enum' || keys) {
      const cur = v === undefined ? '' : String(v);
      // a weak value is kept where it is written, and not offered for a new choice
      const opts: Array<[string, string]> = keys
        ? keys.map((x) => [x.id, x.algorithm ? `${x.id} (${x.algorithm})` : x.id])
        : (c.values || []).filter((x) => x === cur || (c.discouraged || []).indexOf(x) < 0).map((x) => [x, (c.discouraged || []).indexOf(x) >= 0 ? `${x} (weak)` : word(x)]);
      if (keys && cur && !keys.some((x) => x.id === cur)) opts.push([cur, `${cur} (no such key)`]);
      ctl = el(d, 'select', attrs, [el(d, 'option', { value: '' }, [emptyText(s, c, row, h.look)]), ...opts.map(([o, text]) => el(d, 'option', { value: o }, [text]))]) as HTMLSelectElement;
      ctl.value = cur;
    } else {
      ctl = el(d, 'input', { ...attrs, type: 'text', autocomplete: 'off', spellcheck: 'false', class: c.type === 'secret' ? 'mono' : '', inputmode: c.type === 'number' ? 'numeric' : 'text', placeholder: placeholderOf(s, c, row) }) as HTMLInputElement;
      ctl.value = v === undefined ? '' : String(v);
    }
    ctl.disabled = ro;
    ctl.addEventListener('change', () => set(ctl.value.trim(), key));
    const kids: Array<HTMLElement | null> = [solo ? null : el(d, 'label', { class: 'cfg-collabel', for: cid }, [columnLabel(c.id)]), ctl, help];
    if (keys && !ro) {
      const add = el(d, 'button', { type: 'button', class: 'link cfg-newkey', 'data-cfg-newkey': '' }, ['+ NTP key']);
      add.addEventListener('click', () => {
        if (!h.folds.drafts.has('logging.ntp_keys')) h.folds.drafts.set('logging.ntp_keys', new Map());
        h.redraw(h.key(`logging.ntp_keys ${ntpKeys(h.look).length} id`));
      });
      kids.push(add);
    }
    return el(d, 'div', { class: `cfg-col${solo ? ' cfg-col-solo' : ''}` }, kids);
  };

  const remove = (k: number, label: string, off: string, go: () => void): HTMLButtonElement => {
    const b = el(d, 'button', { type: 'button', class: 'mini danger cfg-tdel', 'data-cfg-key': h.key(`${s.id} ${k} del`), title: off || label, 'aria-label': label }, ['×']) as HTMLButtonElement;
    b.disabled = ro || !!off;
    b.addEventListener('click', go);
    return b;
  };

  const main = t.columns.filter((c) => !c.advanced);
  const rare = t.columns.filter((c) => c.advanced);

  rows.forEach((row, k) => {
    const li = el(d, 'li', { class: 'cfg-trow', 'data-cfg-trow': String(k) });
    const err = el(d, 'div', { class: 'field-err cfg-terr', id: `${id}-${k}-err`, role: 'status' });
    errs.push(err);
    const set = (c: TableColumn) => (v: string | boolean, focus: string): void => {
      const next = rows.map((r) => new Map(r) as SettingRow);
      if (v === '' || v === false) next[k].delete(c.id);
      else next[k].set(c.id, c.type === 'number' && typeof v === 'string' && /^\d{1,10}$/.test(v) ? Number(v) : v);
      commit(next, k, errs, focus);
    };
    const line = el(d, 'div', { class: 'cfg-tmain' }, main.map((c) => field(c, k, row, set(c), main.length === 1)));
    const first = String(row.get(main[0].id) === undefined || main[0].type === 'secret' ? k + 1 : row.get(main[0].id));
    line.appendChild(remove(k, `Remove ${item} ${first}`, h.inherited && rows.length === 1 ? 'From a profile: remove it there' : '', () => {
      h.folds.rows = h.folds.rows.filter((x) => x.indexOf(`${s.id} `) !== 0);
      commit(rows.filter((_r, i) => i !== k), Math.max(0, k - 1), errs, h.key(rows.length > 1 ? `${s.id} ${Math.min(k, rows.length - 2)} del` : `${s.id} add`));
    }));
    li.appendChild(line);
    if (rare.length) {
      const fold = `${s.id} ${k}`;
      const said = optionsText(rare, row);
      const named = String(row.get(main[0].id));
      const opts = el(d, 'details', { class: 'cfg-ropts', 'data-cfg-ropts': '' }, [
        el(d, 'summary', { 'aria-label': `Options of ${item} ${first}${said ? `: ${said}` : ''}`, 'data-cfg-key': h.key(`${fold} options`) }, ['Options', said ? el(d, 'span', { class: 'cfg-ropts-sum' }, [` · ${said}`]) : null]),
      ]) as HTMLDetailsElement;
      opts.open = h.folds.rows.indexOf(fold) >= 0 || h.problems.some((m) => m.split(/[\s,;:"()]+/).indexOf(named) >= 0);
      opts.addEventListener('toggle', () => {
        const at = h.folds.rows.indexOf(fold);
        if (opts.open && at < 0) h.folds.rows.push(fold);
        if (!opts.open && at >= 0) h.folds.rows.splice(at, 1);
      });
      const tls = row.get('transport') === 'tls';
      const inner = el(d, 'div', { class: 'cfg-ropts-body' });
      for (const c of rare) if (tls || !tlsOnly(c.id) || row.has(c.id)) inner.appendChild(field(c, k, row, set(c), false));
      opts.appendChild(inner);
      li.appendChild(opts);
    }
    li.appendChild(err);
    list.appendChild(li);
  });

  const draft = h.folds.drafts.get(s.id);
  if (draft) {
    const k = rows.length;
    const err = el(d, 'div', { class: 'field-err cfg-terr', id: `${id}-${k}-err`, role: 'status' });
    errs.push(err);
    const set = (c: TableColumn) => (v: string | boolean, focus: string): void => {
      // (a secret typed as text is refused and not kept)
      const literal = c.type === 'secret' && v !== '' && !isSecretRef(String(v));
      if (v === '' || literal) draft.delete(c.id);
      else draft.set(c.id, String(v));
      if (literal) {
        const r = checkValue({ type: { kind: 'secret' } }, v);
        err.textContent = r.problems.map((p) => p.message).join(' ');
        return;
      }
      if (main.some((x) => x.required && !draft.has(x.id))) return;
      const row: SettingRow = new Map();
      for (const x of main) {
        const y = draft.get(x.id);
        if (y !== undefined) row.set(x.id, x.type === 'number' && /^\d{1,10}$/.test(y) ? Number(y) : y);
      }
      commit(rows.concat([row]), k, errs, focus, () => h.folds.drafts.delete(s.id));
    };
    const line = el(d, 'div', { class: 'cfg-tmain' }, main.map((c) => field(c, k, draft, set(c), main.length === 1)));
    line.appendChild(remove(k, `Discard the new ${item}`, '', () => { h.folds.drafts.delete(s.id); h.redraw(h.key(`${s.id} add`)); }));
    list.appendChild(el(d, 'li', { class: 'cfg-trow cfg-tdraft', 'data-cfg-draft': '' }, [line, err]));
  }
  if (rows.length || draft) box.appendChild(list);

  const full = rows.length >= t.max;
  const add = el(d, 'button', { type: 'button', class: 'mini cfg-tadd', 'data-cfg-add': s.id, 'data-cfg-key': h.key(`${s.id} add`), title: full ? `At most ${t.max}` : `Add ${item}` }, [`+ ${item}`]) as HTMLButtonElement;
  add.disabled = ro || full || !!draft;
  add.addEventListener('click', () => {
    h.folds.drafts.set(s.id, new Map());
    h.redraw(h.key(`${s.id} ${rows.length} ${main[0].id}`));
  });
  box.appendChild(add);
  return box;
}

/** The NTP keys stated for a device: what a server's key can be. */
function ntpKeys(look: Lookup): Array<{ id: string; algorithm: string }> {
  const v = look('logging.ntp_keys');
  if (!Array.isArray(v)) return [];
  return (v as unknown[]).filter((x): x is SettingRow => x instanceof Map).map((r) => ({ id: String(r.get('id')), algorithm: String(r.get('algorithm') || '') }));
}

/** The NTP keys show once a server uses one, one exists or is being added, or the older single key is written. */
export function ntpKeysShown(look: Lookup, folds: CardFolds): boolean {
  const servers = look('logging.ntp_servers');
  return look('logging.ntp_keys') !== undefined || folds.drafts.has('logging.ntp_keys') || look('logging.ntp_key') !== undefined || (Array.isArray(servers) && (servers as unknown[]).some((x) => x instanceof Map && x.has('key')));
}

/** An empty choice, saying what holds then when the model knows. */
function emptyText(s: SettingDef, c: TableColumn, row: ReadonlyMap<string, unknown>, look: Lookup): string {
  if (c.required) return 'choose…';
  if (s.id === 'logging.syslog_servers' && c.id === 'severity') {
    const all = look('logging.syslog_severity');
    return all === undefined ? '(as Syslog severity: not stated)' : `(as Syslog severity: ${String(all)})`;
  }
  if (c.id === 'transport') return row.has('port') ? '(UDP)' : '(not stated)';
  return c.id === 'key' ? '(no key)' : '(not stated)';
}

function placeholderOf(s: SettingDef, c: TableColumn, row: ReadonlyMap<string, unknown>): string {
  if (c.type === 'secret') return 'a reference, e.g. vault:path';
  if (s.id === 'logging.syslog_servers' && c.id === 'port') return String(SYSLOG_PORTS[String(row.get('transport') || 'udp')] || SYSLOG_PORTS.udp);
  if (c.id === 'peer_name') return String(row.get('host') || '');
  if (c.type === 'number') return c.min !== undefined && c.max !== undefined ? `${c.min}–${c.max}` : '';
  return c.text === 'host' ? 'address or name' : '';
}
