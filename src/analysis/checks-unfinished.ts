/**
 * Checks of what a first model leaves unfinished: a device without a type, a
 * cable that names no port, an address without its prefix length. Each is
 * valid and may be meant so (a sketch), and each explains why nothing works
 * yet: info. DOM-free.
 */
import { capabilities } from '../model/capabilities';
import { takesNewPort } from '../model/connect';
import { NO_DEVICE_TYPE } from '../model/device-types';
import { parsePrefix } from '../model/ip';
import { deviceInterfaces } from '../model/types';
import { CheckDef } from './checks';

export const UNFINISHED_CHECKS: CheckDef[] = [
  {
    id: 'device-no-type',
    severity: 'info',
    title: 'Device without a type',
    reads: 'devices: type',
    run(model, emit) {
      for (const d of model.devices) {
        if (d.type !== NO_DEVICE_TYPE) continue;
        emit({ message: `${d.id} has no type: nothing says what it does, so it routes nothing and offers no services — choose its type`, refs: ['device:' + d.id], at: { ref: 'device:' + d.id, field: 'type' } });
      }
    },
  },
  {
    id: 'cable-no-port',
    severity: 'info',
    title: 'Cable that names no port at a device',
    reads: 'links: a, b; devices: type',
    run(model, emit) {
      for (const l of model.links) {
        for (const side of ['a', 'b'] as const) {
          const e = l[side];
          const d = e.iface === undefined ? model.index.devices.get(e.device) : undefined;
          // (a cloud or an external network has no ports to name; a device without a type is reported for that)
          if (!d || d.type === NO_DEVICE_TYPE || !takesNewPort(d)) continue;
          // a bridge carries frames over such a cable; a device that ends traffic has no interface on it
          const why = capabilities(d).l2Transit ? 'the port’s VLANs, speed and state can’t be said' : `${d.id} can’t send or receive over it`;
          emit({ message: `cable ${l.id} names no port at ${d.id}: ${why} — choose or create the port`, refs: ['link:' + l.id, 'device:' + d.id], at: { ref: 'link:' + l.id, field: side } });
        }
      }
    },
  },
  {
    id: 'address-no-prefix',
    severity: 'info',
    title: 'Address without a prefix length',
    reads: 'interfaces, logical_interfaces: ip, type',
    run(model, emit) {
      for (const d of model.devices) {
        for (const i of deviceInterfaces(d)) {
          // a loopback is a host address (its own rule asks for the length); a container's network has the length
          if (i.type === 'loopback' || i.type === 'veth') continue;
          for (const a of i.addresses) {
            const p = a.indexOf('/') < 0 ? parsePrefix(a, false) : null;
            if (!p) continue;
            const ref = `iface:${d.id}:${i.id}`;
            emit({ message: `${d.id}:${i.id}: ${a} has no prefix length, so no other address is on its subnet — write it with one, such as ${a}/${p.version === 4 ? 24 : 64}`, refs: [ref], at: { ref, field: 'ip' } });
          }
        }
      }
    },
  },
];
