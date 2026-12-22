// The communication matrix evaluated by the one policy engine (analysis/policy.ts): each evaluated field and action
// decided alike by the static check (Trace path, the communication check) and the simulation — pair tests — and what is
// not evaluated (DENY_REDIRECT, an empty matching field, a policy not stated) passed and marked in the simulation,
// indeterminate statically, never skipped. Also the NAT rows (analysis/nat.ts) for both sides, the validation of the
// rulesets and the converter of the earlier forms (model/ruleset-migrate.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model, validate } from './helpers.mjs';

const C = load('analysis/communication.js');
const S = load('analysis/sim/simulation.js');
const T = load('analysis/trace.js');
const D = load('editor/document.js');

/** A complete row: every field written (overrides in `f`). */
const ROW = (f = {}) => {
  const r = { id: 'cm-1', 's-host': 'ANY', 's-ip': 'ANY', 's-port': 'ANY', 'd-host': 'srv', 'd-ip': '10.0.2.10/32', 'd-port': '"443"', 'p-type': 'TCP', dir: 'UNI', action: 'ACCEPT', ingress: 'ANY', egress: 'ANY', description: 'x', 'filter-group': 'all', source: 'test', ...f };
  return '      - {' + Object.entries(r).filter(([, v]) => v !== null).map(([k, v]) => `${k}: ${v === '' ? '""' : v}`).join(', ') + '}';
};

/** pc – fw – srv; fw's policy (`pol`: written into policy:) and rows. */
const NET = (rows, pol = 'enabled: true, default_action: deny, filter_groups: [{name: all, bind: [{at: ANY, dir: in}]}]', fwExtra = '') => `netatlas: 1
title: pairs
devices:
  - {id: pc, type: endpoint, interfaces: [{id: eth0, ip: 10.0.1.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.1.1}]}
  - id: fw
    type: firewall
    interfaces: [{id: in, ip: 10.0.1.1/24}, {id: out, ip: 10.0.2.1/24}]
${fwExtra}${pol === null ? '' : `    policy: {${pol}}\n`}${rows.length ? '    communication_matrix:\n' + rows.join('\n') + '\n' : ''}  - {id: srv, type: server, interfaces: [{id: eth0, ip: 10.0.2.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.2.1}], simulation: {listening: "tcp/443, tcp/22, udp/53"}}
links:
  - {id: l1, a: "pc:eth0", b: "fw:in"}
  - {id: l2, a: "fw:out", b: "srv:eth0"}
`;

/** The static policy layer's verdict and the simulation's test from `from` to `to`. */
const pair = (text, kind = 'tcp', port = 443, from = 'pc', to = 'srv') => {
  const m = model(text);
  const svc = kind === 'icmp' ? 'icmp' : `${kind}/${port}`;
  const layer = C.checkCommunication(m, { from, to, service: svc }).layers.find((l) => l.id === 'policy');
  const s = new S.Simulation(m);
  s.runTo(3000);
  const t = s.sendTest({ from, to: to === 'srv' ? '10.0.2.10' : to === 'pc' ? '10.0.1.10' : to, kind, port });
  s.runTo(s.now + 8000);
  return { verdict: layer.verdict, text: layer.text, detail: layer.detail.join(' | '), ok: t.ok, result: t.result, s, t };
};
const fwEv = (s, what) => s.events().filter((e) => e.device === 'fw' && e.what === what);

test('pairs: addresses and ports — a matching row permits in both, a missing match falls to the default in both', () => {
  let p = pair(NET([ROW()]));
  assert.deepEqual([p.verdict, p.ok], ['satisfied', true], p.text + ' / ' + p.result);
  p = pair(NET([ROW({ 'd-ip': '10.0.3.0/24' })]));
  assert.deepEqual([p.verdict, p.ok], ['violated', false], p.text);
  assert.match(p.text, /no row decides \(its default action, deny\)/);
  // a port list and a range
  assert.deepEqual(['pair', pair(NET([ROW({ 'd-port': '"80,443"' })]))].slice(1).map((x) => [x.verdict, x.ok])[0], ['satisfied', true]);
  const r = pair(NET([ROW({ 'd-port': '1000-2000' })]));
  assert.deepEqual([r.verdict, r.ok], ['violated', false]);
  // a host prefix (host bits) matches its network
  const hb = pair(NET([ROW({ 'd-ip': '10.0.2.99/24' })]));
  assert.deepEqual([hb.verdict, hb.ok], ['satisfied', true]);
});

