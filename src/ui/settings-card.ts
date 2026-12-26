/**
 * The Configuration card of a device or one of its ports: the catalog's settings (model/settings-catalog.ts) that apply to
 * it, in stacked groups (`GROUPS`, all headers visible, each one click away), each setting in one of three states: "not
 * stated" (no value anywhere), "inherited" (a profile, or the device for a port, gives it; the chip says where from) or
 * "set here" (the object's own value; Reset takes it back). Nothing is defaulted.
 *
 * A feature is one main toggle (every bool, and a setting with an `off` value). Off and not stated both draw it off; the
 * caption tells them apart ("Off" / "Off · not in the configuration"), and nothing is written until the person acts.
 * Its details (`requires`) appear only while it is on; a stated detail is never hidden: under a feature that is off it is
 * kept folded ("Off · 3 details kept", Clear details), under one not stated it is marked. A device card also shows the
 * defaults of every port (interface settings its profiles or the device write) and, at the top, what is on and off.
 *
 * The card is DOM only. It reads through `effectiveSettings` / `portDefaults` and hands every change to the host (`set`,
 * `setMany`), which writes it as one model step and redraws the card; a value that fails `checkValue` is shown at its row
 * and not handed on. The open groups and the search (`CardState`) survive the redraw. Model text reaches the page only
 * as text nodes; a secret is never shown in the overview.
 */
import {
  EffectiveValue, GROUPS, GroupId, Lookup, SettingDef, SettingOrigin, SettingValue, SettingsClass, SettingsDevice, SettingsModel, ValueProblem,
  SETTINGS, applicable, checkValue, effectiveSettings, gateOf, isToggle, lookupFor, offOf, originText, portDefaults,
  requirementHolds, ruledOut, settingGroup, settingOf, toggleState, valueText,
} from '../model/settings-catalog';
import { capabilities } from '../model/capabilities';
import type { SourcePort } from '../model/service-sources';
import { el, icon } from './dom';
import { VrfList, vrfList } from './vrf-list';
import { CardFolds, newFolds, ntpKeysShown, secretFormText, settingsTable } from './settings-table';

/** What survives a redraw of the card: the open groups, the search, and a feature turned on whose value is still to choose. */
export interface CardState {
  search: string;
  /** the open groups (ids); none open at first */
  open?: string[];
  /** features with an enum or number off value that the person turned on and has not given a value yet (nothing written) */
  pending?: string[];
  /** the open More… folds and row options, and the rows being added */
  folds?: CardFolds;
}

