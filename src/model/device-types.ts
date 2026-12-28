/**
 * The device types of the format, and everything that is decided per type:
 * the one place where a type's identifier stands for what the device does.
 * A device's `type` must be one of these identifiers (or be absent);
 * anything else is a validation error. What a device of a type does (its
 * capabilities: forwarding, policy, hosting, transit …) is resolved from
 * this registry with its mode, its "Supports Layer 3", its purpose and its
 * functions by model/capabilities.ts; the rest of the program asks that
 * resolver, never the type's name.
 *
 * Every type has its **kinds** (a subtype, optional: an icon variant at
 * most, never a different behaviour) and accepts `other` with a name of its
 * own; a System has only that (a free subtype label), and a Component
 * only that, written (it is named by its kind). **Roles** are an
 * architectural position (Core, Leaf, WAN edge …, or a custom one).
 *
 * The **equipment** types (Controller, Drive, Actuator, Sensor, Detector,
 * Instrument, Source, Power, I/O module, Adapter, Connection box,
 * Component) are the electronic and lab systems around a network. Each is
 * a host where it has network ports, and joins signal and power
 * interconnects through opaque ports (model/interconnect.ts). Icon ids are
 * fixed: a type's `eq_<type>`, a kind's own `eq_<type>_<kind>`.
 */

/** What a device of a type does before its mode, layer and purpose are applied (model/capabilities.ts). */
export type BaseBehaviour =
  | 'router'
  | 'switch'
  | 'firewall'
  | 'access_point'
  | 'load_balancer'
  | 'proxy'
  | 'wireless_controller'
  | 'line_device'
  | 'pass_through'
  | 'patch_panel'
  | 'ids_ips'
  | 'vpn_gateway'
  | 'security_gateway'
  | 'host'
  | 'guest_vm'
  | 'guest_container'
  | 'endpoint'
  | 'cloud'
  | 'system'
  | 'equipment';

export interface KindDef {
  id: string;
  label: string;
  /** an icon variant (diagram/icons.ts), else the type's */
  icon?: string;
}

export interface ModeDef {
  id: string;
  label: string;
  help: string;
}

export interface DeviceTypeDef {
  /** identifier used in YAML */
  id: string;
  /** name shown in the UI */
  label: string;
  behaviour: BaseBehaviour;
  kinds: ReadonlyArray<KindDef>;
  /** its modes (`mode:`), the first one being the one in effect when none is written; none: the type has no mode */
  modes?: ReadonlyArray<ModeDef>;
  /** its plural, for lists ("Routers") */
  plural: string;
  /** its group in the type picker (TYPE_GROUPS) */
  group: TypeGroup;
  /** its own icon (diagram/icons.ts), else the glyph named like the type: an equipment type's is `eq_<type>` */
  icon?: string;
  /**
   * its row in the physical view (Auto-arrange) when its role gives none: equipment only, below the network's
   * hosts and following the control hierarchy (controllers; drives, I/O, instruments, power, adapters,
   * connection boxes and components; then actuators, sensors, detectors and sources)
   */
  tier?: number;
  /**
   * its transit groups may join data interconnects of different technologies (`opaque_transit`): an adapter
   * (USB to GPIB), an I/O module's fieldbus coupler; everywhere else a data group converts nothing
   */
  convertsData?: boolean;
  /** a kind must be written (`kind: other` with its `kind_label`): a Component is named by its kind only */
  kindRequired?: boolean;
}

/** The groups of the type picker, in their order. */
export type TypeGroup = 'network' | 'security' | 'compute' | 'equipment' | 'general';
export const TYPE_GROUPS: ReadonlyArray<{ id: TypeGroup; label: string }> = [
  { id: 'network', label: 'Network' },
  { id: 'security', label: 'Security' },
  { id: 'compute', label: 'Compute' },
  { id: 'equipment', label: 'Equipment' },
  { id: 'general', label: 'General' },
];

const OTHER: KindDef = { id: 'other', label: 'Other' };

