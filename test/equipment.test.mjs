// Equipment types and signal / power interconnects (model/device-types.ts, model/capabilities.ts,
// model/power-signal.ts, the interconnects section of validation/validate.ts): every type and kind
// validates, unknown values name the closest type, equipment is a host that is normal without any IP
// port, its rows follow the control hierarchy, and an interconnect's class decides its roles, its
// warnings, its transit and whether illustrative data moves on it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model, validate } from './helpers.mjs';

const DT = load('model/device-types.js');
const Cap = load('model/capabilities.js');
const Reg = load('model/service-registry.js');
const IC = load('model/interconnect.js');
const PS = load('model/power-signal.js');
const Checks = load('analysis/checks.js');
const Failure = load('analysis/failure.js');
const S = load('analysis/sim/simulation.js');
const { defaultTier } = load('layout/input.js');

const EQUIPMENT = ['controller', 'drive', 'actuator', 'sensor', 'detector', 'instrument', 'source', 'power', 'io_module', 'adapter', 'connection_box', 'component', 'gnss_receiver'];

const one = (type, extra = '') => `netatlas: 1\ndevices:\n  - id: d1\n    type: ${type}\n${extra}    interfaces: [{id: x1, stack: opaque}]\n`;
const warningsOf = (text) => validate.loadModel(text).warnings.map((w) => w.message);
const errorsOf = (text) => validate.loadModel(text).errors.map((e) => e.message);

test('the thirteen equipment types: registry, group, icon ids, every kind validates', () => {
  assert.deepEqual(DT.EQUIPMENT_TYPE_IDS, EQUIPMENT);
  assert.deepEqual(
    DT.TYPE_GROUPS.map((g) => g.id),
    ['network', 'security', 'compute', 'equipment', 'general'],
  );
  for (const t of DT.DEVICE_TYPES) assert.ok(DT.TYPE_GROUPS.some((g) => g.id === t.group), `${t.id} is in a picker group`);
  const icons = new Set();
  let starred = 0;
  for (const id of EQUIPMENT) {
    const def = DT.typeDef(id);
    assert.equal(def.group, 'equipment', id);
    assert.equal(def.behaviour, 'equipment', id);
    assert.ok(DT.isEquipmentType(id), id);
    assert.equal(def.icon, 'eq_' + id);
    assert.ok(!icons.has(def.icon));
    icons.add(def.icon);
    assert.equal(def.kinds[def.kinds.length - 1].id, 'other', `${id} ends with Other`);
    for (const k of def.kinds) {
      if (k.icon) {
        assert.equal(k.icon, `eq_${id}_${k.id}`);
        assert.ok(!icons.has(k.icon));
        icons.add(k.icon);
        starred++;
      }
      const extra = k.id === 'other' ? '    kind: other\n    kind_label: Something\n' : `    kind: ${k.id}\n`;
      assert.deepEqual(errorsOf(one(id, extra)), [], `${id} / ${k.id}`);
      assert.deepEqual(warningsOf(one(id, extra)), [], `${id} / ${k.id}: no warning for a device with opaque ports only`);
    }
  }
  assert.equal(starred, 41);
  // no network type changed its group's meaning: the equipment types are only these
  assert.deepEqual(DT.DEVICE_TYPES.filter((t) => t.group === 'equipment').map((t) => t.id), EQUIPMENT);
  // display names and labels in sentences
  assert.equal(DT.deviceTypeLabel('io_module'), 'I/O module');
  assert.equal(DT.deviceTypeLine({ type: 'drive', kind: 'frequency_inverter' }), 'Drive · Frequency inverter (VFD)');
  assert.equal(DT.deviceTypeLine({ type: 'controller', kind: 'embedded' }), 'Controller · Single-board computer');
  assert.equal(DT.deviceTypeLine({ type: 'component', kind: 'other', kindLabel: 'Filter wheel' }), 'Component · Filter wheel');
});

test('a Component is named by its kind: kind other with kind_label is required', () => {
  assert.ok(errorsOf(one('component')).some((m) => /a Component is named by its kind: write kind: other and its kind_label/.test(m)));
  assert.ok(errorsOf(one('component', '    kind: other\n')).some((m) => /kind "other" needs its name/.test(m)));
  assert.ok(errorsOf(one('component', '    kind: motor\n')).some((m) => /"motor" is not a kind of Component/.test(m)));
  assert.deepEqual(errorsOf(one('component', '    kind: other\n    kind_label: Filter wheel\n')), []);
});

test('an unknown kind suggests the close one; an unknown type names the closest type and kind', () => {
  assert.ok(errorsOf(one('actuator', '    kind: linear_stag\n')).some((m) => /"linear_stag" is not a kind of Actuator — did you mean "linear_stage"\?/.test(m)));
  const typeError = (t) => errorsOf(one(t)).find((m) => /unknown device type/.test(m)) || '';
  const cases = [
    ['motor_driver', /did you mean "drive"\?/],
    ['stepper_driver', /did you mean "drive" \(kind: stepper\)\?/],
    ['stage', /did you mean "actuator" \(kind: linear_stage\)\?/],
    ['translation_stage', /"actuator" \(kind: linear_stage\)/],
    ['Translation stage', /"actuator" \(kind: linear_stage\)/],
    ['plc', /did you mean "controller" \(kind: plc\)\?/],
    ['psu', /"power" \(kind: power_supply\)/],
    ['power_supply', /"power" \(kind: power_supply\)/],
    ['daq', /did you mean "controller" \(kind: daq\) or "io_module"\?/],
    ['oscilloscope', /"instrument" \(kind: oscilloscope\)/],
    ['scope', /"instrument" \(kind: oscilloscope\)/],
    ['breakout', /"connection_box" \(kind: breakout\)/],
    ['junction_box', /"connection_box" \(kind: junction\)/],
    ['camera', /"detector" \(kind: camera\) or "endpoint" \(kind: camera\)/],
  ];
  for (const [t, re] of cases) assert.match(typeError(t), re, t);
  // a misspelt type still gets its spelling suggestion
  assert.match(typeError('sensr'), /did you mean "sensor"\?/);
  // the endpoint's PLC and HMI kinds stay valid
  assert.deepEqual(errorsOf('netatlas: 1\ndevices:\n  - {id: p, type: endpoint, kind: plc}\n  - {id: h, type: endpoint, kind: hmi}\n'), []);
});

