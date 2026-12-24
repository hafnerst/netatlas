/**
 * DOM-free application session: owns the model, cached layouts and view
 * state, and produces render scenes. The browser UI is a thin shell around
 * this, which is what makes view switching testable in Node.
 *
 * Device filter. `state.devices` is the set of devices the diagrams show;
 * null means all of them (the default). While it selects every device, the
 * diagrams show the complete model with its stored positions, exactly as
 * without a filter. While it selects a proper subset, each view shows the
 * part of the model relevant to those devices (model/filter.ts), arranged
 * by Auto-arrange for that subset alone. Those positions, and any node moved
 * by hand in a filtered view, are temporary session state, separate per
 * view: they are never written to the document, so the YAML file keeps only
 * the positions of the complete diagrams.
 *
 * Device-type visibility. `state.hiddenTypes` holds the device types
 * switched off in the toolbar's Device types filter (by typeKey: a type, and
 * for switches "switch:l2" / "switch:l3"). It narrows the
 * device selection further without changing it: the diagrams show the
 * selected devices (all of them without a filter) that are not of a hidden
 * type. When that is every device, nothing is filtered. Switching a type
 * off or on keeps the other devices where they are (only the hidden ones
 * leave, and returning ones are placed next to their neighbours), and
 * switching it on again restores the device selection as it was.
 *
 * Focus mode. `state.focus` names an object and a number of hops (1–3):
 * the diagrams then show only the devices within that many hops of it, in
 * each view's sense (cables in the physical view, relations in the logical
 * view; analysis/focus.ts), within whatever the other filters show. It is
 * a filtered view like any other: arranged for its subset, with temporary
 * positions; leaving focus brings back the views exactly as they were
 * before (the complete diagrams with their stored positions, or the
 * filtered views with their temporary ones). It never changes the model.
 */
import { Pt } from '../layout/geometry';
import { collapseGroups, hidingGroup } from '../model/collapse';
import { LayoutView, resolvePositions, samePositions, viewNodes } from '../layout/positions';
import { ArrangeStrategy, STRATEGIES, STRATEGY_ROUTING, strategyFromDefault, strategyPositions } from '../layout/strategies';
import { LayoutInput, layoutInput } from '../layout/input';
import { LogicalLayout, logicalLayoutFrom, logicalSpecs } from '../layout/logical';
import { PhysicalLayout, physicalBoxes } from '../layout/physical';
import { filterModel, selectsAll, withConnections } from '../model/filter';
import { FOCUS_MAX_HOPS, FOCUS_MIN_HOPS, FocusContext, FocusUp, contextFocus, focusNeighbourhood, focusSeeds } from '../analysis/focus';
import type { FailureResult } from '../analysis/failure';
import { refExists, relatedRefs } from '../model/queries';
import { HUB_FROM, ImpliedConnection, drawnImplied } from '../analysis/implied';
import type { AutoLine } from './auto-lines';
import { typeKey } from '../model/device-types';
import { Device, Model } from '../model/types';
import { hostOf, isGuest, machineOf, withPlacement, withVirtualNetworks } from '../model/virtual';
import { renderLogical } from './logical';
import { SceneResult, autoPortSide, renderPhysical } from './physical';
import type { Side } from '../model/port-sides';
import { MultiSel, isMovableRef, selectBox, toggleInSelection } from './multi-select';

export type View = 'physical' | 'logical';

export interface ViewState {
  view: View;
  /** the selected object; with several selected, the primary one (the last added: the Inspector, Focus, Diagnose and the palette act on it) */
  selected: string | null;
  /** objects selected together (diagram/multi-select.ts): two or more refs in the order chosen, `selected` among them; else empty */
  multi: string[];
  showLabels: boolean;
  showNetworks: boolean;
  /** route tables in the device boxes and next-hop lines (logical view); hiding them never moves anything */
  showRoutes: boolean;
  /** automatic connections (analysis/implied.ts) in the logical view; hiding them never moves anything */
  showAuto: boolean;
  /** frames of groups / locations, in both views (hiding them never moves a device) */
  showGroups: boolean;
  hiddenProtocols: Set<string>;
  /** devices the diagrams show; null = every device (no filter) */
  devices: Set<string> | null;
  /** device type keys (model/device-types.ts typeKey: "server", "switch:l2") whose devices the diagrams leave out */
  hiddenTypes: Set<string>;
  /** focus mode: the object and the number of hops shown around it, or a contextual focus (a VLAN, dependencies, a multicast group, a timing domain); null = off */
  focus: { ref: string; hops: number; context?: FocusContext } | null;
  /** groups drawn as one box each (model/collapse.ts); display state only */
  collapsed: Set<string>;
  /** the physical view's connections: IP and non-IP (all), IP only (no interconnect), or non-IP only (no cable) */
  connections: 'all' | 'ip' | 'nonip';
  /**
   * Temporary positions while a node is being dragged, keyed by ref
   * ("device:x", "network:y"). The editor commits them to the document's
   * layout when the drag ends (in a filtered view: to the session's
   * temporary positions); a new model clears them.
   */
  positions: { physical: Map<string, Pt>; logical: Map<string, Pt> };
}

export function createViewState(): ViewState {
  return {
    view: 'physical',
    selected: null,
    multi: [],
    showLabels: true,
    showNetworks: true,
    showRoutes: true,
    showAuto: true,
    showGroups: true,
    hiddenProtocols: new Set(),
    devices: null,
    hiddenTypes: new Set(),
    focus: null,
    collapsed: new Set(),
    connections: 'all',
    positions: { physical: new Map(), logical: new Map() },
  };
}

