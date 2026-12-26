// The device configuration export with the rulesets (analysis/device-config-rulesets.ts): the complete router
// (examples/edge-router.yaml) exported in full with its rows in authored order, a disabled feature that keeps its
// rules, the blockers of DECISIONS 20, determinism, the minimal access switch, the contract additions
// (HostRef.addresses, allProblems), and one regression: a device whose rows are not evaluated still simulates and
// exports, and no result claims that they were.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model, example, yaml, validate } from './helpers.mjs';

const DC = load('analysis/device-config.js');
const W = load('editor/device-config-yaml.js');
const R = load('model/ruleset.js');
const C = load('analysis/communication.js');
const S = load('analysis/sim/simulation.js');

const EDGE = example('edge-router.yaml');
const cfg = (text, id, opts) => DC.buildDeviceConfig(model(text), id, opts);
const plain = (r) => DC.dcPlain(r.config);
const SWITCH = () => example('access-switch-minimal.yaml');

test('the complete router: nothing blocks, both rulesets are in, in the order they were written, with their ids', () => {
  const r = cfg(EDGE, 'edge1');
  assert.deepEqual(r.blockers, [], JSON.stringify(r.blockers));
  const c = plain(r);
  assert.equal(c.schema_version, 1);
  assert.equal(c.hostname, 'edge1.example.net');
  assert.deepEqual(c.communication_matrix.map((x) => x.id), ['cm-1', 'cm-2', 'cm-3', 'cm-4', 'cm-5', 'cm-6', 'cm-7', 'cm-8'], 'authored order');
  assert.deepEqual(c.communication_matrix.map((x) => x.action), ['ACCEPT_LOG', 'ACCEPT', 'LOG_ONLY', 'ACCEPT', 'ACCEPT', 'DENY_LOG', 'REJECT_LOG', 'ACCEPT']);
  assert.equal(c.communication_matrix[4].dir, 'BI');
  assert.deepEqual(c.nat_rules.map((x) => [x.id, x['nat-type']]), [['nat-1', 'SNAT'], ['nat-3', 'DNAT']]);
  assert.deepEqual(c.policy, {
    enabled: true,
    default_action: 'deny',
    default_action_scope: 'transit',
    stateful: true,
    zones: [{ name: 'inside', interfaces: ['Gi0/1.10', 'Gi0/1.20'] }, { name: 'wan', interfaces: ['Gi0/0'] }],
    filter_groups: [{ name: 'from-lan', bind: [{ at: 'inside', dir: 'in' }] }, { name: 'from-wan', bind: [{ at: 'wan', dir: 'in' }] }, { name: 'to-edge1', kind: 'input', default_action: 'deny', bind: [{ at: 'wan', dir: 'in' }] }],
  });
  // inside and outside are worked out from the NAT rows: the SNAT row's way in and the DNAT row's way out; the interface
  // whose network holds translation-ip (SNAT) or nat-ip (DNAT)
  assert.deepEqual(c.nat, { enabled: true, inside: ['Gi0/1.10', 'Gi0/3'], outside: ['Gi0/0'] });
  // interfaces: physical, then logical; speed and duplex from the cable end; the sub-interfaces with their VRRP group
  assert.deepEqual(c.interfaces.map((i) => i.id), ['Gi0/0', 'Gi0/1', 'Gi0/2', 'Gi0/3', 'lo0', 'Gi0/1.10', 'Gi0/1.20'], 'physical in natural order, then the logical ones by type');
  const wan = c.interfaces.find((i) => i.id === 'Gi0/0');
  assert.deepEqual({ ...wan, settings: undefined }, { id: 'Gi0/0', type: 'physical', admin_state: 'up', mtu: 1500, speed: '1G', duplex: 'full', addresses: ['198.51.100.2/30'], settings: undefined });
  assert.equal(wan.settings.security.urpf, 'strict', 'the port profile’s value (device default: loose)');
  const sub = c.interfaces.find((i) => i.id === 'Gi0/1.10');
  assert.deepEqual(sub.protocols, { vrrp: { group: 10, virtual_ip: '10.1.10.1', priority: 110 } });
  assert.deepEqual(sub.dhcp_relay, ['10.1.30.10']);
  assert.equal(sub.parent, 'Gi0/1');
  assert.deepEqual(c.protocols.ospf, { process: 1, interfaces: [{ id: 'Gi0/2', area: 0 }] });
  assert.deepEqual(c.services.ntp, { upstreams: ['192.0.2.123'] });
  assert.deepEqual(c.routes.map((x) => x.prefix), ['0.0.0.0/0', '192.0.2.0/24', '203.0.113.0/24']);
});

