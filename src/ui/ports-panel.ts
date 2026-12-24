/**
 * Edit several ports: the panel that stands in the Inspector in place of a device's Interfaces & VLANs section. The ports
 * are a strip of tiles in the device's order (click, Shift+click a run, drag; the arrow keys, Space, Shift+arrows), then
 * one of five actions with its values, then the preview: one line per change with the ports it concerns, and one line per
 * reason for the ports left alone. Nothing changes before Apply, which is one undo step for every port.
 *
 * DOM only: it reads the ports and previews through `PortsPanelHost`, which also writes. What the person chose lives in
 * `PortsState`, so the panel is the same after the Inspector is drawn again. Nothing is chosen for the person: an action's
 * values start empty and the preview says what is missing. Model text reaches the page only as text nodes and attributes.
 */
import { portRuns } from '../model/derive';
import { el } from './dom';
import { plural } from './plural';

/** What a port is, as its tile shows it. */
export interface PortTile {
  id: string;
  mode: 'access' | 'trunk' | 'routed' | 'none';
  /** an access port's VLAN */
  vlan?: number;
  /** the mode in words: "access VLAN 10", "trunk 10, 20 (native 10)" */
  text: string;
  /** what its cable goes to ('' no cable) */
  peer: string;
  /** `admin_state: down` is written */
  down: boolean;
}

export type PortsAction = 'access' | 'trunk' | 'trunk-vlan' | 'state' | 'profile';

/** One complete change, as the host previews and applies it. */
export type PortsOp =
  | { kind: 'access'; vlan: number }
  | { kind: 'trunk'; vlans: number[]; native?: number }
  | { kind: 'add' | 'remove'; vlan: number }
  | { kind: 'state'; state: 'up' | 'down' }
  | { kind: 'profile'; id: string };

/** What an operation does to the chosen ports: the ports of each change, and of each reason to leave a port alone. */
export interface PortsPreview {
  changes: Array<{ text: string; ports: string[] }>;
  left: Array<{ reason: string; ports: string[] }>;
}

export interface PortsPanelHost {
  doc: Document;
  device: string;
  /** the physical ports, in the device's order */
  tiles: PortTile[];
  /** the device's VLANs with their networks in words ("Guest LAN (lan20)", '' none) */
  vlans: ReadonlyArray<{ id: number; name: string }>;
  /** the model's port profiles (none: the action is not offered) */
  profiles: ReadonlyArray<{ id: string; label?: string }>;
  /** why nothing can be changed now ('' when it can) */
  locked: string;
  preview(ports: string[], op: PortsOp): PortsPreview;
  /** write it as one undo step; the Inspector is drawn again */
  apply(ports: string[], op: PortsOp): void;
  /** the chosen ports changed (their marks in the diagram) */
  selected(ports: string[]): void;
  /** Back, Esc: the device's section again */
  close(): void;
  /** say something to a screen reader, from a live region outside this panel */
  announce(text: string): void;
}

/** What the person chose; it outlives a redraw of the panel. */
export interface PortsState {
  device: string;
  chosen: Set<string>;
  /** the tile the keyboard is on */
  at: string;
  /** where a run starts (Shift), and what was chosen before it */
  anchor: string;
  before: Set<string>;
  action: PortsAction;
  vlan: string;
  vlans: string;
  native: string;
  change: '' | 'add' | 'remove';
  adminState: '' | 'up' | 'down';
  profile: string;
  pickVlan: string;
}

export function newPortsState(device: string, chosen: string[] = []): PortsState {
  const first = chosen[0] || '';
  return { device, chosen: new Set(chosen), at: first, anchor: first, before: new Set(), action: 'access', vlan: '', vlans: '', native: '', change: '', adminState: '', profile: '', pickVlan: '' };
}

/** How many of the device's VLANs are offered as buttons; the field's list has them all. */
const VLAN_CHIPS = 12;

