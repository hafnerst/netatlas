// One grammar of a port and a port range (src/model/port-spec.ts, FORMAT.md
// "Ports and port ranges"). The policy rules' sport/dport, the separation rules'
// ports and the entries of `listening` / `allow` build on it. Valid specs
// match exactly as the three old parsers did; bad parts are reported.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { root, load, validate } from './helpers.mjs';

const { parsePortRange, parsePortList, portInList, portListProblem } = load('model/port-spec.js');
const { portInSpec, portSpecProblem } = load('model/net-policy.js');
const { portMatches } = load('analysis/separation.js');
const { parsePorts, portRule, portsMatch } = load('analysis/ports.js');

// The old parsers, copied from b3d675b: the reference for "valid specs match as before".
function oldPortInSpec(spec, port) {
  for (const part of spec.split(',')) {
    const m = /^([0-9]{1,5})(?:\s*-\s*([0-9]{1,5}))?$/.exec(part.trim());
    if (!m) continue;
    const lo = Number(m[1]);
    const hi = m[2] !== undefined ? Number(m[2]) : lo;
    if (port >= lo && port <= hi) return true;
  }
  return false;
}
function oldPortMatches(spec, port) {
  if (spec.trim() === 'any') return true;
  return spec.split(',').some((part) => {
    const m = /^\s*(\d+)\s*(?:-\s*(\d+))?\s*$/.exec(part);
    if (!m) return false;
    const lo = Number(m[1]);
    const hi = m[2] !== undefined ? Number(m[2]) : lo;
    return port >= lo && port <= hi;
  });
}
function oldPortRule(raw) {
  const x = raw.trim().toLowerCase();
  if (x === 'icmp' || x === 'any') return { proto: x, from: 0, to: 0 };
  const m = /^(tcp|udp)\/([0-9]{1,5})(?:-([0-9]{1,5}))?$/.exec(x);
  if (!m) return null;
  const from = Number(m[2]);
  const to = m[3] !== undefined ? Number(m[3]) : from;
  if (from < 1 || to > 65535 || to < from) return null;
  return { proto: m[1], from, to };
}

/** every file the specs are collected from: examples, fixtures, tests */
function files(dir) {
  const out = [];
  for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...files(p));
    else if (/\.(ya?ml|mjs)$/.test(e.name)) out.push(p);
  }
  return out;
}
const sources = ['examples', 'test'].flatMap(files).filter((f) => f !== join('test', 'port-grammar.test.mjs'));
const text = sources.map((f) => readFileSync(join(root, f), 'utf8')).join('\n');