test('capabilities: equipment is a host on the IP side, with opaque transit; services as for storage (a GNSS receiver also serves NTP and its own function)', () => {
  const order = Reg.SERVICES.map((s) => s.id);
  const byRegistry = (a, b) => order.indexOf(a) - order.indexOf(b);
  for (const type of EQUIPMENT) {
    const c = Cap.capabilities({ type });
    assert.equal(c.host, true, type);
    assert.equal(c.ipStack, true, type);
    assert.equal(c.routingTable, true, `${type}: its default gateway`);
    assert.equal(c.l3Forward || c.l2Forward || c.routingProtocols || c.l2Transit, false, `${type} forwards nothing`);
    assert.equal(c.serviceHost, true, type);
    assert.equal(c.networkServices, false, `${type} runs no DHCP or DNS`);
    assert.equal(c.opaqueTransit, true, type);
    assert.equal(c.testTraffic, false, type);
    assert.equal(Cap.deviceRoutingRole({ type }), 'host');
    const ok = Reg.eligibleServices({ type }).map((s) => s.id);
    assert.deepEqual(ok, Reg.eligibleServices({ type: 'storage' }).map((s) => s.id).filter((s) => s !== 'storage').concat(type === 'gnss_receiver' ? ['ntp', 'gnss'] : []).sort(byRegistry), type);
  }
  // a service it may not run says who may, the equipment types as one entry
  const dhcp = Reg.serviceDef('dhcp');
  assert.match(Reg.serviceEligibility(dhcp, { type: 'controller' }), /^DHCP server runs on /);
  const mqtt = Reg.serviceDef('mqtt_broker');
  assert.doesNotMatch(Reg.serviceEligibility(mqtt, { type: 'sensor' }), /Controller, Drive/);
  // an instrument with a network port: an address, a gateway, an application; no forwarding
  const m = model(`netatlas: 1
devices:
  - id: scope
    type: instrument
    kind: oscilloscope
    services: {applications: [{id: scpi, name: SCPI, profile: tcp_server, port: 5025}]}
    interfaces: [{id: lan, ip: 192.0.2.50/24}, {id: usb, stack: opaque}]
    routes: [{prefix: 0.0.0.0/0, via: 192.0.2.1}]
  - {id: dev, type: endpoint, interfaces: [{id: eth0, ip: 192.0.2.10/24}]}
links:
  - {id: l1, a: "scope:lan", b: "dev:eth0"}
`);
  assert.equal(m.devices[0].type, 'instrument');
});

/** a small lab: a PC on Ethernet, a motion controller, a drive and a stage, a limit switch, a supply through a breakout box */
const LAB = `netatlas: 1
devices:
  - {id: pc, type: endpoint, kind: pc, interfaces: [{id: eth0, ip: 192.0.2.10/24}, {id: usb0, stack: opaque}]}
  - id: mc
    type: controller
    kind: motion
    interfaces: [{id: eth0, ip: 192.0.2.20/24}, {id: step1, stack: opaque}, {id: pwr, stack: opaque}, {id: lim1, stack: opaque}, {id: trig, stack: opaque}]
  - {id: drv1, type: drive, kind: stepper, interfaces: [{id: step, stack: opaque}, {id: mot, stack: opaque}, {id: pwr, stack: opaque}]}
  - {id: stage, type: actuator, kind: linear_stage, interfaces: [{id: mot, stack: opaque}]}
  - {id: lim, type: sensor, kind: limit_switch, interfaces: [{id: out, stack: opaque}]}
  - {id: psu, type: power, kind: power_supply, interfaces: [{id: out, stack: opaque}]}
  - id: box
    type: connection_box
    kind: breakout
    interfaces: [{id: in, stack: opaque}, {id: o1, stack: opaque}, {id: o2, stack: opaque}]
    opaque_transit: [{ports: [in, o1, o2]}]
  - {id: scope, type: instrument, kind: oscilloscope, interfaces: [{id: usb, stack: opaque}, {id: ch1, stack: opaque}]}
  - {id: laser, type: source, kind: laser, interfaces: [{id: trig, stack: opaque}]}
  - {id: wheel, type: component, kind: other, kind_label: Filter wheel}
links:
  - {id: l1, a: "pc:eth0", b: "mc:eth0"}
interconnects:
  - id: usb1
    topology: point_to_point
    technology: {name: USB}
    access: controller_target
    endpoints: [{port: "pc:usb0", role: controller}, {port: "scope:usb", role: target}]
  - id: stepdir
    class: signal
    topology: point_to_point
    technology: {name: Step/Dir}
    endpoints: [{port: "mc:step1", data: send}, {port: "drv1:step", data: receive}]
  - id: phases
    class: signal
    topology: point_to_point
    technology: {name: Motor phases}
    endpoints: [{port: "drv1:mot", data: send}, {port: "stage:mot", data: receive}]
  - id: limit
    class: signal
    topology: point_to_point
    technology: {name: 24 V digital}
    endpoints: [{port: "lim:out", data: send}, {port: "mc:lim1", data: receive}]
  - id: trigger
    class: signal
    topology: shared
    technology: {name: TTL trigger}
    endpoints: [{port: "mc:trig", data: send}, {port: "laser:trig", data: receive}, {port: "scope:ch1", role: monitor}]
  - id: p24
    class: power
    topology: point_to_point
    technology: {name: 24 V DC}
    endpoints: [{port: "psu:out", role: supply}, {port: "box:in", role: load}]
  - id: p24a
    class: power
    topology: point_to_point
    technology: {name: 24 V DC}
    endpoints: [{port: "box:o1", role: supply}, {port: "mc:pwr", role: load}]
  - id: p24b
    class: power
    topology: point_to_point
    technology: {name: 24 V DC}
    endpoints: [{port: "box:o2", role: supply}, {port: "drv1:pwr", role: load}]
`;

