/**
 * The VPN card of a device's Services (EDIT-UX): one switch; on, the operation and the technology, then the parameters
 * that technology's configuration needs (model/vpn-params.ts). Nothing is chosen for the user: an empty field stays
 * empty, and once parameters are written, what is missing is a warning at its field.
 *
 * The module lays the card out and decides which fields apply. The fields themselves are the Editor's (`VpnCardHost`),
 * so values, undo, hints and problems work as everywhere in the form; it never writes the model. Model text reaches the
 * page only as text nodes and attributes. A secret is a reference: the card says only that one is set, never which, and
 * text that is no reference is refused here before it can reach the file.
 */
import { FormHost, FormPath, MainPart, blockIssues } from './form-host';
import { SECRET_REF_HINT, isSecretRef } from '../model/secret-ref';
import { VPN_OPERATIONS, VPN_TECHNOLOGIES } from '../model/types';
import type { VpnFill } from '../analysis/vpn-fill';
import { VPN_BLOCKS, VPN_BLOCK_LABEL, VpnBlock, VpnParam, WIREGUARD_PARAMS, isAead, vpnPeerParams } from '../model/vpn-params';

type Path = FormPath;
const J = (p: Path): string => JSON.stringify(p);

/** What the card needs from the Editor besides the fields (ui/form-host.ts): the prefixes the model says. */
export interface VpnCardHost extends FormHost {
  /** the prefixes the model says for a peer (its index), or why it says none; null: no model to ask */
  fill(k: number): VpnFill | null;
  /** write them (the peer's path and index): one undo step */
  applyFill(peer: Path, k: number): void;
}

export interface VpnCardOptions {
  /** the path of `services.vpn` */
  path: Path;
  devIndex: number;
  /** the device's name, for the accessible names */
  device: string;
  /** its tunnel interfaces, and every interface a listener can be */
  tunnels: string[];
  interfaces: string[];
  /** what the application does with a VPN (the support note) */
  support: HTMLElement | null;
}

type Child = Node | string | null;

function el(d: Document, tag: string, attrs: { [k: string]: string } = {}, kids: Child[] = []): HTMLElement {
  const n = d.createElement(tag);
  for (const k of Object.keys(attrs)) n.setAttribute(k, attrs[k]);
  for (const k of kids) if (k !== null) n.appendChild(typeof k === 'string' ? d.createTextNode(k) : k);
  return n;
}

let uid = 0;

/** A secret: "set" or "not set", never its reference; Change… opens an empty field, which takes only a reference. */
function secretField(h: VpnCardHost, p: Path, order: string, def: VpnParam): HTMLElement {
  const d = h.d;
  const now = h.text(p);
  const id = `vpn-sec-${++uid}`;
  const input = el(d, 'input', { type: 'text', 'data-p': J(p), 'data-t': 'text', 'data-o': order, spellcheck: 'false', autocomplete: 'off', placeholder: def.placeholder || '', 'aria-label': `${def.label}: a secret reference`, 'aria-describedby': id }) as HTMLInputElement;
  const err = el(d, 'p', { class: 'field-err', id, role: 'alert', hidden: '' });
  // refused here, before the Editor's own listener (on an ancestor) would write it to the file
  input.addEventListener('change', (ev) => {
    const t = input.value.trim();
    if (t !== '' && isSecretRef(t)) return;
    ev.stopPropagation();
    err.textContent = t === '' ? '' : `Not written: this is no secret reference (${SECRET_REF_HINT}). Never enter the secret itself.`;
    err.hidden = t === '';
    if (t !== '') input.value = '';
  });
  const entry = el(d, 'div', { class: 'vpn-secret-entry' }, [input, err]);
  entry.hidden = now !== '';
  const kids: Child[] = [];
  if (now !== '') {
    const change = el(d, 'button', { type: 'button', class: 'mini', 'data-vpn-change': '', 'aria-expanded': 'false', 'aria-label': `Change ${def.label}` }, ['Change…']);
    change.addEventListener('click', () => {
      entry.hidden = !entry.hidden;
      change.setAttribute('aria-expanded', entry.hidden ? 'false' : 'true');
      if (!entry.hidden) input.focus();
    });
    kids.push(
      el(d, 'div', { class: 'vpn-secret' }, [
        el(d, 'span', { class: 'chip', 'data-vpn-secret': isSecretRef(now) ? 'set' : 'bad' }, [isSecretRef(now) ? 'set (a reference)' : 'not a reference']),
        change,
        el(d, 'button', { type: 'button', class: 'mini', 'data-act': 'del-item', 'data-p': J(p), 'aria-label': `Clear ${def.label}` }, ['Clear']),
      ]),
    );
  }
  kids.push(entry);
  return h.field(def.label, el(d, 'div', { class: 'vpn-secret-box' }, kids), p, def.help);
}