interface ViewCache {
  model: Model;
  input: LayoutInput;
}

/** Is this the ref of an automatic connection (one, or a bundle of them)? */
export const isAutoRef = (ref: string): boolean => ref.indexOf('auto:') === 0 || ref.indexOf('auto-hub:') === 0;

export class Session {
  readonly state: ViewState = createViewState();
  /** canonical layout input of the current (complete) model */
  input: LayoutInput;
  /** displayed positions per view (stored layout, else auto-arrange; new nodes placed incrementally) */
  private resolved: { physical: Map<string, Pt> | null; logical: Map<string, Pt> | null } = { physical: null, logical: null };
  /** the filtered model and its layout input, per view (only while a subset is selected) */
  private filtered: { physical: ViewCache | null; logical: ViewCache | null } = { physical: null, logical: null };
  /** temporary positions of the filtered views, keyed by entity id; null = not arranged yet */
  private temp: { physical: Map<string, Pt> | null; logical: Map<string, Pt> | null } = { physical: null, logical: null };
  /** the routing of a filtered view once it was arranged with an option ('standard' or 'orthogonal'); null: the document's */
  private tempRouting: { physical: 'standard' | 'orthogonal' | null; logical: 'standard' | 'orthogonal' | null } = { physical: null, logical: null };
  /**
   * Places of the filtered views' nodes as they were when a device type was
   * switched off, so that switching it on again brings its devices back
   * where they were (until the subset is chosen or arranged anew).
   */
  private parked: { physical: Map<string, Pt> | null; logical: Map<string, Pt> | null } = { physical: null, logical: null };

  /** VMs on another host than their own (the protocol simulation's HA restarts): the physical view draws them there */
  private placement: Map<string, string> | null = null;
  private placementKey = '';

  /**
   * Where the protocol simulation runs its VMs now (null or empty: where
   * the model puts them). Only the physical view's drawing changes; returns
   * whether it did.
   */
  setPlacement(moved: Map<string, string> | null): boolean {
    const key = moved ? Array.from(moved).sort().join(' ') : '';
    if (key === this.placementKey) return false;
    this.placementKey = key;
    this.placement = moved && moved.size ? new Map(moved) : null;
    this.filtered.physical = null;
    return true;
  }

  /** what is up in the simulated state (null: no simulation); focus mode counts hops over it */
  private simUp: FocusUp | null = null;
  private simUpKey = '';

  constructor(public model: Model) {
    this.input = layoutInput(model);
  }

  /**
   * The simulated state on screen (null: none). Focus mode then shows what
   * is within its hops over what is up; a change of the state keeps the
   * positions of what stays shown, like a change of the hops.
   */
  setSimulated(res: FailureResult | null): void {
    const key = res ? res.failed.join(' ') : '';
    if (key === this.simUpKey && !!res === !!this.simUp) return;
    this.simUpKey = key;
    this.simUp = res
      ? {
          device: (id) => res.devices.get(id) !== 'down',
          link: (id) => res.links.get(id) !== 'down',
          relation: (id) => res.relations.get(id) !== 'down',
        }
      : null;
    if (!this.state.focus) return;
    const views: LayoutView[] = ['physical', 'logical'];
    const seeds = views.map((v) => new Map(this.positionsFor(v)));
    this.filtered = { physical: null, logical: null };
    this.state.positions.physical.clear();
    this.state.positions.logical.clear();
    views.forEach((v, i) => {
      this.temp[v] = this.isFiltered(v) ? resolvePositions(v, this.viewInput(v), seeds[i]) : null;
    });
  }

  /**
   * Swap in an updated model (after an edit) while keeping the view state:
   * view, options, filters and the selection (if it still exists). Positions
   * come from the model's layout, so temporary drag positions are dropped.
   * A filtered view keeps its temporary positions; objects the edit added
   * are placed next to their neighbours, nothing else moves.
   */
  setModel(model: Model, place: { view: LayoutView; at: { x: number; y: number } } | null = null): void {
    this.model = model;
    this.input = layoutInput(model);
    this.resolved = { physical: null, logical: null };
    if (this.state.selected && !this.has(this.state.selected)) this.state.selected = null;
    // objects an edit removed leave the set; one left is selected alone (a renamed one is no longer selected)
    if (this.state.multi.length) {
      const left = this.state.multi.filter((r) => this.has(r));
      if (this.state.selected === null && left.length) this.state.selected = left[left.length - 1];
      this.state.multi = left.length >= 2 ? left : [];
      if (left.length === 1) this.state.selected = left[0];
    }
    this.state.positions.physical.clear();
    this.state.positions.logical.clear();
    const ids = this.state.devices;
    if (ids) {
      // deleted devices leave the selection; a renamed one is no longer selected
      ids.forEach((id) => {
        if (!model.index.devices.has(id)) ids.delete(id);
      });
      if (selectsAll(model, ids)) this.state.devices = null;
    }
    this.filtered = { physical: null, logical: null };
    // focus on an object the edit removed ends, and the views before it come back
    if (this.state.focus && (this.state.focus.context ? !contextFocus(model, this.state.focus.context).devices.size : !focusSeeds(model, this.state.focus.ref).length)) this.endFocus();
    for (const v of ['physical', 'logical'] as LayoutView[]) {
      if (!this.isFiltered(v)) {
        this.temp[v] = null;
        this.tempRouting[v] = null;
        this.parked[v] = null;
      } else {
        const old = this.temp[v];
        // a node the edit just created without neighbors goes where the editor said (the middle of what the user sees)
        let hints: Map<string, { x: number; y: number }> | undefined;
        if (old && place && place.view === v) {
          hints = new Map();
          for (const n of viewNodes(v, this.viewInput(v))) if (!old.has(n.id)) hints.set(n.id, place.at);
        }
        this.temp[v] = old ? resolvePositions(v, this.viewInput(v), old, hints) : null;
      }
    }
  }

