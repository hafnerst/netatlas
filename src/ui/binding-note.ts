/**
 * What the policy card's filter-group binding input offers and says. A binding is FREE TEXT: typing offers the device's own
 * ports, zones or VLANs (matching what is typed), a binding that names something of the device is marked as existing, and
 * anything else stays as typed with an information note (never an error): it matches nothing in the simulation and is
 * exported as written. Pure and DOM-free; the card writes the result as text nodes only.
 */
import { bindingExists, deviceVlans } from '../analysis/checks-rulesets';
import type { FilterGroup, GroupKind } from '../model/net-policy';
import { Device, deviceInterfaces } from '../model/types';

/** The most a binding may hold (the usual text cap of a name). */
export const BINDING_MAX = 64;

export type BindingState = 'empty' | 'any' | 'existing' | 'unknown';

export interface BindingNote {
  state: BindingState;
  text: string;
}

const isVlan = (kind: string): boolean => kind === 'vlan';

/** The values worth offering for a binding of a group of this kind (VLANs for a vlan group; else ANY, ports and zones). */
export function bindingSuggestions(d: Device, kind: string): string[] {
  if (isVlan(kind)) return Array.from(deviceVlans(d)).sort((a, b) => a - b).map(String);
  const zones = d.policy ? d.policy.zones.map((z) => z.name) : [];
  return ['ANY'].concat(deviceInterfaces(d).map((i) => i.id), zones);
}

/** The suggestions that match what is typed: a prefix first, then the others that contain it (`2` on a 24-port switch: 2, 20–24, then 12…). */
export function matchingSuggestions(all: readonly string[], typed: string): string[] {
  const t = typed.trim().toLowerCase();
  if (!t) return all.slice();
  const lower = all.map((x) => x.toLowerCase());
  const pre = all.filter((_x, i) => lower[i].startsWith(t));
  const inside = all.filter((_x, i) => !lower[i].startsWith(t) && lower[i].indexOf(t) >= 0);
  return pre.concat(inside);
}

/** The note under a binding input. */
export function bindingNote(d: Device, kind: string, typed: string): BindingNote {
  const at = typed.trim();
  if (!at) return { state: 'empty', text: '' };
  if (at === 'ANY') return { state: 'any', text: 'ANY: every port or zone' };
  const g = { name: '', kind: kind as GroupKind, bind: [] } as FilterGroup;
  if (bindingExists(d, g, at)) {
    if (isVlan(kind)) return { state: 'existing', text: `existing: VLAN ${at} is on ${d.id}` };
    const zone = d.policy && d.policy.zones.some((z) => z.name === at);
    return { state: 'existing', text: zone ? `existing zone ${at}` : `existing port ${at}` };
  }
  return { state: 'unknown', text: `no such ${isVlan(kind) ? 'VLAN' : 'port or zone'} on ${d.id}: it matches nothing (kept as typed)` };
}
