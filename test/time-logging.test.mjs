// Time and logging (TASK-CFGGEN-B): NTP and syslog servers as hosts or rows, NTP keys, NTS, one NTP list in the export,
// PTP clocks that are configuration only, passthrough lists. Each implied connection is decided the same way by the
// static analysis and the simulation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model, validate, errorsOf, withClock } from './helpers.mjs';

const K = load('model/settings-catalog.js');
const I = load('analysis/implied.js');
const S = load('analysis/sim/simulation.js');
const C = load('analysis/service-clients.js');
const L = load('analysis/listeners.js');
const T = load('analysis/timing.js');
const CK = load('analysis/checks.js');
const DC = load('analysis/device-config.js');
const DOC = load('editor/document.js');

/** r1 (its settings, its services) and srv, on one cable */
const NET = (o = {}) => `netatlas: 1
devices:
  - id: r1
    type: router
    settings: {logging: {${o.logging || ''}}}
    services: {${o.own || ''}}${o.vendor || ''}
    interfaces: [{id: e0, ip: 10.0.0.1/24}]
  - id: srv
    type: server
    services: {${o.srv || ''}}
    interfaces: [{id: e0, ip: 10.0.0.9/24}]
links: [{id: l1, a: "r1:e0", b: "srv:e0"}]
`;
const sim = (m) => withClock(new S.Simulation(m));
const pairs = (s, protocol) => Array.from(s.protocols.sessions.values()).filter((x) => x.protocol === protocol && x.initiator).map((x) => `${x.dev}>${x.peer}`);
const issues = (text) => errorsOf(text).map((e) => (typeof e === 'string' ? e : `${e.path}: ${e.message}`)).join('\n');
const exported = (m, id = 'r1') => DC.dcPlain(DC.exportDevice(m, [], id).config);
const settingOf = (m, id) => m.index.devices.get('r1').settings.get(id);

// ------------------------------------------------------------ the shape

test('a server is a host or a row: a plain list stays plain, a row that says only its host is that host, each entry reads as a row', () => {
  const m = model(NET({ logging: 'ntp_servers: [10.0.0.9, {host: 10.0.0.8}, {host: time.example.net, key: 3, prefer: true}], ntp_keys: [{id: 3, algorithm: sha-256, key: "vault:n/k"}]' }));
  const v = settingOf(m, 'logging.ntp_servers');
  assert.deepEqual(v.slice(0, 2), ['10.0.0.9', '10.0.0.8']);
  assert.deepEqual(Array.from(v[2]), [['host', 'time.example.net'], ['key', 3], ['prefer', true]]);
  assert.deepEqual(K.hostRows(v).map((r) => r.get('host')), ['10.0.0.9', '10.0.0.8', 'time.example.net']);
  assert.deepEqual(exported(m).settings.logging.ntp_servers, ['10.0.0.9', '10.0.0.8', { host: 'time.example.net', key: 3, prefer: true }]);
});

test('the old form is written back as it was, by an edit elsewhere and by an edit of the list', () => {
  const text = NET({ logging: 'ntp_servers: [10.0.0.9, 10.0.0.8], ntp_key: "vault:n/k", syslog_servers: [10.0.0.9]' });
  const doc = DOC.ModelDoc.fromText(text, 'x.yaml', 'file').doc;
  doc.setSetting({ device: 'r1' }, 'logging.syslog_severity', 'error');
  assert.match(doc.exportText(), /ntp_servers: \[10\.0\.0\.9, 10\.0\.0\.8\]/);
  assert.match(doc.exportText(), /syslog_servers: \[10\.0\.0\.9\]/);
  doc.setSetting({ device: 'r1' }, 'logging.ntp_servers', ['10.0.0.9', new Map([['host', '10.0.0.8'], ['nts', true]])]);
  const m = model(doc.exportText());
  assert.deepEqual(settingOf(m, 'logging.ntp_servers')[0], '10.0.0.9');
  assert.equal(settingOf(m, 'logging.ntp_servers')[1].get('nts'), true);
  assert.equal(settingOf(m, 'logging.ntp_key'), 'vault:n/k');
});

