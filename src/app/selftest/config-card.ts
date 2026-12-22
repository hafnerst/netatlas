// Self-test section "config-card": a device's Configuration card (ui/settings-card.ts) over edge-router. A catalog setting is in
// one of three states (not stated, inherited with its origin, set here); a change writes one model step and Undo takes it back;
// the search finds a setting in any tab; a typed secret that is no reference is refused at its row and nothing is written.
import { type SelfTestContext, tick } from './context';

export async function configCard(ctx: SelfTestContext): Promise<void> {
  const { app, doc, check, q } = ctx;
  const all = (sel: string): HTMLElement[] => Array.from(doc.querySelectorAll(sel)) as HTMLElement[];
  const row = (id: string): HTMLElement | null => q(`#side-body .cfg-card [data-cfg-id="${id}"]`);
  const tab = (name: string): HTMLElement | null => q(`#side-body .cfg-card [data-cfg-tab="${name}"]`);
  const fire = (e: Element, type: string): void => void e.dispatchEvent(new (doc.defaultView as Window & typeof globalThis).Event(type, { bubbles: true }));

  app.select('device:edge1');
  await tick(30);
  const card = q('#side-body .cfg-card');
  check('edge1 (a router) has a Configuration card with tabs', !!card && all('#side-body .cfg-tab').length >= 4, `${all('#side-body .cfg-tab').length} tabs`);
  tab('Management')!.click();
  await tick(10);
  const telnet = row('management.telnet');
  check('a setting nobody states is "Not stated", and is not defaulted (no value, no Reset)', !!telnet && telnet.getAttribute('data-cfg-state') === 'none' && (telnet.querySelector('.cfg-reset') as HTMLElement).hidden, telnet ? telnet.getAttribute('data-cfg-state') || '' : 'no row');
  check('a setting shows what it means, whether the simulation uses it', !!telnet && /configuration only|simulated/.test(telnet.textContent || '') && /Example:/.test((telnet.querySelector('.cfg-label') as HTMLElement).getAttribute('title') || ''), '');

  const before = app.exportText();
  const sel = telnet!.querySelector('select') as HTMLSelectElement;
  sel.value = 'off';
  fire(sel, 'change');
  await tick(30);
  const after = app.exportText();
  const t2 = row('management.telnet');
  check('choosing off writes telnet: false on the device, one change; the row is "Set here" with a Reset', after !== before && /telnet: false/.test(after) && !!t2 && t2.getAttribute('data-cfg-state') === 'here' && !(t2.querySelector('.cfg-reset') as HTMLElement).hidden, t2 ? t2.getAttribute('data-cfg-state') || '' : 'no row');
  check('the card keeps its tab over the redraw', !!tab('Management') && tab('Management')!.getAttribute('aria-selected') === 'true', '');
  app.undo();
  await tick(30);
  check('one Undo takes it back byte for byte', app.exportText() === before, '');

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
  const search = q('#side-body .cfg-search') as HTMLInputElement;
  search.value = 'syslog';
  fire(search, 'input');
  await tick(10);
  check('the search counts matches per tab and lists them in the open tab', !!tab('Time & logging') && /\(\d+\)/.test(tab('Time & logging')!.textContent || ''), tab('Time & logging') ? tab('Time & logging')!.textContent || '' : 'no tab');
}
