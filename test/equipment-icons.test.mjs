// The equipment types' glyphs (diagram/equipment-icons.ts): one per type, one per starred kind; ids fixed by TASK-EQUIPMENT.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers.mjs';

const icons = load('diagram/icons.js');
const eq = load('diagram/equipment-icons.js');
const types = load('model/device-types.js');

// the starred kinds of the task table
const STARRED = {
  controller: ['plc', 'motion', 'microcontroller', 'fpga', 'embedded', 'daq'],
  drive: ['stepper', 'servo', 'frequency_inverter'],
  actuator: ['motor', 'linear_stage', 'rotation_stage', 'valve'],
  sensor: ['temperature', 'pressure', 'position', 'limit_switch', 'gnss_antenna'],
  detector: ['photodiode', 'camera', 'spectrometer', 'particle'],
  instrument: ['oscilloscope', 'multimeter', 'signal_generator', 'spectrum_analyzer'],
  source: ['laser', 'light'],
  power: ['power_supply', 'ups', 'pdu', 'battery'],
  io_module: ['digital_io', 'analog_io', 'fieldbus_coupler'],
  adapter: ['usb_serial', 'usb_gpib', 'can', 'protocol_converter'],
  connection_box: ['breakout', 'junction'],
  component: [],
  gnss_receiver: [],
};

test('every equipment type and starred kind has a glyph of its own', () => {
  assert.deepEqual(types.EQUIPMENT_TYPE_IDS.slice().sort(), Object.keys(STARRED).sort());
  let n = 0;
  for (const [type, kinds] of Object.entries(STARRED)) {
    assert.equal(icons.glyphFor({ type }), 'eq_' + type);
    assert.equal(icons.typeGlyph(type), 'eq_' + type);
    assert.equal(icons.iconName(type), type, 'the legend groups by the type id');
    for (const kind of kinds) {
      assert.equal(icons.glyphFor({ type, kind }), `eq_${type}_${kind}`);
      assert.ok(icons.ICON_NAMES.includes(`eq_${type}_${kind}`));
      n++;
    }
    // a kind without a glyph of its own, and an unknown one, draw the type's
    assert.equal(icons.glyphFor({ type, kind: 'other' }), 'eq_' + type);
    assert.equal(types.typeDef(type).icon, 'eq_' + type);
    // the contract's starred kinds are exactly these
    assert.deepEqual(types.kindsOf(type).filter((k) => k.icon).map((k) => k.id), kinds);
  }
  assert.equal(n, 41);
});

test('the glyphs are valid line art: known shapes, finite numbers, a drawn path; distinct within a type', () => {
  const seen = new Map();
  for (const [name, shapes] of Object.entries(eq.EQUIPMENT_GLYPHS)) {
    assert.ok(shapes.length >= 1, name);
    for (const [tag, a] of shapes) {
      assert.ok(['path', 'rect', 'circle'].includes(tag), name + ' ' + tag);
      for (const [k, v] of Object.entries(a)) {
        if (k === 'd') assert.match(v, /^[MmLlHhVvCcSsAaZz0-9 .,\-]+$/, name);
        else assert.ok(Number.isFinite(v), `${name} ${k}`);
        if (typeof v === 'number') assert.ok(v >= 0 && v <= 24, `${name} ${k} on the 24 grid`);
      }
    }
    const key = JSON.stringify(shapes);
    assert.ok(!seen.has(key), `${name} duplicates ${seen.get(key)}`);
    seen.set(key, name);
  }
});

test('deviceIcon draws them, and the old glyphs named like a type keep their look', () => {
  for (const name of Object.keys(eq.EQUIPMENT_GLYPHS)) {
    const g = icons.deviceIcon(name, 0, 0, 24);
    assert.equal(g.attrs.class, 'icon icon-' + name);
    assert.ok(g.children.length > 0);
  }
  // a System's "controller" and "sensor" glyphs are not the equipment types'
  assert.notEqual(icons.glyphFor({ type: 'system', icon: 'controller', purpose: 'control' }), 'eq_controller');
  assert.equal(icons.glyphFor({ type: 'router' }), 'router');
});
