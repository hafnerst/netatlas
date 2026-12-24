/**
 * The forms of the security devices' main functions (EDIT-UX2): an IDS/IPS's Inspection, a Security gateway's Domain
 * separation, and what a firewall's policy says in one line. Each builder returns a `MainPart`: the summary, the
 * explanation behind the category's ⓘ and the fields; `SECURITY_FORM` mounts them in the shell's
 * categories (ui/form-kit.ts; a VPN gateway's part is ui/vpn-card.ts `vpnPart`).
 *
 * What is built in has no switch: it cannot be off in the model, and "off" would suggest a way around it. The fields show
 * at once; nothing is written, and nothing is chosen, until one is filled in.
 *
 * As in vpn-card.ts, the fields are the Editor's (`FormHost`), so values, undo, hints and problems work as everywhere in
 * the form. Model text reaches the page only as text nodes and attributes.
 */
import { SEPARATION_IMPLEMENTATIONS, TRANSFER_PROFILES } from '../model/types';
import { capabilities } from '../model/capabilities';
import type { DeviceLike } from '../model/capabilities';
import { serviceDef } from '../model/service-registry';
import type { SvcDef } from '../model/service-registry';
import { supportNote } from './support-note';
import { FormHost, FormPath, MainPart, blockIssues } from './form-host';
import { el } from './dom';
import type { CategorySpec, FormKit, FormModule, PartBuilder } from './form-kit';
import { vpnPart } from './vpn-card';

