// Renaming an object or an interface renames every place of the file that names it (editor/references.ts).
// Every id and interface of every example is renamed: no new error or warning (and, for the first ones, no
// new finding), no old id left,
// and undo gives the file back byte for byte.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { load, root, yaml } from './helpers.mjs';

const { ModelDoc } = load('editor/document.js');
const { runChecks } = load('analysis/checks.js');
const { scalarText } = load('validation/reader.js');

const files = ['examples', 'test/examples'].flatMap((d) => readdirSync(join(root, d)).filter((f) => /\.yaml$/.test(f)).map((f) => `${d}/${f}`));
const KINDS = ['device', 'link', 'network', 'relation', 'group', 'interconnect', 'protocol'];
const NEW = 'zz-renamed';

/** Every error, warning and finding of a document as text, with the new name written as the old one. */
function problems(d, to, from, checks) {
  // (a message lists names sorted by value, so the words are compared in any order)
  // (and two things follow the ids' order: which cable closes a loop, and whose spelling of a MAC is shown)
  const words = (s) => s.replace(/closed by cable [^\s)]+/, 'closed').replace(/\b([0-9a-f]{2})-(?=[0-9a-f]{2})/gi, '$1:').split(/[\s,()]+/).map((w) => (w.endsWith(':') ? w.slice(0, -1) : w)).sort().join(' ');
  const back = (s) => words(to ? s.split(to).join(from) : s);
  const out = [...d.errors, ...d.warnings].map((i) => back(`${i.severity} ${i.message}`));
  if (checks && d.result.model && !d.errors.length) out.push(...runChecks(d.result.model).map((f) => back(`finding ${f.check} ${f.message}`)));
  return out.sort();
}

/** Messages that are new: a multiset difference. */
function added(before, after) {
  const left = new Map();
  for (const m of before) left.set(m, (left.get(m) || 0) + 1);
  return after.filter((m) => (left.get(m) ? (left.set(m, left.get(m) - 1), false) : true));
}

/** Keys whose value is the user's own words or a type, never a reference. */
// (and the keys whose value is a name of another namespace: an interface, a zone, a Wi-Fi network)
const OTHER = ['interfaces', 'members', 'network-interface', 'ingress', 'egress', 'at', 'via', 'wireless_network', 'source', 'users', 'unmanaged'];
const FREE = new Set([...OTHER, 'label', 'description', 'title', 'kind', 'kind_label', 'role', 'name', 'hostname', 'type', 'purpose', 'icon', 'ssid', 'topic', 'publish', 'subscribe', 'id', 'vrf', 'mode', 'signal_role', 'category', 'medium', 'provider', 'connector', 'guest_tagging', 'class', 'attrs', 'settings', 'custom_settings', 'config_profiles', 'port_profiles', 'roles', 'protocol', 'aliases']);
// (a port's own id may be an object's: interface lists are the other test's)

/** Paths of the scalars and keys that still say `old` (as "old", "old:…" or "old/…"), free text apart. */
function leftovers(d, old) {
  const out = [];
  const hit = (s) => s === old || s.startsWith(old + ':') || s.startsWith(old + '/') || s.startsWith(old + ' ');
  const walk = (n, path) => {
    if (n.kind === 'map')
      for (const [k, e] of n.entries) {
        // (keys that are ids: the positions of the layout section)
        if (hit(k) && path[0] === 'layout' && (path[1] === 'physical' || path[1] === 'logical')) out.push(path.concat(k).join('.'));
        if (!FREE.has(k)) walk(e.value, path.concat(k));
      }
    else if (n.kind === 'seq') n.items.forEach((x, i) => walk(x, path.concat(i)));
    else if (hit(scalarText(n) ?? '')) out.push(path.join('.'));
  };
  walk(d.root, []);
  return out;
}

const open = (f) => {
  const d = ModelDoc.fromText(readFileSync(join(root, f), 'utf8'), f, 'file').doc;
  // (keeping the diagram's positions costs an arrangement per edit, and is not what is asked here)
  if (d) d.maintainLayout = () => {};
  return d;
};

test('renaming any object of any example renames what names it', () => {
  let renamed = 0;
  const bad = [];
  for (const f of files) {
    const d = open(f);
    if (!d || !d.result.model) continue;
    const text = d.exportText();
    const full = problems(d, undefined, undefined, true);
    const before = problems(d);
    for (const kind of KINDS)
      for (const e of d.entities(kind)) {
        if (!e.id) continue;
        // (the consistency checks cost the most: every error and warning is compared, the findings for the first two of a kind)
        const checks = e.index < 2;
        const to = `${NEW}-${kind}`;
        d.renameEntity(kind, e.index, to);
        if (d.entities(kind)[e.index]?.id !== to) continue;
        renamed++;
        const more = added(checks ? full : before, problems(d, to, e.id, checks));
        const left = leftovers(d, e.id);
        if (more.length || left.length) bad.push(`${f} ${kind} ${e.id}: ${more.slice(0, 3).join(' | ')} ${left.slice(0, 4).join(' ')}`);
        d.undo();
        assert.equal(d.exportText(), text, `${f}: undo after renaming ${kind} ${e.id}`);
      }
  }
  assert.ok(renamed > 400, `renamed ${renamed} objects`);
  assert.deepEqual(bad.slice(0, 30), [], `${bad.length} renames left problems`);
});

