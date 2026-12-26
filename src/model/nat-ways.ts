/**
 * Which interface of a device a NAT rule's outside address belongs to: a source NAT row translates on the way out of
 * the interface whose own IPv4 network holds its `translation-ip`, a destination NAT row matches what comes in through
 * the interface whose network holds its `nat-ip` (docs/FORMAT.md, "NAT rules"). One derivation for the simulation and
 * the path tracer (analysis/nat.ts), the rows' checks (ruleset-ctx.ts) and the device configuration export.
 *
 * Every written address of an interface counts (secondary ones too); a loopback does not (nothing leaves or enters
 * the device through it). None, or several interfaces, is a problem and never a guess. Pure.
 */
import { parseAddress, parsePrefix, prefixContains } from './ip';
import { NAT_TYPES, RulesetRow, cellText, parseEnum } from './ruleset';
import { Device, deviceInterfaces, isLoopback } from './types';

export type NatWay = { iface: string } | { problem: string };

/** The one interface of a device whose own IPv4 network holds an address, or why there is none. */
export function interfaceHolding(dev: Device, address: string): NatWay {
  const a = parseAddress(cellText(address));
  if (!a || a.version !== 4) return { problem: 'it is no IPv4 address' };
  const held = deviceInterfaces(dev)
    .filter((i) => !isLoopback(i) && i.addresses.some((t) => {
      const p = parsePrefix(t);
      return !!p && prefixContains(p, a);
    }))
    .map((i) => i.id);
  if (held.length === 1) return { iface: held[0] };
  if (!held.length) return { problem: `no interface of ${dev.id} has a network that holds it` };
  const shown = held.slice().sort();
  return { problem: `several interfaces of ${dev.id} have a network that holds it (${shown.slice(0, 4).join(', ')}${shown.length > 4 ? ` and ${shown.length - 4} more` : ''})` };
}

/** The column that says where a NAT row's outside is: SNAT's (and, when written, NO_NAT's) translation-ip, DNAT's nat-ip; null when none does. */
export function outsideColumn(row: RulesetRow): 'translation-ip' | 'nat-ip' | null {
  const t = parseEnum(NAT_TYPES, row['nat-type'] || '');
  return t === 'SNAT' || (t === 'NO_NAT' && cellText(row['translation-ip']) !== '') ? 'translation-ip' : t === 'DNAT' ? 'nat-ip' : null;
}

/** The interface a source NAT (or a NO_NAT) row names in place of an address: the row translates to the address it has then. An address wins over an interface of the same name. */
export function masqueradeOf(dev: Device, row: RulesetRow): string | undefined {
  if (outsideColumn(row) !== 'translation-ip') return undefined;
  const t = cellText(row['translation-ip']);
  return t !== '' && !parseAddress(t) && deviceInterfaces(dev).some((i) => i.id === t) ? t : undefined;
}

/** The outside interface of a NAT row; null while its type or that address is empty or invalid (the cell says so itself). */
export function outsideOf(dev: Device, row: RulesetRow): NatWay | null {
  const col = outsideColumn(row);
  const own = masqueradeOf(dev, row);
  if (own !== undefined) return { iface: own };
  const a = col ? parseAddress(cellText(row[col])) : null;
  return a && a.version === 4 ? interfaceHolding(dev, cellText(row[col as string])) : null;
}

/**
 * The inside interface of a NAT row: SNAT's `network-interface`; DNAT's way out, its `network-interface`, else the one
 * interface whose network holds `translation-ip`. Undefined when the row doesn't say or the device has no such interface.
 */
export function insideOf(dev: Device, row: RulesetRow): string | undefined {
  const col = outsideColumn(row);
  if (!col && parseEnum(NAT_TYPES, row['nat-type'] || '') !== 'NO_NAT') return undefined;
  const named = cellText(row['network-interface']);
  if (named !== '') return deviceInterfaces(dev).some((i) => i.id === named) ? named : undefined;
  const way = col === 'nat-ip' ? interfaceHolding(dev, cellText(row['translation-ip'])) : null;
  return way && 'iface' in way ? way.iface : undefined;
}

/** The interface that is both the inside and the outside of one NAT row (a warning on the row), or undefined. */
export function bothSides(dev: Device, row: RulesetRow): string | undefined {
  // (an exemption translates nothing: both sides of it may be one)
  if (parseEnum(NAT_TYPES, row['nat-type'] || '') === 'NO_NAT') return undefined;
  const out = outsideOf(dev, row);
  return out && 'iface' in out && insideOf(dev, row) === out.iface ? out.iface : undefined;
}

export interface NatSides {
  inside: string[];
  outside: string[];
}

/**
 * A device's inside and outside interfaces, as its NAT rows say (the device configuration export): each row's insideOf
 * and outsideOf. Sorted, each once; only interfaces the device has. An interface can be in both lists (the export says
 * so).
 */
export function natSides(dev: Device, rows: readonly RulesetRow[]): NatSides {
  const inside = new Set<string>();
  const outside = new Set<string>();
  for (const row of rows) {
    const out = outsideOf(dev, row);
    if (out && 'iface' in out) outside.add(out.iface);
    const i = insideOf(dev, row);
    if (i !== undefined) inside.add(i);
  }
  return { inside: Array.from(inside).sort(), outside: Array.from(outside).sort() };
}