test('a device with opaque ports only is normal: no warning, no design finding, no single point, Send test says why', () => {
  const r = validate.loadModel(LAB);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, []);
  const m = r.model;
  const eq = new Set(m.devices.filter((d) => DT.isEquipmentType(d.type)).map((d) => d.id));
  assert.equal(eq.size, 9);
  const named = (refs) => refs.some((x) => eq.has(String(x).replace(/^device:/, '').split(':')[0]));
  // (the controller's one network port is the only IP-side fact about equipment here)
  const findings = Checks.runChecks(m).filter((f) => f.refs.some((x) => /^device:(?!pc$|mc$)/.test(x)));
  assert.deepEqual(findings, []);
  // single points: the IP side's (the cable between the PC and the controller), and the supply and the box that feed the rest
  const spofs = Failure.singlePointsOfFailure(m);
  for (const s of spofs) for (const g of s.isolated) assert.ok(!g.some((d) => eq.has(d) && d !== 'mc'), JSON.stringify(s));
  const fed = ['drv1', 'mc'];
  assert.deepEqual(spofs.filter((s) => named([s.ref]) && s.ref !== 'device:mc').map((s) => [s.ref, s.powerless]).sort(), [['device:box', fed], ['device:psu', ['box', ...fed]]]);
  // an outage of the supply takes down what it feeds, of another opaque-only device only itself
  assert.deepEqual(Failure.summarize(m, Failure.simulate(m, ['device:psu'])).devices.map((d) => `${d.ref} ${d.state}`).sort(), ['device:box down', 'device:drv1 down', 'device:mc down', 'device:pc degraded', 'device:psu down']);
  assert.deepEqual(Failure.summarize(m, Failure.simulate(m, ['device:stage'])).devices.map((d) => d.ref), ['device:stage']);
  // Send test lists it with its reason
  const sim = new S.Simulation(m);
  const src = sim.testSources().find((x) => x.id === 'stage');
  assert.equal(src.ok, false);
  assert.equal(src.short, 'Non-IP ports only');
  assert.match(src.reason, /only non-IP ports/);
  // a device without any port at all keeps its reason
  assert.equal(sim.testSources().find((x) => x.id === 'wheel').short, 'No interfaces');
});

test('rows: equipment below the hosts, by the control hierarchy; a role or tier still decides', () => {
  const host = defaultTier('server');
  assert.equal(defaultTier('controller'), 7);
  for (const t of ['drive', 'io_module', 'instrument', 'power', 'adapter', 'connection_box', 'component']) assert.equal(defaultTier(t), 8, t);
  for (const t of ['actuator', 'sensor', 'detector', 'source']) assert.equal(defaultTier(t), 9, t);
  assert.ok(host < defaultTier('controller'));
  assert.equal(defaultTier('controller', { role: 'core' }), 3);
  // the network types keep their rows
  assert.deepEqual(['cloud', 'router', 'firewall', 'switch', 'ap', 'server', 'endpoint', 'system'].map((t) => defaultTier(t)), [0, 1, 2, 4, 5, 6, 6, 4]);
});

const IC_BASE = (ics) => `netatlas: 1
devices:
  - {id: a, type: controller, interfaces: [{id: p1, stack: opaque}, {id: p2, stack: opaque}, {id: p3, stack: opaque}]}
  - {id: b, type: drive, interfaces: [{id: p1, stack: opaque}, {id: p2, stack: opaque}, {id: p3, stack: opaque}]}
  - {id: c, type: instrument, interfaces: [{id: p1, stack: opaque}, {id: p2, stack: opaque}]}
interconnects:
${ics}`;
const ic = (cls, eps, more = '', topology = 'point_to_point') => `  - id: i1\n${cls ? `    class: ${cls}\n` : ''}    topology: ${topology}\n    technology: {name: T}\n${more}    endpoints: [${eps}]\n`;