const ACTIONS: ReadonlyArray<{ id: PortsAction; label: string; help: string }> = [
  { id: 'access', label: 'Access VLAN', help: 'Each port becomes an access port of this one VLAN.' },
  { id: 'trunk', label: 'Trunk VLANs', help: 'Each port becomes a trunk of exactly these VLANs.' },
  { id: 'trunk-vlan', label: 'VLAN on trunks', help: 'Only trunks change; an access port is left alone.' },
  { id: 'state', label: 'Enable / disable', help: 'Writes the ports’ administrative state.' },
  { id: 'profile', label: 'Port profile', help: 'Added after a port’s other profiles; its own values still win.' },
];

/** "10, 20, 30-39" as VLAN IDs, or what is wrong with it. */
export function parseVlanList(t: string): number[] | string {
  const out = new Set<number>();
  for (const part of t.split(/[\s,]+/).filter((x) => x)) {
    const shown = part.length > 20 ? part.slice(0, 20) + '…' : part;
    const m = /^(\d{1,4})(?:[-–](\d{1,4}))?$/.exec(part);
    if (!m) return `“${shown}” is no VLAN ID (1–4094) or range such as 30-39.`;
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : a;
    if (a < 1 || b > 4094) return `“${shown}” is outside 1–4094.`;
    if (b < a) return `“${shown}” ends before it starts.`;
    for (let v = a; v <= b; v++) out.add(v);
  }
  return Array.from(out).sort((x, y) => x - y);
}

/** The complete operation the state describes; or what is still missing (`hint`) or wrong (`error`). */
export function opOf(s: PortsState): { op: PortsOp } | { hint: string } | { error: string } {
  const one = (text: string, what: string): { v: number } | { error: string } => {
    const l = parseVlanList(text);
    if (typeof l === 'string') return { error: l };
    return l.length === 1 ? { v: l[0] } : { error: `${what} is one VLAN ID.` };
  };
  if (s.action === 'state') return s.adminState ? { op: { kind: 'state', state: s.adminState } } : { hint: 'Choose Enable or Disable.' };
  if (s.action === 'profile') return s.profile ? { op: { kind: 'profile', id: s.profile } } : { hint: 'Choose a port profile.' };
  if (s.action === 'trunk') {
    if (!s.vlans.trim()) return { hint: 'Choose or type the VLANs of the trunks.' };
    const l = parseVlanList(s.vlans);
    if (typeof l === 'string') return { error: l };
    if (!l.length) return { hint: 'Choose or type the VLANs of the trunks.' };
    if (!s.native.trim()) return l.length > 1 ? { op: { kind: 'trunk', vlans: l } } : { error: 'A trunk needs two VLANs or more, or a native VLAN; for one VLAN use Access VLAN.' };
    const n = one(s.native, 'The native VLAN');
    return 'error' in n ? n : { op: { kind: 'trunk', vlans: l, native: n.v } };
  }
  if (s.action === 'trunk-vlan' && !s.change) return { hint: 'Choose Add or Remove.' };
  if (!s.vlan.trim()) return { hint: 'Choose or type a VLAN.' };
  const v = one(s.vlan, 'This');
  if ('error' in v) return v;
  return { op: s.action === 'access' ? { kind: 'access', vlan: v.v } : { kind: s.change as 'add' | 'remove', vlan: v.v } };
}

/** The number a tile shows for its port: what follows the last "/" of its name, else its last digits, else its end. */
export function shortPort(id: string): string {
  const tail = id.slice(id.lastIndexOf('/') + 1);
  if (tail !== id && tail) return tail.slice(-5);
  let k = id.length;
  while (k > 0 && id[k - 1] >= '0' && id[k - 1] <= '9') k--;
  return (k < id.length ? id.slice(k) : id).slice(-5);
}

const TAG = { access: '', trunk: 'T', routed: 'R', none: '–' } as const;

export const tileName = (t: PortTile): string => `${t.id}, ${t.text}, ${t.peer ? `cable to ${t.peer}` : 'no cable'}${t.down ? ', disabled' : ''}`;

const runs = (ports: string[]): string => portRuns(ports).map((r) => r.text).join(', ');