export const DEVICE_TYPES: ReadonlyArray<DeviceTypeDef> = [
  {
    id: 'router',
    label: 'Router',
    plural: 'Routers',
    group: 'network',
    behaviour: 'router',
    kinds: [{ id: 'router', label: 'Router' }, { id: 'cpe', label: 'CPE / modem router' }, { id: 'sd_wan', label: 'SD-WAN edge' }, { id: 'cloud_gateway', label: 'Cloud gateway', icon: 'cloud_gateway' }, OTHER],
  },
  { id: 'switch', label: 'Switch', plural: 'Switches', group: 'network', behaviour: 'switch', kinds: [{ id: 'campus', label: 'Campus' }, { id: 'data_center', label: 'Data center' }, { id: 'industrial', label: 'Industrial' }, OTHER] },
  {
    id: 'firewall',
    label: 'Firewall',
    plural: 'Firewalls',
    group: 'security', behaviour: 'firewall',
    kinds: [{ id: 'ngfw', label: 'Next-generation firewall' }, { id: 'utm', label: 'UTM' }, { id: 'cloud_firewall', label: 'Cloud firewall' }, OTHER],
    modes: [
      { id: 'routed', label: 'Routed', help: 'Routes between its interfaces and applies its policy to what it forwards.' },
      { id: 'transparent', label: 'Transparent', help: 'Bridges its data ports (no addresses on them) and applies its policy to what passes.' },
    ],
  },
  {
    id: 'ap',
    label: 'Access point',
    plural: 'Access points',
    group: 'network', behaviour: 'access_point',
    kinds: [{ id: 'indoor', label: 'Indoor' }, { id: 'outdoor', label: 'Outdoor' }, { id: 'mesh', label: 'Mesh node' }, { id: 'bridge', label: 'Wireless bridge (point-to-point)' }, OTHER],
    modes: [
      { id: 'standalone', label: 'Standalone', help: 'Configured on its own.' },
      { id: 'controller', label: 'Controller-managed', help: 'Managed by a wireless controller.' },
    ],
  },
  { id: 'load_balancer', label: 'Load balancer', plural: 'Load balancers', group: 'network', behaviour: 'load_balancer', kinds: [{ id: 'hardware', label: 'Hardware appliance' }, { id: 'virtual', label: 'Virtual appliance' }, OTHER] },
  {
    id: 'proxy',
    label: 'Proxy',
    plural: 'Proxies',
    group: 'network', behaviour: 'proxy',
    kinds: [{ id: 'hardware', label: 'Hardware appliance' }, { id: 'virtual', label: 'Virtual appliance' }, OTHER],
  },
  {
    id: 'wireless_controller',
    label: 'Wireless LAN controller',
    plural: 'Wireless LAN controllers',
    group: 'network', behaviour: 'wireless_controller',
    kinds: [{ id: 'hardware', label: 'Hardware appliance' }, { id: 'virtual', label: 'Virtual appliance' }, OTHER],
  },
  {
    id: 'modem',
    label: 'Modem',
    plural: 'Modems',
    group: 'network', behaviour: 'line_device',
    tier: 1,
    kinds: [{ id: 'dsl', label: 'DSL modem' }, { id: 'cable', label: 'Cable modem' }, { id: 'fiber_ont', label: 'Fibre terminal (ONT)' }, { id: 'mobile', label: 'LTE / 5G modem' }, OTHER],
  },
  {
    id: 'tap',
    label: 'Network TAP',
    plural: 'Network TAPs',
    group: 'network', behaviour: 'pass_through',
    kinds: [{ id: 'passive', label: 'Passive TAP' }, { id: 'active', label: 'Active TAP' }, OTHER],
  },
  {
    id: 'media_converter',
    label: 'Media converter',
    plural: 'Media converters',
    group: 'network', behaviour: 'line_device',
    kinds: [{ id: 'copper_fiber', label: 'Copper to fibre' }, { id: 'fiber_mode', label: 'Multimode to single-mode' }, OTHER],
  },
  {
    id: 'repeater',
    label: 'Repeater',
    plural: 'Repeaters',
    group: 'network', behaviour: 'line_device',
    kinds: [{ id: 'copper', label: 'Copper (Ethernet extender)' }, { id: 'fiber', label: 'Fibre' }, OTHER],
  },
  {
    id: 'patch_panel',
    label: 'Patch panel',
    plural: 'Patch panels',
    group: 'network', behaviour: 'patch_panel',
    kinds: [{ id: 'copper', label: 'Copper' }, { id: 'fiber', label: 'Fibre' }, { id: 'wall_outlet', label: 'Wall outlet' }, { id: 'splice_box', label: 'Splice box' }, OTHER],
  },
  {
    id: 'ids_ips',
    label: 'IDS/IPS',
    plural: 'IDS/IPS',
    group: 'security', behaviour: 'ids_ips',
    kinds: [{ id: 'appliance', label: 'Network appliance' }, { id: 'virtual', label: 'Virtual appliance' }, OTHER],
    modes: [
      { id: 'inline', label: 'Inline', help: 'Traffic passes through it between its paired ports; it may drop what it inspects.' },
      { id: 'passive', label: 'Passive', help: 'Receives copies of traffic (from a TAP) and forwards nothing.' },
    ],
  },
  {
    id: 'vpn_gateway',
    label: 'VPN gateway',
    plural: 'VPN gateways',
    group: 'security', behaviour: 'vpn_gateway',
    kinds: [{ id: 'hardware', label: 'Hardware appliance' }, { id: 'virtual', label: 'Virtual appliance' }, { id: 'remote_access', label: 'Remote-access concentrator' }, OTHER],
  },
  {
    id: 'security_gateway',
    label: 'Security gateway',
    plural: 'Security gateways',
    group: 'security', behaviour: 'security_gateway',
    kinds: [{ id: 'cross_domain', label: 'Cross-domain gateway' }, { id: 'red_black', label: 'Red–black gateway' }, { id: 'it_ot', label: 'IT/OT security gateway' }, OTHER],
  },
  { id: 'server', label: 'Server', plural: 'Servers', group: 'compute', behaviour: 'host', kinds: [{ id: 'physical', label: 'Physical server' }, { id: 'appliance', label: 'Appliance' }, OTHER] },
  { id: 'vm', label: 'Virtual machine', plural: 'Virtual machines', group: 'compute', behaviour: 'guest_vm', kinds: [{ id: 'general', label: 'General-purpose VM' }, { id: 'virtual_appliance', label: 'Virtual appliance' }, OTHER] },
  { id: 'container', label: 'Container', plural: 'Containers', group: 'compute', behaviour: 'guest_container', kinds: [{ id: 'application', label: 'Application container' }, { id: 'infrastructure', label: 'Infrastructure container' }, OTHER] },
  { id: 'storage', label: 'Storage', plural: 'Storage', group: 'compute', behaviour: 'host', kinds: [{ id: 'nas', label: 'NAS' }, { id: 'san', label: 'SAN array' }, { id: 'backup', label: 'Backup' }, OTHER] },
  {
    id: 'endpoint',
    label: 'Endpoint',
    plural: 'Endpoints',
    group: 'compute', behaviour: 'endpoint',
    kinds: [
      { id: 'pc', label: 'Laptop / PC' },
      { id: 'mobile', label: 'Phone / Tablet', icon: 'mobile' },
      { id: 'printer', label: 'Printer', icon: 'printer' },
      { id: 'camera', label: 'IP camera', icon: 'camera' },
      { id: 'voip', label: 'VoIP phone', icon: 'voip' },
      { id: 'iot', label: 'IoT sensor', icon: 'iot' },
      { id: 'media', label: 'Media device', icon: 'media' },
      { id: 'plc', label: 'PLC', icon: 'plc' },
      { id: 'hmi', label: 'HMI', icon: 'hmi' },
      OTHER,
    ],
  },
  { id: 'cloud', label: 'Cloud', plural: 'Clouds', group: 'network', behaviour: 'cloud', kinds: [{ id: 'internet', label: 'Internet' }, { id: 'carrier', label: 'ISP / carrier' }, { id: 'mpls', label: 'MPLS / VPN service' }, { id: 'mobile', label: 'LTE / 5G mobile', icon: 'mobile_network' }, OTHER] },
  { id: 'system', label: 'System', plural: 'Systems', group: 'general', behaviour: 'system', kinds: [OTHER] },
  // equipment: the electronic and lab systems around a network (hosts on the IP side when they have network ports; see model/capabilities.ts)
  {
    id: 'controller',
    label: 'Controller',
    plural: 'Controllers',
    group: 'equipment',
    behaviour: 'equipment',
    icon: 'eq_controller',
    tier: 7,
    kinds: [
      { id: 'plc', label: 'PLC', icon: 'eq_controller_plc' },
      { id: 'motion', label: 'Motion controller', icon: 'eq_controller_motion' },
      { id: 'microcontroller', label: 'Microcontroller', icon: 'eq_controller_microcontroller' },
      { id: 'fpga', label: 'FPGA board', icon: 'eq_controller_fpga' },
      { id: 'embedded', label: 'Single-board computer', icon: 'eq_controller_embedded' },
      { id: 'daq', label: 'Data acquisition (DAQ)', icon: 'eq_controller_daq' },
      { id: 'safety', label: 'Safety controller' },
      { id: 'robot', label: 'Robot controller' },
      OTHER,
    ],
  },
  {
    id: 'drive',
    label: 'Drive',
    plural: 'Drives',
    group: 'equipment',
    behaviour: 'equipment',
    icon: 'eq_drive',
    tier: 8,
    kinds: [
      { id: 'stepper', label: 'Stepper motor drive', icon: 'eq_drive_stepper' },
      { id: 'servo', label: 'Servo drive', icon: 'eq_drive_servo' },
      { id: 'frequency_inverter', label: 'Frequency inverter (VFD)', icon: 'eq_drive_frequency_inverter' },
      { id: 'piezo', label: 'Piezo driver' },
      { id: 'valve', label: 'Valve driver' },
      OTHER,
    ],
  },
  {
    id: 'actuator',
    label: 'Actuator',
    plural: 'Actuators',
    group: 'equipment',
    behaviour: 'equipment',
    icon: 'eq_actuator',
    tier: 9,
    kinds: [
      { id: 'motor', label: 'Motor', icon: 'eq_actuator_motor' },
      { id: 'linear_stage', label: 'Linear stage', icon: 'eq_actuator_linear_stage' },
      { id: 'rotation_stage', label: 'Rotation stage', icon: 'eq_actuator_rotation_stage' },
      { id: 'goniometer', label: 'Goniometer' },
      { id: 'valve', label: 'Valve', icon: 'eq_actuator_valve' },
      { id: 'pump', label: 'Pump' },
      { id: 'shutter', label: 'Shutter' },
      { id: 'gripper', label: 'Gripper' },
      { id: 'heater', label: 'Heater' },
      OTHER,
    ],
  },
  {
    id: 'sensor',
    label: 'Sensor',
    plural: 'Sensors',
    group: 'equipment',
    behaviour: 'equipment',
    icon: 'eq_sensor',
    tier: 9,
    kinds: [
      { id: 'temperature', label: 'Temperature sensor', icon: 'eq_sensor_temperature' },
      { id: 'pressure', label: 'Pressure sensor', icon: 'eq_sensor_pressure' },
      { id: 'position', label: 'Position sensor (encoder)', icon: 'eq_sensor_position' },
      { id: 'limit_switch', label: 'Limit switch', icon: 'eq_sensor_limit_switch' },
      { id: 'flow', label: 'Flow sensor' },
      { id: 'level', label: 'Level sensor' },
      { id: 'force', label: 'Force sensor (load cell)' },
      { id: 'vibration', label: 'Vibration sensor' },
      { id: 'humidity', label: 'Humidity sensor' },
      { id: 'current', label: 'Current sensor' },
      { id: 'voltage', label: 'Voltage sensor' },
      { id: 'light', label: 'Light sensor' },
      { id: 'gnss_antenna', label: 'GNSS antenna', icon: 'eq_sensor_gnss_antenna' },
      OTHER,
    ],
  },
  {
    id: 'detector',
    label: 'Detector',
    plural: 'Detectors',
    group: 'equipment',
    behaviour: 'equipment',
    icon: 'eq_detector',
    tier: 9,
    kinds: [
      { id: 'photodiode', label: 'Photodiode', icon: 'eq_detector_photodiode' },
      { id: 'pmt', label: 'Photomultiplier (PMT)' },
      { id: 'camera', label: 'Camera', icon: 'eq_detector_camera' },
      { id: 'spectrometer', label: 'Spectrometer', icon: 'eq_detector_spectrometer' },
      { id: 'particle', label: 'Particle detector', icon: 'eq_detector_particle' },
      OTHER,
    ],
  },
  {
    id: 'instrument',
    label: 'Instrument',
    plural: 'Instruments',
    group: 'equipment',
    behaviour: 'equipment',
    icon: 'eq_instrument',
    tier: 8,
    kinds: [
      { id: 'oscilloscope', label: 'Oscilloscope', icon: 'eq_instrument_oscilloscope' },
      { id: 'multimeter', label: 'Multimeter', icon: 'eq_instrument_multimeter' },
      { id: 'signal_generator', label: 'Signal generator', icon: 'eq_instrument_signal_generator' },
      { id: 'spectrum_analyzer', label: 'Spectrum analyzer', icon: 'eq_instrument_spectrum_analyzer' },
      { id: 'network_analyzer', label: 'Network analyzer (VNA)' },
      { id: 'logic_analyzer', label: 'Logic analyzer' },
      { id: 'lock_in', label: 'Lock-in amplifier' },
      { id: 'power_meter', label: 'Power meter' },
      { id: 'counter', label: 'Frequency counter' },
      OTHER,
    ],
  },
  {
    id: 'source',
    label: 'Source',
    plural: 'Sources',
    group: 'equipment',
    behaviour: 'equipment',
    icon: 'eq_source',
    tier: 9,
    kinds: [
      { id: 'laser', label: 'Laser', icon: 'eq_source_laser' },
      { id: 'light', label: 'Light source', icon: 'eq_source_light' },
      { id: 'xray', label: 'X-ray source' },
      { id: 'rf', label: 'RF source' },
      OTHER,
    ],
  },
  {
    id: 'power',
    label: 'Power',
    plural: 'Power',
    group: 'equipment',
    behaviour: 'equipment',
    icon: 'eq_power',
    tier: 8,
    kinds: [
      { id: 'power_supply', label: 'Power supply', icon: 'eq_power_power_supply' },
      { id: 'ups', label: 'UPS', icon: 'eq_power_ups' },
      { id: 'pdu', label: 'PDU (power distribution)', icon: 'eq_power_pdu' },
      { id: 'battery', label: 'Battery', icon: 'eq_power_battery' },
      { id: 'converter', label: 'DC/DC or AC/DC converter' },
      OTHER,
    ],
  },
  {
    id: 'io_module',
    label: 'I/O module',
    plural: 'I/O modules',
    group: 'equipment',
    behaviour: 'equipment',
    icon: 'eq_io_module',
    convertsData: true,
    tier: 8,
    kinds: [
      { id: 'digital_io', label: 'Digital I/O', icon: 'eq_io_module_digital_io' },
      { id: 'analog_io', label: 'Analog I/O', icon: 'eq_io_module_analog_io' },
      { id: 'fieldbus_coupler', label: 'Fieldbus coupler', icon: 'eq_io_module_fieldbus_coupler' },
      { id: 'remote_io', label: 'Remote I/O' },
      { id: 'adc_dac', label: 'ADC / DAC board' },
      OTHER,
    ],
  },
  {
    id: 'adapter',
    label: 'Adapter',
    plural: 'Adapters',
    group: 'equipment',
    behaviour: 'equipment',
    icon: 'eq_adapter',
    convertsData: true,
    tier: 8,
    kinds: [
      { id: 'usb_serial', label: 'USB–serial adapter', icon: 'eq_adapter_usb_serial' },
      { id: 'usb_gpib', label: 'USB–GPIB adapter', icon: 'eq_adapter_usb_gpib' },
      { id: 'can', label: 'CAN adapter', icon: 'eq_adapter_can' },
      { id: 'protocol_converter', label: 'Protocol converter', icon: 'eq_adapter_protocol_converter' },
      { id: 'level_shifter', label: 'Level shifter' },
      OTHER,
    ],
  },
  {
    id: 'connection_box',
    label: 'Connection box',
    plural: 'Connection boxes',
    group: 'equipment',
    behaviour: 'equipment',
    icon: 'eq_connection_box',
    tier: 8,
    kinds: [
      { id: 'breakout', label: 'Breakout box', icon: 'eq_connection_box_breakout' },
      { id: 'junction', label: 'Junction box', icon: 'eq_connection_box_junction' },
      { id: 'terminal_block', label: 'Terminal block' },
      { id: 'feedthrough', label: 'Feedthrough' },
      { id: 'patch', label: 'Patch box' },
      OTHER,
    ],
  },
  {
    id: 'component',
    label: 'Component',
    plural: 'Components',
    group: 'equipment',
    behaviour: 'equipment',
    icon: 'eq_component',
    tier: 8,
    kindRequired: true,
    kinds: [
      OTHER,
    ],
  },
  {
    id: 'gnss_receiver',
    label: 'GNSS receiver',
    plural: 'GNSS receivers',
    group: 'equipment',
    behaviour: 'equipment',
    icon: 'eq_gnss_receiver',
    tier: 8,
    kinds: [
      { id: 'timing', label: 'Timing receiver / time server' },
      { id: 'navigation', label: 'Navigation receiver' },
      OTHER,
    ],
  },
];