/** bare specs ("443", "80,443", "8000-8080"): values of sport / dport / a separation rule's ports */
const bare = new Set();
for (const m of text.matchAll(/\b(?:sport|dport|ports):\s*(?:"([^"\n]*)"|'([^'\n]*)'|([0-9][0-9,\s-]*))\s*(?:[,}\n]|$)/g)) bare.add((m[1] ?? m[2] ?? m[3]).trim());
bare.add('any');
/** entries with a transport: tcp/443, udp/5000-5010, icmp, any */
const entries = new Set(['icmp', 'any']);
for (const m of text.matchAll(/\b(?:tcp|udp)\/[0-9]{1,5}(?:-[0-9]{1,5})?/g)) entries.add(m[0]);

const PROBES = [0, 1, 2, 21, 22, 23, 25, 53, 67, 80, 123, 161, 179, 389, 443, 514, 636, 1812, 3389, 4784, 5000, 5010, 8000, 8080, 8443, 9999, 32767, 65534, 65535];

test('the corpus holds specs of every kind (a table over an empty list proves nothing)', () => {
  assert.ok(bare.size > 8, `bare specs: ${[...bare].join(' | ')}`);
  assert.ok([...bare].some((s) => s.includes('-')) && [...bare].some((s) => s.includes(',')), 'a range and a list');
  assert.ok(entries.size > 8);
});

test('every valid bare spec of the examples, fixtures and tests matches exactly as before', () => {
  let valid = 0;
  for (const s of bare) {
    if (s === 'any') {
      for (const p of PROBES) assert.equal(portMatches(s, p), oldPortMatches(s, p), `any @ ${p}`);
      continue;
    }
    if (portListProblem(s)) continue; // not valid: the next test
    valid++;
    for (const p of PROBES) {
      assert.equal(portInSpec(s, p), oldPortInSpec(s, p), `portInSpec "${s}" @ ${p}`);
      assert.equal(portMatches(s, p), oldPortMatches(s, p), `portMatches "${s}" @ ${p}`);
    }
  }
  assert.ok(valid > 5, 'valid specs were compared');
});

test('a spec of the corpus is either valid, or reported with its part (nothing is skipped silently)', () => {
  for (const s of bare) {
    if (s === 'any') continue;
    const bad = parsePortList(s).filter((p) => p.problem);
    assert.equal(portListProblem(s) === null, bad.length === 0, s);
    // what the old policy check accepted as valid is still valid
    if (bad.length === 0) assert.equal(portSpecProblem(s), null, s);
  }
});

test('every entry with a transport parses as before', () => {
  for (const e of entries) assert.deepEqual(portRule(e), oldPortRule(e), e);
  for (const e of ['tcp/0', 'tcp/65536', 'udp/90-80', 'tcp/1-65535', 'tcp/ 80', 'tcp/80 -90', 'tcp/', 'tcp/1-2-3', 'TCP/443', 'tcp/00443', 'udp/123456']) assert.deepEqual(portRule(e), oldPortRule(e), e);
  const l = parsePorts('tcp/443, udp/53, icmp');
  assert.ok(portsMatch(l.list, 'tcp', 443) && !portsMatch(l.list, 'tcp', 53));
});

test('a port and a range: 1–65535, low to high, spaces around the dash', () => {
  assert.deepEqual(parsePortRange('443'), { from: 443, to: 443 });
  assert.deepEqual(parsePortRange(' 8000 - 8080 '), { from: 8000, to: 8080 });
  assert.deepEqual(parsePortRange('1-65535'), { from: 1, to: 65535 });
  for (const bad of ['0', '65536', '99999', '123456', '90-80', '0-10', '1-65536', '80-', '-80', 'http', '', '1 2', '1--2']) assert.equal(parsePortRange(bad), null, bad);
});

test('a bad part matches nothing, in all three places alike; the good parts still match', () => {
  const spec = '80, 70000, x, 90-80, 443';
  for (const p of [80, 443]) {
    assert.ok(portInSpec(spec, p) && portMatches(spec, p) && portInList(spec, p), `port ${p}`);
  }
  for (const p of [0, 81, 100, 65535]) assert.ok(!portInSpec(spec, p) && !portMatches(spec, p) && !portInList(spec, p), `port ${p}`);
  // a range with an out-of-range end no longer matches the ports below it
  assert.equal(portInSpec('100-70000', 443), false);
  assert.equal(portMatches('100-70000', 443), false);
  assert.deepEqual(parsePortList('80, x, 0, 90-80').map((p) => p.problem), [undefined, 'syntax', 'range', 'range']);
  assert.match(portListProblem('80, 0'), /"0" is out of 1–65535/);
  assert.match(portListProblem('80, x'), /"x" is no port/);
  assert.equal(portListProblem('80, 8000-8080'), null);
});

test('parsing a limit-sized input is linear', () => {
  const long = '1' + ' '.repeat(100000) + 'x';
  const t0 = Date.now();
  parsePortList(long);
  parsePortList(('80,' + ' ').repeat(20000) + 'x');
  assert.ok(Date.now() - t0 < 1000);
});

import { readFileSync as read } from 'node:fs';
/** the filtering-bridge example with the first rule's ports replaced */
const EXAMPLE = read(join(root, 'test', 'examples', 'separation-filtering.yaml'), 'utf8');
const MODEL = (ports) => {
  const m = /^(\s*ports: )"?[^\n]*$/m.exec(EXAMPLE);
  assert.ok(m, 'the example has a rule with ports');
  return EXAMPLE.replace(m[0], m[1] + ports);
};

test('a separation rule\'s ports: out of range is a warning naming the part; a syntax error stays an error', () => {
  const ok = validate.loadModel(MODEL('"80, 443"'));
  const range = validate.loadModel(MODEL('"80, 70000"'));
  const syntax = validate.loadModel(MODEL('"80, http"'));
  const messages = (r, k) => r[k].map((i) => i.message).join('\n');
  assert.deepEqual(ok.errors, [], messages(ok, 'errors'));
  assert.equal(ok.warnings.filter((e) => /out of 1–65535/.test(e.message)).length, 0);
  assert.ok(range.warnings.some((w) => /"70000" is out of 1–65535/.test(w.message) && /rule "office-web"/.test(w.message)), messages(range, 'warnings') + messages(range, 'errors'));
  assert.ok(!range.errors.some((e) => /ports/.test(e.path || '')), 'the file still loads');
  assert.ok(range.model, 'the model loads');
  assert.ok(syntax.errors.some((e) => /is not a list of ports/.test(e.message)));
});

test('a policy rule\'s ports: a bad part is reported as before (an error), with the shared text', () => {
  assert.equal(portSpecProblem('80,443'), null);
  assert.equal(portSpecProblem('70000'), '"70000" is out of 1–65535 or reversed');
  assert.equal(portSpecProblem('web'), '"web" is no port or range (443, 8000-8080)');
});