function paramField(h: VpnCardHost, p: Path, order: string, def: VpnParam, o: VpnCardOptions): HTMLElement {
  const label = def.unit ? `${def.label} (${def.unit})` : def.label;
  if (def.type === 'secret') return secretField(h, p, order, def);
  if (def.type === 'int') return h.intField(p, label, order, def.help);
  if (def.type === 'prefixes') return h.listField(p, label, order, def.placeholder || 'a prefix', def.help);
  if (def.type === 'enum') return h.field(label, h.select(p, order, (def.options || []).map((x): [string, string] => [x.id, x.label]), 'Not stated'), p, def.help);
  if (def.type === 'tunnel') {
    const now = h.text(p);
    const ids = now && o.tunnels.indexOf(now) < 0 ? o.tunnels.concat([now]) : o.tunnels;
    return h.field(label, h.select(p, order, ids.map((x): [string, string] => [x, x]), 'None'), p, def.help);
  }
  return h.textField(p, label, order, def.help, def.placeholder || '');
}

/** Which of a peer's fields apply: one that doesn't is shown only while something is written in it. */
function applies(h: VpnCardHost, pp: Path, b: VpnBlock, key: string): boolean {
  if (h.has(pp.concat(key)) || b === 'wireguard') return true;
  if (key === 'psk') return h.text(pp.concat('auth')) === 'psk';
  if (key === 'certificate' || key === 'ca') return h.text(pp.concat('auth')) === 'certificate';
  if (key === 'revocation') return h.has(pp.concat('ca'));
  if (key === 'integrity') return h.has(pp.concat('encryption')) && !isAead(h.text(pp.concat('encryption')));
  if (key === 'esp_integrity') return h.has(pp.concat('esp_encryption')) && !isAead(h.text(pp.concat('esp_encryption')));
  if (key === 'local' || key === 'remote' || key === 'local_subnets' || key === 'remote_subnets') return !h.has(pp.concat('tunnel'));
  return true;
}

/** An IPsec peer's rare fields, behind its More…, and the second set of ciphers. */
const RARE = ['revocation', 'pfs', 'dpd_interval', 'dpd_retries', 'dpd_action', 'initiate', 'ike_lifetime', 'ipsec_lifetime'];
const DATA_CIPHERS = ['esp_encryption', 'esp_integrity'];
const IDENTITIES = ['local_id', 'remote_id'];

/** Where a field stands: in sight, under "Different ciphers for the data", or under More… (the identities with a pre-shared key: the addresses do then). */
function placeOf(h: VpnCardHost, pp: Path, b: VpnBlock, key: string): 'shown' | 'data' | 'more' {
  if (b === 'wireguard') return 'shown';
  if (DATA_CIPHERS.indexOf(key) >= 0) return 'data';
  if (RARE.indexOf(key) >= 0 || (IDENTITIES.indexOf(key) >= 0 && h.text(pp.concat('auth')) !== 'certificate')) return 'more';
  return 'shown';
}

/** A fold of a peer: its line says how many of its fields are set; one with a problem inside is open. */
function fold(h: VpnCardHost, pp: Path, name: string, title: string, fields: ReadonlyArray<{ key: string; node: HTMLElement }>, note?: string): HTMLElement | null {
  if (!fields.length) return null;
  const d = h.d;
  const key = J(pp.concat(`#${name}`));
  const set = fields.filter((x) => h.has(pp.concat(x.key))).length;
  const box = el(d, 'details', { class: 'adv-section', 'data-card': key, 'data-vpn-fold': name }, [
    el(d, 'summary', {}, [`${title}${set ? ` · ${set} set` : ''}`]),
    note ? el(d, 'p', { class: 'muted small' }, [note]) : null,
    ...fields.map((x) => x.node),
  ]);
  if (h.isOpen(key) || box.querySelector('.field-err:not([hidden]), .field-warn:not([hidden]), .field.invalid')) box.setAttribute('open', '');
  return box;
}

