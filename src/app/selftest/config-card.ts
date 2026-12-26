// Self-test section "config-card": a device's Configuration card (ui/settings-card.ts) over edge-router. A catalog setting is in
// one of three states (not stated, inherited with its origin, set here); a change writes one model step and Undo takes it back;
// the settings are in stacked groups, a feature is one switch
// with its details only while it is on, an overview names what is on, off and not stated; the search finds a setting in any group; a typed secret that is no reference is refused at its row and nothing is written.
import { type SelfTestContext, tick } from './context';

export async function configCard(ctx: SelfTestContext): Promise<void> {
  const { app, doc, check, q } = ctx;
  const all = (sel: string): HTMLElement[] => Array.from(doc.querySelectorAll(sel)) as HTMLElement[];
  const row = (id: string): HTMLElement | null => q(`#side-body [data-group="config"] .cfg-card [data-cfg-id="${id}"]`);
  const group = (id: string): HTMLDetailsElement | null => q(`#side-body [data-group="config"] .cfg-card [data-cfg-group="${id}"]`) as HTMLDetailsElement | null;
  /** open a group of the card as a person does: a click on its header */
  const openGroup = async (id: string): Promise<void> => {
    const g = group(id);
    if (g && !g.open) (g.querySelector('summary') as HTMLElement).click();
    await tick(10);
  };
  const sw = (id: string): HTMLButtonElement => (row(id) as HTMLElement).querySelector('.cfg-switch') as HTMLButtonElement;
  const caption = (id: string): string => ((row(id) as HTMLElement).querySelector('.cfg-caption') as HTMLElement).textContent || '';
  /** no Reset to press: hidden, or not drawn (a switch row) */
  const noReset = (r: HTMLElement): boolean => Array.from(r.querySelectorAll('.cfg-reset')).every((b) => (b as HTMLElement).hidden);
  const fire = (e: Element, type: string): void => void e.dispatchEvent(new (doc.defaultView as Window & typeof globalThis).Event(type, { bubbles: true }));

  app.select('device:edge1');
  await tick(30);
  // the category starts folded: open it as a person does, so a redraw keeps it open
  const cat = q('#side-body details[data-group="config"]') as HTMLDetailsElement | null;
  if (cat && !cat.open) (cat.querySelector('summary') as HTMLElement).click();
  await tick(20);
  const card = q('#side-body [data-group="config"] .cfg-card');
  const groups = all('#side-body [data-group="config"] .cfg-group').map((g) => g.getAttribute('data-cfg-group')).join();
  check('edge1 (a router) has a Configuration card with its settings in six groups, no Switching', !!card && groups === 'system,access,auth,monitoring,routing,qos', groups);
  await openGroup('access');
  const telnet = row('management.telnet');
  check('telnet is inherited from the Hardening profile: the chip names it, there is nothing to Reset', !!telnet && telnet.getAttribute('data-cfg-state') === 'inherited' && /from profile hardening/.test((telnet.querySelector('.cfg-chip') as HTMLElement).textContent || '') && noReset(telnet), telnet ? (telnet.querySelector('.cfg-chip') as HTMLElement).textContent || '' : 'no row');
  const sshT = row('management.ssh_timeout');
  check('a setting nobody states is "Not stated", and is not defaulted (no value, no Reset)', !!sshT && sshT.getAttribute('data-cfg-state') === 'none' && noReset(sshT), sshT ? sshT.getAttribute('data-cfg-state') || '' : 'no row');
  const note = q('#side-body [data-group="config"] .cfg-card [data-cfg-note]') as HTMLElement | null;
  check('a setting shows what it means; the tab says once that its settings are configuration only, and only a simulated setting carries a badge (R2-11)', !!sshT && !sshT.querySelector('.cfg-badge') && !!note && /^Configuration only/.test(note.textContent || '') && all('#side-body [data-group="config"] .cfg-card .cfg-badge').every((b) => b.textContent === 'simulated') && /Example:/.test((sshT.querySelector('.cfg-label') as HTMLElement).getAttribute('title') || ''), note ? note.textContent || '' : 'no note');
  // every group's header is visible at once, one click away (it replaces the tabs and their select)
  const heads = all('#side-body [data-group="config"] .cfg-group-head');
  check('every group header is shown with its summary, open or not', heads.length === 6 && heads.every((h) => h.getClientRects().length > 0 && !!(h.querySelector('.cfg-group-sum') as HTMLElement).textContent), heads.map((h) => h.textContent).join(' | '));
  // the category's summary, the links to the model-wide sheets, and no picker with nothing to add
  const head = q('#side-body [data-group="config"] > summary');
  check('the Configuration category’s header says how many settings the device sets itself (R2-11), and there is no section index', !!head && /Configuration\s*\d+ set/.test(head.textContent || '') && !q('#side-body .sec-index'), head ? head.textContent || '' : 'no header');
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
  check('the card keeps its open group over the redraw', !!group('access') && group('access')!.open && !group('system')!.open, '');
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
  await openGroup('auth');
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
  const hits = all('#side-body [data-group="config"] .cfg-group [data-cfg-id]').map((x) => x.getAttribute('data-cfg-id'));
  check('the search opens the groups with a match and lists the matches only', hits.indexOf('logging.syslog_servers') >= 0 && hits.indexOf('management.ssh') < 0 && all('#side-body [data-group="config"] .cfg-group').every((g) => (g as HTMLDetailsElement).open), hits.join());
  search.value = '';
  fire(search, 'input');
  await tick(10);

  // features: one switch, its details only while it is on (Hardening states SSH on, SNMP only its version)
  await openGroup('monitoring');
  check('SNMP is not stated: drawn off, and the caption says it is not in the configuration', sw('snmp.enabled').getAttribute('aria-checked') === 'false' && /not in the configuration/.test(caption('snmp.enabled')), caption('snmp.enabled'));
  check('a detail somebody stated is never hidden: the inherited SNMP version shows under it, marked', !!row('snmp.version') && !!(row('snmp.version') as HTMLElement).querySelector('[data-cfg-noeffect]') && !row('snmp.trap_receivers'), '');
  check('a server list alone turns syslog on (implied), with nothing written for it', sw('logging.syslog').getAttribute('aria-checked') === 'true' && /its details are stated/.test(caption('logging.syslog')) && !/syslog: true/.test(app.exportText()), caption('logging.syslog'));
  sw('snmp.enabled').click();
  await tick(30);
  check('turning SNMP on writes only that, and shows its details', /snmp: \{enabled: true\}|snmp:\n\s+enabled: true/.test(app.exportText()) && !!row('snmp.trap_receivers') && (row('snmp.trap_receivers') as HTMLElement).getAttribute('data-cfg-state') === 'none', '');
  app.undo();
  await tick(30);
  check('one Undo turns it back to not stated byte for byte', app.exportText() === before && /not in the configuration/.test(caption('snmp.enabled')), '');
  await openGroup('access');
  sw('management.ssh').click();
  await tick(30);
  const kept = q('#side-body [data-group="config"] [data-cfg-kept="management.ssh"]');
  check('turning an inherited feature off writes false; its details stay, folded and counted', /ssh: false/.test(app.exportText()) && !!kept && !(kept as HTMLDetailsElement).open && /^Off · \d+ details kept$/.test((kept.querySelector('summary') as HTMLElement).textContent || ''), kept ? (kept.querySelector('summary') as HTMLElement).textContent || '' : 'none kept');
  app.undo();
  await tick(30);

  // what is on, off and not in the configuration
  const ov = q('#side-body [data-group="config"] [data-cfg-overview]') as HTMLElement;
  const line = (k: string): string => (ov.querySelector(`dd[data-cfg-ov="${k}"]`) as HTMLElement).textContent || '';
  check('the overview names SSH as on, Telnet as off and SNMP as not in the configuration', /SSH/.test(line('on')) && /Telnet/.test(line('off')) && /SNMP/.test(line('none')) && !/Telnet/.test(line('none')), `${line('on')} | ${line('off')} | ${line('none')}`);
  check('the overview shows no secret reference', !/vault:|env:/.test(ov.textContent || ''), '');
  (ov.querySelector('[data-cfg-goto="security.proxy_arp"]') as HTMLElement).click();
  await tick(20);
  check('a name in it opens the group and focuses the switch: the default of every port, inherited from Hardening (it was hidden on the device card)', group('routing')!.open && doc.activeElement === sw('security.proxy_arp') && /from profile hardening/.test((row('security.proxy_arp') as HTMLElement).textContent || ''), doc.activeElement ? doc.activeElement.outerHTML.slice(0, 80) : '');
}

