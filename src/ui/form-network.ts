/**
 * The Edit form's categories of access points, wireless controllers, load balancers, proxies, clouds and Systems that are an external network (see
 * ui/form-kit.ts): what differs from the shell's base content. An access point's Wi-Fi networks (a router's Wireless
 * access has the same fields, in its service card), a load balancer's pool, and what a cloud does to the traffic that
 * crosses it. The module only lays out the kit's fields; which parts a device has is decided in model/form-parts.ts.
 */
import { ownServers } from '../analysis/relation-profile';
import { managedAccessPoints } from '../analysis/service-clients';
import { SvcDef, builtInServices, serviceDef } from '../model/service-registry';
import { WIFI_SECURITY } from '../model/types';
import type { FormKit, FormModule, PartBuilder, PortRule } from './form-kit';
import { supportNote } from './support-note';

type Path = Array<string | number>;
const J = (p: Path): string => JSON.stringify(p);
const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

/** Is a part this device's own main function (an access point's networks, a load balancer's balancing)? */
const builtIn = (kit: FormKit, key: string): boolean => kit.form.parts.some((x) => x.key === key && !!x.builtIn);
/** A cloud, or a System that is an external network: the only ones with a Transit part. */
const isTransit = (kit: FormKit): boolean => kit.caps.externalTransit;

// ------------------------------------------------------------------ Wi-Fi networks

const wirelessPath = (kit: FormKit): Path => kit.base.concat('services', 'wireless');

/** The paths of its Wi-Fi networks, in file order. */
function networkPaths(kit: FormKit): Path[] {
  const lp = wirelessPath(kit).concat('networks');
  const n = kit.doc.get(lp);
  return n && n.kind === 'seq' ? n.items.map((_x, k) => lp.concat(k)) : [];
}

/** Where a network's frames go: its VLAN, or the uplink's untagged one ('' while neither is written). */
function vlanSaid(kit: FormKit, np: Path): string {
  const v = kit.doc.text(np.concat('vlan'));
  return v ? `VLAN ${v}` : kit.doc.text(np.concat('untagged')) === 'true' ? 'untagged' : '';
}

/** "2 networks · Staff (VLAN 10), Guest (VLAN 20) · controller wlc" */
export function wirelessSummary(kit: FormKit): string {
  const nets = networkPaths(kit);
  if (!nets.length) return 'no networks yet';
  const names = nets.slice(0, 2).map((np) => {
    const v = vlanSaid(kit, np);
    return (kit.doc.text(np.concat('ssid')) || kit.doc.text(np.concat('id')) || '(no name)') + (v ? ` (${v})` : '');
  });
  const ctl = kit.doc.text(wirelessPath(kit).concat('controller'));
  return [plural(nets.length, 'network'), names.join(', ') + (nets.length > 2 ? ` +${nets.length - 2}` : ''), ctl ? `controller ${ctl}` : ''].filter((x) => !!x).join(' · ');
}

