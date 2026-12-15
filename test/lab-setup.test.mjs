// The public example lab-setup.yaml, a motion test bench: it loads without errors, warnings or findings; its
// power, signal and data facts read as the bench is built (the supply through the breakout box, the probe on
// the trigger, the USB-GPIB adapter as one data path); every export of it works.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, example, validate } from './helpers.mjs';

const PS = load('model/power-signal.js');
const CP = load('analysis/cable-plan.js');
const CSV = load('analysis/cable-plan-csv.js');
const HTML = load('analysis/cable-plan-html.js');
const R = load('ui/design-report.js');
const DIO = load('diagram/drawio.js');
const { DEVICE_TYPE_IDS } = load('model/device-types.js');

const NAME = 'lab-setup.yaml';
const r = validate.loadModel(example(NAME));

test('lab-setup.yaml loads without errors, warnings or consistency findings, and uses only known types', () => {
  assert.deepEqual(r.errors.map((e) => e.message), []);
  assert.deepEqual(r.warnings.map((e) => e.message), []);
  assert.deepEqual(r.findings.map((e) => e.message), []);
  for (const d of r.model.devices) assert.ok(DEVICE_TYPE_IDS.includes(d.type), d.type);
  const types = new Set(r.model.devices.map((d) => d.type));
  for (const t of ['controller', 'drive', 'actuator', 'sensor', 'detector', 'instrument', 'source', 'power', 'io_module', 'adapter', 'connection_box']) assert.ok(types.has(t), `${t} is used`);
  assert.deepEqual([...new Set(r.model.interconnects.map((i) => i.class))].sort(), ['data', 'power', 'signal']);
});

test('lab-setup.yaml: Powered by goes through the breakout box, the trigger has its probe, the adapter makes one data path', () => {
  const ix = r.model.index;
  for (const d of ['mc', 'drv-x', 'drv-y', 'drv-r']) assert.deepEqual(PS.powerSources(ix, d), ['psu'], d);
  assert.deepEqual(PS.powerLoads(ix, 'psu').sort(), ['drv-r', 'drv-x', 'drv-y', 'mc']);
  assert.deepEqual(PS.poweredBy(ix, 'drv-x')[0].ends.map((e) => [e.device, e.via]), [['psu', ['box']]]);
  const trig = PS.signalsOf(ix, 'mc').outputs.find((o) => o.port === 'trig');
  assert.deepEqual([trig.ends.map((e) => e.device), trig.monitors.map((e) => e.device)], [['laser'], ['scope']]);
  assert.deepEqual(PS.signalsOf(ix, 'mc').inputs.map((f) => f.port).sort(), ['lim1', 'lim2']);
  // the adapter joins USB and GPIB (different technologies) in one transit group
  const ad = r.model.devices.find((d) => d.id === 'gpib-adapter');
  assert.deepEqual(ad.opaqueTransit.map((g) => g.ports), [['usb', 'gpib']]);
});

test('lab-setup.yaml: the design report, the cable plan (HTML, PDF, CSV) and the draw.io file are built', () => {
  const report = R.designReportHtml({ model: r.model, version: '9.9.9', fileName: NAME, issues: { errors: r.errors, warnings: r.warnings, findings: r.findings }, diagrams: [] }).html;
  assert.ok(report.includes('Lab setup'), 'the report names the model');
  const plan = CP.buildCablePlan(r.model);
  assert.ok(HTML.cablePlanHtml(r.model, { version: '9.9.9' }).includes('<table'));
  assert.ok(HTML.cablePlanPdf(r.model, { version: '9.9.9' }).length > 1000);
  assert.ok(CSV.cableListCsvOf(plan).includes('sig-step-x'));
  assert.ok(CSV.portListCsvOf(plan).split('\n').length > 10);
  const xml = DIO.drawioModelFile(r.model, '9.9.9');
  assert.ok(xml && (xml.xml || xml.text || typeof xml === 'string' || xml.content), 'a draw.io file');
});