export const DEVICE_TYPE_IDS: ReadonlyArray<string> = DEVICE_TYPES.map((t) => t.id);

/** Is this an equipment type (Controller … Component: the electronic and lab systems around a network)? */
export function isEquipmentType(type: string): boolean {
  const t = typeDef(type);
  return !!t && t.behaviour === 'equipment';
}

/** Is this the type of a satellite receiver (it may run `services.gnss`)? */
export function isGnssReceiverType(type: string): boolean {
  return type === 'gnss_receiver';
}

/** Is this type and kind a GNSS antenna (it may have `antenna:`)? */
export function isGnssAntennaKind(type: string, kind: string | undefined): boolean {
  return type === 'sensor' && kind === 'gnss_antenna';
}

/** The equipment types, in the registry's order. */
export const EQUIPMENT_TYPE_IDS: ReadonlyArray<string> = DEVICE_TYPES.filter((t) => t.behaviour === 'equipment').map((t) => t.id);

/**
 * The type (and kind) closest to a value that is not a type, by what it
 * names: "stepper_driver" is a Drive, "psu" a Power device. Read after the
 * spelling suggestion fails (validation/validate.ts deviceType); a hint
 * that names two types lists both.
 */
export const TYPE_HINTS: { readonly [written: string]: ReadonlyArray<{ type: string; kind?: string }> } = {
  motor_driver: [{ type: 'drive' }],
  stepper_driver: [{ type: 'drive', kind: 'stepper' }],
  servo_driver: [{ type: 'drive', kind: 'servo' }],
  vfd: [{ type: 'drive', kind: 'frequency_inverter' }],
  inverter: [{ type: 'drive', kind: 'frequency_inverter' }],
  motor: [{ type: 'actuator', kind: 'motor' }],
  stage: [{ type: 'actuator', kind: 'linear_stage' }],
  translation_stage: [{ type: 'actuator', kind: 'linear_stage' }],
  linear_stage: [{ type: 'actuator', kind: 'linear_stage' }],
  rotation_stage: [{ type: 'actuator', kind: 'rotation_stage' }],
  valve: [{ type: 'actuator', kind: 'valve' }],
  plc: [{ type: 'controller', kind: 'plc' }],
  motion_controller: [{ type: 'controller', kind: 'motion' }],
  microcontroller: [{ type: 'controller', kind: 'microcontroller' }],
  fpga: [{ type: 'controller', kind: 'fpga' }],
  psu: [{ type: 'power', kind: 'power_supply' }],
  power_supply: [{ type: 'power', kind: 'power_supply' }],
  ups: [{ type: 'power', kind: 'ups' }],
  pdu: [{ type: 'power', kind: 'pdu' }],
  daq: [{ type: 'controller', kind: 'daq' }, { type: 'io_module' }],
  oscilloscope: [{ type: 'instrument', kind: 'oscilloscope' }],
  scope: [{ type: 'instrument', kind: 'oscilloscope' }],
  multimeter: [{ type: 'instrument', kind: 'multimeter' }],
  breakout: [{ type: 'connection_box', kind: 'breakout' }],
  breakout_box: [{ type: 'connection_box', kind: 'breakout' }],
  junction_box: [{ type: 'connection_box', kind: 'junction' }],
  connector_box: [{ type: 'connection_box' }],
  camera: [{ type: 'detector', kind: 'camera' }, { type: 'endpoint', kind: 'camera' }],
  photodiode: [{ type: 'detector', kind: 'photodiode' }],
  laser: [{ type: 'source', kind: 'laser' }],
  limit_switch: [{ type: 'sensor', kind: 'limit_switch' }],
  encoder: [{ type: 'sensor', kind: 'position' }],
  gps: [{ type: 'gnss_receiver' }],
  gnss: [{ type: 'gnss_receiver' }],
  gps_receiver: [{ type: 'gnss_receiver' }],
  gps_antenna: [{ type: 'sensor', kind: 'gnss_antenna' }],
  gnss_antenna: [{ type: 'sensor', kind: 'gnss_antenna' }],
  io: [{ type: 'io_module' }],
  converter: [{ type: 'media_converter' }, { type: 'adapter', kind: 'protocol_converter' }, { type: 'power', kind: 'converter' }],
  forward_proxy: [{ type: 'proxy' }],
  reverse_proxy: [{ type: 'proxy' }],
  web_proxy: [{ type: 'proxy' }],
  wlc: [{ type: 'wireless_controller' }],
  wlan_controller: [{ type: 'wireless_controller' }],
  ont: [{ type: 'modem', kind: 'fiber_ont' }],
  dsl_modem: [{ type: 'modem', kind: 'dsl' }],
  cable_modem: [{ type: 'modem', kind: 'cable' }],
  lte_modem: [{ type: 'modem', kind: 'mobile' }],
  '5g_modem': [{ type: 'modem', kind: 'mobile' }],
  network_tap: [{ type: 'tap' }],
  fiber_converter: [{ type: 'media_converter' }],
  extender: [{ type: 'repeater' }],
  patchpanel: [{ type: 'patch_panel' }],
  wall_outlet: [{ type: 'patch_panel', kind: 'wall_outlet' }],
  splice_box: [{ type: 'patch_panel', kind: 'splice_box' }],
};

