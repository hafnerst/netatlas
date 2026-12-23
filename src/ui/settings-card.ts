/**
 * The Configuration card of a device or one of its ports: the catalog's settings (model/settings-catalog.ts) that apply to
 * it, in tabs, each in one of three states: "not stated" (no value anywhere), "inherited" (a profile, or the device for a
 * port, gives it; the chip says where from) or "set here" (the object's own value; Reset takes it back). Nothing is
 * defaulted: a setting nobody states stays not stated, and the card says so.
 *
 * The card is DOM only. It reads through `effectiveSettings` and hands every change to the host (`set`), which writes it as one
 * model step and redraws the card; a value that fails `checkValue` is shown at its row and not handed on. The remembered tab and
 * search (`CardState`) survive the redraw. Model text reaches the page only as text nodes.
 */
import {
  CATEGORIES, SettingDef, SettingOrigin, SettingValue, SettingsClass, SettingsDevice, SettingsModel, ValueProblem,
  SETTINGS, applicable, checkValue, effectiveSettings, originText, settingOf, valueText,
} from '../model/settings-catalog';
import { el } from './dom';

/** What survives a redraw of the card. */
export interface CardState {
  tab: string;
  search: string;
}

export interface ConfigCardHost {
  doc: Document;
  model: SettingsModel;
  dev: SettingsDevice;
  cls: SettingsClass | null;
  /** a port's id: the card shows the interface settings of that port */
  port?: string;
  /** why nothing can be changed now ('' when it can) */
  readOnly: string;
  state: CardState;
  /** write (or, with undefined, delete) one setting on this object; one model step */
  set(id: string, value: SettingValue | undefined): void;
  /** a profile's own settings (the card edits the profile: every value in it is "set here", the others are not stated) */
  own?: { kind: 'config' | 'port'; values: ReadonlyMap<string, SettingValue> };
  /** the profiles this object lists (a device's device profiles, a port's port profiles), in order, later wins */
  profiles?: ProfilePick;
}

export interface ProfilePick {
  kind: 'config' | 'port';
  current: readonly string[];
  /** every profile of that kind in the model */
  available: ReadonlyArray<{ id: string; label?: string }>;
  set(ids: string[]): void;
}

/** The profile list of one object: chips in order (later wins) with Up, Down and Remove, and an Add… menu. */
export function renderProfilePicker(host: Pick<ConfigCardHost, 'doc' | 'readOnly'>, pick: ProfilePick, owner: string): HTMLElement {
  const d = host.doc;
  const what = pick.kind === 'config' ? 'Profiles' : 'Port profiles';
  const box = el(d, 'div', { class: 'cfg-profiles', 'data-cfg-profiles': pick.kind, role: 'group', 'aria-label': `${what} of ${owner}` });
  box.appendChild(el(d, 'div', { class: 'cfg-label' }, [`${what} (in order: a later one wins)`]));
  const have = (id: string): string => { const a = pick.available.find((x) => x.id === id); return a ? (a.label && a.label !== id ? `${a.label} (${id})` : id) : `${id} (no such profile)`; };
  const ro = !!host.readOnly;
  const list = el(d, 'ol', { class: 'cfg-chips' });
  pick.current.forEach((id, k) => {
    const mk = (text: string, label: string, to: string[] | null, off: boolean): HTMLElement => {
      const b = el(d, 'button', { type: 'button', class: 'mini', 'aria-label': `${label} ${id}` }, [text]) as HTMLButtonElement;
      b.disabled = ro || off;
      if (to) b.addEventListener('click', () => pick.set(to));
      return b;
    };
    const swap = (a: number, b: number): string[] => { const x = pick.current.slice(); [x[a], x[b]] = [x[b], x[a]]; return x; };
    list.appendChild(el(d, 'li', { class: 'cfg-chiprow', 'data-cfg-profile': id }, [
      el(d, 'span', { class: 'cfg-profile-name' }, [have(id)]),
      mk('↑', 'Move up', k > 0 ? swap(k, k - 1) : null, k === 0),
      mk('↓', 'Move down', k < pick.current.length - 1 ? swap(k, k + 1) : null, k === pick.current.length - 1),
      mk('×', 'Remove', pick.current.filter((_x, i) => i !== k), false),
    ]));
  });
  if (!pick.current.length) list.appendChild(el(d, 'li', { class: 'help' }, ['None.']));
  box.appendChild(list);
  const rest = pick.available.filter((a) => pick.current.indexOf(a.id) < 0);
  // the picker only when there is something to add (R2-11): a select whose one option says "none" is noise
  if (rest.length) {
    const add = el(d, 'select', { 'aria-label': `Add a ${pick.kind === 'config' ? 'profile' : 'port profile'} to ${owner}` }, [el(d, 'option', { value: '' }, ['Add…']), ...rest.map((a) => el(d, 'option', { value: a.id }, [a.label && a.label !== a.id ? `${a.label} (${a.id})` : a.id]))]) as HTMLSelectElement;
    add.disabled = ro;
    add.addEventListener('change', () => { if (add.value) pick.set(pick.current.concat(add.value)); });
    box.appendChild(add);
  } else if (!pick.available.length) box.appendChild(el(d, 'p', { class: 'help small' }, [`No ${pick.kind === 'config' ? 'device' : 'port'} profile in this model yet.`]));
  // where the profiles and the model-wide views are made (R2-3 b): the commands of Find → Device configuration
  box.appendChild(el(d, 'p', { class: 'cfg-links', 'data-cfg-links': '' }, [
    el(d, 'button', { type: 'button', class: 'link', 'data-command': 'edit.profiles' }, ['Profiles…']), ' · ',
    el(d, 'button', { type: 'button', class: 'link', 'data-command': 'edit.coverage' }, ['Coverage…']), ' · ',
    el(d, 'button', { type: 'button', class: 'link', 'data-command': 'edit.roles' }, ['Roles and users…']),
  ]));
  return box;
}

