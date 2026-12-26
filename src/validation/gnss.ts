/**
 * Time and position by satellite, as written (model/gnss.ts): an opaque port's `signal_role`, a GNSS antenna's
 * `antenna:`, a receiver's `services.gnss`, the model's `as_of` date, and, with the whole model, the references of the
 * PTP and NTP services. What the network makes of them (an antenna without power, a clock without a reference) is the
 * consistency checks' (analysis/checks-gnss.ts), never an error.
 *
 * The key of a military signal is a secret reference. No message quotes what is written there, or beside it.
 */
import { parseValue } from '../analysis/sim/params';
import { ANTENNA_POWER, ANTENNA_TYPES, ANTI_JAM, Choice, GNSS_BANDS, GNSS_CONSTELLATIONS, GNSS_MODES, HOLDOVER_MAX, REFERENCE_KINDS, SECURE_MODES, SECURE_SIGNALS, SIGNAL_ROLES, hasGnssReceiver, isDate, isGnssAntenna } from '../model/gnss';
import { SECRET_REF_HINT, parseSecretRef } from '../model/secret-ref';
import { Device, GnssAntenna, GnssSecure, GnssService, Model, SignalRole } from '../model/types';
import { YMap, YNode } from '../yaml/parse';
import { SCHEMA } from '../yaml/schema';
import { Ctx, Reader, get, isNull, suggest } from './reader';
import type { ServiceNodes } from './services';

const ids = (l: ReadonlyArray<{ id: string }>): string[] => l.map((x) => x.id);

/** One of a list of ids (`quote`: the message may show what was written). */
function pick(r: Reader, c: Ctx, m: YMap, key: string, path: string, options: ReadonlyArray<Choice | { id: string }>, what: string, quote = true): string | undefined {
  const n = get(m, key);
  if (isNull(n)) return undefined;
  const t = r.str(n, `${path}.${key}`, 60);
  if (t === undefined) return undefined;
  const opts = ids(options);
  if (opts.indexOf(t) >= 0) return t;
  c.error(n as YNode, `${path}.${key}`, `${quote ? `"${t}"` : 'the value'} is not ${what}${quote ? suggest(t, opts, 0) : ''}: use ${opts.join(', ')}`);
  return undefined;
}

/** A list of known words, each once, in the order written. */
function words(r: Reader, c: Ctx, m: YMap, key: string, path: string, options: readonly string[], what: string): string[] {
  const out: string[] = [];
  const p = `${path}.${key}`;
  r.list(get(m, key), p, true).forEach((n, k) => {
    const t = r.str(n, `${p}[${k}]`, 60);
    if (t === undefined) return;
    if (options.indexOf(t) < 0) c.error(n, `${p}[${k}]`, `"${t}" is not ${what}${suggest(t, options, 0)}: use ${options.join(', ')}`);
    else if (out.indexOf(t) < 0) out.push(t);
  });
  return out;
}

/** A decimal number within a range. */
function num(r: Reader, c: Ctx, m: YMap, key: string, path: string, min: number, max: number, what: string): number | undefined {
  const n = get(m, key);
  if (isNull(n)) return undefined;
  const t = r.str(n, `${path}.${key}`, 40);
  if (t === undefined) return undefined;
  const v = /^[+-]?[0-9]{1,6}(\.[0-9]{1,12})?$/.test(t) ? Number(t) : NaN;
  if (v >= min && v <= max) return v;
  c.error(n as YNode, `${path}.${key}`, `"${t}" is not ${what}: use a number from ${min} to ${max}`);
  return undefined;
}

/** A date as written, YYYY-MM-DD (`quote`: see `pick`). */
export function readDate(r: Reader, c: Ctx, n: YNode | undefined, path: string, quote = true): string | undefined {
  if (isNull(n)) return undefined;
  const t = r.str(n, path, 200);
  if (t === undefined) return undefined;
  if (isDate(t)) return t;
  c.error(n as YNode, path, `${quote ? `"${t}"` : 'the value'} is not a date: write YYYY-MM-DD, e.g. 2027-03-31`);
  return undefined;
}

/** What an opaque port carries of time and position. */
export function readSignalRole(r: Reader, c: Ctx, im: YMap, ipath: string): SignalRole | undefined {
  return pick(r, c, im, 'signal_role', ipath, SIGNAL_ROLES, 'a signal role') as SignalRole | undefined;
}