/** The closest types for a value that is not a type ("drive (kind: stepper)"), or [] (case, spaces and hyphens ignored). */
export function typeHint(written: string): ReadonlyArray<{ type: string; kind?: string }> {
  const k = written.trim().toLowerCase().replace(/[\s-]+/g, '_');
  return Object.prototype.hasOwnProperty.call(TYPE_HINTS, k) ? TYPE_HINTS[k] : [];
}


/** Model value of a device without a (valid) type. */
export const NO_DEVICE_TYPE = 'generic';

export function isDeviceType(id: string): boolean {
  return DEVICE_TYPE_IDS.indexOf(id) >= 0;
}

/** The registry entry of a type (undefined: no valid type). */
export function typeDef(id: string): DeviceTypeDef | undefined {
  return DEVICE_TYPES.find((t) => t.id === id);
}

/** The kinds of a type ([] for an unknown type). */
export function kindsOf(type: string): ReadonlyArray<KindDef> {
  const t = typeDef(type);
  return t ? t.kinds : [];
}

/** The name of a device's kind ("Cloud gateway", or its own name for `other`); '' without a kind. */
export function kindLabel(d: { type: string; kind?: string; kindLabel?: string }): string {
  if (!d.kind) return '';
  if (d.kind === 'other') return d.kindLabel || '';
  const k = kindsOf(d.type).find((x) => x.id === d.kind);
  return k ? k.label : '';
}

