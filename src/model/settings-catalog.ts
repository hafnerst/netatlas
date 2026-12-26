/**
 * The device settings catalog (docs/FORMAT.md, "Device settings"; decisions 1–14 of the device-settings plan): every
 * configurable setting of a managed network device (a router, a switch, a firewall, an appliance), defined once — its id, category, value
 * type and grammar, scope, the device classes it applies to, its legend text and example, and whether the simulation
 * uses it. Validation, the Configuration card, the profiles, the coverage view, the device export and the docs all
 * read it; none of them knows a setting on its own. A new setting is one entry here.
 *
 *   id        `<category>.<name>` (`security.directed_broadcast`): the YAML path under `settings:`
 *             (`settings: {security: {directed_broadcast: false}}`), the export's key, the editor's and the docs';
 *   scope     device (one value per device), interface (one per port; written on a device it is the default of every
 *             port of the device), vlan (a map from VLAN ranges to values, per device);
 *   applies   the device classes (`settingsClass`): l2switch, l3switch, router, firewall (the management, AAA,
 *             logging, SNMP, crypto and Layer 3 security settings: NET.3.2 and the CIS firewall benchmarks),
 *             appliance_l3 (a VPN gateway, a load balancer: the firewall's) and appliance (an access point, an
 *             IDS/IPS, a Security gateway: the settings every class has, the management ones);
 *   type      bool, enum, number (min / max / step), text (a kind with its character rules), banner (multi-line text),
 *             list (of one item grammar), secret (a reference only, never a literal: decision 7), table (rows of
 *             named columns), vlanmap;
 *   simulated 'yes' (the simulation decides by it: `sim` names the parameter it feeds), else configuration only:
 *             no result claims it was applied;
 *   home      a setting the model already writes elsewhere (the hostname, an interface's MTU …): shown, covered and
 *             exported from that field; never written under `settings:`.
 *
 * Not stated is never defaulted (decision 3): a setting nobody wrote has no value, is absent from the export and is
 * listed by the coverage view. Values come from the profiles a device or port lists, in order, and its own values win
 * (`effectiveSettings`, decision 2). Maps keyed by model text are `Map`s, never plain objects. Pure, DOM-free.
 */

import { DeviceLike, capabilities } from './capabilities';
import { deviceTypeInText } from './device-types';
import { dnsNameKey } from './dns';
import { addrKey, parseAddress, parsePrefix } from './ip';
import { cellText } from './ruleset';
import { SECRET_REF_HINT, isSecretName, isSecretRef, literalSecretIn, secretFindingText } from './secret-ref';

// ------------------------------------------------------------ the vocabulary

export type SettingsClass = 'l2switch' | 'l3switch' | 'router' | 'firewall' | 'appliance_l3' | 'appliance';
export const SETTINGS_CLASSES: readonly SettingsClass[] = ['l2switch', 'l3switch', 'router', 'firewall', 'appliance_l3', 'appliance'];
export const CLASS_LABEL: { readonly [c in SettingsClass]: string } = {
  l2switch: 'Layer 2 switch', l3switch: 'Layer 3 switch', router: 'Router', firewall: 'Firewall',
  appliance_l3: 'VPN gateway / load balancer', appliance: 'Security appliance / access point',
};
/** The device types that hold settings, in words (for the messages on one that does not). */
export const SETTINGS_TYPES_TEXT = 'routers, switches, firewalls, VPN gateways, load balancers, access points, IDS/IPS and Security gateways';

export type SettingScope = 'device' | 'interface' | 'vlan';

export type CategoryId = 'system' | 'management' | 'users' | 'aaa' | 'logging' | 'snmp' | 'discovery' | 'crypto' | 'security' | 'l2' | 'l3' | 'qos' | 'interface' | 'custom';

export interface Category {
  id: CategoryId;
  label: string;
}

/** The categories, in the Configuration card's and the export's order. */
export const CATEGORIES: readonly Category[] = [
  { id: 'system', label: 'System' },
  { id: 'management', label: 'Management' },
  { id: 'users', label: 'Users & roles' },
  { id: 'aaa', label: 'AAA' },
  { id: 'logging', label: 'Time & logging' },
  { id: 'snmp', label: 'SNMP' },
  { id: 'discovery', label: 'Discovery' },
  { id: 'crypto', label: 'Crypto' },
  { id: 'security', label: 'Security' },
  { id: 'l2', label: 'Layer 2' },
  { id: 'l3', label: 'Layer 3' },
  { id: 'qos', label: 'Quality of service' },
  { id: 'interface', label: 'Interface' },
  { id: 'custom', label: 'Custom' },
];

/**
 * The Configuration card's groups (display only: the YAML path, the export and the profiles keep the categories). Each
 * setting is in one group (`settingGroup`); the card shows the groups that hold a setting of the device's class.
 */
export type GroupId = 'system' | 'access' | 'auth' | 'monitoring' | 'switching' | 'routing' | 'qos' | 'custom';
export const GROUPS: ReadonlyArray<{ id: GroupId; label: string }> = [
  { id: 'system', label: 'System' },
  { id: 'access', label: 'Remote access' },
  { id: 'auth', label: 'Users & authentication' },
  { id: 'monitoring', label: 'Monitoring' },
  { id: 'switching', label: 'Switching' },
  { id: 'routing', label: 'Routing & IP security' },
  { id: 'qos', label: 'Quality of service' },
  { id: 'custom', label: 'Custom' },
];
const GROUP_OF: { readonly [c in CategoryId]: GroupId } = {
  system: 'system', management: 'access', users: 'auth', aaa: 'auth', logging: 'monitoring', snmp: 'monitoring', discovery: 'monitoring',
  crypto: 'access', security: 'routing', l2: 'switching', l3: 'routing', qos: 'qos', interface: 'system', custom: 'custom',
};

/** The card group of a setting: its category's, except the banners (System) and the privileged-mode secret (Users). */
export function settingGroup(s: Pick<SettingDef, 'id' | 'category'>): GroupId {
  if (s.id === 'management.banner_pre_login' || s.id === 'management.banner_post_login') return 'system';
  if (s.id === 'management.enable_secret' || s.id === 'management.enable_secret_form') return 'auth';
  return GROUP_OF[s.category];
}

/** The character rules of a text value (`textProblems`). */
export type TextKind =
  /** one line of free text (a contact, a location, a description) */
  | 'line'
  /** a name: letters, digits, '.', '_' and '-' (a VRF, an interface) */
  | 'name'
  /** a DNS domain name */
  | 'domain'
  /** an IANA time zone (Europe/Berlin) or UTC with an offset (UTC+01:00) */
  | 'timezone'
  /** a host: an IP address or a DNS name (a device id is a name too) */
  | 'host'
  /** an SNMP object identifier in numbers (1.3.6.1.2.1) */
  | 'oid'
  /** VLANs and ranges in one text (10,20,30-39) */
  | 'vlans'
  /** a unicast MAC address (00:1c:73:00:00:99) */
  | 'mac'
  /** DSCP values in one text (10,12,14) */
  | 'dscp';

export type ListItem = 'host' | 'cidr' | 'vlan' | 'enum';

export interface TableColumn {
  id: string;
  type: 'enum' | 'number' | 'text' | 'secret' | 'bool';
  values?: readonly string[];
  text?: TextKind;
  min?: number;
  max?: number;
  /** a number without a fraction */
  integer?: boolean;
  /** a row must write it */
  required?: boolean;
  /** what it means (the row's Options, the docs) */
  help?: string;
  /** a rare column: behind the row's Options in the form */
  advanced?: boolean;
  /** an enum's values that are read and exported but not offered for a new row (a weak algorithm) */
  discouraged?: readonly string[];
}

export type SettingType =
  | { kind: 'bool' }
  | { kind: 'enum'; values: readonly string[] }
  | { kind: 'number'; min: number; max: number; step?: number; unit?: string; integer?: boolean }
  | { kind: 'text'; text: TextKind; max: number }
  | { kind: 'banner' }
  | { kind: 'list'; item: ListItem; values?: readonly string[]; max: number }
  | { kind: 'secret' }
  /**
   * rows of named columns. `plain`: a row may be written as the bare text of that column (`[10.0.99.10]`), and one that
   * holds nothing else is that text (`hostRows` reads both); `unique`: no two rows with the same value of that column
   */
  | { kind: 'table'; columns: readonly TableColumn[]; max: number; plain?: string; unique?: string }
  | { kind: 'vlanmap'; min: number; max: number; step?: number };

export interface SettingDef {
  id: string;
  category: CategoryId;
  label: string;
  scope: SettingScope;
  applies: readonly SettingsClass[];
  type: SettingType;
  /** what it means (the tooltip, the legend, the docs) */
  meaning: string;
  /** an example value as YAML writes it */
  example: string;
  /** 'yes': the simulation decides by it */
  simulated: 'yes' | 'no';
  /** the simulation parameter it feeds (analysis/sim/params.ts) */
  sim?: string;
  /** written elsewhere in the model: the device's or interface's own key */
  home?: string;
  /** the value whose effect a bool's true has, as the export's comment and the legend say it (on: "sends") */
  vendorNote?: string;
  /**
   * A main toggle that is no bool: the value that means off (an enum's 'off', a number's 0). Every bool is a toggle
   * whose off is false. On the card a toggle row shows its details only while it is on.
   */
  off?: string | number;
  /** a toggle whose hardened state is off (Telnet, HTTP, CDP …): while it is not stated, the card offers "Write Off" */
  secureOff?: true;
  /**
   * A feature key added after its details (FORMAT.md, the implied-on rule): the detail that implies it. Not stated, the
   * feature counts as on while that detail is stated, so a file that lists NTP servers without `logging.ntp` keeps its
   * meaning (a mere side detail, such as a profile's "DHCP snooping: trusted" off, implies nothing).
   */
  implied?: string;
  /** a rare setting: under the More… fold of its Configuration group */
  advanced?: true;
  /** an extra nobody has to state: coverage does not count it, and the export's `not_stated` does not list it */
  optional?: true;
  /** an older key: the form shows it only while it is written */
  whileWritten?: true;
  /** the setting that took an older key's place: once it is stated, the older one is not missing */
  replacedBy?: string;
  /** a detail: shown, and in effect, only while this holds (its feature is on, or an enum holds one of the values) */
  requires?: Requirement;
}

/**
 * When a detail is in effect: one of `ids` (OR) is on — or, with `is`, holds one of those values — and that setting's
 * own requirement holds. An id that does not apply to the device's class is left out; with none left, it holds.
 */
export interface Requirement {
  ids: readonly string[];
  is?: readonly string[];
  /** several gates: the card shows these details as one box of this name, after the gates */
  label?: string;
}

// ------------------------------------------------------------ limits (it-security's caps)

export const SETTINGS_LIMITS = {
  /** settings written per device, interface or profile */
  settings: 200,
  customSettings: 100,
  /** x-<vendor> entries per device, interface or profile, and a value's length, and a vendor block's size */
  passthrough: 200,
  passthroughValue: 4000,
  passthroughBlock: 65536,
  profiles: 64,
  profilesPerObject: 32,
  users: 64,
  /** a user's SSH keys (a key's length: secret-ref.ts SSH_KEY_MAX) */
  sshKeys: 16,
  roles: 64,
  /** a banner: characters and lines */
  banner: 2000,
  bannerLines: 40,
  /** a one-line text */
  line: 255,
  /** the values of a custom enum setting, and a role's vendor hints */
  enumValues: 64,
  vendorHints: 32,
} as const;

/** The grammar of a catalog id (`security.directed_broadcast`) and of a vendor key (`x-cisco-ios`). */
export const SETTING_ID = /^[a-z][a-z0-9_]{0,40}(\.[a-z][a-z0-9_]{0,40}){1,3}$/;
export const VENDOR_KEY = /^x-[a-z0-9][a-z0-9-]{0,31}$/;

// ------------------------------------------------------------ the v1 catalog

