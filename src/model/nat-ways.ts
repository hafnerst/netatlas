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

/** The column that says where a NAT row's outside is: SNAT's translation-ip, DNAT's nat-ip; null without a NAT type. */
export function outsideColumn(row: RulesetRow): 'translation-ip' | 'nat-ip' | null {
  const t = parseEnum(NAT_TYPES, row['nat-type'] || '');
  return t === 'SNAT' ? 'translation-ip' : t === 'DNAT' ? 'nat-ip' : null;
}

/** The outside interface of a NAT row; null while its type or that address is empty or invalid (the cell says so itself). */
export function outsideOf(dev: Device, row: RulesetRow): NatWay | null {
  const col = outsideColumn(row);
  const a = col ? parseAddress(cellText(row[col])) : null;
  return a && a.version === 4 ? interfaceHolding(dev, cellText(row[col as string])) : null;
}

export interface NatSides {
  inside: string[];
  outside: string[];
}

/**
 * A device's inside and outside interfaces, as its NAT rows say (the device configuration export): inside, each SNAT
 * row's `network-interface` and each DNAT row's way out (its `network-interface`, else the interface whose network
 * holds `translation-ip`); outside, each row's outsideOf. Sorted, each once; only interfaces the device has.
 */
export function natSides(dev: Device, rows: readonly RulesetRow[]): NatSides {
  const ids = new Set(deviceInterfaces(dev).map((i) => i.id));
  const inside = new Set<string>();
  const outside = new Set<string>();
  for (const row of rows) {
    const col = outsideColumn(row);
    if (!col) continue;
    const out = outsideOf(dev, row);
    if (out && 'iface' in out) outside.add(out.iface);
    const named = cellText(row['network-interface']);
    if (named !== '') {
      if (ids.has(named)) inside.add(named);
    } else if (col === 'nat-ip') {
      const way = interfaceHolding(dev, cellText(row['translation-ip']));
      if ('iface' in way) inside.add(way.iface);
    }
  }
  return { inside: Array.from(inside).sort(), outside: Array.from(outside).sort() };
}