/** The modes of a type ([] when it has none). */
export function modesOf(type: string): ReadonlyArray<ModeDef> {
  const t = typeDef(type);
  return t && t.modes ? t.modes : [];
}

/** The mode in effect: as written, else the type's first (the documented default); '' for a type without modes. */
export function modeOf(d: { type: string; mode?: string }): string {
  const ms = modesOf(d.type);
  if (!ms.length) return '';
  return d.mode && ms.some((m) => m.id === d.mode) ? d.mode : ms[0].id;
}

// ------------------------------------------------------------ roles

export interface RoleDef {
  id: string;
  label: string;
  /** its row in the physical view (Auto-arrange) */
  tier: number;
}

/** The roles NetAtlas suggests (any other text is a custom role, placed by what the device does). */
export const ROLES: ReadonlyArray<RoleDef> = [
  { id: 'border', label: 'Border / Edge', tier: 1 },
  { id: 'wan_edge', label: 'WAN edge', tier: 1 },
  { id: 'pe', label: 'PE', tier: 1 },
  { id: 'ce', label: 'CE', tier: 1 },
  { id: 'p', label: 'P', tier: 1 },
  { id: 'dmz', label: 'DMZ', tier: 2 },
  { id: 'core', label: 'Core', tier: 3 },
  { id: 'spine', label: 'Spine', tier: 3 },
  { id: 'distribution', label: 'Distribution', tier: 4 },
  { id: 'leaf', label: 'Leaf', tier: 4 },
  { id: 'access', label: 'Access', tier: 5 },
  { id: 'management', label: 'Management / OOB', tier: 6 },
];

