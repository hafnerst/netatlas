/**
 * The edits of a switch's kind and features on the model's YAML, each one undo step through ModelDoc.change: Layer 2,
 * Layer 3 or unmanaged (with what an unmanaged switch cannot have), the ACL / firewall policy and NAT on and off, and
 * IGMP / MLD snooping per VLAN. The UI calls these through ModelDoc's methods and never builds YAML.
 *
 * A feature's switch writes only that switch: what it still needs (a policy's default action, NAT's rows) is
 * never chosen for the user, it is reported until filled in. Off keeps every row and setting.
 */
import type { ModelDoc } from './document';
import { SNOOPING_KEY, unsetSnoopingVlans } from '../model/snooping';
import { UNMANAGED_DEVICE_KEYS, UNMANAGED_PORT_KEYS, isVendorKey } from '../model/unmanaged';
import { vlanRangesText } from '../model/derive';
import { unmanagedOption } from '../model/capabilities';
import { typeParams } from '../validation/simulation';
import { YMap, YNode, boolNode, mapNode, strNode } from '../yaml/parse';
import { SCHEMA } from '../yaml/schema';

type Path = Array<string | number>;

export type SwitchKind = 'l2' | 'l3' | 'unmanaged';

const device = (i: number): Path => ['devices', i];
const mapAt = (doc: ModelDoc, p: Path): YMap | null => {
  const n = doc.get(p);
  return n && n.kind === 'map' ? n : null;
};
const isEmpty = (n: YNode | undefined): boolean => !!n && ((n.kind === 'map' && n.entries.size === 0) || (n.kind === 'seq' && n.items.length === 0));
const count = (n: number, one: string, many = one + 's'): string => `${n} ${n === 1 ? one : many}`;

/** What a switch is as written; null: the device is no switch. */
export function switchKind(doc: ModelDoc, devIndex: number): SwitchKind | null {
  const dp = device(devIndex);
  if (!unmanagedOption(doc.text(dp.concat('type')) || '')) return null;
  return doc.text(dp.concat('unmanaged')) === 'true' ? 'unmanaged' : doc.text(dp.concat('layer3')) === 'true' ? 'l3' : 'l2';
}

/** The words of a device key's removal ("3 static routes"); '' for what is said elsewhere or says nothing (an empty list). */
export function removalText(key: string, n: YNode): string {
  const size = n.kind === 'seq' ? n.items.length : n.kind === 'map' ? n.entries.size : 1;
  if (!size) return '';
  switch (key) {
    case 'layer3':
      return '';
    case 'logical_interfaces':
      return `${count(size, 'logical interface')} (with ${size === 1 ? 'its' : 'their'} addresses)`;
    case 'router_id':
      return 'the router ID';
    case 'protocols':
      return count(size, 'routing protocol');
    case 'routes':
      return count(size, 'static route');
    case 'services':
      return count(size, 'service');
    case 'policy':
      return 'the ACL policy';
    case 'communication_matrix':
      return count(size, 'communication matrix row');
    case 'nat_rules':
      return count(size, 'NAT rule');
    case SNOOPING_KEY:
      return count(size, 'IGMP / MLD snooping entry', 'IGMP / MLD snooping entries');
    case 'dns_names':
      return count(size, 'DNS name');
    case 'dns_servers':
      return count(size, 'DNS server address', 'DNS server addresses');
    case 'management':
      return count(size, 'management interface');
    case 'profiles':
      return count(size, 'profile');
    case 'settings': {
      let k = 0;
      if (n.kind === 'map') n.entries.forEach((e) => (k += e.value.kind === 'map' ? e.value.entries.size : 1));
      return k ? count(k, 'setting') : '';
    }
    case 'users':
      return count(size, 'local user');
  }
  return isVendorKey(key) ? `the ${key} block` : key;
}

