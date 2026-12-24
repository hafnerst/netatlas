/**
 * "Add from the model" of the Hosts panel: every address the model writes on a device's interface and every network with a
 * prefix, grouped by device (sorted by name, the networks last), each with the name it gets as a host (host-names.ts) or the
 * name that stands for its address already. DOM-free and pure.
 */
import { HostIndex, addressKey } from './host-list';
import { HostPick, pickedHostNames } from './host-names';
import { parseAddress } from './ip';
import { Model, deviceInterfaces } from './types';

export interface ModelAddresses {
  devices: Array<{ id: string; type: string; addresses: Array<{ iface: string; ip: string }> }>;
  networks: Array<{ id: string; cidr: string }>;
  /** every device and network id: a name that is one of them would name that object in a rule */
  deviceIds: string[];
  networkIds: string[];
}

export interface HostPickRow {
  key: string;
  iface: string;
  ip: string;
  name: string;
  /** the list's or the rules' name of this address: it cannot be added under a second one */
  listedAs?: string;
}

export interface HostPickDevice {
  id: string;
  label: string;
  type: string;
  picks: HostPickRow[];
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The model's addresses as the picker offers them (once per model: the editor's draft does not change them). */
export function modelAddresses(model: Model): ModelAddresses {
  return {
    devices: model.devices
      .map((d) => ({ id: d.id, type: d.type, addresses: deviceInterfaces(d).flatMap((i) => i.addresses.map((t) => ({ iface: i.id, ip: t.split('/')[0] })).filter((a) => !!parseAddress(a.ip))) }))
      .filter((d) => d.addresses.length > 0)
      .sort((a, b) => byText(a.id.toLowerCase(), b.id.toLowerCase()) || byText(a.id, b.id)),
    networks: model.networks.filter((n) => !!n.cidr).map((n) => ({ id: n.id, cidr: n.cidr as string })),
    deviceIds: model.devices.map((d) => d.id),
    networkIds: model.networks.map((n) => n.id),
  };
}

export function hostPicks(from: ModelAddresses, ix: HostIndex): HostPickDevice[] {
  const usage = ix.usage();
  const names: string[] = [];
  for (const u of usage.names.values()) if (u.source !== 'model') names.push(u.name, ...((u.host && u.host.aliases) || []));
  const listed = (ip: string): string | undefined => {
    const g = usage.byAddress.get(addressKey(ip));
    const n = g && (g.names.find((x) => x.source === 'list') || g.names.find((x) => x.source === 'rules'));
    return n ? n.name : undefined;
  };
  // every address gets its name, also one that can't be ticked: a name never changes with another tick
  const asked: HostPick[] = [];
  const out: HostPickDevice[] = [];
  const add = (id: string, label: string, type: string, rows: Array<{ iface: string; ip: string; pick: HostPick }>): void => {
    out.push({
      id,
      label,
      type,
      picks: rows.map((r, k) => {
        asked.push(r.pick);
        const as = listed(r.ip);
        return { key: `${id}/${k}/${r.ip}`, iface: r.iface, ip: r.ip, name: '', ...(as === undefined ? {} : { listedAs: as }) };
      }),
    });
  };
  for (const d of from.devices) add('d:' + d.id, d.id, d.type, d.addresses.map((a) => ({ ...a, pick: { device: d.id, iface: a.iface } })));
  if (from.networks.length) add('networks', 'Networks', '', from.networks.map((n) => ({ iface: n.id, ip: n.cidr, pick: { network: n.id } })));
  const given = pickedHostNames(asked, { names, devices: from.deviceIds, networks: from.networkIds });
  let k = 0;
  for (const g of out) for (const p of g.picks) p.name = given[k++];
  return out;
}
