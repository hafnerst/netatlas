/**
 * The consistency checks of a PPPoE access (model/pppoe.ts): a client that reaches no PPPoE server, and settings that
 * name an address the provider may change. Such an address is one in a server's pool when the server gives another one
 * for each session: nothing that is written down stays right after a reconnect. Pure.
 */
import { inRange } from '../model/netservices';
import { IpAddr, parseAddress } from '../model/ip';
import { pppoeServer } from '../model/pppoe';
import { Model, deviceInterfaces } from '../model/types';
import { capabilities } from '../model/capabilities';
import { broadcastPeers, buildNet } from './net';

type Emit = (f: { message: string; refs: string[]; at: { ref: string; field?: string } }) => void;

interface PppoeCheck {
  id: string;
  severity: 'error' | 'warning' | 'info';
  title: string;
  reads: string;
  run(model: Model, emit: Emit): void;
}

/** The host part of an endpoint as written ("198.51.100.2:51820", "198.51.100.2"), when it is an IPv4 address. */
function v4Of(text: unknown): IpAddr | null {
  if (typeof text !== 'string') return null;
  const m = /^(\d{1,3}(?:\.\d{1,3}){3})(?:[:/]\d{1,5})?$/.exec(text.trim());
  const a = m ? parseAddress(m[1]) : null;
  return a && a.version === 4 ? a : null;
}

export const PPPOE_CHECKS: PppoeCheck[] = [
  {
    id: 'pppoe-no-server',
    severity: 'warning',
    title: 'A PPPoE client that reaches no PPPoE server',
    reads: 'interfaces: ipv4, pppoe; services: pppoe; links and their VLAN tagging',
    run(model, emit) {
      // (no PPPoE server in the model at all: the provider's side is not described; nothing is reported)
      if (!model.devices.some((d) => pppoeServer(d))) return;
      const net = buildNet(model);
      for (const d of model.devices) for (const i of deviceInterfaces(d)) {
        if (!i.pppoe) continue;
        // a cable to a cloud: a provider outside the model
        const toCloud = model.links.some((l) => {
          const me = (l.a.device === d.id && l.a.iface === i.id) || (l.b.device === d.id && l.b.iface === i.id);
          return me && capabilities(model.index.devices.get(l.a.device === d.id ? l.b.device : l.a.device) || { type: '' }).externalTransit;
        });
        if (toCloud) continue;
        const want = i.pppoe.serviceName;
        const served = broadcastPeers(net, d.id, i.id).some((p) => {
          const o = model.index.devices.get(p.dev);
          const s = o ? pppoeServer(o) : null;
          return !!s && s.interfaces.indexOf(p.l3.id) >= 0 && (!want || s.serviceName === undefined || s.serviceName === want);
        });
        if (served) continue;
        emit({
          message: `${d.id}:${i.id} gets its address by PPPoE, but no PPPoE server of the model reaches it${want ? ` for the service “${want}”` : ''}: none has an access interface in its broadcast domain`,
          refs: ['device:' + d.id, `iface:${d.id}:${i.id}`],
          at: { ref: `iface:${d.id}:${i.id}`, field: 'ipv4' },
        });
      }
    },
  },
  {
    id: 'changing-address',
    severity: 'warning',
    title: 'A setting names an address that changes with each PPPoE session',
    reads: 'services: pppoe (pool, new_address), vpn, dns; tunnel destinations; nat_rules',
    run(model, emit) {
      const pools = model.devices.map((d) => ({ d, s: pppoeServer(d) })).filter((x) => !!x.s && x.s.renumber);
      if (!pools.length) return;
      const from = (a: IpAddr | null): string | undefined => {
        const p = a ? pools.find((x) => x.s && inRange(a, x.s.start, x.s.end)) : undefined;
        return p ? p.d.id : undefined;
      };
      const say = (what: string, addr: string, srv: string, fix: string): string => `${what} ${addr}, an address of the PPPoE pool of ${srv}: a client gets another one with each session. ${fix}`;
      for (const d of model.devices) {
        const dev = 'device:' + d.id;
        for (const r of d.natRules || []) for (const col of ['translation-ip', 'nat-ip'] as const) {
          const t = r[col];
          const srv = from(v4Of(t));
          if (srv) emit({ message: say(`NAT rule ${r.id || ''} of ${d.id} names`, String(t), srv, 'Name the interface as its translation-ip instead'), refs: [dev, 'device:' + srv], at: { ref: dev, field: 'nat_rules' } });
        }
        for (const i of deviceInterfaces(d)) {
          const t = i.destination ? i.destination.address : undefined;
          const srv = from(v4Of(t));
          if (srv) emit({ message: say(`The tunnel ${d.id}:${i.id} goes to`, String(t), srv, 'Let the end with the changing address open the tunnel, or name it by a DNS name that is updated'), refs: [dev, `iface:${d.id}:${i.id}`, 'device:' + srv], at: { ref: `iface:${d.id}:${i.id}`, field: 'destination' } });
        }
        for (const p of d.vpn ? [d.vpn.params, d.vpn.secondParams] : []) for (const x of p ? p.peers : []) {
          const t = x.get(p && p.block === 'ipsec' ? 'remote' : 'endpoint');
          const srv = from(v4Of(t));
          if (srv) emit({ message: say(`A VPN peer of ${d.id} is reached at`, String(t), srv, 'Leave the peer’s address empty so that it connects, or name it by a DNS name that is updated'), refs: [dev, 'device:' + srv], at: { ref: dev, field: 'services.vpn' } });
        }
        const dns = d.netServices ? d.netServices.dns : undefined;
        for (const z of dns ? dns.zones : []) for (const r of z.records) {
          const srv = r.type === 'A' ? from(v4Of(r.value)) : undefined;
          if (srv) emit({ message: say(`The DNS record ${r.name} of ${d.id} says`, r.value, srv, 'It has to be updated after each session'), refs: [dev, 'device:' + srv], at: { ref: dev, field: 'services.dns' } });
        }
      }
    },
  },
];
