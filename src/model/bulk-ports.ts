/**
 * Editing several ports of a device at once: one operation, planned first
 * (each port before and after, what is left as it is and why, and the same
 * grouped by change for the preview), then applied by the editor as one undo
 * step (editor/document.ts applyPortPlan). Pure; the model is not touched.
 *
 *   access     the ports become access ports of one VLAN (no native);
 *   trunk      the ports become trunks of a VLAN list, with an optional native;
 *   add        VLANs are added to each port's own; an access port becomes a
 *              trunk whose native VLAN is the one it had (it stays untagged);
 *   remove     VLANs are taken off each port (a native that is removed goes
 *              too); with one left it is an access port, with none it has no
 *              VLAN;
 *   state      the ports' administrative state, up or down.
 *
 * A port is a physical one or an aggregate (a logical interface with members).
 *
 * A routed port, an aggregate's member (it takes the aggregate's VLANs) and a
 * port that carries all of the VLANs already (add) or none of them (remove)
 * are left as they are, and said so. Every VLAN operation is linear in a port's VLANs: a plan runs on each
 * key a person types.
 */
import { Device, Interface, VLAN_MAX, VlanRange } from './types';

export type BulkOp = { kind: 'access'; vlan: number } | { kind: 'trunk'; vlans: number[]; native?: number } | { kind: 'add' | 'remove'; vlans: number[] } | { kind: 'state'; state: 'up' | 'down' };

/** What is written on a port: its VLANs and native (none: removed), or its administrative state. */
export type PortWrite = { vlans: number[]; native?: number } | { adminState: 'up' | 'down' };

export interface PortPlanRow {
  port: string;
  before: string;
  after: string;
  /** what will be written (null: unchanged) */
  write: PortWrite | null;
  /** why it is left as it is */
  note?: string;
}

/** The VLAN IDs of a port's ranges, sorted, each once. */
export function portVlanIds(i: Interface): number[] {
  const out = new Set<number>();
  for (const r of i.vlans as VlanRange[]) for (let v = Math.max(1, r.from); v <= r.to && v <= VLAN_MAX; v++) out.add(v);
  return Array.from(out).sort((a, b) => a - b);
}

/** "access 10", "trunk 10, 20 (native 99)", "no VLAN", "routed". */
export function portText(vlans: number[], native?: number, routed?: boolean): string {
  if (routed) return 'routed';
  if (!vlans.length) return 'no VLAN';
  if (vlans.length === 1 && native === undefined) return `access ${vlans[0]}`;
  return `trunk ${compact(vlans)}${native !== undefined ? ` (native ${native})` : ''}`;
}

function compact(ids: number[]): string {
  const out: string[] = [];
  for (let k = 0; k < ids.length; k++) {
    let j = k;
    while (j + 1 < ids.length && ids[j + 1] === ids[j] + 1) j++;
    out.push(j > k + 1 ? `${ids[k]}-${ids[j]}` : j === k + 1 ? `${ids[k]}, ${ids[j]}` : `${ids[k]}`);
    k = j;
  }
  return out.join(', ');
}

/** The ports a plan can change: the physical ones, then the aggregates. */
export function bulkPorts(device: Device): Interface[] {
  return device.interfaces.concat(device.logical.filter((l) => l.members.length > 0));
}

/**
 * The plan: a row for each of `ports` that is a port of the device, in the device's order. `members`: the aggregate of a
 * port as the file writes it, also when the model refused that aggregate.
 */
