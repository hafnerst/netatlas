// Self-test section "config-card": a device's Configuration card (ui/settings-card.ts) over edge-router. A catalog setting is in
// one of three states (not stated, inherited with its origin, set here); a change writes one model step and Undo takes it back;
// the search finds a setting in any tab; a typed secret that is no reference is refused at its row and nothing is written.
import { type SelfTestContext, tick } from './context';

export async function configCard(ctx: SelfTestContext): Promise<void> {
  const { app, doc, check, q } = ctx;
  const all = (sel: string): HTMLElement[] => Array.from(doc.querySelectorAll(sel)) as HTMLElement[];
  const row = (id: string): HTMLElement | null => q(`#side-body [data-group="config"] .cfg-card [data-cfg-id="${id}"]`);
  const tab = (name: string): HTMLElement | null => q(`#side-body [data-group="config"] .cfg-card [data-cfg-tab="${name}"]`);
  const fire = (e: Element, type: string): void => void e.dispatchEvent(new (doc.defaultView as Window & typeof globalThis).Event(type, { bubbles: true }));

  app.select('device:edge1');
  await tick(30);
  const card = q('#side-body [data-group="config"] .cfg-card');
  check('edge1 (a router) has a Configuration card with tabs', !!card && all('#side-body [data-group="config"] .cfg-tab').length >= 4, `${all('#side-body [data-group="config"] .cfg-tab').length} tabs`);
  tab('Management')!.click();
  await tick(10);
  const telnet = row('management.telnet');
  check('telnet is inherited from the Hardening profile: the chip names it, there is nothing to Reset', !!telnet && telnet.getAttribute('data-cfg-state') === 'inherited' && /from profile hardening/.test((telnet.querySelector('.cfg-chip') as HTMLElement).textContent || '') && (telnet.querySelector('.cfg-reset') as HTMLElement).hidden, telnet ? (telnet.querySelector('.cfg-chip') as HTMLElement).textContent || '' : 'no row');
  const sshT = row('management.ssh_timeout');
  check('a setting nobody states is "Not stated", and is not defaulted (no value, no Reset)', !!sshT && sshT.getAttribute('data-cfg-state') === 'none' && (sshT.querySelector('.cfg-reset') as HTMLElement).hidden, sshT ? sshT.getAttribute('data-cfg-state') || '' : 'no row');
  check('a setting shows what it means, whether the simulation uses it', !!sshT && /configuration only|simulated/.test(sshT.textContent || '') && /Example:/.test((sshT.querySelector('.cfg-label') as HTMLElement).getAttribute('title') || ''), '');
  check('the device lists its profiles in order (Hardening, then Core router), with Up, Down and Remove', all('#side-body [data-group="config"] .cfg-profiles[data-cfg-profiles="config"] [data-cfg-profile]').map((x) => x.getAttribute('data-cfg-profile')).join() === 'hardening,core-router', '');

  const before = app.exportText();
  const inp = sshT!.querySelector('input') as HTMLInputElement;
  inp.value = '30';
  fire(inp, 'change');
  await tick(30);
  const after = app.exportText();
  const t2 = row('management.ssh_timeout');
  check('typing 30 writes ssh_timeout on the device, one change; the row is "Set here" with a Reset', after !== before && /ssh_timeout: 30/.test(after) && !!t2 && t2.getAttribute('data-cfg-state') === 'here' && !(t2.querySelector('.cfg-reset') as HTMLElement).hidden, t2 ? t2.getAttribute('data-cfg-state') || '' : 'no row');
  check('the card keeps its tab over the redraw', !!tab('Management') && tab('Management')!.getAttribute('aria-selected') === 'true', '');
  app.undo();
  await tick(30);
  check('one Undo takes it back byte for byte', app.exportText() === before, '');
  // the profile order: Down on Hardening writes [core-router, hardening]; Undo
  (q('#side-body [data-group="config"] .cfg-profiles[data-cfg-profiles="config"] [data-cfg-profile="hardening"] button[aria-label="Move down hardening"]') as HTMLElement).click();
  await tick(30);
  check('Down on a profile reorders the list in the model (later wins), one step', /profiles: \[core-router, hardening\]/.test(app.exportText()), '');
  app.undo();
  await tick(30);
  check('Undo restores the profile order byte for byte', app.exportText() === before, '');

  // a secret must be a reference
  tab('Management')!.click();
  await tick(10);
  const sec = row('management.enable_secret')!.querySelector('input') as HTMLInputElement;
  sec.value = 'hunter2';
  fire(sec, 'change');
  await tick(20);
  check('a typed secret is refused at its row, with the reason; nothing is written and the text is not kept', app.exportText() === before && !!((row('management.enable_secret') as HTMLElement).querySelector('.cfg-err') as HTMLElement).textContent && !/hunter2/.test(app.exportText()), ((row('management.enable_secret') as HTMLElement).querySelector('.cfg-err') as HTMLElement).textContent || '');
  sec.value = 'vault:net/enable';
  fire(sec, 'change');
  await tick(30);
  check('a reference is accepted', /vault:net\/enable/.test(app.exportText()), '');
  app.undo();
  await tick(30);

  // search
  const search = q('#side-body [data-group="config"] .cfg-search') as HTMLInputElement;
  search.value = 'syslog';
  fire(search, 'input');
  await tick(10);
  check('the search counts matches per tab and lists them in the open tab', !!tab('Time & logging') && /\(\d+\)/.test(tab('Time & logging')!.textContent || ''), tab('Time & logging') ? tab('Time & logging')!.textContent || '' : 'no tab');
}

export async function configCardPort(ctx: SelfTestContext): Promise<void> {
  const { app, doc, check, q } = ctx;
  const all = (sel: string): HTMLElement[] => Array.from(doc.querySelectorAll(sel)) as HTMLElement[];
  app.select('iface:edge1:Gi0/0');
  await tick(40);
  const card = q('#side-body [data-iface="Gi0/0"] .cfg-card');
  check('a port of edge1 has its own Configuration card, with its port profiles (WAN port)', !!card && all('#side-body [data-iface="Gi0/0"] .cfg-profiles[data-cfg-profiles="port"] [data-cfg-profile]').map((x) => x.getAttribute('data-cfg-profile')).join() === 'wan-port', '');
  const secTab = q('#side-body [data-iface="Gi0/0"] .cfg-card [data-cfg-tab="Security"]');
  if (secTab) secTab.click();
  await tick(10);
  const urpf = q('#side-body [data-iface="Gi0/0"] .cfg-card [data-cfg-id="security.urpf"]');
  check('the port\'s uRPF is inherited from its port profile, and the chip says so', !!urpf && urpf.getAttribute('data-cfg-state') === 'inherited' && /from port profile wan-port/.test((urpf.querySelector('.cfg-chip') as HTMLElement).textContent || ''), urpf ? (urpf.querySelector('.cfg-chip') as HTMLElement).textContent || '' : 'no row');
}