const STATE_WORD = { none: 'Not stated', inherited: 'Inherited', here: 'Set here' } as const;
const ids = { n: 0 };

/** The settings this card shows: the device card the device and VLAN ones, a port card the interface ones. */
export function cardSettings(host: Pick<ConfigCardHost, 'cls' | 'model' | 'port' | 'own'>): SettingDef[] {
  if (host.own) {
    // a profile holds a setting of any device class (the ones that do not apply to a device are skipped when it is resolved)
    const kind = host.own.kind;
    const all = SETTINGS.filter((s) => !s.home && (kind === 'port' ? s.scope === 'interface' : true));
    const cu = host.model.customSettings.map((c) => settingOf(`custom.${c.id}`, host.model.customSettings)).filter((s): s is SettingDef => !!s && (kind === 'port' ? s.scope === 'interface' : true));
    return all.concat(cu);
  }
  const base = applicable(host.cls).filter((s) => (host.port ? s.scope === 'interface' : s.scope !== 'interface'));
  const custom = host.model.customSettings
    .map((c) => settingOf(`custom.${c.id}`, host.model.customSettings))
    .filter((s): s is SettingDef => !!s && (host.cls === null ? false : s.applies.indexOf(host.cls) >= 0) && (host.port ? s.scope === 'interface' : s.scope !== 'interface'));
  return base.concat(custom).filter((s) => !s.home);
}

/** The tabs of a card, in the catalog's order, with their settings. */
export function cardTabs(defs: SettingDef[]): Array<{ tab: string; defs: SettingDef[] }> {
  const out: Array<{ tab: string; defs: SettingDef[] }> = [];
  for (const c of CATEGORIES) {
    const here = defs.filter((s) => s.category === c.id);
    if (!here.length) continue;
    const t = out.find((x) => x.tab === c.tab) || (out[out.push({ tab: c.tab, defs: [] }) - 1]);
    t.defs.push(...here);
  }
  return out;
}

/** The text a setting matches a search on. */
const haystack = (s: SettingDef): string => `${s.label} ${s.id} ${s.meaning}`.toLowerCase();

