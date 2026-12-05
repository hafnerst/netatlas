/**
 * "Assign VLANs to ports…": choose the ports of a device from a multi-select
 * list (a filter, Select all shown / Clear, Shift+click for a run), say what
 * they become (Access: one VLAN, untagged; Trunk: several VLANs, tagged, with
 * an optional native VLAN; Remove VLANs) and read what changes in the live
 * preview before pressing Assign.
 *
 * The ports and VLANs come from the model, so their names reach the page only
 * as text nodes. The module changes nothing itself: it returns the plan, and
 * Inspector writes it with `ModelDoc.assignPortVlans` (one undo step).
 */
import { DialogOpts } from './dialogs';
import { el } from './dom';
import { portBadgeText, portRuns, vlanRangesText } from '../model/derive';

/** A port the dialog lists. */
export interface AssignPort {
  id: string;
  /** what it is now, as the mode badge says it ("Access · VLAN 10") */
  now: string;
  /** the VLANs it carries now and its native VLAN (to name the ports a plan leaves unchanged) */
  vlans: number[];
  native?: number;
  /** what it connects to ("sw2:Gi0/1"), '' if nothing */
  peer: string;
  /** why it can't be chosen (shown instead of a checkbox), if it can't */
  disabled?: string;
}

/** A VLAN the model knows, with its name where it has one. */
export interface AssignVlan {
  id: number;
  name: string;
}

export interface AssignInput {
  title: string;
  ports: AssignPort[];
  vlans: AssignVlan[];
  /** ports chosen when the dialog opens (the selected port) */
  preselect: string[];
  help?: string;
}

export interface AssignPlan {
  ids: string[];
  /** the VLANs as `assignPortVlans` takes them ("10,20,100-110"; '' removes them) */
  text: string;
  native: string;
  mode: 'access' | 'trunk' | 'remove';
}

type Mode = AssignPlan['mode'];
/** `hint`: not an error, a choice still to make (shown neutrally) */
type Planned = { ok: true; mode: Mode; vlans: number[]; native: number | undefined } | { ok: false; error: string; hint?: boolean };

/** "10, 20 30-39" -> the VLAN IDs; or what is wrong with it. */
export function parseVlanText(text: string): { ok: true; vlans: number[] } | { ok: false; error: string } {
  const out = new Set<number>();
  for (const t of text.split(/[,\s]+/).filter((x) => !!x)) {
    const m = /^([0-9]{1,4})(?:[-–—]([0-9]{1,4}))?$/.exec(t);
    const a = m ? Number(m[1]) : NaN;
    const b = m ? Number(m[2] !== undefined ? m[2] : m[1]) : NaN;
    if (!m || a < 1 || b > 4094 || a > b) return { ok: false, error: `“${t.length > 20 ? t.slice(0, 20) + '…' : t}” is not a VLAN ID (1–4094) or a range such as 100-110.` };
    for (let v = a; v <= b; v++) out.add(v);
  }
  return { ok: true, vlans: Array.from(out).sort((x, y) => x - y) };
}

/** The mode badge's words for a target (the wording the port list uses). */
function targetText(mode: Mode, vlans: number[], native: number | undefined): string {
  if (mode === 'remove') return 'No VLANs';
  if (mode === 'access') return portBadgeText({ kind: 'access', vlans, untagged: vlans[0], tagged: [] });
  return portBadgeText({ kind: 'trunk', vlans, native, untagged: native, tagged: vlans.filter((v) => v !== native) });
}

/** Whether a port already is what the plan makes it. */
function unchanged(p: AssignPort, mode: Mode, vlans: number[], native: number | undefined): boolean {
  if (mode === 'remove') return p.vlans.length === 0 && p.native === undefined;
  return p.vlans.length === vlans.length && p.vlans.every((v, i) => v === vlans[i]) && p.native === native;
}

let uidN = 0;

/**
 * Show the dialog. Resolves with the plan, or null if cancelled. `showDialog`
 * is the host's dialog (Inspector's `host.dialog`).
 */
