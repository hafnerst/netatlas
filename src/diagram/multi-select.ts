/**
 * Several objects selected together in the diagram, and moved together
 * (DOM-free; the session keeps the set, the app draws and drags it).
 *
 *   - Only movable objects join a set: devices, networks, and in the
 *     physical view a bus (an interconnect drawn as a bar).
 *   - The set keeps the order the objects were chosen in. Its primary object
 *     (`ViewState.selected`, the one the Inspector, Focus, Diagnose and the
 *     palette act on) is the last one added.
 *   - What moves: each object of the set drawn in the view, a guest replaced
 *     by the machine it runs on (physical view), a group by its member
 *     devices, nested groups included; nothing twice.
 */

import { Pt } from '../layout/geometry';
import { Model } from '../model/types';
import { hostOf, isGuest, machineOf } from '../model/virtual';

export type MoveView = 'physical' | 'logical';

/** Can this object be dragged in this view (and so join a set)? */
export function isMovableRef(ref: string, view: MoveView): boolean {
  return ref.indexOf('device:') === 0 || ref.indexOf('network:') === 0 || (view === 'physical' && ref.indexOf('interconnect:') === 0);
}

/** A set with its primary object: `set` holds two or more refs, or none (one object selected alone, or nothing). */
export interface MultiSel {
  set: string[];
  primary: string | null;
}

/**
 * Shift/Ctrl+click on an object: add it to the selection, or take it out.
 * Starting from one selected object, that object and the clicked one form
 * the set (when the first can move). The added object becomes the primary;
 * taking out the primary makes the last remaining one primary. A set of one
 * is a plain single selection again.
 */
export function toggleInSelection(cur: MultiSel, ref: string, movable: (ref: string) => boolean): MultiSel {
  let set = cur.set.length ? cur.set.slice() : cur.primary && movable(cur.primary) ? [cur.primary] : [];
  let primary: string | null;
  const at = set.indexOf(ref);
  if (at >= 0) {
    set.splice(at, 1);
    primary = cur.primary === ref || (cur.primary !== null && set.indexOf(cur.primary) < 0) ? (set.length ? set[set.length - 1] : null) : cur.primary;
  } else {
    set.push(ref);
    primary = ref;
  }
  if (set.length < 2) set = [];
  return { set, primary };
}

/** A rectangle (selection, frame, a node's box) in one coordinate space. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The rectangle spanned by two corners (in any order). */
export function spanBox(a: Pt, b: Pt): Box {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
}

/** Does `inner` lie completely inside `outer` (edges included)? */
export function boxInside(inner: Box, outer: Box): boolean {
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
}

/** The refs whose boxes lie completely inside a rectangle, in the order given (each once). */
export function refsInBox(boxes: ReadonlyArray<{ ref: string; box: Box }>, rect: Box): string[] {
  const out: string[] = [];
  for (const b of boxes) if (boxInside(b.box, rect) && out.indexOf(b.ref) < 0) out.push(b.ref);
  return out;
}

/** Selecting with a rectangle: what it holds replaces the set, or (adding) joins it. The last one becomes primary when the set changes. */
export function selectBox(cur: MultiSel, hits: string[], add: boolean): MultiSel {
  const base = add ? (cur.set.length ? cur.set.slice() : cur.primary ? [cur.primary] : []) : [];
  for (const r of hits) if (base.indexOf(r) < 0) base.push(r);
  if (!hits.length) return add ? cur : { set: [], primary: null };
  const primary = add && cur.primary && base.indexOf(cur.primary) >= 0 && hits.indexOf(cur.primary) >= 0 ? cur.primary : hits[hits.length - 1];
  return base.length >= 2 ? { set: base, primary } : { set: [], primary: base[0] || null };
}

/** The ids of the groups nested in a group (the group itself first), parents before children. */
export function groupTree(model: Model, group: string): string[] {
  const out = [group];
  for (let i = 0; i < out.length; i++) for (const g of model.groups) if (g.parent === out[i] && out.indexOf(g.id) < 0) out.push(g.id);
  return out;
}

/** The devices in a group or a group nested in it (model order). A guest is left out in the physical view: it moves with its host. */
export function groupDevices(model: Model, group: string, view: MoveView): string[] {
  const tree = new Set(groupTree(model, group));
  return model.devices.filter((d) => d.group !== undefined && tree.has(d.group) && !(view === 'physical' && isGuest(d) && hostOf(model, d))).map((d) => d.id);
}

/**
 * What moves when these objects are moved: refs that the view can move, in
 * order and each once. A guest in the physical view moves its machine; a
 * group moves its devices (nested groups included). `drawn` says whether
 * the view shows a ref (a filtered view shows fewer).
 */
export function moverRefs(model: Model, view: MoveView, refs: readonly string[], drawn: (ref: string) => boolean): string[] {
  const out: string[] = [];
  const add = (r: string): void => {
    if (out.indexOf(r) < 0 && isMovableRef(r, view) && drawn(r)) out.push(r);
  };
  for (const ref of refs) {
    if (ref.indexOf('group:') === 0) {
      for (const id of groupDevices(model, ref.slice(6), view)) add('device:' + id);
      continue;
    }
    const d = ref.indexOf('device:') === 0 ? model.index.devices.get(ref.slice(7)) : undefined;
    if (d && view === 'physical' && isGuest(d) && hostOf(model, d)) add('device:' + machineOf(model, d).id);
    else add(ref);
  }
  return out;
}

/** Every start position moved by one offset (whole units: positions are stored as integers). */
export function offsetAll(starts: ReadonlyMap<string, Pt>, dx: number, dy: number): Map<string, Pt> {
  const out = new Map<string, Pt>();
  starts.forEach((p, ref) => out.set(ref, { x: Math.round(p.x + dx), y: Math.round(p.y + dy) }));
  return out;
}

/** The undo step's name: "Move core1", "Move 5 devices", "Move 3 objects" (when not all are devices). */
export function moveLabel(refs: readonly string[]): string {
  if (refs.length === 1) return 'Move ' + refs[0].slice(refs[0].indexOf(':') + 1);
  const devices = refs.every((r) => r.indexOf('device:') === 0);
  return `Move ${refs.length} ${devices ? 'devices' : 'objects'}`;
}