test('local references resolve, and no unrelated device, product metadata or secret is in the file', () => {
  const r = cfg(EDGE, 'edge1');
  const c = plain(r);
  const ifaces = new Set(c.interfaces.map((i) => i.id));
  const zones = new Set(c.policy.zones.map((z) => z.name));
  const groups = new Set(c.policy.filter_groups.map((g) => g.name));
  for (const z of c.policy.zones) for (const i of z.interfaces) assert.ok(ifaces.has(i), `zone ${z.name}: ${i}`);
  for (const g of c.policy.filter_groups) for (const b of g.bind) assert.ok(ifaces.has(b.at) || zones.has(b.at) || b.at === 'ANY', b.at);
  for (const row of c.communication_matrix) {
    assert.ok(groups.has(row['filter-group']), row.id);
    for (const k of ['ingress', 'egress']) assert.ok(!row[k] || row[k] === 'ANY' || ifaces.has(row[k]) || zones.has(row[k]), `${row.id} ${k}`);
  }
  for (const row of c.nat_rules) assert.ok(ifaces.has(row['network-interface']), row.id);
  const text = W.deviceConfigYaml(r.config);
  // other devices appear only as the names a row uses (web1, lan10 …), never as objects of their own
  assert.doesNotMatch(text, /^\s*-?\s*id: (isp|edge2|sw1|pc1|guest1|web1)\s*$/m);
  assert.doesNotMatch(text, /Edge router|Provider|Staff PC|type: (server|endpoint|switch)\b/);
  // (a filter group's own kind is the policy's; a device's kind is not in the file)
  assert.doesNotMatch(text.replace(/^ {6}kind: input$/m, ''), /attrs|kind:|role: border|label:|layout|simulation|hostname: edge2/);
  assert.ok(text.indexOf('description: staff reach the intranet') > 0, 'a row’s own description is the ruleset’s data and stays');
  assert.match(text, /^schema_version: 1\n/);
  assert.deepEqual(yaml.toPlain(yaml.parseYaml(text)), plain(r), 'it parses back to the same data');
});

test('a disabled feature keeps its rules and says enabled: false; a feature that does not say blocks the export', () => {
  const off = EDGE.replace('policy:\n      enabled: true', 'policy:\n      enabled: false').replace('nat:\n        enabled: true', 'nat:\n        enabled: false');
  assert.notEqual(off, EDGE);
  const r = cfg(off, 'edge1');
  assert.deepEqual(r.blockers, [], JSON.stringify(r.blockers));
  const c = plain(r);
  assert.equal(c.policy.enabled, false);
  assert.equal(c.nat.enabled, false);
  assert.equal(c.communication_matrix.length, 8, 'the rules stay');
  assert.equal(c.nat_rules.length, 2);
  // not stated: neither enabled nor disabled, and no file
  const unstated = EDGE.replace('policy:\n      enabled: true\n', 'policy:\n');
  const u = DC.buildDeviceConfig(validate.loadModel(unstated).model, 'edge1');
  assert.equal(u.config, null);
  assert.ok(u.blockers.some((b) => b.what === 'policy.enabled'), JSON.stringify(u.blockers));
  const unstatedNat = EDGE.replace('nat:\n        enabled: true\n', 'nat:\n');
  assert.ok(DC.buildDeviceConfig(validate.loadModel(unstatedNat).model, 'edge1').blockers.some((b) => b.what === 'nat.enabled'));
});