test('pairs: the source port — statically undecided (the client chooses it), the simulation decides it per packet', () => {
  const p = pair(NET([ROW({ 's-port': '1024-65535' })]));
  assert.equal(p.verdict, 'indeterminate');
  assert.match(p.text, /source port/);
  assert.equal(p.ok, true, p.result);
  const low = pair(NET([ROW({ 's-port': '1-1023' })]));
  assert.equal(low.verdict, 'indeterminate');
  assert.equal(low.ok, false, 'no client port below 1024: the row does not match, the default denies');
});

test('pairs: protocols — ICMP with its type (a trace’s is an echo request), IPV4 for every protocol of IPv4', () => {
  const icmp = (t) => ROW({ 'p-type': 'ICMP', 's-port': null, 'd-port': null, 'p-option-type': t, 'p-option-code': 'ANY' });
  let p = pair(NET([icmp('8')]), 'icmp');
  assert.deepEqual([p.verdict, p.ok], ['satisfied', true], p.text + ' / ' + p.result);
  p = pair(NET([icmp('0')]), 'icmp');
  assert.deepEqual([p.verdict, p.ok], ['violated', false]);
  const v4 = ROW({ 'p-type': 'IPV4', 's-port': null, 'd-port': null });
  for (const [k, port] of [['tcp', 22], ['udp', 53], ['icmp', 0]]) {
    const x = pair(NET([v4]), k, port);
    assert.deepEqual([x.verdict, x.ok], ['satisfied', true], `${k}: ${x.text} / ${x.result}`);
  }
  // TCP to 443 matches no UDP row
  const u = pair(NET([ROW({ 'p-type': 'UDP' })]));
  assert.deepEqual([u.verdict, u.ok], ['violated', false]);
});

test('pairs: ingress, egress (an interface or a zone) and the filter group’s binding', () => {
  const zones = 'enabled: true, default_action: deny, zones: [{name: inside, interfaces: [in]}], filter_groups: [{name: all, bind: [{at: ANY, dir: in}]}]';
  let p = pair(NET([ROW({ ingress: 'inside', egress: 'out' })], zones));
  assert.deepEqual([p.verdict, p.ok], ['satisfied', true], p.text);
  p = pair(NET([ROW({ ingress: 'out' })], zones));
  assert.deepEqual([p.verdict, p.ok], ['violated', false]);
  // a group bound only outbound at "in": the request leaves by "out", so its rows don't apply there
  const g = 'enabled: true, default_action: deny, filter_groups: [{name: all, bind: [{at: in, dir: out}]}]';
  p = pair(NET([ROW()], g));
  assert.deepEqual([p.verdict, p.ok], ['violated', false]);
  const g2 = 'enabled: true, default_action: deny, filter_groups: [{name: all, bind: [{at: out, dir: out}]}]';
  p = pair(NET([ROW()], g2));
  assert.deepEqual([p.verdict, p.ok], ['satisfied', true]);
});

test('pairs: UNI and BI — BI lets either side open with one row; MC and BC are labels, matched as UNI', () => {
  const stateless = 'enabled: true, default_action: deny, stateful: false, filter_groups: [{name: all, bind: [{at: ANY, dir: in}]}]';
  // stateless: UNI permits the request but not the answer; BI permits both (one row)
  const uni = pair(NET([ROW()], stateless));
  assert.deepEqual([uni.verdict, uni.ok], ['satisfied', false], uni.result);
  const bi = pair(NET([ROW({ dir: 'BI' })], stateless));
  assert.deepEqual([bi.verdict, bi.ok], ['satisfied', true], bi.result);
  // statically, srv opening towards pc: UNI can't match (srv is its destination); BI's reverse orientation matches by
  // srv's source port, which a trace doesn't know: undecided, never permitted or skipped
  const m = (dir) => C.checkCommunication(model(NET([ROW({ dir })], stateless)), { from: 'srv', to: 'pc', service: 'tcp/8080' }).layers.find((l) => l.id === 'policy');
  assert.equal(m('UNI').verdict, 'violated');
  assert.equal(m('BI').verdict, 'indeterminate');
  assert.match(m('BI').text, /source port/);
  for (const dir of ['MC', 'BC']) {
    const x = pair(NET([ROW({ dir })]));
    assert.deepEqual([x.verdict, x.ok], ['satisfied', true], dir);
  }
});

