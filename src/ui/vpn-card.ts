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
import { SECRET_REF_HINT, isSecretRef } from '../model/secret-ref';
import { VPN_OPERATIONS, VPN_TECHNOLOGIES } from '../model/types';
import type { VpnFill } from '../analysis/vpn-fill';
import { VPN_BLOCKS, VPN_BLOCK_LABEL, VpnBlock, VpnParam, WIREGUARD_PARAMS, isAead, vpnPeerParams } from '../model/vpn-params';

type Path = Array<string | number>;
const J = (p: Path): string => JSON.stringify(p);

/** What the card needs from the Editor: reading the text of the model, and its field builders. */
export interface VpnCardHost {
  d: Document;
  /** the scalar at a path, as text ('' when not written) */
  text(p: Path): string;
  /** is anything written at a path? */
  has(p: Path): boolean;
  /** how many entries the list at a path has */
  count(p: Path): number;
  textField(p: Path, label: string, order: string, help: string, placeholder: string): HTMLElement;
  intField(p: Path, label: string, order: string, help: string): HTMLElement;
  listField(p: Path, label: string, order: string, placeholder: string, help: string): HTMLElement;
  chipsField(p: Path, label: string, options: string[], help: string, addLabel: string): HTMLElement;
  select(p: Path, order: string, options: Array<[string, string]>, emptyLabel: string): HTMLSelectElement;
  /** a labelled field around a control, with the problems at its path */
  field(label: string, control: HTMLElement, p: Path, help: string): HTMLElement;
  /** the problems at a path that no field shows (a block's own) */
  issues(p: Path): HTMLElement[];
  /** the prefixes the model says for a peer (its index), or why it says none; null: no model to ask */
  fill(k: number): VpnFill | null;
  /** write them (the peer's path and index): one undo step */
  applyFill(peer: Path, k: number): void;
  /** did the person open this fold? (`data-card`, Editor.onToggle) */
  isOpen(card: string): boolean;
}

export interface VpnCardOptions {
  /** the path of `services.vpn` */
  path: Path;
  devIndex: number;
  /** the device's name, for the accessible names */
  device: string;
  /** the type's own function (a VPN gateway): it can't be turned off */
  builtIn: boolean;
  /** it forwards only to and from its VPN (a VPN gateway) */
  onlyTransit: boolean;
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
  if (key === 'certificate') return h.text(pp.concat('auth')) === 'certificate';
  if (key === 'integrity') return h.has(pp.concat('encryption')) && !isAead(h.text(pp.concat('encryption')));
  if (key === 'local' || key === 'remote' || key === 'local_subnets' || key === 'remote_subnets') return !h.has(pp.concat('tunnel'));
  return true;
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
  const card = el(d, 'details', { class: 'card', 'data-card': J(pp), 'data-vpn-peer': String(k) }, [
    el(d, 'summary', {}, [
      el(d, 'span', { class: 'card-title', role: 'heading', 'aria-level': '4' }, [where ? `${name} · ${where}` : name]),
      el(d, 'button', { type: 'button', class: 'mini danger', 'data-act': 'del-item', 'data-p': J(pp), title: 'Delete', 'aria-label': `Delete ${name}` }, ['×']),
    ]),
    ...h.issues(pp),
    ...vpnPeerParams(b)
      .filter((x) => applies(h, pp, b, x.key))
      .map((x) => paramField(h, pp.concat(x.key), order, x, o)),
    fillRow(h, pp, k, b),
  ]);
  if (h.isOpen(J(pp)) || card.querySelector('.field-err:not([hidden]), .field.invalid')) card.setAttribute('open', '');
  return card;
}