test('blockers: no default action, a removed rule key, a row with an error, a host name that stands for several addresses, the inspection and separation rules', () => {
  const blockers = (text, id = 'edge1', errors) => {
    const r = validate.loadModel(text);
    return DC.buildDeviceConfig(r.model, id, { errors: errors || DC.deviceErrors(r.errors, r.model.devices.map((d) => d.id), id) }).blockers.map((b) => b.what + ' | ' + b.why);
  };
  assert.ok(blockers(EDGE.replace('      default_action: deny\n', '')).some((b) => /default_action|default action/.test(b)));
  // a rule key of 0.1.12: refused by validation, so the device's model error blocks
  const legacy = EDGE.replace(/    policy:\n[\s\S]*?\n    nat_rules:\n[\s\S]*?\n  - id: edge2/, "    policy:\n      default: deny\n      rules:\n        - {action: permit, proto: tcp, dport: '443'}\n  - id: edge2");
  assert.notEqual(legacy, EDGE);
  assert.ok(blockers(legacy).some((b) => /^model \| .*unknown key \\?"rules\\?"/.test(b)), JSON.stringify(blockers(legacy)));
  // a row with an error: the model's error and the row's own problem both block
  const bare = EDGE.replace('d-ip: 10.1.30.10/32\n        d-port: "443"\n        p-type: TCP\n        dir: UNI\n        action: ACCEPT_LOG', 'd-ip: 10.1.30.10\n        d-port: "443"\n        p-type: TCP\n        dir: UNI\n        action: ACCEPT_LOG');
  assert.notEqual(bare, EDGE);
  assert.ok(blockers(bare).some((b) => /^model \|/.test(b) || /cm-1\.d-ip/.test(b)), JSON.stringify(blockers(bare)));
  // a host name for several addresses: edge2 has three interface addresses; the row's address names none of them
  const many = EDGE.replace('d-host: web1\n        d-ip: 10.1.30.10/32\n        d-port: "443"\n        p-type: TCP\n        dir: UNI\n        action: ACCEPT_LOG', 'd-host: edge2\n        d-ip: 10.1.30.0/24\n        d-port: "443"\n        p-type: TCP\n        dir: UNI\n        action: ACCEPT_LOG');
  assert.notEqual(many, EDGE);
  assert.ok(blockers(many).some((b) => /communication_matrix\.cm-1\.d-host \| "edge2" stands for \d+ addresses/.test(b)), JSON.stringify(blockers(many)));
  const pinnedText = many.replace('d-ip: 10.1.30.0/24', 'd-ip: 10.0.0.2/32');
  assert.ok(!blockers(pinnedText).some((b) => /stands for/.test(b)), 'a row whose address is one of the host’s addresses is not ambiguous');
  // inspection block list and separation rules: policy with no rows yet
  const ips = `netatlas: 1\ntitle: i\ndevices:\n  - id: ips\n    type: ids_ips\n    mode: inline\n    services:\n      inspection:\n        block: [tcp/23]\n    port_pairs:\n      - {a: n, b: s}\n    interfaces: [n, s]\n`;
  assert.ok(blockers(ips, 'ips').some((b) => /^services\.inspection\.block/.test(b)), JSON.stringify(blockers(ips, 'ips')));
});

test('determinism: the same model in another order gives the same bytes, and an export never changes with the other devices', () => {
  const base = W.deviceConfigYaml(cfg(EDGE, 'edge1').config);
  // the model's lists in another order (the file's order): links, relations, and the device's own interfaces, routes and relations
  const m = model(EDGE);
  m.links.reverse();
  m.relations.reverse();
  const d = m.index.devices.get('edge1');
  d.interfaces.reverse();
  d.logical.reverse();
  d.routes.reverse();
  assert.equal(W.deviceConfigYaml(DC.buildDeviceConfig(m, 'edge1').config), base);
  // the file of edge1 does not depend on what the other devices write
  assert.equal(W.deviceConfigYaml(cfg(EDGE.replace('Staff PC', 'Another PC').replace('10.1.10.50/24', '10.1.10.51/24'), 'edge1').config), base);
});

