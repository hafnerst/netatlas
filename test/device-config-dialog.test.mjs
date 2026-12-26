// The dialog of "Export device configuration…": what the file leaves out is grouped by part of the configuration,
// entries with one reason share a line, and none is lost.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers.mjs';

const { leftOutByArea } = load('ui/device-config-dialog');

test('entries are grouped by part, in one fixed order, and one reason is one line', () => {
  const items = [
    { what: 'relations.gre1.key', why: 'no place' },
    { what: 'interfaces.Gi0/1.100.attrs', why: 'free-form' },
    { what: 'interfaces.Gi0/2.attrs', why: 'free-form' },
    { what: 'interfaces.Gi0/2.mac', why: 'a MAC address' },
    { what: 'attrs', why: 'free-form' },
    { what: 'nat_rules.nat-1.s-host', why: 'not resolved' },
    { what: 'policy.input', why: 'not filtered' },
  ];
  const out = leftOutByArea(items);
  assert.deepEqual(out.map((a) => [a.title, a.count]), [['The device itself', 1], ['Interfaces and VLANs', 3], ['Filter rules and NAT', 2], ['Relations', 1]]);
  assert.deepEqual(out[1].lines, [{ whats: ['interfaces.Gi0/1.100.attrs', 'interfaces.Gi0/2.attrs'], why: 'free-form' }, { whats: ['interfaces.Gi0/2.mac'], why: 'a MAC address' }]);
});

test('a path of an unknown part is still listed; nothing is lost or repeated', () => {
  const items = ['new_part.x', 'services.vpn', 'protocols.srv6', 'settings.x', 'dns_names', 'constructor.y'].map((what, i) => ({ what, why: 'reason ' + (i % 2) }));
  const all = leftOutByArea(items).flatMap((a) => a.lines.flatMap((l) => l.whats.map((w) => `${w}|${l.why}`)));
  assert.deepEqual(all.slice().sort(), items.map((f) => `${f.what}|${f.why}`).sort());
  assert.deepEqual(leftOutByArea([]), []);
});