/** `antenna:` of a sensor of kind gnss_antenna. */
export function readAntenna(r: Reader, c: Ctx, m: YMap, dpath: string, dev: Device): void {
  const n = get(m, 'antenna');
  if (isNull(n)) return;
  const path = dpath + '.antenna';
  if (!isGnssAntenna(dev)) {
    c.error(n as YNode, path, `"antenna" describes a GNSS antenna (type: sensor, kind: gnss_antenna): "${dev.id}" is none, delete it or change the type`);
    return;
  }
  const am = r.map(n, path);
  if (!am) return;
  r.keys(am, SCHEMA.antenna, path);
  const a: GnssAntenna = { line: am.line };
  const type = pick(r, c, am, 'type', path, ANTENNA_TYPES, 'an antenna type');
  if (type !== undefined) a.type = type;
  const gain = num(r, c, am, 'gain_db', path, -60, 100, 'a gain in dB');
  if (gain !== undefined) a.gainDb = gain;
  const lna = r.bool(get(am, 'lna'), path + '.lna');
  if (lna !== undefined) a.lna = lna;
  const by = pick(r, c, am, 'powered_by', path, ANTENNA_POWER, 'a way to power an antenna');
  if (by !== undefined) {
    if (lna !== true) c.error(get(am, 'powered_by') as YNode, path + '.powered_by', 'only an antenna with an amplifier needs power: write lna: true, or delete "powered_by"');
    else a.poweredBy = by as 'rf' | 'external';
  }
  const bands = words(r, c, am, 'bands', path, GNSS_BANDS, 'a GNSS band');
  if (bands.length) a.bands = bands;
  dev.antenna = a;
}

/** `services.gnss` of a GNSS receiver. */
export function readGnss(r: Reader, c: Ctx, n: YNode, path: string, dev: Device): void {
  const m = isNull(n) ? null : r.map(n, path);
  const g: GnssService = { constellations: [], bands: [], line: n.line };
  dev.gnss = g;
  if (!m) return;
  r.keys(m, SCHEMA.gnss, path);
  g.constellations = words(r, c, m, 'constellations', path, ids(GNSS_CONSTELLATIONS), 'a satellite system');
  g.bands = words(r, c, m, 'bands', path, GNSS_BANDS, 'a GNSS band');
  const mode = pick(r, c, m, 'mode', path, GNSS_MODES, 'a mode');
  if (mode !== undefined) g.mode = mode as GnssService['mode'];
  const timingOnly = (key: string): boolean => {
    if (g.mode === 'timing') return true;
    c.error(get(m, key) as YNode, `${path}.${key}`, `"${key}" belongs to a receiver at a fixed place (mode: timing): set the mode, or delete it`);
    return false;
  };
  const sn = get(m, 'survey_in');
  if (!isNull(sn) && timingOnly('survey_in')) {
    const t = r.str(sn, path + '.survey_in', 60);
    const v = t === undefined ? null : parseValue({ key: 'survey_in', yaml: 'survey_in', label: 'Survey-in', layer: 0, kind: 'duration', base: 's', dflt: 0, min: 1000, max: HOLDOVER_MAX, source: '', help: '' }, t);
    if (v && 'error' in v) c.error(sn as YNode, path + '.survey_in', `the survey-in ${v.error}`);
    else if (v) g.surveyIn = v.value as number;
  }
  const pn = get(m, 'position');
  if (!isNull(pn) && timingOnly('position')) {
    const pm = r.map(pn, path + '.position');
    if (pm) {
      r.keys(pm, SCHEMA.gnssPosition, path + '.position');
      for (const k of ['lat', 'lon']) if (isNull(get(pm, k))) c.error(pm, `${path}.position.${k}`, `a fixed position needs its ${k === 'lat' ? 'latitude' : 'longitude'} in degrees`, { key: k });
      const lat = num(r, c, pm, 'lat', path + '.position', -90, 90, 'a latitude');
      const lon = num(r, c, pm, 'lon', path + '.position', -180, 180, 'a longitude');
      const h = num(r, c, pm, 'height_m', path + '.position', -1000, 100000, 'a height in metres');
      if (lat !== undefined && lon !== undefined) g.position = h === undefined ? { lat, lon } : { lat, lon, heightM: h };
      if (g.surveyIn !== undefined) c.error(pn as YNode, path + '.position', 'a receiver is given its position or finds it by a survey-in: delete one of the two');
    }
  }
  const roll = readDate(r, c, get(m, 'rollover'), path + '.rollover');
  if (roll !== undefined) g.rollover = roll;
  const secn = get(m, 'secure');
  if (!isNull(secn)) {
    const sp = path + '.secure';
    const sm = r.map(secn, sp);
    if (sm) g.secure = readSecure(r, c, sm, sp);
  }
}