const ALL: readonly SettingsClass[] = SETTINGS_CLASSES;
const L3: readonly SettingsClass[] = ['l3switch', 'router', 'firewall', 'appliance_l3'];
const ROUTING: readonly SettingsClass[] = ['l3switch', 'router'];
const SW: readonly SettingsClass[] = ['l2switch', 'l3switch'];
/** what has queues to sort traffic into */
const QOS: readonly SettingsClass[] = ['l2switch', 'l3switch', 'router'];
const SFLOW: readonly SettingsClass[] = ['l2switch', 'l3switch', 'router', 'firewall', 'appliance_l3'];
const B = { kind: 'bool' } as const;
const SEVERITIES = ['emergency', 'alert', 'critical', 'error', 'warning', 'notice', 'informational', 'debugging'] as const;
/** The transports of a syslog message and the port each uses when none is written (RFC 5426, RFC 6587's practice, RFC 5425). */
export const SYSLOG_PORTS: { readonly [transport: string]: number } = { udp: 514, tcp: 514, tls: 6514 };
/** The algorithms of an NTP key, the strongest first (RFC 8573: AES-CMAC in place of MD5). */
export const NTP_KEY_ALGORITHMS = ['aes-128-cmac', 'sha-512', 'sha-384', 'sha-256', 'sha-1', 'md5'] as const;
const FACILITIES = ['kern', 'user', 'daemon', 'auth', 'syslog', 'local0', 'local1', 'local2', 'local3', 'local4', 'local5', 'local6', 'local7'] as const;
/** What a password's reference resolves to: the password itself, a finished hash, or the text the device's own configuration shows. */
export const SECRET_FORMS = ['plain', 'sha512', 'scrypt', 'pbkdf2', 'encrypted'] as const;
export type SecretForm = (typeof SECRET_FORMS)[number];
/** The services whose source interface or VRF can be stated one by one (`management.sources`, model/service-sources.ts). */
export const SOURCE_SERVICES = ['ssh', 'https', 'snmp', 'ntp', 'syslog', 'aaa'] as const;
export type SourceService = (typeof SOURCE_SERVICES)[number];
const S = (id: string, category: CategoryId, label: string, scope: SettingScope, applies: readonly SettingsClass[], type: SettingType, meaning: string, example: string, more: Partial<SettingDef> = {}): SettingDef => ({
  id,
  category,
  label,
  scope,
  applies,
  type,
  meaning,
  example,
  simulated: 'no',
  ...more,
});

const on = (...ids: string[]): Requirement => ({ ids });
const is = (id: string, ...values: string[]): Requirement => ({ ids: [id], is: values });
/** the remote-session details: in effect while any remote login is on */
const REMOTE: Requirement = { ...on('management.ssh', 'management.telnet', 'management.http', 'management.https'), label: 'Remote sessions' };

