/**
 * The glyphs of the equipment types (electronic and lab systems): one per
 * type, `eq_<type>`, and one per kind that has its own, `eq_<type>_<kind>`.
 * Line art on the same 24×24 grid as icons.ts; DOM-free. A kind without a
 * glyph of its own draws its type's.
 */
export type Glyph = Array<[string, { [k: string]: string | number }]>;

/** The twelve equipment types. */
export const EQUIPMENT_TYPES: readonly string[] = ['controller', 'drive', 'actuator', 'sensor', 'detector', 'instrument', 'source', 'power', 'io_module', 'adapter', 'connection_box', 'component'];

const p = (d: string): Glyph[number] => ['path', { d }];
const box = (x: number, y: number, w: number, hh: number, rx = 1.5): Glyph[number] => ['rect', { x, y, width: w, height: hh, rx }];
const dot = (cx: number, cy: number, r: number): Glyph[number] => ['circle', { cx, cy, r }];

export const EQUIPMENT_GLYPHS: { [name: string]: Glyph } = {
  // the types
  eq_controller: [box(4, 4, 16, 16, 1), box(9, 9, 6, 6, 0.5), p('M9 2v2M15 2v2M9 20v2M15 20v2M2 9h2M2 15h2M20 9h2M20 15h2')],
  eq_drive: [box(2, 7, 10, 10, 1.5), dot(17, 12, 4.5), p('M5 12h4M15.5 14v-4l1.5 2 1.5-2v4')],
  eq_actuator: [box(3, 8, 11, 8, 1), p('M6 8v8M14 12h7M21 9.5v5')],
  eq_sensor: [dot(12, 10, 3), p('M12 13v8M6.5 5.5a7.8 7.8 0 0 0 0 9M17.5 5.5a7.8 7.8 0 0 1 0 9')],
  eq_detector: [dot(12, 12, 8), dot(12, 12, 2.5), p('M12 2v3M12 19v3M2 12h3M19 12h3')],
  eq_instrument: [box(2, 4, 20, 16, 1.5), p('M6 15a6 6 0 0 1 12 0M12 15l3-4M6 18h12')],
  eq_source: [dot(12, 12, 4), p('M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2')],
  eq_power: [p('M8 2v5M16 2v5M5 7h14v4a7 7 0 0 1-14 0zM12 18v4')],
  eq_io_module: [box(3, 5, 18, 14, 1.5), p('M3 10h18M7 7.5h.01M10 7.5h.01M7 14h2M11 14h2M15 14h2')],
  eq_adapter: [box(2, 8, 7, 8, 1), box(15, 8, 7, 8, 1), p('M9 12h6M13 10l2 2-2 2')],
  eq_connection_box: [box(3, 5, 18, 14, 1), p('M3 12h18M7 8.5h.01M12 8.5h.01M17 8.5h.01M7 15.5h.01M12 15.5h.01M17 15.5h.01')],
  eq_component: [p('M2 12h4l2-4 3 8 3-8 2 4h6')],
  // controller kinds
  eq_controller_motion: [box(3, 3, 18, 18, 1.5), p('M12 7v10M7 12h10M10 9l2-2 2 2M10 15l2 2 2-2M9 10l-2 2 2 2M15 10l2 2-2 2')],
  eq_controller_microcontroller: [box(7, 3, 10, 18, 1), p('M3.5 7H7M3.5 12H7M3.5 17H7M17 7h3.5M17 12h3.5M17 17h3.5M10 6h.01')],
  eq_controller_fpga: [box(4, 4, 16, 16, 1), p('M9.3 4v16M14.7 4v16M4 9.3h16M4 14.7h16')],
  eq_controller_embedded: [box(2, 5, 20, 14, 1), box(5.5, 9, 6, 6, 0.5), p('M15 8.5h4M15 12h4M15 15.5h4')],
  eq_controller_daq: [box(3, 4, 18, 16, 1.5), p('M6 12c1.5-5 3-5 4.5 0s3 5 4.5 0M18 8v8M16 14l2 2 2-2')],
  // drive kinds
  eq_drive_stepper: [dot(12, 12, 9), p('M7 16h3v-3h3v-3h3v-2')],
  eq_drive_servo: [dot(12, 12, 9), p('M12 12l4.5-4.5M12 3.5V6M20.5 12H18M3.5 12H6')],
  eq_drive_frequency_inverter: [box(2, 5, 20, 14, 1.5), p('M5.5 12c1.2-4 2.4-4 3.6 0s2.4 4 3.6 0 2.4-4 3.6 0')],
  // actuator kinds
  eq_actuator_motor: [dot(10, 12, 7), p('M6.5 15.5v-7l3.5 4 3.5-4v7M17 12h5')],
  eq_actuator_linear_stage: [box(2, 15, 20, 5, 1), box(7, 9, 10, 6, 1), p('M4 5h16M6.5 3l-2.5 2 2.5 2M17.5 3l2.5 2-2.5 2')],
  eq_actuator_rotation_stage: [dot(12, 12, 9), dot(12, 12, 2.5), p('M12 6.5a5.5 5.5 0 0 1 5.5 5.5M15.3 10.3l2.2 2.2 2.2-2.2')],
  eq_actuator_valve: [p('M3 7v10l9-5zM21 7v10l-9-5zM12 12V6M9 6h6')],
  // sensor kinds
  eq_sensor_temperature: [p('M10 14.5V5a2 2 0 0 1 4 0v9.5a4 4 0 1 1-4 0zM12 9v8')],
  eq_sensor_pressure: [dot(12, 12, 9), p('M12 12l4-4M12 3.5V6M20.5 12H18M3.5 12H6')],
  eq_sensor_position: [dot(12, 12, 3), p('M12 3v5M12 16v5M3 12h5M16 12h5')],
  eq_sensor_limit_switch: [box(3, 13, 13, 7, 1), p('M7 13L16 5M19 17h3'), dot(17.5, 4.5, 1.8)],
  // detector kinds
  eq_detector_photodiode: [p('M3 12h6M15 12h6M9 6.5v11l6-5.5zM15 6.5v11M3 3l4 4M3.5 7H7V3.5')],
  eq_detector_camera: [box(2, 7, 20, 13, 2), dot(12, 13.5, 3.5), p('M8 7l1.5-3h5L16 7')],
  eq_detector_spectrometer: [p('M6 18L11 7l5 11zM2 12h6M13 11l8-2M13 13l8 1M13 12h8')],
  eq_detector_particle: [dot(12, 12, 2), p('M3 8c6 0 8 3 9 4M21 8c-6 0-8 3-9 4M12 14v7')],
  // instrument kinds
  eq_instrument_oscilloscope: [box(2, 4, 20, 16, 1.5), box(4.5, 6.5, 11, 8, 0.5), p('M6 11h1.5l1-2.5 2 5 1-2.5H14M18.5 8.5h.01M18.5 14h.01M6 17.5h8')],
  eq_instrument_multimeter: [box(6, 2, 12, 20, 2), box(8.5, 4.5, 7, 4, 0.5), dot(12, 14, 3), p('M12 14l1.5-1.5M9 20h.01M12 20h.01M15 20h.01')],
  eq_instrument_signal_generator: [box(2, 6, 20, 12, 1.5), p('M5 12c1.3-4 2.7-4 4 0s2.7 4 4 0M16.5 10h3M16.5 14h3')],
  eq_instrument_spectrum_analyzer: [box(2, 4, 20, 16, 1.5), p('M6 16v-3M9 16V9M12 16v-5M15 16V7M18 16v-4')],
  // source kinds
  eq_source_laser: [box(2, 9, 9, 6, 1), p('M11 12h11M19.5 9.5L22 12l-2.5 2.5')],
  eq_source_light: [p('M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.4.4.5 1 .5 1.6V16h6v-.5c0-.6.1-1.2.5-1.6A6 6 0 0 0 12 3z')],
  // power kinds
  eq_power_power_supply: [box(2, 6, 20, 12, 1.5), p('M13 8l-3.5 4.5h3L11 16l3.5-4.5h-3z')],
  eq_power_ups: [box(2, 5, 20, 14, 1.5), p('M13 7.5l-3.5 4.5h3L11 16.5 14.5 12h-3zM5 17h14')],
  eq_power_pdu: [box(2, 8, 20, 8, 1), p('M6 10.5v3M10 10.5v3M14 10.5v3M18 10.5v3')],
  eq_power_battery: [box(2, 7, 17, 10, 1.5), p('M19 10.5h2.5v3H19M6 10.5v3M9.5 10.5v3')],
  // I/O module kinds
  eq_io_module_digital_io: [box(3, 4, 18, 16, 1.5), p('M6 14h3V9h3v5h3V9h3')],
  eq_io_module_analog_io: [box(3, 4, 18, 16, 1.5), p('M6 12c1.5-5 3-5 4.5 0s3 5 4.5 0 2-3 3-2')],
  eq_io_module_fieldbus_coupler: [box(8, 8, 8, 8, 1), p('M2 12h6M16 12h6M12 8V4M12 16v4')],
  // adapter kinds
  eq_adapter_usb_serial: [p('M12 3v14M12 12L7 9.5M12 9l5-3M16.5 5h2.5v2.5h-2.5z'), dot(12, 19, 2), dot(6, 9, 1.2)],
  eq_adapter_usb_gpib: [box(2, 6, 20, 12, 1.5), p('M6 9.5h.01M9 9.5h.01M12 9.5h.01M15 9.5h.01M18 9.5h.01M7.5 14.5h.01M10.5 14.5h.01M13.5 14.5h.01M16.5 14.5h.01')],
  eq_adapter_can: [p('M2 14h20M7 14V8M12 14V8M17 14V8M2 12v4M22 12v4'), box(5, 4, 4, 4, 0.5), box(10, 4, 4, 4, 0.5), box(15, 4, 4, 4, 0.5)],
  // connection box kinds
  eq_connection_box_breakout: [box(2, 6, 8, 12, 1), p('M10 9l12-3M10 12h12M10 15l12 3')],
  eq_connection_box_junction: [p('M3 12h18M12 5v14'), dot(12, 12, 3)],
};

/** Kinds whose glyph is an existing one (icons.ts aliases them). */
const ALIASED = ['eq_controller_plc', 'eq_adapter_protocol_converter'];

/** The glyph a device of an equipment type draws: its kind's own, else its type's; undefined for another type. */
export function equipmentGlyph(type: string, kind?: string): string | undefined {
  if (EQUIPMENT_TYPES.indexOf(type) < 0) return undefined;
  const k = kind ? `eq_${type}_${kind}` : '';
  return k && (ALIASED.indexOf(k) >= 0 || Object.prototype.hasOwnProperty.call(EQUIPMENT_GLYPHS, k)) ? k : 'eq_' + type;
}