test('renaming any interface of any example renames what names it', () => {
  let renamed = 0;
  const bad = [];
  for (const f of files) {
    const d = open(f);
    if (!d || !d.result.model) continue;
    const text = d.exportText();
    const full = problems(d, undefined, undefined, true);
    const before = problems(d);
    for (let di = 0; di < d.entities('device').length; di++) {
      const dev = d.entities('device')[di].id;
      for (const [n, i] of d.interfaceEntries(di).entries()) {
        if (!i.id) continue;
        const checks = di < 4 && n < 2;
        if (n >= 8) break;
        // (a subinterface keeps its "<port>." part: that is what makes it one)
        const to = /\.\d+$/.test(i.id) ? i.id.replace(/\d+$/, '999') : 'zz9';
        if (!d.renameInterface(i.path, to) && d.text(i.path.concat('id')) !== to && d.text(i.path) !== to) continue;
        renamed++;
        const more = added(checks ? full : before, problems(d, to, i.id, checks));
        const left = leftovers(d, `${dev}:${i.id}`);
        if (more.length || left.length) bad.push(`${f} ${dev}:${i.id}: ${more.slice(0, 3).join(' | ')} ${left.slice(0, 4).join(' ')}`);
        d.undo();
        assert.equal(d.exportText(), text, `${f}: undo after renaming ${dev}:${i.id}`);
      }
    }
  }
  assert.ok(renamed > 700, `renamed ${renamed} interfaces`);
  assert.deepEqual(bad.slice(0, 30), [], `${bad.length} renames left problems`);
});

// Some places take names of more than one kind: a device and a port may share a name, and then renaming one
// must leave the other.
const SHARED = `netatlas: 1
devices:
  - id: inet
    type: server
    interfaces: [{id: eth0, ip: 192.0.2.10/24}]
  - id: link
    type: server
    interfaces: [{id: eth0, ip: 10.0.0.9/24}]
  - id: fw
    type: switch
    layer3: true
    interfaces:
      - {id: inet, routed: true, ip: 192.0.2.1/24}
      - {id: "20", routed: true, ip: 10.0.0.1/24}
    routes:
      - {prefix: 198.51.100.0/24, interface: inet}
    policy:
      default_action: allow
      zones:
        - {name: outside, interfaces: [inet]}
      filter_groups:
        - {name: a, bind: [{at: inet, dir: in}]}
        - {name: v, kind: vlan, bind: [{at: "20", dir: in}]}
    communication_matrix:
      - {id: cm-1, s-host: inet, s-ip: ANY, s-port: ANY, d-host: ANY, d-ip: ANY, d-port: ANY, p-type: IPV4, dir: UNI, action: DENY, ingress: inet, egress: "20", filter-group: a}
    settings:
      management:
        interface: inet
        sources:
          - {service: syslog, interface: inet}
links:
  - {id: l1, a: "fw:inet", b: "inet:eth0"}
  - {id: l2, a: "fw:20", b: "link:eth0"}
views:
  - {id: v1, name: The cable, view: physical, focus: {target: "link:l1"}}
`;

test('a name shared by a device and a port is renamed only as what was renamed', () => {
  const fresh = () => {
    const d = ModelDoc.fromText(SHARED, 'shared.yaml', 'file').doc;
    d.maintainLayout = () => {};
    assert.deepEqual(d.result.errors.map((e) => e.message), []);
    return d;
  };
  const device = (d, id) => d.entities('device').find((e) => e.id === id).index;
  const fwText = (d) => d.exportText().slice(d.exportText().indexOf('  - id: fw'), d.exportText().indexOf('links:'));

  // the device "inet": its cable end and the row's host, never the firewall's port of that name
  const a = fresh();
  a.renameEntity('device', device(a, 'inet'), 'provider');
  let want = fwText(fresh()).replace('s-host: inet', 's-host: provider');
  assert.equal(fwText(a), want);
  assert.match(a.exportText(), /b: "provider:eth0"/);
  assert.deepEqual(a.result.errors.map((e) => e.message), []);

  // the port "inet": every place of the firewall, never the device of that name
  const b = fresh();
  const port = b.interfaceEntries(device(b, 'fw')).find((i) => i.id === 'inet');
  b.renameInterface(port.path, 'wan');
  want = fwText(fresh()).replaceAll('inet', 'wan').replace('s-host: wan', 's-host: inet');
  assert.equal(fwText(b), want);
  assert.match(b.exportText(), /a: "fw:wan", b: "inet:eth0"/);
  assert.deepEqual(b.result.errors.map((e) => e.message), []);

  // a VLAN filter group's "at" is a VLAN, not the port "20"
  const c = fresh();
  c.renameInterface(c.interfaceEntries(device(c, 'fw')).find((i) => i.id === '20').path, 'lan');
  assert.match(c.exportText(), /kind: vlan, bind: \[\{at: "20", dir: in\}\]/);
  assert.match(c.exportText(), /egress: "?lan"?/);
  assert.match(c.exportText(), /a: "fw:lan"/);

  // a device called "link": a view's "link:l1" is the cable
  const e = fresh();
  e.renameEntity('device', device(e, 'link'), 'box');
  assert.match(e.exportText(), /target: "link:l1"/);
  assert.match(e.exportText(), /b: "box:eth0"/);
});