  // ------------------------------------------------------------- the filter

  /** Does a view (the one on screen by default) show a proper subset of the devices (by selection, by type or by focus)? */
  isFiltered(view: View = this.state.view): boolean {
    return this.shownSet(view) !== null || this.collapsing() || this.connectionsFilter(view) !== null;
  }

  /** The physical view's connections filter in effect (only when it leaves something out), else null. */
  private connectionsFilter(view: View): 'ip' | 'nonip' | null {
    const c = this.state.connections;
    if (view !== 'physical' || c === 'all') return null;
    if (c === 'ip') return this.model.interconnects.length ? 'ip' : null;
    return this.model.links.length || this.model.devices.some((d) => !d.opaquePorts.length) ? 'nonip' : null;
  }

  /**
   * Choose the physical view's connections: IP and non-IP, IP only, non-IP
   * only. A filtered view is arranged afresh (as a device filter is); all of
   * them again brings the stored positions back. Returns whether it changed.
   */
  setConnections(mode: 'all' | 'ip' | 'nonip'): boolean {
    if (this.state.connections === mode) return false;
    this.state.connections = mode;
    this.filtered = { physical: null, logical: null };
    this.temp = { physical: null, logical: null };
    this.parked = { physical: null, logical: null };
    this.state.positions.physical.clear();
    return true;
  }

  /** Is a collapsed group drawn as a box (one that still exists and has a device)? */
  private collapsing(): boolean {
    const c = this.state.collapsed;
    if (!c.size) return false;
    for (const g of Array.from(c)) if (!this.model.index.groups.has(g)) c.delete(g);
    return c.size > 0 && this.model.devices.some((d) => hidingGroup(this.model, d.id, c) !== null);
  }

  /**
   * Draw a group as one box, or its devices again. Display state only: the
   * diagram is arranged afresh (as a filtered one), the model and its layout
   * are not touched. Returns whether it changed.
   */
  setCollapsed(group: string, on: boolean): boolean {
    if (!this.model.index.groups.has(group) || this.state.collapsed.has(group) === on) return false;
    if (on) this.state.collapsed.add(group);
    else this.state.collapsed.delete(group);
    this.filtered = { physical: null, logical: null };
    this.temp = { physical: null, logical: null };
    this.parked = { physical: null, logical: null };
    this.state.positions.physical.clear();
    this.state.positions.logical.clear();
    return true;
  }

  /** The selected device ids (every device when there is no filter); device types switched off do not change it. */
  selectedDevices(): Set<string> {
    return this.state.devices ? new Set(this.state.devices) : new Set(this.model.devices.map((d) => d.id));
  }

  /** The device ids a view shows: the selected ones that are not of a hidden type (and, in focus, near the focused object). */
  shownDevices(view: View = this.state.view): Set<string> {
    return this.shownSet(view) || new Set(this.model.devices.map((d) => d.id));
  }

  /** Is this device type key switched off ("server", "switch:l2")? */
  isTypeHidden(key: string): boolean {
    return this.state.hiddenTypes.has(key);
  }

  /** Is a device hidden by its type? */
  isDeviceTypeHidden(d: { type: string; layer3?: boolean }): boolean {
    return this.state.hiddenTypes.has(typeKey(d));
  }

  /** The devices a view shows, or null when that is every device (no filter). */
  private shownSet(view: View = this.state.view): Set<string> | null {
    const sel = this.state.devices;
    const hidden = this.state.hiddenTypes;
    const focus = this.state.focus;
    if (!sel && !hidden.size && !focus) return null;
    const near = focus ? this.focusDevices(focus, view) : null;
    const out = new Set<string>();
    // (a guest has no cables: in the physical view's focus it goes with the machine it runs on)
    const nearHas = (d: Device): boolean => !near || near.has(d.id) || (view === 'physical' && isGuest(d) && near.has(machineOf(this.model, d).id));
    for (const d of this.model.devices) if ((!sel || sel.has(d.id)) && !hidden.has(typeKey(d)) && nearHas(d)) out.add(d.id);
    if (view === 'physical') for (const id of this.guestsWithoutHost(out)) out.delete(id);
    return out.size === this.model.devices.length ? null : out;
  }

  /**
   * The guests of a set of shown devices whose host is not in it (or is
   * itself such a guest): the physical view draws a guest only inside its
   * host's box, so it leaves these out (and says so).
   */
  private guestsWithoutHost(shown: Set<string>): string[] {
    const out: string[] = [];
    const ok = (d: Device, depth: number): boolean => {
      const h = hostOf(this.model, d);
      if (!isGuest(d) || d.host === undefined) return true;
      return !!h && depth < 4 && shown.has(h.id) && ok(h, depth + 1);
    };
    for (const d of this.model.devices) if (shown.has(d.id) && !ok(d, 0)) out.push(d.id);
    return out;
  }