export const SETTINGS: readonly SettingDef[] = [
  // System
  S('system.hostname', 'system', 'Hostname', 'device', ALL, { kind: 'text', text: 'name', max: 63 }, 'The name the device calls itself (prompt, logs, SNMP sysName)', 'core-sw-1', { home: 'hostname' }),
  S('system.domain_name', 'system', 'Domain name', 'device', ALL, { kind: 'text', text: 'domain', max: 253 }, 'The DNS domain the device appends to its hostname and to short names', 'example.net'),
  S('system.timezone', 'system', 'Time zone', 'device', ALL, { kind: 'text', text: 'timezone', max: 64 }, 'The time zone of its clock, logs and timestamps (an IANA zone or UTC with an offset)', 'Europe/Berlin'),
  S('system.contact', 'system', 'Contact', 'device', ALL, { kind: 'text', text: 'line', max: 255 }, 'Who is responsible for the device (also SNMP sysContact)', 'noc@example.net'),
  S('system.location', 'system', 'Location', 'device', ALL, { kind: 'text', text: 'line', max: 255 }, 'Where the device is (also SNMP sysLocation)', 'Building A, rack 3'),
  // Management
  S('management.banner_pre_login', 'management', 'Banner before login', 'device', ALL, { kind: 'banner' }, 'The text shown before a user logs in (a legal notice)', '"Authorized access only."'),
  S('management.banner_post_login', 'management', 'Banner after login', 'device', ALL, { kind: 'banner' }, 'The text shown after a user has logged in (message of the day)', '"Changes need a ticket."'),
  S('management.ssh', 'management', 'SSH', 'device', ALL, B, 'Whether the device accepts SSH logins', 'true'),
  S('management.ssh_version', 'management', 'SSH versions', 'device', ALL, { kind: 'enum', values: ['2', '1-2'] }, 'The SSH protocol versions it accepts (2 only, or 1 and 2)', '"2"', { requires: on('management.ssh') }),
  S('management.ssh_timeout', 'management', 'SSH timeout', 'device', ALL, { kind: 'number', min: 1, max: 3600, unit: 's', integer: true }, 'How long an SSH login may take before the device drops it (seconds)', '60', { requires: on('management.ssh') }),
  S('management.ssh_password_login', 'management', 'SSH password login', 'device', ALL, B, 'Whether SSH accepts passwords (off: SSH keys only)', 'false', { requires: on('management.ssh'), secureOff: true, optional: true }),
  S('management.ssh_port', 'management', 'SSH port', 'device', ALL, { kind: 'number', min: 1, max: 65535, integer: true }, 'The TCP port SSH answers on (not stated: 22)', '22', { requires: on('management.ssh'), advanced: true, optional: true }),
  S('management.telnet', 'management', 'Telnet', 'device', ALL, B, 'Whether the device accepts Telnet logins (unencrypted)', 'false', { secureOff: true }),
  S('management.http', 'management', 'HTTP', 'device', ALL, B, 'Whether its web interface answers on HTTP (unencrypted)', 'false', { secureOff: true }),
  S('management.https', 'management', 'HTTPS', 'device', ALL, B, 'Whether its web interface answers on HTTPS', 'true'),
  S('management.vrf', 'management', 'Management VRF', 'device', ALL, { kind: 'text', text: 'name', max: 64 }, 'The VRF its management traffic uses (one of its interfaces’ VRFs)', 'mgmt'),
  S('management.interface', 'management', 'Management interface', 'device', ALL, { kind: 'text', text: 'name', max: 64 }, 'The interface its management traffic leaves by and is answered from (one of its interfaces)', 'mgmt0'),
  S('management.sources', 'management', 'Different source per service', 'device', ALL, {
    kind: 'table', max: SOURCE_SERVICES.length, unique: 'service', columns: [
      { id: 'service', type: 'enum', values: SOURCE_SERVICES, required: true, help: 'The service that leaves by another way.' },
      { id: 'interface', type: 'text', text: 'name', help: 'The interface it uses (one of the device’s).' },
      { id: 'vrf', type: 'text', text: 'name', help: 'Its VRF (the interface’s if empty).' },
    ],
  }, 'The services that use another interface or VRF than the management interface and VRF', '[{service: syslog, interface: Loopback0}]', { advanced: true, optional: true }),
  S('management.allowed_networks', 'management', 'Allowed management networks', 'device', ALL, { kind: 'list', item: 'cidr', max: 64 }, 'The networks management logins may come from; others are refused', '[10.0.99.0/24]', { requires: REMOTE }),
  S('management.console_timeout', 'management', 'Console timeout', 'device', ALL, { kind: 'number', min: 0, max: 1440, unit: 'min', integer: true }, 'Idle minutes before a console session is closed (0: never)', '10'),
  S('management.vty_timeout', 'management', 'Remote session timeout', 'device', ALL, { kind: 'number', min: 0, max: 1440, unit: 'min', integer: true }, 'Idle minutes before an SSH or Telnet session is closed (0: never)', '10', { requires: REMOTE }),
  S('management.session_limit', 'management', 'Management sessions', 'device', ALL, { kind: 'number', min: 1, max: 64, integer: true }, 'The most management sessions at the same time', '4', { requires: REMOTE }),
  S('management.ssh_auth_retries', 'management', 'SSH authentication retries', 'device', ALL, { kind: 'number', min: 1, max: 5, integer: true }, 'Failed SSH authentication attempts before the session is dropped', '3', { requires: on('management.ssh') }),
  S('management.aux_port', 'management', 'Auxiliary port logins', 'device', ['router'], B, 'Whether the auxiliary (modem) port accepts logins', 'false', { secureOff: true }),
  S('management.tcp_keepalives', 'management', 'Management TCP keepalives', 'device', ALL, B, 'Whether idle management TCP sessions are probed and closed when dead', 'true', { requires: REMOTE }),
  S('management.enable_secret', 'management', 'Privileged-mode secret', 'device', ALL, { kind: 'secret' }, 'The secret for privileged mode (enable), as a reference to a vault', 'vault:net/enable'),
  S('management.enable_secret_form', 'management', 'Privileged-mode secret: form', 'device', ALL, { kind: 'enum', values: SECRET_FORMS }, 'What the reference holds: plain text, a finished hash, or the text the device’s configuration shows', 'scrypt', { advanced: true, optional: true }),
  // Users & roles (the users and roles themselves: `users:` and `roles:`)
  S('users.password_min_length', 'users', 'Minimum password length', 'device', ALL, { kind: 'number', min: 1, max: 128, integer: true }, 'The shortest password a local user may set', '12'),
  S('users.password_complexity', 'users', 'Password complexity', 'device', ALL, B, 'Whether passwords must mix character classes', 'true'),
  S('users.password_min_upper', 'users', 'Upper-case letters', 'device', ALL, { kind: 'number', min: 0, max: 16, integer: true }, 'The fewest upper-case letters a password must hold', '1', { requires: on('users.password_complexity') }),
  S('users.password_min_lower', 'users', 'Lower-case letters', 'device', ALL, { kind: 'number', min: 0, max: 16, integer: true }, 'The fewest lower-case letters a password must hold', '1', { requires: on('users.password_complexity') }),
  S('users.password_min_digits', 'users', 'Digits', 'device', ALL, { kind: 'number', min: 0, max: 16, integer: true }, 'The fewest digits a password must hold', '1', { requires: on('users.password_complexity') }),
  S('users.password_min_special', 'users', 'Special characters', 'device', ALL, { kind: 'number', min: 0, max: 16, integer: true }, 'The fewest special characters (neither letter nor digit) a password must hold', '1', { requires: on('users.password_complexity') }),
  S('users.password_hash', 'users', 'Password storage', 'device', ALL, { kind: 'enum', values: ['strongest', 'sha512', 'scrypt', 'pbkdf2'] }, 'How local passwords are stored (a one-way hash: the strongest the device has, or a named one)', 'scrypt'),
  S('users.lockout_attempts', 'users', 'Login attempts before lockout', 'device', ALL, { kind: 'number', min: 0, max: 100, integer: true }, 'Failed logins before the account is locked (0: no lockout)', '5', { off: 0 }),
  S('users.lockout_time', 'users', 'Lockout time', 'device', ALL, { kind: 'number', min: 1, max: 86400, unit: 's', integer: true }, 'How long a locked account stays locked (seconds)', '900', { requires: on('users.lockout_attempts') }),
  S('users.lockout_window', 'users', 'Lockout window', 'device', ALL, { kind: 'number', min: 1, max: 86400, unit: 's', integer: true }, 'Failed logins count towards the lockout when they fall within this time (seconds)', '60', { requires: on('users.lockout_attempts'), advanced: true, optional: true }),
  S('users.password_history', 'users', 'Password history', 'device', ALL, { kind: 'number', min: 0, max: 64, integer: true }, 'How many earlier passwords a new one must differ from (0: none)', '5', { advanced: true, optional: true }),
  S('users.password_max_age', 'users', 'Maximum password age', 'device', ALL, { kind: 'number', min: 0, max: 9999, unit: 'days', integer: true }, 'Days until a password has to be changed (0: never)', '180', { advanced: true, optional: true }),
  S('users.password_min_changed', 'users', 'Changed characters', 'device', ALL, { kind: 'number', min: 0, max: 64, integer: true }, 'The fewest characters in which a new password differs from the last one', '4', { advanced: true, optional: true }),
  // AAA
  S('aaa.enabled', 'aaa', 'AAA', 'device', ALL, B, 'Whether logins are checked with RADIUS or TACACS+ servers (not stated with servers listed: on)', 'true', { implied: 'aaa.servers' }),
  S('aaa.servers', 'aaa', 'AAA servers', 'device', ALL, {
    kind: 'table', max: 16, columns: [
      { id: 'host', type: 'text', text: 'host', required: true },
      { id: 'protocol', type: 'enum', values: ['radius', 'tacacs'], required: true },
      { id: 'key', type: 'secret', required: true },
      { id: 'port', type: 'number', min: 1, max: 65535, advanced: true, help: 'The server’s port (RADIUS 1812, TACACS+ 49).' },
      { id: 'timeout', type: 'number', min: 1, max: 1000, integer: true, advanced: true, help: 'Seconds to wait for its answer before the next server is asked.' },
      { id: 'interface', type: 'text', text: 'name', advanced: true, help: 'The interface it is asked from (the management interface if empty).' },
      { id: 'vrf', type: 'text', text: 'name', advanced: true, help: 'The VRF it is reached in (the interface’s if empty).' },
    ],
  }, 'The RADIUS and TACACS+ servers it asks, in order, each with its shared key as a reference', '[{host: 10.0.99.5, protocol: tacacs, key: "vault:net/tacacs"}]', { requires: on('aaa.enabled') }),
  S('aaa.authentication_order', 'aaa', 'Authentication order', 'device', ALL, { kind: 'list', item: 'enum', values: ['local', 'radius', 'tacacs'], max: 3 }, 'The methods a login is checked with, in order', '[tacacs, local]', { requires: on('aaa.enabled') }),
  S('aaa.accounting', 'aaa', 'Accounting', 'device', ALL, B, 'Whether logins, commands and the sessions of ports with port access control are reported to the AAA servers', 'true', { requires: on('aaa.enabled') }),
  S('aaa.authorization', 'aaa', 'Authorization', 'device', ALL, { kind: 'list', item: 'enum', values: ['login', 'commands'], max: 2 }, 'What the AAA servers decide after the login: the user’s rights (login), each command (commands)', '[login, commands]', { requires: on('aaa.enabled'), advanced: true, optional: true }),
  S('aaa.fail_through', 'aaa', 'Go on after a reject', 'device', ALL, B, 'Whether the next method is asked when one refuses the login (off: only when it does not answer)', 'false', { requires: on('aaa.enabled'), advanced: true, optional: true, secureOff: true }),
  S('aaa.console_order', 'aaa', 'Authentication order on the console', 'device', ALL, { kind: 'list', item: 'enum', values: ['local', 'radius', 'tacacs'], max: 3 }, 'The methods a console login is checked with (not stated: the authentication order)', '[local]', { requires: on('aaa.enabled'), advanced: true, optional: true }),
  S('aaa.dynamic_authorization', 'aaa', 'Change of authorization', 'device', ALL, B, 'Whether the RADIUS servers may change or end a running session (RFC 5176)', 'true', { requires: on('aaa.enabled'), advanced: true, optional: true }),
  // Time & logging
  S('logging.ntp', 'logging', 'NTP', 'device', ALL, B, 'Whether its clock follows NTP servers (not stated with servers listed: on)', 'true', { implied: 'logging.ntp_servers' }),
  S('logging.ntp_servers', 'logging', 'NTP servers', 'device', ALL, {
    kind: 'table', max: 8, plain: 'host', unique: 'host', columns: [
      { id: 'host', type: 'text', text: 'host', required: true },
      { id: 'key', type: 'number', min: 1, max: 65535, integer: true, advanced: true, help: 'The id of the NTP key that authenticates it.' },
      { id: 'prefer', type: 'bool', advanced: true, help: 'Taken before the others while it answers.' },
      { id: 'fast_start', type: 'bool', advanced: true, help: 'Asked several times at the start, for a quick first time.' },
      { id: 'nts', type: 'bool', advanced: true, help: 'Authenticated by NTS: a TLS key exchange on TCP 4460 first.' },
    ],
  }, 'The time servers its clock follows, each a host or a row (the simulation asks those that are NTP servers of the model)', '[10.0.99.10, {host: time.example.net, nts: true}]', { requires: on('logging.ntp') }),
  S('logging.ntp_keys', 'logging', 'NTP keys', 'device', ALL, {
    kind: 'table', max: 16, unique: 'id', columns: [
      { id: 'id', type: 'number', min: 1, max: 65535, integer: true, required: true },
      { id: 'algorithm', type: 'enum', values: NTP_KEY_ALGORITHMS, required: true, discouraged: ['md5'] },
      { id: 'key', type: 'secret', required: true },
    ],
  }, 'The keys NTP packets are authenticated with, each with its number and algorithm; a server names one by its number', '[{id: 1, algorithm: sha-256, key: "vault:net/ntp"}]', { requires: on('logging.ntp'), optional: true }),
  S('logging.ntp_key', 'logging', 'NTP authentication key', 'device', ALL, { kind: 'secret' }, 'One key without a number or an algorithm, as a reference, for every server that names no key (use ntp_keys)', 'vault:net/ntp', { requires: on('logging.ntp'), whileWritten: true, replacedBy: 'logging.ntp_keys' }),
  S('logging.syslog', 'logging', 'Syslog', 'device', ALL, B, 'Whether it sends its log messages to syslog servers (not stated with servers listed: on)', 'true', { implied: 'logging.syslog_servers' }),
  S('logging.syslog_servers', 'logging', 'Syslog servers', 'device', ALL, {
    kind: 'table', max: 8, plain: 'host', unique: 'host', columns: [
      { id: 'host', type: 'text', text: 'host', required: true },
      { id: 'transport', type: 'enum', values: ['udp', 'tcp', 'tls'], advanced: true, help: 'How its messages travel (UDP if empty); TLS encrypts them.' },
      { id: 'port', type: 'number', min: 1, max: 65535, integer: true, advanced: true, help: 'The server’s port (514; with TLS 6514).' },
      { id: 'ca', type: 'secret', advanced: true, help: 'TLS: the CA its certificate is checked with, as a reference.' },
      { id: 'peer_name', type: 'text', text: 'domain', advanced: true, help: 'TLS: the name its certificate must have (the host if empty).' },
      { id: 'severity', type: 'enum', values: SEVERITIES, advanced: true, help: 'The least severe message sent to it (Syslog severity if empty).' },
    ],
  }, 'The servers its log messages are sent to, each a host or a row', '[10.0.99.20, {host: 10.0.99.21, transport: tls, ca: "vault:pki/log-ca"}]', { requires: on('logging.syslog') }),
  S('logging.source_interface', 'logging', 'Log source interface', 'device', ALL, { kind: 'text', text: 'name', max: 64 }, 'The interface its log messages are sent from (one of its interfaces)', 'Loopback0', { requires: on('logging.syslog') }),
  S('logging.config_changes', 'logging', 'Log configuration changes', 'device', ALL, B, 'Whether every configuration change is logged (who, what, when)', 'true'),
  S('logging.login_events', 'logging', 'Log logins', 'device', ALL, B, 'Whether successful and failed logins are logged', 'true'),
  S('logging.syslog_severity', 'logging', 'Syslog severity', 'device', ALL, { kind: 'enum', values: SEVERITIES }, 'The least severe message it sends to the syslog servers', 'informational', { requires: on('logging.syslog') }),
  S('logging.syslog_facility', 'logging', 'Syslog facility', 'device', ALL, { kind: 'enum', values: FACILITIES }, 'The facility its syslog messages carry (not stated: each message keeps its own)', 'local6', { requires: on('logging.syslog'), advanced: true, optional: true }),
  S('logging.buffer_size', 'logging', 'Log buffer', 'device', ALL, { kind: 'number', min: 4096, max: 2147483647, unit: 'bytes', integer: true }, 'The size of its local log buffer (bytes)', '65536'),
  S('logging.timestamps', 'logging', 'Log timestamps', 'device', ALL, { kind: 'enum', values: ['none', 'uptime', 'datetime', 'datetime-ms', 'datetime-ms-tz'] }, 'How its log messages are stamped (tz: with the time zone)', 'datetime-ms'),
  S('logging.sflow', 'logging', 'sFlow', 'device', SFLOW, B, 'Whether it sends samples of its traffic to collectors (not stated with collectors listed: on)', 'true', { implied: 'logging.sflow_collectors', optional: true }),
  S('logging.sflow_collectors', 'logging', 'sFlow collectors', 'device', SFLOW, {
    kind: 'table', max: 8, plain: 'host', unique: 'host', columns: [
      { id: 'host', type: 'text', text: 'host', required: true },
      { id: 'port', type: 'number', min: 1, max: 65535, integer: true, advanced: true, help: 'The collector’s UDP port (6343).' },
    ],
  }, 'Where it sends its samples, each a host or a row', '[10.0.99.50]', { requires: on('logging.sflow'), optional: true }),
  S('logging.sflow_sample_rate', 'logging', 'sFlow sampling', 'device', SFLOW, { kind: 'number', min: 256, max: 16777216, integer: true }, 'One packet in this many is sampled', '16384', { requires: on('logging.sflow'), advanced: true, optional: true }),
  S('logging.sflow_interval', 'logging', 'sFlow counters', 'device', SFLOW, { kind: 'number', min: 1, max: 3600, unit: 's', integer: true }, 'How often it sends the counters of its ports (seconds)', '20', { requires: on('logging.sflow'), advanced: true, optional: true }),
  S('logging.sflow_port', 'logging', 'sFlow on this port', 'interface', SFLOW, B, 'Whether the port’s traffic is sampled (not stated: as the device)', 'false', { requires: on('logging.sflow'), advanced: true, optional: true }),
  // SNMP
  S('snmp.enabled', 'snmp', 'SNMP', 'device', ALL, B, 'Whether the device answers SNMP', 'true'),
  S('snmp.version', 'snmp', 'SNMP versions', 'device', ALL, { kind: 'enum', values: ['v2c', 'v3', 'v2c-v3'] }, 'The SNMP versions it answers', 'v3', { requires: on('snmp.enabled') }),
  S('snmp.communities', 'snmp', 'SNMPv2c communities', 'device', ALL, { kind: 'table', max: 8, columns: [{ id: 'community', type: 'secret', required: true }, { id: 'access', type: 'enum', values: ['read-only', 'read-write'], required: true }] }, 'The v2c communities it answers (a community is a password: a reference only)', '[{community: "vault:net/snmp-ro", access: read-only}]', { requires: is('snmp.version', 'v2c', 'v2c-v3') }),
  S('snmp.v3_users', 'snmp', 'SNMPv3 users', 'device', ALL, { kind: 'table', max: 16, columns: [{ id: 'name', type: 'text', text: 'name', required: true }, { id: 'auth', type: 'enum', values: ['sha', 'sha-256', 'sha-384', 'sha-512'], required: true }, { id: 'auth_key', type: 'secret', required: true }, { id: 'priv', type: 'enum', values: ['aes-128', 'aes-192', 'aes-256'] }, { id: 'priv_key', type: 'secret' }, { id: 'access', type: 'enum', values: ['read-only', 'read-write'], help: 'What the user may do.' }, { id: 'view', type: 'text', text: 'name', advanced: true, help: 'The SNMP view it is limited to (everything if empty).' }] }, 'The v3 users, their authentication and privacy, with their keys as references', '[{name: monitor, auth: sha-256, auth_key: "vault:net/snmp-auth", priv: aes-128, priv_key: "vault:net/snmp-priv"}]', { requires: is('snmp.version', 'v3', 'v2c-v3') }),
  S('snmp.views', 'snmp', 'SNMP views', 'device', ALL, {
    kind: 'table', max: 32, columns: [
      { id: 'name', type: 'text', text: 'name', required: true },
      { id: 'oid', type: 'text', text: 'oid', required: true },
      { id: 'mode', type: 'enum', values: ['include', 'exclude'], required: true },
    ],
  }, 'The parts of the SNMP tree a v3 user can be limited to; a view may have several rows', '[{name: interfaces, oid: 1.3.6.1.2.1.2, mode: include}]', { requires: is('snmp.version', 'v3', 'v2c-v3'), advanced: true, optional: true }),
  S('snmp.allowed_networks', 'snmp', 'SNMP allowed networks', 'device', ALL, { kind: 'list', item: 'cidr', max: 64 }, 'The networks that may query it by SNMP; others are refused', '[10.0.99.0/24]', { requires: on('snmp.enabled') }),
  S('snmp.trap_receivers', 'snmp', 'Trap receivers', 'device', ALL, {
    kind: 'table', max: 8, plain: 'host', unique: 'host', columns: [
      { id: 'host', type: 'text', text: 'host', required: true },
      { id: 'version', type: 'enum', values: ['v2c', 'v3'], advanced: true, help: 'The SNMP version of the traps sent to it.' },
      { id: 'user', type: 'text', text: 'name', advanced: true, help: 'The SNMPv3 user the traps are sent as.' },
    ],
  }, 'Where it sends its SNMP traps, each a host or a row', '[10.0.99.30, {host: 10.0.99.31, version: v3, user: monitor}]', { requires: on('snmp.enabled') }),
  // Discovery (interface scope: written on the device it is every port's)
  S('discovery.lldp', 'discovery', 'LLDP', 'interface', ALL, B, 'Whether the port sends and receives LLDP (written on the device: every port’s)', 'true'),
  S('discovery.cdp', 'discovery', 'CDP', 'interface', ALL, B, 'Whether the port sends and receives CDP (written on the device: every port’s)', 'false', { secureOff: true }),
  // Crypto
  S('crypto.fips_mode', 'crypto', 'FIPS mode', 'device', ALL, B, 'Whether only FIPS-approved algorithms are used', 'true'),
  S('crypto.ssh_host_key_type', 'crypto', 'SSH host key type', 'device', ALL, { kind: 'enum', values: ['rsa-2048', 'rsa-3072', 'rsa-4096', 'ecdsa-p256', 'ecdsa-p384', 'ed25519'] }, 'The algorithm (and size) of its SSH host key', 'ed25519', { requires: on('management.ssh') }),
  S('crypto.ssh_ciphers', 'crypto', 'SSH ciphers', 'device', ALL, { kind: 'list', item: 'enum', values: ['aes128-ctr', 'aes192-ctr', 'aes256-ctr', 'aes128-gcm', 'aes256-gcm', 'chacha20-poly1305'], max: 6 }, 'The SSH ciphers it offers', '[aes256-gcm, chacha20-poly1305]', { requires: on('management.ssh') }),
  S('crypto.ssh_kex', 'crypto', 'SSH key exchanges', 'device', ALL, { kind: 'list', item: 'enum', values: ['curve25519-sha256', 'ecdh-sha2-nistp256', 'ecdh-sha2-nistp384', 'ecdh-sha2-nistp521', 'diffie-hellman-group14-sha256', 'diffie-hellman-group16-sha512'], max: 6 }, 'The SSH key exchanges it offers', '[curve25519-sha256]', { requires: on('management.ssh') }),
  S('crypto.ssh_macs', 'crypto', 'SSH MACs', 'device', ALL, { kind: 'list', item: 'enum', values: ['hmac-sha2-256', 'hmac-sha2-512', 'hmac-sha2-256-etm', 'hmac-sha2-512-etm'], max: 4 }, 'The SSH message authentication codes it offers', '[hmac-sha2-256-etm]', { requires: on('management.ssh') }),
  S('crypto.tls_min_version', 'crypto', 'Lowest TLS version', 'device', ALL, { kind: 'enum', values: ['1.2', '1.3'] }, 'The lowest TLS version its HTTPS and API accept', '"1.2"', { requires: on('management.https') }),
  // Security (Layer 3)
  S('security.directed_broadcast', 'security', 'Forward directed broadcasts', 'interface', L3, B, 'Whether a packet to the broadcast address of the port’s subnet is sent out as a broadcast (RFC 2644: off)', 'false', { simulated: 'yes', sim: 'directed-broadcast', secureOff: true }),
  S('security.proxy_arp', 'security', 'Proxy ARP', 'interface', L3, B, 'Whether the port answers ARP for addresses it has a route to on another interface', 'false', { simulated: 'yes', sim: 'proxy-arp', secureOff: true }),
  S('security.icmp_redirects', 'security', 'ICMP redirects', 'interface', L3, B, 'Whether it tells a sender of a better next hop on the same subnet (ICMP redirect)', 'false', { simulated: 'yes', sim: 'icmp-redirects', secureOff: true }),
  S('security.icmp_unreachables', 'security', 'ICMP unreachables', 'interface', L3, B, 'Whether it answers what it can’t deliver with ICMP destination unreachable', 'true', { simulated: 'yes', sim: 'icmp-unreachables' }),
  S('security.source_routing', 'security', 'IP source routing', 'device', L3, B, 'Whether it honours IP source-route options', 'false', { secureOff: true }),
  S('security.urpf', 'security', 'Unicast RPF', 'interface', L3, { kind: 'enum', values: ['off', 'strict', 'loose'] }, 'Checks a packet’s source: strict (route back out of this port), loose (any route), off', 'strict', { off: 'off' }),
  S('security.icmp_mask_reply', 'security', 'ICMP mask replies', 'interface', L3, B, 'Whether it answers ICMP address-mask requests', 'false', { secureOff: true }),
  S('security.ip_options', 'security', 'IP options', 'device', L3, { kind: 'enum', values: ['forward', 'ignore', 'drop'] }, 'What it does with packets that carry IP options', 'drop'),
  S('security.ipv6_rh0_drop', 'security', 'Drop IPv6 type-0 routing headers', 'device', L3, B, 'Whether IPv6 packets with a type-0 routing header are dropped (RFC 5095)', 'true'),
  S('security.gratuitous_arp_send', 'security', 'Send gratuitous ARP', 'interface', L3, B, 'Whether the port announces its address with a gratuitous ARP when it comes up', 'true', { simulated: 'yes', sim: 'garp-send' }),
  S('security.gratuitous_arp_accept', 'security', 'Accept gratuitous ARP', 'interface', L3, B, 'Whether an unsolicited ARP reply updates the port’s ARP table', 'false', { simulated: 'yes', sim: 'garp-accept', secureOff: true }),
  // Layer 2
  S('l2.stp_mode', 'l2', 'Spanning tree mode', 'device', SW, { kind: 'enum', values: ['rstp', 'mstp', 'pvst', 'stp', 'off'] }, 'Its spanning-tree protocol: RSTP, MSTP, Rapid PVST+, STP, or off', 'rstp', { simulated: 'yes', sim: 'stp-mode', off: 'off' }),
  S('l2.stp_priority', 'l2', 'Bridge priority', 'device', SW, { kind: 'number', min: 0, max: 61440, step: 4096, integer: true }, 'Its bridge priority (lower wins the root election), a multiple of 4096', '4096', { simulated: 'yes', sim: 'bridge-priority', requires: on('l2.stp_mode') }),
  S('l2.stp_vlan_priority', 'l2', 'Bridge priority per VLAN', 'vlan', SW, { kind: 'vlanmap', min: 0, max: 61440, step: 4096 }, 'MSTP or Rapid PVST+: its bridge priority per VLAN (range: priority)', '{"10": 4096, "20-29": 8192}', { simulated: 'yes', sim: 'bridge-priority-vlans', requires: is('l2.stp_mode', 'mstp', 'pvst') }),
  S('l2.mst_region', 'l2', 'MST region', 'device', SW, { kind: 'text', text: 'name', max: 32 }, 'The name of its MST region: switches share instances only when name, revision and VLANs agree', 'CAMPUS', { requires: is('l2.stp_mode', 'mstp'), optional: true }),
  S('l2.mst_revision', 'l2', 'MST revision', 'device', SW, { kind: 'number', min: 0, max: 65535, integer: true }, 'The revision number of its MST region, the same on every switch of it', '1', { requires: is('l2.stp_mode', 'mstp'), advanced: true, optional: true }),
  S('l2.mst_instances', 'l2', 'MST instances', 'device', SW, {
    kind: 'table', max: 64, unique: 'id', columns: [
      { id: 'id', type: 'number', min: 1, max: 4094, integer: true, required: true, help: 'The instance’s number, the same in the whole region' },
      { id: 'vlans', type: 'text', text: 'vlans', required: true, help: 'Its VLANs; a VLAN in none is in instance 0' },
    ],
  }, 'Which VLANs share a spanning tree; its priority is the one of its VLANs (l2.stp_vlan_priority)', '[{id: 1, vlans: "10,20"}, {id: 2, vlans: "30-39"}]', { requires: is('l2.stp_mode', 'mstp'), optional: true }),
  S('l2.portfast', 'l2', 'PortFast (edge port)', 'interface', SW, B, 'Whether the port forwards at once as an edge port (for hosts, never for uplinks)', 'true', { simulated: 'yes', sim: 'stp-edge', requires: on('l2.stp_mode') }),
  S('l2.bpdu_guard', 'l2', 'BPDU guard', 'interface', SW, B, 'Whether the port shuts down when a BPDU arrives', 'true', { simulated: 'yes', sim: 'stp-bpdu-guard', requires: on('l2.stp_mode') }),
  S('l2.root_guard', 'l2', 'Root guard', 'interface', SW, B, 'Whether the port refuses a better root bridge behind it', 'false', { simulated: 'yes', sim: 'stp-root-guard', requires: on('l2.stp_mode') }),
  S('l2.stp_cost', 'l2', 'STP path cost', 'interface', SW, { kind: 'number', min: 1, max: 200000000, integer: true }, 'The port’s path cost to the root; lower is preferred (not stated: by its speed)', '20000', { simulated: 'yes', sim: 'stp-cost', requires: on('l2.stp_mode'), advanced: true, optional: true }),
  S('l2.stp_port_priority', 'l2', 'STP port priority', 'interface', SW, { kind: 'number', min: 0, max: 240, step: 16, integer: true }, 'Decides between equal paths; lower wins, a multiple of 16 (not stated: 128)', '64', { simulated: 'yes', sim: 'stp-port-priority', requires: on('l2.stp_mode'), advanced: true, optional: true }),
  S('l2.loop_guard', 'l2', 'Loop guard', 'interface', SW, B, 'Whether a port that stops receiving BPDUs is blocked rather than forwarding', 'true', { requires: on('l2.stp_mode') }),
  S('l2.port_auth', 'l2', 'Port access control', 'interface', SW, { kind: 'enum', values: ['off', 'dot1x', 'mab', 'dot1x-mab'] }, 'Port-based access control: off, 802.1X, MAC authentication bypass, or both', 'dot1x-mab', { off: 'off' }),
  S('l2.port_auth_clients', 'l2', 'Port access control: clients', 'interface', SW, { kind: 'number', min: 1, max: 256, integer: true }, 'The most clients that may sign in on the port', '2', { requires: on('l2.port_auth'), advanced: true, optional: true }),
  S('l2.port_auth_reauth', 'l2', 'Port access control: sign in again', 'interface', SW, { kind: 'number', min: 0, max: 65535, unit: 's', integer: true }, 'Seconds until a client has to sign in again (0: never)', '3600', { requires: on('l2.port_auth'), advanced: true, optional: true }),
  S('l2.port_auth_fail_vlan', 'l2', 'Port access control: VLAN after a refusal', 'interface', SW, { kind: 'number', min: 1, max: 4094, integer: true }, 'The VLAN of a client whose sign-in was refused', '998', { requires: on('l2.port_auth'), advanced: true, optional: true }),
  S('l2.port_auth_critical_vlan', 'l2', 'Port access control: VLAN without a server', 'interface', SW, { kind: 'number', min: 1, max: 4094, integer: true }, 'The VLAN of a client while no RADIUS server answers', '997', { requires: on('l2.port_auth'), advanced: true, optional: true }),
  S('l2.port_security', 'l2', 'Port security', 'interface', SW, B, 'Whether the port limits the MAC addresses it learns (not stated with a limit written: on)', 'true', { implied: 'l2.port_security_max_macs' }),
  S('l2.port_security_max_macs', 'l2', 'Port security: MAC addresses', 'interface', SW, { kind: 'number', min: 1, max: 4096, integer: true }, 'The most MAC addresses the port learns', '2', { requires: on('l2.port_security') }),
  S('l2.port_security_violation', 'l2', 'Port security: violation', 'interface', SW, { kind: 'enum', values: ['protect', 'restrict', 'shutdown'] }, 'What the port does with a further MAC address: drop it, drop and log, or shut down', 'restrict', { requires: on('l2.port_security') }),
  S('l2.storm_control', 'l2', 'Storm control (broadcast)', 'interface', SW, { kind: 'number', min: 0.01, max: 100, unit: '%' }, 'The share of the port’s bandwidth broadcasts may use before they are dropped (percent)', '5'),
  S('l2.ip_source_guard', 'l2', 'IP source guard', 'interface', SW, B, 'Whether the port drops IP packets whose source is not in the DHCP snooping table', 'true', { requires: on('l2.dhcp_snooping') }),
  S('l2.trunk_negotiation', 'l2', 'Trunk negotiation', 'interface', SW, B, 'Whether the port negotiates trunking (DTP)', 'false', { secureOff: true }),
  S('l2.udld', 'l2', 'UDLD', 'interface', SW, { kind: 'enum', values: ['off', 'normal', 'aggressive'] }, 'Unidirectional link detection on the port (normal: reports a one-way link; aggressive: also disables the port)', 'aggressive', { off: 'off' }),
  S('l2.dhcp_snooping', 'l2', 'DHCP snooping', 'device', SW, B, 'Whether it inspects DHCP, so that only trusted ports may answer (not stated with VLANs listed: on)', 'true', { implied: 'l2.dhcp_snooping_vlans' }),
  S('l2.dhcp_snooping_vlans', 'l2', 'DHCP snooping VLANs', 'device', SW, { kind: 'list', item: 'vlan', max: 64 }, 'The VLANs whose DHCP it inspects (only trusted ports may answer)', '["10", "20-29"]', { requires: on('l2.dhcp_snooping') }),
  S('l2.dhcp_snooping_trusted', 'l2', 'DHCP snooping: trusted', 'interface', SW, B, 'Whether DHCP servers may answer through the port', 'false', { requires: on('l2.dhcp_snooping') }),
  S('l2.arp_inspection', 'l2', 'Dynamic ARP inspection', 'device', SW, B, 'Whether it checks ARP against the DHCP snooping table (not stated with VLANs listed: on)', 'true', { implied: 'l2.arp_inspection_vlans', requires: on('l2.dhcp_snooping') }),
  S('l2.arp_inspection_vlans', 'l2', 'Dynamic ARP inspection VLANs', 'device', SW, { kind: 'list', item: 'vlan', max: 64 }, 'The VLANs whose ARP it checks against the DHCP snooping table', '["10"]', { requires: on('l2.arp_inspection') }),
  S('l2.arp_inspection_trusted', 'l2', 'ARP inspection: trusted', 'interface', SW, B, 'Whether ARP through the port skips dynamic ARP inspection', 'false', { requires: on('l2.arp_inspection') }),
  S('l2.unused_ports_vlan', 'l2', 'VLAN of unused ports', 'device', SW, { kind: 'number', min: 1, max: 4094, integer: true }, 'The VLAN its unused ports are parked in (never VLAN 1)', '999'),
  S('l2.unused_ports_shutdown', 'l2', 'Shut unused ports', 'device', SW, B, 'Whether ports without a cable are administratively down', 'true'),
  // Layer 3
  S('l3.ip_routing', 'l3', 'IP routing', 'device', ROUTING, B, 'Whether it routes IPv4 between its interfaces', 'true'),
  S('l3.ipv6_unicast_routing', 'l3', 'IPv6 unicast routing', 'device', ROUTING, B, 'Whether it routes IPv6 between its interfaces', 'true'),
  S('l3.ecmp_max_paths', 'l3', 'ECMP paths', 'device', L3, { kind: 'number', min: 1, max: 64, integer: true }, 'The most equal-cost next hops it uses for one destination', '4', { simulated: 'yes', sim: 'ecmp-max', requires: on('l3.ip_routing') }),
  S('l3.anycast_mac', 'l3', 'Anycast gateway MAC', 'device', ROUTING, { kind: 'text', text: 'mac', max: 17 }, 'The MAC address its anycast gateways answer with, the same on every device of the fabric', '"00:1c:73:00:00:99"', { advanced: true, optional: true }),
  // Quality of service
  S('qos.enabled', 'qos', 'Quality of service', 'device', QOS, B, 'Whether it sorts traffic into queues by its marking', 'true', { optional: true }),
  S('qos.trust', 'qos', 'Trusted marking', 'interface', QOS, { kind: 'enum', values: ['none', 'cos', 'dscp'] }, 'Which marking of incoming traffic the port believes: none, the VLAN tag’s (CoS) or the IP header’s (DSCP)', 'dscp', { requires: on('qos.enabled'), optional: true }),
  S('qos.classes', 'qos', 'Traffic classes', 'device', QOS, {
    kind: 'table', max: 64, columns: [
      { id: 'dscp', type: 'text', text: 'dscp', required: true, help: 'The DSCP values of the class (46, or 10,12,14); they leave as they came.' },
      { id: 'queue', type: 'number', min: 0, max: 7, integer: true, required: true, help: 'The queue it waits in.' },
      { id: 'schedule', type: 'enum', values: ['strict', 'weighted'], advanced: true, help: 'strict: before every weighted queue; weighted: by its share.' },
      { id: 'share', type: 'number', min: 1, max: 100, integer: true, advanced: true, help: 'Its share of the link in percent, for a weighted queue.' },
    ],
  }, 'Which marking goes into which queue, and how the queues are served', '[{dscp: "46", queue: 5, schedule: strict}, {dscp: "10,12,14", queue: 3, schedule: weighted, share: 40}]', { requires: on('qos.enabled'), optional: true }),
  // Interface (written on the interface itself)
  S('interface.description', 'interface', 'Description', 'interface', ALL, { kind: 'text', text: 'line', max: 255 }, 'What the port is for', 'uplink to core-1', { home: 'description' }),
  S('interface.admin_state', 'interface', 'Admin state', 'interface', ALL, { kind: 'enum', values: ['up', 'down'] }, 'Whether the port is enabled', 'up', { simulated: 'yes', home: 'admin_state' }),
  S('interface.mtu', 'interface', 'MTU', 'interface', ALL, { kind: 'number', min: 68, max: 65535, integer: true }, 'The largest IP packet the port sends (bytes)', '9000', { simulated: 'yes', home: 'mtu' }),
];