test('refused: a host twice, a column that is unknown, a key id that no key has or is no whole number, a literal secret; none is quoted', () => {
  assert.match(issues(NET({ logging: 'ntp_servers: [10.0.0.9, {host: 10.0.0.9, prefer: true}]' })), /listed twice/);
  assert.match(issues(NET({ logging: 'syslog_servers: [{host: 10.0.0.9, protocol: tcp}]' })), /unknown key "protocol"/);
  assert.match(issues(NET({ logging: 'ntp_servers: [{host: 10.0.0.9, key: 7}]' })), /names the key 7, but r1 has no NTP key/);
  assert.match(issues(NET({ logging: 'ntp_servers: [{host: 10.0.0.9, key: 1.5}]' })), /never the key itself/);
  for (const bad of ['ntp_servers: [{host: 10.0.0.9, key: Zq9secret}]', 'ntp_keys: [{id: 1, algorithm: md5, key: Zq9secret}]', 'syslog_servers: [{host: 10.0.0.9, transport: tls, ca: Zq9secret}]']) {
    const t = issues(NET({ logging: bad }));
    assert.ok(t.length > 0, bad);
    assert.ok(!/Zq9secret/.test(t), t);
  }
});

test('coverage and not_stated do not name what nobody has to state: old exports keep their bytes', () => {
  const plain = exported(model(NET({ logging: 'ntp_servers: [10.0.0.9]' }))).not_stated.logging;
  assert.ok(plain.includes('ntp_key') && !plain.includes('ntp_keys') && !plain.includes('syslog_facility'), plain.join());
  const keyed = exported(model(NET({ logging: 'ntp_servers: [{host: 10.0.0.9, key: 1}], ntp_keys: [{id: 1, algorithm: sha-1, key: "vault:n/k"}]' }))).not_stated.logging;
  assert.ok(!keyed.includes('ntp_key'), 'the older key is not missing once the keys are stated');
});

// ------------------------------------------------------------ syslog: static and simulated

// (the last column: where it goes when it runs, else what the finding says to write)
for (const [what, row, collector, runs, port] of [
  ['a plain host to a UDP 514 collector', '10.0.0.9', '', true, 'udp/514'],
  ['a row without transport or port is UDP 514 too', '{host: 10.0.0.9, severity: error}', 'port: 514', true, 'udp/514'],
  ['a plain host to a collector on TCP only', '10.0.0.9', 'transport: tcp', false, 'transport: tcp'],
  ['a plain host to a collector on a TCP port of its own', '10.0.0.9', 'transport: tcp, port: 1514', false, 'transport: tcp, port: 1514'],
  ['a plain host to a collector on TLS only', '10.0.0.9', 'transport: tls', false, 'transport: tls'],
  ['a plain host to a collector on another UDP port', '10.0.0.9', 'port: 1514', false, 'port: 1514'],
  ['a plain host to a TLS collector that lists it as its sender', '10.0.0.9', 'transport: tls, senders: [r1]', false, 'transport: tls'],
  ['a row without transport or port to a TLS collector', '{host: 10.0.0.9, severity: error}', 'transport: tls', false, 'transport: tls'],
  ['a sender only the collector lists follows the collector', '', 'transport: tls, senders: [r1]', true, 'tcp/6514'],
  ['TLS on both sides: 6514', '{host: 10.0.0.9, transport: tls}', 'transport: tls', true, 'tcp/6514'],
  ['TCP on both sides, a port of its own', '{host: 10.0.0.9, transport: tcp, port: 1514}', 'transport: tcp, port: 1514', true, 'tcp/1514'],
  ['TCP to a UDP collector', '{host: 10.0.0.9, transport: tcp}', '', false, 'transport: udp'],
  ['another port', '{host: 10.0.0.9, port: 1514}', '', false, 'port: 514'],
  ['plain TCP to the TLS port', '{host: 10.0.0.9, transport: tcp, port: 6514}', 'transport: tls', false, 'transport: tls'],
  ['a mismatch the collector lists as its sender', '{host: 10.0.0.9, transport: tcp}', 'senders: [r1]', false, 'transport: udp'],
]) test(`syslog, ${what}: ${runs ? 'one connection' : 'none'}, statically and in the simulation`, () => {
  const m = model(NET({ logging: `syslog_servers: [${row}]`, srv: `syslog: {${collector}}` }));
  const im = I.impliedConnections(m);
  const c = im.connections.filter((x) => x.kind === 'syslog');
  const s = sim(m);
  s.runTo(60000);
  const mismatch = CK.runChecks(m).filter((f) => f.id === 'server-setting-mismatch' || f.check === 'server-setting-mismatch');
  assert.deepEqual(c.map((x) => `${x.transport}/${x.ports.join()}`), runs ? [port] : []);
  assert.deepEqual(pairs(s, 'syslog'), runs ? ['r1>srv'] : []);
  assert.equal(C.serviceClients(m, 'srv', 'syslog').length, runs ? 1 : 0);
  assert.equal(mismatch.length, runs ? 0 : 1);
  if (!runs) {
    assert.match(im.unresolved.map((u) => u.text).join(), /srv listens on (UDP|TCP|TLS) \d+, not (UDP|TCP) \d+/);
    assert.ok(mismatch[0].message.includes(`: write ${port} in the server’s row`), mismatch[0].message);
    // (following the message ends the mismatch)
    const host = row.replace(/^\{host: ([^,}]+).*$/, '$1');
    const fixed = model(NET({ logging: `syslog_servers: [{host: ${host}, ${port}}]`, srv: `syslog: {${collector}}` }));
    assert.deepEqual(CK.runChecks(fixed).filter((f) => f.id === 'server-setting-mismatch' || f.check === 'server-setting-mismatch'), []);
    assert.equal(I.impliedConnections(fixed).connections.filter((x) => x.kind === 'syslog').length, 1);
  } else {
    assert.ok(L.deviceListening(m, 'srv', undefined).rules.some((r) => `${r.proto}/${r.from}` === port), 'the port is open');
    assert.ok(s.sessions('r1', 'syslog', 'srv').some((x) => x.up), 'messages arrive');
  }
});