export function planPortEdit(device: Device, ports: string[], op: BulkOp, members: ReadonlyMap<string, string> = new Map()): PortPlanRow[] {
  const rows: PortPlanRow[] = [];
  const wanted = new Set(ports);
  const lagOf = new Map(members);
  for (const l of device.logical) for (const m of l.members) if (!lagOf.has(m)) lagOf.set(m, l.id);
  // (one list for every port that gets it)
  const list = op.kind === 'trunk' ? Array.from(new Set(op.native !== undefined ? op.vlans.concat([op.native]) : op.vlans)).sort((a, b) => a - b) : [];
  const named = new Set(op.kind === 'add' || op.kind === 'remove' ? op.vlans : []);
  bulkPorts(device).forEach((i) => {
    if (!wanted.has(i.id)) return;
    if (op.kind === 'state') {
      const text = (s: string | undefined): string => (s === undefined ? 'not stated' : s === 'up' ? 'enabled' : 'disabled');
      const same = i.adminState === op.state;
      const row: PortPlanRow = { port: i.id, before: text(i.adminState), after: text(op.state), write: same ? null : { adminState: op.state } };
      if (same) row.note = 'already so';
      rows.push(row);
      return;
    }
    const cur = portVlanIds(i);
    const before = portText(cur, i.native, i.routed);
    const left = (note: string): void => void rows.push({ port: i.id, before, after: before, write: null, note });
    if (i.routed) return left('a routed port carries no VLAN');
    const lag = lagOf.get(i.id);
    if (lag !== undefined) return left(`a member of ${lag}: it takes the VLANs of ${lag}`);
    let next: { vlans: number[]; native?: number };
    if (op.kind === 'access') next = { vlans: [op.vlan] };
    else if (op.kind === 'trunk') {
      if (list.length === 1) return left('one VLAN makes an access port: use Access VLAN, or name more VLANs');
      next = { vlans: list, native: op.native };
    } else {
      const had = new Set(cur);
      const these = named.size === 1 ? `VLAN ${op.vlans[0]}` : 'these VLANs';
      if (op.kind === 'add') {
        const more = Array.from(named).filter((v) => !had.has(v));
        if (!more.length) return left(`already carries ${these}`);
        // (an access port's VLAN is untagged: as the trunk's native it stays so)
        next = { vlans: cur.concat(more).sort((a, b) => a - b), native: cur.length === 1 ? cur[0] : i.native };
      } else {
        const rest = cur.filter((v) => !named.has(v));
        if (rest.length === cur.length) return left(named.size === 1 ? `does not carry ${these}` : `carries none of ${these}`);
        // (one VLAN is an access port, which has no native)
        next = { vlans: rest, native: rest.length < 2 || (i.native !== undefined && named.has(i.native)) ? undefined : i.native };
      }
    }
    const after = portText(next.vlans, next.native);
    if (after === before) return left('already so');
    rows.push({ port: i.id, before, after, write: next });
  });
  return rows;
}

/** Ports of one change (or one reason to be left alone), in the device's order. */
export interface PortPlanGroup {
  ports: string[];
  /** "Gi1/0/1–3, Gi1/0/7" */
  portsText: string;
  /** a change: the state before and after */
  before?: string;
  after?: string;
  /** left alone: why */
  note?: string;
  /** the whole line: "3 ports: access 10 → access 20 (Gi1/0/1–3)", "2 ports left alone: an access port (Gi1/0/8–9)" */
  text: string;
}

/** Port names shortened: runs of the same name with numbers one apart are a range ("Gi1/0/1–3"). In the given order. */
export function portNames(ports: readonly string[]): string {
  const split = (p: string): { head: string; n: number } | null => {
    let k = p.length;
    while (k > 0 && p.charCodeAt(k - 1) >= 48 && p.charCodeAt(k - 1) <= 57) k--;
    const digits = p.slice(k);
    return digits === '' || digits.length > 9 || (digits.length > 1 && digits.charAt(0) === '0') ? null : { head: p.slice(0, k), n: Number(digits) };
  };
  const out: string[] = [];
  for (let k = 0; k < ports.length; k++) {
    const a = split(ports[k]);
    let j = k;
    for (let n = a; n && j + 1 < ports.length; j++) {
      const b = split(ports[j + 1]);
      if (!b || b.head !== n.head || b.n !== n.n + 1) break;
      n = b;
    }
    if (j > k && a) out.push(`${ports[k]}–${a.n + j - k}`);
    else out.push(ports[k]);
    k = j;
  }
  return out.join(', ');
}

/** A plan grouped for its preview: each change once with its ports, then each reason ports are left alone, in the order they first appear. */
export function groupPortPlan(rows: readonly PortPlanRow[]): { changes: PortPlanGroup[]; left: PortPlanGroup[] } {
  const groups = new Map<string, PortPlanGroup>();
  for (const r of rows) {
    const k = r.write ? JSON.stringify([r.before, r.after]) : JSON.stringify([r.note || '']);
    let g = groups.get(k);
    if (!g) {
      g = { ports: [], portsText: '', text: '' };
      if (r.write) {
        g.before = r.before;
        g.after = r.after;
      } else g.note = r.note || 'unchanged';
      groups.set(k, g);
    }
    g.ports.push(r.port);
  }
  const all = Array.from(groups.values());
  for (const g of all) {
    g.portsText = portNames(g.ports);
    const n = `${g.ports.length} port${g.ports.length === 1 ? '' : 's'}`;
    g.text = g.note !== undefined ? `${n} left alone: ${g.note} (${g.portsText})` : `${n}: ${g.before} → ${g.after} (${g.portsText})`;
  }
  return { changes: all.filter((g) => g.note === undefined), left: all.filter((g) => g.note !== undefined) };
}