const BY_ID = new Map(SETTINGS.map((s) => [s.id, s]));

/** A catalog setting by id (undefined: not in the catalog; a custom setting is looked up with `settingOf`). */
export const catalogSetting = (id: string): SettingDef | undefined => BY_ID.get(id);

// ------------------------------------------------------------ roles

/** The permission vocabulary (decision 5): vendor-neutral, fixed. */
export const PERMISSIONS = [
  { id: 'status.read', label: 'Read status (interfaces, neighbours, routes)' },
  { id: 'config.read', label: 'Read the configuration (without secrets)' },
  { id: 'config.write', label: 'Change the configuration' },
  { id: 'interfaces.shutdown', label: 'Shut and enable ports' },
  { id: 'exec.operational', label: 'Run operational commands (ping, traceroute, clear counters)' },
  { id: 'logs.read', label: 'Read the logs' },
  { id: 'logs.manage', label: 'Change logging and clear the logs' },
  { id: 'acl.manage', label: 'Change ACLs and firewall rules' },
  { id: 'users.manage', label: 'Manage local users and roles' },
  { id: 'aaa.manage', label: 'Change AAA (RADIUS, TACACS+)' },
  { id: 'secrets.read', label: 'Read secrets (keys, passwords)' },
  { id: 'system.reload', label: 'Reload the device and change its software' },
] as const;

