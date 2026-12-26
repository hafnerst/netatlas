// Shared helpers: tests run against the tsc output in build/js (npm test builds first).
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
export const load = (m) => require(join(root, 'build', 'js', m));

export const yaml = load('yaml/parse.js');
export const validate = load('validation/validate.js');
export const state = load('diagram/session.js');
export const scene = load('diagram/scene.js');
export const panels = load('ui/panels.js');
export const queries = load('model/queries.js');
export const derive = load('model/derive.js');
const travel = load('analysis/sim/travel.js');
/** A pacer host's travel scale for an engine: its cables' costs, as the browser's controller takes them. */
export const travelOf = (engine) => () => travel.travelScale(engine.cableCosts());

/** Validate YAML and build a diagram session (null when there are errors), as the UI does. */
export function sessionFromYaml(text) {
  const result = validate.loadModel(text);
  return { session: result.model && !result.errors.length ? new state.Session(result.model) : null, result };
}

const yamls = (dir) => readdirSync(join(root, dir)).filter((f) => /\.ya?ml$/.test(f));
/** The public examples (examples/: the File menu, shipped in dist/netatlas.html). */
export const publicExampleNames = yamls('examples');
/** The internal examples (test/examples/: test scenarios, in the test build only, never shipped). */
export const internalExampleNames = yamls(join('test', 'examples'));
/** Every valid example, public and internal: what the tests run over. */
export const exampleNames = publicExampleNames.concat(internalExampleNames);

/** An example's text by its file name: public, else internal (or a path under either, such as broken/…). */
export function example(name) {
  const dir = publicExampleNames.indexOf(name) >= 0 ? 'examples' : join('test', 'examples');
  return readFileSync(join(root, dir, name), 'utf8');
}

/** Generated test data (scripts/make-fixtures.mjs); not offered as examples in the application. */
export function fixture(name) {
  return readFileSync(join(root, 'test', 'fixtures', name), 'utf8');
}
export const fixtureNames = readdirSync(join(root, 'test', 'fixtures')).filter((f) => /\.ya?ml$/.test(f));

/** Parse+validate, failing loudly with the error list. */
export function model(text) {
  const r = validate.loadModel(text);
  if (!r.model || r.errors.length) throw new Error('expected a valid model, got:\n' + r.errors.map((e) => `line ${e.line} ${e.path}: ${e.message}`).join('\n'));
  return r.model;
}

export function errorsOf(text) {
  return validate.loadModel(text).errors;
}

export function byClass(v, cls) {
  return scene.findAll(v, (n) => scene.hasClass(n, cls));
}
export function byRef(v, ref) {
  return scene.findAll(v, (n) => n.attrs['data-ref'] === ref);
}

/**
 * Play a simulation as the page does, a frame at a time: `s.play(ms, frame)`
 * moves the simulated clock on in frames (everything it runs, streams of
 * Network events included, is on that clock). No test sleeps.
 */
export function withClock(s) {
  s.play = (ms, frame = 50) => {
    for (let d = 0; d < ms - 1e-9; d += frame) s.runTo(s.now + frame);
  };
  return s;
}

/**
 * A value as a JavaScript literal for code sent to the page (`page.eval`):
 * JSON, with `<`, `>`, `/`, U+2028 and U+2029 also escaped, so no value can
 * end a script or a line there. Use it for every value put into page code.
 */
export const jsLiteral = (v) => JSON.stringify(v).replace(/[<>/\u2028\u2029]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

/**
 * A communication-matrix row for a fixture, every field written: addresses and ports ANY, UNI, ingress and egress ANY,
 * the group `all`, unless `f` says otherwise (`null` leaves a field out). Ports are left out for a protocol that has
 * none; an ICMP row gets ANY type and code. Flow style, at a device's rows' indentation.
 */
export function cmRow(f) {
  const ports = ['TCP', 'UDP', 'SCTP'].includes(f['p-type']);
  const r = { id: 'cm-1', 's-host': 'ANY', 's-ip': 'ANY', ...(ports ? { 's-port': 'ANY' } : {}), 'd-host': 'ANY', 'd-ip': 'ANY', ...(ports ? { 'd-port': 'ANY' } : {}), ...(f['p-type'] === 'ICMP' ? { 'p-option-type': 'ANY', 'p-option-code': 'ANY' } : {}), dir: 'UNI', ingress: 'ANY', egress: 'ANY', description: 'test', 'filter-group': 'all', source: 'test', ...f };
  return '      - {' + Object.entries(r).filter(([, v]) => v !== null && v !== undefined).map(([k, v]) => `${k}: ${/^[0-9][0-9,-]*$/.test(String(v)) ? JSON.stringify(String(v)) : v}`).join(', ') + '}';
}

/** A device's enabled policy with its rows (cmRow objects, ids cm-1, cm-2 … by position), at a device key's indentation. */
export function rowPolicy(defaultAction, rows = [], extra = '') {
  return `    policy: {enabled: true, default_action: ${defaultAction}${extra}, filter_groups: [{name: all, bind: [{at: ANY, dir: in}]}]}\n` + (rows.length ? '    communication_matrix:\n' + rows.map((f, k) => cmRow({ id: `cm-${k + 1}`, ...f })).join('\n') + '\n' : '');
}

/**
 * Page code that has the Edit form's categories open the next time it is drawn (as if the person had opened them): a
 * real click or focus needs them open. Run it before selecting the object.
 */
export const OPEN_CATEGORIES = ['ifaces', 'routing', 'netservices', 'dns', 'other', 'id-more'].map((k) => `netatlas.editor.open.add('grp|${k}')`).join(', ');