/** The parameters of the chosen technology, and the other's block when one is left over (validation's error, with its way out). */
function parameters(h: VpnCardHost, o: VpnCardOptions): HTMLElement[] {
  const d = h.d;
  const tech = h.text(o.path.concat('technology'));
  const out: HTMLElement[] = [];
  for (const b of VPN_BLOCKS) {
    const bp = o.path.concat(b);
    if (b !== tech) {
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
    const box = el(d, 'div', { class: 'vpn-params', 'data-vpn-params': b, role: 'group', 'aria-label': `${VPN_BLOCK_LABEL[b]} parameters` }, [
      el(d, 'h5', { class: 'vpn-head' }, [`${VPN_BLOCK_LABEL[b]} parameters`]),
      h.has(bp) ? null : el(d, 'p', { class: 'help small' }, ['None stated yet. The device configuration names them as not stated.']),
      ...h.issues(bp),
      ...(b === 'wireguard' ? WIREGUARD_PARAMS.map((x) => paramField(h, bp.concat(x.key), 'vpnWireguard', x, o)) : []),
      ...h.issues(list),
    ]);
    for (let k = 0; k < n; k++) box.appendChild(peerCard(h, list, k, b, o));
    box.appendChild(el(d, 'div', { class: 'field' }, [el(d, 'button', { type: 'button', class: 'mini', 'data-act': 'add-svc-item', 'data-p': J(list), 'data-what': 'peer' }, ['+ Add peer'])]));
    out.push(box);
  }
  if (tech === 'openvpn') out.push(el(d, 'p', { class: 'help small' }, ['OpenVPN has no configuration parameters in the model yet.']));
  return out;
}

/**
 * The card: `data-group="vpn"`. Off (nothing written): one line with its switch. On: a fold with everything. The switch
 * uses the Editor's own actions (`add-block`, `remove-service`, which asks before it loses values).
 */
export function vpnCard(h: VpnCardHost, o: VpnCardOptions): HTMLElement {
  const d = h.d;
  const on = h.has(o.path);
  const knob = el(d, 'span', { class: 'feat-knob', 'aria-hidden': 'true' });
  const name = 'VPN';
  if (!on) {
    return el(d, 'section', { class: 'card vpn-card vpn-off', 'data-group': 'vpn' }, [
      el(d, 'div', { class: 'vpn-line' }, [
        el(d, 'span', { class: 'card-title', role: 'heading', 'aria-level': '4' }, [name]),
        el(d, 'span', { class: 'help small' }, [o.builtIn ? '' : 'Not in the configuration']),
        el(d, 'button', { type: 'button', class: 'feat-tog small', role: 'switch', 'aria-checked': 'false', 'aria-label': `${name} on ${o.device}: off`, 'data-act': 'add-block', 'data-p': J(o.path), 'data-what': 'VPN' }, [knob, 'Off']),
      ]),
      o.builtIn ? el(d, 'p', { class: 'field-err' }, ['A VPN gateway needs the configuration of its VPN: turn it on, then choose. Nothing is chosen for it.']) : null,
    ]);
  }
  const at = (k: string): Path => o.path.concat(k);
  const op = h.text(at('operation'));
  const tech = h.text(at('technology'));
  const label = (list: ReadonlyArray<{ id: string; label: string }>, id: string): string => (list.find((x) => x.id === id) || { label: '' }).label;
  // (the registry's label of ipsec names IKEv2; here the version is a field of each peer)
  const techs = VPN_TECHNOLOGIES.map((x) => (x.id === 'ipsec' ? { id: x.id, label: VPN_BLOCK_LABEL.ipsec } : x));
  const kids: Child[] = [
    h.field('Operation *', h.select(at('operation'), 'vpn', VPN_OPERATIONS.map((x): [string, string] => [x.id, x.label]), 'Select operation'), at('operation'), 'Site to site: tunnels to fixed peers. Remote access: clients connect to it.'),
    h.field('Technology *', h.select(at('technology'), 'vpn', techs.map((x): [string, string] => [x.id, x.label]), 'Select technology'), at('technology'), 'Not chosen for you.'),
  ];
  if (op === 'site_to_site' || h.has(at('tunnels'))) kids.push(h.chipsField(at('tunnels'), 'Tunnels *', o.tunnels, 'Its tunnel interfaces, each with its source (local end) and destination (peer).', 'Add a tunnel interface'));
  if (op === 'remote_access' || h.has(at('listener'))) {
    const now = h.text(at('listener'));
    const ids = now && o.interfaces.indexOf(now) < 0 ? o.interfaces.concat([now]) : o.interfaces;
    kids.push(h.field('Listener *', h.select(at('listener'), 'vpn', ids.map((x): [string, string] => [x, x]), 'Select interface'), at('listener'), 'The interface its clients connect to (it needs an address).'));
  }
  if (op === 'remote_access' || h.has(at('pool'))) kids.push(h.textField(at('pool'), 'Client pool *', 'vpn', 'The clients’ addresses: a prefix.', '10.250.0.0/24'));
  kids.push(h.listField(at('protected'), 'Protected networks *', 'vpn', 'a network id or a prefix', 'The networks behind it that its VPN reaches.'));
  if (o.onlyTransit) kids.push(el(d, 'p', { class: 'help' }, ['It forwards only to and from its VPN: traffic between its other interfaces is refused.']));
  kids.push(...parameters(h, o), o.support);
  const sum = [label(techs, tech), label(VPN_OPERATIONS, op)].filter((x) => !!x).join(' · ');
  const card = el(d, 'details', { class: 'card svc-fold vpn-card', 'data-group': 'vpn', 'data-card': 'grp|vpn' }, [
    el(d, 'summary', {}, [
      el(d, 'span', { class: 'card-title', role: 'heading', 'aria-level': '4' }, [sum ? `${name} · ${sum}` : name]),
      o.builtIn
        ? el(d, 'span', { class: 'help small' }, ['built in'])
        : el(d, 'button', { type: 'button', class: 'feat-tog small on', role: 'switch', 'aria-checked': 'true', 'aria-label': `${name} on ${o.device}: on`, 'data-act': 'remove-service', 'data-svc': 'vpn', 'data-index': String(o.devIndex), title: 'Turn the VPN off: its configuration is removed (Ctrl+Z brings it back)' }, [knob, 'On']),
    ]),
    ...kids,
  ]);
  if (h.isOpen('grp|vpn') || card.querySelector('.field-err:not([hidden]), .field.invalid')) card.setAttribute('open', '');
  return card;
}
