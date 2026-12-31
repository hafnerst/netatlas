// Self-test section "edit-forms": the Edit form of every device type and System purpose (EDIT-UX2): which categories each
// has, in order; a switch for every service it can run and no other; a switch turned on and off again writes nothing; the
// values a device can't use with their Remove; and the equipment form (ports, + Opaque port, Transit, Edit several ports, a
// Component's Kind).
import { type SelfTestContext, tick } from './context';

/** [type, more keys, the categories in order]; a device has two network ports (a VM a virtual NIC, a container an attachment). */
const FORMS: ReadonlyArray<readonly [string, string, string]> = [
  ['router', '', 'ifaces,routing,netservices,policy,nat,config,other'],
  ['switch', '', 'ifaces,routing,netservices,policy,config,other'],
  ['switch', 'layer3: true', 'ifaces,routing,netservices,policy,nat,config,other'],
  ['switch', 'unmanaged: true', 'ifaces,other'],
  ['firewall', '', 'policy,ifaces,routing,netservices,nat,config,other'],
  ['firewall', 'mode: transparent', 'policy,ifaces,routing,netservices,config,other'],
  ['ids_ips', '', 'inspection,ifaces,config,other'],
  ['ids_ips', 'mode: passive', 'inspection,ifaces,config,other'],
  ['vpn_gateway', '', 'vpn,ifaces,routing,netservices,policy,nat,config,other'],
  ['security_gateway', '', 'separation,ifaces,routing,config,other'],
  ['ap', '', 'wireless,ifaces,routing,config,other'],
  ['load_balancer', '', 'load_balancing,ifaces,routing,policy,nat,config,other'],
  ['proxy', '', 'proxy,ifaces,routing,config,other'],
  ['wireless_controller', '', 'wireless_controller,ifaces,routing,config,other'],
  ['modem', '', 'ifaces,other'],
  ['tap', '', 'ifaces,other'],
  ['media_converter', '', 'ifaces,other'],
  ['repeater', '', 'ifaces,other'],
  ['patch_panel', '', 'ifaces,other'],
  ['server', '', 'ifaces,routing,netservices,other'],
  ['storage', '', 'ifaces,routing,netservices,other'],
  ['vm', '', 'guest,ifaces,routing,netservices,other'],
  ['vm', 'layer3: true', 'guest,ifaces,routing,netservices,policy,nat,other'],
  ['container', '', 'guest,ifaces,routing,netservices,other'],
  ['endpoint', '', 'ifaces,routing,netservices,other'],
  ['cloud', '', 'ifaces,other'],
  ['system', '', 'ifaces'],
  ['system', 'purpose: host', 'ifaces,routing,netservices,other'],
  ['system', 'purpose: l2_forwarder', 'ifaces,routing,netservices,other'],
  ['system', 'purpose: l3_forwarder', 'ifaces,routing,netservices,policy,nat,other'],
  ['system', 'purpose: inline', 'ifaces,other'],
  ['system', 'purpose: passive_monitor', 'ifaces,other'],
  ['system', 'purpose: pass_through', 'ifaces,other'],
  ['system', 'purpose: external_network', 'ifaces,other'],
  ...['controller', 'drive', 'actuator', 'sensor', 'detector', 'instrument', 'source', 'power', 'io_module', 'adapter', 'connection_box'].map((t) => [t, '', 'ifaces,routing,netservices,other'] as const),
  ['gnss_receiver', '', 'gnss,ifaces,routing,netservices,other'],
  ['sensor', 'kind: gnss_antenna', 'antenna,ifaces,routing,netservices,other'],
  ['component', 'kind: other, kind_label: Filter wheel', 'ifaces,routing,netservices,other'],
];

const ports = (type: string): string => (type === 'vm' ? 'logical_interfaces: [{id: nic0, type: vnic}]' : type === 'container' ? 'logical_interfaces: [{id: veth0, type: veth}]' : 'interfaces: [{id: eth0}, {id: eth1}]');