const J = (p: FormPath): string => JSON.stringify(p);
const plural = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? '' : 's'}`;

/** At most `max` of a list in a summary, then "+n". */
function shortList(list: readonly string[], max = 4): string {
  return list.slice(0, max).join(', ') + (list.length > max ? ` +${list.length - max}` : '');
}

/** The texts of a list at a path (a list of scalars; one scalar counts as a list of one). */
function texts(h: FormHost, p: FormPath): string[] {
  const n = h.count(p);
  if (!n) return h.text(p) ? [h.text(p)] : [];
  return Array.from({ length: n }, (_x, k) => h.text(p.concat(k))).filter((x) => x !== '');
}

// ------------------------------------------------------------------ ports

/**
 * Do the data ports of this device carry frames without an address of their own: a transparent firewall's and a filtering
 * bridge's (validation refuses one there), an IDS/IPS's? Its address belongs on a management interface, so the address
 * fields of a data port show only while the file has them.
 */
export function dataPortsWithoutIp(d: DeviceLike): boolean {
  const c = capabilities(d);
  return (c.firewallPolicy && c.l2Forward) || c.inspection || c.separation === 'filtering_bridge';
}

/** Does it switch no VLAN (an IDS/IPS)? The VLAN fields of its ports show only while written. */
export function portsWithoutVlans(d: DeviceLike): boolean {
  return capabilities(d).inspection;
}

// ------------------------------------------------------------------ firewall policy

/** How a policy is stated: on, off, not written at all, or written without saying on or off. */
export type PolicyState = 'on' | 'off' | 'unstated' | 'open';

/**
 * What a firewall's policy category says while it is not on. "Off" and "not stated" are drawn alike (the switch is Off)
 * but differ: off lets everything pass; not stated is not evaluated. On a router or a switch, off is the normal case and
 * the shell's own words stay.
 */
export function firewallOffSummary(state: PolicyState, rows: number): string {
  const kept = rows ? ` · ${plural(rows, 'rule')} kept` : '';
  if (state === 'off') return `Off: passes everything${kept}`;
  if (state === 'open') return `on or off not stated: filtering not evaluated${rows ? ' · ' + plural(rows, 'rule') : ''}`;
  return `Not stated: filtering not evaluated${kept}`;
}

/** The ⓘ of a firewall's policy. */
export const FIREWALL_INFO = 'Which traffic this firewall lets through: a default action, then the communication matrix’s rows. Off: it passes everything (rows are kept). Not stated: the filtering is not evaluated, and results say so.';

// ------------------------------------------------------------------ inspection

/** An IDS/IPS's Inspection: its one list, which blocks inline and alerts passively. `sp` is the path of `services`. */
export function inspectionPart(h: FormHost, sp: FormPath, passive: boolean): MainPart {
  const def = serviceDef('inspection') as SvcDef;
  const p = sp.concat('inspection', 'block');
  const list = texts(h, p).filter((x) => x.trim().toLowerCase() !== 'none');
  const summary = list.length ? `${passive ? 'alerts on' : 'blocks'} ${shortList(list)}` : passive ? 'nothing listed: alerts on nothing' : 'no block list: passes everything';
  return {
    title: 'Inspection',
    summary,
    warn: !list.length && !passive,
    info: passive ? 'Built in. Passive: it sees a copy of the traffic and raises an alert on what is listed; it stops nothing.' : 'Built in. Inline: traffic that matches the list is dropped between the ports of a pair; everything else passes.',
    kids: [
      ...h.issues(sp.concat('inspection')),
      h.listField(p, passive ? 'Alert on' : 'Block', 'inspection', 'tcp/23', passive ? 'Protocols and ports it reports: tcp/23, udp/69, icmp.' : 'Protocols and ports it drops: tcp/23, udp/69, icmp.'),
      supportNote(h.d, def.support, def.label),
    ],
  };
}

// ------------------------------------------------------------------ domain separation

/** What the separation part needs besides the fields. */
export interface SeparationOptions {
  /** the path of `services.separation` */
  path: FormPath;
  devIndex: number;
  /** its ports, and its logical interfaces */
  ports: string[];
  logical: string[];
}

const nameOf = (h: FormHost, sp: FormPath, j: number): string => h.text(sp.concat('domains', j, 'name'));

function directionsText(h: FormHost, sp: FormPath): string {
  const lp = sp.concat('directions');
  const dirs = Array.from({ length: h.count(lp) }, (_x, j) => [h.text(lp.concat(j, 'from')), h.text(lp.concat(j, 'to'))]).filter((x) => x[0] && x[1]);
  if (dirs.length === 2 && dirs[0][0] === dirs[1][1] && dirs[0][1] === dirs[1][0]) return `${dirs[0][0]} ↔ ${dirs[0][1]}`;
  return dirs.map((x) => `${x[0]} → ${x[1]}`).join(', ');
}

/** "Protocol break · Red → Black · 1 rule"; without rules it "permits nothing", without an implementation it transfers nothing. */
export function separationLine(h: FormHost, sp: FormPath): { text: string; warn: boolean } {
  const impl = h.text(sp.concat('implementation'));
  if (!impl) return { text: 'implementation not chosen: transfers nothing', warn: true };
  const def = SEPARATION_IMPLEMENTATIONS.find((x) => x.id === impl);
  const n = h.count(sp.concat('rules'));
  return { text: [def ? def.label : impl, directionsText(h, sp), n ? plural(n, 'rule') : 'no rules: permits nothing'].filter((x) => x !== '').join(' · '), warn: !n };
}

/** One entry of an ordered or named list, folded to a line; open when it was opened, or while something in it has a problem. */
function foldItem(h: FormHost, cls: string, p: FormPath, title: string, buttons: Array<HTMLElement | null>, kids: Array<HTMLElement | null>): HTMLElement {
  const key = J(p);
  const item = el(h.d, 'details', { class: `card svc-item ${cls}`, 'data-card': key }, [el(h.d, 'summary', {}, [el(h.d, 'span', { class: 'card-title' }, [title]), ...buttons.filter((x): x is HTMLElement => !!x)]), ...h.issues(p), ...kids.filter((x): x is HTMLElement => !!x)]);
  if (h.isOpen(key) || item.querySelector('.field-err:not([hidden]), .field-warn, .field.invalid')) item.setAttribute('open', '');
  return item;
}

const delButton = (h: FormHost, p: FormPath, what: string): HTMLElement => el(h.d, 'button', { type: 'button', class: 'mini danger', 'data-act': 'del-item', 'data-p': J(p), title: 'Delete', 'aria-label': `Delete ${what}` }, ['×']);
const addButton = (h: FormHost, p: FormPath, what: string, text: string): HTMLElement => el(h.d, 'div', { class: 'field' }, [el(h.d, 'button', { type: 'button', class: 'mini', 'data-act': 'add-svc-item', 'data-p': J(p), 'data-what': what }, [text])]);

function domainCard(h: FormHost, o: SeparationOptions, j: number): HTMLElement {
  const dp = o.path.concat('domains', j);
  const name = nameOf(h, o.path, j);
  return el(h.d, 'div', { class: 'svc-card domain-card', role: 'group', 'aria-label': `Domain ${j + 1}` }, [
    el(h.d, 'div', { class: 'svc-head' }, [el(h.d, 'span', { class: 'svc-name' }, [`Domain ${j + 1}${name ? ': ' + name : ''}`]), delButton(h, dp, `domain ${j + 1}`)]),
    h.textField(dp.concat('name'), 'Name *', 'sepDomain', 'Any name: NetAtlas reads no classification, trust or direction from it.', j === 0 ? 'Red' : 'Black', j === 0 ? ['Red', 'HIGH', 'IT'] : ['Black', 'LOW', 'OT']),
    h.chipsField(dp.concat('interfaces'), 'Interfaces *', o.ports.concat(o.logical), 'Its data interfaces on this side (not a management interface).', 'Add an interface'),
  ]);
}

/** Who may start a transfer: one box per direction between the two named domains. */
function directionsField(h: FormHost, o: SeparationOptions, a: string, b: string): HTMLElement {
  const lp = o.path.concat('directions');
  const has = (from: string, to: string): boolean => Array.from({ length: h.count(lp) }).some((_x, j) => h.text(lp.concat(j, 'from')) === from && h.text(lp.concat(j, 'to')) === to);
  const box = el(h.d, 'div', { class: 'sep-dirs', role: 'group', 'aria-label': 'Permitted directions' });
  [[a, b], [b, a]].forEach(([from, to], k) => {
    const id = `sepdir-${o.devIndex}-${k}`;
    const cb = el(h.d, 'input', { type: 'checkbox', id, 'data-t': 'sep-direction', 'data-p': J(o.path), 'data-from': from, 'data-to': to }) as HTMLInputElement;
    cb.checked = has(from, to);
    box.appendChild(el(h.d, 'label', { class: 'check', for: id }, [cb, ` ${from} → ${to}`]));
  });
  return h.field('Permitted directions *', box, lp, 'Who may start a transfer. Replies come back; the other way needs its own rule.');
}

function profileItem(h: FormHost, o: SeparationOptions, j: number): HTMLElement {
  const p = o.path.concat('profiles', j);
  const id = h.text(p.concat('id')) || String(j + 1);
  const def = TRANSFER_PROFILES.find((x) => x.id === h.text(p.concat('type')));
  const at = (k: 'listen' | 'forward', key: string): string => h.text(p.concat(k, key));
  const from = [at('listen', 'interface'), at('listen', 'port')].filter((x) => x).join(' port ');
  const to = [at('forward', 'address'), at('forward', 'port')].filter((x) => x).join(' port ');
  const title = [`Transfer profile ${id}`, def ? def.label : '', from || to ? `${from || '?'} → ${to || '?'}` : ''].filter((x) => x).join(' · ');
  const usual = def ? `Usually ${def.port}.` : '';
  return foldItem(h, 'profile-card', p, title, [delButton(h, p, `transfer profile ${id}`)], [
    h.textField(p.concat('id'), 'Id *', 'transferProfile', 'Its rules name it.', 'web'),
    h.field('Transfer *', h.select(p.concat('type'), 'transferProfile', TRANSFER_PROFILES.map((x): [string, string] => [x.id, `${x.label} (${x.transport.toUpperCase()} ${x.port})`]), 'Select what it transfers'), p.concat('type'), def ? def.help : 'What the gateway terminates and starts again. Only these transfers can be modelled.'),
    h.field('Listens on *', h.select(p.concat('listen', 'interface'), 'profileListen', o.ports.concat(o.logical).map((x): [string, string] => [x, x]), 'Select interface'), p.concat('listen', 'interface'), 'An interface of the domain the transfer comes from.'),
    h.intField(p.concat('listen', 'port'), 'Listening port *', 'profileListen', usual),
    h.textField(p.concat('forward', 'address'), 'Sends to (address) *', 'profileForward', 'Where the gateway starts its new transfer, in the other domain.', '10.20.0.80'),
    h.intField(p.concat('forward', 'port'), 'Sends to (port) *', 'profileForward', usual),
  ]);
}

function ruleItem(h: FormHost, o: SeparationOptions, j: number, names: string[], profiles: string[], breaks: boolean): HTMLElement {
  const p = o.path.concat('rules', j);
  const t = (k: string): string => h.text(p.concat(k));
  const id = t('id');
  const proto = t('protocol');
  const service = proto === 'any' ? 'any protocol' : [proto, t('ports')].filter((x) => x).join('/');
  const title = [`${j + 1}. ${id || 'Rule'}`, t('from') || t('to') ? `${t('from') || '?'} → ${t('to') || '?'}` : '', service, t('profile')].filter((x) => x).join(' · ');
  const domains = names.map((x): [string, string] => [x, x]);
  const what = `rule ${id || j + 1}`;
  const up = j > 0 ? el(h.d, 'button', { type: 'button', class: 'mini', 'data-act': 'move-up', 'data-p': J(p), title: 'Check it one earlier', 'aria-label': `Move ${what} up` }, ['↑']) : null;
  return foldItem(h, 'rule-card', p, title, [up, delButton(h, p, what)], [
    h.textField(p.concat('id'), 'Id *', 'sepRule', 'Stays the same when the rules are reordered.', 'web'),
    h.textField(p.concat('description'), 'Description', 'sepRule', '', ''),
    h.field('From *', h.select(p.concat('from'), 'sepRule', domains, 'Select domain'), p.concat('from'), ''),
    h.field('To *', h.select(p.concat('to'), 'sepRule', domains, 'Select domain'), p.concat('to'), ''),
    h.textField(p.concat('source'), 'Source *', 'sepRule', 'An address, a prefix, or any (written: an empty field is never any).', '10.10.0.0/24', ['any']),
    h.textField(p.concat('destination'), 'Destination *', 'sepRule', breaks ? 'The new transfer’s destination (its profile’s address), or any.' : 'An address, a prefix, or any.', '10.20.0.80', ['any']),
    h.field('Protocol *', h.select(p.concat('protocol'), 'sepRule', ['tcp', 'udp', 'icmp', 'any'].map((x): [string, string] => [x, x]), 'Select protocol'), p.concat('protocol'), ''),
    proto === 'tcp' || proto === 'udp' || h.has(p.concat('ports')) ? h.textField(p.concat('ports'), 'Destination ports *', 'sepRule', 'Ports and ranges ("443", "80, 443", "8000-8080") or any.', '443', ['any']) : null,
    breaks || h.has(p.concat('profile')) ? h.field('Transfer profile *', h.select(p.concat('profile'), 'sepRule', profiles.map((x): [string, string] => [x, x]), 'Select profile'), p.concat('profile'), 'In a protocol break, each permitted transfer is one of its profiles.') : null,
  ]);
}

/**
 * A Security gateway's Domain separation: its implementation (none is chosen for it), its two domains, the permitted
 * directions, then a protocol break's transfer profiles and the rules in order, each folded to one line. Everything not
 * permitted is denied, both ways: said in the summary when there is no rule, and above the rules.
 */
export function separationPart(h: FormHost, o: SeparationOptions): MainPart {
  const sp = o.path;
  const impl = h.text(sp.concat('implementation'));
  const def = SEPARATION_IMPLEMENTATIONS.find((x) => x.id === impl);
  const breaks = impl === 'protocol_break';
  const kids: Array<HTMLElement | null> = [];
  const sel = el(h.d, 'select', { 'data-p': J(sp.concat('implementation')), 'data-t': 'dev-model', 'data-key': 'implementation', 'data-index': String(o.devIndex), 'data-o': 'separation', 'aria-required': 'true' }) as HTMLSelectElement;
  sel.appendChild(el(h.d, 'option', { value: '' }, ['Select how it separates']));
  if (impl && !def) sel.appendChild(el(h.d, 'option', { value: impl }, [`${impl} (not supported)`]));
  for (const x of SEPARATION_IMPLEMENTATIONS) sel.appendChild(el(h.d, 'option', { value: x.id }, [x.label]));
  sel.value = impl;
  if (!impl) sel.classList.add('unset');
  kids.push(h.field('Implementation *', sel, sp.concat('implementation'), def ? def.help : SEPARATION_IMPLEMENTATIONS.map((x) => `${x.label}: ${x.help}`).join(' ')));
  // the block's own problem (nothing written yet: "needs its Domain separation") at the field that starts it
  kids.push(...blockIssues(h, sp));
  const nd = h.count(sp.concat('domains'));
  for (let j = 0; j < nd; j++) kids.push(domainCard(h, o, j));
  if (nd < 2) kids.push(addButton(h, sp.concat('domains'), 'domain', `+ Add domain (${2 - nd} more)`));
  const names = Array.from({ length: nd }, (_x, j) => nameOf(h, sp, j)).filter((x) => x !== '');
  if (names.length === 2) kids.push(directionsField(h, o, names[0], names[1]));
  const np = h.count(sp.concat('profiles'));
  if (breaks || np) {
    for (let j = 0; j < np; j++) kids.push(profileItem(h, o, j));
    kids.push(addButton(h, sp.concat('profiles'), 'transfer profile', '+ Add transfer profile'));
  }
  const profiles = Array.from({ length: np }, (_x, j) => h.text(sp.concat('profiles', j, 'id'))).filter((x) => x !== '');
  const nr = h.count(sp.concat('rules'));
  kids.push(el(h.d, 'p', { class: 'help' }, [nr ? 'Checked in order: the first match permits. Everything else is denied, both ways.' : 'No rules: an empty policy permits nothing. Everything not permitted is denied, both ways.']));
  for (let j = 0; j < nr; j++) kids.push(ruleItem(h, o, j, names, profiles, breaks));
  kids.push(addButton(h, sp.concat('rules'), 'rule', '+ Add rule'));
  const svc = serviceDef('separation') as SvcDef;
  kids.push(supportNote(h.d, svc.support, svc.label));
  const line = separationLine(h, sp);
  return {
    title: 'Domain separation',
    summary: line.text,
    warn: line.warn,
    info: 'Built in: what may cross between its two domains, and how. Everything not permitted is denied, both ways. A model of how such a boundary behaves: no product, and no assurance of real separation.',
    kids,
  };
}

// ------------------------------------------------------------------ the module

/** The kit's field builders as the form modules' host. */
function hostOf(kit: FormKit): FormHost {
  const { doc } = kit;
  return {
    d: kit.d,
    text: (p) => doc.text(p) || '',
    has: (p) => !!doc.get(p),
    count: (p) => {
      const n = doc.get(p);
      return n && n.kind === 'seq' ? n.items.length : 0;
    },
    textField: (p, label, order, help, placeholder, suggestions) => kit.textField(p, label, order, help || undefined, placeholder || undefined, suggestions),
    intField: (p, label, order, help) => kit.intField(p, label, order, help || undefined),
    listField: (p, label, order, placeholder, help) => kit.listField(p, label, order, placeholder, help),
    chipsField: (p, label, options, help, addLabel) => kit.chipsField(p, label, options, help, addLabel),
    select: (p, order, options, emptyLabel) => kit.labelledSelect(p, order, options, emptyLabel),
    field: (label, control, p, help) => kit.field(label, control, p, help || undefined),
    issues: (p) => kit.issues(p, true),
    isOpen: (card) => kit.isOpen(card),
  };
}

const entriesOf = (kit: FormKit): { ports: string[]; logical: string[]; tunnels: string[] } => {
  const all = kit.doc.interfaceEntries(kit.index).filter((x) => !!x.id);
  const ids = (list: typeof all): string[] => list.map((x) => x.id as string);
  return { ports: ids(all.filter((x) => x.kind === 'interface')), logical: ids(all.filter((x) => x.kind !== 'interface')), tunnels: ids(all.filter((x) => x.type === 'tunnel')) };
};

const main = (build: (kit: FormKit) => MainPart): PartBuilder => (kit, part) => ({ key: part.key, ...build(kit) });

/** A firewall's policy: the shell's category, with the words for off and not stated that say what happens to the traffic. */
function policy(kit: FormKit, base: () => CategorySpec | null): CategorySpec | null {
  const c = base();
  if (!c || !kit.caps.firewallPolicy) return c;
  const p = kit.base.concat('policy');
  const enabled = kit.doc.text(p.concat('enabled'));
  const state: PolicyState = !kit.doc.get(p) ? 'unstated' : enabled === 'true' ? 'on' : enabled === 'false' ? 'off' : 'open';
  const spec = { ...c, info: FIREWALL_INFO };
  if (state === 'on') return spec;
  const rows = kit.doc.get(kit.base.concat('communication_matrix'));
  return { ...spec, summary: firewallOffSummary(state, rows && rows.kind === 'seq' ? rows.items.length : 0), warn: true };
}

/** The ports of a device with management interfaces: its summary says which they are, its ⓘ why a data port has no address. */
function ports(kit: FormKit, base: () => CategorySpec | null): CategorySpec | null {
  const c = base();
  if (!c || kit.form.ports.management === 'no' || !kit.caps.managementInterfaces) return c;
  const by = kit.texts(kit.base.concat('management'));
  // (only where its own address needs one: a routed firewall is reached at any address of its ports)
  const needs = dataPortsWithoutIp(kit.doc.deviceLike(kit.index));
  const why = needs ? ' Its data ports have no address of their own: name a port as a management interface to give it one.' : '';
  return { ...c, summary: [c.summary, by.length ? 'managed by ' + shortList(by, 2) : needs ? 'no management interface' : ''].filter((x) => x !== '').join(' · '), info: (c.info || '') + why };
}

export const SECURITY_FORM: FormModule = {
  parts: {
    inspection: main((kit) => inspectionPart(hostOf(kit), kit.base.concat('services'), !kit.caps.needsPortPairs)),
    separation: main((kit) => {
      const own = entriesOf(kit);
      return separationPart(hostOf(kit), { path: kit.base.concat('services', 'separation'), devIndex: kit.index, ports: own.ports, logical: own.logical });
    }),
    vpn: main((kit) => {
      const own = entriesOf(kit);
      const def = serviceDef('vpn') as SvcDef;
      return vpnPart({ ...hostOf(kit), ...kit.vpnFill }, { path: kit.base.concat('services', 'vpn'), devIndex: kit.index, device: kit.id, tunnels: own.tunnels, interfaces: own.ports.concat(own.logical), support: supportNote(kit.d, def.support, 'VPN gateway') });
    }),
    policy: (kit, _part, base) => policy(kit, base),
    ifaces: (kit, _part, base) => ports(kit, base),
  },
  hidePortFields: (kit, port) => {
    const like = kit.doc.deviceLike(kit.index);
    const managed = !!port.id && kit.texts(kit.base.concat('management')).indexOf(port.id) >= 0;
    if (port.kind !== 'interface') return [];
    return [...(dataPortsWithoutIp(like) && !managed ? (['ip', 'ipv6', 'ra', 'vrf', 'dhcp_relay'] as const) : []), ...(portsWithoutVlans(like) ? (['vlans'] as const) : [])];
  },
};
