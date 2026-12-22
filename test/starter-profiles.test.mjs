// The starter profiles (src/model/starter-profiles.ts): every setting is in the catalog, fits the profile's kind and
// grammar, no secrets or site data, and a model that lists them validates without errors.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, validate } from './helpers.mjs';

const K = load('model/settings-catalog.js');
const P = load('model/starter-profiles.js');

const entries = (p) => Object.entries(p.settings).flatMap(([cat, o]) => Object.entries(o).map(([name, v]) => [`${cat}.${name}`, v]));

test('the seven starter profiles exist, with unique ids, a purpose, and the right kind', () => {
  assert.deepEqual(P.STARTER_PROFILES.map((p) => p.id), ['hardening', 'campus-access-switch', 'core-router', 'user-port', 'uplink', 'ap-port', 'server-port']);
  assert.equal(new Set(P.STARTER_PROFILES.map((p) => p.id)).size, 7);
  for (const p of P.STARTER_PROFILES) {
    assert.ok(p.label && p.purpose.length > 20 && p.purpose.length < 120, p.id);
    assert.match(p.id, /^[a-z0-9-]+$/);
    assert.ok(entries(p).length >= 2, p.id);
  }
  assert.deepEqual(P.STARTER_PROFILES.filter((p) => p.kind === 'port').map((p) => p.id), ['user-port', 'uplink', 'ap-port', 'server-port']);
});

test('every value is a catalog setting of a fitting scope and passes the value grammar; no secret, host or VLAN', () => {
  for (const p of P.STARTER_PROFILES) {
    for (const [id, v] of entries(p)) {
      const def = K.catalogSetting(id);
      assert.ok(def, `${p.id}: ${id} is in the catalog`);
      assert.ok(!def.home, `${p.id}: ${id} has its own model key`);
      if (p.kind === 'port') assert.equal(def.scope, 'interface', `${p.id}: ${id} is a port setting`);
      assert.ok(def.scope !== 'vlan', `${p.id}: ${id}`);
      assert.ok(!['secret', 'table', 'banner', 'vlanmap'].includes(def.type.kind), `${p.id}: ${id} holds site data or a secret`);
      assert.ok(!(def.type.kind === 'list' && ['host', 'cidr', 'vlan'].includes(def.type.item)), `${p.id}: ${id} is site data`);
      const r = K.checkValue(def, v);
      assert.deepEqual(r.problems, [], `${p.id}: ${id}`);
    }
  }
});

test('a model that lists the profiles validates without errors; a router skips the switch-only settings silently', () => {
  const t = `netatlas: 1
title: starters
config_profiles:
${P.STARTER_PROFILES.filter((p) => p.kind === 'config').map((p) => `  - id: ${p.id}\n    settings: ${JSON.stringify(p.settings)}`).join('\n')}
port_profiles:
${P.STARTER_PROFILES.filter((p) => p.kind === 'port').map((p) => `  - id: ${p.id}\n    settings: ${JSON.stringify(p.settings)}`).join('\n')}
devices:
  - id: r1
    type: router
    profiles: [hardening, core-router]
    interfaces: [{id: e0, ip: 10.0.0.1/24}]
  - id: sw1
    type: switch
    profiles: [hardening, campus-access-switch]
    interfaces: [{id: p1, vlans: 1, profiles: [user-port]}, {id: p2, vlans: 1, profiles: [uplink]}]
links:
  - {id: l1, a: "r1:e0", b: "sw1:p2"}
`;
  const m = validate.loadModel(t);
  assert.deepEqual(m.errors.map((e) => e.message), []);
  const r = m.model.index.devices.get('r1');
  const eff = K.effectiveSettings(m.model, r);
  assert.equal(eff.get('management.telnet').value, false);
  assert.equal(eff.get('l3.ecmp_max_paths').value, 4);
  assert.ok(!eff.has('l2.trunk_negotiation'), 'a switch setting is not on a router');
  const sw = m.model.index.devices.get('sw1');
  assert.equal(K.effectiveSettings(m.model, sw, 'p1').get('l2.bpdu_guard').value, true);
});