test('syslog over TCP to a server whose written listening ports leave the port out: refused in the simulation, as over UDP', () => {
  for (const [collector, open, row] of [['transport: tcp, port: 1514', 'tcp/1514', '{host: 10.0.0.9, transport: tcp, port: 1514}'], ['', 'udp/514', '10.0.0.9']]) for (const [listening, up] of [[open, true], ['tcp/22', false]]) {
    const s = sim(model(NET({ logging: `syslog_servers: [${row}]`, srv: `syslog: {${collector}}` }).replace('  - id: srv\n', `  - id: srv\n    simulation: {listening: "${listening}"}\n`)));
    s.runTo(60000);
    assert.equal(s.sessions('srv', 'syslog', 'r1').some((x) => x.device === 'srv' && x.up), up, `${open}, listening on ${listening}`);
  }
});

// ------------------------------------------------------------ NTS: static and simulated

test('NTS: the key exchange (TCP 4460) and NTP, both drawn and both run; no time is asked for before the keys', () => {
  const m = model(NET({ logging: 'ntp_servers: [{host: 10.0.0.9, nts: true}]', srv: 'ntp: {stratum: 1, nts: true}' }));
  assert.deepEqual(I.impliedConnections(m).connections.map((c) => `${c.kind} ${c.transport}/${c.ports.join()} ${c.run}`).sort(), ['ntp udp/123 relation', 'nts tcp/4460 relation']);
  assert.ok(L.deviceListening(m, 'srv', undefined).rules.some((r) => r.proto === 'tcp' && r.from === 4460));
  assert.equal(T.ntpSource(m, 'r1').verdict, 'satisfied');
  const s = sim(m);
  const log = [];
  for (let t = 0; t <= 200000; t += 50) {
    s.runTo(t);
    if (s.ntp.synchronized('r1')) break;
    log.push([t, s.sessions('r1', 'ntp', 'srv').some((x) => x.up), s.sessions('r1', 'nts-ke', 'srv').some((x) => x.up)]);
  }
  assert.ok(s.ntp.synchronized('r1'), s.ntp.text('r1'));
  assert.ok(log.length > 0 && log.every(([, ntp, keys]) => !ntp || keys), 'NTP was answered only after the key exchange');
  assert.deepEqual(pairs(s, 'nts-ke'), ['r1>srv']);
});