  /**
   * The guests the physical view leaves out although the filters select
   * them, because their host is not shown (by the device selection, a type
   * switched off, or focus). Empty in the logical view.
   */
  hiddenWithHost(view: View = this.state.view): string[] {
    if (view !== 'physical') return [];
    const shown = this.shownSet(view);
    if (!shown) return [];
    const sel = this.state.devices;
    const hidden = this.state.hiddenTypes;
    return this.model.devices.filter((d) => isGuest(d) && d.host !== undefined && !shown.has(d.id) && (!sel || sel.has(d.id)) && !hidden.has(typeKey(d)) && this.wouldFocus(d)).map((d) => d.id);
  }

  /** Is a device within the focus (or is there none)? */
  private wouldFocus(d: Device): boolean {
    const focus = this.state.focus;
    if (!focus) return true;
    const near = this.focusDevices(focus, 'physical');
    return near.has(d.id) || near.has(machineOf(this.model, d).id);
  }

  // ------------------------------------------------------------- focus mode

  /** the temporary positions of the views as they were before focus mode began (restored when it ends) */
  private beforeFocus: { temp: { physical: Map<string, Pt> | null; logical: Map<string, Pt> | null }; parked: { physical: Map<string, Pt> | null; logical: Map<string, Pt> | null }; routing: Session['tempRouting'] } | null = null;

  /**
   * Show only the neighbourhood of an object: the devices within `hops`
   * (1–3) of it. Starting focus arranges the shown part afresh; changing
   * the hops keeps the devices that stay where they are and places the new
   * ones next to their neighbours. Returns false when the object has no
   * device to start from (nothing changes then).
   */
  setFocus(ref: string, hops: number, context?: FocusContext): boolean {
    if (context ? !contextFocus(this.model, context).devices.size : !focusSeeds(this.model, ref).length) return false;
    const n = Math.max(FOCUS_MIN_HOPS, Math.min(FOCUS_MAX_HOPS, Math.round(hops)));
    const cur = this.state.focus;
    const sameCtx = (a?: FocusContext, b?: FocusContext): boolean => JSON.stringify(a || null) === JSON.stringify(b || null);
    if (cur && cur.ref === ref && cur.hops === n && sameCtx(cur.context, context)) return false;
    const views: LayoutView[] = ['physical', 'logical'];
    const same = !!cur && cur.ref === ref && sameCtx(cur.context, context);
    const seeds = same ? views.map((v) => new Map(this.positionsFor(v))) : null;
    if (!cur) this.beforeFocus = { temp: { ...this.temp }, parked: { ...this.parked }, routing: { ...this.tempRouting } };
    this.state.focus = context ? { ref, hops: n, context } : { ref, hops: n };
    this.filtered = { physical: null, logical: null };
    this.state.positions.physical.clear();
    this.state.positions.logical.clear();
    this.parked = { physical: null, logical: null };
    views.forEach((v, i) => {
      this.temp[v] = seeds && this.isFiltered(v) ? resolvePositions(v, this.viewInput(v), seeds[i]) : null;
    });
    return true;
  }

  /** The devices focus mode shows in a view: the neighbourhood by hops, or the contextual focus's devices. */
  private focusDevices(focus: { ref: string; hops: number; context?: FocusContext }, view: View): Map<string, number> {
    return focus.context ? contextFocus(this.model, focus.context).devices : focusNeighbourhood(this.model, focus.ref, focus.hops, view, this.simUp || undefined);
  }

  /** Leave focus mode: the views come back as they were before it (the model was never changed). Returns whether it was on. */
  endFocus(): boolean {
    if (!this.state.focus) return false;
    this.state.focus = null;
    this.filtered = { physical: null, logical: null };
    this.state.positions.physical.clear();
    this.state.positions.logical.clear();
    const back = this.beforeFocus;
    this.beforeFocus = null;
    for (const v of ['physical', 'logical'] as LayoutView[]) {
      const t = back ? back.temp[v] : null;
      this.temp[v] = t && this.isFiltered(v) ? resolvePositions(v, this.viewInput(v), t) : null;
      this.parked[v] = back && this.isFiltered(v) ? back.parked[v] : null;
      this.tempRouting[v] = back && this.isFiltered(v) ? back.routing[v] : null;
    }
    return true;
  }

  /**
   * Show or hide the devices of one type. The device selection is not
   * changed, so showing the type again brings back exactly what was
   * selected. The devices that stay keep their places on screen; when the
   * result is the complete model, its stored positions apply unchanged.
   * Returns whether anything changed.
   */
  setTypeVisible(type: string, visible: boolean): boolean {
    return this.setTypesVisible([type], visible);
  }

  /** Show or hide several type keys at once (Select all, Clear, a switch's two kinds), as one change. */
  setTypesVisible(types: string[], visible: boolean): boolean {
    const hidden = this.state.hiddenTypes;
    if (types.every((t) => hidden.has(t) === !visible)) return false;
    const views: LayoutView[] = ['physical', 'logical'];
    // where everything is now, plus where hidden nodes were when they left: the start for the new subset
    const seeds = views.map((v) => {
      const seed = new Map(this.parked[v] || []);
      this.positionsFor(v).forEach((p, id) => seed.set(id, p));
      return seed;
    });
    for (const t of types) {
      if (visible) hidden.delete(t);
      else hidden.add(t);
    }
    // (what focus mode would restore is no longer what was shown before it)
    this.beforeFocus = null;
    this.filtered = { physical: null, logical: null };
    this.state.positions.physical.clear();
    this.state.positions.logical.clear();
    if (!this.isFiltered()) {
      this.temp = { physical: null, logical: null };
      this.parked = { physical: null, logical: null };
      return true;
    }
    views.forEach((v, i) => {
      this.parked[v] = seeds[i];
      this.temp[v] = resolvePositions(v, this.viewInput(v), seeds[i]);
    });
    return true;
  }