export async function configCardPort(ctx: SelfTestContext): Promise<void> {
  const { app, doc, check, q } = ctx;
  const all = (sel: string): HTMLElement[] => Array.from(doc.querySelectorAll(sel)) as HTMLElement[];
  app.select('iface:edge1:Gi0/0');
  await tick(40);
  const card = q('#side-body [data-iface="Gi0/0"] .cfg-card');
  check('a port of edge1 has its own Configuration card, with its port profiles (WAN port)', !!card && all('#side-body [data-iface="Gi0/0"] .cfg-profiles[data-cfg-profiles="port"] [data-cfg-profile]').map((x) => x.getAttribute('data-cfg-profile')).join() === 'wan-port', '');
  const secHead = q('#side-body [data-iface="Gi0/0"] .cfg-card [data-cfg-group="routing"] > summary');
  if (secHead) secHead.click();
  await tick(10);
  const urpf = q('#side-body [data-iface="Gi0/0"] .cfg-card [data-cfg-id="security.urpf"]');
  check('the port\'s uRPF is inherited from its port profile, and the chip says so', !!urpf && urpf.getAttribute('data-cfg-state') === 'inherited' && /from port profile wan-port/.test((urpf.querySelector('.cfg-chip') as HTMLElement).textContent || ''), urpf ? (urpf.querySelector('.cfg-chip') as HTMLElement).textContent || '' : 'no row');
  await stpPortSettings(ctx);
}