test('class: data by default; signal and power have their own roles; anything else is an error', () => {
  assert.equal(model(IC_BASE(ic('', '{port: "a:p1"}, {port: "b:p1"}'))).interconnects[0].class, 'data');
  assert.equal(model(IC_BASE(ic('data', '{port: "a:p1"}, {port: "b:p1"}'))).interconnects[0].class, 'data');
  assert.match(errorsOf(IC_BASE(ic('sgnal', '{port: "a:p1"}, {port: "b:p1"}'))).join('\n'), /"sgnal" is not an interconnect class — did you mean "signal"\?/);
  // access, protocol and traffic are data's
  for (const cls of ['signal', 'power']) {
    const eps = cls === 'power' ? '{port: "a:p1", role: supply}, {port: "b:p1", role: load}' : '{port: "a:p1", data: send}, {port: "b:p1", data: receive}';
    const errs = errorsOf(IC_BASE(ic(cls, eps, '    access: peer\n    protocol: {name: SCPI}\n    traffic: [{initiator: "a:p1", to: "b:p1", interval: 1s}]\n'))).join('\n');
    for (const k of ['access', 'protocol', 'traffic']) assert.match(errs, new RegExp(`a ${cls} interconnect has no ${k}`), `${cls}: ${k}`);
    assert.deepEqual(errorsOf(IC_BASE(ic(cls, eps))), [], cls);
  }
  // power: role required, supply or load, no data direction
  let errs = errorsOf(IC_BASE(ic('power', '{port: "a:p1"}, {port: "b:p1", role: load}'))).join('\n');
  assert.match(errs, /missing required key "role": on a power interconnect each endpoint is the supply or a load/);
  errs = errorsOf(IC_BASE(ic('power', '{port: "a:p1", role: peer}, {port: "b:p1", role: load, data: receive}'))).join('\n');
  assert.match(errs, /"peer" is not a role on a power interconnect: use supply or load/);
  assert.match(errs, /a power interconnect has no data direction/);
  // signal: peer (default) or monitor; a monitor only receives
  errs = errorsOf(IC_BASE(ic('signal', '{port: "a:p1", role: supply}, {port: "b:p1", role: monitor, data: send}'))).join('\n');
  assert.match(errs, /"supply" is not a role on a signal interconnect: use peer \(the default\) or monitor/);
  assert.match(errs, /a monitor only receives/);
  // data: a power role is not one of its roles
  assert.match(errorsOf(IC_BASE(ic('', '{port: "a:p1", role: supply}, {port: "b:p1"}'))).join('\n'), /"supply" is a role on a power interconnect \(class: power\)/);
  // a parsed attachment: a power role sets its direction (the supply sends), a signal's data is kept
  const pm = model(IC_BASE(ic('power', '{port: "a:p1", role: supply}, {port: "b:p1", role: load}')));
  assert.deepEqual(pm.interconnects[0].endpoints.map((e) => [e.role, e.data]), [['supply', 'send'], ['load', 'receive']]);
  const sm = model(IC_BASE(ic('signal', '{port: "a:p1", data: send}, {port: "b:p1"}, {port: "c:p1", role: monitor}', '', 'shared')));
  assert.deepEqual(sm.interconnects[0].endpoints.map((e) => [e.role, e.data]), [['peer', 'send'], ['peer', 'both'], ['monitor', 'receive']]);
  assert.deepEqual(IC.CLASS_ROLES.power, ['supply', 'load']);
});

test('class warnings: a signal without output or input, power without supply or load; two supplies are fine', () => {
  const w = (cls, eps, topology) => warningsOf(IC_BASE(ic(cls, eps, '', topology))).join('\n');
  assert.match(w('signal', '{port: "a:p1", data: receive}, {port: "b:p1", data: receive}'), /signal "i1" has no output/);
  assert.match(w('signal', '{port: "a:p1", data: send}, {port: "c:p1", role: monitor}'), /signal "i1" has no input other than a monitor/);
  assert.equal(w('signal', '{port: "a:p1", data: send}, {port: "b:p1", data: receive}, {port: "c:p1", role: monitor}', 'shared'), '');
  assert.equal(w('signal', '{port: "a:p1"}, {port: "b:p1"}'), '');
  assert.match(w('power', '{port: "a:p1", role: load}, {port: "b:p1", role: load}'), /power line "i1" has no supply/);
  assert.match(w('power', '{port: "a:p1", role: supply}, {port: "b:p1", role: supply}'), /power line "i1" has no load/);
  // (the data rules are data's: no "no data can move" on a signal or power line)
  assert.doesNotMatch(w('power', '{port: "a:p1", role: supply}, {port: "b:p1", role: supply}'), /no data can move/);
  // a load fed by two supplies (redundant supplies): no warning, and both power it
  const two = IC_BASE(`  - id: s1
    class: power
    topology: point_to_point
    technology: {name: 24 V DC}
    endpoints: [{port: "a:p1", role: supply}, {port: "c:p1", role: load}]
  - id: s2
    class: power
    topology: point_to_point
    technology: {name: 24 V DC}
    endpoints: [{port: "b:p1", role: supply}, {port: "c:p2", role: load}]
`);
  assert.deepEqual(warningsOf(two), []);
  assert.deepEqual(PS.powerSources(model(two).index, 'c'), ['a', 'b']);
});

