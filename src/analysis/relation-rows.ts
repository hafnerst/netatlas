/**
 * Propose rows from relations: for a firewall without a policy (whose
 * traffic is not evaluated) or a Layer 2 switch without one, the rows that
 * would permit what the model's relations carry through it. Nothing is
 * written by itself: the user reviews each proposal
 * (Inspector → ACL / firewall policy → Propose rows from relations…) and
 * the accepted ones are added by ModelDoc.addProposedRows, each with its
 * `relation:`. Drawing a relation never creates a row.
 *
 * A relation whose protocol has a TCP or UDP port (its simulated profile)
 * proposes one BI row per pair of its devices whose traced path (Trace path,
 * the relation's service) crosses the device (a Layer 2 switch: its ports on
 * the way): the traced addresses as host
 * prefixes, the protocol's ports, the firewall's interfaces on the way. A
 * pair whose end takes its address at runtime (DHCP, SLAAC) needs a
 * routing context that has it — a simulation snapshot (`ctx`) — and is
 * proposed by that end's network (its prefix), to review; without one it
 * is reported as untraced, never guessed. Pure.
 */
import { runtimeIpv4 } from '../model/pppoe';
import { IpAddr, parseAddress, parsePrefix, prefixContains } from '../model/ip';
import { autoIpv6 } from '../model/ipv6';
import type { RoutingCtx } from './routing';
import { RulesetRow, rowCanonical } from '../model/ruleset';
import { Model, deviceInterfaces, relationDevices } from '../model/types';
import { relationTransport } from './policy';
import { tracePath } from './trace';

export interface RelationProposal {
  relation: string;
  protocol: string;
  /** the two devices, in the relation's order */
  from: string;
  to: string;
  status: 'exact' | 'review';
  why?: string;
  /** the row (no id: ModelDoc gives it one) */
  row: RulesetRow;
}

const host = (a: string | undefined): string => {
  const p = a ? parseAddress(a) : null;
  return p && a ? `${a}/${p.version === 4 ? 32 : 128}` : '';
};

/** A pair of a relation's devices that could not be traced (an end without an address): whether it crosses the firewall is not known. */
export interface Untraced {
  relation: string;
  from: string;
  to: string;
  why: string;
}

/**
 * The rows proposed for a firewall from the relations through it, in the relations' order (by id), each pair once;
 * and the pairs that could not be traced (said, never guessed to cross or not).
 */
