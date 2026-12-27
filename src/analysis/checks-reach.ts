/**
 * Consistency checks of what Trace path and the simulation already know and
 * a person would meet only by tracing through it: an adjacency the ends
 * refuse, an aggregate without a partner, two prefix lengths on one
 * segment. Each asks the rule that decides the traffic (routing.ts,
 * lacp.ts, scope.ts), never one of its own.
 */
import { parsePrefix } from '../model/ip';
import { Model, deviceInterfaces, ifaceKey, relationDevices } from '../model/types';
import { MORE_CHECKS, type MoreCheck } from './checks-more';
import { SERVICE_CHECKS } from './checks-services';
import { SETTINGS_CHECKS } from './checks-settings';
import { inPrefix } from './ipmath';
import { memberHeld, passivePair } from './lacp';
import { connectedOf, routingAdjacencies } from './routing';
import { segmentOf } from './scope';

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The checks that compare what an adjacency's ends write, each naming its relation: what they report is not said twice. */
const COMPARED = ['ospf-area-mismatch', 'ospf-network-type-mismatch', 'ospf-timer-mismatch', 'bgp-peer-as', 'bgp-session-type', 'routing-auth-mismatch', 'protocol-not-enabled'];

/** The relations a comparing check names already. */
function comparedRelations(model: Model): Set<string> {
  const out = new Set<string>();
  for (const c of [...MORE_CHECKS, ...SERVICE_CHECKS, ...SETTINGS_CHECKS]) {
    if (COMPARED.indexOf(c.id) >= 0) c.run(model, (f) => f.refs.forEach((r) => r.indexOf('relation:') === 0 && out.add(r.slice(9))));
  }
  return out;
}

export const REACH_CHECKS: MoreCheck[] = [
  {
    id: 'adjacency-refused',
    severity: 'warning',
    title: 'Routing adjacency that can’t form',
    reads: 'routing relations: endpoints, attrs; devices: protocols; interfaces: ip, mtu, protocols.ospf',
    run(model, emit) {
      const missing = routingAdjacencies(model).missing;
      if (!missing.length) return;
      const said = comparedRelations(model);
      const seen = new Set<string>();
      for (const m of missing) {
        const r = model.index.relations.get(m.relation);
        const pair = [m.from, m.to].sort(cmp).join('\n');
        if (!r || m.kind === 'off' || said.has(m.relation) || seen.has(m.relation + '\n' + pair)) continue;
        // (a relation of many routers lists who takes part: two of them without a common network are no adjacency, not a
        // broken one; and an end without an address is not described far enough to say anything)
        if (m.kind === 'unconnected') {
          const addressed = (d: string): boolean => {
            const at = r.endpoints.filter((e) => e.device === d && e.iface !== undefined).map((e) => e.iface as string);
            return connectedOf(model, d).some((c) => !at.length || at.indexOf(c.iface) >= 0);
          };
          if (relationDevices(r).length !== 2 || !addressed(m.from) || !addressed(m.to)) continue;
        }
        seen.add(m.relation + '\n' + pair);
        emit({ message: `${m.relation}: the adjacency of ${m.from} and ${m.to} can't form: ${m.detail}`, refs: ['relation:' + m.relation, 'device:' + m.from, 'device:' + m.to], at: { ref: 'relation:' + m.relation, field: 'endpoints' } });
      }
    },
  },
  {
    id: 'lag-one-end',
    severity: 'error',
    title: 'Aggregate whose far end runs no LACP with it',
    reads: 'virtual interfaces: members, lacp; links (cabling)',
    run(model, emit) {
      for (const d of model.devices) {
        for (const agg of d.logical) {
          if (agg.type !== 'virtual' || !agg.members.length) continue;
          const bad = agg.members.filter((m) => memberHeld(model, agg, m) && !passivePair(model, agg, m));
          if (!bad.length) continue;
          emit({
            message: `aggregate ${d.id}:${agg.id}: LACP finds no partner on ${bad.map((m) => `${m} (${memberHeld(model, agg, m)})`).join(', ')}: ${bad.length === agg.members.length ? 'the aggregate never forms' : 'these members carry nothing'}`,
            refs: [`iface:${d.id}:${agg.id}`].concat(bad.map((m) => `iface:${d.id}:${m}`)),
            at: { ref: `iface:${d.id}:${agg.id}`, field: 'members' },
          });
        }
      }
    },
  },
  {
    id: 'segment-prefix-mismatch',
    severity: 'warning',
    title: 'One segment with different prefix lengths for the same addresses',
    reads: 'interfaces: ip (with prefix length), vlans; links',
    run(model, emit) {
      const done = new Set<string>();
      for (const d of model.devices.slice().sort((a, b) => cmp(a.id, b.id))) {
        for (const i of deviceInterfaces(d).slice().sort((a, b) => cmp(a.id, b.id))) {
          const key = ifaceKey(d.id, i.id);
          if (!i.addresses.length || i.type === 'loopback' || i.type === 'tunnel' || done.has(key)) continue;
          const seg = segmentOf(model, d.id, i.id);
          if (!seg) continue;
          const ends: Array<{ at: string; text: string; p: NonNullable<ReturnType<typeof parsePrefix>> }> = [];
          for (const k of Array.from(seg).sort(cmp)) {
            done.add(k);
            const x = model.index.interfaces.get(k);
            for (const text of x ? x.addresses : []) {
              const p = text.indexOf('/') >= 0 ? parsePrefix(text, false) : null;
              // (a host route's length, /32 or /128, states no subnet)
              if (p && p.prefix < (p.version === 4 ? 32 : 128)) ends.push({ at: k, text, p });
            }
          }
          const odd: string[] = [];
          const refs: string[] = [];
          for (let a = 0; a < ends.length; a++) {
            const b = ends.find((e) => e.at !== ends[a].at && e.p.version === ends[a].p.version && e.p.prefix !== ends[a].p.prefix && (inPrefix(e.p, ends[a].p) || inPrefix(ends[a].p, e.p)));
            if (!b) continue;
            odd.push(`${ends[a].at} ${ends[a].text}`);
            if (refs.indexOf('iface:' + ends[a].at) < 0) refs.push('iface:' + ends[a].at);
          }
          if (!odd.length) continue;
          const longest = ends.filter((e) => refs.indexOf('iface:' + e.at) >= 0).sort((a, b) => b.p.prefix - a.p.prefix || cmp(a.at, b.at))[0];
          emit({
            message: `one segment, different prefix lengths: ${odd.slice(0, 5).join(', ')}${odd.length > 5 ? ` and ${odd.length - 5} more` : ''}: an end with the longer prefix takes some of the others for another network`,
            refs,
            at: { ref: 'iface:' + longest.at, field: 'ip' },
          });
        }
      }
    },
  },
];