test('transit by class: a group passes on one class; a signal or power group may change technology, a data group may not', () => {
  const tr = (cls1, tech1, cls2, tech2) => `netatlas: 1
devices:
  - {id: s, type: power, interfaces: [{id: o, stack: opaque}]}
  - id: box
    type: connection_box
    interfaces: [{id: in, stack: opaque}, {id: out, stack: opaque}]
    opaque_transit: [{ports: [in, out]}]
  - {id: l, type: drive, interfaces: [{id: i, stack: opaque}]}
interconnects:
  - {id: x1, class: ${cls1}, topology: point_to_point, technology: {name: ${tech1}}, endpoints: [{port: "s:o"${cls1 === 'power' ? ', role: supply' : ''}}, {port: "box:in"${cls1 === 'power' ? ', role: load' : ''}}]}
  - {id: x2, class: ${cls2}, topology: point_to_point, technology: {name: ${tech2}}, endpoints: [{port: "box:out"${cls2 === 'power' ? ', role: supply' : ''}}, {port: "l:i"${cls2 === 'power' ? ', role: load' : ''}}]}
`;
  assert.match(errorsOf(tr('power', '24 V DC', 'signal', '24 V DC')).join('\n'), /transit group of "box" joins signal and power interconnects: a transit group passes on one class only/);
  assert.match(errorsOf(tr('data', 'RS-485', 'signal', 'TTL')).join('\n'), /joins data and signal interconnects/);
  assert.deepEqual(errorsOf(tr('power', '230 V AC', 'power', '24 V DC')), []);
  assert.deepEqual(errorsOf(tr('signal', 'D-sub', 'signal', 'Terminals')), []);
  assert.match(errorsOf(tr('data', 'RS-485', 'data', 'CAN')).join('\n'), /joins interconnects of different technologies/);
  // opaque_transit is allowed on every equipment type, never on a server
  for (const t of EQUIPMENT) assert.equal(Cap.capabilities({ type: t }).opaqueTransit, true);
  assert.match(errorsOf('netatlas: 1\ndevices:\n  - {id: s, type: server, interfaces: [{id: a, stack: opaque}, {id: b, stack: opaque}], opaque_transit: [{ports: [a, b]}]}\n').join('\n'), /opaque_transit is for a System .* or an equipment device/);
});

test('signals and power never carry illustrative data', () => {
  const m = model(LAB);
  // the route search refuses a signal's or a power line's port as a data source
  assert.match(IC.opaqueRoute(m.index, 'mc:step1', 'drv1:step', 'mc:step1'), /mc:step1 is on stepdir, a signal interconnect: only data interconnects move illustrative data/);
  assert.match(IC.opaqueRoute(m.index, 'psu:out', 'box:in', 'psu:out'), /a power interconnect/);
  // the data interconnect still moves its data
  assert.ok(Array.isArray(IC.opaqueRoute(m.index, 'pc:usb0', 'scope:usb', 'pc:usb0')));
  // the simulation's entries list only data interconnects as Non-IP data
  const entries = S.protocolEntriesOf(m).filter((e) => e.id === 'opaque');
  assert.deepEqual(entries.map((e) => e.uses), [1], 'one data interconnect: usb1');
  const noData = model(LAB.replace(/  - id: usb1\n(    .*\n)+?(?=  - id: stepdir)/, ''));
  assert.equal(noData.interconnects.length, 7);
  assert.deepEqual(S.protocolEntriesOf(noData).filter((e) => e.id === 'opaque'), []);
});

test('derived facts: Powered by through a breakout, Supplies, signal inputs, outputs and monitors', () => {
  const m = model(LAB);
  const ix = m.index;
  const pb = PS.poweredBy(ix, 'mc');
  assert.deepEqual(pb, [{ port: 'pwr', ic: 'p24a', technology: '24 V DC', ends: [{ device: 'psu', port: 'out', ic: 'p24', via: ['box'] }] }]);
  assert.deepEqual(PS.powerSources(ix, 'drv1'), ['psu']);
  assert.deepEqual(PS.powerLoads(ix, 'psu'), ['drv1', 'mc']);
  assert.deepEqual(PS.suppliesOf(ix, 'psu')[0].ends.map((e) => [e.device, e.via]), [['drv1', ['box']], ['mc', ['box']]]);
  // the breakout box itself: fed by the supply, feeding its two loads directly
  assert.deepEqual(PS.powerSources(ix, 'box'), ['psu']);
  assert.deepEqual(PS.powerLoads(ix, 'box'), ['drv1', 'mc']);
  assert.deepEqual(PS.poweredBy(ix, 'stage'), []);
  // signals
  const mc = PS.signalsOf(ix, 'mc');
  assert.deepEqual(mc.inputs.map((f) => [f.port, f.ends.map((e) => e.device)]), [['lim1', ['lim']]]);
  assert.deepEqual(mc.outputs.map((f) => [f.port, f.technology, f.ends.map((e) => e.device), f.monitors.map((e) => e.device)]), [
    ['step1', 'Step/Dir', ['drv1'], []],
    ['trig', 'TTL trigger', ['laser'], ['scope']],
  ]);
  const scope = PS.signalsOf(ix, 'scope');
  assert.deepEqual(scope.monitors.map((f) => [f.port, f.ends.map((e) => e.device)]), [['ch1', ['mc']]]);
  assert.deepEqual(scope.inputs, []);
  assert.deepEqual(PS.signalsOf(ix, 'drv1').outputs.map((f) => f.ends.map((e) => e.device)), [['stage']]);
});