/**
 * "Fill from the model": the prefixes both gateways' protected networks give this peer. Not with a tunnel interface (it
 * has no prefixes to fill) nor before the other end is written; without an answer the reason stands in its place. Lists
 * that hold something else are named on the button: it replaces them.
 */
function fillRow(h: VpnCardHost, pp: Path, k: number, b: VpnBlock): HTMLElement | null {
  const d = h.d;
  if (b === 'ipsec' && h.has(pp.concat('tunnel'))) return null;
  if (!h.has(pp.concat(b === 'wireguard' ? 'endpoint' : 'remote'))) return null;
  const f = h.fill(k);
  if (!f) return null;
  if ('why' in f) return el(d, 'p', { class: 'help small', 'data-vpn-fill': 'none' }, [`Prefixes from the model: ${f.why}`]);
  const label = (key: string): string => (vpnPeerParams(b).find((x) => x.key === key) || { label: key }).label;
  const todo = f.values.filter((x) => x.now !== 'same');
  const over = todo.filter((x) => x.now === 'other').map((x) => label(x.key));
  const btn = el(d, 'button', { type: 'button', class: 'mini', 'data-vpn-fill': todo.length ? 'ready' : 'same' }, [over.length ? `Replace ${over.join(' and ')} from the model` : 'Fill from the model']) as HTMLButtonElement;
  btn.disabled = !todo.length;
  btn.addEventListener('click', () => h.applyFill(pp, k));
  const says = todo.length ? todo.map((x) => `${label(x.key)}: ${x.prefixes.join(', ')} (protected by ${x.from})`).join('; ') : `Already as the model says (peer ${f.peer}).`;
  // (always readable, not a hint behind an ⓘ: it is what the button will write)
  return el(d, 'div', { class: 'field vpn-fill' }, [btn, el(d, 'p', { class: 'muted small' }, [says])]);
}

function peerCard(h: VpnCardHost, list: Path, k: number, b: VpnBlock, o: VpnCardOptions): HTMLElement {
  const d = h.d;
  const pp = list.concat(k);
  const order = b === 'wireguard' ? 'vpnWireguardPeer' : 'vpnIpsecPeer';
  const name = h.text(pp.concat('name')) || `Peer ${k + 1}`;
  const where = b === 'wireguard' ? h.text(pp.concat('endpoint')) : h.text(pp.concat('tunnel')) || h.text(pp.concat('remote'));
  const at = (where2: string): Array<{ key: string; node: HTMLElement }> =>
    vpnPeerParams(b)
      .filter((x) => applies(h, pp, b, x.key) && placeOf(h, pp, b, x.key) === where2)
      .map((x) => ({ key: x.key, node: paramField(h, pp.concat(x.key), order, x, o) }));
  const card = el(d, 'details', { class: 'card', 'data-card': J(pp), 'data-vpn-peer': String(k) }, [
    el(d, 'summary', {}, [
      el(d, 'span', { class: 'card-title', role: 'heading', 'aria-level': '4' }, [where ? `${name} · ${where}` : name]),
      el(d, 'button', { type: 'button', class: 'mini danger', 'data-act': 'del-item', 'data-p': J(pp), title: 'Delete', 'aria-label': `Delete ${name}` }, ['×']),
    ]),
    ...h.issues(pp),
    ...at('shown').map((x) => x.node),
    fillRow(h, pp, k, b),
    fold(h, pp, 'data', 'Different ciphers for the data', at('data'), 'Empty: the data uses the encryption and integrity above.'),
    fold(h, pp, 'more', 'More…', at('more')),
  ]);
  if (h.isOpen(J(pp)) || card.querySelector('.field-err:not([hidden]), .field.invalid')) card.setAttribute('open', '');
  return card;
}

/** The technologies whose parameters it has: the chosen one, and a second one beside it. */
function technologies(h: VpnCardHost, o: VpnCardOptions): VpnBlock[] {
  const ids = [h.text(o.path.concat('technology')), h.text(o.path.concat('second_technology'))];
  return VPN_BLOCKS.filter((b) => ids.indexOf(b) >= 0);
}

