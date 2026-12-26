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
import { Lookup, SYSLOG_PORTS, SecretForm, SettingDef, SettingRow, SettingValue, SourceService, TableColumn, ValueProblem, checkValue, hostRows, settingGroup, catalogSetting } from '../model/settings-catalog';
import { SourcePort, effectiveSource } from '../model/service-sources';
import { isSecretRef } from '../model/secret-ref';
import { el } from './dom';

/** What a card remembers of its folds and drafts over a redraw. */
export interface CardFolds {
  /** the open More… folds, by group */
  more: string[];
  /** the rows whose Options are open: "<setting> <index>" */
  rows: string[];
  /** the VRFs whose Options are open */
  vrfs: string[];
  /** a row being added, by setting: what its columns hold so far (nothing written) */
  drafts: Map<string, Map<string, string>>;
}

export const newFolds = (): CardFolds => ({ more: [], rows: [], vrfs: [], drafts: new Map() });

export interface SettingsTableHost {
  doc: Document;
  readOnly: string;
  folds: CardFolds;
  look: Lookup;
  /** the device's interfaces, to choose from (none on a profile's card: a name is typed) */
  ports: readonly SourcePort[];
  /** open a group's More… at the next redraw (a new row of a rare table is there) */
  openMore(group: string): void;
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
  priv: 'Encryption', priv_key: 'Encryption key', vrf: 'VRF', oid: 'Object identifier',
  vlans: 'VLANs', dscp: 'DSCP values',
};
/** A column's name in the form. */
export const columnLabel = (id: string): string => LABELS[id] || (id.charAt(0).toUpperCase() + id.slice(1)).replace(/_/g, ' ');

const WORDS: { readonly [v: string]: string } = { udp: 'UDP', tcp: 'TCP', tls: 'TLS', radius: 'RADIUS', tacacs: 'TACACS+', v2c: 'SNMPv2c', v3: 'SNMPv3', ssh: 'SSH', https: 'HTTPS', snmp: 'SNMP', ntp: 'NTP', syslog: 'Syslog', aaa: 'AAA servers' };
const word = (v: string): string => WORDS[v] || v;

const FORM_WORDS: { readonly [f in SecretForm]: string } = { plain: 'plain text', sha512: 'SHA-512 hash', scrypt: 'scrypt hash', pbkdf2: 'PBKDF2 hash', encrypted: 'as the configuration shows it' };
/** What a password reference resolves to, in words. */
export const secretFormText = (f: string): string => FORM_WORDS[f as SecretForm] || f;

/** What the Options of a row hold, in a few words; a secret only by its column's name. */
export function optionsText(columns: readonly TableColumn[], row: ReadonlyMap<string, unknown>): string {
  const out: string[] = [];
  for (const c of columns) {
    const v = row.get(c.id);
    if (!c.advanced || v === undefined || v === '') continue;
    if (c.type === 'bool') out.push(v === true ? columnLabel(c.id) : `${columnLabel(c.id)}: no`);
    else if (c.type === 'secret') out.push(columnLabel(c.id));
    else if (c.id === 'transport' || c.id === 'version') out.push(word(String(v)));
    else out.push(`${c.id === 'vrf' ? 'VRF' : columnLabel(c.id).toLowerCase()} ${word(String(v))}${c.id === 'timeout' ? ' s' : ''}`);
  }
  return out.join(' · ');
}

/** The rows of a value: a plain entry as a row of its plain column. */
function rowsOf(t: TableType, v: SettingValue | undefined): SettingRow[] {
  if (!Array.isArray(v)) return [];
  return (v as unknown[]).map((x) => (x instanceof Map ? new Map(x as SettingRow) : (new Map([[t.plain || t.columns[0].id, String(x)]]) as SettingRow)));
}

/** Does a rare column apply to a row? The TLS ones with TLS, a trap's user but with v2c; each while it is written. */
function applies(c: TableColumn, row: ReadonlyMap<string, unknown>, s: SettingDef, look: Lookup): boolean {
  if (row.has(c.id)) return true;
  if (c.id === 'ca' || c.id === 'peer_name') return row.get('transport') === 'tls';
  if (s.id === 'snmp.trap_receivers' && c.id === 'user') return (row.get('version') || look('snmp.version')) !== 'v2c';
  return true;
}