export function roleDef(role: string | undefined): RoleDef | undefined {
  return role ? ROLES.find((r) => r.id === role) : undefined;
}

/** A role's name: a known role's label, a custom role as written. */
export function roleLabel(role: string | undefined): string {
  if (!role) return '';
  const r = roleDef(role);
  return r ? r.label : role;
}

// ------------------------------------------------------------ System purposes

export interface PurposeDef {
  id: string;
  label: string;
  help: string;
  /** its icons (the first is the default) */
  icons: ReadonlyArray<{ id: string; label: string }>;
}

/** A System's purposes: what it does is declared, never guessed from its name. */
export const SYSTEM_PURPOSES: ReadonlyArray<PurposeDef> = [
  { id: 'host', label: 'Host', help: 'Sends and receives, forwards nothing (a console server, a controller, a BMS).', icons: [{ id: 'system', label: 'System' }, { id: 'console', label: 'Console' }, { id: 'controller', label: 'Controller' }] },
  { id: 'l2_forwarder', label: 'Layer 2 forwarder', help: 'Bridges its ports, by VLAN where they have VLANs (a media converter, a radio link).', icons: [{ id: 'bridge', label: 'Bridge' }, { id: 'radio', label: 'Radio' }, { id: 'converter', label: 'Media converter' }] },
  { id: 'l3_forwarder', label: 'Layer 3 forwarder', help: 'Routes between its interfaces (a protocol gateway, a routed WAN optimizer).', icons: [{ id: 'protocol_gateway', label: 'Protocol gateway' }, { id: 'router', label: 'Router' }] },
  { id: 'inline', label: 'Inline', help: 'Passes traffic between paired ports, may delay or drop it (a WAN optimizer, a diode).', icons: [{ id: 'inline', label: 'Inline' }, { id: 'diode', label: 'Data diode' }] },
  { id: 'passive_monitor', label: 'Passive monitor', help: 'Receives copies of traffic and forwards nothing (a sensor, a monitoring probe).', icons: [{ id: 'sensor', label: 'Sensor' }] },
  { id: 'pass_through', label: 'Pass-through', help: 'Joins paired ports physically, no IP stack; may copy to monitor ports (a TAP).', icons: [{ id: 'patch', label: 'Patch panel' }, { id: 'tap', label: 'TAP' }] },
  { id: 'external_network', label: 'External network', help: 'A network outside the model, crossed as one hop (a private carrier, a partner network).', icons: [{ id: 'cloud', label: 'Cloud' }] },
];