export type Permission = (typeof PERMISSIONS)[number]['id'];
export const PERMISSION_IDS: readonly Permission[] = PERMISSIONS.map((p) => p.id);

export interface RoleDef {
  id: string;
  label: string;
  meaning: string;
  permissions: readonly Permission[];
  /** vendor hints for the generator, by vendor (cisco-ios: "privilege 15"), as written */
  hints: ReadonlyMap<string, string>;
  builtin: boolean;
}

const R = (id: string, label: string, meaning: string, permissions: readonly Permission[], hints: Array<[string, string]>): RoleDef => ({ id, label, meaning, permissions, hints: new Map(hints), builtin: true });

/**
 * The built-in roles (decision 5), in the role picker's order. A hint is written only where the vendor's own level or
 * class means the role's permissions: privilege 15 is every right, so only the administrator has it. The generator owns
 * the mapping of permissions to commands (docs/DEVICE-CONFIG.md).
 */
export const BUILTIN_ROLES: readonly RoleDef[] = [
  R('admin', 'Administrator', 'Everything, including users, AAA and secrets', PERMISSION_IDS, [['cisco-ios', 'privilege 15'], ['junos', 'class super-user']]),
  R('network-engineer', 'Network engineer', 'Reads and changes the configuration, except users, AAA and secrets', ['status.read', 'config.read', 'config.write', 'interfaces.shutdown', 'exec.operational', 'logs.read', 'logs.manage', 'acl.manage', 'system.reload'], [['junos', 'class operator-config']]),
  R('security-admin', 'Security administrator', 'Users, roles, AAA, ACLs and logging; reads the rest', ['status.read', 'config.read', 'logs.read', 'logs.manage', 'acl.manage', 'users.manage', 'aaa.manage', 'secrets.read'], [['junos', 'class security-admin']]),
  R('operator', 'Operator', 'Reads the configuration and runs operational commands (ping, clear counters, shut a port); changes nothing else', ['status.read', 'config.read', 'interfaces.shutdown', 'exec.operational', 'logs.read'], [['cisco-ios', 'privilege 7'], ['junos', 'class operator']]),
  R('auditor', 'Auditor', 'Reads the configuration and the logs; never secrets, changes nothing', ['status.read', 'config.read', 'logs.read'], [['cisco-ios', 'privilege 5'], ['junos', 'class read-only']]),
  R('read-only', 'Read-only', 'Reads status and the configuration; never secrets or logs, changes nothing', ['status.read', 'config.read'], [['cisco-ios', 'privilege 1'], ['junos', 'class read-only']]),
];

/** A custom role as the model writes it (`roles:`): a base role, permissions added and removed, vendor hints. */
export interface CustomRole {
  id: string;
  label?: string;
  description?: string;
  /** a built-in role id; none: no permissions to start from */
  base?: string;
  add: string[];
  remove: string[];
  hints: Map<string, string>;
}

/** A role's permissions: a built-in's, or a custom role's base with its additions and removals (in vocabulary order). */
export function roleOf(id: string, custom: readonly CustomRole[]): RoleDef | undefined {
  const b = BUILTIN_ROLES.find((r) => r.id === id);
  if (b) return b;
  const c = custom.find((r) => r.id === id);
  if (!c) return undefined;
  const base = c.base ? BUILTIN_ROLES.find((r) => r.id === c.base) : undefined;
  const have = new Set<string>(base ? base.permissions : []);
  for (const p of c.add) have.add(p);
  for (const p of c.remove) have.delete(p);
  const hints = new Map(base ? base.hints : []);
  for (const [k, v] of c.hints) hints.set(k, v);
  return { id: c.id, label: c.label || c.id, meaning: c.description || (base ? `${base.label}, changed` : 'A custom role'), permissions: PERMISSION_IDS.filter((p) => have.has(p)), hints, builtin: false };
}