test('the minimal access switch states only its ports: nothing absent is written as empty or disabled', () => {
  const r = cfg(SWITCH(), 'acc1');
  assert.deepEqual(r.blockers, []);
  const c = plain(r);
  assert.deepEqual(Object.keys(c), ['schema_version', 'id', 'type', 'vlans', 'vlan_names', 'interfaces', 'igmp_mld_snooping', 'not_stated']);
  // what nobody wrote is listed by category, never written as a value (decision 3)
  assert.ok(Object.keys(c.not_stated).length > 5 && Object.values(c.not_stated).every((x) => Array.isArray(x) && x.length > 0));
  assert.ok(!('settings' in c) && c.not_stated.l2.includes('stp_mode') && !('security' in c.not_stated), 'Layer 3 security does not apply to a Layer 2 switch');
  assert.deepEqual(c.interfaces[0], { id: 'Gi1/0/1', type: 'physical', speed: '1G', duplex: 'auto', vlans: [10] }, 'port speed and duplex from the cable end');
  assert.deepEqual(c.interfaces[2], { id: 'Gi1/0/48', type: 'physical', vlans: [10, 20] });
  assert.equal(JSON.stringify(c).includes('hostname'), false);
  assert.equal(JSON.stringify(c).includes('admin_state'), false);
  assert.equal(JSON.stringify(c).includes('protocols'), false);
  assert.equal(JSON.stringify(c).includes('policy'), false, 'no policy written: neither enabled nor disabled');
  assert.deepEqual(r.notRepresented, []);
});

test('the contract additions: HostRef carries a device’s addresses, allProblems is the two checks in one', () => {
  const m = model(EDGE);
  const ctx = load('model/ruleset-ctx.js').rulesetCtx(m, m.index.devices.get('edge1'));
  assert.deepEqual(ctx.host('web1'), { kind: 'device', addresses: ['10.1.30.10/32'] });
  assert.equal(ctx.host('edge2').addresses.length, 4);
  assert.deepEqual(ctx.host('lan10'), { kind: 'network', cidr: '10.1.10.0/24' });
  assert.deepEqual(ctx.host('web1:eth0'), { kind: 'interface', addresses: ['10.1.30.10/32'] });
  assert.equal(ctx.host('nobody'), null);
  const row = { id: 'cm-1', 's-ip': '10.1.10.5', 'd-ip': 'ANY', 'p-type': 'TCP', action: 'ACCEPT', ingress: 'nowhere', dir: 'UNI' };
  const all = R.allProblems('communication_matrix', row, ctx);
  assert.deepEqual(all.map((p) => p.column).sort(), R.rowProblems('communication_matrix', row).concat(R.refProblems('communication_matrix', row, ctx)).map((p) => p.column).sort());
  assert.ok(all.some((p) => p.column === 's-ip' && p.severity === 'error'), 'a bare address');
  assert.ok(all.some((p) => p.column === 'ingress' && p.severity === 'error'), 'an unknown interface');
});