// (part of configCardPort) A switch port's spanning-tree cost and priority: under More… of its Switching group while spanning tree is on.
async function stpPortSettings(ctx: SelfTestContext): Promise<void> {
  const { app, doc, check, q } = ctx;
  app.loadText(`netatlas: 1
title: stp card
devices:
  - {id: sw1, type: switch, settings: {l2: {stp_mode: rstp}}, interfaces: [{id: p1, vlans: 10, settings: {l2: {stp_cost: 2000}}}, {id: p2, vlans: 10}]}
`, 'stp-card.yaml', 'file');
  await tick(40);
  const row = (port: string, id: string): HTMLElement | null => q(`#side-body [data-iface="${port}"] .cfg-card [data-cfg-group="switching"] [data-cfg-id="${id}"]`);
  const at: string[] = [];
  for (const p of ['p1', 'p2']) {
    app.select('iface:sw1:' + p);
    await tick(40);
    for (const id of ['l2.stp_cost', 'l2.stp_port_priority']) {
      const r = row(p, id);
      at.push(`${p} ${id} ${r ? (r.closest('.cfg-more') ? 'more' : 'shown') : 'missing'}`);
    }
  }
  check('a switch port offers its STP path cost and port priority under More…', at.length === 4 && at.every((x) => / more$/.test(x)), at.join(', '));
  app.select('iface:sw1:p2');
  await tick(40);
  const input = row('p2', 'l2.stp_port_priority')?.querySelector('input') as HTMLInputElement | null;
  if (input) {
    input.value = '64';
    input.dispatchEvent(new (doc.defaultView as Window & typeof globalThis).Event('change', { bubbles: true }));
    await tick(40);
  }
  check('the priority typed there is written to the port', /stp_port_priority: 64/.test(app.exportText()), input ? '' : 'no input');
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

// The Configuration of the other managed network devices: a VPN gateway and a load balancer have the firewall's groups, the
// access point, IDS/IPS and Security gateway the management ones; an IDS/IPS has a port's settings on its management
// interface only; a server has none; Coverage lists them.
export async function configTypes(ctx: SelfTestContext): Promise<void> {
  const { app, doc, check, q } = ctx;
  const all = (sel: string): HTMLElement[] => Array.from(doc.querySelectorAll(sel)) as HTMLElement[];
  app.loadText(`netatlas: 1
title: config types
devices:
  - {id: vpn1, type: vpn_gateway, interfaces: [{id: e0, ip: 10.0.0.1/24}]}
  - {id: lb1, type: load_balancer, interfaces: [{id: e0, ip: 10.0.0.2/24}]}
  - {id: ap1, type: ap, interfaces: [{id: e0, ip: 10.0.0.3/24}]}
  - id: ids1
    type: ids_ips
    mode: inline
    port_pairs: [{a: e0, b: e1}]
    management: [mgmt0]
    interfaces: [{id: e0}, {id: e1}, {id: mgmt0, ip: 10.0.0.4/24}]
  - {id: sg1, type: security_gateway, management: [mgmt0], interfaces: [{id: mgmt0, ip: 10.0.0.5/24}]}
  - {id: srv1, type: server, interfaces: [{id: e0, ip: 10.0.0.6/24}]}
`, 'config-types.yaml', 'file');
  await tick(40);
  const groupsOf = async (dev: string): Promise<string> => {
    app.select(`device:${dev}`);
    await tick(40);
    const cat = q('#side-body details[data-group="config"]') as HTMLDetailsElement | null;
    if (cat && !cat.open) (cat.querySelector('summary') as HTMLElement).click();
    await tick(20);
    return all('#side-body [data-group="config"] .cfg-group').map((g) => g.getAttribute('data-cfg-group')).join();
  };
  for (const dev of ['vpn1', 'lb1']) {
    const g = await groupsOf(dev);
    check(`${dev} has a Configuration category with the management and routing groups, no Switching`, g === 'system,access,auth,monitoring,routing', g);
  }
  for (const dev of ['ap1', 'ids1', 'sg1']) {
    const g = await groupsOf(dev);
    check(`${dev} has a Configuration category with the management groups only`, g === 'system,access,auth,monitoring', g);
  }
  await groupsOf('srv1');
  check('a server has no Configuration category', !q('#side-body [data-group="config"]'), '');
  app.select('iface:ids1:e0');
  await tick(40);
  check('an inspected port of an IDS/IPS has no configuration card', !q('#side-body [data-iface="e0"] .cfg-card'), '');
  app.select('iface:ids1:mgmt0');
  await tick(40);
  check('its management interface has one', !!q('#side-body [data-iface="mgmt0"] .cfg-card'), '');
  app.openProfiles('coverage');
  await tick(40);
  const rows = all('[data-cov-row]').map((r) => r.getAttribute('data-cov-row')).join();
  check('Coverage lists each of them and not the server', rows === 'vpn1,lb1,ap1,ids1,sg1', rows);
}