export function proposeRelationRows(model: Model, fw: string, ctx: RoutingCtx = {}): { proposals: RelationProposal[]; untraced: Untraced[] } {
  const out: RelationProposal[] = [];
  const untraced: Untraced[] = [];
  const rels = model.relations.slice().sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  for (const r of rels) {
    const t = relationTransport(model, r.protocol);
    if (!t) continue;
    const devs = relationDevices(r).filter((d) => d !== fw);
    for (let a = 0; a < devs.length; a++)
      for (let b = a + 1; b < devs.length; b++) {
        const end = (d: string): string => {
          const e = r.endpoints.find((x) => x.device === d);
          return e && e.iface ? `${d}:${e.iface}` : d;
        };
        const tr = tracePath(model, { from: end(devs[a]), to: end(devs[b]), service: `${t.proto}/${t.ports[0]}` }, ctx);
        // (a path that never leaves its source — an end on DHCP has no route in the configured model — is no answer either)
        const stuck = tr.paths.length > 0 && tr.paths.every((p) => p.hops.length <= 1 && p.end.kind === 'stopped');
        if (tr.error || !tr.paths.length || stuck) {
          untraced.push({ relation: r.id, from: devs[a], to: devs[b], why: (tr.error || (stuck && tr.paths[0].end.kind === 'stopped' ? tr.paths[0].end.detail : 'no path')) + (ctx.leases ? '' : ' — in a simulation snapshot its runtime addresses are known') });
          continue;
        }
        const places: string[] = [];
        for (const p of tr.paths)
          p.hops.forEach((h, k) => {
            // a Layer 2 switch on the way: its ports on the hop's cables, the first one in and the last one out
            if (h.l2.indexOf(fw) >= 0) {
              const ports: string[] = [];
              for (const id of h.links) {
                const l = model.index.links.get(id);
                if (!l) continue;
                for (const e of [l.a, l.b]) if (e.device === fw && e.iface && ports.indexOf(e.iface) < 0) ports.push(e.iface);
              }
              const pl = ports.length === 2 ? `${ports[0]}|${ports[1]}` : 'ANY|ANY';
              if (places.indexOf(pl) < 0) places.push(pl);
              return;
            }
            if (h.device !== fw || k === 0 || k === p.hops.length - 1) return;
            const pl = `${h.ingress || 'ANY'}|${h.egress || 'ANY'}`;
            if (places.indexOf(pl) < 0) places.push(pl);
          });
        if (!places.length) continue;
        // (several ways through the firewall, on other interfaces: ANY, said in the row's description)
        const [ingress, egress] = places.length === 1 ? places[0].split('|') : ['ANY', 'ANY'];
        // an end on DHCP / SLAAC: its network's prefix (the address it has now is not configuration)
        const runtime = (d: string): boolean => {
          const dev = model.index.devices.get(d);
          return !!dev && deviceInterfaces(dev).some((i) => runtimeIpv4(i) || autoIpv6(i.ipv6));
        };
        const netOf = (a: string | undefined): { id: string; cidr: string } | null => {
          const ad: IpAddr | null = a ? parseAddress(a) : null;
          const n = ad ? model.networks.find((x) => { const p = x.cidr ? parsePrefix(x.cidr) : null; return !!p && prefixContains(p, ad); }) : undefined;
          return n && n.cidr ? { id: n.id, cidr: n.cidr } : null;
        };
        const side = (d: string, a: string | undefined): { host: string; ip: string; runtime: boolean } => {
          if (!runtime(d)) return { host: end(d), ip: host(a), runtime: false };
          const n = netOf(a);
          return n ? { host: n.id, ip: n.cidr, runtime: true } : { host: end(d), ip: '', runtime: true };
        };
        const sa = side(devs[a], tr.source ? tr.source.address : undefined);
        const sb = side(devs[b], tr.dest ? tr.dest.address : undefined);
        const src = sa.ip;
        const dst = sb.ip;
        const row: RulesetRow = {
          's-host': sa.host,
          's-ip': src,
          's-port': 'ANY',
          'd-host': sb.host,
          'd-ip': dst,
          'd-port': t.ports.join(','),
          'p-type': t.proto.toUpperCase(),
          dir: 'BI',
          action: 'ACCEPT',
          ingress,
          egress,
          description: `relation ${r.id} (${r.protocol})${places.length > 1 ? ', on several ways through ' + fw : ''}`,
          'filter-group': 'all',
          source: `the model's relation ${r.id}`,
          relation: r.id,
        };
        const p: RelationProposal = { relation: r.id, protocol: r.protocol, from: devs[a], to: devs[b], status: 'exact', row };
        if (!src || !dst) {
          p.status = 'review';
          p.why = `${!src ? devs[a] : devs[b]} has no address the row can name (it takes one at runtime): write ${!src ? 's-ip' : 'd-ip'} after adding it`;
        } else if (sa.runtime || sb.runtime) {
          p.status = 'review';
          p.why = `${sa.runtime ? devs[a] : devs[b]} takes its address at runtime: the row names its network ${sa.runtime ? sa.host : sb.host} (every host there)`;
        }
        // (two hosts of one network give the same row: proposed once)
        if (!out.some((x) => x.relation === p.relation && rowCanonical('communication_matrix', x.row) === rowCanonical('communication_matrix', p.row))) out.push(p);
      }
  }
  return { proposals: out, untraced };
}
