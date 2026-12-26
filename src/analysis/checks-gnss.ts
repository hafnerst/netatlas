/**
 * Consistency checks of time and position by satellite (model/gnss.ts, analysis/reference.ts): a clock that says it is
 * locked and not to what, an antenna that everything hangs on or that has no power, a receiver used for what it is not
 * set to, a military key without a reference or expired, a consumer without a position.
 *
 * Dates are compared with the model's own `as_of`, never with the clock of the machine: without it nothing is said.
 */
import { attachmentOf } from '../model/interconnect';
import { channels } from '../model/cable-parts';
import { isGnssAntenna } from '../model/gnss';
import { Interconnect, Model } from '../model/types';
import type { CheckDef } from './checks';
import { positionConsumers, positionState, powerState, referenceState, referencesOf, viaRefusal } from './reference';

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
/** The names a message lists; the rest is a count, so its size stays bounded. */
const some = (l: readonly string[]): string => (l.length > 5 ? `${l.slice(0, 5).join(', ')} and ${l.length - 5} more` : l.join(', '));
const dev = (id: string): string => 'device:' + id;
/** The most antennas tried as the one behind every grandmaster of a domain. */
const MAX_ANTENNAS = 16;
const SERVICES = ['ptp', 'ntp'] as const;

/** The devices with a time source of their own that states a reference, by id. */
function stated(model: Model): Array<{ id: string; service: 'ptp' | 'ntp' }> {
  return model.devices.flatMap((d) => SERVICES.filter((s) => referencesOf(model, d.id, s).length > 0).map((service) => ({ id: d.id, service }))).sort((a, b) => cmp(a.id, b.id) || cmp(a.service, b.service));
}

/** Does a part's text name an amplifier? */
const amplifies = (t: string | undefined): boolean => !!t && /amplif|(^|[^a-z])(lna|preamp|line amp)([^a-z]|$)/i.test(t);

/** The interconnects that carry an antenna's signal: an end is an antenna or a port with the role gnss_rf. */
function rfCables(model: Model): Interconnect[] {
  return model.interconnects.filter((ic) => ic.class === 'signal' && ic.endpoints.some((e) => {
    const d = model.index.devices.get(e.device);
    const p = model.index.opaquePorts.get(`${e.device}:${e.port}`);
    return (!!d && isGnssAntenna(d)) || (!!p && p.signalRole === 'gnss_rf');
  }));
}

