// Notes (description) and attributes are found and shown: the first line in every hover text, and Find
// searches them after the matches of a name. (The pencil marks, the Objects filter and the form are in the
// self-test section notes-visible.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validate, queries, panels } from './helpers.mjs';

const TEXT = `netatlas: 1
devices:
  - id: a
    type: router
    description: "Core router of the east wing.\\nSecond line."
    attrs: {serial: SN-99817, rack_unit: U12}
    interfaces: [{id: e0, ip: 10.0.0.1/24, description: Uplink to the ISP}]
  - {id: serial-box, type: router, interfaces: [{id: e0, ip: 10.0.0.2/24}]}
  - {id: c, type: router, interfaces: [{id: e0, ip: 10.0.0.3/24}], routes: [{prefix: 192.168.9.0/24, via: 10.0.0.2, description: Backup path}]}
links:
  - {id: l1, a: "a:e0", b: "serial-box:e0", description: "Patch panel 3, port 12"}
networks:
  - {id: lan, label: LAN, cidr: 10.0.0.0/24, description: The office network}
groups:
  - {id: g1, label: East, kind: site, description: The east site}
`;
const model = () => {
  const r = validate.loadModel(TEXT);
  assert.deepEqual(r.errors.map((e) => e.message), []);
  return r.model;
};

test('noteLine: the first non-empty line, clipped to about 80 characters', () => {
  assert.equal(panels.noteLine(undefined), '');
  assert.equal(panels.noteLine('\n  First line\nSecond'), 'First line');
  const long = panels.noteLine('x'.repeat(200));
  assert.ok(long.length <= 80 && long.endsWith('…'), long);
});

test('the hover text of every kind ends with the first line of its note', () => {
  const m = model();
  const last = (ref) => panels.tooltipFor(m, ref).slice(-1)[0];
  assert.equal(last('device:a'), 'Core router of the east wing.');
  assert.equal(last('link:l1'), 'Patch panel 3, port 12');
  assert.equal(last('network:lan'), 'The office network');
  assert.equal(last('group:g1'), 'The east site');
  assert.ok(panels.tooltipFor(m, 'iface:a:e0').indexOf('Uplink to the ISP') >= 0);
  assert.ok(!panels.tooltipFor(m, 'device:serial-box').some((l) => /wing/.test(l)), 'no note, no line');
  assert.ok(!panels.tooltipFor(m, 'device:a').some((l) => /Second line/.test(l)), 'only the first line');
});

test('Find searches notes and attribute values, below the matches of a name', () => {
  const m = model();
  const refs = (q) => queries.search(m, q, 50).map((h) => h.ref);
  assert.deepEqual(refs('sn-99817'), ['device:a'], 'an attribute value');
  assert.ok(refs('rack_unit').indexOf('device:a') >= 0, 'an attribute name');
  assert.ok(refs('east wing').indexOf('device:a') >= 0, 'a word of a note');
  assert.ok(refs('patch panel').indexOf('link:l1') >= 0, 'a cable’s note');
  assert.ok(refs('backup path').some((r) => /^route:/.test(r)), 'a route’s note');
  assert.ok(refs('uplink to the isp').indexOf('iface:a:e0') >= 0, 'a port’s note');
  assert.ok(refs('office network').indexOf('network:lan') >= 0, 'a network’s note');
  // "serial": the device whose name has it comes first, the one with a serial attribute after it
  const r = refs('serial');
  assert.ok(r.indexOf('device:serial-box') >= 0 && r.indexOf('device:a') > r.indexOf('device:serial-box'), r.join());
});