test('a rule’s free text with a line break, a direction character or a secret is left out and listed, never quoted; the row and clean text stay', () => {
  const V = load('editor/document.js');
  const bidi = String.fromCharCode(0x202e);
  const BAD = [['password: S3cret!9', /looks like a secret/], [`shop${bidi}pohs canary7`, /U\+202E at 5/], ['shop\nno access-list canary7', /U\+000A at 5/]];
  const secret = /S3cret|canary7/;
  // every free-text column of the contract: a new one must be tested here
  const free = (kind) => R.COLUMNS[kind].filter((c) => c.kind === 'text' || c.kind === 'host').map((c) => c.id);
  assert.deepEqual(free('communication_matrix'), ['s-host', 'd-host', 'description', 'source', 'Comment']);
  assert.deepEqual(free('nat_rules'), ['s-host', 'd-host', 'Comment']);
  let n = 0;
  for (const [kind, id] of [['communication_matrix', 'cm-1'], ['nat_rules', 'nat-3']]) {
    for (const col of free(kind)) {
      for (const [text, why] of BAD) {
        const doc = V.ModelDoc.fromText(EDGE).doc;
        const lines = doc.exportText().split('\n');
        const at = lines.findIndex((l) => l.trim() === `- id: ${id}`);
        const end = lines.findIndex((l, i) => i > at && !l.startsWith('        '));
        const k = lines.findIndex((l, i) => i > at && i < end && l.startsWith(`        ${col}:`));
        lines.splice(k < 0 ? end : k, k < 0 ? 0 : 1, `        ${col}: ${JSON.stringify(text)}`);
        const r = validate.loadModel(lines.join('\n'));
        assert.deepEqual(r.errors, [], `${kind} ${col}`);
        const own = r.warnings.filter((w) => w.path.startsWith('devices.edge1.' + kind) && w.path.endsWith('.' + col));
        assert.equal(own.length, 1, `${kind} ${col}: ${own.map((w) => w.message).join()}`);
        assert.match(own[0].message, why);
        assert.doesNotMatch(r.warnings.map((w) => w.path + w.message).join(), secret, 'no warning quotes it');
        const x = DC.buildDeviceConfig(r.model, 'edge1');
        assert.deepEqual(x.blockers, []);
        const row = plain(x)[kind].find((y) => y.id === id);
        const clean = plain(cfg(EDGE, 'edge1'))[kind].find((y) => y.id === id);
        delete clean[col];
        // (what a NAT name stands for is worked out from the name)
        if (kind === 'nat_rules') delete clean[col === 's-host' ? 's-prefix' : col === 'd-host' ? 'd-prefix' : ''];
        assert.deepEqual(row, clean, 'only that cell is missing');
        assert.ok(x.notRepresented.some((y) => y.what === `${kind}.${id}.${col}` && why.test(y.why)), JSON.stringify(x.notRepresented));
        assert.doesNotMatch(W.deviceConfigYaml(x.config) + JSON.stringify(x.notRepresented), secret);
        n++;
      }
    }
  }
  assert.equal(n, 24);
  // clean text stays, also beyond ASCII; a sentence about passwords and a reference are no secret
  for (const text of ['staff reach the intranet', 'B\u00fcro', 'password reset portal', 'password: ${WEB}'])
    assert.equal(plain(cfg(EDGE.replace('description: staff reach the intranet', 'description: ' + JSON.stringify(text)), 'edge1')).communication_matrix[0].description, text);
  // a model object is a reference, whatever its id looks like
  const ctx = { device: 'r', interfaces: [], physical: [], zones: [], groups: [], host: (t) => (t === 'key:eth0' ? { kind: 'interface' } : null) };
  assert.deepEqual(R.refProblems('communication_matrix', { id: 'cm-1', 's-host': 'key:eth0', 'd-host': 'key:eth1' }, ctx).map((p) => [p.column, p.leftOut]), [['d-host', true]]);
  // a NO_NAT row's name decides it: the messages about it don't quote it either
  const no = R.refProblems('nat_rules', { id: 'nat-1', 'nat-type': 'NO_NAT', 's-host': 'password: S3cret!9', 'd-host': 'ANY' }, { ...ctx, natNets: () => [] });
  assert.equal(no.length, 1);
  assert.doesNotMatch(JSON.stringify(no), secret);
  // nor do the host marks (another rule writes the name in another case)
  const HL = load('model/host-list.js');
  const marks = (a, b) => HL.hostProblems('communication_matrix', { id: 'cm-1', 's-host': a }, HL.hostIndex([], [{ kind: 'communication_matrix', rows: [{ id: 'cm-1', 's-host': a }, { id: 'cm-2', 's-host': b }] }], () => false, () => []));
  assert.equal(marks('Web', 'web').length, 1);
  assert.deepEqual(marks('password: S3cret!9', 'Password: S3cret!9'), []);
});