/** The parameters of the chosen technology (or both), and the other's block when one is left over (validation's error, with its way out). */
function parameters(h: VpnCardHost, o: VpnCardOptions): HTMLElement[] {
  const d = h.d;
  const tech = h.text(o.path.concat('technology'));
  const used = technologies(h, o);
  const both = used.length > 1;
  const out: HTMLElement[] = [];
  for (const b of VPN_BLOCKS) {
    const bp = o.path.concat(b);
    if (used.indexOf(b) < 0) {
      if (!h.has(bp) || !tech) continue;
      out.push(
        el(d, 'div', { class: 'vpn-left', 'data-vpn-left': b }, [
          ...h.issues(bp),
          el(d, 'button', { type: 'button', class: 'mini', 'data-act': 'del-item', 'data-p': J(bp) }, [`Delete the ${VPN_BLOCK_LABEL[b]} parameters`]),
        ]),
      );
      continue;
    }
    const list = bp.concat('peers');
    const n = h.count(list);
    const key = J(bp.concat('#tech'));
    // (two technologies: a card each, so that one can be folded away)
    const box = el(d, both ? 'details' : 'div', { class: both ? 'card vpn-params' : 'vpn-params', 'data-vpn-params': b, ...(both ? { 'data-card': key } : { role: 'group', 'aria-label': `${VPN_BLOCK_LABEL[b]} parameters` }) }, [
      both
        ? el(d, 'summary', {}, [el(d, 'span', { class: 'card-title', role: 'heading', 'aria-level': '4' }, [`${VPN_BLOCK_LABEL[b]} · ${n} peer${n === 1 ? '' : 's'}`])])
        : el(d, 'h5', { class: 'vpn-head' }, [`${VPN_BLOCK_LABEL[b]} parameters`]),
      h.has(bp) ? null : el(d, 'p', { class: 'help small' }, ['None stated yet. The device configuration names them as not stated.']),
      ...h.issues(bp),
      ...(b === 'wireguard' ? WIREGUARD_PARAMS.filter((x) => x.key !== 'tunnel' || both || h.has(bp.concat('tunnel'))).map((x) => paramField(h, bp.concat(x.key), 'vpnWireguard', x, o)) : []),
      ...h.issues(list),
    ]);
    for (let k = 0; k < n; k++) box.appendChild(peerCard(h, list, k, b, o));
    box.appendChild(el(d, 'div', { class: 'field' }, [el(d, 'button', { type: 'button', class: 'mini', 'data-act': 'add-svc-item', 'data-p': J(list), 'data-what': 'peer' }, ['+ Add peer'])]));
    if (both && (h.isOpen(key) || box.querySelector('.field-err:not([hidden]), .field.invalid'))) box.setAttribute('open', '');
    out.push(box);
  }
  if (tech === 'openvpn') out.push(el(d, 'p', { class: 'help small' }, ['OpenVPN has no configuration parameters in the model yet.']));
  return out;
}

const labelIn = (list: ReadonlyArray<{ id: string; label: string }>, id: string): string => (list.find((x) => x.id === id) || { label: '' }).label;
// (the registry's label of ipsec names IKEv2; here the version is a field of each peer)
const TECHS = VPN_TECHNOLOGIES.map((x) => (x.id === 'ipsec' ? { id: x.id, label: VPN_BLOCK_LABEL.ipsec } : x));

/** "WireGuard and IPsec · Remote access" */
function saysOf(h: VpnCardHost, o: VpnCardOptions): string[] {
  const techs = [labelIn(TECHS, h.text(o.path.concat('technology'))), labelIn(TECHS, h.text(o.path.concat('second_technology')))].filter((x) => x !== '');
  return [techs.join(' and '), labelIn(VPN_OPERATIONS, h.text(o.path.concat('operation')))].filter((x) => x !== '');
}

/** A device can run IPsec and WireGuard: the other of the two, once one is chosen (anything else only while it is written, to remove it). */
function second(h: VpnCardHost, o: VpnCardOptions): HTMLElement | null {
  const p = o.path.concat('second_technology');
  const tech = h.text(o.path.concat('technology'));
  const others = VPN_BLOCKS.filter((b) => b !== tech);
  if (others.length > 1 && !h.has(p)) return null;
  return h.field('Second technology', h.select(p, 'vpn', others.map((b): [string, string] => [b, VPN_BLOCK_LABEL[b]]), 'None'), p, 'IPsec and WireGuard side by side, each with its own peers.');
}

