/**
 * Edit several ports…: one dialog for the ports of a device. Its ports are shown at once as compact tiles in the device's
 * order (click, Shift+click a run, drag; the arrow keys, Space, Shift+arrows; a filter), each with a switch that enables or
 * disables that port with one click (one undo step). Below them: what the chosen ports get (an access VLAN, a whole VLAN
 * list, VLANs added or removed, a port profile). Under the scrolling part, right above Apply and so always in view: the
 * preview, one line per change and one per reason for the ports left alone, or what is missing or wrong while Apply is
 * unavailable; then what was done. Nothing of that changes before Apply, which is one undo step for every port; the dialog
 * stays open for the next change.
 *
 * DOM only: it reads the ports and previews through `PortsDialogHost`, which also writes. Nothing is chosen for the person:
 * an action's values start empty and the preview says what is missing. Model text reaches the page only as text nodes and
 * attributes.
 */
import { DialogOpts } from './dialogs';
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
  /** what its cable goes to ("pc1:eth0", '' no cable); an aggregate's "2 member ports" */
  peer: string;
  /** an aggregate (a bond, a LAG): it has no cable of its own */
  aggregate?: boolean;
  /** its `admin_state` ('' not stated: the device's default, enabled in the simulation) */
  state: 'up' | 'down' | '';
}

export type PortsAction = 'access' | 'trunk' | 'add' | 'remove' | 'profile';

/** One complete change, as the host previews and applies it. */
export type PortsOp =
  | { kind: 'access'; vlan: number }
  | { kind: 'trunk'; vlans: number[]; native?: number }
  | { kind: 'add' | 'remove'; vlans: number[] }
  | { kind: 'state'; state: 'up' | 'down' }
  | { kind: 'profile'; id: string };

/** What an operation does to the chosen ports, as finished lines: one per change, one per reason to leave ports alone. */
export interface PortsPreview {
  changes: string[];
  left: string[];
}

export interface PortsDialogHost {
  doc: Document;
  device: string;
  /** the ports as they are now, in the device's order, then its aggregates */
  tiles(): PortTile[];
  /** may its ports carry VLANs (else only a port profile is offered)? */
  carriesVlans: boolean;
  /** the VLANs the model knows now, with a network's name ('' none) */
  vlans(): ReadonlyArray<{ id: number; name: string }>;
  /** the model's port profiles (none: the action is not offered) */
  profiles: ReadonlyArray<{ id: string; label?: string }>;
  preview(ports: string[], op: PortsOp): PortsPreview;
  /** write it as one undo step; what was done, in words ('' refused) */
  apply(ports: string[], op: PortsOp): string;
  /** take the last step back */
  undo(): void;
  /** the chosen ports changed (their marks in the diagram) */
  selected(ports: string[]): void;
}

const ACTIONS: ReadonlyArray<{ id: PortsAction; label: string; help: string }> = [
  { id: 'access', label: 'Access VLAN', help: 'One untagged VLAN: it replaces the VLANs of every chosen port.' },
  { id: 'trunk', label: 'Set VLAN list', help: 'Replaces the whole list: every chosen port becomes a trunk of exactly these VLANs.' },
  { id: 'add', label: 'Add VLANs', help: 'Adds these VLANs to every chosen port and keeps its others. An access port becomes a trunk; its own VLAN stays untagged.' },
  { id: 'remove', label: 'Remove VLANs', help: 'Takes these VLANs off every chosen port and keeps its others. One VLAN left makes an access port; 1-4094 removes them all.' },
  { id: 'profile', label: 'Port profile', help: 'Added after a port’s other profiles; its own values still win.' },
];

/** The dashes a person pastes from a document or a web page, read as "-". */
const DASHES = /[\u2010-\u2015\u2212]/g;

