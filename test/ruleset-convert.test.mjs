// Convert to rulesets (model/ruleset-convert.ts, ModelDoc.convertRulesets) and Propose rows from relations
// (analysis/relation-rows.ts, ModelDoc.addProposedRows): what the plan holds, that a block converts as a whole or not at
// all, the choices (write, delete, leave), one undo step, Cancel changing nothing, the converted model deciding as the
// earlier one did; the proposals for a firewall without a policy, reviewed, each row carrying its relation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load, root, validate } from './helpers.mjs';

const D = load('editor/document.js');
const RC = load('model/ruleset-convert.js');
const RR = load('analysis/relation-rows.js');
const C = load('analysis/communication.js');
const S = load('analysis/sim/simulation.js');

const doc = (text) => D.ModelDoc.fromText(text, 'x.yaml', 'file').doc;

// pc – fw – srv; fw's policy in the earlier form, its allow list, a router with NAT rules in the earlier form
const OLD = `netatlas: 1
title: earlier
devices:
  - {id: pc, type: endpoint, interfaces: [{id: eth0, ip: 10.0.1.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.1.1}]}
  - id: fw
    type: firewall
    interfaces: [{id: in, ip: 10.0.1.1/24}, {id: out, ip: 10.0.2.1/24}]
    policy:
      default: deny
      rules:
        - {name: web, action: permit, destination: 10.0.2.10, proto: tcp, dport: 443}
        - {name: dhcp-host, action: permit, source: lap, proto: tcp, dport: 22}
  - {id: lap, type: endpoint, interfaces: [{id: eth0, ipv4: dhcp}]}
  - id: gw
    type: router
    services:
      nat:
        inside: [lan]
        outside: [wan]
        rules:
          - {type: dnat, protocol: tcp, port: 8443, to: 10.0.2.10, to_port: 443}
    interfaces: [{id: lan, ip: 10.0.2.254/24}, {id: wan, ip: 198.51.100.1/24}]
  - {id: srv, type: server, interfaces: [{id: eth0, ip: 10.0.2.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.2.1}], simulation: {listening: "tcp/443, tcp/22"}}
links:
  - {id: l1, a: "pc:eth0", b: "fw:in"}
  - {id: l2, a: "fw:out", b: "srv:eth0"}
`;

test('the plan: every device with rules in the earlier form, its items with status and rows; exact items start accepted, those to review left', () => {
  const m = validate.loadModel(OLD).model;
  const plan = RC.convertPlan(m);
  assert.deepEqual(plan.map((d) => d.device), ['fw', 'gw']);
  const fw = plan[0];
  assert.equal(fw.legacyDefault, true);
  assert.equal(fw.defaultAction, 'deny');
  assert.deepEqual(fw.items.map((x) => [x.block, x.from, x.status]), [['policy', 'policy.rules[0]', 'exact'], ['policy', 'policy.rules[1]', 'review']]);
  assert.match(fw.items[1].why, /lap takes an address at runtime/);
  const ch = RC.initialChoices(plan);
  assert.deepEqual([ch.get('fw|policy.rules[0]'), ch.get('fw|policy.rules[1]'), ch.get('gw|services.nat.rules[0]')], ['accept', 'keep', 'accept']);
  // fw's policy block has an item left: it stays; gw's NAT converts
  assert.equal(RC.blockConverts(fw, 'policy', ch), false);
  assert.deepEqual(RC.convertSummary(plan, ch), { rows: 1, deleted: 0, kept: 2, blocks: 1 });
  assert.deepEqual(RC.convertPlan(m, 'gw').map((d) => d.device), ['gw']);
});

