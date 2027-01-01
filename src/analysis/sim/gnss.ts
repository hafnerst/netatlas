/**
 * Satellite time and position in the simulation. Nothing is decided here: which reference a clock has and which
 * position a consumer has is analysis/reference.ts, the rule of the static analysis, asked about the simulated state
 * (the devices that are off or booting, the failed interconnects, detached attachments and shut opaque ports, and the
 * GNSS faults), and, for position data over IP, about the paths of that state (dependencies.ts positionUnder).
 *
 * What the simulation adds is time: since when a clock's reference is lost (its stated holdover runs out then) and
 * whether it had one before (a clock that never had one, or was powered off, holds nothing over). A PTP clock
 * announces the class of that state (the best master clock algorithm decides again), an NTP server answers with its
 * stratum (clients learn it with their next response), a position consumer loses its fix at once. No drift, signal,
 * or time step is computed.
 */
import { hasGnssReceiver, isGnssAntenna } from '../../model/gnss';
import { positionUnder } from '../dependencies';
import type { RoutingCtx } from '../routing';
import { PositionState, ReferenceLoss, ReferenceState, SignalFault, positionConsumers, referenceState, referencesOf } from '../reference';
import { NtpSim } from './ntp';
import { OpaqueSim } from './opaque';
import { ProtocolSim } from './protocols';
import { PtpSim } from './ptp';

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
/** positions are first looked at once the network is up (ms): before that no path has its links */
const POSITION_FROM = 5000;

interface Clock {
  dev: string;
  service: 'ptp' | 'ntp';
  wasLocked: boolean;
  lostAt?: number;
  state: ReferenceState | null;
}

export class GnssSim {
  private readonly faults: { [k in SignalFault]: Set<string> } = { 'no-signal': new Set(), jammed: new Set(), spoofed: new Set() };
  private readonly clocks: Clock[] = [];
  private readonly consumers: string[];
  private readonly fixes = new Map<string, boolean>();
  private loss: ReferenceLoss = {};
  private signature = '';
  private due = false;

  constructor(
    private P: ProtocolSim,
    private opaque: OpaqueSim,
    private ptp: PtpSim,
    private ntp: NtpSim,
  ) {
    const m = P.m;
    for (const service of ['ptp', 'ntp'] as const)
      for (const id of m.devices.map((d) => d.id).sort(cmp)) {
        if (!referencesOf(m, id, service).length || !referenceState(m, id, service)) continue;
        if (service === 'ptp' ? !ptp.clocks.has(id) : !ntp.has(id)) continue;
        this.clocks.push({ dev: id, service, wasLocked: false, state: null });
      }
    this.consumers = positionConsumers(m);
    if (!this.clocks.length && !this.consumers.length) return;
    // (what changes inside the engine is looked at right after it: a boot, an interface, a PTP clock's state)
    P.deviceHooks.push((dev, up) => {
      if (!up) for (const c of this.clocks) if (c.dev === dev) c.wasLocked = false;
      this.soon();
    });
    P.ifaceHooks.push(() => this.soon());
    ptp.onState = () => this.soon();
    P.bootHooks.push(() => {
      this.refresh();
      if (this.consumers.length) P.e.at(POSITION_FROM, () => this.refresh());
    });
  }

  private soon(): void {
    if (this.due) return;
    this.due = true;
    this.P.e.after(0, () => {
      this.due = false;
      this.refresh();
    });
  }

  /** Why a GNSS fault can't be set or cleared on a device (null: it can). */
  private refusal(dev: string): string | null {
    const d = this.P.m.index.devices.get(dev);
    return d && (isGnssAntenna(d) || hasGnssReceiver(d)) ? null : `${dev} is no GNSS receiver or antenna`;
  }

  /** A receiver or antenna loses its signal, is jammed or spoofed, until cleared. */
  fault(dev: string, kind: SignalFault): string | null {
    const no = this.refusal(dev) || (this.faults[kind].has(dev) ? `${dev} is ${kind === 'no-signal' ? 'without signal' : kind} already` : null);
    if (no) return no;
    this.faults[kind].add(dev);
    this.P.e.stateVersion++;
    this.P.e.note('state', 'gnss', dev, '', kind === 'no-signal' ? 'GNSS signal lost' : kind, kind, `${dev}: ${kind === 'no-signal' ? 'its GNSS signal is lost' : kind === 'jammed' ? 'it is jammed' : 'it is spoofed'} (a fault of the simulation; no signal is modelled)`);
    this.refresh();
    return null;
  }

  /** The signal is back: every GNSS fault of the device ends. */
  clear(dev: string): boolean {
    let any = false;
    for (const s of Object.values(this.faults)) any = s.delete(dev) || any;
    if (!any) return false;
    this.P.e.stateVersion++;
    this.P.e.note('state', 'gnss', dev, '', 'GNSS signal back', 'signal', `${dev} receives its signal again`);
    this.refresh();
    return true;
  }