/** The military signal. Its texts are never quoted: a key gets pasted into the field beside its own. */
function readSecure(r: Reader, c: Ctx, m: YMap, path: string): GnssSecure {
  r.keys(m, SCHEMA.gnssSecure, path);
  const s: GnssSecure = { line: m.line };
  const mode = pick(r, c, m, 'mode', path, SECURE_MODES, 'a security module', false);
  if (mode !== undefined) s.mode = mode;
  else if (isNull(get(m, 'mode'))) c.error(m, path + '.mode', `a military signal needs its mode: ${ids(SECURE_MODES).join(' or ')}`, { key: 'mode' });
  const signal = pick(r, c, m, 'signal', path, SECURE_SIGNALS, 'a military signal', false);
  if (signal !== undefined) s.signal = signal;
  if ((mode === 'saasm' && signal === 'm') || (mode === 'm_code' && signal === 'p_y')) c.error(get(m, 'signal') as YNode, path + '.signal', mode === 'saasm' ? 'SAASM receives P(Y): write signal: p_y' : 'an M-code receiver receives M: write signal: m');
  const kn = get(m, 'key');
  if (!isNull(kn)) {
    const t = r.str(kn, path + '.key', 1000);
    const ref = t === undefined ? null : parseSecretRef(t);
    // (left out of the model: whatever is written there may be the key)
    if (ref && ref.ok) s.key = t as string;
    else if (ref) c.error(kn as YNode, path + '.key', `write a reference to the key, never the key itself: ${SECRET_REF_HINT} (${ref.reason})`);
  }
  const exp = readDate(r, c, get(m, 'key_expires'), path + '.key_expires', false);
  if (exp !== undefined) s.keyExpires = exp;
  const jam = pick(r, c, m, 'anti_jam', path, ANTI_JAM, 'a protection against jamming', false);
  if (jam !== undefined) s.antiJam = jam;
  const spoof = r.bool(get(m, 'anti_spoof'), path + '.anti_spoof');
  if (spoof !== undefined) s.antiSpoof = spoof;
  return s;
}

/** The references of the PTP and NTP services with the whole model: their ports exist, and each kind says where it comes in. */
export function checkReferences(c: Ctx, model: Model, all: ServiceNodes[]): void {
  for (const sn of all) {
    const d = model.index.devices.get(sn.device);
    if (!d || !d.appServices || !sn.map) continue;
    for (const id of ['ptp', 'ntp'] as const) {
      const svc = d.appServices.get(id);
      const list = svc ? svc.lists.reference : undefined;
      const node = get(sn.map, id);
      const m = node && node.kind === 'map' ? node : undefined;
      if (!svc || !m) continue;
      const path = `${sn.path}.${id}`;
      const ln = get(m, 'reference');
      if (!list || !ln) {
        if (svc.values.holdover !== undefined) c.error(get(m, 'holdover') as YNode, path + '.holdover', 'a holdover starts when the reference is lost: write the clock’s "reference", or delete it');
        continue;
      }
      if (id === 'ptp' && svc.values.clock === 'transparent') {
        c.error(ln, path + '.reference', 'a transparent clock corrects what passes and keeps no time: delete "reference"');
        continue;
      }
      if (id === 'ptp' && svc.values.clock === 'ordinary' && svc.values.role === 'receiver_only') c.error(ln, path + '.reference', 'a clock that only receives never gives time: delete "reference", or let it become the grandmaster (role: source_capable)');
      if (id === 'ntp' && svc.values.stratum === undefined) c.error(ln, path + '.reference', 'a server with a reference of its own needs its stratum (1: disciplined by it directly)');
      (ln.kind === 'seq' ? ln.items : []).forEach((it, k) => {
        if (it.kind !== 'map') return;
        const ip = `${path}.reference[${k}]`;
        const text = (key: string): string | undefined => {
          const x = get(it, key);
          return x && x.kind === 'scalar' && x.value !== null ? String(x.quoted ? x.value : x.raw) : undefined;
        };
        const def = REFERENCE_KINDS.find((x) => x.id === text('kind'));
        const via = text('via');
        const vn = get(it, 'via') as YNode;
        if (!def) return;
        if (via !== undefined && def.via === 'never') c.error(vn, ip + '.via', `the reference "${def.id}" comes in at no port: delete "via"`);
        else if (via !== undefined && !d.opaquePorts.some((p) => p.id === via)) c.error(vn, ip + '.via', `"${via}" is no opaque port of "${d.id}"${suggest(via, d.opaquePorts.map((p) => p.id))}: a timing input is a port with stack: opaque`);
        if (via === undefined && def.via === 'required') c.error(it, ip + '.via', `the reference "${def.id}" comes in at a port of "${d.id}": name it`, { key: 'via' });
        if (via === undefined && def.id === 'gnss' && !hasGnssReceiver(d)) c.error(it, ip + '.via', `"${d.id}" has no GNSS receiver of its own: name its antenna port (signal_role: gnss_rf), or take the time of a receiver at a pps, tod or irig_b port`, { key: 'via' });
        if (def.id === 'ptp' && id === 'ptp') c.error(it, ip + '.kind', 'a PTP clock is not its own reference: "ptp" is for an NTP server that takes its time from the PTP clock of the same device');
        else if (def.id === 'ptp' && !(d.appServices as Map<string, unknown>).has('ptp')) c.error(it, ip + '.kind', `"${d.id}" runs no PTP clock its time could come from`);
      });
    }
  }
}
