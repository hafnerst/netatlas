// Propose rows from relations… (analysis/relation-rows.ts, ModelDoc.addProposedRows): for a firewall without a policy,
// one BI row per pair of a relation's devices whose traced path crosses it — its relation, ports and interfaces; a host
// on DHCP named by its network in a simulation's snapshot and listed as untraced without one; nothing added by itself;
// the ticked rows added with a policy (enabled, default deny), one undo step.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';

const D = load('editor/document.js');
const RR = load('analysis/relation-rows.js');
const C = load('analysis/communication.js');
const S = load('analysis/sim/simulation.js');

const doc = (text) => D.ModelDoc.fromText(text, 'x.yaml', 'file').doc;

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
  // a policy that was only turned on gets its missing default action (deny); what is written is never changed
  const rows = snap.proposals.map((p) => p.row);
  const withPolicy = (set) => {
    const x = doc(REL);
    const i = x.findEntity('device', 'fw').index;
    x.setPolicyEnabled(i, true);
    set(x, ['devices', i, 'policy']);
    const t = x.exportText();
    x.addProposedRows(i, rows);
    const text = (k) => x.text(['devices', i, 'policy', k]);
    const got = [text('enabled'), text('default_action'), x.result.errors.length];
    x.undo();
    assert.equal(x.exportText(), t, 'one undo step');
    return got;
  };
  assert.deepEqual(withPolicy(() => {}), ['true', 'deny', 0]);
  assert.deepEqual(withPolicy((x, p) => x.setValue(p.concat('default_action'), 'allow')), ['true', 'allow', 0]);
  assert.deepEqual(withPolicy((x, p) => { x.setValue(p.concat('default_action'), 'allow'); x.setYesNo(p.concat('enabled'), 'false'); }), ['false', 'allow', 0], 'turned off stays off');
});
