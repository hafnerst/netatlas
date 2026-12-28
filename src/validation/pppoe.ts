/**
 * PPPoE as written (model/pppoe.ts): a client interface's `ipv4: pppoe` and its login (`pppoe:`), and, with the whole
 * model, the provider's `services.pppoe`: its pool, its gateway and its access interfaces. A client that reaches no
 * server is the consistency checks' (analysis/checks-pppoe.ts), never an error.
 *
 * The password is a secret reference. No message quotes it, nor the user name beside it: a password gets pasted there.
 */
import { compareAddr } from '../analysis/ipmath';
import { parseAddress, parsePrefix } from '../model/ip';
import { inRange } from '../model/netservices';
import { PppoeClient, parsePool } from '../model/pppoe';
import { SECRET_REF_HINT, parseSecretRef } from '../model/secret-ref';
import { InterfaceKind, Model, deviceInterfaces } from '../model/types';
import { YMap, YNode } from '../yaml/parse';
import { SCHEMA } from '../yaml/schema';
import { Ctx, Reader, get, isNull } from './reader';
import type { ServiceNodes } from './services';

/** A client interface's `pppoe:` block (undefined: the interface is no PPPoE client). */
export function readPppoeClient(r: Reader, c: Ctx, im: YMap, ipath: string, on: boolean, type: InterfaceKind, iid: string): PppoeClient | undefined {
  const n = get(im, 'pppoe');
  if (!on) {
    if (!isNull(n)) c.error(n as YNode, ipath + '.pppoe', '"pppoe" is the login of a PPPoE client: write "ipv4: pppoe" beside it, or delete it');
    return undefined;
  }
  if (type !== 'physical' && type !== 'virtual') {
    c.error(get(im, 'ipv4') as YNode, ipath + '.ipv4', `"ipv4: pppoe" applies to a port or a VLAN subinterface; "${iid}" is a ${type} interface — delete it`);
    return undefined;
  }
  const out: PppoeClient = {};
  const m = isNull(n) ? null : r.map(n as YNode, ipath + '.pppoe');
  if (!m) return out;
  const path = ipath + '.pppoe';
  r.keys(m, SCHEMA.pppoeClient, path);
  out.username = r.field(m, 'username', path, 200);
  out.serviceName = r.field(m, 'service_name', path, 100);
  const pw = r.field(m, 'password', path, 1000);
  if (pw !== undefined) {
    const ref = parseSecretRef(pw);
    if (ref.ok) out.password = pw;
    else c.error(get(m, 'password') as YNode, path + '.password', `the password is no secret reference: write ${SECRET_REF_HINT}, never the password itself (a model file is shared)`);
  }
  return out;
}

/** The provider's side, with the whole model. */
export function checkPppoe(c: Ctx, model: Model, all: ServiceNodes[]): void {
  for (const sn of all) {
    const d = model.index.devices.get(sn.device);
    const s = d && d.appServices ? d.appServices.get('pppoe') : undefined;
    const m = sn.map ? get(sn.map, 'pppoe') : undefined;
    if (!d || !s || !m || m.kind !== 'map') continue;
    const at = `${sn.path}.pppoe`;
    const node = (k: string): YNode => (get(m, k) || m) as YNode;
    const pool = typeof s.values.pool === 'string' ? parsePool(s.values.pool) : null;
    if (typeof s.values.pool === 'string' && !pool) c.error(node('pool'), at + '.pool', `"${s.values.pool}" is no address pool: write its first and last IPv4 address, e.g. 203.0.113.10-203.0.113.99`);
    const gw = typeof s.values.gateway === 'string' ? parseAddress(s.values.gateway) : null;
    if (gw) {
      const own = deviceInterfaces(d).some((i) => i.addresses.some((t) => {
        const p = parsePrefix(t, true);
        return !!p && p.version === gw.version && compareAddr({ version: p.version, bytes: p.bytes }, gw) === 0;
      }));
      if (gw.version !== 4) c.error(node('gateway'), at + '.gateway', 'the gateway of a PPPoE session is an IPv4 address');
      else if (!own) c.error(node('gateway'), at + '.gateway', `"${s.values.gateway}" is no address of "${d.id}": the clients' gateway is an address of its own, e.g. of a loopback`);
      else if (pool && inRange(gw, pool.start, pool.end)) c.error(node('pool'), at + '.pool', `the pool contains the gateway ${s.values.gateway}`);
    }
    if (pool) {
      for (const x of model.devices) for (const i of deviceInterfaces(x)) for (const t of i.addresses) {
        const p = parsePrefix(t, true);
        if (!p || p.version !== 4) continue;
        const a = { version: 4 as const, bytes: p.bytes };
        if (inRange(a, pool.start, pool.end) && !(gw && compareAddr(a, gw) === 0)) c.error(node('pool'), at + '.pool', `the pool contains ${t.split('/')[0]}, statically assigned to ${x.id}:${i.id}`);
      }
    }
    for (const id of Array.isArray(s.values.interfaces) ? (s.values.interfaces as string[]) : []) {
      const i = model.index.interfaces.get(`${d.id}:${id}`);
      if (i && (i.dhcp || i.pppoe)) c.error(node('interfaces'), at + '.interfaces', `"${id}" gets its own address by ${i.dhcp ? 'DHCP' : 'PPPoE'}: it can't be an access interface of the PPPoE server`);
      else if (i && i.type !== 'physical' && i.type !== 'virtual') c.error(node('interfaces'), at + '.interfaces', `"${id}" is a ${i.type} interface: an access interface is a port or a VLAN subinterface`);
    }
  }
}
