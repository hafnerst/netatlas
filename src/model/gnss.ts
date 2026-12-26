/**
 * Satellite time and position (GNSS): the words of the format and the facts read off one device. DOM-free.
 *
 *   A receiver is a device of type `gnss_receiver` (`services.gnss` says what it receives and how), or any device with
 *   an RF port of its own (`signal_role: gnss_rf`: a server with a GNSS card). An antenna is a sensor of kind
 *   `gnss_antenna` (`antenna:`). They are joined by `class: signal` interconnects; a timing or navigation output goes
 *   on through an opaque port whose `signal_role` says what it carries.
 *
 *   What a receiver states about resisting jamming and spoofing, and its military signal (`secure`), is configuration:
 *   NetAtlas simulates no signal and no cryptography, and verifies none of it.
 *
 * Whether a clock has its reference and a consumer its position is decided in analysis/reference.ts, never here.
 */
import type { Device, SignalRole } from './types';
import { isGnssAntennaKind, isGnssReceiverType } from './device-types';

export interface Choice {
  id: string;
  label: string;
}

export const GNSS_CONSTELLATIONS: ReadonlyArray<Choice> = [
  { id: 'gps', label: 'GPS' },
  { id: 'galileo', label: 'Galileo' },
  { id: 'glonass', label: 'GLONASS' },
  { id: 'beidou', label: 'BeiDou' },
  { id: 'qzss', label: 'QZSS' },
  { id: 'navic', label: 'NavIC' },
  { id: 'sbas', label: 'SBAS (augmentation)' },
];
export const GNSS_BANDS: readonly string[] = ['L1', 'L2', 'L5', 'E1', 'E5a', 'E5b', 'E6', 'B1', 'B2', 'B3', 'G1', 'G2'];
export const GNSS_MODES: ReadonlyArray<Choice> = [
  { id: 'timing', label: 'Timing (a fixed antenna)' },
  { id: 'position', label: 'Position (mobile: position, velocity, time)' },
];
export const SECURE_MODES: ReadonlyArray<Choice> = [
  { id: 'saasm', label: 'SAASM' },
  { id: 'm_code', label: 'M-code' },
];
export const SECURE_SIGNALS: ReadonlyArray<Choice> = [
  { id: 'p_y', label: 'P(Y)' },
  { id: 'm', label: 'M' },
];
export const ANTI_JAM: ReadonlyArray<Choice> = [
  { id: 'crpa', label: 'Controlled reception pattern antenna (CRPA)' },
  { id: 'none', label: 'None' },
];
export const ANTENNA_TYPES: ReadonlyArray<Choice> = [
  { id: 'patch', label: 'Patch' },
  { id: 'choke_ring', label: 'Choke ring' },
  { id: 'crpa', label: 'Controlled reception pattern (CRPA)' },
  { id: 'helix', label: 'Helix' },
];
/** How an antenna with an amplifier (`lna: true`) gets its power; the first when none is written. */
export const ANTENNA_POWER: ReadonlyArray<Choice> = [
  { id: 'external', label: 'Its own power line' },
  { id: 'rf', label: 'Over the RF cable, from the receiver' },
];

/** What an opaque port carries (`signal_role`). `reference`: the reference kind it can feed (none: no time of day). */
export const SIGNAL_ROLES: ReadonlyArray<{ id: SignalRole; label: string; reference?: ReferenceKind }> = [
  { id: 'gnss_rf', label: 'GNSS antenna signal (RF)', reference: 'gnss' },
  { id: 'pps', label: 'Pulse per second (PPS)', reference: 'pps' },
  { id: 'freq', label: 'Frequency (10 MHz)' },
  { id: 'tod', label: 'Time of day (serial)', reference: 'tod' },
  { id: 'irig_b', label: 'IRIG-B', reference: 'irig_b' },
  { id: 'nav', label: 'Position and navigation data' },
];

