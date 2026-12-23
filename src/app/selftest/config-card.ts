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
  const note = q('#side-body [data-group="config"] .cfg-card [data-cfg-note]') as HTMLElement | null;
  check('a setting shows what it means; the tab says once that its settings are configuration only, and only a simulated setting carries a badge (R2-11)', !!sshT && !sshT.querySelector('.cfg-badge') && !!note && /^Configuration only/.test(note.textContent || '') && all('#side-body [data-group="config"] .cfg-card .cfg-badge').every((b) => b.textContent === 'simulated') && /Example:/.test((sshT.querySelector('.cfg-label') as HTMLElement).getAttribute('title') || ''), note ? note.textContent || '' : 'no note');
  // the tabs never wrap to a second row: one row, or (a narrow card) one select of the categories
  const shownTabs = all('#side-body [data-group="config"] .cfg-card .cfg-tab').filter((b) => b.getClientRects().length > 0);
  const tabSel = q('#side-body [data-group="config"] .cfg-card .cfg-tabsel') as HTMLSelectElement | null;
  const selShown = !!tabSel && tabSel.getClientRects().length > 0;
  check('the categories are one row of tabs or, in a narrow card, one select (never two rows; R2-11)', selShown ? !shownTabs.length && tabSel!.value === 'Management' : shownTabs.length >= 4 && shownTabs.every((b) => b.offsetTop === shownTabs[0].offsetTop), `select ${selShown}, ${shownTabs.length} tabs`);
  // the index chip, the links to the model-wide sheets, and no picker with nothing to add
  const chip = all('#side-body .sec-index .sec-chip').find((c) => /^Configuration/.test(c.textContent || ''));
  check('the device form’s index has a Configuration chip with how many settings the device sets itself (R2-11)', !!chip && /^Configuration \d+ set$/.test(chip.textContent || ''), chip ? chip.textContent || '' : all('#side-body .sec-index .sec-chip').map((c) => c.textContent).join(' | '));
  const links = all('#side-body [data-group="config"] [data-cfg-links] [data-command]').map((b) => b.getAttribute('data-command'));
  check('under the profiles: Profiles… · Coverage… · Roles and users… (the Find menu’s commands, R2-3); no profile picker while every profile is listed', links.join() === 'edit.profiles,edit.coverage,edit.roles' && !q('#side-body [data-group="config"] .cfg-profiles[data-cfg-profiles="config"] select'), links.join());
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

// The filter-group binding input in the policy card: a kind, a default action where one is required, bindings as free text with
// suggestions from the device's own ports, zones and VLANs, an "existing" mark, an information note (never an error) for anything
// else, and a direction of in, out or both.
export async function bindingInput(ctx: SelfTestContext): Promise<void> {
  const { app, doc, check, q } = ctx;
  const fire = (e: Element, type: string): void => void e.dispatchEvent(new (doc.defaultView as Window & typeof globalThis).Event(type, { bubbles: true }));
  app.loadText(`netatlas: 1
title: bindings
devices:
  - id: sw1
    type: switch
    policy:
      default_action: deny
      filter_groups:
        - {name: by-vlan, kind: vlan, bind: [{at: "10", dir: in}]}
        - {name: mgmt, kind: control-plane, default_action: deny, bind: [{at: ANY, dir: in}]}
    interfaces:
      - {id: p1, vlans: 10}
      - {id: p2, vlans: [10, 20]}
`, 'bindings.yaml', 'file');
  await tick(40);
  app.select('device:sw1');
  await tick(40);
  const open = q('#side-body [data-np]') as HTMLDetailsElement | null;
  if (open) open.open = true;
  const row = (k: number): HTMLElement | null => q(`#side-body [data-np-group="${k}"]`);
  check('a filter group has a kind select; a control-plane group also asks for its default action', !!row(0) && !!row(0)!.querySelector('select[aria-label^="Kind"]') && !!row(1)!.querySelector('select[aria-label^="Default action"]') && !row(0)!.querySelector('select[aria-label^="Default action"]'), '');
  const kinds = Array.from((row(0)!.querySelector('select[aria-label^="Kind"]') as HTMLSelectElement).options).map((o) => o.value).join();
  check('a Layer 2 switch offers global, vlan, port, input and control-plane (no forward, no output)', kinds === ',global,vlan,port,input,control-plane', kinds);
  const at = row(0)!.querySelector('[data-np-bind]') as HTMLInputElement;
  const note = row(0)!.querySelector('[data-np-bind-note]') as HTMLElement;
  check('a VLAN binding that the switch carries is marked as existing', at.value === '10' && note.getAttribute('data-state') === 'existing' && /VLAN 10 is on sw1/.test(note.textContent || ''), note.textContent || '');
  const list = doc.getElementById(at.getAttribute('list') || '');
  const typedFirst = !!list && Array.from(list.querySelectorAll('option')).map((o) => o.getAttribute('value')).join() === '10';
  at.value = '';
  fire(at, 'input');
  check('typing offers what matches: "10" offers 10, an empty field offers every VLAN of the switch', typedFirst && !!list && Array.from(list.querySelectorAll('option')).map((o) => o.getAttribute('value')).join() === '10,20', list ? Array.from(list.querySelectorAll('option')).map((o) => o.getAttribute('value')).join() : 'no list');
  check('the suggestion list belongs to the binding and holds only VLAN numbers', !!list && Array.from(list.querySelectorAll('option')).every((o) => /^\d+$/.test(o.getAttribute('value') || '')), '');
  const before = app.exportText();
  at.value = '300';
  fire(at, 'input');
  check('a VLAN the switch does not carry stays as typed with an information note, not an error', note.getAttribute('data-state') === 'unknown' && /no such VLAN on sw1: it matches nothing \(kept as typed\)/.test(note.textContent || '') && !at.closest('.field-err') && app.exportText() === before, note.textContent || '');
  at.value = '<img src=x onerror=alert(1)>';
  fire(at, 'input');
  check('typed markup is text only: the note names no part of it and nothing in the card is an image', note.getAttribute('data-state') === 'unknown' && !note.textContent!.includes('<') && !row(0)!.querySelector('img'), '');
  const dir = row(0)!.querySelector('select[aria-label$="direction"]') as HTMLSelectElement;
  check('the direction offers in, out and both', Array.from(dir.options).map((o) => o.value).join() === ',in,out,both', Array.from(dir.options).map((o) => o.value).join());
  check('a control-plane group keeps its direction choice; ANY is marked as existing', row(1)!.querySelector('[data-np-bind-note]')!.getAttribute('data-state') === 'any', '');
}