/** Local users' authentication methods. */
export const AUTH_METHODS = ['password', 'ssh-key', 'aaa'] as const;

// ------------------------------------------------------------ values

/** A setting's value: scalars, a list, a table's rows (each a Map of its columns), a VLAN map (range → value). */
export type SettingValue = boolean | number | string | string[] | SettingRow[] | Array<string | SettingRow> | Map<string, number>;
/** A table's row: its columns. */
export type SettingRow = Map<string, string | number | boolean>;

/** The rows of a table whose rows may be plain text (`plain`: NTP and syslog servers): every entry as a row with its `host`. */
export function hostRows(v: unknown): SettingRow[] {
  if (!Array.isArray(v)) return [];
  return (v as unknown[]).map((x) => (x instanceof Map ? (x as SettingRow) : new Map([['host', String(x)]]) as SettingRow));
}

/** What makes two written hosts one server: the address however it is spelled, else the DNS name. */
export function hostKey(host: string): string {
  const a = parseAddress(host.trim());
  return a ? addrKey(a) : dnsNameKey(host.trim());
}

/** Where a syslog entry (a plain host or a row) sends: its transport and port, the ones not written by their defaults, so UDP 514 when it states neither. */
export function syslogTarget(entry: string | ReadonlyMap<string, unknown>): { transport: 'udp' | 'tcp' | 'tls'; port: number } {
  const row: ReadonlyMap<string, unknown> = typeof entry === 'string' ? new Map() : entry;
  const t = row.get('transport');
  const transport = t === 'tcp' || t === 'tls' ? t : 'udp';
  return { transport, port: typeof row.get('port') === 'number' ? (row.get('port') as number) : SYSLOG_PORTS[transport] };
}

/** A device class for the settings: what the catalog's `applies` names (null: no catalog settings apply). */
export function settingsClass(dev: DeviceLike): SettingsClass | null {
  return capabilities(dev).settingsClass;
}

/**
 * May this port hold port settings and port profiles? On an IDS/IPS and a Security gateway the management interfaces
 * only (capabilities `settingsPorts`); a port setting written on such a device is the default of those alone.
 */
export function portHoldsSettings(dev: DeviceLike & { management?: readonly string[] }, port: string): boolean {
  const c = capabilities(dev);
  return c.settingsClass !== null && (c.settingsPorts === 'all' || (dev.management || []).indexOf(port) >= 0);
}

/** The device in words, for a message: "firewall fw1", "VPN gateway vpn1", "Layer 3 switch sw1". */
export function settingsDeviceText(dev: DeviceLike & { id: string }): string {
  const cls = settingsClass(dev);
  return `${cls === 'l2switch' || cls === 'l3switch' ? CLASS_LABEL[cls] : deviceTypeInText(dev.type)} ${dev.id}`;
}

/** The settings that apply to a device class and scope, in catalog order. */
export function applicable(cls: SettingsClass | null, scope?: SettingScope): SettingDef[] {
  if (!cls) return [];
  return SETTINGS.filter((s) => s.applies.indexOf(cls) >= 0 && (!scope || s.scope === scope));
}

const C0 = (c: number): boolean => c < 32 || (c >= 0x7f && c <= 0x9f);
const BIDI = (c: number): boolean => (c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069) || c === 0x200e || c === 0x200f || c === 0x061c;

/**
 * What is wrong with a text value: control characters (in a banner, LF is allowed), bidi controls, U+2028 / U+2029 and
 * a BOM are errors; non-ASCII is a warning (many devices take ASCII only); over the length (or a banner's lines) is
 * an error. The rule of every free text the catalog holds (it-security's rules). Linear; the length first.
 */
export function textProblems(t: string, max: number, banner = false): Array<{ severity: 'error' | 'warning'; message: string }> {
  const out: Array<{ severity: 'error' | 'warning'; message: string }> = [];
  if (t.length > max) return [{ severity: 'error', message: `is ${t.length} characters long: at most ${max}` }];
  let lines = 1;
  let nonAscii = false;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c === 10 && banner) {
      lines++;
      continue;
    }
    if (C0(c) || BIDI(c) || c === 0x2028 || c === 0x2029 || c === 0xfeff) {
      out.push({ severity: 'error', message: `holds the invisible or control character U+${c.toString(16).toUpperCase().padStart(4, '0')} at ${i + 1}${c === 13 ? ' (write line breaks as LF only)' : ''}` });
      return out;
    }
    if (c > 126) nonAscii = true;
  }
  if (banner && lines > SETTINGS_LIMITS.bannerLines) out.push({ severity: 'error', message: `has ${lines} lines: at most ${SETTINGS_LIMITS.bannerLines}` });
  if (nonAscii) out.push({ severity: 'warning', message: 'holds characters beyond ASCII, which many devices don’t take' });
  return out;
}

const NAME = /^[A-Za-z0-9][A-Za-z0-9._/:-]{0,63}$/;
const DOMAIN = /^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;
/** Is a text a DNS name (labels of letters, digits and hyphens; a digits-and-dots text that is no address is none)? */
export const isHostName = (t: string): boolean => DOMAIN.test(t) && !/^[0-9.]+$/.test(t);
const TZ = /^(?:UTC(?:[+-](?:0\d|1[0-4]):[0-5]\d)?|[A-Z][A-Za-z_+-]{1,30}(?:\/[A-Za-z0-9_+-]{1,30}){0,2})$/;
const OID = /^[0-2](?:\.(?:0|[1-9][0-9]{0,9})){0,31}$/;
const VLAN_RANGE = /^([0-9]{1,4})(?:-([0-9]{1,4}))?$/;

/** A VLAN or a range ("10", "20-29"): its bounds, or null (1–4094). */
export function parseVlanRange(t: string): { from: number; to: number } | null {
  const m = VLAN_RANGE.exec(t);
  if (!m) return null;
  const a = Number(m[1]);
  const b = m[2] === undefined ? a : Number(m[2]);
  return a >= 1 && b <= 4094 && a <= b ? { from: a, to: b } : null;
}

const MAC = /^[0-9a-fA-F]{2}([:-][0-9a-fA-F]{2}){5}$/;

/** The DSCP values of a class's text (10,12,14), or null when it is none. */
export function dscpValues(t: string): number[] | null {
  const out: number[] = [];
  for (const x of t.split(',')) {
    const v = x.trim();
    if (!/^(0|[1-9][0-9]?)$/.test(v) || Number(v) > 63) return null;
    out.push(Number(v));
  }
  return out;
}

/** What is wrong with a one-line text of a kind ('' : nothing). */
function kindProblem(kind: TextKind, t: string): string {
  if (kind === 'name' && !NAME.test(t)) return `"${clip(t)}" is no name: letters, digits, ".", "_", "-", "/" and ":", at most 64`;
  if (kind === 'domain' && !DOMAIN.test(t)) return `"${clip(t)}" is no domain name`;
  if (kind === 'timezone' && !TZ.test(t)) return `"${clip(t)}" is no time zone: an IANA zone (Europe/Berlin) or UTC with an offset (UTC+01:00)`;
  if (kind === 'host' && !parseAddress(t) && !DOMAIN.test(t)) return `"${clip(t)}" is no address or host name`;
  if (kind === 'oid' && !OID.test(t)) return `"${clip(t)}" is no object identifier in numbers (1.3.6.1.2.1)`;
  if (kind === 'vlans' && !t.split(',').every((x) => !!parseVlanRange(x.trim()))) return `"${clip(t)}" is no list of VLANs (10,20,30-39)`;
  if (kind === 'mac' && (!MAC.test(t) || parseInt(t.slice(0, 2), 16) % 2 === 1 || /^00([:-]00){5}$/.test(t))) return `"${clip(t)}" is no MAC address of one device: six pairs of hex digits, not a multicast address (00:1c:73:00:00:99)`;
  if (kind === 'dscp' && !dscpValues(t)) return `"${clip(t)}" is no list of DSCP values: whole numbers from 0 to 63, such as 46 or 10,12,14`;
  return '';
}

const clip = (t: string): string => (t.length > 40 ? t.slice(0, 40) + '…' : t);

export interface ValueProblem {
  severity: 'error' | 'warning';
  message: string;
  /** the table row (from 1) or list item (from 1) it is in */
  at?: number;
}

/** Secret references: model/secret-ref.ts (it-security), re-exported for the catalog's callers. */
export { SECRET_SCHEMES, isSecretRef } from './secret-ref';

const SECRET_MSG = `must be a secret reference (${SECRET_REF_HINT}), never the secret itself: a literal is not stored or exported`;

/** Warnings for free text that seems to hold a secret (a banner, a contact line): never the value. */
function secretWarnings(t: string): ValueProblem[] {
  return literalSecretIn(t, 'prose').map((f) => ({ severity: 'warning' as const, message: secretFindingText(f, t.indexOf('\n') >= 0) }));
}

/** The value of one scalar (a table cell, a list item) checked against its type. */
function scalar(type: TableColumn['type'] | 'bool' | 'number', v: unknown, col: { values?: readonly string[]; text?: TextKind; min?: number; max?: number; step?: number; integer?: boolean }): { value?: string | number | boolean; problem?: string } {
  if (type === 'bool') return typeof v === 'boolean' ? { value: v } : { problem: `${show(v)} is not true or false` };
  if (type === 'number') {
    const n = typeof v === 'number' ? v : typeof v === 'string' && /^-?[0-9]{1,12}(\.[0-9]{1,6})?$/.test(v) ? Number(v) : NaN;
    if (!Number.isFinite(n)) return { problem: `${show(v)} is not a number` };
    if ((col.integer || col.step) && !Number.isInteger(n)) return { problem: `${n} is not a whole number` };
    if ((col.min !== undefined && n < col.min) || (col.max !== undefined && n > col.max)) return { problem: `${n} is out of range: ${col.min} to ${col.max}` };
    if (col.step && n % col.step !== 0) return { problem: `${n} is not a multiple of ${col.step}` };
    return { value: n };
  }
  // (1.10 without quotes is the number 1.1)
  if (col.text === 'oid' && typeof v === 'number' && !Number.isInteger(v)) return { problem: 'write the object identifier in quotes' };
  const t = typeof v === 'string' ? v : typeof v === 'number' ? String(v) : null;
  if (t === null) return { problem: `${show(v)} is not text` };
  if (type === 'secret') return isSecretRef(t) ? { value: t } : { problem: SECRET_MSG };
  if (type === 'enum') {
    const vs = col.values || [];
    return vs.indexOf(t) >= 0 ? { value: t } : { problem: `"${clip(t)}" is not one of ${vs.join(', ')}` };
  }
  const tp = textProblems(t, SETTINGS_LIMITS.line).find((p) => p.severity === 'error');
  if (tp) return { problem: tp.message };
  const k = kindProblem(col.text || 'line', cellText(t));
  return k ? { problem: k } : { value: cellText(t) };
}

const show = (v: unknown): string => (typeof v === 'string' ? `"${clip(v)}"` : v === null || v === undefined ? 'empty' : Array.isArray(v) ? 'a list' : v instanceof Map ? 'a map' : String(v));

/**
 * A setting's value checked against its type: the value as stored (trimmed text, numbers as numbers, table rows as
 * Maps) and the problems. Input: what the YAML reader gives — scalars, arrays, and Maps for mappings (never plain
 * objects). A secret is only ever a reference (decision 7): anything else is an error and has no value.
 */