export function renderPortsPanel(h: PortsPanelHost, s: PortsState): HTMLElement {
  const d = h.doc;
  const e = (tag: string, attrs: { [k: string]: string | null } = {}, kids: Array<Node | string | null> = []): HTMLElement => el(d, tag, attrs, kids);
  const ids = h.tiles.map((t) => t.id);
  // (an undo or an edit elsewhere may have taken a port away)
  for (const p of Array.from(s.chosen)) if (ids.indexOf(p) < 0) s.chosen.delete(p);
  if (ids.indexOf(s.at) < 0) s.at = ids[0] || '';
  if (ids.indexOf(s.anchor) < 0) s.anchor = s.at;
  if (s.action === 'profile' && !h.profiles.length) s.action = 'access';
  const chosen = (): string[] => ids.filter((p) => s.chosen.has(p));

  const back = e('button', { type: 'button', id: 'ports-back', class: 'mini', title: 'Back to the device (Esc)' }, ['‹ Back']);
  back.addEventListener('click', () => h.close());
  const root = e('section', { id: 'ports-panel', class: 'fgroup ports-panel', 'data-group': 'ports-panel', 'aria-labelledby': 'ports-title' }, [
    e('div', { class: 'ports-head' }, [back, e('h4', { class: 'fgroup-title', id: 'ports-title' }, [`Edit several ports of ${h.device}`])]),
  ]);
  root.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape') return;
    ev.preventDefault();
    ev.stopPropagation();
    h.close();
  });
  if (!ids.length) {
    root.appendChild(e('p', { class: 'muted small' }, ['This device has no ports.']));
    return root;
  }

  // ---------------------------------------------------------------- the ports
  const count = e('span', { class: 'ports-count muted small', id: 'ports-count' });
  const strip = e('div', { id: 'ports-strip', class: 'ports-strip', role: 'group', 'aria-label': `Ports of ${h.device}`, 'aria-describedby': 'ports-keys' });
  const tiles = new Map<string, HTMLButtonElement>();
  for (const t of h.tiles) {
    const name = tileName(t);
    const b = e('button', { type: 'button', class: `port-tile pt-${t.mode}${t.peer ? '' : ' pt-free'}${t.down ? ' pt-down' : ''}`, 'data-port': t.id, 'aria-label': name, title: name }, [
      e('span', { class: 'pt-num' }, [shortPort(t.id)]),
      e('span', { class: 'pt-tag' }, [t.mode === 'access' ? String(t.vlan) : TAG[t.mode]]),
    ]) as HTMLButtonElement;
    tiles.set(t.id, b);
    strip.appendChild(b);
  }
  /** the ports from one tile to another, in the device's order */
  const between = (a: string, b: string): string[] => {
    const i = ids.indexOf(a);
    const j = ids.indexOf(b);
    return i < 0 || j < 0 ? [] : ids.slice(Math.min(i, j), Math.max(i, j) + 1);
  };
  const extend = (to: string): void => {
    s.chosen = new Set(Array.from(s.before).concat(between(s.anchor, to)));
    s.at = to;
  };
  const toggle = (p: string): void => {
    if (s.chosen.has(p)) s.chosen.delete(p);
    else s.chosen.add(p);
    s.at = s.anchor = p;
    s.before = new Set(s.chosen);
  };
  const tileAt = (t: EventTarget | null): string => {
    const b = t && (t as Element).closest ? (t as Element).closest('.port-tile') : null;
    return b && strip.contains(b) ? (b.getAttribute('data-port') as string) : '';
  };
  // a press that moves onto another tile chooses the run between them; the click that may follow is then not a toggle
  let press: { from: string; dragged: boolean } | null = null;
  let swallow = false;
  strip.addEventListener('pointerdown', (ev) => {
    swallow = false;
    press = ev.button === 0 && !ev.shiftKey && ev.pointerType !== 'touch' && tileAt(ev.target) ? { from: tileAt(ev.target), dragged: false } : null;
    if (press) s.before = new Set(s.chosen);
  });
  strip.addEventListener('pointerover', (ev) => {
    if (!press) return;
    if (!(ev.buttons & 1)) {
      press = null;
      return;
    }
    const p = tileAt(ev.target);
    if (!p || (p === press.from && !press.dragged)) return;
    press.dragged = true;
    swallow = true;
    s.anchor = press.from;
    extend(p);
    sync();
  });
  strip.addEventListener('click', (ev) => {
    const p = tileAt(ev.target);
    press = null;
    if (!p || swallow) {
      swallow = false;
      return;
    }
    if (ev.shiftKey && s.anchor) extend(p);
    else toggle(p);
    sync();
  });
  strip.addEventListener('keydown', (ev) => {
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    // (from the tile that has the focus, whatever put it there)
    const on = tileAt(ev.target);
    if (on && on !== s.at) {
      s.at = s.anchor = on;
      s.before = new Set(s.chosen);
    }
    const i = ids.indexOf(s.at);
    const all = Array.from(tiles.values());
    const top = all[0].offsetTop;
    const cols = Math.max(1, all.filter((b) => b.offsetTop === top).length);
    const step = ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols } as { [k: string]: number })[ev.key];
    const to = ev.key === 'Home' ? 0 : ev.key === 'End' ? ids.length - 1 : step === undefined ? -1 : i + step;
    if (step === undefined && ev.key !== 'Home' && ev.key !== 'End') return;
    // (an arrow never pans the diagram from here)
    ev.preventDefault();
    ev.stopPropagation();
    if (to < 0 || to >= ids.length) return;
    if (ev.shiftKey) extend(ids[to]);
    else {
      s.at = s.anchor = ids[to];
      s.before = new Set(s.chosen);
    }
    sync();
    (tiles.get(s.at) as HTMLElement).focus();
  });

  const pick = (id: string, label: string, title: string, ports: () => string[]): HTMLButtonElement => {
    const b = e('button', { type: 'button', class: 'mini', 'data-pick': id, title }, [label]) as HTMLButtonElement;
    b.addEventListener('click', () => {
      const ps = ports();
      s.chosen = new Set(ps);
      s.before = new Set(ps);
      if (ps.length) s.at = s.anchor = ps[0];
      sync();
    });
    return b;
  };
  const by = (f: (t: PortTile) => boolean): string[] => h.tiles.filter(f).map((t) => t.id);
  const accessVlans = Array.from(new Set(h.tiles.filter((t) => t.mode === 'access').map((t) => t.vlan as number))).sort((a, b) => a - b);
  const vlanName = (v: number): string => {
    const k = h.vlans.find((x) => x.id === v);
    return k && k.name ? `${v} · ${k.name}` : String(v);
  };
  if (accessVlans.map(String).indexOf(s.pickVlan) < 0) s.pickVlan = accessVlans.length ? String(accessVlans[0]) : '';
  const pickSel = e('select', { id: 'ports-pick-vlan', 'aria-label': 'VLAN of the access ports to choose' }, accessVlans.map((v) => e('option', { value: String(v) }, [vlanName(v)]))) as HTMLSelectElement;
  pickSel.value = s.pickVlan;
  const pickAccess = pick('access-vlan', 'Access in VLAN', 'Choose every access port of this VLAN', () => by((t) => t.mode === 'access' && String(t.vlan) === s.pickVlan));
  pickSel.addEventListener('change', () => {
    s.pickVlan = pickSel.value;
    pickAccess.click();
  });
  const none = pick('none', 'None', 'Choose no port', () => []);
  root.append(
    e('div', { class: 'ports-picks', role: 'group', 'aria-label': 'Choose ports' }, [
      pick('all', 'All', 'Choose every port', () => ids.slice()),
      by((t) => t.mode === 'trunk').length ? pick('trunks', 'Trunks', 'Choose every trunk', () => by((t) => t.mode === 'trunk')) : null,
      accessVlans.length ? e('span', { class: 'ports-pick-vlan' }, [pickAccess, pickSel]) : null,
      by((t) => !t.peer).length ? pick('uncabled', 'Without a cable', 'Choose every port without a cable', () => by((t) => !t.peer)) : null,
      none,
    ]),
    strip,
    e('div', { class: 'ports-foot' }, [count, e('span', { class: 'muted small', id: 'ports-keys' }, ['T trunk · R routed · dashed: no cable. Shift+click or drag: a run.'])]),
  );

  // --------------------------------------------------------------- the action
  const field = (label: string, control: HTMLElement, id: string): HTMLElement => e('div', { class: 'field' }, [e('label', { for: id }, [label]), control]);
  const input = (id: string, key: 'vlan' | 'vlans' | 'native', placeholder: string, list: boolean): HTMLInputElement => {
    const x = e('input', { type: 'text', id, autocomplete: 'off', spellcheck: 'false', placeholder, list: list ? 'ports-vlan-list' : null, 'aria-describedby': 'ports-msg' }) as HTMLInputElement;
    x.value = s[key];
    x.addEventListener('input', () => {
      s[key] = x.value;
      sync();
    });
    x.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter' || apply.disabled) return;
      ev.preventDefault();
      apply.click();
    });
    return x;
  };
  /** the device's VLANs as buttons: they set the field, or (several) put a VLAN into the list and take it out */
  const chips = (key: 'vlan' | 'vlans', field: HTMLInputElement): HTMLElement | null => {
    if (!h.vlans.length) return null;
    const box = e('div', { class: 'helpers', role: 'group', 'aria-label': `VLANs of ${h.device}` });
    for (const v of h.vlans.slice(0, VLAN_CHIPS)) {
      const b = e('button', { type: 'button', class: 'chip helper', 'data-vlan': String(v.id), 'aria-pressed': 'false' }, [vlanName(v.id)]);
      b.addEventListener('click', () => {
        if (key === 'vlan') s.vlan = String(v.id);
        else {
          const now = parseVlanList(s.vlans);
          // (a list with a mistake in it is not rewritten: the message under it says what to correct)
          if (typeof now === 'string') return;
          s.vlans = compactIds(now.indexOf(v.id) >= 0 ? now.filter((x) => x !== v.id) : now.concat(v.id));
        }
        field.value = s[key];
        sync();
      });
      box.appendChild(b);
    }
    if (h.vlans.length > VLAN_CHIPS) box.appendChild(e('span', { class: 'muted small' }, [`and ${h.vlans.length - VLAN_CHIPS} more: type or open the field’s list`]));
    return box;
  };
  /** buttons of which one is pressed */
  const choice = <T extends string>(label: string, attr: string, opts: Array<[T, string]>, set: (v: T) => void): HTMLElement =>
    e('div', { class: 'ports-choice', role: 'group', 'aria-label': label }, opts.map(([v, text]) => {
      const b = e('button', { type: 'button', class: 'mini', [attr]: v, 'aria-pressed': 'false' }, [text]);
      b.addEventListener('click', () => {
        set(v);
        sync();
      });
      return b;
    }));
  const offered = ACTIONS.filter((a) => a.id !== 'profile' || h.profiles.length > 0);
  const acts = e('div', { class: 'ports-actions', role: 'radiogroup', 'aria-label': 'What to change' });
  const setAction = (a: PortsAction, focus: boolean): void => {
    s.action = a;
    drawValues();
    sync();
    if (focus) (acts.querySelector(`[data-ports-action="${a}"]`) as HTMLElement).focus();
  };
  for (const a of offered) {
    const b = e('button', { type: 'button', role: 'radio', class: 'ports-action', 'data-ports-action': a.id, 'aria-checked': 'false' }, [a.label]);
    b.addEventListener('click', () => setAction(a.id, false));
    acts.appendChild(b);
  }
  acts.addEventListener('keydown', (ev) => {
    const step = ev.key === 'ArrowRight' || ev.key === 'ArrowDown' ? 1 : ev.key === 'ArrowLeft' || ev.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    ev.preventDefault();
    ev.stopPropagation();
    const i = offered.findIndex((a) => a.id === s.action);
    setAction(offered[(i + step + offered.length) % offered.length].id, true);
  });
  const values = e('div', { class: 'ports-values' });
  const drawValues = (): void => {
    values.textContent = '';
    const a = ACTIONS.find((x) => x.id === s.action) as (typeof ACTIONS)[number];
    if (s.action === 'trunk-vlan') values.appendChild(choice('Add or remove', 'data-vlan-change', [['add', 'Add'], ['remove', 'Remove']], (v: 'add' | 'remove') => (s.change = v)));
    if (s.action === 'access' || s.action === 'trunk-vlan') {
      const x = input('ports-vlan', 'vlan', 'a VLAN ID', true);
      values.append(field('VLAN', x, 'ports-vlan'));
      const c = chips('vlan', x);
      if (c) values.appendChild(c);
    } else if (s.action === 'trunk') {
      const x = input('ports-vlans', 'vlans', '10, 20, 30-39', false);
      values.append(field('VLANs', x, 'ports-vlans'));
      const c = chips('vlans', x);
      if (c) values.appendChild(c);
      values.appendChild(field('Native VLAN (optional)', input('ports-native', 'native', 'none', true), 'ports-native'));
    } else if (s.action === 'state') {
      values.appendChild(choice('Enable or disable', 'data-port-state', [['up', 'Enable'], ['down', 'Disable']], (v: 'up' | 'down') => (s.adminState = v)));
    } else {
      const sel = e('select', { id: 'ports-profile' }, [e('option', { value: '' }, ['Select port profile'])].concat(h.profiles.map((p) => e('option', { value: p.id }, [p.label && p.label !== p.id ? `${p.label} (${p.id})` : p.id])))) as HTMLSelectElement;
      sel.value = h.profiles.some((p) => p.id === s.profile) ? s.profile : (s.profile = '');
      sel.addEventListener('change', () => {
        s.profile = sel.value;
        sync();
      });
      values.appendChild(field('Port profile', sel, 'ports-profile'));
    }
    values.appendChild(e('p', { class: 'help' }, [a.help]));
  };
  const msg = e('p', { id: 'ports-msg', class: 'ports-msg small' });
  const prev = e('ul', { id: 'ports-preview', class: 'ports-preview', 'aria-label': 'Preview' });
  const apply = e('button', { type: 'button', id: 'ports-apply', class: 'primary', title: h.locked || 'One undo step for every port' }, ['Apply']) as HTMLButtonElement;
  root.append(acts, e('datalist', { id: 'ports-vlan-list' }, h.vlans.map((v) => e('option', { value: String(v.id) }, [vlanName(v.id)]))), values, msg, prev, e('div', { class: 'modal-btns' }, [apply]));
  apply.addEventListener('click', () => {
    const o = opOf(s);
    if (!apply.disabled && 'op' in o) h.apply(chosen(), o.op);
  });

  // ------------------------------------------------- what follows from the state
  let said = '';
  let marked: string | null = null;
  const sync = (quiet = false): void => {
    const ps = chosen();
    tiles.forEach((b, id) => {
      b.setAttribute('aria-pressed', s.chosen.has(id) ? 'true' : 'false');
      b.tabIndex = id === s.at ? 0 : -1;
    });
    count.textContent = `${ps.length} of ${plural(ids.length, 'port')} chosen`;
    none.disabled = !ps.length;
    acts.querySelectorAll('[role="radio"]').forEach((b) => {
      const on = b.getAttribute('data-ports-action') === s.action;
      b.setAttribute('aria-checked', on ? 'true' : 'false');
      (b as HTMLElement).tabIndex = on ? 0 : -1;
    });
    const press1 = (attr: string, on: (v: string) => boolean): void => values.querySelectorAll(`[${attr}]`).forEach((b) => b.setAttribute('aria-pressed', on(b.getAttribute(attr) as string) ? 'true' : 'false'));
    press1('data-vlan-change', (v) => v === s.change);
    press1('data-port-state', (v) => v === s.adminState);
    const list = s.action === 'trunk' ? parseVlanList(s.vlans) : [];
    press1('data-vlan', (v) => (s.action === 'trunk' ? typeof list !== 'string' && list.indexOf(Number(v)) >= 0 : s.vlan.trim() === v));
    const key = ps.join('\n');
    if (key !== marked) {
      marked = key;
      h.selected(ps);
    }
    // the preview
    prev.textContent = '';
    const o = opOf(s);
    const text = !ps.length ? 'Choose the ports to change.' : 'hint' in o ? o.hint : 'error' in o ? o.error : '';
    // (a mistake in a field is said even before a port is chosen)
    const wrong = 'error' in o;
    msg.textContent = wrong ? o.error : text;
    msg.className = `ports-msg small ${wrong ? 'field-err' : 'muted'}`;
    msg.hidden = !msg.textContent;
    let done = msg.textContent || '';
    apply.disabled = true;
    if (ps.length && 'op' in o) {
      const p = h.preview(ps, o.op);
      const line = (kind: 'change' | 'left', ports: string[], what: string): string => {
        const head = kind === 'change' ? `${plural(ports.length, 'port')}: ${what}` : `${plural(ports.length, 'port')} left alone: ${what}`;
        prev.appendChild(e('li', { 'data-preview': kind, class: kind === 'left' ? 'muted' : '' }, [`${head} (${runs(ports)})`]));
        return head;
      };
      const lines = p.changes.map((c) => line('change', c.ports, c.text)).concat(p.left.map((c) => line('left', c.ports, c.reason)));
      done = (p.changes.length ? '' : 'Nothing changes. ') + lines.join('. ');
      apply.disabled = !!h.locked || !p.changes.length;
    }
    if (done !== said && !quiet) h.announce(`${plural(ps.length, 'port')} chosen. ${done}`);
    said = done;
  };
  drawValues();
  sync(true);
  return root;
}

