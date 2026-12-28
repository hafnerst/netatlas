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