/** The paths that go when a switch becomes unmanaged, and what they are, in words. */
function unmanagedPlan(doc: ModelDoc, devIndex: number): { paths: Path[]; removed: string[] } {
  const dp = device(devIndex);
  const paths: Path[] = [];
  const removed: string[] = [];
  const d = mapAt(doc, dp);
  if (!d) return { paths, removed };
  const keys = (UNMANAGED_DEVICE_KEYS as readonly string[]).concat(Array.from(d.entries.keys()).filter(isVendorKey));
  for (const k of keys) {
    const n = doc.get(dp.concat(k));
    if (!n) continue;
    paths.push(dp.concat(k));
    const t = removalText(k, n);
    if (t) removed.push(t);
  }
  // its ports: grouped by what goes, not listed one by one
  const ports = doc.get(dp.concat('interfaces'));
  const vlans = new Set<number>();
  const addresses = new Set<number>();
  const other = new Set<number>();
  let sim = 0;
  if (ports && ports.kind === 'seq') {
    ports.items.forEach((p, i) => {
      if (p.kind !== 'map') return;
      const pp = dp.concat('interfaces', i);
      for (const k of Array.from(p.entries.keys())) {
        if ((UNMANAGED_PORT_KEYS as readonly string[]).indexOf(k) < 0 && !isVendorKey(k) && k !== 'simulation') continue;
        paths.push(pp.concat(k));
        if (k === 'simulation') sim++;
        else (k === 'vlans' || k === 'native' ? vlans : k === 'ip' || k === 'ipv4' || k === 'ipv6' ? addresses : other).add(i);
      }
    });
  }
  const on = (s: Set<number>): string => count(s.size, 'port');
  if (vlans.size) removed.unshift(`the VLANs of ${on(vlans)}`);
  if (addresses.size) removed.push(`the addresses of ${on(addresses)}`);
  if (other.size) removed.push(`the configuration of ${on(other)}`);
  // its simulation attributes: those an unmanaged switch has (its boot time) stay
  const allowed = typeParams({ type: 'switch', unmanaged: true }).map((x) => x.yaml);
  const own = mapAt(doc, dp.concat('simulation'));
  if (own) for (const k of Array.from(own.entries.keys())) if (allowed.indexOf(k) < 0) {
    paths.push(dp.concat('simulation', k));
    sim++;
  }
  if (sim) removed.push(count(sim, 'simulation setting'));
  return { paths, removed };
}

/**
 * What changing a switch's kind takes away, in words, for the confirmation (nothing: change it without asking), and
 * the relations and the rulesets (`kept`) that stay and are then reported.
 */
export function switchKindPlan(doc: ModelDoc, devIndex: number, kind: SwitchKind): { removed: string[]; relations: string[]; kept: string[] } {
  if (kind === switchKind(doc, devIndex) || kind === 'l3') return { removed: [], relations: [], kept: [] };
  if (kind === 'l2') return switchKind(doc, devIndex) === 'l3' ? doc.layer2Removal(devIndex) : { removed: [], relations: [], kept: [] };
  const id = doc.text(device(devIndex).concat('id'));
  const model = doc.result.model;
  return {
    removed: unmanagedPlan(doc, devIndex).removed,
    relations: model && id ? model.relations.filter((r) => r.endpoints.some((e) => e.device === id)).map((r) => `${r.id} (${r.protocol})`) : [],
    kept: [],
  };
}

/** Make a switch a Layer 2, a Layer 3 or an unmanaged one, with what switchKindPlan lists; one undo step. False: it is that already, or no switch. */
export function setSwitchKind(doc: ModelDoc, devIndex: number, kind: SwitchKind): boolean {
  const now = switchKind(doc, devIndex);
  if (now === null || now === kind) return false;
  const dp = device(devIndex);
  const id = doc.text(dp.concat('id')) || 'the switch';
  if (now !== 'unmanaged' && kind !== 'unmanaged') {
    doc.setLayer3(devIndex, kind === 'l3');
    return true;
  }
  if (kind !== 'unmanaged') {
    doc.change(`Make ${id} a Layer ${kind === 'l3' ? 3 : 2} switch`, () => {
      doc.removeAt(dp.concat('unmanaged'));
      if (kind === 'l3') doc.setAt(dp.concat('layer3'), boolNode(true), SCHEMA.device as unknown as string[]);
    });
    return true;
  }
  const plan = unmanagedPlan(doc, devIndex);
  doc.change(`Make ${id} an unmanaged switch`, () => {
    // (every path is a key of a mapping: removing one moves no other)
    for (const p of plan.paths) doc.removeAt(p);
    if (isEmpty(doc.get(dp.concat('simulation')))) doc.removeAt(dp.concat('simulation'));
    doc.setAt(dp.concat('unmanaged'), boolNode(true), SCHEMA.device as unknown as string[]);
  });
  return true;
}

/**
 * The ACL / firewall policy on or off. On writes `enabled: true` and nothing else: the default action is the
 * user's (validation asks for it). Off keeps the policy's settings and the matrix; with no policy there is nothing to
 * turn off, and nothing is written.
 */
export function setPolicyEnabled(doc: ModelDoc, devIndex: number, on: boolean): boolean {
  return setEnabled(doc, device(devIndex).concat('policy'), on, 'the ACL / firewall policy');
}

/** NAT on or off (`services.nat.enabled`). On writes only that: its inside and outside follow from the NAT rules. Off keeps the rules. */
export function setNatEnabled(doc: ModelDoc, devIndex: number, on: boolean): boolean {
  return setEnabled(doc, device(devIndex).concat('services', 'nat'), on, 'NAT');
}