export type ReferenceKind = 'gnss' | 'pps' | 'tod' | 'irig_b' | 'ptp' | 'free_running';
/** What disciplines a clock (`reference` of the PTP and the NTP service), and whether it comes in at a port of the device (`via`). */
export const REFERENCE_KINDS: ReadonlyArray<{ id: ReferenceKind; label: string; via: 'required' | 'receiver' | 'never' }> = [
  { id: 'gnss', label: 'GNSS (its own receiver)', via: 'receiver' },
  { id: 'pps', label: 'Pulse per second (PPS)', via: 'required' },
  { id: 'tod', label: 'Time of day (serial)', via: 'required' },
  { id: 'irig_b', label: 'IRIG-B', via: 'required' },
  { id: 'ptp', label: 'Its own PTP clock', via: 'never' },
  { id: 'free_running', label: 'None (free running)', via: 'never' },
];
export const OSCILLATORS: ReadonlyArray<Choice> = [
  { id: 'tcxo', label: 'TCXO' },
  { id: 'ocxo', label: 'OCXO' },
  { id: 'rubidium', label: 'Rubidium' },
  { id: 'cesium', label: 'Cesium' },
];
/** The longest holdover and survey-in, in ms (90 days). */
export const HOLDOVER_MAX = 90 * 86400000;

/** PTP clock classes (IEEE 1588-2008 table 5): locked to a primary reference or to an application-specific one, in holdover within its specification, then degraded. */
export const CLASS_LOCKED = 6;
export function classAfterLoss(locked: number, holdover: boolean): number {
  if (locked === 13) return holdover ? 14 : 58;
  // (a clock that states a worse class than the table's never gets better by losing its reference)
  return Math.max(locked, holdover ? 7 : 52);
}

/** The stratum of an NTP server without a usable source: unsynchronized (RFC 5905). */
export const STRATUM_LOST = 16;

/** The protocol of position data over IP, and its registered port. */
export const NMEA_PROTOCOL = 'nmea';
export const NMEA_PORT = 10110;

export function signalRoleLabel(id: string): string {
  const r = SIGNAL_ROLES.find((x) => x.id === id);
  return r ? r.label : id;
}
export function referenceLabel(id: string): string {
  const r = REFERENCE_KINDS.find((x) => x.id === id);
  return r ? r.label : id;
}

/**
 * May a text written under `services.gnss.secure.<key>` be shown: is it one of the words, dates or flags that key takes?
 * Anything else may be the key itself, pasted into the wrong field. The key and its reference are never shown.
 */
export function secureValueShown(key: string, text: string): boolean {
  const words: { [k: string]: ReadonlyArray<Choice> | undefined } = { mode: SECURE_MODES, signal: SECURE_SIGNALS, anti_jam: ANTI_JAM };
  if (key === 'key_expires') return isDate(text);
  if (key === 'anti_spoof') return text === 'true' || text === 'false';
  const list = Object.prototype.hasOwnProperty.call(words, key) ? words[key] : undefined;
  return !!list && list.some((c) => c.id === text);
}

type Parts = Pick<Device, 'type' | 'kind' | 'gnss' | 'opaquePorts'>;

/** A device that is a GNSS antenna. */
export function isGnssAntenna(d: Pick<Device, 'type' | 'kind'>): boolean {
  return isGnssAntennaKind(d.type, d.kind);
}

/** The device's own ports with a signal role, by id. */
export function portsWithRole(d: Pick<Device, 'opaquePorts'>, role: SignalRole): string[] {
  return d.opaquePorts.filter((p) => p.signalRole === role).map((p) => p.id).sort();
}

/** Does the device receive satellites itself: a GNSS receiver, or a device (no antenna) with an RF port of its own? */
export function hasGnssReceiver(d: Parts): boolean {
  return isGnssReceiverType(d.type) || (!isGnssAntenna(d) && portsWithRole(d, 'gnss_rf').length > 0);
}

/** A calendar date as written, YYYY-MM-DD, that exists (dates in this form compare as text). */
export function isDate(t: string): boolean {
  const m = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(t);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return mo >= 1 && mo <= 12 && d >= 1 && d <= days[mo - 1];
}