/** One Wi-Fi network: a card folded to "Staff · VLAN 10 · radio0 · WPA3-Enterprise"; open with a problem inside, or when it was just added. */
function networkCard(kit: FormKit, np: Path, k: number, managed: boolean): HTMLElement {
  const { doc } = kit;
  const o = 'wirelessNetwork';
  const t = (key: string): string => doc.text(np.concat(key)) || '';
  const name = t('ssid') || t('id') || `Wi-Fi network ${k + 1}`;
  const sec = WIFI_SECURITY.find((x) => x.id === t('security'));
  const said = [name, vlanSaid(kit, np), t('radio'), sec ? sec.label.replace(/ \(.*$/, '') : ''].filter((x) => !!x).join(' · ');
  const radios = doc.interfaceEntries(kit.index).filter((e) => e.kind === 'interface' && !!e.id).map((e) => e.id as string);
  // one control for the two keys: a VLAN ID, or the word (ModelDoc.setWifiVlan)
  const vlan = kit.textField(np.concat('vlan'), 'VLAN *', o, 'A VLAN ID, or “untagged”: the uplink’s untagged VLAN.', '10 or untagged', ['untagged']);
  const input = vlan.querySelector('input') as HTMLInputElement;
  input.setAttribute('data-t', 'wifi-vlan');
  if (!t('vlan') && t('untagged') === 'true') input.value = input.defaultValue = 'untagged';
  for (const m of kit.issues(np.concat('untagged'))) vlan.appendChild(m);
  const clients = t('id') ? doc.networkClients(kit.id, t('id')) : [];
  const links: Array<Node | string> = [];
  for (const x of clients) links.push(...(links.length ? [', '] : []), kit.e('button', { type: 'button', class: 'ref', 'data-goto': 'link:' + x }, [x]));
  const card = kit.e('details', { class: 'card svc-item wifi-card', 'data-card': J(np) }, [
    kit.e('summary', {}, [
      kit.e('span', { class: 'card-title' }, [said]),
      kit.e('button', { type: 'button', class: 'mini danger', 'data-act': 'del-wifi', 'data-p': J(np), 'data-index': String(kit.index), title: 'Delete this Wi-Fi network', 'aria-label': `Delete Wi-Fi network ${name}` }, ['×']),
    ]),
    kit.textField(np.concat('ssid'), 'SSID *', o, 'The name clients see (at most 32 characters).', 'Staff'),
    kit.textField(np.concat('id'), 'Id *', o, 'Its connections name it (SSIDs need not be unique).', 'staff'),
    vlan,
    kit.field('Radio *', kit.select(np.concat('radio'), 'text', o, radios, 'Select radio'), np.concat('radio'), 'A physical interface of the device.'),
    kit.field('Security *', kit.labelledSelect(np.concat('security'), o, WIFI_SECURITY.map((x) => [x.id, x.label]), 'Select security'), np.concat('security')),
    (sec && sec.secret) || doc.get(np.concat('passphrase')) ? kit.textField(np.concat('passphrase'), 'Passphrase *', o, 'A placeholder, never the passphrase itself.', '<guest-psk>') : null,
    managed
      ? kit.field('Forwarding', kit.labelledSelect(np.concat('forwarding'), o, [['local', 'Local: bridged to its VLAN here'], ['tunneled', 'Tunneled to the controller (not simulated)']], 'Local (not written)'), np.concat('forwarding'), t('forwarding') === 'tunneled' ? 'Not simulated and not traced: its clients are treated as bridged here.' : undefined)
      : null,
    kit.derivedField('Clients', 'wifi-clients', links.length ? links : [kit.e('span', { class: 'muted' }, ['none yet'])], 'Its wireless connections.'),
  ]);
  if (kit.isOpen(J(np)) || doc.issuesAt(np).some((x) => x.severity === 'error')) card.setAttribute('open', '');
  return card;
}

/** The fields of Wireless access: the controller of a managed access point first, its networks, and + Add at once. */
export function wirelessFields(kit: FormKit): HTMLElement[] {
  const { doc } = kit;
  const p = wirelessPath(kit);
  const managed = doc.text(kit.base.concat('mode')) === 'controller';
  const kids: HTMLElement[] = [...kit.issues(p, true), ...kit.issues(p.concat('networks'), true)];
  if (managed) {
    const ctls = doc.entities('device').filter((d) => !!d.id && (builtInServices({ type: doc.text(['devices', d.index, 'type']) || '' }).some((s) => s.id === 'wireless_controller') || !!doc.get(['devices', d.index, 'services', 'wireless_controller']))).map((d) => d.id as string);
    kids.push(kit.field('Controller *', kit.select(p.concat('controller'), 'text', 'wireless', ctls, 'Select controller'), p.concat('controller'), 'A Wireless LAN controller, or a device with its service.'));
  }
  networkPaths(kit).forEach((np, k) => kids.push(networkCard(kit, np, k, managed)));
  kids.push(kit.e('div', { class: 'field' }, [kit.e('button', { type: 'button', class: 'mini', 'data-act': 'add-svc-item', 'data-p': J(p.concat('networks')), 'data-what': 'Wi-Fi network' }, ['+ Add Wi-Fi network'])]));
  return kids;
}

const wireless: PartBuilder = (kit, part) => {
  const def = serviceDef('wireless') as SvcDef;
  const body = kit.e('div', { 'data-svc-card': 'wireless', role: 'group', 'aria-label': 'Wi-Fi networks' }, [supportNote(kit.d, def.support, def.label), ...wirelessFields(kit)]);
  return { key: part.key, title: part.title, kids: [body], summary: wirelessSummary(kit), info: 'Each Wi-Fi network is bridged to its own VLAN; they share the radio and the uplink.' };
};

/** How many Wi-Fi networks are on a port (0: no radio). */
function networksOn(kit: FormKit, id: string | null | undefined): number {
  return id ? networkPaths(kit).filter((np) => kit.doc.text(np.concat('radio')) === id).length : 0;
}

// ------------------------------------------------------------------ load balancing

const loadBalancing: PartBuilder = (kit, part, base) => {
  const c = base();
  if (!c || !builtIn(kit, part.key)) return c;
  const p = kit.base.concat('services', 'load_balancing');
  const t = (k: string): string => kit.doc.text(p.concat(k)) || '';
  const written = kit.texts(p.concat('backends'));
  const model = kit.doc.result.model;
  const pool = !written.length && model && kit.device ? ownServers(model, kit.id) : [];
  // the pool as it is: written, or the servers of its own service relations (read as the simulation reads them)
  const links: Array<Node | string> = [];
  for (const x of pool) links.push(...(links.length ? [', '] : []), kit.e('button', { type: 'button', class: 'ref', 'data-goto': 'device:' + x.server }, [x.server]), kit.e('span', { class: 'muted small' }, [` (${x.relation.id})`]));
  const note = written.length
    ? kit.e('p', { class: 'muted small lb-health' }, ['Health checks and persistence use the defaults: only a relation can set them.'])
    : kit.derivedField('Pool', 'lb-pool', links.length ? links : [kit.e('span', { class: 'muted' }, ['none: no service relation starts at it'])], 'Each relation sets its health check and persistence.');
  const at = c.kids.findIndex((x) => !!x && (x.matches('[data-p*=\'"backends"\']') || !!x.querySelector('[data-p*=\'"backends"\']')));
  const kids = c.kids.slice();
  kids.splice(at < 0 ? kids.length : at + 1, 0, note);
  const def = serviceDef('load_balancing') as SvcDef;
  const alg = def.params.find((x) => x.key === 'algorithm');
  const algo = ((alg && alg.options) || []).find((x) => x.id === t('algorithm'));
  const said = [
    t('port') ? `port ${t('port')}` : '',
    written.length ? plural(written.length, 'backend') : pool.length ? `pool from its ${plural(pool.length, 'relation')}` : 'no backends',
    algo ? algo.label.toLowerCase() : '',
  ];
  return { ...c, kids, summary: said.filter((x) => !!x).join(' · ') };
};

/** A proxy: "reverse · 2 published services", "forward · port 3128 · 4 clients". */
const proxy: PartBuilder = (kit, part, base) => {
  const c = base();
  if (!c || !builtIn(kit, part.key)) return c;
  const p = kit.base.concat('services', 'proxy');
  const t = (k: string): string => kit.doc.text(p.concat(k)) || '';
  const count = (k: string): number => {
    const n = kit.doc.get(p.concat(k));
    return n && n.kind === 'seq' ? n.items.length : 0;
  };
  const reverse = t('mode') === 'reverse';
  const said = reverse
    ? ['reverse proxy', t('listener') ? `port ${t('listener')}` : '', count('published') ? plural(count('published'), 'published service') : '']
    : t('mode') ? ['forward proxy', t('listener') ? `port ${t('listener')}` : '', count('clients') ? plural(count('clients'), 'client') : 'no clients yet', count('allowed') ? plural(count('allowed'), 'allowed destination') : ''] : ['choose forward or reverse'];
  return { ...c, summary: said.filter((x) => !!x).join(' · ') };
};

/** A Wireless LAN controller: the access points that name it. */
const wirelessController: PartBuilder = (kit, part, base) => {
  const c = base();
  const model = kit.doc.result.model;
  const n = c && model && kit.device ? managedAccessPoints(model, kit.id).length : 0;
  return c && { ...c, summary: n ? plural(n, 'access point') : 'none names it yet', info: 'Each access point chooses its controller in its own form.' };
};

/** What a filter on a load balancer sees: a balanced connection ends at it. */
const policy: PartBuilder = (kit, _part, base) => {
  const c = base();
  return c && builtIn(kit, 'load_balancing') ? { ...c, info: 'Balanced connections end at this device: only an input filter group filters them.' } : c;
};

// ------------------------------------------------------------------ clouds and external networks

/** A radio bridges its networks and a cloud's port stands for a whole network: they have no use for these fields. */
const hidePortFields: PortRule = (kit, port) => {
  if (isTransit(kit)) return ['dhcp', 'vlans', 'ipv6', 'ra', 'vrf', 'mtu', 'mac', 'dhcp_relay'];
  if (builtIn(kit, 'wireless') && port.kind === 'interface' && networksOn(kit, port.id)) return ['ip', 'vlans', 'ipv6', 'ra', 'vrf', 'mtu', 'dhcp_relay'];
  return [];
};

export const NETWORK_FORM: FormModule = {
  parts: { wireless, wireless_controller: wirelessController, load_balancing: loadBalancing, proxy, policy },
  hidePortFields,
  portKind: (kit, port) => {
    const n = port.kind === 'interface' ? networksOn(kit, port.id) : 0;
    return n ? `Radio · ${plural(n, 'network')}` : null;
  },
};