/** Does a type say what it does by a purpose (a System)? */
export function hasPurpose(type: string): boolean {
  const t = typeDef(type);
  return !!t && t.behaviour === 'system';
}

export function purposeDef(id: string | undefined): PurposeDef | undefined {
  return id ? SYSTEM_PURPOSES.find((p) => p.id === id) : undefined;
}

// ------------------------------------------------------------ names and keys

/**
 * The key of a device in the Device types filter: its type, and for a
 * switch whether it is a Layer 2 or a Layer 3 one ("switch:l2",
 * "switch:l3"), and for a server whether it runs guests ("server:hypervisor",
 * "server:container"), so that these can be shown or hidden apart.
 */
export function typeKey(d: { type: string; layer3?: boolean; unmanaged?: boolean; hypervisor?: unknown; containerEngine?: unknown }): string {
  if (d.type === 'switch') return d.unmanaged ? 'switch:unmanaged' : d.layer3 ? 'switch:l3' : 'switch:l2';
  // a server by the service it runs guests with (one with both counts as a hypervisor)
  if (d.type === 'server' && d.hypervisor) return 'server:hypervisor';
  if (d.type === 'server' && d.containerEngine) return 'server:container';
  return d.type;
}

/** The keys a type's entry of the Device types filter may have, in the order they are listed. */
export function typeKeysOf(type: string): string[] {
  if (type === 'switch') return ['switch:l2', 'switch:l3', 'switch:unmanaged'];
  if (type === 'server') return ['server:hypervisor', 'server:container', 'server'];
  return [type];
}

