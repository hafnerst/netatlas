// Self-test section "vpn-card": the VPN in a router's Services (ui/vpn-card.ts) over edge-router. One switch; on, the operation
// and the technology, then that technology's parameters, none of them chosen; a secret takes only a reference and shows "set".
import { type SelfTestContext, tick } from './context';

export async function vpnCardSection(ctx: SelfTestContext): Promise<void> {
  const { app, doc, check, q } = ctx;
  const inCard = (sel: string): HTMLElement | null => q(`#side-body [data-group="vpn"] ${sel}`);
  /** the control of a key whose path ends so */
  const at = (...end: Array<string | number>): HTMLInputElement | null =>
    (Array.from(doc.querySelectorAll('#side-body [data-group="vpn"] :is(input, select)[data-p]')) as HTMLInputElement[]).find((x) => (x.getAttribute('data-p') || '').endsWith(',' + JSON.stringify(end).slice(1))) || null;
  const set = async (value: string, ...end: Array<string | number>): Promise<void> => {
    const c = at(...end);
    if (!c) throw new Error('no field ' + end.join('.'));
    c.value = value;
    c.dispatchEvent(new (doc.defaultView as Window & typeof globalThis).Event('change', { bubbles: true }));
    await tick(30);
  };

  app.select('device:edge1');
  await tick(30);
  const before = app.exportText();
  // (off, it is an Off line like the other services; on, its own card)
  const offLine = (): HTMLElement | null => q('#side-body [data-off-rows="services"] [data-off="vpn"] [role="switch"]');
  const off = offLine();
  check('a router has the VPN in its Services: a switch, off, and nothing else', !!off && off.getAttribute('aria-checked') === 'false' && !q('#side-body [data-group="vpn"]'), off ? off.outerHTML.slice(0, 120) : 'no switch');
  if (!off) return;
  off.click();
  await tick(30);
  check('on: it asks for the operation and the technology, and chooses neither', !!at('operation') && at('operation')!.value === '' && at('technology')!.value === '' && !inCard('[data-vpn-params]'), '');
  await set('site_to_site', 'operation');
  await set('wireguard', 'technology');
  check('WireGuard shows its own parameters, empty, and writes none', !!inCard('[data-vpn-params="wireguard"]') && !!at('wireguard', 'listen_port') && at('wireguard', 'listen_port')!.value === '' && !/wireguard:/.test(app.exportText()), '');
  const without = app.exportText();
  await set('notAReference', 'wireguard', 'private_key');
  check('a private key typed as text is refused at its field: nothing is written, and it is shown nowhere', app.exportText() === without && !!inCard('.vpn-secret-entry .field-err:not([hidden])') && !/notAReference/.test((q('#side-body') as HTMLElement).textContent || '') && at('wireguard', 'private_key')!.value === '', '');
  await set('vault:vpn/edge1', 'wireguard', 'private_key');
  check('a reference is written; the card says only that one is set', /private_key: "?vault:vpn\/edge1/.test(app.exportText()) && !!inCard('[data-vpn-secret="set"]') && !/vault:vpn/.test((q('#side-body [data-group="vpn"]') as HTMLElement).textContent || '') && at('wireguard', 'private_key')!.value === '', '');
  (inCard('[data-act="add-svc-item"]') as HTMLElement).click();
  await tick(30);
  const peer = inCard('[data-vpn-peer="0"]') as HTMLDetailsElement | null;
  check('Add peer opens a peer that names what it needs, at its fields', !!peer && peer.open && !!at('peers', 0, 'public_key') && /needs the peer’s public key/.test(peer.textContent || ''), peer ? (peer.textContent || '').slice(0, 200) : 'no peer');
  await set('ipsec', 'technology');
  const left = inCard('[data-vpn-left="wireguard"] button');
  check('changing the technology drops nothing silently: the WireGuard block is reported, with a button that deletes it', !!left && !!inCard('[data-vpn-params="ipsec"]'), '');
  if (left) left.click();
  await tick(30);
  check('… which removes it', !/wireguard:/.test(app.exportText()) && !inCard('[data-vpn-left]'), '');
  (inCard('[data-act="add-svc-item"]') as HTMLElement).click();
  await tick(30);
  check('an IPsec peer asks for no key before its authentication is chosen', !!at('peers', 0, 'auth') && !at('peers', 0, 'psk') && !at('peers', 0, 'certificate') && !at('peers', 0, 'integrity'), '');
  await set('psk', 'peers', 0, 'auth');
  await set('aes-256-cbc', 'peers', 0, 'encryption');
  check('… then for the pre-shared key, and with a CBC cipher for the integrity', !!at('peers', 0, 'psk') && !at('peers', 0, 'certificate') && !!at('peers', 0, 'integrity'), '');
  let n = 0;
  while (app.exportText() !== before && n++ < 20) app.undo();
  await tick(30);
  check('Undo takes every step back, byte for byte, and the switch is off again', app.exportText() === before && !!offLine() && offLine()!.getAttribute('aria-checked') === 'false' && !q('#side-body [data-group="vpn"]'), `${n} steps`);
}