/** "10, 20, 30-39" as VLAN IDs, or what is wrong with it. Spaces around a range's dash are fine: "30 - 39". */
export function parseVlanList(t: string): number[] | string {
  const out = new Set<number>();
  const tokens = t.replace(DASHES, '-').match(/[^\s,;-]+|[,;-]/g) || [];
  for (let k = 0; k < tokens.length; k++) {
    if (tokens[k] === ',' || tokens[k] === ';') continue;
    // (an entry is one word, or everything a dash joins)
    let part = tokens[k];
    while (k + 1 < tokens.length && tokens[k + 1] !== ',' && tokens[k + 1] !== ';' && (tokens[k] === '-' || tokens[k + 1] === '-')) part += tokens[++k];
    const shown = part.length > 20 ? part.slice(0, 20) + '…' : part;
    const m = /^(\d{1,4})(?:-(\d{1,4}))?$/.exec(part);
    if (!m) return `“${shown}” is not a VLAN ID (1–4094) or a range such as 100-110.`;
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : a;
    if (a < 1 || b > 4094) return `“${shown}” is not a VLAN ID: they go from 1 to 4094.`;
    if (b < a) return `“${shown}” ends before it starts.`;
    for (let v = a; v <= b; v++) out.add(v);
  }
  return Array.from(out).sort((x, y) => x - y);
}

/** The number a tile shows for its port: what follows the last "/" of its name, else its last digits, else its end. */
export function shortPort(id: string): string {
  const tail = id.slice(id.lastIndexOf('/') + 1);
  if (tail !== id && tail) return tail.slice(-5);
  let k = id.length;
  while (k > 0 && id[k - 1] >= '0' && id[k - 1] <= '9') k--;
  return (k < id.length ? id.slice(k) : id).slice(-5);
}

/**
 * What each tile is called: the short number while that tells the device's ports apart, with the name's first letters where
 * it doesn't (Gi1, Te1, Po1), else the end of the whole name (a stack's 1/0/1 and 2/0/1).
 */
export function tileLabels(ids: readonly string[]): string[] {
  const letters = (id: string): string => (/^[A-Za-z]{1,2}/.exec(id) || [''])[0];
  const ways: Array<(id: string) => string> = [shortPort, (id) => (/^\d/.test(shortPort(id)) ? letters(id) : '') + shortPort(id)];
  for (const w of ways) {
    const out = ids.map(w);
    if (new Set(out).size === out.length) return out;
  }
  return ids.map((id) => id.slice(-7));
}

const TAG = { access: '', trunk: 'T', routed: 'R', none: '–' } as const;

const stateWord = (t: PortTile): string => (t.state === 'down' ? 'disabled' : t.state === 'up' ? 'enabled' : 'enabled (not stated)');
const cableWord = (t: PortTile): string => (t.aggregate ? t.peer : t.peer ? `cable to ${t.peer}` : 'no cable');
export const tileName = (t: PortTile): string => `${t.id}, ${t.text}, ${cableWord(t)}${t.state === 'down' ? ', disabled' : ''}`;