const TYPES_YAML = 'netatlas: 1\ntitle: Every form\ndevices:\n' + FORMS.map(([type, more], i) => `  - {id: d${i}, type: ${type}${more ? ', ' + more : ''}, ${ports(type)}}\n`).join('');

const EQUIPMENT_YAML = `netatlas: 1
title: Equipment forms
devices:
  - id: ctl
    type: controller
    interfaces: [{id: eth0, ip: 10.0.0.2/24}, {id: p1, stack: opaque}, {id: p2, stack: opaque}]
  - {id: act, type: actuator, interfaces: [{id: m, stack: opaque}]}
  - {id: part, type: component, kind: other, kind_label: Wheel}
  - id: old
    type: sensor
    protocols: {ospf: {}}
    routes: [{prefix: 0.0.0.0/0, via: 10.0.0.1}]
    policy: {enabled: true, default_action: deny}
    nat_rules: [{id: n1}]
    port_pairs: [{a: a1, b: a2}]
    management: [a1]
    settings: {system.timezone: UTC}
    interfaces: [{id: a1}, {id: a2}]
`;

export async function editForms(ctx: SelfTestContext): Promise<void> {
  const { app, doc, check, q, answerDialog } = ctx;
  const all = (sel: string): HTMLElement[] => Array.from(doc.querySelectorAll(sel)) as HTMLElement[];
  const cats = (): string => all('#side-body .cat-wrap').map((x) => x.getAttribute('data-cat')).join();
  const show = async (id: string): Promise<void> => {
    app.select('device:' + id, true);
    await tick(30);
  };
  const unfold = async (k: string): Promise<void> => {
    const d = q(`#side-body .cat-wrap[data-cat="${k}"] details.cat`) as HTMLDetailsElement | null;
    if (d && !d.open) (d.firstElementChild as HTMLElement).click();
    await tick(20);
  };
  const press = async (sel: string): Promise<void> => {
    (q(sel) as HTMLElement).click();
    await tick(30);
  };

  app.loadText(TYPES_YAML, 'every-form.yaml', 'file');
  app.showTab('edit');
  await tick(60);
  const y0 = app.exportText();
  const wrong: string[] = [];
  const unswitched: string[] = [];
  const stray: string[] = [];
  let simFields = 0;
  let visited = 0;
  let switches = 0;
  for (let i = 0; i < FORMS.length; i++) {
    const [type, more, want] = FORMS[i];
    await show('d' + i);
    visited++;
    const name = `${type}${more ? ' ' + more : ''}`;
    if (cats() !== want) wrong.push(`${name}: ${cats()}`);
    simFields += all('#side-body [data-cat="other"] [data-sim-attr]').length;
    for (const x of all('#side-body [data-sim-attr]')) if (!x.closest('[data-cat="other"]')) stray.push(`${name}: ${x.getAttribute('data-sim-attr')}`);
    // what the rule lists as on or off (model/form-parts.ts, pinned by test/form-parts.test.mjs) against what the form has
    const form = app.mdoc!.deviceForm(i);
    const listed = form.services.on.concat(form.services.off).map((s) => s.id).sort().join();
    const shown = all('#side-body [data-off-rows="services"] [data-off]').map((x) => x.getAttribute('data-off') as string).filter((x) => x !== 'vpn');
    switches += shown.length;
    if (shown.slice().sort().join() !== listed.split(',').filter((x) => x !== 'vpn').join()) unswitched.push(`${name}: ${shown.join()} for ${listed}`);
    if (all('#side-body [data-off-rows] [data-off]').some((x) => !x.querySelector('[role="switch"][aria-checked="false"]'))) unswitched.push(`${name}: an Off line without its switch`);
    if (!form.protocols && q('#side-body [data-off-rows="protocols"]')) unswitched.push(`${name}: offers a routing protocol`);
  }
  check('every device type and System purpose has its categories, in order', visited === FORMS.length && !wrong.length, wrong.join(' | '));
  check('simulation parameters stand in one category of a device form only, never at a port or a service', simFields > FORMS.length && !stray.length, stray.join(' | ') || `${simFields} fields`);
  check('every service a device can run has a switch, no other is listed, and only a router is offered routing protocols', switches > 40 && !unswitched.length, unswitched.join(' | ') || `${switches} switches`);
  check('looking at every form writes nothing', app.exportText() === y0);

  app.loadText(EQUIPMENT_YAML, 'equipment-forms.yaml', 'file');
  app.showTab('edit');
  await tick(60);
  const sum = (k: string): string => (q(`#side-body .cat-wrap[data-cat="${k}"] .fold-sum`) as HTMLElement | null)?.textContent || '';
  await show('act');
  check('a device with opaque ports only has Ports and Simulation & attributes, no Management, Services or Edit several ports', cats() === 'ifaces,other' && sum('ifaces') === '1 opaque' && !q('#side-body [data-command="edit.bulk-ports"]'), `${cats()} · ${sum('ifaces')}`);
  await show('ctl');
  check('Ports counts network and opaque ports apart; Transit says that nothing passes without a group', sum('ifaces') === '1 network · 2 opaque' && sum('opaque-transit') === 'none: nothing passes', `${sum('ifaces')} | ${sum('opaque-transit')}`);
  await unfold('opaque-transit');
  check('Transit keeps its explanation behind the ⓘ', !q('#side-body [data-cat="opaque-transit"] [data-group="opaque-transit"] > p.help') && /only between the ports of one group/.test(q('#side-body [data-cat="opaque-transit"] .cat-pop')?.textContent || ''));
  const e0 = app.exportText();
  await unfold('ifaces');
  await press('#side-body [data-act="add-opaque"]');
  check('+ Opaque port adds one port with no network stack', /id: p3, stack: opaque/.test(app.exportText()) && sum('ifaces') === '1 network · 3 opaque', sum('ifaces'));
  app.undo();
  await tick(30);
  check('… and one Undo takes it back byte for byte', app.exportText() === e0);
  await press('#side-body [data-command="edit.bulk-ports"]');
  await tick(60);
  const offered = all('#modal [data-port]').map((x) => x.getAttribute('data-port')).join();
  check('Edit several ports shows the network ports only', offered === 'eth0', offered);
  await answerDialog('cancel');

  // a switch turned on and off again writes nothing
  await unfold('netservices');
  await press('#side-body [data-off="ptp"] [role="switch"]');
  const on = /ptp/.test(app.exportText());
  await press('#side-body [data-act="remove-service"][data-svc="ptp"]');
  // (the service's badge changes the box, so the positions shown are saved with it: not what is compared)
  const model = (t: string): string => t.split('\nlayout:')[0].trimEnd();
  check('a service turned on is written, and turned off again it is gone', on && model(app.exportText()) === model(e0), app.exportText());

  await show('part');
  const kind = q('#side-body select[data-p$=\'"kind"]\']') as HTMLSelectElement | null;
  check('a Component’s Kind has no “No kind”: it is named by its kind', !!kind && !Array.from(kind.options).some((o) => o.textContent === 'No kind'), kind ? Array.from(kind.options).map((o) => o.textContent).join() : 'no select');

  await show('old');
  const want = app.mdoc!.leftovers(3).map((x) => x.id);
  const rows = all('#side-body [data-cat="unused"] [data-unused]').map((x) => x.getAttribute('data-unused') as string);
  check('every value a device can’t use has a line under “Not used by this device”', want.length >= 6 && rows.join() === want.join(), `${rows.join()} for ${want.join()}`);
  const u0 = app.exportText();
  await unfold('unused');
  await press('#side-body [data-unused="policy"] [data-act="unused-remove"]');
  const gone = !/default_action/.test(app.exportText()) && !q('#side-body [data-unused="policy"]');
  app.undo();
  await tick(30);
  check('its Remove takes the value away, and one Undo brings it back byte for byte', gone && app.exportText() === u0);
}