for (const [what, srv, more] of [
  ['a server without NTS', 'ntp: {stratum: 1}', false],
  ['a server whose listening ports leave TCP 4460 out', 'ntp: {stratum: 1, nts: true}', true],
]) test(`NTS, ${what}: no time, statically and in the simulation`, () => {
  const text = NET({ logging: 'ntp_servers: [{host: 10.0.0.9, nts: true}]', srv });
  // (the server's `listening` attribute closes TCP 4460 and keeps UDP 123 open)
  const m = model(more ? text.replace('    services: {ntp: {stratum: 1, nts: true}}', '    services: {ntp: {stratum: 1, nts: true}}\n    simulation: {listening: "udp/123"}') : text);
  const v = T.ntpSource(m, 'r1');
  assert.notEqual(v.verdict, 'satisfied', v.text);
  const s = sim(m);
  s.runTo(300000);
  assert.equal(s.ntp.synchronized('r1'), false, s.ntp.text('r1'));
  if (!more) {
    assert.deepEqual(I.impliedConnections(m).connections, []);
    assert.match(I.impliedConnections(m).unresolved.map((u) => u.text).join(), /srv offers no NTS/);
    assert.deepEqual(pairs(s, 'ntp'), []);
    assert.equal(CK.runChecks(m).filter((f) => /by NTS, which that server doesn’t offer/.test(f.message)).length, 1);
  }
});

test('NTS: a client that was powered off exchanges keys again after it boots', () => {
  const m = model(NET({ logging: 'ntp_servers: [{host: 10.0.0.9, nts: true}]', srv: 'ntp: {stratum: 1, nts: true}' }));
  const s = sim(m);
  s.runTo(100000);
  assert.ok(s.ntp.synchronized('r1'));
  const rel = Array.from(s.protocols.sessions.values()).find((x) => x.protocol === 'ntp' && x.initiator).rel;
  assert.equal(s.ntp.waitsForKeys('r1', 'srv', rel), false);
  assert.ok(s.powerOff('r1'));
  s.runTo(110000);
  assert.equal(s.ntp.waitsForKeys('r1', 'srv', rel), true);
  assert.ok(s.powerOn('r1'));
  s.runTo(400000);
  assert.ok(s.ntp.synchronized('r1'), s.ntp.text('r1'));
});

test('syslog over TCP: a client that was powered off opens a new connection, and its messages arrive again', () => {
  const s = sim(model(NET({ logging: 'syslog_servers: [{host: 10.0.0.9, transport: tcp, port: 1514}]', srv: 'syslog: {transport: tcp, port: 1514}' })));
  s.runTo(100000);
  assert.ok(s.powerOff('r1'));
  s.runTo(110000);
  assert.ok(s.powerOn('r1'));
  s.runTo(400000);
  const later = s.events().filter((e) => e.t > 172000 && e.protocol === 'syslog');
  assert.ok(later.some((e) => e.kind === 'message' && /Syslog message/.test(e.detail)), 'it sends again');
  assert.deepEqual(later.filter((e) => /connection collision/.test(e.detail)), []);
});

// ------------------------------------------------------------ the NTP service, one list

test('upstreams take names; one that the model’s server has is that server, any other is outside the model', () => {
  const m = model(NET({ own: 'ntp: {upstreams: [srv.example.net, time.example.org]}', srv: 'ntp: {stratum: 1}' }).replace('  - id: srv\n', '  - id: srv\n    hostname: srv.example.net\n'));
  assert.deepEqual(C.ntpUpstreams(m, 'r1'), ['10.0.0.9', 'time.example.org']);
  const s = sim(m);
  s.runTo(100000);
  assert.ok(s.ntp.synchronized('r1'), s.ntp.text('r1'));
  assert.match(issues(NET({ own: 'ntp: {upstreams: ["no host!"]}' })), /not an IP address or a host name/);
});

test('one list in the export: one written stays where it is, both are merged in the settings, NTP off changes nothing', () => {
  const at = (o) => { const e = exported(model(NET(o))); return [(e.settings || {}).logging?.ntp_servers, e.services?.ntp]; };
  assert.deepEqual(at({ own: 'ntp: {upstreams: [10.0.0.9]}' }), [undefined, { upstreams: ['10.0.0.9'] }]);
  assert.deepEqual(at({ logging: 'ntp_servers: [10.0.0.9]' }), [['10.0.0.9'], undefined]);
  assert.deepEqual(at({ logging: 'ntp_servers: [{host: 10.0.0.9, prefer: true}]', own: 'ntp: {upstreams: [10.0.0.8, 10.0.0.9], allowed_networks: [10.0.0.0/8]}' }), [[{ host: '10.0.0.9', prefer: true }, '10.0.0.8'], { allowed_networks: ['10.0.0.0/8'] }]);
  assert.deepEqual(at({ logging: 'ntp: false, ntp_servers: [10.0.0.9]', own: 'ntp: {upstreams: [10.0.0.8]}' }), [['10.0.0.9'], { upstreams: ['10.0.0.8'] }]);
});