export const GNSS_CHECKS: CheckDef[] = [
  {
    id: 'clock-reference-unstated',
    severity: 'warning',
    title: 'A clock that claims a primary reference and states none',
    reads: 'services.ptp: clock_class, reference; services.ntp: stratum, reference',
    run(model, emit) {
      for (const d of model.devices) {
        for (const s of SERVICES) {
          const st = referenceState(model, d.id, s);
          if (!st || (st.mode !== 'given' && st.mode !== 'free_running')) continue;
          const v = ((d.appServices as NonNullable<typeof d.appServices>).get(s) as { values: { [k: string]: unknown } }).values;
          const claim = s === 'ptp' ? (v.clock_class === 6 ? 'clock class 6 (locked to a primary reference)' : '') : v.stratum === 1 ? 'stratum 1 (disciplined by a reference clock)' : '';
          if (claim) emit({ message: `${d.id} announces ${claim}, but ${st.mode === 'given' ? 'states no reference' : 'runs free, as stated'}: what happens when its reference is lost can’t be told`, refs: [dev(d.id)], at: { ref: dev(d.id), field: `services.${s}.reference` } });
        }
      }
    },
  },
  {
    id: 'clock-reference-port',
    severity: 'warning',
    title: 'A clock’s reference at a port that is not its timing input',
    reads: 'services.ptp / ntp: reference (kind, via); interfaces: signal_role; interconnects: endpoints (data)',
    run(model, emit) {
      for (const { id, service } of stated(model)) {
        referencesOf(model, id, service).forEach((r, k) => {
          if (r.via === undefined) return;
          const why = viaRefusal(model, id, r) || (attachmentOf(model.index, `${id}:${r.via}`) ? null : `${r.via} is connected to nothing`);
          if (why) emit({ message: `${id}: its ${service.toUpperCase()} reference ${k + 1} can’t come in: ${why}`, refs: [dev(id)], at: { ref: dev(id), field: `services.${service}.reference.${k}.via` } });
        });
      }
    },
  },
  {
    id: 'grandmasters-one-antenna',
    severity: 'warning',
    title: 'One antenna behind every grandmaster of a PTP domain',
    reads: 'services.ptp: domain, reference; the way of each reference to its antenna',
    run(model, emit) {
      const domains = new Map<number, string[]>();
      for (const { id, service } of stated(model)) {
        const st = service === 'ptp' ? referenceState(model, id, 'ptp') : null;
        if (!st || st.mode !== 'locked') continue;
        const v = ((model.index.devices.get(id) as { appServices?: Map<string, { values: { [k: string]: unknown } }> }).appServices as Map<string, { values: { [k: string]: unknown } }>).get('ptp') as { values: { [k: string]: unknown } };
        const n = typeof v.values.domain === 'number' ? (v.values.domain as number) : 0;
        domains.set(n, (domains.get(n) || []).concat(id));
      }
      for (const [n, clocks] of Array.from(domains).sort((a, b) => a[0] - b[0])) {
        if (clocks.length < 2) continue;
        // (an antenna they all hang on is the only one behind a receiver one of them follows; behind other clocks: any receiver's)
        const single = (list: string[]): string[] => Array.from(new Set(list.flatMap((c) => SERVICES.map((s) => referenceState(model, c, s))).map((st) => (st && st.using !== undefined ? st.inputs[st.using].antennas : [])).filter((l) => l.length === 1).map((l) => l[0]))).sort(cmp);
        const direct = single(clocks);
        for (const a of (direct.length ? direct : single(stated(model).map((x) => x.id))).slice(0, MAX_ANTENNAS)) {
          const loss = { noSignal: new Set([a]) };
          if (clocks.some((c) => (referenceState(model, c, 'ptp', loss) || { mode: '' }).mode === 'locked')) continue;
          emit({ message: `every grandmaster of PTP domain ${n} that has a reference (${some(clocks)}) hangs on the antenna ${a}: when it fails, none has one`, refs: [dev(a)].concat(clocks.map(dev)), at: { ref: dev(a) } });
        }
      }
    },
  },
  {
    id: 'antenna-split-unamplified',
    severity: 'warning',
    title: 'An antenna signal that is split without an amplifier',
    reads: 'interconnects (class: signal) of a GNSS antenna: parts (split, adapter)',
    run(model, emit) {
      for (const ic of rfCables(model)) {
        if (!ic.split || amplifies(ic.split.text) || amplifies(ic.split.label)) continue;
        const weak = channels(ic).filter((ch) => !ch.parts.some((p) => p.kind === 'adapter' && (amplifies(p.text) || amplifies(p.label)))).map((ch) => ch.end);
        if (weak.length) emit({ message: `interconnect ${ic.id} splits an antenna’s signal, and no amplifier is on the way to ${some(weak)}: every split weakens it (no signal level is computed)`, refs: ['interconnect:' + ic.id], at: { ref: 'interconnect:' + ic.id, field: 'parts' } });
      }
    },
  },
  {
    id: 'antenna-unpowered',
    severity: 'warning',
    title: 'An antenna with an amplifier and no power',
    reads: 'antenna: lna, powered_by; interconnects of class power',
    run(model, emit) {
      for (const d of model.devices) {
        const a = d.antenna;
        if (!a || !a.lna || a.poweredBy === 'rf') continue;
        const pw = powerState(model, d.id);
        if (pw.modelled && pw.live) continue;
        emit({ message: `${d.id} has an amplifier (lna: true), but no power line leads to it: nothing receives its signal`, refs: [dev(d.id)], at: { ref: dev(d.id), field: 'antenna.powered_by' } });
      }
    },
  },
  {
    id: 'gnss-mode-mismatch',
    severity: 'warning',
    title: 'A receiver used for what its mode is not for',
    reads: 'services.gnss: mode; the clocks and position consumers it feeds',
    run(model, emit) {
      const users = new Map<string, string[]>();
      const add = (receiver: string | undefined, want: 'timing' | 'position', user: string): void => {
        const g = receiver !== undefined ? (model.index.devices.get(receiver) || { gnss: undefined }).gnss : undefined;
        if (!g || g.mode === undefined || g.mode === want) return;
        const l = users.get(receiver as string) || [];
        if (l.indexOf(user) < 0) users.set(receiver as string, l.concat(user));
      };
      for (const { id, service } of stated(model)) for (const x of (referenceState(model, id, service) || { inputs: [] }).inputs) add(x.receiver, 'timing', id);
      for (const id of positionConsumers(model)) for (const x of (positionState(model, id) || { inputs: [] }).inputs) add(x.receiver, 'position', id);
      for (const [r, l] of Array.from(users).sort((a, b) => cmp(a[0], b[0]))) {
        const mode = ((model.index.devices.get(r) as { gnss?: { mode?: string } }).gnss as { mode?: string }).mode;
        emit({ message: `${r} is set to ${mode}, but ${mode === 'timing' ? `gives its position to ${some(l)}: a timing receiver assumes that it never moves` : `is the clock reference of ${some(l)}: a moving receiver’s time is less exact than a fixed one’s`}`, refs: [dev(r)].concat(l.filter((x) => x !== r).map(dev)), at: { ref: dev(r), field: 'services.gnss.mode' } });
      }
    },
  },
  {
    id: 'gnss-key-missing',
    severity: 'warning',
    title: 'A military signal without a key',
    reads: 'services.gnss: secure (key)',
    run(model, emit) {
      for (const d of model.devices) if (d.gnss && d.gnss.secure && d.gnss.secure.key === undefined) emit({ message: `${d.id} is set to a military signal, but names no key: write a reference to it, never the key itself`, refs: [dev(d.id)], at: { ref: dev(d.id), field: 'services.gnss.secure.key' } });
    },
  },
  {
    id: 'gnss-key-expired',
    severity: 'warning',
    title: 'A military key that has expired',
    reads: 'services.gnss: secure (key_expires); as_of (without it: not evaluated)',
    run(model, emit) {
      const now = model.asOf;
      if (now === undefined) return;
      for (const d of model.devices) {
        const end = d.gnss && d.gnss.secure ? d.gnss.secure.keyExpires : undefined;
        if (end !== undefined && end < now) emit({ message: `the key of ${d.id} expired on ${end}, before the model’s date (as_of ${now})`, refs: [dev(d.id)], at: { ref: dev(d.id), field: 'services.gnss.secure.key_expires' } });
      }
    },
  },
  {
    id: 'gnss-rollover-passed',
    severity: 'warning',
    title: 'A receiver whose week counter has rolled over',
    reads: 'services.gnss: rollover; as_of (without it: not evaluated)',
    run(model, emit) {
      const now = model.asOf;
      if (now === undefined) return;
      for (const d of model.devices) {
        const at = d.gnss ? d.gnss.rollover : undefined;
        if (at !== undefined && at <= now) emit({ message: `the week counter of ${d.id} rolled over on ${at}, not after the model’s date (as_of ${now}): it may give a date years off`, refs: [dev(d.id)], at: { ref: dev(d.id), field: 'services.gnss.rollover' } });
      }
    },
  },
  {
    id: 'position-source-missing',
    severity: 'warning',
    title: 'A device that needs a position and has no source for it',
    reads: 'interfaces: signal_role nav; relations of protocol nmea; the way to the receiver and its antenna',
    run(model, emit) {
      for (const id of positionConsumers(model)) {
        const st = positionState(model, id);
        if (!st || st.fix) continue;
        const refs = [dev(id)].concat(Array.from(new Set(st.inputs.map((x) => x.source).filter((x): x is string => x !== undefined && x !== id))).sort(cmp).map(dev));
        emit({ message: st.text.length > 400 ? st.text.slice(0, 397) + '…' : st.text, refs, at: { ref: dev(id) } });
      }
    },
  },
];