// A device "d" beside cables, a relation's attributes, an experiment's steps and a view's focus that are written like it.
const ALIKE = (d, extra) => `netatlas: 1
devices:
  - {id: ${d}, type: router, protocols: {ospf: {router_id: 10.0.0.1}}, interfaces: [{id: l1, ip: 10.0.0.1/24}]}
  - {id: p1, type: router, protocols: {ospf: {router_id: 10.0.0.2}}, interfaces: [{id: eth0, ip: 10.0.0.2/24}]}
links:
  - {id: l1, a: "${d}:l1", b: "p1:eth0"}
${extra}`;
const alike = (d, extra) => {
  const doc = ModelDoc.fromText(ALIKE(d, extra), 'alike.yaml', 'file').doc;
  doc.maintainLayout = () => {};
  assert.deepEqual(doc.result.errors.map((e) => e.message), []);
  return doc;
};
const rename = (doc, id, to) => doc.renameEntity('device', doc.entities('device').find((e) => e.id === id).index, to);
const focus = (t) => `views:\n  - {id: v1, name: V, view: physical, focus: {target: "${t}"}}\n`;

test('a relation\u2019s attribute named like a device keeps its name', () => {
  const extra = 'relations:\n  - {id: o, protocol: ospf, endpoints: ["cost:l1", "p1:eth0"], attrs: {area: 0, cost: 10}}\n';
  const d = alike('cost', extra);
  rename(d, 'cost', 'box');
  assert.match(d.exportText(), /attrs: \{area: 0, cost: 10\}/);
  assert.match(d.exportText(), /endpoints: \["box:l1", "p1:eth0"\]/);
  // a value written per device is still renamed
  const e = alike('cost', extra.replace('area: 0, cost: 10', 'area: 0, cost: {cost: 10, p1: 20}, hello.cost: 5'));
  rename(e, 'cost', 'box');
  assert.match(e.exportText(), /cost: \{box: 10, p1: 20\}, hello\.box: 5/);
  // whatever the name: one the code reads or not, a bare key is the attribute's name
  const f = alike('key', extra.replaceAll('cost:l1', 'key:l1').replace('area: 0, cost: 10', 'area: 0, key: 7'));
  rename(f, 'key', 'box');
  assert.match(f.exportText(), /attrs: \{area: 0, key: 7\}/);
  assert.match(f.exportText(), /endpoints: \["box:l1", "p1:eth0"\]/);
});

test('an experiment\u2019s observation of a step names the step, not a device written like it', () => {
  const d = alike('steer', 'experiments:\n  - id: e\n    name: E\n    duration: 30s\n    actions:\n      - {id: steer, at: 0s, do: send, target: steer, to: p1}\n    observe:\n      - {of: send, target: steer, expect: delivered}\n');
  rename(d, 'steer', 'box');
  assert.match(d.exportText(), /\{id: steer, at: 0s, do: send, target: box, to: p1\}/);
  assert.match(d.exportText(), /\{of: send, target: steer, expect: delivered\}/);
  assert.deepEqual(d.result.errors.concat(d.result.warnings).map((e) => e.message), []);
});

test('a view\u2019s focus "kind:id" is never read as a device and its port', () => {
  const a = alike('device', focus('device:p1'));
  rename(a, 'device', 'box');
  assert.match(a.exportText(), /target: "device:p1"/);
  const b = alike('link', focus('link:l1'));
  const dev = b.entities('device').find((e) => e.id === 'link').index;
  b.renameInterface(b.interfaceEntries(dev).find((i) => i.id === 'l1').path, 'wan');
  assert.match(b.exportText(), /target: "link:l1"/);
  assert.match(b.exportText(), /a: "link:wan"/);
});