export interface ConfigCardHost {
  doc: Document;
  model: SettingsModel;
  dev: SettingsDevice;
  cls: SettingsClass | null;
  /** a port's id: the card shows the interface settings of that port */
  port?: string;
  /** the device bridges and routes nothing (a transparent firewall): the Layer 3 settings of its class show only while stated */
  bridges?: boolean;
  /** why nothing can be changed now ('' when it can) */
  readOnly: string;
  /** what the model says for a setting without a value: its placeholder and, with `fill` (what it is), a button that writes it */
  suggest?(id: string): { value: string; fill?: string } | undefined;
  /** the device's interfaces, the logical ones too: what a service can leave by (none on a profile's card) */
  sourcePorts?: readonly SourcePort[];
  /** what stands under a setting that names servers: where each one leads (ui/server-links.ts) */
  servers?(id: string, value: SettingValue): HTMLElement | null;
  /** the device's VRFs, in Routing & IP security (none on a port's or a profile's card) */
  vrfs?: VrfList;
  /** the problems of a setting as the form shows them; a fold that holds one is open */
  issues?(id: string): Array<{ message: string; node: HTMLElement }>;
  state: CardState;
  /** write (or, with undefined, delete) one setting on this object; one model step */
  set(id: string, value: SettingValue | undefined): void;
  /** several settings in one model step (Clear details); without it the card calls `set` for each */
  setMany?(changes: Array<[string, SettingValue | undefined]>): void;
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

/** The settings this card shows: a device card the device and VLAN ones and the defaults of every port, a port card the interface ones. */
export function cardSettings(host: Pick<ConfigCardHost, 'cls' | 'model' | 'port' | 'own'>): SettingDef[] {
  if (host.own) {
    // a profile holds a setting of any device class (the ones that do not apply to a device are skipped when it is resolved)
    const kind = host.own.kind;
    const all = SETTINGS.filter((s) => !s.home && (kind === 'port' ? s.scope === 'interface' : true));
    const cu = host.model.customSettings.map((c) => settingOf(`custom.${c.id}`, host.model.customSettings)).filter((s): s is SettingDef => !!s && (kind === 'port' ? s.scope === 'interface' : true));
    return all.concat(cu);
  }
  const base = applicable(host.cls).filter((s) => (host.port ? s.scope === 'interface' : true));
  const custom = host.model.customSettings
    .map((c) => settingOf(`custom.${c.id}`, host.model.customSettings))
    .filter((s): s is SettingDef => !!s && (host.cls === null ? false : s.applies.indexOf(host.cls) >= 0) && (host.port ? s.scope === 'interface' : true));
  return base.concat(custom).filter((s) => !s.home);
}

/**
 * A catalog setting about routing packets (proxy ARP, redirects, uRPF, ECMP …): one a firewall may have and a Layer 2 switch
 * may not. The class of a transparent firewall stays `firewall`, so a file may state them; the card doesn't offer them.
 */
export function isLayer3Setting(s: SettingDef): boolean {
  return s.applies.indexOf('firewall') >= 0 && s.applies.indexOf('l2switch') < 0 && !/^custom\./.test(s.id);
}

/** The groups of a card, in `GROUPS` order, with their settings in catalog order (only groups that hold one). */
export function cardGroups(defs: SettingDef[]): Array<{ id: GroupId; label: string; defs: SettingDef[] }> {
  return GROUPS.map((g) => ({ id: g.id, label: g.label, defs: defs.filter((s) => settingGroup(s) === g.id) })).filter((g) => g.defs.length);
}

/** The text a setting matches a search on. */
const haystack = (s: SettingDef): string => `${s.label} ${s.id} ${s.meaning}`.toLowerCase();

/** A feature's on value in words for the overview: its value when it is no bool (STP rstp, lockout 5), never a secret. */
const onText = (s: SettingDef, v: SettingValue | undefined): string => (s.type.kind === 'bool' || v === undefined ? '' : ` ${valueText(v)}`);

export function renderConfigCard(host: ConfigCardHost): HTMLElement {
  const d = host.doc;
  const deviceCard = !host.port && !host.own;
  // the values the card shows: the object's own resolution (a device card also the defaults of every port)
  const eff: Map<string, EffectiveValue> = host.own
    ? new Map(Array.from(host.own.values, ([id, value]) => [id, { value, origin: { kind: 'device' } as SettingOrigin }]))
    : new Map([...effectiveSettings(host.model, host.dev, host.port), ...(host.port ? [] : Array.from(portDefaults(host.model, host.dev)))]);
  // (an older key that another replaced shows only while it is written; a secret's form once there is a secret)
  const defs = cardSettings(host).filter((s) => (!host.bridges || !isLayer3Setting(s) || eff.has(s.id)) && (!s.replacedBy || eff.has(s.id)) && (s.id !== 'management.enable_secret_form' || eff.has(s.id) || eff.has('management.enable_secret')));
  const groups = cardGroups(defs);
  const onCard = new Set(defs.map((s) => s.id));
  // the values a feature's gate is read from (a port card reads the device's features too)
  const look: Lookup = host.own ? (id) => (host.own as { values: ReadonlyMap<string, SettingValue> }).values.get(id) : lookupFor(host.model, host.dev, host.port);
  const cls = host.own ? null : host.cls;
  const root = el(d, 'section', { class: 'cfg-card', 'aria-label': host.port ? `Configuration of port ${host.port}` : 'Configuration' });
  if (!groups.length) {
    root.appendChild(el(d, 'p', { class: 'help' }, [host.port ? 'No catalog setting applies to a port of this device.' : 'No catalog setting applies to this kind of device.']));
    return root;
  }
  const state = host.state;
  if (!state.open) state.open = [];
  if (!state.pending) state.pending = [];
  if (!state.folds) state.folds = newFolds();
  const folds = state.folds;
  const ro = !!host.readOnly;

  const stateOf = (s: SettingDef): 'none' | 'inherited' | 'here' => {
    const e = eff.get(s.id);
    if (!e) return 'none';
    return e.origin.kind === 'device' || e.origin.kind === 'port' ? 'here' : 'inherited';
  };
  const setMany = (changes: Array<[string, SettingValue | undefined]>): void => {
    if (!changes.length) return;
    if (host.setMany) host.setMany(changes);
    else for (const [id, v] of changes) host.set(id, v);
  };
  /**
   * The feature a detail hangs under on this card: its gate, or for a gate that is itself a detail and no toggle (the SNMP
   * versions) the toggle above it, since only a toggle's row draws details. None: the gate is not on the card, is a
   * several-gate box, or has no toggle (a secret): the detail is a row of its own.
   */
  const parentOf = (s: SettingDef): SettingDef | undefined => {
    if (!s.requires || s.requires.label) return undefined;
    const g = gateOf(s, cls);
    if (!g || !onCard.has(g.id) || settingGroup(g) !== settingGroup(s)) return undefined;
    return isToggle(g) ? g : parentOf(g);
  };

  const issuesOf = (s: SettingDef): Array<{ message: string; node: HTMLElement }> => (host.issues ? host.issues(s.id) : []);
  /** The keys of this card's controls: its owner's, so two cards on the page never share one. */
  const keyOf = (part: string): string => `${host.own ? `profile ${host.own.kind}` : ''} ${host.dev.id}:${host.port || ''} ${part}`;
  /** Focus a control by its key, in this card or in the one drawn in its place. */
  const focusKey = (key: string): void => {
    const c = Array.prototype.find.call(d.querySelectorAll('[data-cfg-key]'), (x: Element) => x.getAttribute('data-cfg-key') === key) as HTMLElement | undefined;
    if (c) c.focus({ preventScroll: true });
  };
  // Tab out of a changed field: the change redraws the card, so the focus goes on from the field drawn in its place
  let tab = 0;
  const step = (key: string): void => {
    const by = tab;
    tab = 0;
    focusKey(key);
    const at = d.activeElement;
    if (!by || !at || at.getAttribute('data-cfg-key') !== key) return;
    const area = at.closest('.cfg-card') as HTMLElement;
    const all = (Array.prototype.slice.call(area.querySelectorAll('input, select, textarea, button, summary')) as HTMLElement[]).filter((x) => !(x as HTMLButtonElement).disabled && !x.hidden && (x.tagName === 'SUMMARY' ? !(x.parentElement as HTMLElement).parentElement?.closest('details:not([open])') : !x.closest('details:not([open])')));
    const next = all[all.indexOf(at as HTMLElement) + by];
    if (next) next.focus();
  };
  root.addEventListener('keydown', (e) => { tab = (e as KeyboardEvent).key === 'Tab' ? ((e as KeyboardEvent).shiftKey ? -1 : 1) : 0; });
  root.addEventListener('focusin', () => { tab = 0; });
  root.addEventListener('pointerdown', () => { tab = 0; });

  const search = el(d, 'input', { type: 'search', class: 'cfg-search', 'aria-label': 'Search the settings', placeholder: 'Search settings…', autocomplete: 'off' }) as HTMLInputElement;
  search.value = state.search;
  const list = el(d, 'div', { class: 'cfg-groups' });
  const mark = el(d, 'p', { class: 'cfg-summary', role: 'status' });

  const draw = (): void => {
    const q = state.search.trim().toLowerCase();
    list.textContent = '';
    const counts = { none: 0, inherited: 0, here: 0 };
    for (const s of defs) counts[stateOf(s)]++;
    mark.textContent = `${counts.here} set here, ${counts.inherited} inherited, ${counts.none} not stated.`;
    let hits = 0;
    for (const g of groups) {
      const shown = q ? g.defs.filter((s) => haystack(s).indexOf(q) >= 0) : g.defs;
      hits += shown.length;
      if (q && !shown.length) continue;
      const box = groupBox(g, shown, !!q);
      // (a group whose settings all belong to a feature stated elsewhere, a port's trusted marking while the device's QoS is
      // not on, has nothing to show here: it appears with the feature, and a search still finds its settings)
      if (q || box.querySelector('.cfg-group-body > :not([data-cfg-note])')) list.appendChild(box);
    }
    if (q && !hits) list.appendChild(el(d, 'p', { class: 'help' }, ['No setting matches the search.']));
  };

  const groupBox = (g: { id: GroupId; label: string; defs: SettingDef[] }, shown: SettingDef[], searching: boolean): HTMLElement => {
    const box = el(d, 'details', { class: 'cfg-group', 'data-cfg-group': g.id }) as HTMLDetailsElement;
    box.open = searching || (state.open as string[]).indexOf(g.id) >= 0;
    const on = g.defs.filter((s) => isToggle(s) && !s.requires && toggleState(s, look).state === 'on').length;
    const here = g.defs.filter((s) => stateOf(s) === 'here').length;
    const inh = g.defs.filter((s) => stateOf(s) === 'inherited').length;
    const sum = [on ? `${on} on` : '', here ? `${here} set here` : '', inh ? `${inh} inherited` : ''].filter((x) => x).join(' · ') || 'nothing stated';
    box.appendChild(el(d, 'summary', { class: 'cfg-group-head' }, [el(d, 'span', { class: 'cfg-group-title' }, [g.label]), el(d, 'span', { class: 'cfg-group-sum' }, [searching ? `${shown.length} found` : sum])]));
    box.addEventListener('toggle', () => {
      if (searching) return;
      const o = state.open as string[];
      const at = o.indexOf(g.id);
      if (box.open && at < 0) o.push(g.id);
      if (!box.open && at >= 0) o.splice(at, 1);
    });
    const body = el(d, 'div', { class: 'cfg-group-body' });
    // what the simulation uses, said once per group (R2-11): "simulated" marks the few settings it decides by
    const sims = g.defs.filter((s) => s.simulated === 'yes').length;
    body.appendChild(el(d, 'p', { class: 'cfg-tabnote help small', 'data-cfg-note': '' }, [!sims ? 'Configuration only: written to the device configuration, not simulated.' : sims === g.defs.length ? 'Simulated: the simulation decides by these settings.' : 'Configuration only: not simulated, except the settings marked “simulated”.']));
    if (searching) {
      // a search lists every hit flat, details too, each saying what it belongs to
      for (const s of shown) body.appendChild(settingRow(s, true));
    } else {
      const own = shown.filter((s) => !(deviceCard && s.scope === 'interface'));
      const ports = shown.filter((s) => deviceCard && s.scope === 'interface');
      appendRows(body, own, g.id);
      const vrfs = host.vrfs && g.id === 'routing' ? vrfList({ doc: d, readOnly: host.readOnly, open: folds.vrfs, key: keyOf, step }, host.vrfs) : null;
      if (vrfs) body.insertBefore(vrfs, body.querySelector(':scope > .cfg-more'));
      if (ports.length) {
        const head = el(d, 'h5', { class: 'cfg-sub' }, [capabilities(host.dev).settingsPorts === 'management' ? 'Default of every management interface' : 'Default of every port']);
        body.appendChild(head);
        appendRows(body, ports, `${g.id} ports`);
        // (no heading over nothing: the rows may all hang under a feature above)
        if (!head.nextSibling) head.remove();
      }
    }
    box.appendChild(body);
    return box;
  };

  /** Is a rare setting in the More… fold? While its feature acts; a stated one whose feature is off is kept there instead. */
  const inMore = (s: SettingDef): boolean => !!s.advanced && requirementHolds(s, look, cls);

  /** The rare settings of a group, folded; the line says how many are set, and a problem in one opens it. */
  const moreFold = (rows: SettingDef[], key: string): HTMLElement | null => {
    const defs = rows.filter(inMore);
    if (!defs.length) return null;
    const set = defs.filter((s) => look(s.id) !== undefined || eff.has(s.id)).length;
    const box = el(d, 'details', { class: 'cfg-more', 'data-cfg-more': key }, [el(d, 'summary', { 'data-cfg-key': keyOf(`more ${key}`) }, [`More…${set ? ` · ${set} set` : ''}`])]) as HTMLDetailsElement;
    box.open = folds.more.indexOf(key) >= 0 || defs.some((s) => issuesOf(s).length > 0);
    box.addEventListener('toggle', () => {
      const at = folds.more.indexOf(key);
      if (box.open && at < 0) folds.more.push(key);
      if (!box.open && at >= 0) folds.more.splice(at, 1);
    });
    for (const s of defs) box.appendChild(isToggle(s) ? toggleRow(s) : settingRow(s, false));
    return box;
  };

  /** Top-level rows (features with their details nested), then the several-gate boxes (Remote sessions), then More…. */
  const appendRows = (body: HTMLElement, rows: SettingDef[], key: string): void => {
    const boxes = new Map<string, SettingDef[]>();
    for (const s of rows) {
      if (inMore(s)) continue;
      if (parentOf(s)) continue;
      if (s.requires && s.requires.label) {
        boxes.set(s.requires.label, (boxes.get(s.requires.label) || []).concat(s));
        continue;
      }
      if (s.requires && !requirementHolds(s, look, cls) && look(s.id) === undefined) continue; // a gate elsewhere is off: nothing to show
      body.appendChild(isToggle(s) ? toggleRow(s) : settingRow(s, false));
    }
    for (const [label, ds] of boxes) {
      const live = requirementHolds(ds[0], look, cls);
      const stated = ds.filter((s) => look(s.id) !== undefined);
      if (!live && !stated.length) continue;
      const b = el(d, 'div', { class: 'cfg-box', 'data-cfg-box': label, role: 'group', 'aria-label': label }, [el(d, 'h5', { class: 'cfg-sub' }, [label])]);
      for (const s of live ? ds : stated) b.appendChild(isToggle(s) ? toggleRow(s) : settingRow(s, false));
      body.appendChild(b);
    }
    const more = moreFold(rows, key);
    if (more) body.appendChild(more);
  };

  /** A detail's mark when its feature does not let it act: "No effect: SSH is off", or the gate is not stated. */
  const noEffect = (s: SettingDef): string => {
    if (!s.requires || look(s.id) === undefined || requirementHolds(s, look, cls)) return '';
    const g = gateOf(s, cls);
    const name = s.requires.label || (g ? g.label : 'its feature');
    // (a gate that must hold one of several values: the SNMP versions)
    if (s.requires.is && g && !isToggle(g)) {
      const v = look(g.id);
      return v === undefined ? `Applies only with ${g.label} ${s.requires.is.join(' or ')}` : requirementHolds(g, look, cls) ? `No effect: ${g.label} is ${valueText(v)}` : 'No effect: its feature is off';
    }
    if (ruledOut(s, look, cls)) return s.requires.label ? `No effect: ${name.toLowerCase()} are off` : `No effect: ${name} is off`;
    return s.requires.label ? 'Applies only while a remote login is on' : `${name} is not stated: applies only if the device has it on`;
  };

  const settingRow = (s: SettingDef, searching: boolean): HTMLElement => {
    const st = stateOf(s);
    const e = eff.get(s.id);
    const id = `cfg-${ids.n++}`;
    const row = el(d, 'div', { class: 'cfg-row', 'data-cfg-id': s.id, 'data-cfg-state': st });
    const label = el(d, 'label', { for: id, class: 'cfg-label', title: `${s.meaning} Example: ${s.example}` }, [s.label]);
    const badges: Array<Node | string> = [];
    // only the simulated ones carry a badge: the group's note says the rest are configuration only
    if (s.simulated === 'yes') badges.push(el(d, 'span', { class: 'cfg-badge cfg-sim', title: 'The simulation decides by this setting.' }, ['simulated']));
    const chip = el(d, 'span', { class: `cfg-chip cfg-${st}` }, [st === 'inherited' && e ? originText(e.origin) : STATE_WORD[st]]);
    const err = el(d, 'div', { class: 'field-err cfg-err', id: `${id}-err`, role: 'status' });
    const control = valueControl(s, id, e ? e.value : undefined, err);
    const reset = resetButton(s, st);
    // (a table takes the whole width: its Reset stands beside the label)
    const wide = s.type.kind === 'table';
    row.append(el(d, 'div', { class: 'cfg-head' }, [label, ...badges, chip, wide ? reset : null]), el(d, 'div', { class: 'cfg-body' }, [control, wide ? null : reset]));
    const servers = e && host.servers ? host.servers(s.id, e.value) : null;
    if (servers) row.appendChild(servers);
    const ne = noEffect(s);
    if (ne) row.appendChild(el(d, 'p', { class: 'cfg-noeffect small', 'data-cfg-noeffect': '' }, [ne]));
    if (searching && s.requires) {
      const g = gateOf(s, cls);
      if (g || s.requires.label) row.appendChild(el(d, 'p', { class: 'help small' }, [`Detail of ${s.requires.label || (g as SettingDef).label}`]));
    }
    row.appendChild(err);
    for (const x of issuesOf(s)) row.appendChild(x.node);
    return row;
  };

  const resetButton = (s: SettingDef, st: 'none' | 'inherited' | 'here'): HTMLButtonElement => {
    const reset = el(d, 'button', { type: 'button', class: 'mini cfg-reset', 'aria-label': `Reset ${s.label}: take back the value set here` }, ['Reset']) as HTMLButtonElement;
    reset.hidden = st !== 'here';
    reset.disabled = ro;
    reset.addEventListener('click', () => host.set(s.id, undefined));
    return reset;
  };

  /** A feature: the main toggle, its caption and origin, and its details while it is on (kept folded while it is off). */
  const toggleRow = (s: SettingDef): HTMLElement => {
    const st = stateOf(s);
    const e = eff.get(s.id);
    const ts = toggleState(s, look);
    const pending = ts.state !== 'on' && (state.pending as string[]).indexOf(s.id) >= 0;
    const shownOn = ts.state === 'on' || pending;
    const id = `cfg-${ids.n++}`;
    const row = el(d, 'div', { class: 'cfg-row cfg-toggle', 'data-cfg-id': s.id, 'data-cfg-state': st, 'data-cfg-on': pending ? 'pending' : ts.state });
    const caption = el(d, 'span', { class: 'cfg-caption small', id: `${id}-cap` }, [
      ts.state === 'on' ? (ts.implied ? 'On: its details are stated' : 'On') : pending ? 'On: choose a value (nothing written yet)' : ts.state === 'off' ? 'Off' : 'Off · not in the configuration',
    ]);
    if (ts.state === 'none' && !pending) caption.setAttribute('title', 'Not stated: the device keeps its own default. Turn it on, or write Off, to state it.');
    const sw = el(d, 'button', { type: 'button', role: 'switch', class: 'cfg-switch', id, 'aria-checked': shownOn ? 'true' : 'false', 'aria-label': s.label, 'aria-describedby': `${id}-cap ${id}-err` }) as HTMLButtonElement;
    sw.disabled = ro;
    sw.addEventListener('click', () => {
      const p = state.pending as string[];
      if (shownOn) {
        if (pending) p.splice(p.indexOf(s.id), 1);
        if (ts.state === 'on') host.set(s.id, offOf(s));
        else draw();
        return;
      }
      if (s.type.kind === 'bool') return host.set(s.id, true);
      // an enum or number feature: its value is chosen, never assumed
      p.push(s.id);
      draw();
      const c = root.querySelector(`[data-cfg-id="${s.id}"] .cfg-value`) as HTMLElement | null;
      if (c) c.focus();
    });
    const head: Array<Node | string> = [el(d, 'span', { class: 'cfg-label', title: `${s.meaning} Example: ${s.example}` }, [s.label]), sw, caption];
    if (s.simulated === 'yes') head.push(el(d, 'span', { class: 'cfg-badge cfg-sim', title: 'The simulation decides by this setting.' }, ['simulated']));
    if (st !== 'none') head.push(el(d, 'span', { class: `cfg-chip cfg-${st}` }, [st === 'inherited' && e ? originText(e.origin) : STATE_WORD[st]]));
    if (st === 'here') head.push(resetButton(s, st));
    if (s.secureOff && ts.state === 'none' && !pending && !ro) {
      const w = el(d, 'button', { type: 'button', class: 'link cfg-writeoff', 'data-cfg-writeoff': s.id, 'aria-label': `Write ${s.label} off: state it disabled` }, ['Write Off']);
      w.addEventListener('click', () => host.set(s.id, offOf(s)));
      head.push(w);
    }
    row.appendChild(el(d, 'div', { class: 'cfg-head cfg-toggle-head' }, head));
    const err = el(d, 'div', { class: 'field-err cfg-err', id: `${id}-err`, role: 'status' });
    // an enum or number feature that is on: its value, without the off value
    if (shownOn && s.type.kind !== 'bool') row.appendChild(el(d, 'div', { class: 'cfg-body' }, [valueControl(s, `${id}-v`, e && ts.state === 'on' ? e.value : undefined, err, true)]));
    const ne = noEffect(s);
    if (ne) row.appendChild(el(d, 'p', { class: 'cfg-noeffect small', 'data-cfg-noeffect': '' }, [ne]));
    row.appendChild(err);
    for (const x of issuesOf(s)) row.appendChild(x.node);
    // the details on this card (the rare ones are in the group's More…)
    const det = defs.filter((x) => parentOf(x) === s && !inMore(x) && (x.id !== 'logging.ntp_keys' || ntpKeysShown(look, folds)));
    if (det.length) {
      const stated = det.filter((x) => look(x.id) !== undefined);
      if (ts.state === 'on') {
        const box = el(d, 'div', { class: 'cfg-details', 'data-cfg-details': s.id, role: 'group', 'aria-label': `${s.label} details` });
        for (const x of det) if (requirementHolds(x, look, cls) || look(x.id) !== undefined) box.appendChild(isToggle(x) ? toggleRow(x) : settingRow(x, false));
        if (box.childNodes.length) row.appendChild(box);
      } else if (stated.length && ts.state === 'off') {
        const kept = el(d, 'details', { class: 'cfg-kept', 'data-cfg-kept': s.id }, [el(d, 'summary', {}, [`Off · ${stated.length} detail${stated.length === 1 ? '' : 's'} kept`])]);
        for (const x of stated) kept.appendChild(isToggle(x) ? toggleRow(x) : settingRow(x, false));
        const mine = stated.filter((x) => stateOf(x) === 'here');
        if (mine.length) {
          const secrets = mine.filter((x) => x.type.kind === 'secret' || (x.type.kind === 'table' && x.type.columns.some((c) => c.type === 'secret')));
          const clear = el(d, 'button', { type: 'button', class: 'mini cfg-clear', 'data-cfg-clear': s.id, title: `Takes back ${mine.map((x) => x.label).join(', ')}${secrets.length ? ` (with ${secrets.length} secret reference${secrets.length === 1 ? '' : 's'})` : ''}; one Undo brings them back` }, [`Clear ${mine.length} detail${mine.length === 1 ? '' : 's'}`]) as HTMLButtonElement;
          clear.disabled = ro;
          clear.addEventListener('click', () => setMany(mine.map((x) => [x.id, undefined] as [string, SettingValue | undefined])));
          kept.appendChild(clear);
        }
        if (mine.length < stated.length) kept.appendChild(el(d, 'p', { class: 'help small' }, ['Details from a profile stay: change them in the profile.']));
        row.appendChild(kept);
      } else if (stated.length) {
        // not stated, details stated: shown, each marked
        const box = el(d, 'div', { class: 'cfg-details', 'data-cfg-details': s.id, role: 'group', 'aria-label': `${s.label} details` });
        for (const x of stated) box.appendChild(isToggle(x) ? toggleRow(x) : settingRow(x, false));
        row.appendChild(box);
      }
    }
    return row;
  };

  /** Check what was typed and hand it on; a refusal is shown at the row and nothing is written. */
  const commit = (s: SettingDef, raw: unknown, err: HTMLElement): void => {
    const r = checkValue(s, raw);
    const bad = r.problems.filter((p: ValueProblem) => p.severity === 'error');
    err.textContent = r.problems.map((p) => `${p.severity === 'error' ? '' : 'Note: '}${p.at ? `Row ${p.at}: ` : ''}${p.message}`).join(' ');
    if (bad.length || r.value === undefined) return;
    const p = state.pending as string[];
    if (p.indexOf(s.id) >= 0) p.splice(p.indexOf(s.id), 1);
    host.set(s.id, r.value);
  };

  /** A value's control; `feature`: the value of a feature that is on (its off value is the switch's, not a choice here). */
  const valueControl = (s: SettingDef, id: string, value: SettingValue | undefined, err: HTMLElement, feature = false): HTMLElement => {
    const t = s.type;
    const describedby = `${id}-err`;
    if (t.kind === 'bool' || t.kind === 'enum') {
      const values = t.kind === 'bool' ? [['on', 'on'], ['off', 'off']] : t.values.filter((v) => !(feature && v === s.off)).map((v) => [v, s.id === 'management.enable_secret_form' ? secretFormText(v) : v]);
      const first = feature ? (value === undefined ? 'choose…' : '') : value === undefined ? '(not stated)' : '(take back the value set here)';
      const opts = [first ? el(d, 'option', { value: '' }, [first]) : null, ...values.map(([v, text]) => el(d, 'option', { value: v }, [text]))].filter((x): x is HTMLElement => !!x);
      const sel = el(d, 'select', { id, class: 'cfg-value', 'aria-describedby': describedby, 'aria-label': feature ? `${s.label}: value` : s.label }, opts) as HTMLSelectElement;
      sel.value = value === undefined ? '' : t.kind === 'bool' ? (value ? 'on' : 'off') : String(value);
      sel.disabled = ro;
      sel.addEventListener('change', () => {
        if (sel.value === '') return host.set(s.id, undefined);
        commit(s, t.kind === 'bool' ? sel.value === 'on' : sel.value, err);
      });
      return sel;
    }
    if (t.kind === 'banner') {
      const ta = el(d, 'textarea', { id, rows: '4', class: 'cfg-banner cfg-value', 'aria-describedby': describedby }) as HTMLTextAreaElement;
      ta.value = typeof value === 'string' ? value : '';
      ta.disabled = ro;
      ta.addEventListener('change', () => (ta.value === '' ? host.set(s.id, undefined) : commit(s, ta.value, err)));
      return ta;
    }
    if (t.kind === 'table') {
      const again = (key: string): void => { draw(); focusKey(key); };
      return settingsTable({
        doc: d, readOnly: host.readOnly, folds, look, key: keyOf, inherited: stateOf(s) === 'inherited',
        problems: issuesOf(s).map((x) => x.message), redraw: again,
        ports: host.sourcePorts || [],
        openMore: (gid) => { if (folds.more.indexOf(gid) < 0) folds.more.push(gid); },
        commit: (v, key) => { host.set(s.id, v); step(key); },
      }, s, id, value);
    }
    if (t.kind === 'vlanmap') {
      // a VLAN map is edited in the model's text for now; the card shows what is in effect
      return el(d, 'div', { class: 'cfg-readonly', id }, [value === undefined ? 'not stated' : valueText(value), ' ', el(d, 'span', { class: 'help' }, ['(edit in the model text)'])]);
    }
    if (s.id === 'aaa.authorization' && t.kind === 'list') {
      // a choice of any, whose order says nothing
      const have = Array.isArray(value) ? (value as string[]) : [];
      const box = el(d, 'div', { class: 'cfg-checks', id, role: 'group', 'aria-label': s.label, 'aria-describedby': describedby });
      for (const v of t.values || []) {
        const key = keyOf(`${s.id} ${v}`);
        const cb = el(d, 'input', { type: 'checkbox', 'data-cfg-key': key, 'data-cfg-item': v }) as HTMLInputElement;
        cb.checked = have.indexOf(v) >= 0;
        cb.disabled = ro;
        cb.addEventListener('change', () => {
          const next = (t.values || []).filter((x) => (x === v ? cb.checked : have.indexOf(x) >= 0));
          if (next.length) commit(s, next, err);
          else host.set(s.id, undefined);
          step(key);
        });
        box.appendChild(el(d, 'label', { class: 'check' }, [cb, ` ${v === 'login' ? 'User’s rights after login' : v === 'commands' ? 'Each command' : v}`]));
      }
      return box;
    }
    const input = el(d, 'input', { id, type: 'text', class: `cfg-value${t.kind === 'secret' ? ' mono' : ''}`, 'aria-describedby': describedby, 'aria-label': feature ? `${s.label}: value` : s.label, autocomplete: 'off', spellcheck: 'false' }) as HTMLInputElement;
    if (t.kind === 'secret') input.placeholder = 'a reference, e.g. vault:path (never the secret)';
    else if (t.kind === 'list') input.placeholder = t.item === 'enum' && t.values && t.values.length < 4 ? `in order: ${t.values.join(', ')}` : 'comma-separated';
    else if (t.kind === 'number') input.placeholder = feature ? `${t.min === 0 ? 1 : t.min}–${t.max}${t.unit ? ' ' + t.unit : ''}` : t.unit ? t.unit : '';
    const sug = value === undefined && host.suggest ? host.suggest(s.id) : undefined;
    if (sug) input.placeholder = sug.value;
    if (s.id === 'management.ssh_port') input.placeholder = '22';
    const order = s.id === 'aaa.console_order' ? look('aaa.authentication_order') : undefined;
    if (order !== undefined) input.placeholder = `as Authentication order: ${valueText(order)}`;
    input.value = value === undefined ? '' : valueText(value);
    input.disabled = ro;
    input.addEventListener('change', () => {
      const text = input.value.trim();
      if (text === '') return host.set(s.id, undefined);
      if (t.kind === 'number') return commit(s, Number(text), err);
      if (t.kind === 'list') return commit(s, text.split(',').map((x) => x.trim()).filter((x) => x !== ''), err);
      commit(s, text, err);
    });
    if (sug && sug.fill && !ro) {
      const use = el(d, 'button', { type: 'button', class: 'chip helper', 'data-cfg-fill': s.id, title: `Write ${sug.value}, ${sug.fill}`, 'aria-label': `Set ${s.label} to ${sug.value}, ${sug.fill}` }, [sug.value]);
      use.addEventListener('click', () => commit(s, sug.value, err));
      return el(d, 'div', { class: 'cfg-with-fill' }, [input, el(d, 'div', { class: 'helpers' }, [use])]);
    }
    return input;
  };

  search.addEventListener('input', () => { state.search = search.value; draw(); });
  if (host.readOnly) root.appendChild(el(d, 'p', { class: 'help' }, [`Read only: ${host.readOnly}`]));
  if (deviceCard) root.appendChild(renderOverview(d, defs, look, (gid, sid) => {
    const o = state.open as string[];
    if (o.indexOf(gid) < 0) o.push(gid);
    state.search = '';
    search.value = '';
    draw();
    const target = root.querySelector(`[data-cfg-id="${sid}"] .cfg-switch`) as HTMLElement | null;
    if (target) target.focus();
  }));
  if (host.profiles) root.appendChild(renderProfilePicker(host, host.profiles, host.port ? `port ${host.port}` : host.dev.id));
  root.append(el(d, 'div', { class: 'cfg-tools' }, [search]), mark, list);
  draw();
  return root;
}

/** The features the overview names: the top-level toggles (no detail of another feature), in group order. */
const MONITOR_FIRST = ['snmp.enabled', 'logging.ntp', 'logging.syslog', 'aaa.enabled'];

/**
 * "What is on" at the top of a device's card: the features that are on (with an enum's or number's value), the ones
 * written off, and the ones not in the configuration (Telnet, HTTP … and the monitoring ones first, marked: the device
 * keeps its defaults). Each name is a button that opens its group and focuses its switch. Counts and values only: a
 * secret never appears here.
 */
export function renderOverview(d: Document, defs: SettingDef[], look: Lookup, go: (group: GroupId, id: string) => void): HTMLElement {
  const feats = defs.filter((s) => isToggle(s) && !s.requires);
  const byGroup = (a: SettingDef, b: SettingDef): number => GROUPS.findIndex((g) => g.id === settingGroup(a)) - GROUPS.findIndex((g) => g.id === settingGroup(b));
  feats.sort(byGroup);
  const on = feats.filter((s) => toggleState(s, look).state === 'on');
  const off = feats.filter((s) => toggleState(s, look).state === 'off');
  const none = feats.filter((s) => toggleState(s, look).state === 'none');
  const risky = (s: SettingDef): boolean => !!s.secureOff || MONITOR_FIRST.indexOf(s.id) >= 0;
  none.sort((a, b) => (risky(a) === risky(b) ? byGroup(a, b) : risky(a) ? -1 : 1));
  const name = (s: SettingDef, extra = ''): HTMLElement => {
    const b = el(d, 'button', { type: 'button', class: 'link cfg-ov-item', 'data-cfg-goto': s.id }, [s.label, extra]);
    b.addEventListener('click', () => go(settingGroup(s), s.id));
    return b;
  };
  const line = (items: HTMLElement[]): Array<Node | string> => {
    const out: Array<Node | string> = [];
    items.forEach((x, i) => { if (i) out.push(' · '); out.push(x); });
    return out;
  };
  const dl = el(d, 'dl', { class: 'cfg-overview', 'data-cfg-overview': '', 'aria-label': 'What is configured' });
  const row = (key: string, kind: string, items: Array<Node | string>): void => {
    dl.append(el(d, 'dt', { 'data-cfg-ov': kind }, [key]), el(d, 'dd', { 'data-cfg-ov': kind }, items));
  };
  row('On', 'on', on.length ? line(on.map((s) => name(s, onText(s, look(s.id))))) : ['nothing']);
  row('Off', 'off', off.length ? line(off.map((s) => name(s))) : ['nothing written off']);
  const marked = none.filter(risky);
  const shown = none.slice(0, Math.max(8, marked.length));
  const items: Array<Node | string> = [];
  shown.forEach((s, i) => {
    if (i) items.push(' · ');
    if (risky(s)) items.push(el(d, 'span', { class: 'cfg-ov-warn', title: s.secureOff ? `${s.label} is not stated: the device keeps its own default, which is often on` : `${s.label} is not stated: the device keeps its own default` }, [icon(d, 'warning')]));
    items.push(name(s));
  });
  if (none.length > shown.length) items.push(` · and ${none.length - shown.length} more`);
  if (!none.length) items.push('every feature is stated');
  else items.push(el(d, 'span', { class: 'cfg-ov-note' }, [' — the device keeps its own defaults']));
  row('Not in the configuration', 'none', items);
  return dl;
}