/** Show the dialog, with these ports chosen; it resolves when it is closed. `showDialog` is the host's dialog. */
export async function editPorts(h: PortsDialogHost, showDialog: (o: DialogOpts) => Promise<string>, preselect: string[]): Promise<void> {
  const d = h.doc;
  const e = (tag: string, attrs: { [k: string]: string | null } = {}, kids: Array<Node | string | null> = []): HTMLElement => el(d, tag, attrs, kids);
  let now = h.tiles();
  const ids = now.map((t) => t.id);
  const chosenSet = new Set(preselect.filter((p) => ids.indexOf(p) >= 0));
  const chosen = (): string[] => ids.filter((p) => chosenSet.has(p));
  const choose = (ps: Iterable<string>): void => {
    chosenSet.clear();
    for (const p of Array.from(ps)) chosenSet.add(p);
  };
  /** the tile the keyboard is on; where a run starts (Shift), and what was chosen before it */
  let at = chosen()[0] || ids[0] || '';
  let anchor = at;
  let before = new Set(chosenSet);
  const offered = ACTIONS.filter((a) => (a.id === 'profile' ? h.profiles.length > 0 : h.carriesVlans));
  // (none, on a device without VLANs and profiles: its ports are only enabled and disabled)
  let action: PortsAction = offered.length ? offered[0].id : 'access';
  let vlans = h.vlans();
  let names = new Map(vlans.map((v) => [v.id, v.name]));

  // ---------------------------------------------------------------- the ports
  const strip = e('div', { id: 'ports-strip', class: 'ports-strip', role: 'group', 'aria-label': `Ports of ${h.device}`, 'aria-describedby': 'ports-keys' });
  interface Cell { box: HTMLElement; tile: HTMLButtonElement; tag: HTMLElement; sw: HTMLButtonElement }
  const cells = new Map<string, Cell>();
  const labels = tileLabels(ids);
  now.forEach((t, k) => {
    const tag = e('span', { class: 'pt-tag' });
    const tile = e('button', { type: 'button', 'data-port': t.id }, [e('span', { class: 'pt-num' }, [labels[k]]), tag]) as HTMLButtonElement;
    const sw = e('button', { type: 'button', class: 'pt-state', role: 'switch', 'data-port-switch': t.id }) as HTMLButtonElement;
    const box = e('div', { class: 'port-cell' }, [tile, sw]);
    cells.set(t.id, { box, tile, tag, sw });
    strip.appendChild(box);
  });
  const drawTiles = (): void => {
    for (const t of now) {
      const c = cells.get(t.id);
      if (!c) continue;
      const name = tileName(t);
      c.tile.className = `port-tile pt-${t.mode}${t.peer ? '' : ' pt-free'}${t.state === 'down' ? ' pt-down' : ''}`;
      c.tile.setAttribute('aria-label', name);
      c.tile.title = name;
      c.tag.textContent = t.mode === 'access' ? String(t.vlan) : TAG[t.mode];
      c.sw.setAttribute('aria-checked', t.state === 'down' ? 'false' : 'true');
      c.sw.setAttribute('aria-label', `${t.id} enabled`);
      c.sw.textContent = t.state === 'down' ? 'Off' : 'On';
      c.sw.title = `${t.id} is ${stateWord(t)}. Click to ${t.state === 'down' ? 'enable' : 'disable'} it (one undo step).`;
    }
  };
  const shown = (): string[] => ids.filter((p) => !(cells.get(p) as Cell).box.hidden);
  /** the shown ports from one tile to another, in the device's order */
  const between = (a: string, b: string): string[] => {
    const i = ids.indexOf(a);
    const j = ids.indexOf(b);
    const vis = new Set(shown());
    return i < 0 || j < 0 ? [] : ids.slice(Math.min(i, j), Math.max(i, j) + 1).filter((p) => vis.has(p));
  };
  const extend = (to: string): void => {
    choose(Array.from(before).concat(between(anchor, to)));
    at = to;
  };
  const start = (p: string): void => {
    at = anchor = p;
    before = new Set(chosenSet);
  };
  const portAt = (t: EventTarget | null, attr: string): string => {
    const b = t && (t as Element).closest ? (t as Element).closest(`[${attr}]`) : null;
    return b && strip.contains(b) ? (b.getAttribute(attr) as string) : '';
  };
  const tileAt = (t: EventTarget | null): string => portAt(t, 'data-port');
  // a press that moves onto another tile chooses the run between them; the click that may follow is then not a toggle
  let press: { from: string; dragged: boolean } | null = null;
  let swallow = false;
  strip.addEventListener('pointerdown', (ev) => {
    swallow = false;
    press = ev.button === 0 && !ev.shiftKey && ev.pointerType !== 'touch' && tileAt(ev.target) ? { from: tileAt(ev.target), dragged: false } : null;
    if (press) before = new Set(chosenSet);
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
    anchor = press.from;
    extend(p);
    sync();
  });
  strip.addEventListener('click', (ev) => {
    press = null;
    const s = portAt(ev.target, 'data-port-switch');
    if (s) {
      const t = now.find((x) => x.id === s) as PortTile;
      at = s;
      did(h.apply([s], { kind: 'state', state: t.state === 'down' ? 'up' : 'down' }));
      return;
    }
    const p = tileAt(ev.target);
    if (!p || swallow) {
      swallow = false;
      return;
    }
    if (ev.shiftKey && anchor) extend(p);
    else {
      if (chosenSet.has(p)) chosenSet.delete(p);
      else chosenSet.add(p);
      start(p);
    }
    sync();
  });
  strip.addEventListener('keydown', (ev) => {
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    // (from the port that has the focus, whatever put it there; on a switch the arrows go along the switches)
    const sw = portAt(ev.target, 'data-port-switch');
    const on = tileAt(ev.target) || sw;
    if (on && on !== at) start(on);
    const vis = shown();
    const i = vis.indexOf(at);
    const top = vis.length ? (cells.get(vis[0]) as Cell).box.offsetTop : 0;
    const cols = Math.max(1, vis.filter((p) => (cells.get(p) as Cell).box.offsetTop === top).length);
    const step = ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols } as { [k: string]: number })[ev.key];
    if (step === undefined && ev.key !== 'Home' && ev.key !== 'End') return;
    ev.preventDefault();
    const to = ev.key === 'Home' ? 0 : ev.key === 'End' ? vis.length - 1 : i + step;
    if (to < 0 || to >= vis.length) return;
    if (ev.shiftKey && !sw) extend(vis[to]);
    else start(vis[to]);
    sync();
    const c = cells.get(at) as Cell;
    (sw ? c.sw : c.tile).focus();
  });

  const pick = (id: string, label: string, title: string, ports: () => string[]): HTMLButtonElement => {
    const b = e('button', { type: 'button', class: 'mini', 'data-pick': id, title }, [label]) as HTMLButtonElement;
    b.addEventListener('click', () => {
      const vis = new Set(shown());
      const ps = ports().filter((p) => vis.has(p));
      choose(ps);
      start(ps[0] || at);
      sync();
    });
    return b;
  };
  const by = (f: (t: PortTile) => boolean): string[] => now.filter(f).map((t) => t.id);
  const vlanName = (v: number): string => {
    const n = names.get(v);
    return n ? `${v} · ${n}` : String(v);
  };
  const pickSel = e('select', { id: 'ports-pick-vlan', 'aria-label': 'Choose every access port of a VLAN' }) as HTMLSelectElement;
  pickSel.addEventListener('change', () => {
    if (!pickSel.value) return;
    const vis = new Set(shown());
    const ps = by((t) => t.mode === 'access' && String(t.vlan) === pickSel.value).filter((p) => vis.has(p));
    choose(ps);
    start(ps[0] || at);
    pickSel.value = '';
    sync();
  });
  const trunks = pick('trunks', 'Trunks', 'Choose every trunk shown', () => by((t) => t.mode === 'trunk'));
  /** the quick choices follow the ports as they are now: a change made here can bring the first trunk, or a new VLAN */
  const syncPicks = (): void => {
    const access = Array.from(new Set(now.filter((t) => t.mode === 'access').map((t) => t.vlan as number))).sort((a, b) => a - b);
    pickSel.textContent = '';
    pickSel.append(e('option', { value: '' }, ['Access in VLAN…']), ...access.map((v) => e('option', { value: String(v) }, [vlanName(v)])));
    pickSel.hidden = !access.length;
    trunks.hidden = !now.some((t) => t.mode === 'trunk');
  };
  const none = pick('none', 'None', 'Choose no port', () => []);
  const filter = e('input', { type: 'search', id: 'ports-filter', class: 'ports-filter', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Show only the ports that match: a name, a mode such as trunk, a VLAN, a neighbour, or disabled', placeholder: 'Filter: Gi1/0/1, trunk, VLAN 10 …' }) as HTMLInputElement;
  const empty = e('p', { id: 'ports-none-shown', class: 'muted small' }, ['No port matches the filter.']);
  empty.hidden = true;
  filter.addEventListener('input', () => {
    const q = filter.value.trim().toLowerCase();
    for (const t of now) (cells.get(t.id) as Cell).box.hidden = !!q && `${tileName(t)}, ${stateWord(t)}`.toLowerCase().indexOf(q) < 0;
    const vis = shown();
    empty.hidden = vis.length > 0;
    if (vis.length && vis.indexOf(at) < 0) start(vis[0]);
    sync();
  });
  const count = e('span', { class: 'ports-count', id: 'ports-count' });
  const portsBox = e('div', { class: 'ports-box' }, [
    e('div', { class: 'ports-picks', role: 'group', 'aria-label': 'Choose ports' }, [
      ids.length > 8 ? filter : null,
      pick('all', 'All', 'Choose every port shown', () => ids),
      trunks,
      pickSel,
      by((t) => !t.peer).length ? pick('uncabled', 'Without a cable', 'Choose every port without a cable', () => by((t) => !t.peer)) : null,
      none,
    ]),
    strip,
    empty,
    e('div', { class: 'ports-foot muted small' }, [count, e('span', { id: 'ports-keys' }, ['T trunk · R routed · dashed: no cable. Shift+click or drag: a run. On / Off enables or disables that port at once.'])]),
  ]);

  // --------------------------------------------------------------- the action
  const value = { vlan: '', vlanOther: '', more: '', native: '', profile: '' };
  const checked = new Set<number>();
  const uid = 'pd-' + ++uidN;
  /** a row of radio buttons drawn as one segmented control */
  const segments = <T extends string>(label: string, attr: string, opts: ReadonlyArray<{ id: T; label: string; help?: string }>, cur: () => string, set: (v: T) => void): HTMLElement =>
    e('div', { class: 'assign-modes', role: 'radiogroup', 'aria-label': label }, opts.map((o) => {
      const r = e('input', { type: 'radio', name: `${uid}-${attr}`, value: o.id, [attr]: o.id }) as HTMLInputElement;
      r.checked = cur() === o.id;
      r.addEventListener('change', () => {
        if (!r.checked) return;
        set(o.id);
        sync();
      });
      return e('label', { class: 'assign-seg', title: o.help || null }, [r, e('span', {}, [o.label])]);
    }));
  const text = (id: string, key: 'vlanOther' | 'more', placeholder: string, label?: string): HTMLInputElement => {
    const x = e('input', { type: 'text', id, autocomplete: 'off', spellcheck: 'false', placeholder, 'aria-label': label || null, 'aria-describedby': 'ports-preview' }) as HTMLInputElement;
    x.value = value[key];
    x.addEventListener('input', () => {
      value[key] = x.value;
      sync();
    });
    x.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter' || apply.disabled) return;
      ev.preventDefault();
      apply.click();
    });
    return x;
  };
  /** one VLAN: the model's, or another one typed */
  const vlanField = (label: string): HTMLElement[] => {
    const other = text('ports-vlan-other', 'vlanOther', 'VLAN ID (1–4094)', 'The VLAN ID');
    other.hidden = value.vlan !== 'other';
    const sel = e('select', { id: 'ports-vlan' }, [e('option', { value: '' }, ['Choose a VLAN…'])].concat(vlans.map((v) => e('option', { value: String(v.id) }, [vlanName(v.id)])), e('option', { value: 'other' }, ['Other…']))) as HTMLSelectElement;
    // (the chosen VLAN can be gone from the model, after Undo: then none is chosen)
    if (value.vlan !== 'other' && !vlans.some((v) => String(v.id) === value.vlan)) value.vlan = '';
    sel.value = value.vlan;
    sel.addEventListener('change', () => {
      value.vlan = sel.value;
      other.hidden = value.vlan !== 'other';
      if (!other.hidden) other.focus();
      sync();
    });
    return [e('label', { class: 'dl-label' }, [label, sel]), other];
  };
  /** the VLANs ticked and typed: one picker for the whole list, and for adding and removing */
  const pickedVlans = (): number[] | string => {
    const more = parseVlanList(value.more);
    return typeof more === 'string' ? more : Array.from(new Set(more.concat(Array.from(checked)))).sort((a, b) => a - b);
  };
  let native: HTMLSelectElement | null = null;
  let nativeKey = '';
  /** the native VLAN's choices follow the trunk's VLANs: only a carried one can be chosen */
  const syncNative = (): void => {
    if (!native) return;
    const vs = pickedVlans();
    const list = typeof vs === 'string' ? [] : vs;
    const key = 'k' + list.join();
    if (key === nativeKey) return;
    nativeKey = key;
    native.textContent = '';
    native.append(e('option', { value: '' }, ['None (all tagged)']), ...list.map((v) => e('option', { value: String(v) }, [vlanName(v)])));
    if (list.map(String).indexOf(value.native) < 0) value.native = '';
    native.value = value.native;
  };
  const help = e('p', { id: 'ports-help', class: 'small ports-help' });
  const values = e('div', { class: 'assign-sect ports-values' });
  const drawValues = (): void => {
    values.textContent = '';
    native = null;
    nativeKey = '';
    help.textContent = (ACTIONS.find((x) => x.id === action) as (typeof ACTIONS)[number]).help;
    if (action === 'access') values.append(...vlanField('VLAN (untagged)'));
    else if (action !== 'profile') {
      // (a ticked VLAN the model no longer has, after Undo, stays there to untick)
      const known = Array.from(new Set(vlans.map((v) => v.id).concat(Array.from(checked)))).sort((a, b) => a - b);
      const label = action === 'add' ? 'VLANs to add' : action === 'remove' ? 'VLANs to remove' : 'VLANs (tagged)';
      const list = e('div', { id: 'ports-trunk-list', class: 'assign-checks', role: 'group', 'aria-label': label }, known.map((v) => {
        const c = e('input', { type: 'checkbox', 'data-vlan': String(v) }) as HTMLInputElement;
        c.checked = checked.has(v);
        c.addEventListener('change', () => {
          if (c.checked) checked.add(v);
          else checked.delete(v);
          sync();
        });
        return e('label', { class: 'assign-check' }, [c, e('span', {}, [vlanName(v)])]);
      }));
      if (!known.length) list.appendChild(e('span', { class: 'muted small' }, ['The model has no VLANs yet: write them below.']));
      values.append(
        e('div', { class: 'dl-label' }, [label, list]),
        e('label', { class: 'dl-label' }, ['More VLANs or ranges', text('ports-vlans', 'more', '40, 100-110')]),
      );
      if (action === 'trunk') {
        const sel = e('select', { id: 'ports-native' }) as HTMLSelectElement;
        sel.addEventListener('change', () => {
          value.native = sel.value;
          sync();
        });
        native = sel;
        values.append(e('label', { class: 'dl-label' }, ['Native VLAN (untagged)', sel]));
      }
    } else {
      const sel = e('select', { id: 'ports-profile' }, [e('option', { value: '' }, ['Choose a port profile…'])].concat(h.profiles.map((p) => e('option', { value: p.id }, [p.label && p.label !== p.id ? `${p.label} (${p.id})` : p.id])))) as HTMLSelectElement;
      sel.value = value.profile;
      sel.addEventListener('change', () => {
        value.profile = sel.value;
        sync();
      });
      values.append(e('label', { class: 'dl-label' }, ['Port profile', sel]));
    }
    values.hidden = !values.firstChild;
  };
  /** the complete operation the fields describe; or what is still missing (`hint`) or wrong (`error`) */
  const opOf = (): { op: PortsOp } | { hint: string } | { error: string } => {
    if (action === 'profile') return value.profile ? { op: { kind: 'profile', id: value.profile } } : { hint: 'Choose a port profile.' };
    if (action !== 'access') {
      const l = pickedVlans();
      if (typeof l === 'string') return { error: l };
      if (action !== 'trunk') return l.length ? { op: { kind: action, vlans: l } } : { hint: `Choose the VLANs to ${action}.` };
      if (!l.length) return { hint: 'Choose the VLANs of the trunk.' };
      if (l.length < 2) return { error: 'A trunk carries two or more VLANs. For one VLAN, choose Access VLAN.' };
      return { op: { kind: 'trunk', vlans: l, ...(value.native ? { native: Number(value.native) } : {}) } };
    }
    if (!value.vlan || (value.vlan === 'other' && !value.vlanOther.trim())) return { hint: 'Choose the VLAN.' };
    const l = parseVlanList(value.vlan === 'other' ? value.vlanOther : value.vlan);
    if (typeof l === 'string') return { error: l };
    if (l.length !== 1) return { error: 'An access port has one VLAN. For several VLANs or a range, choose Set VLAN list.' };
    return { op: { kind: 'access', vlan: l[0] } };
  };

  const preview = e('div', { id: 'ports-preview', class: 'range-preview', role: 'status', 'aria-live': 'polite', 'aria-label': 'Preview' });
  const apply = e('button', { type: 'button', id: 'ports-apply', class: 'primary', title: 'One undo step for every port', 'aria-describedby': 'ports-preview' }, ['Apply']) as HTMLButtonElement;
  const undo = e('button', { type: 'button', id: 'ports-undo', title: 'Take back the last change made here (Ctrl+Z)' }, ['Undo']) as HTMLButtonElement;
  const done = e('p', { id: 'ports-done', class: 'small', role: 'status', 'aria-live': 'polite' });
  /** the steps written since the dialog opened: only these are undone from here */
  let steps = 0;
  /** what Apply just wrote, shown until the ports or the values change (else the preview would say that nothing changes) */
  let applied: { key: string; lines: string[] } | null = null;
  const opKey = (ps: string[], op: PortsOp): string => JSON.stringify([ps, op]);
  const focusPorts = (): void => ((cells.get(at) as Cell).box.hidden ? filter : (cells.get(at) as Cell).tile).focus({ preventScroll: true });
  const reread = (said: string): void => {
    now = h.tiles();
    drawTiles();
    const known = JSON.stringify(vlans);
    vlans = h.vlans();
    names = new Map(vlans.map((v) => [v.id, v.name]));
    syncPicks();
    if (JSON.stringify(vlans) !== known) {
      // the VLANs to choose from changed with the model: drawn again, with the focus where it was
      const f = d.activeElement;
      const sel = f && values.contains(f) ? (f.id ? `#${f.id}` : `[data-vlan="${f.getAttribute('data-vlan')}"]`) : '';
      drawValues();
      const to = sel ? (values.querySelector(sel) as HTMLElement | null) : null;
      if (to) to.focus({ preventScroll: true });
    }
    done.textContent = said;
    undo.disabled = !steps;
    sync();
  };
  const did = (said: string): void => {
    if (said) steps++;
    reread(said || 'Nothing was changed.');
  };
  const takeBack = (): void => {
    if (!steps) return;
    steps--;
    applied = null;
    h.undo();
    reread('Undone.');
    if (undo.disabled && (d.activeElement === undo || d.activeElement === d.body)) focusPorts();
  };
  undo.disabled = true;
  undo.addEventListener('click', takeBack);
  apply.addEventListener('click', () => {
    const o = opOf();
    if (apply.disabled || !('op' in o)) return;
    const ps = chosen();
    const lines = h.preview(ps, o.op).changes;
    const said = h.apply(ps, o.op);
    applied = said ? { key: opKey(ps, o.op), lines } : null;
    did(said);
    // (Apply is off now: the keyboard goes back to the ports)
    if (apply.disabled) focusPorts();
  });

  // ------------------------------------------------- what follows from the state
  let marked = '';
  let drawn = '';
  const sync = (): void => {
    const ps = chosen();
    cells.forEach((c, id) => {
      c.tile.setAttribute('aria-pressed', chosenSet.has(id) ? 'true' : 'false');
      c.tile.tabIndex = c.sw.tabIndex = id === at ? 0 : -1;
    });
    const hidden = ids.length - shown().length;
    // (a chosen port the filter hides is still changed by Apply: said)
    const unseen = ps.filter((p) => (cells.get(p) as Cell).box.hidden).length;
    count.textContent = `${ps.length} of ${plural(ids.length, 'port')} chosen${unseen ? ` (${unseen} hidden by the filter)` : ''}${hidden ? `, ${ids.length - hidden} shown` : ''}`;
    none.disabled = !ps.length;
    syncNative();
    const key = ps.join('\n');
    if (key !== marked) {
      marked = key;
      h.selected(ps);
    }
    const o = opOf();
    // (a mistake in a field is said even before a port is chosen)
    const wrong = 'error' in o ? o.error : '';
    const hint = wrong ? '' : !ps.length ? 'Choose the ports to change.' : 'hint' in o ? o.hint : '';
    const p: PortsPreview = !wrong && !hint && 'op' in o ? h.preview(ps, o.op) : { changes: [], left: [] };
    apply.disabled = !p.changes.length;
    const wrote = applied && !wrong && !hint && 'op' in o && applied.key === opKey(ps, o.op) && !p.changes.length ? applied.lines : null;
    const now2 = JSON.stringify([wrong, hint, p, wrote]);
    if (now2 === drawn) return;
    drawn = now2;
    preview.textContent = '';
    preview.setAttribute('data-state', wrong ? 'error' : hint ? 'incomplete' : 'ok');
    if (wrong || hint) preview.appendChild(e('div', { class: wrong ? 'field-err' : 'range-hint muted' }, [wrong || hint]));
    else if (wrote) {
      preview.appendChild(e('div', { class: 'range-count' }, ['Applied:']));
      for (const x of wrote) preview.appendChild(e('div', { 'data-preview': 'applied' }, [x]));
    } else {
      if (!p.changes.length) preview.appendChild(e('div', { class: 'range-count' }, ['Nothing to apply: no chosen port would change.']));
      for (const x of p.changes) preview.appendChild(e('div', { 'data-preview': 'change' }, [x]));
      for (const x of p.left) preview.appendChild(e('div', { 'data-preview': 'left', class: 'muted' }, [x]));
    }
    // (a longer preview leaves less room above it: the field being filled in stays in view)
    const f = d.activeElement;
    if (f && values.contains(f)) f.scrollIntoView({ block: 'nearest' });
  };
  drawTiles();
  syncPicks();
  drawValues();
  const acts = segments('What the chosen ports get', 'data-ports-action', offered, () => action, (a: PortsAction) => {
    action = a;
    drawValues();
  });
  const root = e('div', { id: 'ports-dialog', class: 'ports-dialog-body' }, [portsBox].concat(offered.length ? [e('div', { class: 'dl-label' }, ['The chosen ports get', acts]), help, values] : []));
  // on the page while the dialog is open: the focus may be on its buttons, or on nothing after a click beside a control
  const onKey = (ev: KeyboardEvent): void => {
    const t = ev.target as HTMLInputElement;
    const dialog = root.closest('dialog');
    if (!dialog || !(t === (d.body as HTMLElement) || dialog.contains(t))) return;
    if ((ev.ctrlKey || ev.metaKey) && !ev.shiftKey && !ev.altKey && ev.key.toLowerCase() === 'z' && !(t.tagName === 'INPUT' && (t.type === 'text' || t.type === 'search'))) {
      ev.preventDefault();
      takeBack();
    }
  };
  d.addEventListener('keydown', onKey);
  sync();
  await showDialog({
    title: `Edit several ports of ${h.device}`,
    help: 'routes',
    className: 'ports-dialog',
    focus: '#ports-strip .port-tile[tabindex="0"]',
    body: [root],
    buttons: [{ label: 'Close', value: 'cancel' }],
    // (Apply and Undo leave the dialog open, so they are not buttons of showDialog; the preview is between the scrolling
    // part and the buttons, so why Apply is unavailable, and what it did, can always be read)
    ready: (dialog) => {
      const btns = dialog.querySelector('.modal-btns') as HTMLElement;
      btns.prepend(undo);
      btns.before(e('div', { class: 'ports-result' }, [offered.length ? preview : null, done]));
      if (offered.length) btns.append(apply);
    },
  });
  d.removeEventListener('keydown', onKey);
  h.selected([]);
}

let uidN = 0;

// ------------------------------------------------------- the marks in the diagram

export const PORT_MARKS_ID = 'port-pick-marks';

/**
 * Mark the chosen ports on their device in the diagram (none: no marks). Screen only: App.buildExport removes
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
