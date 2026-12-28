// Enforces the layer structure documented in docs/ARCHITECTURE.md:
// every import in src/ must point to the same layer or to a layer that the
// importing layer may depend on. Type-only imports count too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, posix } from 'node:path';
import { root } from './helpers.mjs';

/** layer -> layers it may import (besides itself) */
export const ALLOWED = {
  model: [],
  yaml: [],
  analysis: ['model'],
  validation: ['model', 'yaml', 'analysis'],
  layout: ['model'],
  diagram: ['model', 'layout', 'analysis'],
  editor: ['model', 'yaml', 'validation', 'layout', 'analysis'],
  ui: ['model', 'validation', 'layout', 'diagram', 'editor', 'analysis', 'generated'],
  app: ['model', 'yaml', 'validation', 'layout', 'diagram', 'editor', 'ui', 'analysis', 'generated'],
  generated: [],
};

function modules() {
  const out = [];
  const walk = (dir) => {
    for (const e of readdirSync(join(root, 'src', dir), { withFileTypes: true })) {
      const rel = dir ? dir + '/' + e.name : e.name;
      if (e.isDirectory()) walk(rel);
      else if (e.name.endsWith('.ts')) out.push(rel.replace(/\.ts$/, ''));
    }
  };
  walk('');
  return out;
}

