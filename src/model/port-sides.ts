/**
 * The edges of a device that its ports sit on (the format's `port_sides`,
 * `side` and `logical_side`; presentation only: no analysis reads them).
 *
 *   port_sides    a device: the edges its ports may sit on in the Physical view (none: all four)
 *   side          an interface or opaque port: its edge in the Physical view; it wins over port_sides
 *   logical_side  an interface, or a device (its own port): left or right of its box in the Logical view
 *
 * Physical and Logical have a key each, so pinning a port in one view never moves it in the other.
 */

/** an edge of a device's box in the Physical view */
export type Side = 'top' | 'bottom' | 'left' | 'right';
/** a side of a device's box in the Logical view, which has ports only on its left and right */
export type LogicalSide = 'left' | 'right';

/** the edges, in the format's order (FORMAT.md) */
export const SIDES: readonly Side[] = ['top', 'bottom', 'left', 'right'];
export const LOGICAL_SIDES: readonly LogicalSide[] = ['left', 'right'];

export function isSide(v: unknown): v is Side {
  return typeof v === 'string' && (SIDES as readonly string[]).indexOf(v) >= 0;
}

export function isLogicalSide(v: unknown): v is LogicalSide {
  return v === 'left' || v === 'right';
}

/**
 * The sides of the Physical view a model pins, per device (the layout's input): the edges its ports may
 * use (absent: all four) and each pinned port's own edge, by interface or opaque port id.
 */
export interface DeviceSides {
  allowed?: readonly Side[];
  pinned: Map<string, Side>;
}

export type PortSideMap = Map<string, DeviceSides>;

interface SideSource {
  devices: ReadonlyArray<{ id: string; portSides?: Side[]; interfaces: ReadonlyArray<{ id: string; side?: Side }>; logical: ReadonlyArray<{ id: string; side?: Side; members: readonly string[] }>; opaquePorts: ReadonlyArray<{ id: string; side?: Side }> }>;
}

/**
 * The model's pinned sides of the Physical view, by device id. Only devices that pin something are in
 * the map, so a model without the keys gives an empty map (and the layout exactly as before). An
 * aggregate's `side` places its member ports (its cables end there), except a member with its own.
 */
export function portSideMap(model: SideSource): PortSideMap {
  const out: PortSideMap = new Map();
  for (const d of model.devices) {
    const pinned = new Map<string, Side>();
    for (const list of [d.interfaces, d.logical, d.opaquePorts]) for (const i of list) if (i.side) pinned.set(i.id, i.side);
    for (const agg of d.logical) if (agg.side) for (const mid of agg.members) if (!pinned.has(mid)) pinned.set(mid, agg.side);
    if (!d.portSides && !pinned.size) continue;
    out.set(d.id, d.portSides ? { allowed: d.portSides, pinned } : { pinned });
  }
  return out;
}
