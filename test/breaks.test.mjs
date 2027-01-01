// Under What breaks: the services and requirements a failure breaks (analysis/breaks.ts), and failure domains as one switch
// (analysis/onoff.ts `domainSwitches`). Both use the rules of the what-if, which this compares with.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { load, model, validate } from './helpers.mjs';

const O = load('analysis/onoff.js');
const B = load('analysis/breaks.js');
const W = load('analysis/whatif.js');
const FT = load('analysis/sim/failover-time.js');
const files = readdirSync(new URL('../examples/', import.meta.url)).filter((f) => f.endsWith('.yaml')).sort();
const example = (f) => validate.loadModel(readFileSync(new URL('../examples/' + f, import.meta.url), 'utf8')).model;
const breaks = (m, refs) => {
  const i = O.onOffImpact(m, refs);
  return B.serviceBreaks(m, i.off, i.result);
};

const NET = `netatlas: 1
devices:
  - id: sw
    type: switch
    interfaces: [{id: p1, vlans: [1]}, {id: p2, vlans: [1]}, {id: p3, vlans: [1]}, {id: p4, vlans: [1]}]
  - id: ns
    type: server
    interfaces: [{id: e, ip: 10.0.0.53/24}]
    services: {dns: {zones: [{name: lab.example}]}}
  - id: ns2
    type: server
    interfaces: [{id: e, ip: 10.0.0.54/24}]
    services: {dns: {zones: [{name: lab.example}]}}
  - id: a
    type: server
    interfaces: [{id: e, ip: 10.0.0.1/24}]
    dns_servers: [10.0.0.53]
  - id: b
    type: server
    interfaces: [{id: e, ip: 10.0.0.2/24}]
    dns_servers: [10.0.0.53, 10.0.0.54]
links:
  - {id: l1, a: "sw:p1", b: "ns:e"}
  - {id: l2, a: "sw:p2", b: "a:e"}
  - {id: l3, a: "sw:p3", b: "b:e"}
  - {id: l4, a: "sw:p4", b: "ns2:e"}
failure_domains:
  - {id: rack, label: Rack A, kind: rack, members: [ns, l3]}
expectations:
  - {id: a-ns, name: a reaches the name server, expect: available, from: a, to: ns}
  - {id: a-b, name: a reaches b, expect: available, from: a, to: b}
`;

test('a name server off: who has no other loses the service, a requirement about it is no longer met', () => {
  const m = model(NET);
  const r = breaks(m, ['device:ns']);
  assert.deepEqual(r.services.map((s) => [B.serviceBreakText(s), s.devices]), [['Name resolution lost for 1 device', ['a']]]);
  assert.deepEqual(r.requirements.map((x) => [x.id, x.isolation]), [['a-ns', false]]);
  // the requirement whose own source is off comes last
  assert.deepEqual(breaks(m, ['device:a', 'device:ns']).requirements.map((x) => x.sourceDown), [true, true]);
  const swapped = model(NET.replace('{id: a-b,', '{id: b-ns, name: b reaches the name server, expect: available, from: b, to: ns}\n  - {id: a-b,'));
  assert.deepEqual(breaks(swapped, ['device:a', 'device:ns']).requirements.map((x) => [x.id, x.sourceDown]), [['b-ns', false], ['a-b', true], ['a-ns', true]]);
  // a device that is off itself is not "without a service"
  assert.deepEqual(breaks(m, ['device:ns', 'device:a']).services, []);
  assert.deepEqual(breaks(m, ['device:ns2']), { services: [], requirements: [], undecided: [], notEvaluated: 0, stated: r.stated });
});

test('the lines say what the what-if finds, for every device of every example with services or requirements', () => {
  let compared = 0;
  let lost = 0;
  for (const f of files) {
    const m = example(f);
    // (the devices others depend on are the ones worth asking about, a few per example)
    const providers = Array.from(new Set(load('analysis/dependencies.js').serviceDependencies(m).flatMap((d) => d.options.map((o) => o.provider)).filter(Boolean))).sort().slice(0, 3);
    for (const d of providers) {
      const w = W.whatIf(m, ['device:' + d], { exact: true });
      const r = breaks(m, ['device:' + d]);
      const want = new Set(w.deps.filter((x) => x.change === 'unavailable').map((x) => `${x.dep.kind} ${x.dep.consumer}`));
      const got = r.services.filter((s) => s.state === 'lost').flatMap((s) => s.devices.map((c) => `${s.kind} ${c}`));
      assert.deepEqual(got.sort(), Array.from(want).sort(), `${f}: ${d}`);
      assert.deepEqual(r.requirements.map((x) => x.id).sort(), w.expectations.filter((x) => x.change === 'availability-lost' || x.change === 'isolation-violated').map((x) => x.after.id).sort(), `${f}: ${d}`);
      compared++;
      lost += got.length;
    }
  }
  assert.ok(compared > 15 && lost > 10, `${compared} compared, ${lost} lost`);
});

test('a failure domain is one switch: its members go off together, as the what-if of the domain says', () => {
  const m = model(NET);
  assert.deepEqual(O.domainSwitches(m).map((d) => [d.domain.id, d.refs]), [['rack', ['device:ns', 'link:l3']]]);
  let domains = 0;
  for (const f of files) {
    const ex = example(f);
    for (const { domain, refs } of O.domainSwitches(ex)) {
      domains++;
      assert.deepEqual(O.onOffImpact(ex, refs).off, W.whatIf(ex, [domain.id]).refs, `${f}: ${domain.id}`);
    }
  }
  assert.ok(domains >= 9, `${domains} domains`);
});

test('a relation of a domain goes off with it, in the impact and in the measurement; it has no switch of its own', () => {
  const m = model(NET.replace('members: [ns, l3]', 'members: [ns, up]').replace('failure_domains:', 'relations:\n  - {id: up, protocol: https, endpoints: [a, b]}\nfailure_domains:'));
  const [d] = O.domainSwitches(m);
  assert.deepEqual(d.refs, ['device:ns', 'relation:up']);
  assert.equal(O.switchable(m, 'relation:up'), false);
  const i = O.onOffImpact(m, d.refs);
  assert.equal(i.result.relations.get('up'), 'down');
  assert.deepEqual(FT.failoverTimeline(m, i.off, { settleMs: 5000, horizonMs: 5000, maxPairs: 1 }).off, d.refs);
});

test('many requirements with a failure condition each: a bounded number is evaluated, the rest is counted', () => {
  const ids = [...Array(200).keys()];
  const extra = ids.map((i) => `  - {id: n${i}, type: server, interfaces: [{id: e, ip: 10.0.1.${i + 1}/24}]}`).join('\n');
  const exp = ids.map((i) => `  - {id: r${i}, name: requirement ${i}, expect: available, from: a, to: b, failure: [n${i}]}`).join('\n');
  const m = model(NET.replace('links:', `${extra}\nlinks:`) + exp + '\n');
  const r = breaks(m, ['device:b']);
  assert.equal(r.notEvaluated, 202 - 41, 'the two without a condition share one of the 40');
  assert.equal(r.requirements.length, 41 - 1, 'a-b and 39 of the others');
  assert.equal(r.stated, 202 + breaks(model(NET), ['device:b']).stated - 2);
});