/** What a column's value can be when it names something else of the device: the choices, and the table a new one is added to. */
interface Named {
  options: Array<[string, string]>;
  /** what a written value is that none of them has */
  missing: string;
  add?: { setting: string; text: string };
}
function namedBy(s: SettingDef, c: TableColumn, look: Lookup, ports: readonly SourcePort[]): Named | null {
  const names = (id: string): Array<[string, string]> => Array.from(new Set(hostRows(look(id)).map((r) => String(r.get('name') || '')))).filter((n) => n).map((n) => [n, n]);
  if (s.id === 'logging.ntp_servers' && c.id === 'key') return { options: ntpKeys(look).map((x) => [x.id, x.algorithm ? `${x.id} (${x.algorithm})` : x.id]), missing: 'no such key', add: { setting: 'logging.ntp_keys', text: '+ NTP key' } };
  if (s.id === 'snmp.v3_users' && c.id === 'view') return { options: names('snmp.views'), missing: 'no such view', add: { setting: 'snmp.views', text: '+ SNMP view' } };
  if (s.id === 'snmp.trap_receivers' && c.id === 'user') return { options: names('snmp.v3_users'), missing: 'no such user' };
  if (!ports.length || (s.id !== 'management.sources' && s.id !== 'aaa.servers')) return null;
  if (c.id === 'interface') return { options: ports.map((p) => [p.id, p.vrf ? `${p.id} (VRF ${p.vrf})` : p.id]), missing: 'no such interface' };
  if (c.id === 'vrf') return { options: Array.from(new Set(ports.map((p) => p.vrf || ''))).filter((v) => v).sort().map((v) => [v, v]), missing: 'no interface is in it' };
  return null;
}