export function checkValue(def: Pick<SettingDef, 'type'>, v: unknown): { value?: SettingValue; problems: ValueProblem[] } {
  const t = def.type;
  const bad = (message: string, at?: number): { problems: ValueProblem[] } => ({ problems: [at === undefined ? { severity: 'error', message } : { severity: 'error', message, at }] });
  switch (t.kind) {
    case 'bool':
    case 'number': {
      const r = scalar(t.kind, v, t.kind === 'number' ? t : {});
      return r.problem ? bad(r.problem) : { value: r.value as SettingValue, problems: [] };
    }
    case 'enum':
    case 'secret': {
      const r = scalar(t.kind, typeof v === 'number' ? String(v) : v, t.kind === 'enum' ? { values: t.values } : {});
      // (beside a secret the text may be the secret itself: never quoted)
      if (r.problem && t.kind === 'enum' && t.values === SECRET_FORMS) return bad(`is none of ${t.values.join(', ')}: write the form of the secret, never the secret itself`);
      return r.problem ? bad(r.problem) : { value: r.value as SettingValue, problems: [] };
    }
    case 'text': {
      if (typeof v !== 'string' && typeof v !== 'number') return bad(`${show(v)} is not text`);
      const s = cellText(String(v));
      const ps = textProblems(s, t.max);
      if (ps.some((p) => p.severity === 'error')) return { problems: ps };
      const k = kindProblem(t.text, s);
      return k ? bad(k) : { value: s, problems: t.text === 'line' ? ps.concat(secretWarnings(s)) : ps };
    }
    case 'banner': {
      if (typeof v !== 'string') return bad(`${show(v)} is not text`);
      const ps = textProblems(v, SETTINGS_LIMITS.banner, true);
      return ps.some((p) => p.severity === 'error') ? { problems: ps } : { value: v, problems: ps.concat(secretWarnings(v)) };
    }
    case 'list': {
      if (!Array.isArray(v)) return bad(`${show(v)} is not a list`);
      if (v.length > t.max) return bad(`has ${v.length} entries: at most ${t.max}`);
      const out: string[] = [];
      for (let i = 0; i < v.length; i++) {
        const x = typeof v[i] === 'number' ? String(v[i]) : v[i];
        if (typeof x !== 'string') return bad(`entry ${i + 1}: ${show(x)} is not text`, i + 1);
        const s = cellText(x);
        const p =
          t.item === 'cidr' ? (parsePrefix(s) ? '' : `"${clip(s)}" is no network (CIDR)`) : t.item === 'vlan' ? (parseVlanRange(s) ? '' : `"${clip(s)}" is no VLAN or range (1–4094)`) : t.item === 'enum' ? ((t.values || []).indexOf(s) >= 0 ? '' : `"${clip(s)}" is not one of ${(t.values || []).join(', ')}`) : kindProblem('host', s);
        if (p) return bad(`entry ${i + 1}: ${p}`, i + 1);
        if (out.indexOf(s) >= 0) return bad(`entry ${i + 1}: "${clip(s)}" is listed twice`, i + 1);
        out.push(s);
      }
      return { value: out, problems: [] };
    }
    case 'table': {
      if (!Array.isArray(v)) return bad(`${show(v)} is not a list of rows`);
      if (v.length > t.max) return bad(`has ${v.length} rows: at most ${t.max}`);
      const rows: Array<string | SettingRow> = [];
      const seen = new Set<string>();
      const what = t.plain ? 'entry' : 'row';
      for (let i = 0; i < v.length; i++) {
        // (a plain entry is a row of that one column)
        const text = t.plain && (typeof v[i] === 'string' || typeof v[i] === 'number') ? String(v[i]) : undefined;
        const row = text !== undefined ? new Map<string, unknown>([[t.plain as string, text]]) : v[i];
        if (!(row instanceof Map)) return bad(t.plain ? `entry ${i + 1}: ${show(v[i])} is neither text nor a mapping` : `row ${i + 1} is not a mapping`, i + 1);
        const out = new Map<string, string | number | boolean>();
        for (const k of row.keys()) if (!t.columns.some((c) => c.id === k)) return bad(`${what} ${i + 1}: unknown key "${clip(String(k))}" (${t.columns.map((c) => c.id).join(', ')})`, i + 1);
        for (const c of t.columns) {
          if (!row.has(c.id)) {
            if (c.required) return bad(`${what} ${i + 1}: ${c.id} is missing`, i + 1);
            continue;
          }
          const r = scalar(c.type, row.get(c.id), c);
          // (a secret pasted where the number of a key belongs is not quoted)
          if (r.problem && c.type === 'number' && isSecretName(c.id)) return bad(`${what} ${i + 1}: ${c.id}: write the key’s number, ${c.min} to ${c.max}, never the key itself`, i + 1);
          if (r.problem) return bad(text !== undefined ? `entry ${i + 1}: ${r.problem}` : `${what} ${i + 1}: ${c.id}: ${r.problem}`, i + 1);
          out.set(c.id, r.value as string | number | boolean);
        }
        if (t.unique) {
          const k = String(out.get(t.unique));
          if (seen.has(k)) return bad(`${what} ${i + 1}: "${clip(k)}" is listed twice`, i + 1);
          seen.add(k);
        }
        rows.push(t.plain && out.size === 1 ? (out.get(t.plain) as string) : out);
      }
      return { value: rows as SettingValue, problems: [] };
    }
    case 'vlanmap': {
      if (!(v instanceof Map)) return bad(`${show(v)} is not a mapping of VLANs to values`);
      const out = new Map<string, number>();
      const seen: Array<{ from: number; to: number }> = [];
      for (const [k, x] of v) {
        const r = parseVlanRange(cellText(String(k)));
        if (!r) return bad(`"${clip(String(k))}" is no VLAN or range (1–4094)`);
        if (seen.some((s) => s.from <= r.to && r.from <= s.to)) return bad(`VLAN ${String(k)} overlaps another entry`);
        seen.push(r);
        const n = scalar('number', x, { min: t.min, max: t.max, step: t.step, integer: true });
        if (n.problem) return bad(`VLAN ${String(k)}: ${n.problem}`);
        out.set(cellText(String(k)), n.value as number);
      }
      return { value: out, problems: [] };
    }
  }
}

/**
 * Does a value hold a secret written as text where the type wants a reference (a secret, or a table's secret
 * column)? The edits refuse such a value, so a password typed into a field never reaches the model file.
 */
export function holdsLiteralSecret(def: Pick<SettingDef, 'type'>, v: SettingValue): boolean {
  const t = def.type;
  if (t.kind === 'secret') return typeof v !== 'string' || !isSecretRef(v);
  if (t.kind !== 'table' || !Array.isArray(v)) return false;
  const cols = t.columns.filter((c) => c.type === 'secret').map((c) => c.id);
  return (v as unknown[]).some((row) => row instanceof Map && cols.some((c) => row.has(c) && (typeof row.get(c) !== 'string' || !isSecretRef(row.get(c) as string))));
}

/** A value as one line of text, for the card, the coverage view, Compare and the docs (a secret shows its reference). */
export function valueText(v: SettingValue): string {
  if (typeof v === 'boolean') return v ? 'on' : 'off';
  if (typeof v === 'number' || typeof v === 'string') return String(v);
  if (v instanceof Map) return Array.from(v, ([k, x]) => `${k}: ${x}`).join(', ');
  if ((v as unknown[]).some((x) => x instanceof Map)) return (v as Array<string | SettingRow>).map((r) => (r instanceof Map ? Array.from(r, ([k, x]) => `${k}=${x}`).join(' ') : r)).join('; ');
  return (v as string[]).join(', ');
}

/** Do two values say the same (deterministic; Compare and the export's change detection). */
export function sameValue(a: SettingValue, b: SettingValue): boolean {
  return valueKey(a) === valueKey(b);
}
const valueKey = (v: SettingValue): string => JSON.stringify(v instanceof Map ? Array.from(v) : Array.isArray(v) ? (v as unknown[]).map((r) => (r instanceof Map ? Array.from(r) : r)) : v);

// ------------------------------------------------------------ custom settings

/** A setting the model defines (`custom_settings:`, decision 8): its id is `custom.<name>`. */
export interface CustomSettingDef {
  id: string;
  label: string;
  description?: string;
  scope: 'device' | 'interface';
  type: { kind: 'bool' } | { kind: 'enum'; values: string[] } | { kind: 'number'; min: number; max: number } | { kind: 'text'; text: 'line'; max: number } | { kind: 'secret' };
  /** device classes; none written: every class */
  applies: SettingsClass[];
}

/** The definition of a setting: the catalog's, else a custom one's (as a SettingDef: category custom, not simulated). */
export function settingOf(id: string, custom: readonly CustomSettingDef[]): SettingDef | undefined {
  const c = BY_ID.get(id);
  if (c) return c;
  const m = custom.find((x) => x.id === id);
  if (!m) return undefined;
  return { id: m.id, category: 'custom', label: m.label, scope: m.scope, applies: m.applies.length ? m.applies : SETTINGS_CLASSES, type: m.type, meaning: m.description || m.label, example: '', simulated: 'no' };
}

// ------------------------------------------------------------ profiles and resolution

/** The values an object writes: by setting id (a Map, never an object: decision of it-security). */
export type SettingValues = Map<string, SettingValue>;

/** A profile (`config_profiles:` or `port_profiles:`): a named set of values. Profiles never list profiles. */
export interface SettingsProfile {
  id: string;
  label?: string;
  description?: string;
  settings: SettingValues;
  /** a device profile's local users */
  users?: LocalUser[];
  /** x-<vendor> passthrough, as written (never validated) */
  vendor?: VendorBlocks;
}

/** x-<vendor> blocks: per vendor its keys, each with one value or a list of values (a command that repeats). */
export type VendorBlocks = Map<string, Map<string, string | string[]>>;

export interface LocalUser {
  name: string;
  role: string;
  auth: (typeof AUTH_METHODS)[number];
  /** a secret reference: the password, or with auth ssh-key a key (the older form); none with auth aaa */
  secret?: string;
  /** what the password's reference resolves to (not stated: not known) */
  secretForm?: SecretForm;
  /** its SSH keys, each a complete public key or a secret reference */
  sshKeys?: string[];
  /** the person or purpose behind the name */
  fullName?: string;
}

/** Where an effective value comes from (weakest first): a device profile, the device, a port profile, the port; or a model field. */
export type SettingOrigin = { kind: 'profile'; profile: string } | { kind: 'device' } | { kind: 'port-profile'; profile: string } | { kind: 'port' } | { kind: 'field'; key: string };

export interface EffectiveValue {
  value: SettingValue;
  origin: SettingOrigin;
}

/** The settings-related part of the model the resolution reads (model/types.ts holds them). */
export interface SettingsModel {
  configProfiles: readonly SettingsProfile[];
  portProfiles: readonly SettingsProfile[];
  customSettings: readonly CustomSettingDef[];
}
export interface SettingsDevice {
  id: string;
  type: string;
  layer3?: boolean;
  hostname?: string;
  /** its management interfaces (on an IDS/IPS and a Security gateway the only ports with settings) */
  management?: readonly string[];
  profiles?: readonly string[];
  settings?: SettingValues;
  users?: readonly LocalUser[];
  interfaces: ReadonlyArray<SettingsPort>;
}
export interface SettingsPort {
  id: string;
  description?: string;
  adminState?: string;
  mtu?: number;
  profiles?: readonly string[];
  settings?: SettingValues;
}

/** The origin in words ("from profile hardening", "set here"). */
export function originText(o: SettingOrigin): string {
  switch (o.kind) {
    case 'profile':
      return `from profile ${o.profile}`;
    case 'port-profile':
      return `from port profile ${o.profile}`;
    case 'device':
      return 'set on the device';
    case 'port':
      return 'set on the port';
    case 'field':
      return `the ${o.key} field`;
  }
}

/**
 * A device's effective settings (decision 2), or one port's: every setting that has a value, by id, with where it
 * comes from. Weakest first, later wins: the device profiles in the order the device lists them, the device's own
 * values, then for a port its port profiles in order and its own values. Without `port`: the device- and vlan-scope
 * settings; with it: the interface-scope settings (written on the device or its profiles they are every port's
 * default; a port that may hold none, `portHoldsSettings`, has only its own fields). A setting that does not apply to the device's class is left out (validation says so); a profile that
 * isn't defined contributes nothing (validation says so). Settings with a `home` come from that field. Not stated
 * is absent, never a default (decision 3). O(profiles × settings); deterministic.
 */
export function effectiveSettings(model: SettingsModel, dev: SettingsDevice, port?: string): Map<string, EffectiveValue> {
  return resolve(model, dev, port, false);
}

