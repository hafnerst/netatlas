/**
 * The routing parameters that name something else of the model, checked once it is read whole: a first-hop group's
 * tracked interface and timers, an interface's own OSPF area against its relation's, a passive interface with an
 * adjacency, and the address a BGP relation peers with.
 */
import { YMap } from '../yaml/parse';
import { areaKey, bgpPeerWritten, relParam } from '../analysis/routing';
import { protocolBase } from '../model/protocols';
import { parseAddress } from '../model/ip';
import { Model, deviceInterfaces, relationDevices } from '../model/types';
import { Ctx } from './reader';
import { entryOf, ifaceEntryOf, under } from './nodes';

export function checkRoutingSettings(c: Ctx, model: Model, top: YMap): void {
  const base = (p: string): string => protocolBase(model.protocols, p);
  for (const d of model.devices) {
    const dm = entryOf(top, 'devices', d.id);
    const ifaces = deviceInterfaces(d);
    for (const i of ifaces) {
      for (const s of i.services) {
        const path = `devices.${d.id}.interfaces.${i.id}.protocols.${s.id}`;
        const at = (k: string) => under(ifaceEntryOf(dm, i.id) || dm || top, ['protocols', s.id, k]);
        const track = s.values.get('track');
        if (track !== undefined) {
          if (track === i.id) c.error(at('track'), path + '.track', `"${i.id}" can't track itself: while it is down the group has no member here anyway; name the interface to the outside`);
          else if (!ifaces.some((x) => x.id === track)) c.error(at('track'), path + '.track', `"${d.id}" has no interface "${track}"`);
        } else if (s.values.has('track_decrement')) c.warn(at('track_decrement'), path + '.track_decrement', 'nothing is tracked: write "track", or delete "track_decrement"');
        const hold = s.values.get('hold');
        const hello = s.values.get('hello');
        if (hold !== undefined && Number(hold) <= Number(hello !== undefined ? hello : 3)) c.error(at('hold'), path + '.hold', `the hold time (${hold} s) must be longer than the Hello interval (${hello !== undefined ? hello + ' s' : '3 s, its default'})`);
        if (s.id !== 'ospf') continue;
        const rels = model.relations.filter((r) => base(r.protocol) === 'ospf' && r.endpoints.some((e) => e.device === d.id && e.iface === i.id));
        const area = s.values.get('area');
        const other = area === undefined ? undefined : rels.find((r) => areaKey(relParam(r, 'area', d.id) || '0') !== areaKey(area));
        if (other) c.error(at('area'), path + '.area', `"${i.id}" is in area ${area} here and in area ${relParam(other, 'area', d.id) || '0 (its default)'} in the OSPF relation "${other.id}": an interface is in one area`);
        if (s.values.get('passive') === 'true' && rels.length) c.warn(at('passive'), path + '.passive', `"${i.id}" is passive: the OSPF relation "${rels[0].id}" forms no adjacency over it`);
      }
    }
  }
  for (const r of model.relations) {
    if (base(r.protocol) !== 'bgp') continue;
    const devs = relationDevices(r);
    for (const from of devs) {
      const v = relParam(r, 'peer-address', from);
      if (v === undefined || !parseAddress(v.trim())) continue;
      if (devs.some((to) => to !== from && bgpPeerWritten(model, r, from, to))) continue;
      const own = r.attrs.some(([k]) => k === 'peer-address.' + from);
      if (!own && devs.some((x) => devs.some((to) => to !== x && bgpPeerWritten(model, r, x, to)))) continue;
      c.warn(under(entryOf(top, 'relations', r.id) || top, ['attrs', 'peer-address']), `relations.${r.id}.attrs.peer-address`, `${v} is no address of ${devs.filter((x) => x !== from).join(', ')} there: ${from} peers with the address NetAtlas derives instead`);
    }
  }
}
