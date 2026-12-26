// The filter-group binding input's logic (src/ui/binding-note.ts): suggestions, how a typed binding is classified (ANY, an
// existing port, zone or VLAN, or an information note for anything else), and the prefix-first matching.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';

const B = load('ui/binding-note.js');

const YAML = `netatlas: 1
title: bindings
devices:
  - id: sw1
    type: switch
    policy:
      default_action: deny
      zones: [{name: lan, interfaces: [p1]}]
    interfaces:
      - {id: p1, vlans: 10}
      - {id: p2, vlans: [10, 20]}
`;
const dev = () => validate.loadModel(YAML).model.index.devices.get('sw1');

test('suggestions: VLANs for a vlan group, ANY, ports and zones for the others', () => {
  assert.deepEqual(B.bindingSuggestions(dev(), 'vlan'), ['10', '20']);
  assert.deepEqual(B.bindingSuggestions(dev(), 'port'), ['ANY', 'p1', 'p2', 'lan']);
});

test('a binding that names something of the device is existing; anything else is an information note, never an error', () => {
  assert.equal(B.bindingNote(dev(), 'port', 'p2').state, 'existing');
  assert.match(B.bindingNote(dev(), 'port', 'p2').text, /existing port p2/);
  assert.match(B.bindingNote(dev(), 'port', 'lan').text, /existing zone lan/);
  assert.equal(B.bindingNote(dev(), 'port', 'ANY').state, 'any');
  assert.equal(B.bindingNote(dev(), 'vlan', '20').state, 'existing');
  const u = B.bindingNote(dev(), 'vlan', '30');
  assert.equal(u.state, 'unknown');
  assert.match(u.text, /no such VLAN on sw1: it matches nothing \(kept as typed\)/);
  assert.match(B.bindingNote(dev(), 'port', 'p9').text, /no such port or zone on sw1/);
  assert.equal(B.bindingNote(dev(), 'port', '  ').state, 'empty');
});

test('typing offers the matches, a prefix first: "2" on a 24-port list offers 2, 20–24, then 12', () => {
  const ports = Array.from({ length: 24 }, (_, i) => String(i + 1));
  assert.deepEqual(B.matchingSuggestions(ports, '2'), ['2', '20', '21', '22', '23', '24', '12']);
  assert.deepEqual(B.matchingSuggestions(['ANY', 'p1'], ''), ['ANY', 'p1']);
});

test('hostile text is classified as text and never executed: markup stays a plain unknown binding', () => {
  const n = B.bindingNote(dev(), 'port', '<img src=x onerror=alert(1)>');
  assert.equal(n.state, 'unknown');
  assert.equal(n.text.indexOf('<'), -1, 'the note never echoes the typed text');
  assert.equal(B.BINDING_MAX, 64);
});