  /** Positions of the complete diagram of a view (stored layout, else auto-arrange). */
  private resolvedPositions(view: LayoutView): Map<string, Pt> {
    let p = this.resolved[view];
    if (!p) p = this.resolved[view] = resolvePositions(view, this.input, this.model.layout[view]);
    return p;
  }

  /**
   * Choose the devices to show. Selecting every device removes the filter
   * (the complete diagrams with their stored positions come back unchanged).
   * A different subset is arranged afresh; the same subset changes nothing.
   * Returns whether the selection changed.
   */
  setDevices(ids: Iterable<string>): boolean {
    const next = new Set<string>();
    for (const id of ids) if (this.model.index.devices.has(id)) next.add(id);
    const norm = selectsAll(this.model, next) ? null : next;
    const cur = this.state.devices;
    if (norm === null ? cur === null : cur !== null && cur.size === norm.size && Array.from(norm).every((id) => cur.has(id))) return false;
    this.state.devices = norm;
    this.beforeFocus = null;
    this.filtered = { physical: null, logical: null };
    this.temp = { physical: null, logical: null };
    this.parked = { physical: null, logical: null };
    this.state.positions.physical.clear();
    this.state.positions.logical.clear();
    return true;
  }

  /** The model a view draws: the complete model, or its filtered part. */
  viewModel(view: View = this.state.view): Model {
    return this.cache(view).model;
  }

  /** Layout input of what a view draws. */
  viewInput(view: View = this.state.view): LayoutInput {
    return this.cache(view).input;
  }

  private cache(view: View): ViewCache {
    const c = this.filtered[view];
    if (c) return c;
    let out: ViewCache;
    if (this.collapsing()) {
      const base = this.cacheBase(view).model;
      const model = collapseGroups(base, this.state.collapsed);
      out = this.filtered[view] = { model, input: layoutInput(model) };
    } else out = this.cacheBase(view);
    // (the physical view's connections: IP only, non-IP only)
    const conn = this.connectionsFilter(view);
    if (!conn) return out;
    const model = withConnections(out.model, conn);
    return (this.filtered[view] = { model, input: layoutInput(model) });
  }

  private cacheBase(view: View): ViewCache {
    const shown = this.shownSet(view);
    // VMs the simulation restarted elsewhere: drawn in their new host
    if (view === 'physical' && this.placement) {
      const moved = withPlacement(shown ? filterModel(this.model, shown, view) : this.model, this.placement);
      return (this.filtered.physical = { model: moved, input: layoutInput(moved) });
    }
    // the logical view draws container networks as networks (model/virtual.ts withVirtualNetworks)
    if (!shown) return { model: view === 'logical' ? withVirtualNetworks(this.model) : this.model, input: this.input };
    const part = filterModel(this.model, shown, view);
    const model = view === 'logical' ? withVirtualNetworks(part) : part;
    return (this.filtered[view] = { model, input: layoutInput(model) });
  }

  // -------------------------------------------------------------- positions

  /** Displayed node centers of a view, keyed by entity id (without temporary drags). */
  positionsFor(view: LayoutView): Map<string, Pt> {
    if (this.isFiltered(view)) {
      let t = this.temp[view];
      // a filtered view is arranged once, when it is first shown; afterwards it only changes when the user moves or arranges it
      // (as Structured when the complete view is routed that way, else as Default)
      if (!t) this.tempRouting[view] = null;
      if (!t) t = this.temp[view] = this.strategyFor(view, this.viewInput(view), this.model.layout.routing[view] === 'orthogonal' ? 'structured' : 'default');
      return t;
    }
    return this.resolvedPositions(view);
  }

  /**
   * End a drag in a filtered view: the node keeps its new place for this
   * session only (never in the document). Returns false when not filtered.
   */
  commitTemporary(refs: string | readonly string[]): boolean {
    if (!this.isFiltered()) return false;
    const view = this.state.view;
    const next = new Map(this.positionsFor(view));
    let any = false;
    for (const ref of typeof refs === 'string' ? [refs] : refs) {
      const p = this.state.positions[view].get(ref);
      const id = ref.slice(ref.indexOf(':') + 1);
      if (!p || !next.has(id)) continue;
      next.set(id, { x: Math.round(p.x), y: Math.round(p.y) });
      this.state.positions[view].delete(ref);
      any = true;
    }
    if (any) this.temp[view] = next;
    return any;
  }

  /**
   * Auto-arrange results of the filtered views, per layout input (a
   * subset's input is built anew whenever the subset or the model changes)
   * and "view|strategy"; each strategy computed once, from the Default
   * result kept here.
   */
  private arranged = new WeakMap<LayoutInput, Map<string, Map<string, Pt>>>();
  /** How many auto-arrange results the filtered views have computed (a work counter: the tests read it). */
  layoutRuns = 0;