/**
 * The default of every port of a device: the interface-scope settings its device profiles and the device itself write
 * (F1 of the Edit page work: the device card shows them as "Default of every port"). A port's own values and its
 * port profiles are not in it.
 */
export function portDefaults(model: SettingsModel, dev: SettingsDevice): Map<string, EffectiveValue> {
  return resolve(model, dev, undefined, true);
}

function resolve(model: SettingsModel, dev: SettingsDevice, port: string | undefined, defaults: boolean): Map<string, EffectiveValue> {
  const cls = settingsClass(dev);
  const out = new Map<string, EffectiveValue>();
  if (!cls) return out;
  const p = port === undefined ? undefined : dev.interfaces.find((i) => i.id === port);
  if (port !== undefined && !p) return out;
  const want = (id: string): boolean => {
    const d = settingOf(id, model.customSettings);
    if (!d || d.home || d.applies.indexOf(cls) < 0) return false;
    return port === undefined && !defaults ? d.scope !== 'interface' : d.scope === 'interface';
  };
  const holds = port === undefined || portHoldsSettings(dev, port);
  const take = (vals: SettingValues | undefined, origin: SettingOrigin): void => {
    if (vals && holds) for (const [id, v] of vals) if (want(id)) out.set(id, { value: v, origin });
  };
  for (const id of dev.profiles || []) {
    const pr = model.configProfiles.find((x) => x.id === id);
    if (pr) take(pr.settings, { kind: 'profile', profile: id });
  }
  take(dev.settings, { kind: 'device' });
  if (p) {
    for (const id of p.profiles || []) {
      const pr = model.portProfiles.find((x) => x.id === id);
      if (pr) take(pr.settings, { kind: 'port-profile', profile: id });
    }
    take(p.settings, { kind: 'port' });
  }
  // the settings the model writes in its own fields
  if (defaults) {
    // only the profiles and the device: no field of its own
  } else if (port === undefined) {
    if (dev.hostname) out.set('system.hostname', { value: dev.hostname, origin: { kind: 'field', key: 'hostname' } });
  } else if (p) {
    if (p.description) out.set('interface.description', { value: p.description, origin: { kind: 'field', key: 'description' } });
    if (p.adminState) out.set('interface.admin_state', { value: p.adminState, origin: { kind: 'field', key: 'admin_state' } });
    if (p.mtu !== undefined) out.set('interface.mtu', { value: p.mtu, origin: { kind: 'field', key: 'mtu' } });
  }
  // catalog order, then custom settings in their order
  const order = new Map<string, number>();
  SETTINGS.forEach((s, i) => order.set(s.id, i));
  model.customSettings.forEach((s, i) => order.set(s.id, SETTINGS.length + i));
  return new Map(Array.from(out).sort((a, b) => (order.get(a[0]) as number) - (order.get(b[0]) as number)));
}

/** A device's local users: its profiles' (in order; a later one with the same name replaces it), then its own. */
export function effectiveUsers(model: SettingsModel, dev: SettingsDevice): Array<{ user: LocalUser; origin: SettingOrigin }> {
  const out = new Map<string, { user: LocalUser; origin: SettingOrigin }>();
  for (const id of dev.profiles || []) {
    const pr = model.configProfiles.find((x) => x.id === id);
    if (pr && pr.users) for (const u of pr.users) out.set(u.name, { user: u, origin: { kind: 'profile', profile: id } });
  }
  for (const u of dev.users || []) out.set(u.name, { user: u, origin: { kind: 'device' } });
  return Array.from(out.values());
}

// ------------------------------------------------------------ features and details (the Edit page's main toggles)

/** A setting's value as one object sees it: the device's, its port defaults and (for a port) the port's own, by id. */
export type Lookup = (id: string) => SettingValue | undefined;

/** The values a device's or a port's card reads: a port sees its own, then the device's (its features' gates). */
export function lookupFor(model: SettingsModel, dev: SettingsDevice, port?: string): Lookup {
  const layers = [effectiveSettings(model, dev), portDefaults(model, dev)];
  if (port !== undefined) layers.unshift(effectiveSettings(model, dev, port));
  return (id) => {
    for (const l of layers) {
      const e = l.get(id);
      if (e) return e.value;
    }
    return undefined;
  };
}

/** Is the setting a main toggle (every bool, and a setting with an `off` value)? */
export const isToggle = (s: SettingDef): boolean => s.type.kind === 'bool' || s.off !== undefined;

/** A toggle's off value (false for a bool). */
export const offOf = (s: SettingDef): SettingValue | undefined => (s.type.kind === 'bool' ? false : s.off);

const DETAILS = new Map<string, SettingDef[]>();
for (const s of SETTINGS) if (s.requires) for (const id of s.requires.ids) DETAILS.set(id, (DETAILS.get(id) || []).concat(s));

/** The details of a setting: the settings whose requirement names it, in catalog order. */
export const detailsOf = (id: string): readonly SettingDef[] => DETAILS.get(id) || [];

export type ToggleState = 'on' | 'off' | 'none';

/**
 * A toggle's state: 'on', 'off' (written off) or 'none' (not stated). A not-stated feature whose `implied` detail is
 * stated is on (`implied` true).
 */
export function toggleState(s: SettingDef, look: Lookup): { state: ToggleState; implied: boolean } {
  const v = look(s.id);
  if (v !== undefined) return { state: sameValue(v, offOf(s) as SettingValue) ? 'off' : 'on', implied: false };
  if (s.implied && look(s.implied) !== undefined) return { state: 'on', implied: true };
  return { state: 'none', implied: false };
}

const appliesTo = (id: string, cls: SettingsClass | null): SettingDef | undefined => {
  const d = BY_ID.get(id);
  return d && (cls === null || d.applies.indexOf(cls) >= 0) ? d : undefined;
};

/** Does a detail's requirement hold (its feature is on, or its enum holds a listed value; chains followed)? */
export function requirementHolds(s: SettingDef, look: Lookup, cls: SettingsClass | null, depth = 0): boolean {
  const r = s.requires;
  if (!r || depth > 4) return true;
  const gates = r.ids.map((id) => appliesTo(id, cls)).filter((d): d is SettingDef => !!d);
  if (!gates.length) return true;
  return gates.some((g) => {
    const v = look(g.id);
    const ok = r.is ? typeof v === 'string' && r.is.indexOf(v) >= 0 : toggleState(g, look).state === 'on';
    return ok && requirementHolds(g, look, cls, depth + 1);
  });
}

/**
 * Is a detail ruled out by what is stated: its requirement fails because a gate is written off (or its enum holds
 * another value), not because the gate is not stated? Then it is "not applicable" (Coverage), and a stated value of
 * it has no effect. A gate that is not stated rules nothing out: the device's own default decides.
 */
export function ruledOut(s: SettingDef, look: Lookup, cls: SettingsClass | null, depth = 0): boolean {
  const r = s.requires;
  if (!r || depth > 4 || requirementHolds(s, look, cls)) return false;
  const gates = r.ids.map((id) => appliesTo(id, cls)).filter((d): d is SettingDef => !!d);
  return gates.every((g) => {
    const v = look(g.id);
    const self = r.is ? v !== undefined && !(typeof v === 'string' && r.is.indexOf(v) >= 0) : toggleState(g, look).state === 'off';
    return self || ruledOut(g, look, cls, depth + 1);
  });
}

/** The feature a detail hangs under on the card (the first of its gates that applies), or undefined. */
export function gateOf(s: SettingDef, cls: SettingsClass | null): SettingDef | undefined {
  if (!s.requires) return undefined;
  for (const id of s.requires.ids) {
    const d = appliesTo(id, cls);
    if (d) return d;
  }
  return undefined;
}

/**
 * Coverage of one device (decision 3): per category that applies to its class, how many of its settings are stated.
 * A device- or vlan-scope setting is stated when it has an effective value; an interface-scope one when every port of
 * the device that may hold settings has one (none without ports; an IDS/IPS or a Security gateway without a management
 * interface has no port to state it for: not counted). 'stated': all, 'partly': some, 'none': none, with the ids missing. The
 * fields the model writes elsewhere (hostname, the Interface category) are not counted.
 */
export function coverage(model: SettingsModel, dev: SettingsDevice): Array<{ category: CategoryId; stated: number; of: number; state: 'stated' | 'partly' | 'none'; missing: string[] }> {
  const cls = settingsClass(dev);
  if (!cls) return [];
  const own = effectiveSettings(model, dev);
  const held = dev.interfaces.filter((i) => portHoldsSettings(dev, i.id));
  const noPort = !held.length && capabilities(dev).settingsPorts === 'management';
  const ports = held.map((i) => effectiveSettings(model, dev, i.id));
  const devLook = lookupFor(model, dev);
  const portLooks = held.map((i) => lookupFor(model, dev, i.id));
  // a detail whose feature is written off (everywhere it would apply) is not applicable: neither missing nor stated
  // a feature its detail implies is stated by it
  const impliedOn = (s: SettingDef, l: Lookup): boolean => toggleState(s, l).implied;
  const na = (s: SettingDef): boolean => !!s.optional || (!!s.replacedBy && !own.has(s.id) && own.has(s.replacedBy)) || (s.scope === 'interface' ? noPort || (portLooks.length > 0 && portLooks.every((l) => ruledOut(s, l, cls))) : ruledOut(s, devLook, cls));
  const out: Array<{ category: CategoryId; stated: number; of: number; state: 'stated' | 'partly' | 'none'; missing: string[] }> = [];
  for (const c of CATEGORIES) {
    const defs = applicable(cls).filter((s) => s.category === c.id && !(c.id === 'system' && s.home) && c.id !== 'interface' && !na(s));
    if (!defs.length) continue;
    const missing = defs.filter((s) => (s.scope === 'interface' ? !ports.length || ports.some((m, k) => !m.has(s.id) && !impliedOn(s, portLooks[k])) : !own.has(s.id) && !impliedOn(s, devLook))).map((s) => s.id);
    const stated = defs.length - missing.length;
    out.push({ category: c.id, stated, of: defs.length, state: stated === defs.length ? 'stated' : stated ? 'partly' : 'none', missing });
  }
  return out;
}

/**
 * The catalog as a Markdown table, one row per setting in catalog order (FORMAT.md's settings table is this text: a
 * test compares them, as the rulesets' legend). Columns: id, scope, applies to, type, meaning, example, simulated.
 */
export function settingsTableMarkdown(): string {
  const typeText = (t: SettingType): string => {
    switch (t.kind) {
      case 'enum':
        return t.values.join(' / ');
      case 'number':
        return `${t.min}–${t.max}${t.step ? ', step ' + t.step : ''}${t.unit ? ' ' + t.unit : ''}`;
      case 'text':
        return `text (${t.text})`;
      case 'list':
        return `list of ${t.item === 'enum' ? (t.values || []).join(' / ') : t.item}`;
      case 'table':
        return `${t.plain ? `${t.plain}s, or ` : ''}rows: ${t.columns.map((c) => c.id + (c.type === 'secret' ? ' (secret)' : '')).join(', ')}`;
      case 'vlanmap':
        return 'VLAN range: number';
      case 'secret':
        return 'secret reference';
      default:
        return t.kind;
    }
  };
  const esc = (s: string): string => s.replace(/\\/g, '\\\\').replace(/\|/g, '\\|');
  const head = '| id | scope | applies to | value | meaning | example | simulated |\n|---|---|---|---|---|---|---|';
  const rows = SETTINGS.map((s) => `| \`${s.id}\`${s.home ? ` (the \`${s.home}\` key)` : ''} | ${s.scope} | ${s.applies.length === SETTINGS_CLASSES.length ? 'every class' : s.applies.map((c) => CLASS_LABEL[c]).join(', ')} | ${esc(typeText(s.type))} | ${esc(s.meaning)} | \`${esc(s.example)}\` | ${s.simulated === 'yes' ? 'yes' : 'configuration only'} |`);
  return [head].concat(rows).join('\n');
}