test('pairs: actions — REJECT answers (a RST), DENY drops silently, the _LOG forms log, LOG_ONLY logs and leaves it to the next row', () => {
  let p = pair(NET([ROW({ action: 'REJECT' })]));
  assert.equal(p.verdict, 'violated');
  assert.match(p.result, /^connection refused: RST from 10\.0\.2\.10 \(sent by fw/);
  p = pair(NET([ROW({ action: 'DENY' })]));
  assert.equal(p.verdict, 'violated');
  assert.match(p.result, /^no answer/);
  p = pair(NET([ROW({ action: 'DENY_LOG' })]));
  assert.equal(p.ok, false);
  assert.ok(fwEv(p.s, 'logged').some((e) => /fw logs tcp\/443 \(cm-1, DENY_LOG\)/.test(e.detail)), fwEv(p.s, 'logged').map((e) => e.detail).join('\n'));
  p = pair(NET([ROW({ action: 'ACCEPT_LOG' })]));
  assert.deepEqual([p.verdict, p.ok], ['satisfied', true]);
  assert.ok(fwEv(p.s, 'logged').length >= 1);
  // LOG_ONLY: logged, then the next row decides; with none, the default
  p = pair(NET([ROW({ action: 'LOG_ONLY' }), ROW({ id: 'cm-2' })]));
  assert.deepEqual([p.verdict, p.ok], ['satisfied', true]);
  assert.ok(fwEv(p.s, 'logged').some((e) => /cm-1, LOG_ONLY/.test(e.detail)));
  assert.match(p.detail, /fw logs tcp\/443 \(cm-1, LOG_ONLY\)/, 'the trace says it too');
  p = pair(NET([ROW({ action: 'LOG_ONLY' })]));
  assert.deepEqual([p.verdict, p.ok], ['violated', false]);
  // the default action's answer is the firewall's deny_action
  p = pair(NET([], undefined, '    simulation: {deny_action: reject}\n'));
  assert.match(p.result, /^connection refused/);
  // allow: a denylist
  p = pair(NET([ROW({ action: 'DENY', 'd-port': '"22"' })], 'enabled: true, default_action: allow, filter_groups: [{name: all, bind: [{at: ANY, dir: in}]}]'));
  assert.deepEqual([p.verdict, p.ok], ['satisfied', true]);
});

test('pairs: INSPECT passes and is marked — statically permitted with the note, in the simulation passed and marked "not evaluated" (reached is not allowed)', () => {
  const p = pair(NET([ROW({ action: 'INSPECT' })]));
  assert.equal(p.verdict, 'satisfied');
  assert.match(p.text, /fw: passed for further inspection by the device, not simulated — reached is not allowed/);
  assert.equal(p.ok, true);
  assert.ok(fwEv(p.s, 'not evaluated').some((e) => /further inspection by the device/.test(e.detail)));
});

test('not evaluated: DENY_REDIRECT, an empty matching field, a policy not stated — passed and marked in the simulation, indeterminate statically; a later row is never applied past it', () => {
  const ne = (text) => {
    const p = pair(text);
    assert.equal(p.verdict, 'indeterminate', p.text);
    assert.match(p.text, /is not evaluated: reaching the destination does not show that it is allowed/);
    assert.equal(p.ok, true, 'the simulation passes it: ' + p.result);
    assert.ok(fwEv(p.s, 'not evaluated').length >= 1, 'and says so');
    assert.ok(p.s.events().some((e) => e.device === 'fw' && /unevaluated/.test(e.detail)));
    return p;
  };
  // DENY_REDIRECT before a DENY: the DENY never applies past it
  ne(NET([ROW({ action: 'DENY_REDIRECT', egress: 'out' }), ROW({ id: 'cm-2', action: 'DENY' })]));
  // an empty matching field (d-port): a warning, and the row is not evaluated — never ANY, never skipped
  const empty = NET([ROW({ 'd-port': null }), ROW({ id: 'cm-2', action: 'DENY' })]);
  assert.ok(validate.loadModel(empty).warnings.some((w) => /d-port is empty: fill it in \(an empty field is never ANY/.test(w.message)));
  ne(empty);
  // a row that a known field excludes is skipped, gaps or not (a UDP row with an empty port, for TCP)
  const skip = pair(NET([ROW({ 'p-type': 'UDP', 'd-port': null }), ROW({ id: 'cm-2' })]));
  assert.deepEqual([skip.verdict, skip.ok], ['satisfied', true]);
  // enabled not written; no policy at all on a firewall
  ne(NET([ROW()], 'default_action: deny, filter_groups: [{name: all, bind: [{at: ANY, dir: in}]}]'));
  ne(NET([], null));
  // enabled: false filters nothing (no mark: it is stated)
  const off = pair(NET([ROW({ action: 'DENY' })], 'enabled: false, default_action: deny, filter_groups: [{name: all, bind: [{at: ANY, dir: in}]}]'));
  assert.deepEqual([off.verdict, off.ok, fwEv(off.s, 'not evaluated').length], ['satisfied', true, 0]);
});

test('NAT rows: the simulation translates by them, Trace path notes the SNAT and traces a port forward on (the same rows)', () => {
  const NAT = `netatlas: 1
title: nat
devices:
  - {id: pc, type: endpoint, interfaces: [{id: eth0, ip: 192.168.1.10/24}], routes: [{prefix: 0.0.0.0/0, via: 192.168.1.1}]}
  - id: gw
    type: router
    services: {nat: {enabled: true, inside: [lan], outside: [wan]}}
    interfaces: [{id: lan, ip: 192.168.1.1/24}, {id: wan, ip: 203.0.113.1/24}]
    nat_rules:
      - {id: nat-1, nat-type: SNAT, s-host: lan-net, d-host: ANY, translation-ip: 203.0.113.1, p-type: TCP, network-interface: lan}
      - {id: nat-2, nat-type: DNAT, s-host: ANY, d-host: pc, nat-ip: 203.0.113.1, translation-ip: 192.168.1.10, p-type: TCP, nat-port: 8443, translation-port: 443, network-interface: lan}
  - {id: inet, type: server, interfaces: [{id: eth0, ip: 203.0.113.50/24}], simulation: {listening: "tcp/443"}}
links:
  - {id: l1, a: "pc:eth0", b: "gw:lan"}
  - {id: l2, a: "gw:wan", b: "inet:eth0"}
networks:
  - {id: lan-net, cidr: 192.168.1.0/24}
`.replace('{id: pc, type: endpoint,', '{id: pc, type: server, simulation: {listening: "tcp/443"},');
  const m = model(NAT);
  const out = T.tracePath(m, { from: 'pc', to: '203.0.113.50', service: 'tcp/443' });
  assert.ok(out.paths[0].hops.some((h) => h.notes.some((n) => /^PAT: source 192\.168\.1\.10 → 203\.0\.113\.1 \(gw's NAT, lan → wan: nat-1\)/.test(n))), T.traceText(out));
  const fwd = T.tracePath(m, { from: 'inet', to: '203.0.113.1', service: 'tcp/8443' });
  assert.ok(fwd.legs && fwd.legs.length === 1, T.traceText(fwd));
  assert.match(fwd.legs[0].note, /^DNAT at gw \(nat-2\): 203\.0\.113\.1:8443 → 192\.168\.1\.10:443/);
  assert.equal(fwd.legs[0].trace.paths[0].end.device, 'pc');
  const s = new S.Simulation(m);
  s.runTo(3000);
  const a = s.sendTest({ from: 'pc', to: '203.0.113.50', kind: 'tcp', port: 443 });
  const b = s.sendTest({ from: 'inet', to: '203.0.113.1', kind: 'tcp', port: 8443 });
  s.runTo(s.now + 6000);
  assert.equal(a.ok, true, a.result);
  assert.equal(b.ok, true, b.result);
  assert.ok(s.events().some((e) => e.device === 'gw' && e.what === 'PAT' && /nat-1/.test(e.detail)));
  assert.ok(s.events().some((e) => e.device === 'gw' && e.what === 'DNAT' && /nat-2/.test(e.detail)));
  // a row outside the semantics (no p-type) is not simulated, and said; a NAT service without enabled translates nothing
  const gap = new S.Simulation(model(NAT.replace('p-type: TCP, network-interface: lan}\n      - {id: nat-2', 'network-interface: lan}\n      - {id: nat-2')));
  gap.runTo(3000);
  gap.sendTest({ from: 'pc', to: '203.0.113.50', kind: 'tcp', port: 443 });
  gap.runTo(gap.now + 6000);
  assert.ok(gap.events().some((e) => e.device === 'gw' && e.what === 'NAT not simulated' && /nat-1: p-type is empty/.test(e.detail)));
});

test('validation: ids unique in the model, both forms on one device, a zone named like an interface, enabled not written, multicast passthrough under an enabled policy', () => {
  const ws = (t) => validate.loadModel(t);
  const dup = ws(NET([ROW(), ROW()]));
  assert.ok(dup.errors.some((e) => /id "cm-1" is used twice/.test(e.message)));
  const both = ws(NET([ROW()], 'enabled: true, default_action: deny, filter_groups: [{name: all, bind: [{at: ANY, dir: in}]}], rules: [{action: permit}]'));
  assert.ok(both.errors.some((e) => /two rule bases/.test(e.message)), both.errors.map((e) => e.message).join(' | '));
  const zone = ws(NET([ROW()], 'enabled: true, default_action: deny, zones: [{name: in, interfaces: [in]}], filter_groups: [{name: all, bind: [{at: ANY, dir: in}]}]'));
  assert.ok(zone.errors.some((e) => /zone "in" has the name of an interface/.test(e.message)));
  const noEn = ws(NET([ROW()], 'default_action: deny, filter_groups: [{name: all, bind: [{at: ANY, dir: in}]}]'));
  assert.ok(noEn.warnings.some((w) => /doesn't say whether it is enabled/.test(w.message)));
  const mc = ws(NET([ROW()]).replace('{id: in, ip: 10.0.1.1/24}', '{id: in, ip: 10.0.1.1/24, simulation: {multicast_passthrough: "on"}}'));
  assert.deepEqual(mc.errors.map((e) => e.message), []);
  assert.ok(mc.warnings.some((w) => /its rows decide the multicast it routes, and multicast_passthrough is not used/.test(w.message)), mc.warnings.map((w) => w.message).join(' | '));
  const noPol = ws(NET([ROW()], null));
  assert.ok(noPol.warnings.some((w) => /has a communication matrix but no policy/.test(w.message)));
  // DENY_REDIRECT needs a physical egress
  assert.ok(ws(NET([ROW({ action: 'DENY_REDIRECT', egress: 'ANY' })])).errors.some((e) => /DENY_REDIRECT sends the traffic out of a physical port/.test(e.message)));
});

test('the earlier forms: read through the converter — exact items behave as before, review items are not evaluated, one warning per block; Assign missing ids', () => {
  const old = NET([], 'default: deny, rules: [{action: permit, destination: 10.0.2.10, proto: tcp, dport: 443}, {action: permit, destination: [srv, 10.0.3.0/24], proto: udp, dport: "53,80-90"}]');
  const r = validate.loadModel(old);
  assert.deepEqual(r.errors, []);
  assert.ok(r.warnings.some((w) => /written in the earlier form \(default, rules\): it is still evaluated.*\(exact: 2\)/.test(w.message)), r.warnings.map((w) => w.message).join(' | '));
  const fw = r.model.index.devices.get('fw');
  // rule 2: two destinations × a port list mixed with a range (split) — consecutive rows, the same first match
  assert.deepEqual(fw.legacy.cm.map((x) => [x.status, x.rows.length]), [['exact', 1], ['exact', 4]]);
  assert.deepEqual(fw.legacy.cm[1].rows.map((x) => `${x['d-ip']} ${x['d-port']}`), ['10.0.2.10/32 53', '10.0.2.10/32 80-90', '10.0.3.0/24 53', '10.0.3.0/24 80-90']);
  assert.deepEqual(fw.policy.rules.map((x) => x.id), ['cm-1', 'cm-2', 'cm-3', 'cm-4', 'cm-5']);
  const p = pair(old);
  assert.deepEqual([p.verdict, p.ok], ['satisfied', true]);
  // a device that takes its address by DHCP can't be named by a row: a review item, not evaluated
  const dhcp = NET([], 'default: deny, rules: [{action: permit, source: pc, proto: tcp, dport: 443}]').replace('interfaces: [{id: eth0, ip: 10.0.1.10/24}]', 'interfaces: [{id: eth0, ipv4: dhcp}]');
  const rd = validate.loadModel(dhcp);
  assert.equal(rd.model.index.devices.get('fw').legacy.cm[0].status, 'review');
  assert.match(rd.model.index.devices.get('fw').legacy.cm[0].why, /pc takes an address at runtime/);
  // Assign missing ids: rows without ids or with duplicates get the next free ones, one undo step
  const d = D.ModelDoc.fromText(NET([ROW({ id: null }), ROW(), ROW()]), 'x.yaml', 'file').doc;
  const before = d.exportText();
  assert.equal(d.assignRulesetIds(), 2);
  assert.deepEqual(d.result.model.index.devices.get('fw').commMatrix.map((x) => x.id), ['cm-2', 'cm-1', 'cm-3']);
  d.undo();
  assert.equal(d.exportText(), before);
});