test('an import takes a rule with such a text, with the warning', () => {
  const S2 = load('model/ruleset-sheets.js');
  for (const kind of R.RULESET_KINDS) {
    const ids = R.columnIds(kind);
    const t = S2.importRulesetCsv(kind, ids.join(',') + '\n' + ids.map((h) => (h === 'Comment' ? '"line one\npassword: S3cret!9"' : '')).join(','));
    assert.ok(!t.error, t.error);
    const ps = t.rows[0].problems.filter((p) => p.column === 'Comment');
    assert.deepEqual(ps.map((p) => [p.severity, p.leftOut]), [['warning', true]]);
    assert.doesNotMatch(JSON.stringify(ps), /S3cret|line one/);
    assert.match(t.rows[0].row.Comment, /S3cret/, 'the cell itself is kept');
  }
});

test('regression: a device whose row is not evaluated simulates and exports, and no result claims it was evaluated', () => {
  const NET = (dport) => `netatlas: 1
title: not evaluated
devices:
  - {id: pc, type: endpoint, interfaces: [{id: eth0, ip: 10.0.1.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.1.1}]}
  - id: fw
    type: firewall
    interfaces: [{id: in, ip: 10.0.1.1/24}, {id: out, ip: 10.0.2.1/24}]
    policy: {enabled: true, default_action: deny, filter_groups: [{name: all, bind: [{at: ANY, dir: in}]}]}
    communication_matrix:
      - {id: cm-1, s-host: ANY, s-ip: ANY, s-port: ANY, d-host: srv, d-ip: 10.0.2.10/32, d-port: ${dport}, p-type: TCP, dir: UNI, action: ACCEPT, ingress: ANY, egress: ANY, description: web, filter-group: all, source: test}
  - {id: srv, type: server, interfaces: [{id: eth0, ip: 10.0.2.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.2.1}], simulation: {listening: "tcp/443"}}
links:
  - {id: l1, a: "pc:eth0", b: "fw:in"}
  - {id: l2, a: "fw:out", b: "srv:eth0"}
`;
  // the row's destination port is empty: the row is not evaluated (never ANY, never skipped)
  const text = NET('""');
  const m = model(text);
  const layer = C.checkCommunication(m, { from: 'pc', to: 'srv', service: 'tcp/443' }).layers.find((l) => l.id === 'policy');
  assert.equal(layer.verdict, 'indeterminate', layer.text);
  assert.match(layer.text, /not evaluated: reaching the destination does not show that it is allowed/);
  const s = new S.Simulation(m);
  s.runTo(3000);
  const t = s.sendTest({ from: 'pc', to: '10.0.2.10', kind: 'tcp', port: 443 });
  s.runTo(s.now + 8000);
  assert.ok(t.ok, 'the simulation passes the traffic');
  assert.ok(s.events().some((e) => e.device === 'fw' && e.what === 'not evaluated'), 'and says that it did not evaluate');
  // the same device exports: the row is in the file as written (the empty port left out, never ANY) and listed as not evaluated
  const r = DC.buildDeviceConfig(m, 'fw');
  assert.deepEqual(r.blockers, [], JSON.stringify(r.blockers));
  const row = plain(r).communication_matrix[0];
  assert.equal('d-port' in row, false);
  assert.ok(r.notRepresented.some((f) => /not evaluated: d-port is empty/.test(f.why)), JSON.stringify(r.notRepresented));
  // evaluated for contrast: with the port written the same check is decided
  const ok = C.checkCommunication(model(NET('"443"')), { from: 'pc', to: 'srv', service: 'tcp/443' }).layers.find((l) => l.id === 'policy');
  assert.equal(ok.verdict, 'satisfied');
});