  private strategyFor(view: LayoutView, input: LayoutInput, st: ArrangeStrategy): Map<string, Pt> {
    let r = this.arranged.get(input);
    if (!r) this.arranged.set(input, (r = new Map()));
    let pos = r.get(view + '|' + st);
    if (pos) return pos;
    let base = r.get(view + '|default');
    if (!base) {
      base = strategyPositions(view, input, 'default');
      this.layoutRuns++;
      r.set(view + '|default', base);
    }
    if (st === 'default') return base;
    pos = strategyFromDefault(view, input, base, st);
    this.layoutRuns++;
    r.set(view + '|' + st, pos);
    return pos;
  }

  /**
   * Layout status of a filtered view: 'auto' while it shows Auto-arrange of
   * its subset, 'manual' after a node was moved. (The complete views get
   * theirs from the document.) Computes what is not known yet.
   */
  filteredStatus(view: LayoutView): 'auto' | 'manual' {
    return this.filteredArrangedWith(view).length ? 'auto' : 'manual';
  }

  /** filteredStatus as far as it is known without computing an auto-arrangement ('pending': see filteredArrangedWithKnown). */
  filteredStatusKnown(view: LayoutView): 'auto' | 'manual' | 'pending' {
    const k = this.filteredArrangedWithKnown(view);
    return k.matches.length ? 'auto' : k.unknown.length ? 'pending' : 'manual';
  }

  /** The strategies whose result a filtered view shows now, in STRATEGIES order (see ModelDoc.arrangedWith). Computes what is not known yet. */
  filteredArrangedWith(view: LayoutView): ArrangeStrategy[] {
    this.settleFiltered(view);
    return this.filteredArrangedWithKnown(view).matches;
  }

  /** filteredArrangedWith as far as it is known without computing (see ModelDoc.arrangedWithKnown): matches, and the strategies not decided yet. */
  filteredArrangedWithKnown(view: LayoutView): { matches: ArrangeStrategy[]; unknown: ArrangeStrategy[] } {
    const cur = this.positionsFor(view);
    const r = this.arranged.get(this.viewInput(view));
    const routing = this.routingFor(view);
    const matches: ArrangeStrategy[] = [];
    const unknown: ArrangeStrategy[] = [];
    for (const st of STRATEGIES) {
      if (STRATEGY_ROUTING[st] !== routing) continue;
      const auto = r && r.get(view + '|' + st);
      if (!auto) unknown.push(st);
      else if (samePositions(cur, auto)) matches.push(st);
    }
    return { matches, unknown };
  }

  /** Compute what a filtered view's layout status still needs; afterwards nothing is unknown. */
  settleFiltered(view: LayoutView): void {
    const input = this.viewInput(view);
    const routing = this.routingFor(view);
    for (const st of STRATEGIES) if (STRATEGY_ROUTING[st] === routing) this.strategyFor(view, input, st);
  }

  /** How many nodes a filtered view draws (what its auto-arrangement's cost grows with). */
  filteredViewSize(view: LayoutView): number {
    const input = this.viewInput(view);
    let c = this.sizes.get(input);
    if (!c) this.sizes.set(input, (c = {}));
    let n = c[view];
    if (n === undefined) n = c[view] = viewNodes(view, input).length;
    return n;
  }
  private sizes = new WeakMap<LayoutInput, { physical?: number; logical?: number }>();

  /**
   * How a view's cables and relations are routed now: 'orthogonal' (the
   * Structured arrangement) or undefined (the standard routing). The
   * document says it; a filtered view that was arranged with an option
   * follows that option until the filter ends.
   */
  routingFor(view: LayoutView): 'orthogonal' | undefined {
    const t = this.isFiltered(view) ? this.tempRouting[view] : null;
    if (t) return t === 'orthogonal' ? 'orthogonal' : undefined;
    return this.model.layout.routing[view];
  }

  /**
   * Auto-arrange the filtered view on screen: the shown subset only, in
   * this session only. Returns how many nodes moved.
   */
  arrangeFiltered(strategy: ArrangeStrategy = 'default'): number {
    const view = this.state.view;
    const auto = this.strategyFor(view, this.viewInput(view), strategy);
    const cur = this.positionsFor(view);
    let moved = 0;
    auto.forEach((p, id) => {
      const q = cur.get(id);
      if (!q || q.x !== p.x || q.y !== p.y) moved++;
    });
    this.temp[view] = auto;
    this.tempRouting[view] = STRATEGY_ROUTING[strategy] || 'standard';
    this.parked[view] = null;
    this.state.positions[view].clear();
    return moved;
  }

  setView(v: View): void {
    this.state.view = v;
  }

  select(ref: string | null): void {
    // a container network drawn as a network is selected as the container network
    if (ref && ref.indexOf('network:') === 0 && !this.model.index.networks.has(ref.slice(8))) {
      const n = withVirtualNetworks(this.model).index.networks.get(ref.slice(8));
      if (n && n.cnet) ref = n.cnet;
    }
    this.state.selected = ref && this.has(ref) ? ref : null;
    this.state.multi = [];
  }

  /** The objects selected: the set, else the one selected object, else none. */
  selection(): string[] {
    return this.state.multi.length ? this.state.multi.slice() : this.state.selected ? [this.state.selected] : [];
  }

  private get multiSel(): MultiSel {
    return { set: this.state.multi, primary: this.state.selected };
  }

  private setMulti(m: MultiSel): void {
    this.state.multi = m.set;
    this.state.selected = m.primary;
  }