test('Apply: a block converts as a whole — rows written in order, the earlier keys removed, enabled and default_action written; one undo step; nothing converted leaves the file as it was', () => {
  const d = doc(OLD);
  const before = d.exportText();
  const plan = RC.convertPlan(d.result.model);
  const ch = RC.initialChoices(plan);
  // nothing decided for fw's item to review: fw stays, gw's NAT is converted
  let r = d.convertRulesets(plan, ch);
  assert.deepEqual(r, { rows: 1, deleted: 0, blocks: 1 });
  let t = d.exportText();
  assert.match(t, /policy:\n\s+default: deny\n\s+rules:/, 'fw stays in the earlier form');
  assert.doesNotMatch(t, /\n\s+rules:\n\s+- \{type: dnat/);
  assert.match(t, /nat:\n\s+enabled: true\n\s+inside: \[lan\]/);
  assert.match(t, /nat_rules:\n\s+- id: nat-1\n\s+nat-type: DNAT\n\s+s-host: ANY\n\s+d-host: srv\n\s+nat-ip: 198\.51\.100\.1\n\s+translation-ip: 10\.0\.2\.10\n\s+p-type: TCP\n\s+nat-port: "?8443"?\n\s+translation-port: "?443"?\n\s+network-interface: lan/);
  assert.deepEqual(d.result.errors, []);
  assert.ok(!d.result.warnings.some((w) => /gw's NAT rules are written in the earlier form/.test(w.message)));
  d.undo();
  assert.equal(d.exportText(), before, 'one undo step');
  // the item to review deleted: fw converts too
  ch.set('fw|policy.rules[1]', 'delete');
  r = d.convertRulesets(RC.convertPlan(d.result.model), ch);
  assert.deepEqual(r, { rows: 2, deleted: 1, blocks: 2 });
  t = d.exportText();
  assert.match(t, /policy:\n\s+enabled: true\n\s+default_action: deny\n\s+filter_groups:\n\s+- \{name: all, bind: \[\{at: ANY, dir: in\}\]\}\n\s+communication_matrix:\n\s+- id: cm-1\n/);
  assert.doesNotMatch(t, /dhcp-host|default: deny|\n\s+rules:/);
  assert.deepEqual(d.result.errors, []);
  assert.ok(!d.result.warnings.some((w) => /earlier form/.test(w.message)), d.result.warnings.map((w) => w.message).join(' | '));
  // the converted model decides as the earlier one did (the exact rule)
  const m = d.result.model;
  assert.equal(C.checkCommunication(m, { from: 'pc', to: 'srv', service: 'tcp/443' }).verdict, 'satisfied');
  assert.equal(C.checkCommunication(m, { from: 'pc', to: 'srv', service: 'tcp/22' }).verdict, 'violated');
  // nothing decided anywhere: Apply writes nothing (no undo step)
  const e = doc(OLD);
  const fresh = e.exportText();
  const plan2 = RC.convertPlan(e.result.model);
  const none = new Map(Array.from(RC.initialChoices(plan2).keys()).map((k) => [k, 'keep']));
  assert.deepEqual(e.convertRulesets(plan2, none), { rows: 0, deleted: 0, blocks: 0 });
  assert.equal(e.exportText(), fresh);
  assert.equal(e.undo(), false);
});

test('a firewall’s allow list converts to rows of a new policy (enabled, default deny); the simulation block goes when it is empty', () => {
  const t = OLD.replace("    policy:\n      default: deny\n      rules:\n        - {name: web, action: permit, destination: 10.0.2.10, proto: tcp, dport: 443}\n        - {name: dhcp-host, action: permit, source: lap, proto: tcp, dport: 22}\n", '    simulation: {allow: "tcp/443, icmp"}\n');
  const d = doc(t);
  const plan = RC.convertPlan(d.result.model, 'fw');
  assert.deepEqual(plan[0].items.map((x) => [x.block, x.status, x.rows.length]), [['allow', 'exact', 2]]);
  d.convertRulesets(plan, RC.initialChoices(plan));
  const out = d.exportText();
  assert.doesNotMatch(out, /simulation: \{allow/);
  assert.match(out, /policy:\n\s+enabled: true\n\s+default_action: deny\n\s+filter_groups:/);
  assert.deepEqual(d.result.model.index.devices.get('fw').commMatrix.map((r) => `${r.id} ${r['p-type']} ${r['d-port'] || ''}`), ['cm-1 TCP 443', 'cm-2 ICMP ']);
  assert.deepEqual(d.result.errors, []);
});

const REL = `netatlas: 1
title: relations through a firewall
devices:
  - {id: pc, type: endpoint, interfaces: [{id: eth0, ip: 10.0.1.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.1.1}]}
  - {id: lap, type: endpoint, interfaces: [{id: eth0, ipv4: dhcp}]}
  - {id: sw, type: switch, interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}, {id: p3, vlans: 1}]}
  - id: fw
    type: firewall
    interfaces: [{id: in, ip: 10.0.1.1/24}, {id: out, ip: 10.0.2.1/24}]
    services: {dhcp: {scopes: [{network: lan, range: 10.0.1.100-10.0.1.110, gateway: 10.0.1.1, dns: [10.0.2.10]}]}}
  - {id: srv, type: server, interfaces: [{id: eth0, ip: 10.0.2.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.2.1}]}
links:
  - {id: l1, a: "pc:eth0", b: "sw:p1"}
  - {id: l3, a: "lap:eth0", b: "sw:p2"}
  - {id: l4, a: "sw:p3", b: "fw:in"}
  - {id: l2, a: "fw:out", b: "srv:eth0"}
networks:
  - {id: lan, cidr: 10.0.1.0/24}
relations:
  - {id: web, protocol: https, endpoints: [pc, srv]}
  - {id: admin, protocol: https, endpoints: [lap, srv]}
  - {id: local, protocol: https, endpoints: [pc, lap]}
`;

test('Propose rows from relations: one BI row per pair whose traced path crosses the firewall (its relation, ports, interfaces); a host on DHCP by its network in a snapshot, untraced without one; nothing written before the user adds it', () => {
  const m = validate.loadModel(REL).model;
  const plain = RR.proposeRelationRows(m, 'fw');
  assert.deepEqual(plain.proposals.map((p) => [p.relation, p.status]), [['web', 'exact']]);
  const row = plain.proposals[0].row;
  assert.deepEqual([row['s-host'], row['s-ip'], row['d-host'], row['d-ip'], row['d-port'], row['p-type'], row.dir, row.ingress, row.egress, row.relation], ['pc', '10.0.1.10/32', 'srv', '10.0.2.10/32', '443', 'TCP', 'BI', 'in', 'out', 'web']);
  assert.deepEqual(plain.untraced.map((u) => u.relation), ['admin', 'local'], 'lap has no address in the configured model: said, not guessed');
  // in a snapshot (the simulation's leases): lap by its network, to review; the pc–lap pair doesn't cross fw
  const s = new S.Simulation(m);
  s.runTo(60000);
  const snap = RR.proposeRelationRows(m, 'fw', s.snapshot().ctx);
  assert.deepEqual(snap.proposals.map((p) => [p.relation, p.status, p.row['s-host'], p.row['s-ip']]), [['admin', 'review', 'lan', '10.0.1.0/24'], ['web', 'exact', 'pc', '10.0.1.10/32']]);
  assert.deepEqual(snap.untraced, []);
  // the accepted ones are added: a policy (enabled, default deny, the group all), new ids, one undo step
  const d = doc(REL);
  const before = d.exportText();
  assert.equal(d.addProposedRows(d.findEntity('device', 'fw').index, snap.proposals.map((p) => p.row)), 2);
  const fw = d.result.model.index.devices.get('fw');
  assert.deepEqual([fw.policy.enabled, fw.policy.defaultAction, fw.commMatrix.map((r) => `${r.id}:${r.relation}`).join()], [true, 'deny', 'cm-1:admin,cm-2:web']);
  assert.deepEqual(d.result.errors, []);
  assert.equal(C.checkCommunication(d.result.model, { from: 'pc', to: 'srv', service: 'tcp/443' }).verdict, 'satisfied');
  assert.equal(C.checkCommunication(d.result.model, { from: 'pc', to: 'srv', service: 'tcp/22' }).verdict, 'violated', 'only what the relations carry');
  d.undo();
  assert.equal(d.exportText(), before);
});

test('the warnings name the actions; the dialogs’ and the card’s texts are in the bundle', () => {
  const w = validate.loadModel(OLD).warnings.map((x) => x.message).join(' | ');
  assert.match(w, /fw's policy is written in the earlier form .* Convert to rulesets… in its ACL \/ firewall policy card/);
  assert.match(w, /gw's NAT rules are written in the earlier form .* Convert to rulesets…/);
  const allow = validate.loadModel(OLD.replace(/    policy:\n[\s\S]*?dport: 22\}\n/, '    simulation: {allow: "tcp/443"}\n')).warnings.map((x) => x.message).join(' | ');
  assert.match(allow, /Convert to rulesets… makes 1 row of it, and Propose rows from relations… the rows for its relations/);
  const src = readFileSync(join(root, 'src', 'ui', 'inspector.ts'), 'utf8');
  for (const act of ['rs-convert', 'rs-convert-all', 'rs-propose']) assert.ok(src.includes(`'data-act': '${act}'`), act);
});