/** A sub-entry's name under its type in the Device types filter ("Layer 2", "Hypervisor"). */
export function typeKeySubLabel(key: string): string {
  const subs: Record<string, string> = { 'switch:l2': 'Layer 2', 'switch:l3': 'Layer 3', 'switch:unmanaged': 'Unmanaged', 'server:hypervisor': 'Hypervisor', 'server:container': 'Container host', server: 'Other' };
  return subs[key] || typeKeyLabel(key);
}

/** The name of a Device types key ("Server", "Layer 2 switch", "Hypervisor server"). */
export function typeKeyLabel(key: string): string {
  if (key === 'switch:l2') return 'Layer 2 switch';
  if (key === 'switch:l3') return 'Layer 3 switch';
  if (key === 'switch:unmanaged') return 'Unmanaged switch';
  if (key === 'server:hypervisor') return 'Hypervisor server';
  if (key === 'server:container') return 'Container host server';
  return deviceTypeLabel(key) || key;
}

export function deviceTypeLabel(id: string): string {
  const t = typeDef(id);
  return t ? t.label : '';
}

/** A type's name with its article: "a Router", "an IDS/IPS", "an Access point". */
export function withArticle(name: string): string {
  return `${/^[aeio]/i.test(name) ? 'an' : 'a'} ${name}`;
}

/**
 * A type's display name inside a sentence ("… on access points and VPN gateways"): the label (or the
 * plural) in sentence case with its first word lowercased, acronyms (VPN, IDS/IPS) kept as they are.
 */
export function deviceTypeInText(id: string, plural = false): string {
  const t = typeDef(id);
  if (!t) return id;
  const words = (plural ? t.plural : t.label).split(' ');
  const acronym = (w: string): boolean => /^[A-Z0-9/]{2,}$/.test(w.replace(/[^A-Za-z0-9/]/g, ''));
  return words.map((w, i) => (i === 0 && !acronym(w) ? w.charAt(0).toLowerCase() + w.slice(1) : w)).join(' ');
}

/**
 * Second line of a device box: the display name of its type ("Layer 2
 * switch" / "Layer 3 switch" for a switch, the mode where it matters),
 * then its kind ("Router · Cloud gateway").
 */
export function deviceSubtitle(type: string, layer3?: boolean, extra?: { kind?: string; kindLabel?: string; mode?: string; purpose?: string; unmanaged?: boolean }): string {
  // a collapsed group's box (model/collapse.ts) is no device of its own
  if (extra && extra.kind === 'collapsed_group') return 'Collapsed group';
  let t = deviceTypeLabel(type);
  if (type === 'switch') t = extra && extra.unmanaged ? 'Unmanaged switch' : layer3 ? 'Layer 3 switch' : 'Layer 2 switch';
  else if (type === 'vm' && layer3) t = 'Virtual machine · Layer 3';
  const x = extra || {};
  const parts = [t];
  if (x.mode !== undefined && modesOf(type).length > 1 && x.mode !== modesOf(type)[0].id) {
    const m = modesOf(type).find((y) => y.id === x.mode);
    if (m) parts.push(m.label);
  }
  if (type === 'system' && x.purpose) {
    const p = purposeDef(x.purpose);
    if (p) parts.push(p.label);
  }
  const k = kindLabel({ type, kind: x.kind, kindLabel: x.kindLabel });
  if (k && k !== t) parts.push(k);
  return parts.join(' · ');
}

/** A device's line under its name: its type (with the switch's layer), its mode, a System's purpose and its kind ("Firewall · Transparent · NGFW"). */
export function deviceTypeLine(d: { type: string; layer3?: boolean; unmanaged?: boolean; kind?: string; kindLabel?: string; mode?: string; purpose?: string }): string {
  return deviceSubtitle(d.type, d.layer3, { kind: d.kind, kindLabel: d.kindLabel, mode: d.mode, purpose: d.purpose, unmanaged: d.unmanaged });
}

/** The type's name for a device, with the switch's layer ("Layer 3 switch"). */
export function deviceKindLabel(d: { type: string; layer3?: boolean; unmanaged?: boolean }): string {
  return deviceTypeLine(d);
}