  /** Shift/Ctrl+click: add a movable object to the selection, or take it out (multi-select.ts toggleInSelection). */
  toggleSelect(ref: string): void {
    // automatic connections form a set of their own (Keep n as relations): they don't move, so none joins a set that does
    if (isAutoRef(ref)) {
      if (!this.has(ref)) return;
      const cur = this.multiSel;
      this.setMulti(toggleInSelection(cur.primary && isAutoRef(cur.primary) ? cur : { set: [], primary: null }, ref, isAutoRef));
      return;
    }
    if (!refExists(this.model, ref) || !isMovableRef(ref, this.state.view)) return;
    if (this.state.selected && isAutoRef(this.state.selected)) this.select(null);
    this.setMulti(toggleInSelection(this.multiSel, ref, (r) => isMovableRef(r, this.state.view)));
  }

  /** A selection rectangle's objects: they replace the selection, or (add) join it. */
  selectRefs(refs: readonly string[], add: boolean): void {
    const ok = refs.filter((r) => refExists(this.model, r) && isMovableRef(r, this.state.view));
    if (this.state.selected && isAutoRef(this.state.selected)) this.select(null);
    const cur = this.multiSel;
    // adding to one object that can't move (a cable …): it leaves
    if (add && !cur.set.length && cur.primary && !isMovableRef(cur.primary, this.state.view)) cur.primary = null;
    this.setMulti(selectBox(cur, ok, add));
  }

  toggleProtocol(proto: string, visible: boolean): void {
    if (visible) this.state.hiddenProtocols.delete(proto);
    else this.state.hiddenProtocols.add(proto);
  }

  moveNode(ref: string, p: Pt): void {
    this.state.positions[this.state.view].set(ref, p);
  }

  /**
   * The displayed centres of nodes in the view on screen, by ref: a node being dragged at its drag position,
   * the others from the view's layout, built at most once for all of them (a gesture over a selection of any
   * size builds one layout, never one per node). A node the layout doesn't have is at (0, 0).
   */
  nodeCenters(refs: readonly string[]): Map<string, Pt> {
    const view = this.state.view;
    const drag = this.state.positions[view];
    const out = new Map<string, Pt>();
    let phys: PhysicalLayout | null = null;
    let log: LogicalLayout | null = null;
    for (const ref of refs) {
      const o = drag.get(ref);
      if (o) {
        out.set(ref, o);
        continue;
      }
      const c = ref.indexOf(':');
      if (view === 'physical') {
        if (!phys) phys = this.physicalLayout();
        const b = phys.boxes.get(ref.slice(c + 1));
        out.set(ref, b ? { x: b.cx, y: b.cy } : { x: 0, y: 0 });
      } else {
        if (!log) log = this.logicalLayout();
        const n = log.nodes.get(ref);
        out.set(ref, n ? { x: n.cx, y: n.cy } : { x: 0, y: 0 });
      }
    }
    return out;
  }

  resetPositions(): void {
    this.state.positions[this.state.view].clear();
  }

  logicalLayout(): LogicalLayout {
    const pos = this.positionsFor('logical');
    const input = this.viewInput('logical');
    const byRef = new Map<string, Pt>();
    for (const sp of logicalSpecs(input)) {
      const p = pos.get(sp.id);
      if (p) byRef.set(sp.ref, p);
    }
    return logicalLayoutFrom(input, byRef);
  }

  physicalLayout(): PhysicalLayout {
    const pos = new Map(this.positionsFor('physical'));
    this.state.positions.physical.forEach((p, ref) => {
      if (ref.indexOf('device:') === 0) pos.set(ref.slice(7), p);
    });
    if (this.placement) this.makeRoom(pos);
    return { boxes: physicalBoxes(this.viewInput('physical'), pos) };
  }

  /**
   * VMs restarted on another host (the simulation, drawn there): a host
   * that holds more grows from its top-left corner, and what lies below it
   * (or right of it) moves on by as much, so nothing overlaps; a host that
   * holds fewer keeps its place. Never stored: the simulation's drawing only.
   */
  private makeRoom(pos: Map<string, Pt>): void {
    const shown = this.shownSet('physical');
    const before = physicalBoxes(shown ? layoutInput(filterModel(this.model, shown, 'physical')) : this.input, pos);
    const after = physicalBoxes(this.viewInput('physical'), pos);
    const grown = Array.from(after)
      .filter(([id, b]) => {
        const o = before.get(id);
        return !!o && (b.h > o.h + 0.5 || b.w > o.w + 0.5);
      })
      .sort((p, q) => {
        const a = before.get(p[0]) as { cy: number; h: number };
        const b = before.get(q[0]) as { cy: number; h: number };
        return a.cy - a.h / 2 - (b.cy - b.h / 2) || (p[0] < q[0] ? -1 : 1);
      });
    for (const [id, b] of grown) {
      const o = before.get(id) as { cx: number; cy: number; w: number; h: number };
      const dh = Math.max(0, b.h - o.h);
      const dw = Math.max(0, b.w - o.w);
      const left = o.cx - o.w / 2;
      const top = o.cy - o.h / 2;
      const p = pos.get(id) as Pt;
      pos.set(id, { x: p.x + dw / 2, y: p.y + dh / 2 });
      before.forEach((x, other) => {
        if (other === id) return;
        const q = pos.get(other);
        if (!q) return;
        const xl = x.cx - x.w / 2;
        const xt = x.cy - x.h / 2;
        const below = dh > 0 && xt >= top + o.h - 1 && xl < left + b.w && xl + x.w > left;
        const right = dw > 0 && xl >= left + o.w - 1 && xt < top + b.h && xt + x.h > top;
        if (below || right) pos.set(other, { x: q.x + (right ? dw : 0), y: q.y + (below ? dh : 0) });
      });
    }
  }

