// "Move to NTP servers" (editor/settings-doc.ts): a network device's NTP upstreams join its one list of NTP servers in one
// step; the rows and a profile's servers are kept, a server named twice is not added, and what can't move says why.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root } from './helpers.mjs';

const { ModelDoc } = await import(pathToFileURL(join(root, 'build', 'js', 'editor', 'document.js')).href);
const model = (logging, upstreams, extra = '') => `netatlas: 1
title: t
config_profiles:
  - {id: base, settings: {logging: {ntp_servers: [10.0.0.1]}}}
devices:
  - id: r1
    type: router
${extra}${logging ? `    settings: {logging: ${logging}}\n` : ''}    services: {ntp: {upstreams: [${upstreams}]}}
    interfaces: [{id: p1}]
`;
const open = (text) => ModelDoc.fromText(text, 'x.yaml', 'file').doc;
const body = (doc) => doc.exportText().split('\nlayout:')[0];

test('the upstreams join the list after its own entries; a row stays a row, a repeated server is not added; one undo', () => {
  const text = model('{ntp_servers: [{host: 10.0.0.1, prefer: true}]}', '10.0.0.1, 10.0.0.2');
  const doc = open(text);
  const before = body(doc);
  assert.equal(doc.ntpMoveProblem(0), '');
  assert.equal(doc.moveNtpUpstreams(0), 1);
  assert.match(body(doc), /ntp_servers: \[\{host: 10\.0\.0\.1, prefer: true\}, 10\.0\.0\.2\]/);
  assert.ok(!/upstreams/.test(body(doc)));
  assert.equal(doc.errors.length, 0, doc.errors.map((e) => e.message).join());
  doc.undo();
  assert.equal(body(doc), before);
});

test('an address spelled another way is the same server, as in the export', () => {
  const doc = open(model('{ntp_servers: ["2001:db8::1", time.example.net]}', '"2001:DB8:0::1", TIME.example.net'));
  assert.equal(doc.moveNtpUpstreams(0), 0);
  assert.match(body(doc), /ntp_servers: \["?2001:db8::1"?, time\.example\.net\]/);
  assert.ok(!/upstreams/.test(body(doc)));
});

test('without settings of its own the device gets them; a profile’s servers are kept', () => {
  const plain = open(model('', '10.0.0.2'));
  assert.equal(plain.moveNtpUpstreams(0), 1);
  assert.match(body(plain), /ntp_servers:\s*(\[10\.0\.0\.2\]|- 10\.0\.0\.2)/);
  assert.equal(plain.errors.length, 0);
  const prof = open(model('', '10.0.0.2', '    profiles: [base]\n'));
  assert.equal(prof.moveNtpUpstreams(0), 1);
  assert.match(body(prof).split('devices:')[1], /10\.0\.0\.1[\s\S]*10\.0\.0\.2/);
});

test('NTP that is off and a full list refuse the move and change nothing', () => {
  for (const [logging, why] of [['{ntp: false, ntp_servers: [10.0.0.1]}', /NTP is off/], [`{ntp_servers: [${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `10.0.1.${n}`).join(', ')}]}`, /at most 8/]]) {
    const doc = open(model(logging, '10.0.0.2'));
    const before = body(doc);
    assert.match(doc.ntpMoveProblem(0), why);
    assert.equal(doc.moveNtpUpstreams(0), -1);
    assert.equal(body(doc), before);
  }
});