export function settingsTable(h: SettingsTableHost, s: SettingDef, id: string, value: SettingValue | undefined): HTMLElement {
  const d = h.doc;
  const t = s.type as TableType;
  const ro = !!h.readOnly;
  const rows = rowsOf(t, value);
  const item = s.id === 'management.sources' ? 'Service' : s.label.replace(/ies$/, 'y').replace(/(ss)es$|s$/, '$1');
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
    const attrs = { id: cid, 'data-cfg-key': key, 'data-cfg-col': c.id, 'aria-label': name, 'aria-describedby': `${id}-${k}-err${c.help && c.advanced ? ` ${cid}-help` : ''}`, ...(c.help && !c.advanced ? { title: c.help } : {}) };
    const v = row.get(c.id);
    // (a column in sight says it on hover: a line of help under it would pull the row apart)
    const help = c.help && c.advanced ? el(d, 'span', { class: 'cfg-colhelp muted small', id: `${cid}-help` }, [c.help]) : null;
    if (c.type === 'bool') {
      const cb = el(d, 'input', { ...attrs, type: 'checkbox' }) as HTMLInputElement;
      cb.checked = v === true;
      cb.disabled = ro;
      cb.addEventListener('change', () => set(cb.checked, key));
      return el(d, 'div', { class: 'cfg-col cfg-col-check' }, [el(d, 'label', { class: 'check', for: cid }, [cb, ` ${columnLabel(c.id)}`]), help]);
    }
    let ctl: HTMLInputElement | HTMLSelectElement;
    const named = namedBy(s, c, h.look, h.ports);
    if (c.type === 'enum' || named) {
      const cur = v === undefined ? '' : String(v);
      // a weak value is kept where it is written, and not offered for a new choice
      // (and a value that no two rows may have is not offered twice)
      const taken = t.unique === c.id ? rows.filter((_r, i) => i !== k).map((r) => r.get(c.id)) : [];
      const opts: Array<[string, string]> = named
        ? named.options.slice()
        : (c.values || []).filter((x) => x === cur || ((c.discouraged || []).indexOf(x) < 0 && taken.indexOf(x) < 0)).map((x) => [x, (c.discouraged || []).indexOf(x) >= 0 ? `${x} (weak)` : word(x)]);
      if (named && cur && !opts.some(([o]) => o === cur)) opts.push([cur, `${cur} (${named.missing})`]);
      ctl = el(d, 'select', attrs, [el(d, 'option', { value: '' }, [emptyText(s, c, row, h.look, h.ports)]), ...opts.map(([o, text]) => el(d, 'option', { value: o }, [text]))]) as HTMLSelectElement;
      ctl.value = cur;
    } else {
      ctl = el(d, 'input', { ...attrs, type: 'text', autocomplete: 'off', spellcheck: 'false', class: c.type === 'secret' ? 'mono' : '', inputmode: c.type === 'number' ? 'numeric' : 'text', placeholder: placeholderOf(s, c, row) }) as HTMLInputElement;
      ctl.value = v === undefined ? '' : String(v);
    }
    ctl.disabled = ro;
    ctl.addEventListener('change', () => set(ctl.value.trim(), key));
    const kids: Array<HTMLElement | null> = [solo ? null : el(d, 'label', { class: 'cfg-collabel', for: cid }, [columnLabel(c.id)]), ctl, help];
    if (named && named.add && !ro) {
      const to = catalogSetting(named.add.setting) as SettingDef;
      const add = el(d, 'button', { type: 'button', class: 'link cfg-newkey', 'data-cfg-newkey': '' }, [named.add.text]);
      add.addEventListener('click', () => {
        if (!h.folds.drafts.has(to.id)) h.folds.drafts.set(to.id, new Map());
        if (to.advanced) h.openMore(settingGroup(to));
        const list = h.look(to.id);
        h.redraw(h.key(`${to.id} ${Array.isArray(list) ? list.length : 0} ${(to.type as TableType).columns[0].id}`));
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
      if (saysNothing(s, next[k])) {
        errs[k].textContent = 'Choose an interface or a VRF, or remove the row.';
        return;
      }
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
      const inner = el(d, 'div', { class: 'cfg-ropts-body' });
      for (const c of rare) if (applies(c, row, s, h.look)) inner.appendChild(field(c, k, row, set(c), false));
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
      if (main.some((x) => x.required && !draft.has(x.id)) || saysNothing(s, draft)) return;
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

/** A source row that names neither an interface nor a VRF says nothing. */
const saysNothing = (s: SettingDef, row: ReadonlyMap<string, unknown>): boolean => s.id === 'management.sources' && !row.has('interface') && !row.has('vrf');

/** An empty choice, saying what holds then when the model knows. */
function emptyText(s: SettingDef, c: TableColumn, row: ReadonlyMap<string, unknown>, look: Lookup, ports: readonly SourcePort[]): string {
  if (c.required) return 'choose…';
  if (c.id === 'interface' || c.id === 'vrf') {
    // what the service leaves by without this value: the rest of the row still counts
    const rest = new Map(row);
    rest.delete(c.id);
    const service = (s.id === 'aaa.servers' ? 'aaa' : row.get('service')) as SourceService | undefined;
    if (!service) return '(not stated)';
    const all: Lookup = s.id === 'aaa.servers' ? look : (id) => (id === 'management.sources' ? [rest as SettingRow] : look(id));
    const e = effectiveSource(all, ports, service, s.id === 'aaa.servers' ? rest : undefined);
    const v = e ? e[c.id] : undefined;
    return v === undefined ? '(not stated)' : `(automatic: ${v})`;
  }
  if (s.id === 'snmp.v3_users' && c.id === 'view') return '(everything)';
  if (s.id === 'snmp.v3_users' && c.id === 'priv') return '(no encryption)';
  if (s.id === 'snmp.trap_receivers') {
    const all = look('snmp.version');
    const version = c.id === 'version' && row.has('user') ? 'v3' : c.id === 'user' && row.has('version') ? row.get('version') : row.has('user') ? 'v3' : all;
    if (c.id === 'version') return version === 'v3' || version === 'v2c' ? `(automatic: ${word(version)})` : '(not stated)';
    const users = hostRows(look('snmp.v3_users'));
    return version === 'v3' && users.length === 1 ? `(automatic: ${String(users[0].get('name'))})` : '(not stated)';
  }
  if (s.id === 'logging.syslog_servers' && c.id === 'severity') {
    const all = look('logging.syslog_severity');
    return all === undefined ? '(as Syslog severity: not stated)' : `(as Syslog severity: ${String(all)})`;
  }
  if (c.id === 'transport') return '(UDP)';
  return c.id === 'key' ? '(no key)' : '(not stated)';
}

function placeholderOf(s: SettingDef, c: TableColumn, row: ReadonlyMap<string, unknown>): string {
  if (c.type === 'secret') return 'a reference, e.g. vault:path';
  if (s.id === 'logging.syslog_servers' && c.id === 'port') return String(SYSLOG_PORTS[String(row.get('transport') || 'udp')] || SYSLOG_PORTS.udp);
  if (s.id === 'aaa.servers' && c.id === 'port') return row.get('protocol') === 'tacacs' ? '49' : row.get('protocol') === 'radius' ? '1812' : '';
  if (c.id === 'oid') return 'e.g. 1.3.6.1.2.1.2';
  if (s.id === 'logging.sflow_collectors' && c.id === 'port') return '6343';
  if (c.text === 'vlans') return 'e.g. 10,20,30-39';
  if (c.text === 'dscp') return 'e.g. 46';
  if (c.id === 'peer_name') return String(row.get('host') || '');
  if (c.type === 'number') return c.min !== undefined && c.max !== undefined ? `${c.min}–${c.max}` : '';
  return c.text === 'host' ? 'address or name' : '';
}
