/**
 * The edits of the automatic connections and the communication matrix's marks, each one undo step through
 * ModelDoc.change: write relations (Keep as relation for one, a selection or all; Create relation for one or more
 * matrix rows, with each row's `relation:`), and add the server a setting names (+ Add server). The UI calls these
 * through ModelDoc's methods and never builds YAML; every value is written as a string node, so model text stays text.
 */
import type { ModelDoc } from './document';
import { AddedService, soleGateway, serverPlace } from '../analysis/server-place';
import { inPrefix, networkOf, prefixText } from '../analysis/ipmath';
import { parseAddress, parsePrefix } from '../model/ip';
import { cellText } from '../model/ruleset';
import { YNode, YSeq, mapNode, numNode, seqNode, strNode } from '../yaml/parse';
import { SCHEMA } from '../yaml/schema';
import { setKey } from './tree';

/** A relation to write: what a connection already says; no label, category or underlay is made up. */
export interface NewRelation {
  protocol: string;
  /** client first, server last */
  endpoints: ReadonlyArray<{ device: string; iface?: string }>;
  direction: 'unidirectional' | 'bidirectional';
  attrs?: ReadonlyArray<readonly [string, string]>;
  /** the id wanted (made unique); default: "<protocol>-<client>-<server>" */
  id?: string;
}

/** A relation for matrix rows, and the rows that then name it. */
export interface RowsRelation {
  relation: NewRelation;
  rows: ReadonlyArray<{ device: string; row: string }>;
}

/** Ids have at most 64 characters (validation/reader.ts ID_RE); room is left for a number. */
const ID_ROOM = 58;

/** The endpoint as the format's examples write it: `device`, or "device:interface" in double quotes. */
function endNode(e: { device: string; iface?: string }): YNode {
  return e.iface === undefined ? strNode(e.device) : { ...strNode(`${e.device}:${e.iface}`), quoted: true, style: 'double' };
}

function relationNode(id: string, r: NewRelation): YNode {
  const e: Array<[string, YNode]> = [['id', strNode(id)], ['protocol', strNode(r.protocol)], ['endpoints', seqNode(r.endpoints.map(endNode), true)]];
  // (bidirectional is the format's default)
  if (r.direction === 'unidirectional') e.push(['direction', strNode('unidirectional')]);
  if (r.attrs && r.attrs.length) e.push(['attrs', mapNode(r.attrs.map(([k, v]) => [k, strNode(v)] as [string, YNode]), true)]);
  return mapNode(e);
}

/** A free id for a relation, and mark it taken. */
function takeId(doc: ModelDoc, r: NewRelation, taken: Set<string>): string {
  const last = r.endpoints[r.endpoints.length - 1];
  const want = r.id || [r.protocol, r.endpoints[0].device, last.device].join('-');
  const id = doc.uniqueId(want.replace(/[^A-Za-z0-9_.-]+/g, '-').slice(0, ID_ROOM), taken);
  taken.add(id);
  return id;
}

const plural = (n: number): string => `${n} relation${n === 1 ? '' : 's'}`;

/** Keep automatic connections as relations: one ordinary relation each, in one undo step. Returns their ids. */
export function keepAsRelations(doc: ModelDoc, relations: readonly NewRelation[]): string[] {
  const list = relations.filter((r) => r.endpoints.length >= 2);
  if (!list.length) return [];
  return doc.change(list.length === 1 ? 'Keep as relation' : `Keep ${plural(list.length)}`, () => {
    const taken = doc.allIds();
    const seq = doc.ensureSeq(['relations']);
    return list.map((r) => {
      const id = takeId(doc, r, taken);
      seq.items.push(relationNode(id, r));
      return id;
    });
  });
}

/** The communication matrix rows of the YAML by device and row id (rows whose id is not unique in the device are left out). */
function matrixRows(doc: ModelDoc): Map<string, YNode> {
  const out = new Map<string, YNode>();
  const twice = new Set<string>();
  const devs = doc.get(['devices']);
  if (!devs || devs.kind !== 'seq') return out;
  const text = (n: YNode | undefined): string => (n && n.kind === 'scalar' && n.value !== null ? cellText(String(n.value)) : '');
  for (const d of devs.items) {
    if (d.kind !== 'map') continue;
    const l = d.entries.get('communication_matrix');
    if (!l || l.value.kind !== 'seq') continue;
    for (const r of (l.value as YSeq).items) {
      const id = r.kind === 'map' ? text(r.entries.get('id')?.value) : '';
      if (!id) continue;
      const k = JSON.stringify([text(d.entries.get('id')?.value), id]);
      if (out.has(k)) twice.add(k);
      out.set(k, r);
    }
  }
  twice.forEach((k) => out.delete(k));
  return out;
}

/**
 * Create the relations of communication matrix rows and name each in its rows' `relation:`, in one undo step.
 * A relation none of whose rows can be found (deleted, or its id used twice) is not written. Returns the ids written.
 *
 * `joinSerial` (ModelDoc.undoTop() right after an edit that did change the model): these relations become part of that
 * undo step, as when the matrix editor's Apply writes the rows first. The step keeps its label unless `label` is given.
 */