test('derived facts: Powered by through a PDU chain; a loop of PDUs ends', () => {
  // mains -> ups -> pdu1 -> pdu2 -> load, and pdu2 feeding pdu1 back (a loop): the walk ends, the mains is found
  const pdu = (id) => `  - id: ${id}\n    type: power\n    kind: pdu\n    interfaces: [{id: in, stack: opaque}, {id: o1, stack: opaque}, {id: o2, stack: opaque}, {id: back, stack: opaque}]\n    opaque_transit: [{ports: [in, o1, o2, back]}]\n`;
  const line = (id, s, l) => `  - {id: ${id}, class: power, topology: point_to_point, technology: {name: 230 V AC}, endpoints: [{port: "${s}", role: supply}, {port: "${l}", role: load}]}\n`;
  const text = `netatlas: 1
devices:
  - {id: mains, type: power, kind: other, kind_label: Mains, interfaces: [{id: out, stack: opaque}]}
  - id: ups
    type: power
    kind: ups
    interfaces: [{id: in, stack: opaque}, {id: out, stack: opaque}]
    opaque_transit: [{ports: [in, out]}]
${pdu('pdu1')}${pdu('pdu2')}  - {id: srv, type: instrument, interfaces: [{id: psu, stack: opaque}]}
interconnects:
${line('m1', 'mains:out', 'ups:in')}${line('u1', 'ups:out', 'pdu1:in')}${line('d1', 'pdu1:o1', 'pdu2:in')}${line('d2', 'pdu2:o1', 'srv:psu')}${line('loop', 'pdu2:o2', 'pdu1:back')}`;
  const m = model(text);
  const pb = PS.poweredBy(m.index, 'srv');
  assert.deepEqual(pb[0].ends, [{ device: 'mains', port: 'out', ic: 'm1', via: ['pdu2', 'pdu1', 'ups'] }]);
  assert.deepEqual(PS.powerLoads(m.index, 'mains'), ['srv']);
  // every device's facts are computed without running away
  for (const d of m.devices) {
    PS.poweredBy(m.index, d.id);
    PS.suppliesOf(m.index, d.id);
  }
  // a pass-through device with nothing feeding it is named itself
  const alone = model(`netatlas: 1
devices:
  - id: box
    type: connection_box
    interfaces: [{id: in, stack: opaque}, {id: out, stack: opaque}]
    opaque_transit: [{ports: [in, out]}]
  - {id: l, type: sensor, interfaces: [{id: p, stack: opaque}]}
interconnects:
${line('x', 'box:out', 'l:p')}`);
  assert.deepEqual(PS.powerSources(alone.index, 'l'), ['box']);
});