  /** The automatic Physical edge of a port (diagram/physical.ts autoPortSide), with the boxes as drawn now; null: no cable on it. */
  autoPortSide(device: string, iface: string): Side | null {
    return autoPortSide(this.viewModel('physical'), this.physicalLayout(), device, iface);
  }

  render(): SceneResult {
    const s = this.state;
    if (s.view === 'physical') {
      return renderPhysical(this.viewModel('physical'), this.physicalLayout(), { showLabels: s.showLabels, showGroups: s.showGroups, positions: new Map(), orthogonal: this.routingFor('physical') === 'orthogonal' || undefined });
    }
    return renderLogical(this.viewModel('logical'), this.logicalLayout(), {
      showLabels: s.showLabels,
      showNetworks: s.showNetworks,
      showRoutes: s.showRoutes,
      showGroups: s.showGroups,
      hiddenProtocols: s.hiddenProtocols,
      positions: s.positions.logical,
      orthogonal: this.routingFor('logical') === 'orthogonal' || undefined,
      auto: this.autoLines(),
    });
  }

  // ------------------------------------------------------------ automatic connections

  private implied: { model: Model; drawn: ReturnType<typeof drawnImplied> } | null = null;

  /** What settings and services imply and no relation covers, of the whole model (a filter must not change what an address is). */
  private drawnImplied(): ReturnType<typeof drawnImplied> {
    if (!this.implied || this.implied.model !== this.model) this.implied = { model: this.model, drawn: drawnImplied(this.model) };
    return this.implied.drawn;
  }

  /** The automatic connections a ref stands for: one line's, or all of a bundle's ([]: none, or it is no longer there). */
  autoConnections(ref: string): ImpliedConnection[] {
    if (!isAutoRef(ref)) return [];
    const { lines, hubs } = this.drawnImplied();
    const hub = hubs.find((x) => x.id === ref);
    if (hub) return hub.members;
    const one = lines.find((c) => c.id === ref);
    if (one) return [one];
    for (const x of hubs) for (const c of x.members) if (c.id === ref) return [c];
    return [];
  }

  /** Every automatic connection of the model, whatever is shown now. */
  allAutoConnections(): ImpliedConnection[] {
    const { lines, hubs } = this.drawnImplied();
    return lines.concat(...hubs.map((x) => x.members));
  }

  /** The automatic connections the Logical view draws now: on, both ends shown, their protocol not hidden. */
  autoLines(): AutoLine[] {
    const s = this.state;
    if (s.view !== 'logical' || !s.showAuto) return [];
    const { lines, hubs } = this.drawnImplied();
    const shown = this.viewModel('logical').index.devices;
    const ok = (c: ImpliedConnection): boolean => !s.hiddenProtocols.has(c.protocol) && shown.has(c.client) && shown.has(c.server);
    const line = (c: ImpliedConnection): AutoLine => ({ ref: c.id, protocol: c.protocol, text: `${c.label} · auto`, from: [c.client], to: [c.server] });
    const out = lines.filter(ok).map(line);
    for (const x of hubs) {
      const members = x.members.filter(ok);
      // (a filter left only a few of its ends: a line each)
      if (members.length < HUB_FROM) out.push(...members.map(line));
      else {
        const text = `${x.label.replace(` ${x.members.length} `, ` ${members.length} `)} · auto`;
        const ends = members.map((c) => (x.direction === 'in' ? c.client : c.server));
        out.push({ ref: x.id, protocol: x.protocol, text, from: x.direction === 'in' ? ends : [x.hub], to: x.direction === 'in' ? [x.hub] : ends });
      }
    }
    return out;
  }

  /** Is this something of the model, or an automatic connection it implies? */
  private has(ref: string): boolean {
    return isAutoRef(ref) ? this.autoConnections(ref).length > 0 : refExists(this.model, ref);
  }

  /** What stays lit with a ref: what belongs to it, a device's automatic connections too, and an automatic connection's devices. */
  private related(m: Model, ref: string): Set<string> | null {
    if (isAutoRef(ref)) {
      const out = new Set<string>([ref]);
      for (const l of this.autoLines()) {
        const own = this.autoConnections(l.ref);
        if (l.ref === ref || own.some((c) => c.id === ref)) out.add(l.ref);
      }
      for (const c of this.autoConnections(ref)) out.add('device:' + c.client).add('device:' + c.server);
      return out;
    }
    if (!refExists(m, ref)) return null;
    const out = relatedRefs(m, ref);
    if (ref.indexOf('device:') === 0) {
      const id = ref.slice(7);
      for (const l of this.autoLines()) if (l.from.indexOf(id) >= 0 || l.to.indexOf(id) >= 0) out.add(l.ref);
    }
    return out;
  }

  /**
   * Refs to keep highlighted for the current selection (null = nothing
   * selected, or the selection is not part of the filtered view).
   */
  highlight(): Set<string> | null {
    const sel = this.state.selected;
    if (!sel) return null;
    const m = this.viewModel();
    if (!this.state.multi.length) return this.related(m, sel);
    // several objects: what belongs to any of them
    let out: Set<string> | null = null;
    for (const r of this.state.multi) {
      const own = this.related(m, r);
      if (!own) continue;
      if (!out) out = new Set();
      own.forEach((x) => (out as Set<string>).add(x));
    }
    return out;
  }
}