function setEnabled(doc: ModelDoc, at: Path, on: boolean, what: string): boolean {
  const was = doc.text(at.concat('enabled'));
  if (was === String(on) || (!on && !doc.get(at))) return false;
  doc.change(`Turn ${what} ${on ? 'on' : 'off'}`, () => {
    for (let i = 3; i <= at.length; i++) doc.ensureMap(at.slice(0, i), (i === 3 ? SCHEMA.device : SCHEMA.netServices) as unknown as string[]);
    doc.setAt(at.concat('enabled'), boolNode(on), (at[at.length - 1] === 'nat' ? SCHEMA.nat : SCHEMA.netPolicy) as unknown as string[]);
  });
  return true;
}

interface Entry {
  key: string;
  from: number;
  to: number;
  value: YNode;
}
const keyOf = (from: number, to: number): string => (from === to ? String(from) : `${from}-${to}`);

/** The snooping entries as written; a key that is no VLAN or range has from NaN and is never touched. */
function snoopingEntries(doc: ModelDoc, p: Path): Entry[] {
  const m = mapAt(doc, p);
  if (!m) return [];
  return Array.from(m.entries.values()).map((e) => {
    const x = /^(\d{1,4})(?:-(\d{1,4}))?$/.exec(e.key);
    return { key: e.key, from: x ? Number(x[1]) : NaN, to: x ? Number(x[2] || x[1]) : NaN, value: e.value };
  });
}

/** VLAN IDs as runs of consecutive ones. */
export function vlanRuns(ids: ReadonlyArray<number>): Array<{ from: number; to: number }> {
  if (!ids.length) return [];
  return vlanRangesText(ids.slice()).split(',').map((x) => {
    const [a, b] = x.split('-').map(Number);
    return { from: a, to: b === undefined ? a : b };
  });
}

/**
 * State IGMP / MLD snooping for VLANs (runs of them): each is cut out of the ranges that cover it, which keep their
 * value for the others ("30-39" with 35 changed: "30-34", 35, "36-39"), and joins a neighbouring range of the same
 * value again. undefined: not stated. One undo step.
 */
export function setSnoopingVlans(doc: ModelDoc, devIndex: number, runs: ReadonlyArray<{ from: number; to: number }>, value: 'enabled' | 'disabled' | undefined, label?: string): boolean {
  const p = device(devIndex).concat(SNOOPING_KEY);
  const before = snoopingEntries(doc, p);
  let es = before.slice();
  for (const r of runs) {
    const next: Entry[] = [];
    for (const e of es) {
      if (!(e.from <= r.to && e.to >= r.from)) next.push(e);
      else {
        if (e.from < r.from) next.push({ key: keyOf(e.from, r.from - 1), from: e.from, to: r.from - 1, value: e.value });
        if (e.to > r.to) next.push({ key: keyOf(r.to + 1, e.to), from: r.to + 1, to: e.to, value: e.value });
      }
    }
    if (value) {
      const own: Entry = { key: '', from: r.from, to: r.to, value: strNode(value) };
      const joins = (e: Entry): boolean => e.to > e.from && e.value.kind === 'scalar' && e.value.value === value && (e.to === r.from - 1 || e.from === r.to + 1);
      for (const e of next.filter(joins)) {
        own.from = Math.min(own.from, e.from);
        own.to = Math.max(own.to, e.to);
      }
      own.key = keyOf(own.from, own.to);
      es = next.filter((e) => !joins(e)).concat([own]);
    } else es = next;
  }
  const at = (e: Entry): number => (Number.isNaN(e.from) ? Infinity : e.from);
  es = es.map((e, i) => ({ e, i })).sort((a, b) => (at(a.e) === at(b.e) ? a.i - b.i : at(a.e) - at(b.e))).map((x) => x.e);
  const said = (xs: Entry[]): string => JSON.stringify(xs.map((e) => [e.key, e.value.kind === 'scalar' ? e.value.value : null]));
  if (said(es) === said(before)) return false;
  const vlans = runs.map((r) => keyOf(r.from, r.to)).join(', ');
  doc.change(label || `${value ? 'Set' : 'Clear'} IGMP / MLD snooping of VLAN ${vlans}`, () => {
    if (es.length) doc.setAt(p, mapNode(es.map((e) => [e.key, e.value] as [string, YNode]), true), SCHEMA.device as unknown as string[]);
    else doc.removeAt(p);
  });
  return true;
}

/** State snooping for every VLAN of the switch that has no choice ("State all unset: Off"); one undo step. The number of VLANs stated. */
export function stateUnsetSnooping(doc: ModelDoc, devIndex: number, value: 'enabled' | 'disabled'): number {
  const id = doc.text(device(devIndex).concat('id'));
  const d = doc.result.model && id ? doc.result.model.index.devices.get(id) : undefined;
  const unset = d ? unsetSnoopingVlans(d) : [];
  if (!unset.length) return 0;
  return setSnoopingVlans(doc, devIndex, vlanRuns(unset), value, `Turn IGMP / MLD snooping ${value === 'enabled' ? 'on' : 'off'} for ${count(unset.length, 'VLAN')} without a choice`) ? unset.length : 0;
}
