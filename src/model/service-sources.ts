/**
 * Where a device's own services leave from (docs/DEVICE-CONFIG.md, "Different source per service"): the interface and
 * VRF of SSH, HTTPS, SNMP, NTP, syslog and AAA. One rule for the export, the connections the settings imply, the
 * simulation and the form's placeholder. The first of these that says anything decides:
 *
 *   1. an AAA server's own row (`aaa.servers`: interface, vrf);
 *   2. the service's row in `management.sources`;
 *   3. `logging.source_interface` (syslog only);
 *   4. `management.interface` and `management.vrf`.
 *
 * An interface brings its own VRF unless a VRF is written beside it. A VRF alone takes an interface from a later step
 * only when that interface is in it. Pure, DOM-free.
 */
import { Lookup, SOURCE_SERVICES, SettingDef, SettingRow, SourceService, catalogSetting, toggleState } from './settings-catalog';

/** What the rule needs of a device's interfaces. */
export interface SourcePort {
  id: string;
  vrf?: string;
}

export interface ServiceSource {
  /** undefined: the settings name none */
  interface?: string;
  /** undefined: no VRF (the global table), or none is stated */
  vrf?: string;
}

const text = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
const some = (s: ServiceSource): boolean => s.interface !== undefined || s.vrf !== undefined;
const ofRow = (r: ReadonlyMap<string, unknown> | undefined): ServiceSource => (r ? { interface: text(r.get('interface')), vrf: text(r.get('vrf')) } : {});

/** The rows of `management.sources`. */
export function sourceRows(look: Lookup): SettingRow[] {
  const v = look('management.sources');
  return Array.isArray(v) ? (v as unknown[]).filter((r): r is SettingRow => r instanceof Map) : [];
}

function resolve(steps: ServiceSource[], ports: readonly SourcePort[]): ServiceSource | null {
  const vrfOf = (id: string): string | undefined => (ports.find((p) => p.id === id) || { vrf: undefined }).vrf || undefined;
  const k = steps.findIndex(some);
  if (k < 0) return null;
  const s = steps[k];
  const out: ServiceSource = {};
  if (s.interface !== undefined) {
    out.interface = s.interface;
    const vrf = s.vrf ?? vrfOf(s.interface);
    if (vrf !== undefined) out.vrf = vrf;
    return out;
  }
  const later = steps.slice(k + 1).find((x) => x.interface !== undefined && vrfOf(x.interface) === s.vrf);
  if (later) out.interface = later.interface;
  out.vrf = s.vrf;
  return out;
}

const steps = (look: Lookup, service: SourceService, row?: ReadonlyMap<string, unknown>): ServiceSource[] => [
  service === 'aaa' ? ofRow(row) : {},
  ofRow(sourceRows(look).find((r) => r.get('service') === service)),
  service === 'syslog' ? { interface: text(look('logging.source_interface')) } : {},
  { interface: text(look('management.interface')), vrf: text(look('management.vrf')) },
];

/** The interface and VRF a service uses (`row`: the AAA server's own); null: nothing is stated. */
export function effectiveSource(look: Lookup, ports: readonly SourcePort[], service: SourceService, row?: ReadonlyMap<string, unknown>): ServiceSource | null {
  return resolve(steps(look, service, row), ports);
}

/** The source stated for the service itself (steps 1 and 2): what the connections and the simulation follow; null: none. */
export function statedSource(look: Lookup, ports: readonly SourcePort[], service: SourceService, row?: ReadonlyMap<string, unknown>): ServiceSource | null {
  const own = steps(look, service, row);
  return own.slice(0, 2).some(some) ? resolve(own, ports) : null;
}

/** The setting that switches each service on. */
const FEATURE: { readonly [s in SourceService]: string } = { ssh: 'management.ssh', https: 'management.https', snmp: 'snmp.enabled', ntp: 'logging.ntp', syslog: 'logging.syslog', aaa: 'aaa.enabled' };

/**
 * `management.sources` as the export states it: the effective source of every service that is on, and of the rows
 * written, in the vocabulary's order. Null: the setting isn't written, so nothing is stated beyond the management
 * interface and VRF.
 */
export function exportedSources(look: Lookup, ports: readonly SourcePort[]): SettingRow[] | null {
  if (look('management.sources') === undefined) return null;
  const written = sourceRows(look).map((r) => r.get('service'));
  const out: SettingRow[] = [];
  for (const s of SOURCE_SERVICES) {
    if (written.indexOf(s) < 0 && toggleState(catalogSetting(FEATURE[s]) as SettingDef, look).state !== 'on') continue;
    const e = effectiveSource(look, ports, s);
    if (!e) continue;
    const row: SettingRow = new Map([['service', s]]);
    if (e.interface !== undefined) row.set('interface', e.interface);
    if (e.vrf !== undefined) row.set('vrf', e.vrf);
    out.push(row);
  }
  return out;
}