export function createRelationsFromRows(doc: ModelDoc, specs: readonly RowsRelation[], opts: { joinSerial?: number; label?: string } = {}): string[] {
  const rows = matrixRows(doc);
  const todo = specs
    .filter((s) => s.relation.endpoints.length >= 2)
    .map((s) => ({ relation: s.relation, nodes: s.rows.map((r) => rows.get(JSON.stringify([r.device, r.row]))).filter((n): n is YNode => !!n) }))
    .filter((s) => s.nodes.length > 0);
  if (!todo.length) return [];
  const own = todo.length === 1 ? 'Create relation' : `Create ${plural(todo.length)}`;
  const joins = !!opts.joinSerial && opts.joinSerial === doc.undoTop() && doc.canRedo() === null;
  return doc.change(opts.label || (joins && doc.canUndo()) || own, () => {
    const taken = doc.allIds();
    const seq = doc.ensureSeq(['relations']);
    return todo.map((s) => {
      const id = takeId(doc, s.relation, taken);
      seq.items.push(relationNode(id, s.relation));
      for (const n of s.nodes) if (n.kind === 'map') setKey(n, 'relation', strNode(id), SCHEMA.cmRow);
      return id;
    });
  }, { joinSerial: opts.joinSerial });
}

export interface AddServer {
  address: string;
  service: AddedService;
  /** the device whose setting names it: the SNMP manager's first target */
  client: string;
  /** AAA: the protocol the setting's entry asks for (RADIUS when it says none) */
  protocol?: string;
  /** the network it goes in, when several hold the address */
  network?: string;
  /** the prefix of a new network for it, when none does */
  prefix?: string;
}

const BASE_ID: { readonly [k in AddedService]: string } = { syslog: 'log1', ntp: 'ntp1', aaa: 'aaa1', monitoring: 'nms1', dns: 'dns1' };

/** The zone a new DNS server starts with when the model has none: the name reserved for private use. */
const PRIVATE_ZONE = 'internal';

/** The service's block: only what the format requires, with the values the format's examples use. */
function serviceNode(doc: ModelDoc, s: AddServer): YNode {
  if (s.service === 'ntp') return mapNode([['stratum', numNode(3)]], true);
  if (s.service === 'aaa') {
    const tacacs = s.protocol === 'tacacs';
    // (a placeholder, never a secret)
    return mapNode([['protocol', strNode(tacacs ? 'tacacs' : 'radius')], ['secret', strNode(tacacs ? '<tacacs-secret>' : '<radius-secret>')]], true);
  }
  if (s.service === 'monitoring') return mapNode([['targets', seqNode([strNode(s.client)], true)]], true);
  if (s.service === 'dns') {
    const zones = new Set<string>();
    for (const d of doc.result.model ? doc.result.model.devices : []) for (const z of d.netServices && d.netServices.dns ? d.netServices.dns.zones : []) zones.add(z.name);
    return mapNode([['zones', seqNode([mapNode([['name', strNode(zones.size === 1 ? Array.from(zones)[0] : PRIVATE_ZONE)]], true)])]]);
  }
  return mapNode([], true);
}

/**
 * Add the server a setting names: a server with that address in the network that holds it, its service on, and a
 * default route when the network has one router (so it can answer other networks). One undo step. With several
 * networks for the address `network` says which, with none `prefix` makes one. Returns its id, or why not.
 */
export function addServerFor(doc: ModelDoc, s: AddServer): { id: string } | { problem: string } {
  const model = doc.result.model;
  if (!model) return { problem: 'The model has errors: correct them first.' };
  const place = serverPlace(model, s.address);
  if ('problem' in place) return place;
  const a = parseAddress(place.address) as NonNullable<ReturnType<typeof parseAddress>>;
  let cidr: string;
  let network = place.networks.length ? s.network || place.network : undefined;
  if (place.networks.length) {
    const n = place.networks.find((x) => x.id === network);
    if (!n) return { problem: 'Choose the network it goes in.' };
    cidr = n.cidr;
  } else {
    const p = s.prefix !== undefined ? parsePrefix(s.prefix.trim()) : null;
    if (!p) return { problem: 'No network of the model holds the address: give the prefix of a new one.' };
    if (!inPrefix(p, a)) return { problem: `${place.address} is not in ${prefixText(networkOf(p))}.` };
    cidr = prefixText(networkOf(p));
    network = undefined;
  }
  const gateway = network !== undefined ? soleGateway(model, network, a.version) : undefined;
  return doc.change(`Add server for ${place.address}`, () => {
    const taken = doc.allIds();
    const id = doc.uniqueId(BASE_ID[s.service], taken);
    taken.add(id);
    if (network === undefined) doc.ensureSeq(['networks']).items.push(mapNode([['id', strNode(doc.uniqueId('net1', taken))], ['cidr', strNode(cidr)]], true));
    const e: Array<[string, YNode]> = [
      ['id', strNode(id)],
      ['type', strNode('server')],
      ['services', mapNode([[s.service, serviceNode(doc, s)]])],
      ['interfaces', seqNode([mapNode([['id', strNode('eth0')], ['ip', strNode(`${place.address}/${cidr.slice(cidr.indexOf('/') + 1)}`)]], true)])],
    ];
    if (gateway !== undefined) e.push(['routes', seqNode([mapNode([['prefix', strNode(a.version === 4 ? '0.0.0.0/0' : '::/0')], ['via', strNode(gateway)], ['name', strNode('default gateway')]], true)])]);
    doc.ensureSeq(['devices']).items.push(mapNode(e));
    return { id };
  });
}