test('an adapter or an I/O module converts data between technologies: USB → GPIB is one data path; a System still converts nothing', () => {
  const gpib = (type, extra = '') => `netatlas: 1
devices:
  - {id: pc, type: endpoint, interfaces: [{id: usb0, stack: opaque}]}
  - id: gp
    type: ${type}
${extra}    interfaces: [{id: usb, stack: opaque}, {id: gpib, stack: opaque}]
    opaque_transit: [{ports: [usb, gpib]}]
  - {id: dmm, type: instrument, kind: multimeter, interfaces: [{id: gpib, stack: opaque}]}
interconnects:
  - {id: u1, topology: point_to_point, technology: {name: USB}, endpoints: [{port: "pc:usb0"}, {port: "gp:usb"}]}
  - {id: g1, topology: point_to_point, technology: {name: GPIB}, endpoints: [{port: "gp:gpib"}, {port: "dmm:gpib"}]}
`;
  for (const [type, extra] of [['adapter', '    kind: usb_gpib\n'], ['adapter', ''], ['io_module', '    kind: fieldbus_coupler\n'], ['io_module', '    kind: remote_io\n']]) {
    assert.deepEqual(errorsOf(gpib(type, extra)), [], `${type} ${extra.trim()}`);
    assert.equal(Cap.capabilities({ type }).opaqueConvert, true);
  }
  for (const [type, extra] of [['system', '    purpose: host\n'], ['connection_box', ''], ['controller', ''], ['power', '']]) {
    assert.match(errorsOf(gpib(type, extra)).join('\n'), /transit group of "gp" joins interconnects of different technologies \(GPIB, USB\): a transit group converts nothing/, type);
    assert.equal(Cap.capabilities({ type, purpose: 'host' }).opaqueConvert, false, type);
  }
  // the route crosses the adapter and names the conversion on the hop after it
  const m = model(gpib('adapter', '    kind: usb_gpib\n'));
  const route = IC.opaqueRoute(m.index, 'pc:usb0', 'dmm:gpib', 'pc:usb0');
  assert.ok(Array.isArray(route), String(route));
  assert.deepEqual(route.map((h) => [h.ic.id, h.via || '', h.convert || '']), [['u1', '', ''], ['g1', 'gp', 'USB → GPIB']]);
  assert.equal(IC.conversionText({ technology: { name: 'CAN' } }, { technology: { name: 'can' } }), '');
  // in the simulation: illustrative data from the PC reaches the instrument, and the hop says what converted
  const s = new S.Simulation(m);
  s.runTo(2000);
  const a = s.actOpaque({ initiator: 'pc:usb0', from: 'pc:usb0', to: ['dmm:gpib'], count: 1, interval: 1000, size: 64 });
  s.runTo(s.now + 1100);
  assert.deepEqual(a.opaque.deliveries.map((d) => [d.to, d.ok, d.why, d.path]), [['dmm:gpib', true, 'delivered along the modelled connection', 'pc:usb0 → gp:usb → dmm:gpib']]);
  const hop = s.engine.flights.filter((f) => f.protocol === 'opaque').map((f) => f.illustrative).find((x) => x && /Illustrative data on g1/.test(x.title));
  assert.ok(hop, 'a flight on g1');
  assert.match(hop.rows.find((r) => r[0] === 'This hop')[1], /after crossing gp's transit \(USB → GPIB\)/);
});

// ---- Powered by / Supplies / signals stay linear in the model (it-security EQUIPMENT F1) ----

// The walk as first written (one breadth-first walk per port, PR #164's semantics), kept here as the reference
// the graph-based derivation must agree with: the far ends a port reaches, as "device:port@ic" (sorted).
function referenceEnds(m, device, port, cls, far, onward) {
  const att = new Map();
  for (const ic of m.interconnects) for (const a of ic.endpoints) att.set(`${a.device}:${a.port}`, { ic, a });
  const start = att.get(`${device}:${port}`);
  const out = new Set();
  const seen = new Set([`${device}:${port}`]);
  let layer = [start];
  while (layer.length) {
    const next = [];
    for (const st of layer)
      for (const b of st.ic.endpoints) {
        const k = `${b.device}:${b.port}`;
        if (b === st.a || !far(b) || seen.has(k)) continue;
        seen.add(k);
        const g = m.index.devices.get(b.device).opaqueTransit.find((t) => t.ports.includes(b.port));
        const on = g ? g.ports.filter((p) => p !== b.port).map((p) => att.get(`${b.device}:${p}`)).filter((x) => x && x.ic.class === cls && onward(x.a)) : [];
        if (!on.length) {
          if (b.device !== device) out.add(`${k}@${st.ic.id}`);
          continue;
        }
        for (const x of on) {
          const xk = `${x.a.device}:${x.a.port}`;
          if (seen.has(xk)) continue;
          seen.add(xk);
          next.push(x);
        }
      }
    layer = next;
  }
  return Array.from(out).sort();
}
const isOut = (a) => a.role !== 'monitor' && a.data !== 'receive';
const isIn = (a) => a.role !== 'monitor' && a.data !== 'send';
const endsText = (f) => f.ends.map((e) => `${e.device}:${e.port}@${e.ic}`).sort();

/** Small random webs of pass-through devices (with loops), each device's facts against the reference walk. */
test('Powered by, Supplies and signals agree with the per-port walk on random webs with loops', () => {
  let seed = 7;
  const rnd = (n) => ((seed = (seed * 1103515245 + 12345) % 2147483648), (seed >>> 16) % n);
  let compared = 0;
  let reached = 0;
  for (let run = 0; run < 40; run++) {
    const cls = run % 2 ? 'signal' : 'power';
    const devs = [];
    let y = 'netatlas: 1\ndevices:\n';
    for (let i = 0; i < 8; i++) {
      const n = 2 + rnd(4);
      const ports = Array.from({ length: n }, (_, j) => `p${j}`);
      devs.push({ id: `d${i}`, ports });
      const grp = rnd(3) ? `    opaque_transit: [{ports: [${ports.slice(0, 2 + rnd(n - 1)).join(', ')}]}]\n` : '';
      y += `  - id: d${i}\n    type: ${grp ? 'connection_box' : 'sensor'}\n    interfaces: [${ports.map((p) => `{id: ${p}, stack: opaque}`).join(', ')}]\n${grp}`;
    }
    const free = devs.flatMap((d) => d.ports.map((p) => `${d.id}:${p}`));
    for (let i = free.length - 1; i > 0; i--) {
      const j = rnd(i + 1);
      [free[i], free[j]] = [free[j], free[i]];
    }
    y += 'interconnects:\n';
    let ic = 0;
    while (free.length >= 2) {
      const eps = free.splice(0, Math.min(free.length, 2 + rnd(3)));
      const attr = () => (cls === 'power' ? `role: ${rnd(2) ? 'supply' : 'load'}` : rnd(6) ? `data: ${rnd(2) ? 'send' : 'receive'}` : 'role: monitor');
      y += `  - {id: i${ic++}, class: ${cls}, topology: ${eps.length > 2 ? 'shared' : 'point_to_point'}, technology: {name: T}, endpoints: [${eps.map((k) => `{port: "${k}", ${attr()}}`).join(', ')}]}\n`;
    }
    const m = model(y);
    for (const d of devs) {
      const own = (role) => m.interconnects.flatMap((i) => i.endpoints.filter((a) => a.device === d.id && role(a)).map((a) => a.port)).sort();
      if (cls === 'power') {
        const pb = PS.poweredBy(m.index, d.id);
        assert.deepEqual(pb.map((f) => f.port), own((a) => a.role === 'load'));
        for (const f of pb) assert.deepEqual(endsText(f), referenceEnds(m, d.id, f.port, 'power', (a) => a.role === 'supply', (a) => a.role === 'load'), `run ${run} ${d.id}:${f.port}\n${y}`);
        for (const f of PS.suppliesOf(m.index, d.id)) assert.deepEqual(endsText(f), referenceEnds(m, d.id, f.port, 'power', (a) => a.role === 'load', (a) => a.role === 'supply'), `run ${run} ${d.id}:${f.port}`);
        compared += pb.length;
        reached += pb.reduce((n, f) => n + f.ends.filter((e) => e.via.length).length, 0);
      } else {
        const s = PS.signalsOf(m.index, d.id);
        for (const f of s.inputs) assert.deepEqual(endsText(f), referenceEnds(m, d.id, f.port, 'signal', isOut, isIn), `run ${run} in ${d.id}:${f.port}\n${y}`);
        for (const f of s.outputs) {
          assert.deepEqual(endsText(f), referenceEnds(m, d.id, f.port, 'signal', isIn, isOut), `run ${run} out ${d.id}:${f.port}\n${y}`);
          assert.deepEqual(endsText({ ends: f.monitors }), referenceEnds(m, d.id, f.port, 'signal', (a) => a.role === 'monitor', isOut), `run ${run} mon ${d.id}:${f.port}`);
        }
        for (const f of s.monitors) assert.deepEqual(endsText(f), referenceEnds(m, d.id, f.port, 'signal', isOut, isIn), `run ${run} probe ${d.id}:${f.port}`);
        compared += s.inputs.length + s.outputs.length;
        reached += s.inputs.reduce((n, f) => n + f.ends.filter((e) => e.via.length).length, 0);
      }
      // every via is a chain of pass-through devices that exist
      for (const f of [...PS.poweredBy(m.index, d.id), ...PS.signalsOf(m.index, d.id).inputs]) for (const e of f.ends) for (const v of e.via) assert.ok(m.index.devices.get(v).opaqueTransit.length, v);
    }
  }
  assert.ok(compared > 100 && reached > 20, `compared ${compared} ports, ${reached} far ends through a transit`);
});

/**
 * A web at the model limits (40 PDUs × 480 ports in one transit group each, on shared buses of 64 endpoints,
 * with a leaf supply and load on every bus; ~20,000 ports, 1.5 MiB): one device's panel counts the work it
 * does, not the time. The work grows with the model, not with ports × model (it was minutes, F1).
 */
function pduWeb(D, P, cls) {
  let y = 'netatlas: 1\ndevices:\n';
  const ports = Array.from({ length: P }, (_, j) => 'p' + j);
  for (let i = 0; i < D; i++) y += `  - id: d${i}\n    type: power\n    kind: pdu\n    interfaces: [${ports.map((p) => `{id: ${p}, stack: opaque}`).join(', ')}]\n    opaque_transit: [{ports: [${ports.join(', ')}]}]\n`;
  const total = D * P;
  const buses = Math.ceil(total / 62);
  for (let b = 0; b < buses; b++) y += `  - {id: leaf${b}, type: sensor, interfaces: [{id: q0, stack: opaque}, {id: q1, stack: opaque}]}\n`;
  const attr = (j) => (cls === 'power' ? `role: ${j % 2 ? 'load' : 'supply'}` : `data: ${j % 2 ? 'receive' : 'send'}`);
  y += 'interconnects:\n';
  for (let b = 0; b < buses; b++) {
    y += `  - id: b${b}\n    class: ${cls}\n    topology: shared\n    technology: {name: "24 V DC"}\n    endpoints:\n`;
    for (let k = b * 62; k < Math.min(total, (b + 1) * 62); k++) y += `      - {port: "d${Math.floor(k / P)}:p${k % P}", ${attr(k % P)}}\n`;
    y += `      - {port: "leaf${b}:q0", ${attr(0)}}\n      - {port: "leaf${b}:q1", ${attr(1)}}\n`;
  }
  return y;
}

test('one device\'s power and signal facts cost work linear in the model, at the model limits', () => {
  const perEndpoint = {};
  for (const [D, P] of [[10, 100], [40, 480]])
    for (const cls of ['power', 'signal']) {
      const text = pduWeb(D, P, cls);
      const m = model(text);
      const eps = m.interconnects.reduce((n, i) => n + i.endpoints.length, 0);
      PS.powerSignalWork.steps = 0;
      const dev = `d${D - 1}`;
      const pb = PS.poweredBy(m.index, dev);
      PS.suppliesOf(m.index, dev);
      const sig = PS.signalsOf(m.index, dev);
      const first = PS.powerSignalWork.steps;
      // the graphs are built once per model: another device's panel only reads them
      PS.powerSignalWork.steps = 0;
      PS.poweredBy(m.index, 'd0');
      PS.suppliesOf(m.index, 'd0');
      PS.signalsOf(m.index, 'd0');
      const again = PS.powerSignalWork.steps;
      perEndpoint[`${cls} ${D}x${P}`] = first / eps;
      assert.ok(first <= 30 * eps, `${cls} ${D}x${P}: ${first} steps for ${eps} endpoints`);
      assert.ok(again <= P * PS.MAX_ENDS * (2 * PS.MAX_VIA + 4), `${cls} ${D}x${P}: ${again} steps for the second device`);
      // the lists are bounded and say so: every supply / output of the web reaches this port
      const feeds = cls === 'power' ? pb : sig.inputs;
      assert.equal(feeds.length, P / 2);
      for (const f of feeds) {
        assert.equal(f.ends.length, D * P > 2000 ? PS.MAX_ENDS : f.ends.length);
        assert.ok(f.ends.every((e) => /^leaf\d+$/.test(e.device)), 'only the leaves pass nothing on');
      }
      if (D * P > 2000) assert.ok(feeds.every((f) => f.more === true));
    }
  // linear: the work per endpoint does not grow with the model (×10 the size)
  for (const cls of ['power', 'signal']) assert.ok(perEndpoint[`${cls} 40x480`] <= 1.5 * perEndpoint[`${cls} 10x100`], JSON.stringify(perEndpoint));
});

test('a long chain names the nearest pass-through devices and says there are more', () => {
  const N = 20;
  let y = 'netatlas: 1\ndevices:\n  - {id: src, type: power, interfaces: [{id: o, stack: opaque}]}\n  - {id: l, type: drive, interfaces: [{id: i, stack: opaque}]}\n';
  for (let i = 0; i < N; i++) y += `  - {id: b${i}, type: connection_box, interfaces: [{id: in, stack: opaque}, {id: out, stack: opaque}], opaque_transit: [{ports: [in, out]}]}\n`;
  y += 'interconnects:\n';
  const line = (id, s, l) => `  - {id: ${id}, class: power, topology: point_to_point, technology: {name: 24 V DC}, endpoints: [{port: "${s}", role: supply}, {port: "${l}", role: load}]}\n`;
  y += line('c0', 'src:o', 'b0:in');
  for (let i = 1; i < N; i++) y += line(`c${i}`, `b${i - 1}:out`, `b${i}:in`);
  y += line('cl', `b${N - 1}:out`, 'l:i');
  const m = model(y);
  const [e] = PS.poweredBy(m.index, 'l')[0].ends;
  assert.equal(e.device, 'src');
  assert.deepEqual(e.via, Array.from({ length: PS.MAX_VIA }, (_, k) => `b${N - 1 - k}`));
  assert.equal(e.viaMore, true);
  const [d] = PS.suppliesOf(m.index, 'src')[0].ends;
  assert.deepEqual([d.device, d.via[0], d.viaMore], ['l', 'b0', true]);
});