test('docs/DEVICE-CONFIG.md: the field tables are the contract’s, and the two examples are what the export writes', async () => {
  const { readFileSync } = await import('node:fs');
  const doc = readFileSync(new URL('../docs/DEVICE-CONFIG.md', import.meta.url), 'utf8');
  for (const kind of ['communication_matrix', 'nat_rules']) {
    const rows = R.COLUMNS[kind].map((c) => `| \`${c.id}\` | ${c.legend.meaning} | ${c.legend.values} | ${c.legend.empty} |`);
    assert.ok(rows.length > 8);
    for (const row of rows) assert.ok(doc.includes(row), row);
  }
  const fence = (text) => '```yaml\n' + text.trimEnd() + '\n```';
  assert.ok(doc.includes(fence(W.deviceConfigYaml(cfg(EDGE, 'edge1').config))), 'the router example is current');
  assert.ok(doc.includes(fence(W.deviceConfigYaml(cfg(SWITCH(), 'acc1').config))), 'the switch example is current');
});

test('a security function that says nothing is named in not_represented: separation without rules, Inspection without a block list, a firewall without a policy', () => {
  const head = 'netatlas: 1\ntitle: t\ndevices:\n';
  const gap = (text, id) => {
    // (built without the model's own errors: a gateway without its separation has one, which blocks the export by itself)
    const r = DC.buildDeviceConfig(validate.loadModel(head + text).model, id);
    assert.deepEqual(r.blockers, [], JSON.stringify(r.blockers));
    const written = plain(r).not_represented || [];
    assert.deepEqual(written, r.notRepresented, 'the document says it, not only the dialog');
    return written.filter((x) => ['services.separation', 'services.inspection', 'policy'].includes(x.what)).map((x) => `${x.what}: ${x.why}`);
  };
  const sg = (sep) => `  - id: sg\n    type: security_gateway\n${sep}    interfaces: [r, b]\n`;
  assert.match(gap(sg(''), 'sg')[0], /^services\.separation: .*no implementation chosen: it transfers nothing/);
  assert.match(gap(sg('    services:\n      separation:\n        implementation: filtering_router\n        domains:\n          - {name: Red, interfaces: [r]}\n          - {name: Black, interfaces: [b]}\n'), 'sg')[0], /^services\.separation: .*no transfer rules: it transfers nothing/);
  const ips = (mode, more = '') => `  - id: ips\n    type: ids_ips\n    mode: ${mode}\n${more}    interfaces: [n, s]\n`;
  assert.match(gap(ips('inline', '    port_pairs:\n      - {a: n, b: s}\n'), 'ips')[0], /^services\.inspection: .*nothing to block: it passes everything/);
  assert.match(gap(ips('passive'), 'ips')[0], /^services\.inspection: .*nothing to alert on/);
  assert.match(gap(ips('passive', '    services: {inspection: {block: [none]}}\n'), 'ips')[0], /^services\.inspection: /, 'an empty list written as none');
  const fw = (pol) => `  - id: fw\n    type: firewall\n${pol}    interfaces: [a, b]\n`;
  assert.match(gap(fw(''), 'fw')[0], /^policy: the firewall has no policy/);
  assert.deepEqual(gap(fw('    policy: {enabled: true, default_action: deny}\n'), 'fw'), [], 'a stated policy is in the document itself');
  // a router and a switch filter nothing unless asked: no line
  assert.deepEqual(gap('  - {id: r, type: router, interfaces: [a]}\n', 'r'), []);
  // off: written as off, and it needs no default action
  const off = DC.buildDeviceConfig(validate.loadModel(head + fw('    policy: {enabled: false}\n')).model, 'fw');
  assert.deepEqual(off.blockers, []);
  assert.deepEqual(plain(off).policy, { enabled: false });
});