/** The focus on the tile the keyboard is on (when the panel opens, and after Apply). */
export function focusPortsPanel(root: ParentNode): void {
  const t = (root.querySelector('#ports-strip .port-tile[tabindex="0"]') || root.querySelector('#ports-back')) as HTMLElement | null;
  if (t) t.focus({ preventScroll: true });
}

function compactIds(vs: number[]): string {
  const xs = vs.slice().sort((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < xs.length; i++) {
    let j = i;
    while (j + 1 < xs.length && xs[j + 1] === xs[j] + 1) j++;
    if (j > i + 1) out.push(`${xs[i]}-${xs[j]}`);
    else for (let k = i; k <= j; k++) out.push(String(xs[k]));
    i = j;
  }
  return out.join(', ');
}

// ------------------------------------------------------- the marks in the diagram

export const PORT_MARKS_ID = 'port-pick-marks';

/**
 * Mark the chosen ports on their device in the diagram (null, or none: no marks). Screen only: App.buildExport removes
 * the layer, and it takes no pointer events.
 */
export function drawPortMarks(viewport: Element, doc: Document, device: string, ports: readonly string[]): void {
  const old = doc.getElementById(PORT_MARKS_ID);
  if (old) old.remove();
  if (!ports.length) return;
  const want = new Map(ports.map((p) => [`iface:${device}:${p}`, p]));
  const ns = 'http://www.w3.org/2000/svg';
  const layer = doc.createElementNS(ns, 'g');
  layer.setAttribute('id', PORT_MARKS_ID);
  layer.setAttribute('aria-hidden', 'true');
  // a cabled port is a square on the edge; one without a cable a chip inside the box (a group around its frame)
  viewport.querySelectorAll('rect.port[data-ref], rect.lport[data-ref], g.port-chip[data-ref]').forEach((x) => {
    const p = want.get(x.getAttribute('data-ref') as string);
    const r = x.tagName.toLowerCase() === 'g' ? x.querySelector('rect') : x;
    if (p === undefined || !r) return;
    const n = (k: string): number => Number(r.getAttribute(k)) || 0;
    const m = doc.createElementNS(ns, 'rect');
    const at: { [k: string]: string } = { class: 'port-pick-mark', 'data-port': p, x: String(n('x') - 3), y: String(n('y') - 3), width: String(n('width') + 6), height: String(n('height') + 6), rx: '3' };
    for (const k of Object.keys(at)) m.setAttribute(k, at[k]);
    layer.appendChild(m);
  });
  if (layer.firstChild) viewport.appendChild(layer);
}