/** The two choices everything else follows from. */
function choices(h: VpnCardHost, o: VpnCardOptions): HTMLElement[] {
  const at = (k: string): Path => o.path.concat(k);
  return [
    h.field('Operation *', h.select(at('operation'), 'vpn', VPN_OPERATIONS.map((x): [string, string] => [x.id, x.label]), 'Select operation'), at('operation'), 'Site to site: tunnels to fixed peers. Remote access: clients connect to it.'),
    h.field('Technology *', h.select(at('technology'), 'vpn', TECHS.map((x): [string, string] => [x.id, x.label]), 'Select technology'), at('technology'), 'Not chosen for you.'),
  ];
}

/** Every field of a VPN that is written. */
function vpnFields(h: VpnCardHost, o: VpnCardOptions): Child[] {
  const at = (k: string): Path => o.path.concat(k);
  const op = h.text(at('operation'));
  const kids: Child[] = [...choices(h, o), second(h, o)];
  if (op === 'site_to_site' || h.has(at('tunnels'))) kids.push(h.chipsField(at('tunnels'), 'Tunnels *', o.tunnels, 'Its tunnel interfaces, each with its source (local end) and destination (peer).', 'Add a tunnel interface'));
  if (op === 'remote_access' || h.has(at('listener'))) {
    const now = h.text(at('listener'));
    const ids = now && o.interfaces.indexOf(now) < 0 ? o.interfaces.concat([now]) : o.interfaces;
    kids.push(h.field('Listener *', h.select(at('listener'), 'vpn', ids.map((x): [string, string] => [x, x]), 'Select interface'), at('listener'), 'The interface its clients connect to (it needs an address).'));
  }
  if (op === 'remote_access' || h.has(at('pool'))) kids.push(h.textField(at('pool'), 'Client pool *', 'vpn', 'The clients’ addresses: a prefix.', '10.250.0.0/24'));
  kids.push(h.listField(at('protected'), 'Protected networks *', 'vpn', 'a network id or a prefix', 'The networks behind it that its VPN reaches.'));
  kids.push(...parameters(h, o), o.support);
  return kids;
}

/**
 * A VPN gateway's own VPN (EDIT-UX2): its main function's category. Built in, so no switch: until something is written the
 * two choices stand there with the problem that they are missing, and choosing one writes the block.
 */
export function vpnPart(h: VpnCardHost, o: VpnCardOptions): MainPart {
  const on = h.has(o.path);
  const says = saysOf(h, o);
  const blocks = technologies(h, o);
  const n = blocks.reduce((sum, b) => sum + h.count(o.path.concat(b, 'peers')), 0);
  const kids: Array<HTMLElement | null> = [...blockIssues(h, o.path), ...(on ? vpnFields(h, o) : [...choices(h, o), o.support])].map((x) => (typeof x === 'string' ? null : (x as HTMLElement | null)));
  return {
    title: 'VPN',
    summary: says.length ? says.concat(blocks.length ? [`${n} peer${n === 1 ? '' : 's'}`] : []).join(' · ') : 'operation and technology not chosen',
    warn: !says.length,
    info: 'Built in: the VPN this gateway ends. It forwards only to and from its VPN: traffic between its other interfaces is refused.',
    kids,
  };
}

/**
 * The card of a VPN that is on, on a device where it is a service (`data-group="vpn"`): a fold with everything. Its switch
 * uses the Editor's own action (`remove-service`, which asks before it loses values); off, it is an Off line like the
 * other services (ui/service-rows.ts).
 */
export function vpnCard(h: VpnCardHost, o: VpnCardOptions): HTMLElement {
  const d = h.d;
  const knob = el(d, 'span', { class: 'feat-knob', 'aria-hidden': 'true' });
  const name = 'VPN';
  const card = el(d, 'details', { class: 'card svc-fold vpn-card', 'data-group': 'vpn', 'data-card': 'grp|vpn' }, [
    el(d, 'summary', {}, [
      el(d, 'span', { class: 'card-title', role: 'heading', 'aria-level': '4' }, [[name].concat(saysOf(h, o)).join(' · ')]),
      el(d, 'button', { type: 'button', class: 'feat-tog small on', role: 'switch', 'aria-checked': 'true', 'aria-label': `${name} on ${o.device}: on`, 'data-act': 'remove-service', 'data-svc': 'vpn', 'data-index': String(o.devIndex), title: 'Turn the VPN off: its configuration is removed (Ctrl+Z brings it back)' }, [knob, 'On']),
    ]),
    ...vpnFields(h, o),
  ]);
  if (h.isOpen('grp|vpn') || card.querySelector('.field-err:not([hidden]), .field.invalid')) card.setAttribute('open', '');
  return card;
}