export function renderConfigCard(host: ConfigCardHost): HTMLElement {
  const d = host.doc;
  const defs = cardSettings(host);
  const tabs = cardTabs(defs);
  const eff = host.own ? new Map(Array.from(host.own.values, ([id, value]) => [id, { value, origin: { kind: 'device' } as SettingOrigin }])) : effectiveSettings(host.model, host.dev, host.port);
  const root = el(d, 'section', { class: 'cfg-card', 'aria-label': host.port ? `Configuration of port ${host.port}` : 'Configuration' });
  if (!tabs.length) {
    root.appendChild(el(d, 'p', { class: 'help' }, [host.port ? 'No catalog setting applies to a port of this device.' : 'No catalog setting applies to this kind of device.']));
    return root;
  }
  if (!tabs.some((t) => t.tab === host.state.tab)) host.state.tab = tabs[0].tab;

  const search = el(d, 'input', { type: 'search', class: 'cfg-search', 'aria-label': 'Search the settings', placeholder: 'Search settings…', autocomplete: 'off' }) as HTMLInputElement;
  search.value = host.state.search;
  const list = el(d, 'div', { class: 'cfg-list', role: 'tabpanel' });
  const tabBar = el(d, 'div', { class: 'cfg-tabs', role: 'tablist', 'aria-label': 'Setting categories' });
  // a narrow card (CSS container query, under 500 px) shows the tabs as one select instead of wrapping them onto a second
  // row, where the last one read as a sub-level (R2-11); only one of the two is displayed
  const tabSel = el(d, 'select', { class: 'cfg-tabsel', 'aria-label': 'Setting category' }) as HTMLSelectElement;
  tabSel.addEventListener('change', () => { host.state.tab = tabSel.value; draw(); });
  const mark = el(d, 'p', { class: 'cfg-summary', role: 'status' });
  // what the simulation uses, said once per tab (R2-11): "simulated" marks the few settings it decides by
  const note = el(d, 'p', { class: 'cfg-tabnote help small', 'data-cfg-note': '' });

  const stateOf = (s: SettingDef): 'none' | 'inherited' | 'here' => {
    const e = eff.get(s.id);
    if (!e) return 'none';
    return e.origin.kind === 'device' || e.origin.kind === 'port' ? 'here' : 'inherited';
  };

  const draw = (): void => {
    const q = host.state.search.trim().toLowerCase();
    const shown = (t: { defs: SettingDef[] }): SettingDef[] => (q ? t.defs.filter((s) => haystack(s).indexOf(q) >= 0) : t.defs);
    tabBar.textContent = '';
    tabSel.textContent = '';
    for (const t of tabs) {
      const n = shown(t).length;
      const on = t.tab === host.state.tab;
      const b = el(d, 'button', { type: 'button', role: 'tab', class: 'cfg-tab', 'aria-selected': on ? 'true' : 'false', tabindex: on ? '0' : '-1', 'data-cfg-tab': t.tab }, [t.tab, q ? ` (${n})` : '']);
      b.addEventListener('click', () => { host.state.tab = t.tab; draw(); });
      tabBar.appendChild(b);
      const o = el(d, 'option', { value: t.tab }, [t.tab, q ? ` (${n})` : '']) as HTMLOptionElement;
      o.selected = on;
      tabSel.appendChild(o);
    }
    // a search looks in every tab: the open tab shows its hits, the counts show where the others are
    const cur = tabs.find((t) => t.tab === host.state.tab) || tabs[0];
    list.textContent = '';
    const rows = shown(cur);
    const counts = { none: 0, inherited: 0, here: 0 };
    for (const s of cur.defs) counts[stateOf(s)]++;
    mark.textContent = `${cur.tab}: ${counts.here} set here, ${counts.inherited} inherited, ${counts.none} not stated.`;
    const sims = cur.defs.filter((s) => s.simulated === 'yes').length;
    note.textContent = !sims ? 'Configuration only: written to the device configuration, not simulated.' : sims === cur.defs.length ? 'Simulated: the simulation decides by these settings.' : 'Configuration only: not simulated, except the settings marked “simulated”.';
    if (!rows.length) list.appendChild(el(d, 'p', { class: 'help' }, [q ? 'No setting in this tab matches the search.' : 'Nothing here.']));
    for (const s of rows) list.appendChild(settingRow(s));
  };

  const settingRow = (s: SettingDef): HTMLElement => {
    const st = stateOf(s);
    const e = eff.get(s.id);
    const id = `cfg-${ids.n++}`;
    const row = el(d, 'div', { class: 'cfg-row', 'data-cfg-id': s.id, 'data-cfg-state': st });
    const label = el(d, 'label', { for: id, class: 'cfg-label', title: `${s.meaning} Example: ${s.example}` }, [s.label]);
    const badges: Array<Node | string> = [];
    // only the simulated ones carry a badge: the tab's note says the rest are configuration only
    if (s.simulated === 'yes') badges.push(el(d, 'span', { class: 'cfg-badge cfg-sim', title: 'The simulation decides by this setting.' }, ['simulated']));
    const chip = el(d, 'span', { class: `cfg-chip cfg-${st}` }, [st === 'inherited' && e ? originText(e.origin) : STATE_WORD[st]]);
    const err = el(d, 'div', { class: 'field-err cfg-err', id: `${id}-err`, role: 'status' });
    const control = valueControl(s, id, e ? e.value : undefined, err);
    const reset = el(d, 'button', { type: 'button', class: 'mini cfg-reset', 'aria-label': `Reset ${s.label}: take back the value set here` }, ['Reset']) as HTMLButtonElement;
    reset.hidden = st !== 'here';
    reset.disabled = !!host.readOnly;
    reset.addEventListener('click', () => host.set(s.id, undefined));
    row.append(el(d, 'div', { class: 'cfg-head' }, [label, ...badges, chip]), el(d, 'div', { class: 'cfg-body' }, [control, reset]), err);
    return row;
  };

  /** Check what was typed and hand it on; a refusal is shown at the row and nothing is written. */
  const commit = (s: SettingDef, raw: unknown, err: HTMLElement): void => {
    const r = checkValue(s, raw);
    const bad = r.problems.filter((p: ValueProblem) => p.severity === 'error');
    err.textContent = r.problems.map((p) => `${p.severity === 'error' ? '' : 'Note: '}${p.at ? `Row ${p.at}: ` : ''}${p.message}`).join(' ');
    if (bad.length || r.value === undefined) return;
    host.set(s.id, r.value);
  };

  const valueControl = (s: SettingDef, id: string, value: SettingValue | undefined, err: HTMLElement): HTMLElement => {
    const ro = !!host.readOnly;
    const t = s.type;
    const describedby = `${id}-err`;
    if (t.kind === 'bool' || t.kind === 'enum') {
      const opts = t.kind === 'bool' ? [['on', 'on'], ['off', 'off']] : t.values.map((v) => [v, v]);
      const sel = el(d, 'select', { id, 'aria-describedby': describedby }, [el(d, 'option', { value: '' }, [value === undefined ? '(not stated)' : '(take back the value set here)']), ...opts.map(([v, text]) => el(d, 'option', { value: v }, [text]))]) as HTMLSelectElement;
      const cur = value === undefined ? '' : t.kind === 'bool' ? (value ? 'on' : 'off') : String(value);
      sel.value = cur;
      sel.disabled = ro;
      sel.addEventListener('change', () => {
        if (sel.value === '') return host.set(s.id, undefined);
        commit(s, t.kind === 'bool' ? sel.value === 'on' : sel.value, err);
      });
      return sel;
    }
    if (t.kind === 'banner') {
      const ta = el(d, 'textarea', { id, rows: '4', class: 'cfg-banner', 'aria-describedby': describedby }) as HTMLTextAreaElement;
      ta.value = typeof value === 'string' ? value : '';
      ta.disabled = ro;
      ta.addEventListener('change', () => (ta.value === '' ? host.set(s.id, undefined) : commit(s, ta.value, err)));
      return ta;
    }
    if (t.kind === 'table' || t.kind === 'vlanmap') {
      // a table or a VLAN map is edited in the model's text for now; the card shows what is in effect
      return el(d, 'div', { class: 'cfg-readonly', id }, [value === undefined ? 'not stated' : valueText(value), ' ', el(d, 'span', { class: 'help' }, ['(edit in the model text)'])]);
    }
    const input = el(d, 'input', { id, type: 'text', class: t.kind === 'secret' ? 'mono' : '', 'aria-describedby': describedby, autocomplete: 'off', spellcheck: 'false' }) as HTMLInputElement;
    if (t.kind === 'secret') input.placeholder = 'a reference, e.g. vault:path (never the secret)';
    else if (t.kind === 'list') input.placeholder = 'comma-separated';
    else if (t.kind === 'number') input.placeholder = t.unit ? t.unit : '';
    input.value = value === undefined ? '' : valueText(value);
    input.disabled = ro;
    input.addEventListener('change', () => {
      const text = input.value.trim();
      if (text === '') return host.set(s.id, undefined);
      if (t.kind === 'number') return commit(s, Number(text), err);
      if (t.kind === 'list') return commit(s, text.split(',').map((x) => x.trim()).filter((x) => x !== ''), err);
      commit(s, text, err);
    });
    return input;
  };

  search.addEventListener('input', () => { host.state.search = search.value; draw(); });
  tabBar.addEventListener('keydown', (ev) => {
    const k = (ev as KeyboardEvent).key;
    if (k !== 'ArrowRight' && k !== 'ArrowLeft') return;
    const at = tabs.findIndex((t) => t.tab === host.state.tab);
    host.state.tab = tabs[(at + (k === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length].tab;
    draw();
    const b = tabBar.querySelector('[aria-selected="true"]') as HTMLElement | null;
    if (b) b.focus();
  });
  if (host.readOnly) root.appendChild(el(d, 'p', { class: 'help' }, [`Read only: ${host.readOnly}`]));
  if (host.profiles) root.appendChild(renderProfilePicker(host, host.profiles, host.port ? `port ${host.port}` : host.dev.id));
  root.append(el(d, 'div', { class: 'cfg-tools' }, [search]), tabBar, tabSel, mark, note, list);
  draw();
  return root;
}