test('an NTP service needs a source: its stratum, its upstreams or the settings’ servers; it answers on its own addresses', () => {
  assert.equal(issues(NET({ logging: 'ntp_servers: [10.0.0.9]', own: 'ntp: {listen: [10.0.0.1]}' })), '');
  assert.match(issues(NET({ own: 'ntp: {listen: [10.0.0.1]}' })), /needs a stratum or an upstream server/);
  assert.match(issues(NET({ logging: 'ntp: false, ntp_servers: [10.0.0.9]', own: 'ntp: {}' })), /needs a stratum or an upstream server/);
  assert.match(issues(NET({ own: 'ntp: {stratum: 2, listen: [10.0.0.77]}' })), /10\.0\.0\.77 is no address of r1/);
  assert.match(issues(NET({ own: 'ntp: {stratum: 2, allowed_networks: [here]}' })), /no network/);
});

// ------------------------------------------------------------ PTP

const PTP = (p) => NET({ own: `ptp: {clock: ordinary, domain: 0, interfaces: [e0], role: source_capable, ${p}}`, srv: `ptp: {clock: ordinary, domain: 0, interfaces: [e0], role: receiver_only, ${p}}` });

test('PTP: the default profile runs; another profile, transport or delay mechanism is configuration only — never a success', () => {
  const ok = model(PTP('profile: default_e2e_udp4, transport: udp4, clock_step: one-step'));
  assert.equal(T.ptpSource(ok, 'srv').verdict, 'satisfied');
  assert.equal(sim(ok).ptp.clocks.size, 2);
  for (const p of ['profile: default_p2p', 'profile: g8275_1', 'profile: aes67, delay_mechanism: p2p', 'profile: default_e2e_udp4, transport: ethernet']) {
    const m = model(PTP(p));
    assert.equal(T.ptpSource(m, 'srv').verdict, 'unsupported', p);
    assert.equal(sim(m).ptp.clocks.size, 0, p);
  }
  assert.deepEqual(exported(model(PTP('profile: aes67, transport: udp4, clock_step: two-step, sync_interval: 125ms'))).services.ptp.transport, 'udp4');
});

test('PTP: a transport or delay mechanism its profile does not have is an error; the default profile keeps its ranges', () => {
  assert.match(issues(PTP('profile: g8275_1, transport: udp4')), /g8275_1 runs over ethernet, not udp4/);
  assert.match(issues(PTP('profile: default_e2e_udp4, delay_mechanism: p2p')), /measures the path e2e, not p2p/);
  assert.match(issues(PTP('profile: default_p2p, transport: udp6')), /has no IPv6 address/);
  assert.notEqual(issues(PTP('profile: default_e2e_udp4, sync_interval: 125ms')), '');
});

// ------------------------------------------------------------ passthrough

test('passthrough: a list of scalars per key, exported in order; an empty or nested one and a secret in any item are refused', () => {
  const at = (v) => NET({ vendor: `\n    x-acme: {"logging host": ${v}}` });
  assert.deepEqual(exported(model(at('[10.0.0.1, 10.0.0.2, true]'))).passthrough['x-acme'], { 'logging host': ['10.0.0.1', '10.0.0.2', 'true'] });
  assert.match(issues(at('[]')), /the list is empty/);
  assert.match(issues(at('[a, [b]]')), /a scalar .* or a list of them/);
  const t = issues(at('[fine, "x key 7 Zq9secret", "snmp-server community Zq9secret RO"]'));
  assert.ok(t.length > 0 && !/Zq9secret/.test(t), t);
  assert.match(issues(at(`[${Array.from({ length: 201 }, (_, i) => 'v' + i).join(', ')}]`)), /too many passthrough entries: at most 200/);
});