  /** The state now as the rule reads it: one object for as long as nothing changes (results are kept by it). */
  private lost(): ReferenceLoss {
    const e = this.P.e;
    const sorted = (s: Iterable<string>): string[] => Array.from(s).sort(cmp);
    const parts = [sorted(this.P.m.devices.map((d) => d.id).filter((d) => !e.deviceOn(d))), sorted(this.opaque.failed), sorted(this.opaque.detached), sorted([...this.opaque.shut, ...e.shutNow()]), sorted(e.failedLinks.keys()), sorted(this.faults['no-signal']), sorted(this.faults.jammed), sorted(this.faults.spoofed)];
    const sig = JSON.stringify(parts);
    if (sig !== this.signature) {
      this.signature = sig;
      const [devices, interconnects, detached, ports, links, noSignal, jammed, spoofed] = parts.map((p) => new Set(p));
      this.loss = { devices, interconnects, detached, ports, links, noSignal, jammed, spoofed };
    }
    return this.loss;
  }

  /** How long a clock has been without its reference (Infinity: it never had one). */
  private lostFor(c: Clock): number {
    if (!c.wasLocked) return Infinity;
    return c.lostAt === undefined ? 0 : this.P.e.now - c.lostAt;
  }

  /** The state for a check on a snapshot of the simulation: what is lost, and since when. */
  snapshotLoss(): ReferenceLoss {
    const lostFor = new Map<string, number>();
    for (const c of this.clocks) if (c.state && c.state.mode !== 'locked') lostFor.set(`${c.service}:${c.dev}`, this.lostFor(c));
    return { ...this.lost(), lostFor };
  }

  /** A device's own PTP clock has its time: synchronized, or the grandmaster (no simulated clock: taken as given). */
  private readonly hasPtpTime = (dev: string): boolean => {
    const c = this.ptp.clocks.get(dev);
    return !c || c.state === 'synchronized' || c.gm;
  };

  /** Every clock and consumer looked at again; what changed is logged and applied. */
  refresh(): void {
    const e = this.P.e;
    const loss = this.lost();
    for (const c of this.clocks) {
      if (!e.deviceOn(c.dev)) {
        c.wasLocked = false;
        c.lostAt = undefined;
        c.state = null;
        continue;
      }
      // (lost just now: the moment after, unless it never had a reference)
      const at = (lostFor: number): ReferenceState => referenceState(this.P.m, c.dev, c.service, loss, { lostFor, wasLocked: c.wasLocked, ptp: this.hasPtpTime }) as ReferenceState;
      let st = at(c.lostAt === undefined ? 0 : e.now - c.lostAt + 1e-6);
      if (st.mode === 'locked') {
        c.wasLocked = true;
        c.lostAt = undefined;
      } else if (c.lostAt === undefined && st.mode !== 'free_running') {
        c.lostAt = e.now;
        if (st.mode === 'holdover') e.after(st.holdover as number, () => this.refresh());
        else st = at(0);
      }
      const was = c.state;
      c.state = st;
      if (c.service === 'ptp') this.ptp.setReference(c.dev, st.clockClass as number, st.text, st.mode);
      else this.ntp.setReference(c.dev, st.stratum as number, st.text);
      if (was ? was.mode !== st.mode : st.mode === 'holdover' || st.mode === 'lost') {
        e.stateVersion++;
        e.note('state', 'gnss', c.dev, '', `${c.service.toUpperCase()} reference ${st.mode}`, st.mode, st.mode === 'holdover' && st.holdover !== undefined ? `${st.text} (holdover: ${st.holdover / 1000} s)` : st.text);
      }
    }
    if (e.now < POSITION_FROM || !this.consumers.length) return;
    const ctx = this.paths();
    for (const dev of this.consumers) {
      if (!e.deviceOn(dev)) {
        this.fixes.delete(dev);
        continue;
      }
      const st = this.position(dev, ctx) as PositionState;
      const had = this.fixes.get(dev);
      this.fixes.set(dev, st.fix);
      if (had === st.fix || (had === undefined && st.fix)) continue;
      e.stateVersion++;
      e.note('state', 'gnss', dev, '', st.fix ? 'position restored' : 'position lost', st.fix ? 'fix' : 'no-fix', st.text);
    }
  }

  /** The paths of the simulation's state now, as the static checks walk them. */
  private paths(): RoutingCtx {
    return this.P.e.analysisSnapshot(this.P.e.downRefs()).ctx;
  }

  /** A consumer's position now (null: the device needs none from elsewhere). */
  position(dev: string, ctx?: RoutingCtx): PositionState | null {
    if (this.consumers.indexOf(dev) < 0) return null;
    return positionUnder(this.P.m, dev, { ...(ctx || this.paths()), lost: this.lost() }).state;
  }

  /** A clock's reference now (null: it states none, or is off). */
  reference(dev: string, service?: 'ptp' | 'ntp'): ReferenceState | null {
    const c = this.clocks.find((x) => x.dev === dev && (!service || x.service === service));
    return c ? c.state : null;
  }
}