function importsOf(id) {
  const src = readFileSync(join(root, 'src', id + '.ts'), 'utf8');
  const specs = [...src.matchAll(/(?:from\s+|import\s*\(\s*)'([^']+)'/g)].map((m) => m[1]);
  return specs.map((s) => {
    assert.ok(s.startsWith('.'), `${id}: non-relative import "${s}" (no third-party modules)`);
    return posix.normalize(posix.join(posix.dirname(id), s));
  });
}

test('every module lives in a known layer (no loose files in src/)', () => {
  for (const id of modules()) {
    const layer = id.split('/')[0];
    assert.ok(id.includes('/') && ALLOWED[layer], `${id} is not inside a known layer folder`);
  }
});

test('imports only point to allowed layers', () => {
  const violations = [];
  for (const id of modules()) {
    const layer = id.split('/')[0];
    for (const target of importsOf(id)) {
      const tl = target.split('/')[0];
      if (tl !== layer && !ALLOWED[layer].includes(tl)) violations.push(`${id} -> ${target}`);
    }
  }
  assert.deepEqual(violations, []);
});

test('rendering and UI code never see YAML syntax', () => {
  for (const id of modules().filter((m) => /^(diagram|ui|layout)\//.test(m))) {
    for (const t of importsOf(id)) assert.ok(!t.startsWith('yaml/'), `${id} imports ${t}`);
  }
});

// The protocol simulation (analysis/sim/) is reached through its facade. Its engine modules are
// internal: a refactor of the engine must not reach the UI, validation or the static analysis.
// The definitions both sides share (the network as the simulation runs it, the port-rule grammar,
// what a device listens on, a relation's profile) live in analysis/ core modules. See
// docs/ARCHITECTURE.md, "The simulation facade". Shrink these lists; don't grow them.
/** what ui/ and app/ may import from analysis/sim/, and why */
export const SIM_FACADE = {
  simulation: 'the facade: Simulation, and the names the presentation reads (re-exported there)',
  types: 'the records the simulation reports: events, flights, table rows',
  pacing: "the presentation's pacing of the dots",
  experiment: "the Experiments workspace's runner, a facade over Simulation of its own",
  'failover-time': "Analyze's failover timeline, measured on a Simulation of its own through its public methods only",
  'test-plan': 'the Send test the form edits: kinds, deliveries, limits',
  params: "the registry of the model's simulation attributes, which the inspector edits",
  attrs: 'which simulation attributes an object has, which the inspector shows',
};
/** what validation/ and editor/ may import from analysis/sim/: the registry of the format's simulation attributes */
export const SIM_REGISTRY = ['params', 'attrs'];

/** a module's imports with whether each is type-only (`import type`, `export type`) */
function importKinds(id) {
  const src = readFileSync(join(root, 'src', id + '.ts'), 'utf8');
  const out = [];
  for (const m of src.matchAll(/\b(?:import|export)\s+(type\s+)?(?:[^;'"]*?\sfrom\s+)?'([^']+)'/g)) out.push({ target: posix.normalize(posix.join(posix.dirname(id), m[2])), typeOnly: !!m[1] });
  for (const m of src.matchAll(/\bimport\s*\(\s*'([^']+)'/g)) out.push({ target: posix.normalize(posix.join(posix.dirname(id), m[1])), typeOnly: false });
  return out;
}

test('only the facade and the shared registry of analysis/sim/ are imported from outside it', () => {
  const violations = [];
  for (const id of modules()) {
    if (id.startsWith('analysis/sim/')) continue;
    const layer = id.split('/')[0];
    for (const { target, typeOnly } of importKinds(id)) {
      if (!target.startsWith('analysis/sim/')) continue;
      const mod = target.slice('analysis/sim/'.length);
      const ok =
        layer === 'ui' || layer === 'app'
          ? Object.prototype.hasOwnProperty.call(SIM_FACADE, mod)
          : layer === 'validation' || layer === 'editor'
            ? SIM_REGISTRY.includes(mod)
            : // the static analysis names the simulation's result types (diagnosis, comm-identity), never its code
              layer === 'analysis' && typeOnly;
      if (!ok) violations.push(`${id} -> ${target}${typeOnly ? ' (type)' : ''}`);
    }
  }
  assert.deepEqual(violations, []);
});

test('the simulation allowlists name modules that exist, and the import scan sees imports', () => {
  const all = new Set(modules());
  for (const m of [...Object.keys(SIM_FACADE), ...SIM_REGISTRY]) assert.ok(all.has('analysis/sim/' + m), `analysis/sim/${m} is listed but gone: drop it from the list`);
  const ui = importKinds('ui/sim-controller').map((x) => x.target);
  assert.ok(ui.includes('analysis/sim/simulation'), 'the scan finds the controller importing the facade');
  assert.ok(importKinds('analysis/diagnosis').some((x) => x.target.startsWith('analysis/sim/') && x.typeOnly), 'the scan tells type-only imports');
});

/** Simulation's engine and sub-simulators: private, so the compiler keeps every reader on Simulation's methods */
export const SIM_PRIVATE = ['engine', 'protocols', 'transport', 'multicast', 'netsvc', 'apps', 'mqtt', 'ipv6', 'ntp', 'opaque', 'ptp'];

test("Simulation's engine and sub-simulators stay private, and nothing outside analysis/sim/ reaches them", () => {
  const src = readFileSync(join(root, 'src', 'analysis', 'sim', 'simulation.ts'), 'utf8');
  for (const f of SIM_PRIVATE) assert.match(src, new RegExp(`\\n  private readonly ${f}: \\w+;`), `Simulation.${f} is declared private`);
  // (TypeScript lets a private member through bracket access, sim['engine'] or (sim as any)['engine']: forbid those ways around it too)
  const around = new RegExp(`\\bsim(?:\\(\\))?(?:\\s+as\\s+\\w+\\s*\\))?\\s*\\[\\s*['"\`](?:${SIM_PRIVATE.join('|')})['"\`]\\s*\\]`, 'i');
  const violations = [];
  for (const id of modules()) {
    if (id.startsWith('analysis/sim/')) continue;
    const text = readFileSync(join(root, 'src', id + '.ts'), 'utf8');
    if (around.test(text)) violations.push(id);
  }
  assert.deepEqual(violations, []);
  // the engine accessor of the simulation's own modules is no facade
  assert.ok(!Object.prototype.hasOwnProperty.call(SIM_FACADE, 'internals'), 'analysis/sim/internals stays out of SIM_FACADE');
});

// Behavior follows from capabilities (src/model/capabilities.ts), not from type names: outside the
// registries (device types, services), the resolver, the icon lookup (presentation) and the self-test (which names example
// devices), no module compares a device's type with a type id. See FORMAT.md, "Capabilities".
const TYPE_IDS = ['router', 'switch', 'firewall', 'ap', 'load_balancer', 'proxy', 'wireless_controller', 'modem', 'tap', 'media_converter', 'repeater', 'patch_panel', 'ids_ips', 'vpn_gateway', 'security_gateway', 'server', 'vm', 'container', 'storage', 'endpoint', 'cloud', 'system'];
const TYPE_CHECK_EXEMPT = ['model/device-types', 'model/capabilities', 'model/service-registry', 'diagram/icons', 'app/selftest', 'app/viewport-check'];

test('no semantic type checks outside the registry and the capability resolver', () => {
  const alt = TYPE_IDS.join('|');
  const patterns = [
    new RegExp(`\\btype\\s*[!=]==\\s*'(${alt})'`),
    new RegExp(`'(${alt})'\\s*[!=]==\\s*[a-zA-Z_.]*type\\b`),
    new RegExp(`\\[\\s*'(${alt})'(\\s*,\\s*'(${alt})')+\\s*\\]\\.(indexOf|includes|some)`),
    new RegExp(`\\b(dtype|htype|t)\\s*[!=]==\\s*'(${alt})'`),
    // a list of types looked up by a device's type
    /_TYPES(?: as [^)]*\))?\.(indexOf|includes)\((?:d|dev|device|type|dtype)(?:\.type)?\)/,
    // a type read from the document and compared
    new RegExp(`'type'\\]\\)\\s*[!=]==\\s*'(${alt})'`),
  ];
  const violations = [];
  for (const id of modules()) {
    if (TYPE_CHECK_EXEMPT.includes(id) || id.startsWith('generated/') || id.startsWith('app/selftest/')) continue;
    readFileSync(join(root, 'src', id + '.ts'), 'utf8').split('\n').forEach((line, i) => {
      if (patterns.some((p) => p.test(line))) violations.push(`${id}.ts:${i + 1}: ${line.trim().slice(0, 120)}`);
    });
  }
  assert.deepEqual(violations, [], 'decide by capabilities(d) instead:\n' + violations.join('\n'));
});

test('the guard sees type checks (it is not vacuous)', () => {
  const p = new RegExp(`\\btype\\s*[!=]==\\s*'(${TYPE_IDS.join('|')})'`);
  assert.ok(p.test("if (d.type === 'switch') x();"));
  assert.ok(!p.test("if (capabilities(d).switchFeatures) x();"));
});