export async function askAssignVlans(doc: Document, showDialog: (o: DialogOpts) => Promise<string>, input: AssignInput): Promise<AssignPlan | null> {
  const e = (tag: string, attrs: { [k: string]: string | null } = {}, kids: Array<Node | string | null> = []): HTMLElement => el(doc, tag, attrs, kids);
  const uid = 'asg' + ++uidN;
  const ports = input.ports;
  const byId = new Map(ports.map((p) => [p.id, p]));
  const chosen = new Set(input.preselect.filter((id) => byId.has(id) && !(byId.get(id) as AssignPort).disabled));
  const vlanLabel = (v: AssignVlan): string => (v.name ? `${v.id} · ${v.name}` : String(v.id));
  const known = new Map(input.vlans.map((v) => [v.id, v]));

  // ---- the ports: a button and its list
  const btn = e('button', { type: 'button', id: 'assign-ports-btn', class: 'assign-ports-btn', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-controls': uid + '-panel' }) as HTMLButtonElement;
  const filter = e('input', { type: 'text', id: 'assign-ports-filter', class: 'assign-filter', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Filter the ports (a name, a mode such as trunk, or what they connect to)', placeholder: 'Filter: Gi1/0/1, trunk, VLAN 10 …' }) as HTMLInputElement;
  const allBtn = e('button', { type: 'button', id: 'assign-ports-all', class: 'mini' }, ['Select all shown']) as HTMLButtonElement;
  const clearBtn = e('button', { type: 'button', id: 'assign-ports-clear', class: 'mini' }, ['Clear']) as HTMLButtonElement;
  const count = e('span', { class: 'muted small assign-count', role: 'status', 'aria-live': 'polite' });
  const empty = e('p', { class: 'muted small assign-empty' }, ['No port matches the filter.']);
  empty.hidden = true;
  const list = e('ul', { id: 'assign-ports-list', class: 'assign-list', role: 'listbox', 'aria-multiselectable': 'true', 'aria-label': 'Ports of this device', tabindex: '0' }) as HTMLUListElement;
  const panel = e('div', { id: uid + '-panel', class: 'assign-panel' }, [
    e('div', { class: 'assign-tools' }, [filter, allBtn, clearBtn]),
    count,
    list,
    empty,
    e('p', { class: 'muted small' }, ['Arrow keys move, Space ticks, Shift+Space or Shift+click ticks a run, Esc closes the list.']),
  ]);
  panel.hidden = true;
  const items: Array<{ p: AssignPort; li: HTMLElement; box: HTMLElement }> = [];
  for (const p of ports) {
    const box = e('span', { class: 'assign-box', 'aria-hidden': 'true' });
    const li = e(
      'li',
      { id: `${uid}-o${items.length}`, role: 'option', class: 'assign-opt', 'data-port': p.id, 'aria-selected': 'false', 'aria-disabled': p.disabled ? 'true' : null, title: p.disabled || null },
      [
        box,
        e('span', { class: 'assign-name' }, [p.id]),
        e('span', { class: 'mode-badge assign-now' }, [p.now || 'No VLANs']),
        p.disabled ? e('span', { class: 'assign-why' }, [p.disabled]) : p.peer ? e('span', { class: 'assign-peer muted' }, ['→ ' + p.peer]) : null,
      ],
    );
    items.push({ p, li, box });
    list.appendChild(li);
  }
  let active = -1;
  let anchor = -1;
  const visible = (i: number): boolean => !items[i].li.hidden;
  const sortedChosen = (): string[] => ports.filter((p) => chosen.has(p.id)).map((p) => p.id);
  const paintItem = (i: number): void => {
    const it = items[i];
    const on = chosen.has(it.p.id);
    it.li.setAttribute('aria-selected', on ? 'true' : 'false');
    it.box.textContent = it.p.disabled ? '–' : on ? '✓' : '';
    it.li.classList.toggle('on', on);
    it.li.classList.toggle('active', i === active);
  };
  const setActive = (i: number, focusList = false): void => {
    const prev = active;
    active = i;
    if (prev >= 0 && prev < items.length) paintItem(prev);
    if (i >= 0) {
      paintItem(i);
      list.setAttribute('aria-activedescendant', items[i].li.id);
      if (typeof items[i].li.scrollIntoView === 'function') items[i].li.scrollIntoView({ block: 'nearest' });
    } else list.removeAttribute('aria-activedescendant');
    if (focusList) list.focus();
  };
  const label = (): void => {
    const ids = sortedChosen();
    const runs = portRuns(ids).map((r) => r.text).join(', ');
    // (the arrow is decoration: a screen reader reads the words only)
    while (btn.firstChild) btn.removeChild(btn.firstChild);
    btn.appendChild(doc.createTextNode(ids.length ? `${ids.length} port${ids.length === 1 ? '' : 's'}: ${runs}` : 'Choose ports'));
    btn.appendChild(e('span', { 'aria-hidden': 'true' }, [' ▾']));
    btn.title = ids.length ? `${ids.length} port${ids.length === 1 ? '' : 's'}: ${runs}` : 'Choose the ports to assign VLANs to';
    const shown = items.filter((x) => !x.li.hidden).length;
    count.textContent = `${ids.length} of ${ports.filter((p) => !p.disabled).length} selectable port${ports.length === 1 ? '' : 's'} chosen${shown < items.length ? `; ${shown} shown` : ''}`;
  };
  let onChange: () => void = () => undefined;
  const changed = (): void => {
    items.forEach((_x, i) => paintItem(i));
    label();
    onChange();
  };
  const tick = (i: number, on: boolean): void => {
    const p = items[i].p;
    if (p.disabled) return;
    if (on) chosen.add(p.id);
    else chosen.delete(p.id);
  };
  /** a click or Space on item i: toggles it; with Shift, ticks (or clears) every shown port from the last one touched */
  const toggle = (i: number, shift: boolean): void => {
    if (items[i].p.disabled) return;
    const on = !chosen.has(items[i].p.id);
    if (shift && anchor >= 0 && anchor !== i) {
      const lo = Math.min(anchor, i);
      const hi = Math.max(anchor, i);
      const to = chosen.has(items[anchor].p.id);
      for (let k = lo; k <= hi; k++) if (visible(k)) tick(k, to);
    } else tick(i, on);
    anchor = i;
    setActive(i);
    changed();
  };
  const applyFilter = (): void => {
    const q = filter.value.trim().toLowerCase();
    let any = false;
    items.forEach((it, i) => {
      const hit = !q || `${it.p.id} ${it.p.now} ${it.p.peer} ${it.p.disabled || ''}`.toLowerCase().indexOf(q) >= 0;
      it.li.hidden = !hit;
      if (hit) any = true;
      if (!hit && i === active) setActive(-1);
    });
    empty.hidden = any;
    if (active < 0) {
      const first = items.findIndex((_x, i) => visible(i));
      if (first >= 0) setActive(first);
    }
    label();
  };
  const step = (from: number, dir: 1 | -1): number => {
    for (let i = from + dir; i >= 0 && i < items.length; i += dir) if (visible(i)) return i;
    return from;
  };
  const closePanel = (): void => {
    panel.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
    btn.focus();
  };
  const openPanel = (): void => {
    panel.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    if (active < 0) setActive(Math.max(0, items.findIndex((_x, i) => visible(i))));
    filter.focus();
    filter.select();
  };

  // ---- what they become
  const modeName = uid + '-mode';
  const radios: { [m: string]: HTMLInputElement } = {};
  const radio = (m: Mode, text: string, hint: string): HTMLElement => {
    const r = e('input', { type: 'radio', name: modeName, id: 'assign-mode-' + m, value: m }) as HTMLInputElement;
    radios[m] = r;
    return e('label', { class: 'assign-seg', title: hint }, [r, e('span', {}, [text])]);
  };
  const modeBox = e('div', { class: 'assign-modes', role: 'radiogroup', 'aria-label': 'What the ports become' }, [
    radio('access', 'Access', 'One VLAN, untagged'),
    radio('trunk', 'Trunk', 'Several VLANs, tagged (and one may be untagged: the native VLAN)'),
    radio('remove', 'Remove VLANs', 'The ports carry no VLANs (untagged), and lose their native VLAN'),
  ]);
  radios.access.checked = true;
  const mode = (): Mode => (radios.trunk.checked ? 'trunk' : radios.remove.checked ? 'remove' : 'access');

  const accessSel = e('select', { id: 'assign-access', 'aria-label': 'The access VLAN' }) as HTMLSelectElement;
  accessSel.appendChild(e('option', { value: '' }, ['Choose a VLAN…']));
  for (const v of input.vlans) accessSel.appendChild(e('option', { value: String(v.id) }, [vlanLabel(v)]));
  accessSel.appendChild(e('option', { value: 'other' }, ['Other…']));
  const accessOther = e('input', { type: 'text', id: 'assign-access-other', inputmode: 'numeric', spellcheck: 'false', autocomplete: 'off', placeholder: 'VLAN ID (1–4094)', 'aria-label': 'The VLAN ID' }) as HTMLInputElement;
  accessOther.hidden = true;
  const accessBox = e('div', { class: 'assign-sect', 'data-mode': 'access' }, [e('label', { class: 'dl-label' }, ['VLAN (untagged) ', accessSel]), e('label', { class: 'dl-label' }, [accessOther])]);

  const trunkChecks: HTMLInputElement[] = [];
  const trunkList = e('div', { id: 'assign-trunk-list', class: 'assign-checks', role: 'group', 'aria-label': 'The VLANs of the trunk' });
  for (const v of input.vlans) {
    const c = e('input', { type: 'checkbox', 'data-vlan': String(v.id) }) as HTMLInputElement;
    trunkChecks.push(c);
    trunkList.appendChild(e('label', { class: 'assign-check' }, [c, e('span', {}, [vlanLabel(v)])]));
  }
  if (!input.vlans.length) trunkList.appendChild(e('span', { class: 'muted small' }, ['The model has no VLANs yet: write them below.']));
  const trunkExtra = e('input', { type: 'text', id: 'assign-trunk-extra', spellcheck: 'false', autocomplete: 'off', placeholder: 'more: 40, 100-110' }) as HTMLInputElement;
  const nativeSel = e('select', { id: 'assign-native', 'aria-label': 'The native VLAN (untagged on the trunk)' }) as HTMLSelectElement;
  const nativeHint = e('span', { class: 'muted small' });
  const trunkBox = e('div', { class: 'assign-sect', 'data-mode': 'trunk' }, [
    e('div', { class: 'dl-label' }, ['VLANs (tagged) ', trunkList]),
    e('label', { class: 'dl-label' }, ['More VLANs or ranges ', trunkExtra]),
    e('label', { class: 'dl-label' }, ['Native VLAN (untagged) ', nativeSel, nativeHint]),
  ]);
  const removeBox = e('div', { class: 'assign-sect', 'data-mode': 'remove' }, [e('p', { class: 'muted small' }, ['The ports keep their other settings and carry no VLANs, and their native VLAN is removed.'])]);

  const preview = e('div', { id: 'assign-preview', class: 'range-preview', role: 'status', 'aria-live': 'polite' });
  let apply: HTMLButtonElement | null = null;

  const trunkVlans = (): { ok: true; vlans: number[] } | { ok: false; error: string } => {
    const extra = parseVlanText(trunkExtra.value);
    if (!extra.ok) return extra;
    const s = new Set<number>(extra.vlans);
    for (const c of trunkChecks) if (c.checked) s.add(Number(c.getAttribute('data-vlan')));
    return { ok: true, vlans: Array.from(s).sort((a, b) => a - b) };
  };
  const plan = (): Planned => {
    const m = mode();
    if (!chosen.size) return { ok: false, error: 'Choose the ports first.', hint: true };
    if (m === 'remove') return { ok: true, mode: m, vlans: [], native: undefined };
    if (m === 'access') {
      if (!accessSel.value) return { ok: false, error: 'Choose the VLAN of the access ports.', hint: true };
      const other = accessSel.value === 'other';
      const v = other ? parseVlanText(accessOther.value.trim()) : { ok: true as const, vlans: [Number(accessSel.value)] };
      if (!v.ok) return v;
      if (v.vlans.length !== 1 || (other && /[-–—]/.test(accessOther.value))) return { ok: false, error: other ? 'Enter one VLAN ID (1–4094). Several VLANs make a trunk.' : 'Choose one VLAN.' };
      return { ok: true, mode: m, vlans: v.vlans, native: undefined };
    }
    const t = trunkVlans();
    if (!t.ok) return t;
    if (t.vlans.length < 2) return { ok: false, error: t.vlans.length ? 'A trunk carries two or more VLANs. For one VLAN, choose Access.' : 'Choose the VLANs of the trunk.', hint: !t.vlans.length };
    const n = nativeSel.value ? Number(nativeSel.value) : undefined;
    if (n !== undefined && t.vlans.indexOf(n) < 0) return { ok: false, error: `The native VLAN ${n} is not one of the trunk’s VLANs.` };
    return { ok: true, mode: m, vlans: t.vlans, native: n };
  };
  /** the native VLAN's choices follow the trunk's VLANs: only a carried one can be chosen */
  let nativeKey: string | null = null;
  const syncNative = (): void => {
    const t = trunkVlans();
    const vs = t.ok ? t.vlans : [];
    const key = vs.join(',');
    if (key === nativeKey) return;
    nativeKey = key;
    const cur = nativeSel.value;
    while (nativeSel.firstChild) nativeSel.removeChild(nativeSel.firstChild);
    nativeSel.appendChild(e('option', { value: '' }, ['None (all tagged)']));
    for (const v of vs) nativeSel.appendChild(e('option', { value: String(v) }, [known.has(v) ? vlanLabel(known.get(v) as AssignVlan) : String(v)]));
    nativeSel.value = vs.indexOf(Number(cur)) >= 0 ? cur : '';
    nativeHint.textContent = t.ok && !vs.length ? 'Choose the trunk’s VLANs first.' : '';
  };
  const portsText = (ids: string[]): string => portRuns(ids).map((r) => r.text).join(', ');
  const refresh = (): void => {
    const m = mode();
    accessBox.hidden = m !== 'access';
    trunkBox.hidden = m !== 'trunk';
    removeBox.hidden = m !== 'remove';
    accessOther.hidden = accessSel.value !== 'other';
    syncNative();
    while (preview.firstChild) preview.removeChild(preview.firstChild);
    const pl = plan();
    preview.setAttribute('data-state', pl.ok ? 'ok' : pl.hint ? 'incomplete' : 'error');
    let go = false;
    if (pl.ok) {
      const ids = sortedChosen();
      const same = ids.filter((id) => unchanged(byId.get(id) as AssignPort, pl.mode, pl.vlans, pl.native));
      const change = ids.filter((id) => same.indexOf(id) < 0);
      const what = targetText(pl.mode, pl.vlans, pl.native);
      if (change.length) {
        preview.appendChild(e('div', { class: 'range-count' }, [`${change.length} port${change.length === 1 ? '' : 's'} become${change.length === 1 ? 's' : ''} ${what}:`]));
        preview.appendChild(e('div', { class: 'range-list ro' }, [portsText(change)]));
      } else preview.appendChild(e('div', { class: 'range-count' }, [`Nothing changes: ${ids.length === 1 ? 'the port is' : 'every chosen port is'} already ${what}.`]));
      if (same.length && change.length) preview.appendChild(e('div', { class: 'range-same muted' }, [`${same.length} unchanged (already ${what}): ${portsText(same)}`]));
      go = change.length > 0;
    } else preview.appendChild(e('div', { class: pl.hint ? 'range-hint muted' : 'field-err' }, [pl.error]));
    if (apply) apply.disabled = !go;
  };
  onChange = refresh;

  // ---- the events
  btn.addEventListener('click', () => (panel.hidden ? openPanel() : closePanel()));
  btn.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowDown' && panel.hidden) {
      ev.preventDefault();
      openPanel();
    } else if (ev.key === 'Escape' && !panel.hidden) {
      // an open list closes first; the dialog stays
      ev.preventDefault();
      ev.stopPropagation();
      closePanel();
    }
  });
  filter.addEventListener('input', applyFilter);
  allBtn.addEventListener('click', () => {
    items.forEach((it, i) => {
      if (visible(i)) tick(i, true);
    });
    changed();
  });
  clearBtn.addEventListener('click', () => {
    chosen.clear();
    changed();
  });
  items.forEach((it, i) => {
    it.li.addEventListener('click', (ev) => {
      toggle(i, (ev as MouseEvent).shiftKey);
      list.focus();
    });
    // (no text selection when Shift extends a run)
    it.li.addEventListener('mousedown', (ev) => {
      if ((ev as MouseEvent).shiftKey) ev.preventDefault();
    });
  });
  // Esc closes the list, not the dialog; the focus returns to the button
  panel.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      closePanel();
    }
  });
  filter.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      if (active < 0 || !visible(active)) setActive(items.findIndex((_x, i) => visible(i)));
      list.focus();
    } else if (ev.key === 'Enter') {
      ev.preventDefault();
      ev.stopPropagation();
    }
  });
  list.addEventListener('keydown', (ev) => {
    const k = ev.key;
    if (k === 'ArrowDown' || k === 'ArrowUp') {
      ev.preventDefault();
      const next = step(active < 0 ? (k === 'ArrowDown' ? -1 : items.length) : active, k === 'ArrowDown' ? 1 : -1);
      if (k === 'ArrowUp' && next === active) filter.focus();
      else setActive(next);
    } else if (k === 'Home' || k === 'End') {
      ev.preventDefault();
      const idxs = items.map((_x, i) => i).filter(visible);
      if (idxs.length) setActive(k === 'Home' ? idxs[0] : idxs[idxs.length - 1]);
    } else if (k === ' ' || k === 'Spacebar') {
      ev.preventDefault();
      if (active >= 0) toggle(active, ev.shiftKey);
    } else if (k === 'Enter') {
      ev.preventDefault();
      ev.stopPropagation();
      closePanel();
    } else if (k.length === 1 && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
      // typing starts the filter
      filter.focus();
    }
  });
  for (const m of Object.keys(radios)) radios[m].addEventListener('change', refresh);
  accessSel.addEventListener('change', () => {
    refresh();
    if (accessSel.value === 'other') accessOther.focus();
  });
  accessOther.addEventListener('input', refresh);
  trunkExtra.addEventListener('input', refresh);
  nativeSel.addEventListener('change', refresh);
  for (const c of trunkChecks) c.addEventListener('change', refresh);

  applyFilter();
  items.forEach((_x, i) => paintItem(i));
  label();
  const portsField = e('div', { class: 'assign-ports' }, [e('div', { class: 'dl-label' }, ['Ports', btn]), panel]);

  const answer = await showDialog({
    help: input.help,
    title: input.title,
    className: 'assign-vlans-dialog',
    focus: '#assign-ports-btn',
    body: [
      portsField,
      e('div', { class: 'dl-label assign-modes-label' }, ['They become', modeBox]),
      accessBox,
      trunkBox,
      removeBox,
      preview,
      e('p', { class: 'muted small' }, ['Their VLANs are replaced. You can undo this with Ctrl+Z.']),
    ],
    buttons: [
      { label: 'Cancel', value: 'cancel' },
      { label: 'Assign', value: 'assign', kind: 'primary' },
    ],
    ready: (dialog) => {
      apply = dialog.querySelector('[data-value="assign"]') as HTMLButtonElement | null;
      for (const inp of [accessOther, trunkExtra]) {
        inp.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter' && apply && !apply.disabled) {
            ev.preventDefault();
            apply.click();
          }
        });
      }
      refresh();
    },
  });
  if (answer !== 'assign') return null;
  const pl = plan();
  if (!pl.ok) return null;
  const ids = sortedChosen().filter((id) => !unchanged(byId.get(id) as AssignPort, pl.mode, pl.vlans, pl.native));
  return { ids, text: pl.vlans.length ? vlanRangesText(pl.vlans) : '', native: pl.native !== undefined ? String(pl.native) : '', mode: pl.mode };
}
