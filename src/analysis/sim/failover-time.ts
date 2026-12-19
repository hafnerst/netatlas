/**
 * How long until the network notices: the failover timeline of a set of
 * devices and cables switched off, **measured by the protocol simulation**,
 * never estimated beside it. A private Simulation of the model (its own
 * parameters: the timers of sim/params.ts and the model's values) is built,
 * settles (the baseline converges), and at t0 the set goes off: devices are
 * powered off, cables fail. The engine then runs, deterministically, until
 * every path it waits for works again and the network has been quiet for a
 * while, or a horizon of simulated time, or a work budget (engine steps),
 * whichever comes first.
 *
 * What it reads, all from the simulation's own log and state after t0, at
 * devices that are not off themselves (what an off device "says" is not the
 * network noticing):
 *
 *   mechanisms  each detection, as the simulation logged it: a port that
 *               lost carrier, a session or adjacency that went Down (OSPF's
 *               dead interval, BFD's detection time, BGP's hold timer, LACP,
 *               …), a redundancy group's new master or active router, with
 *               the timer the log names; switch-over is the device's next
 *               route recomputation (a redundancy group switches as it takes
 *               over). Static routes (analysis/static-route.ts, the rule the
 *               failure analysis uses): withdrawn — detected when its own
 *               interface went down — or blackholed: never (the router keeps
 *               the route, the traffic is lost until someone fixes it).
 *   paths       the ordered device pairs whose configured way touched what
 *               is off (the failure analysis's trace), each probed with
 *               pings in the simulation after every change: restored (when
 *               the first answered ping was sent, after t0), lost (the
 *               failure analysis finds no way at all, or an end is off),
 *               never (its way relies on a blackholed static route), or not
 *               measured (it did not work before the failure, its source
 *               can't send, or the horizon or budget ended first: no guess).
 *
 * Bounded and deterministic: the result depends on the model, the set (in
 * any order) and the options, never on the machine.
 */
import { Model } from '../../model/types';
import { failableRef, failureRefs, simulate } from '../failure';
import { connectedOf } from '../routing';
import { pathRefs, tracePath } from '../trace';
import { StaticRouteVerdict, verdictRouteText } from '../static-route';
import { Simulation } from './simulation';
import type { SimEvent } from './types';
import type { Test } from './transport';

export interface FailoverOptions {
  /** simulated time the network settles before the set goes off (ms; default 120 s) */
  settleMs?: number;
  /** simulated time after t0 at most (ms; default 300 s) */
  horizonMs?: number;
  /** the network counts as settled once nothing changed for this long after the last path came back (ms; default 45 s) */
  quietMs?: number;
  /** at most this many affected paths are probed (default 24; the rest are counted as omitted) */
  maxPairs?: number;
  /** at most this many engine steps after t0 (default 400 000): the work budget */
  maxSteps?: number;
}

export interface FailoverRow {
  /** "OSPF adjacency down", "Port down (loss of signal)", "Static route withdrawn" … */
  mechanism: string;
  /** "r1 → r2", "sw1:p2", "r1 10.9.0.0/16 via 10.0.0.2" */
  where: string;
  /** the timer behind it, as the simulation names it ("40 s (4 × ospf hello, default …)"), or '' */
  timer: string;
  /** ms after t0 the network noticed (null: it did not) */
  detectMs: number | null;
  /** ms after t0 the device's routing followed (null: no change of routes seen) */
  switchMs: number | null;
  /** traffic lost until someone fixes it (a blackholed static route) */
  never?: true;
  why: string;
}

export type PathState = 'restored' | 'lost' | 'never' | 'not-measured';

export interface FailoverPath {
  from: string;
  to: string;
  /** ms after t0 the path worked again (restored only) */
  restoredMs: number | null;
  state: PathState;
  why: string;
}

export interface FailoverTimeline {
  /** the refs switched off (existing devices and cables, sorted) */
  off: string[];
  rows: FailoverRow[];
  paths: FailoverPath[];
  /** affected paths beyond maxPairs, not probed */
  omittedPaths: number;
  /** simulated ms after t0 the run ended, and why */
  endMs: number;
  cut: 'settled' | 'horizon' | 'budget';
  steps: number;
  /** the options used */
  settleMs: number;
  horizonMs: number;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
/** pings of one path in flight at once at most */
const MAX_IN_FLIGHT = 32;
const FHRP = ['vrrp', 'hsrp', 'glbp', 'carp'];
/**
 * The protocols whose sessions and states notice a failure (routing, detection, bundles, redundancy, spanning tree,
 * tunnels' keepalives, HA): their state lines are the network reacting. Applications' and tests' lines are traffic.
 */
const CONTROL = new Set(['ospf', 'ospfv3', 'bgp', 'bfd', 'isis', 'eigrp', 'rip', 'ripng', 'ldp', 'pim', 'lacp', 'mlag', 'stp', 'rstp', 'mstp', 'ike', 'ipsec', 'wireguard', 'ha-sync', 'ha', ...FHRP]);
/** a line that is the network changing: a cable or port, a control protocol's state, a router's routes recomputed */
const isChange = (e: SimEvent): boolean => e.kind === 'link' || (e.kind === 'state' && CONTROL.has(e.protocol)) || (e.kind === 'route' && e.what === 'routes recomputed');
/** a session's or adjacency's state that means it is gone (BGP falls back to Idle, the others to Down or Init) */
const DOWN_STATES = /^(Down|Idle|Init|Failed|AdminDown)$/;
const LABEL: { [p: string]: string } = { ospf: 'OSPF', ospfv3: 'OSPFv3', bgp: 'BGP', bfd: 'BFD', isis: 'IS-IS', eigrp: 'EIGRP', rip: 'RIP', lacp: 'LACP', mlag: 'MLAG', vrrp: 'VRRP', hsrp: 'HSRP', glbp: 'GLBP', carp: 'CARP', stp: 'STP', rstp: 'RSTP', mstp: 'MSTP', ldp: 'LDP', pim: 'PIM', ike: 'IKE', ipsec: 'IPsec' };
const label = (p: string): string => LABEL[p] || p.toUpperCase();

/**
 * The timer a log line names: "<timer> expired (<value>)" as the protocols log it — "dead interval: 40 s (4 × ospf
 * hello, default, RFC 2328 Appendix C.3)", "hold timer: 3 min, negotiated", "master down interval: 3.6 s" — or a
 * port's "loss of signal detected after 0 s (default)"; else ''.
 */
export function timerOf(detail: string): string {
  const x = detail.indexOf(' expired (');
  if (x > 0) {
    const open = detail.lastIndexOf('(', x);
    const name = detail.slice(open + 1, x).trim();
    // the value: up to the bracket that closes the one after "expired" (brackets inside it are kept)
    let depth = 0;
    let k = x + ' expired '.length;
    const start = k + 1;
    for (; k < detail.length; k++) {
      if (detail[k] === '(') depth++;
      else if (detail[k] === ')' && --depth === 0) break;
    }
    return `${name}: ${detail.slice(start, k)}`;
  }
  const m = /detected after (\d+(?:\.\d+)?\s?(?:ms|s|min))( \([^()]*\))?/.exec(detail);
  if (m) return `loss of signal: ${m[1]}${m[2] || ''}`;
  // no timer: the cause it names ("interface e1 went down", "BFD session down")
  const c = /\(([^()]{1,80})\)\s*$/.exec(detail);
  return c ? c[1] : '';
}

interface Way {
  ok: boolean;
  refs: Set<string>;
  devices: Set<string>;
  /** where its paths stop without reaching (the devices) */
  stops: Set<string>;
  /** the destination address the trace took (without its prefix length) */
  address: string;
}

function wayOf(model: Model, a: string, b: string, ctx?: ReturnType<typeof simulate>['ctx']): Way {
  const t = tracePath(model, { from: a, to: b }, ctx);
  const refs = new Set<string>();
  const devices = new Set<string>();
  const stops = new Set<string>();
  for (const p of t.paths) {
    pathRefs(p).forEach((r) => refs.add(r));
    for (const h of p.hops) devices.add(h.device);
    if (p.end.kind === 'stopped') stops.add(p.end.device);
  }
  const ok = !t.error && t.paths.length > 0 && t.paths.every((p) => p.end.kind === 'reached');
  return { ok, refs, devices, stops, address: t.dest ? t.dest.address.replace(/\/[0-9]+$/, '') : '' };
}

/** The failover timeline of switching off `refs` (devices and cables; anything else is ignored). */
export function failoverTimeline(model: Model, refs: string[], opts: FailoverOptions = {}): FailoverTimeline {
  const settleMs = opts.settleMs !== undefined ? opts.settleMs : 120000;
  const horizonMs = opts.horizonMs !== undefined ? opts.horizonMs : 300000;
  const quietMs = opts.quietMs !== undefined ? opts.quietMs : 45000;
  const maxPairs = opts.maxPairs !== undefined ? opts.maxPairs : 24;
  const maxSteps = opts.maxSteps !== undefined ? opts.maxSteps : 400000;
  const off = Array.from(new Set(refs.filter((r) => (r.indexOf('device:') === 0 || r.indexOf('link:') === 0) && failableRef(model, r)))).sort(cmp);
  const out: FailoverTimeline = { off, rows: [], paths: [], omittedPaths: 0, endMs: 0, cut: 'settled', steps: 0, settleMs, horizonMs };
  if (!off.length) return out;
  const offDevs = new Set(off.filter((r) => r.indexOf('device:') === 0).map((r) => r.slice(7)));

  // the paths to wait for: the failure analysis's ways that touch what is off (as the On / off view counts them)
  const res = simulate(model, off);
  const hit = new Set<string>();
  failureRefs(res).forEach((st, r) => {
    if (st === 'down' || r.indexOf('device:') !== 0) hit.add(r);
  });
  const devs = model.devices.filter((d) => connectedOf(model, d.id).length > 0).map((d) => d.id).sort(cmp);
  type Pending = { from: string; to: string; way: Way; target: string; expect: 'restored' | 'lost'; tests: Test[]; done: boolean; path: FailoverPath };
  const pend: Pending[] = [];
  let affected = 0;
  for (const a of devs) {
    for (const b of devs) {
      if (a === b) continue;
      const was = wayOf(model, a, b);
      if (!was.ok || !Array.from(was.refs).some((r) => hit.has(r))) continue;
      affected++;
      if (pend.length >= maxPairs) continue;
      const endOff = res.devices.get(a) === 'down' || res.devices.get(b) === 'down';
      // a ping needs the way back too: the path is expected back when both directions have a way after the failure
      const now = endOff ? null : wayOf(model, a, b, res.ctx);
      const back = endOff ? null : wayOf(model, b, a, res.ctx);
      const path: FailoverPath = { from: a, to: b, restoredMs: null, state: 'not-measured', why: '' };
      // (where either direction stops after the failure: a device keeping a blackholed route there makes it "never")
      const stops = new Set<string>();
      for (const w of [now, back]) if (w) w.stops.forEach((d) => stops.add(d));
      // (the address the way takes after the failure: a device's address on an interface that is down answers no ping)
      pend.push({ from: a, to: b, way: { ...was, stops }, target: now && now.ok && now.address ? now.address : was.address || b, expect: now && now.ok && back && back.ok ? 'restored' : 'lost', tests: [], done: false, path });
      if (endOff) {
        path.state = 'lost';
        path.why = `${res.devices.get(a) === 'down' ? a : b} is off or down with what is off`;
      }
    }
  }
  out.omittedPaths = affected - pend.length;

  // the simulation: settle, check the baseline, switch off at t0
  const sim = new Simulation(model);
  sim.runTo(Math.max(0, settleMs - 5000));
  const sources = new Map(sim.testSources().map((s) => [s.id, s]));
  for (const p of pend) {
    if (p.path.state === 'lost') {
      p.done = true;
      continue;
    }
    const src = sources.get(p.from);
    if (!src || !src.ok) {
      p.done = true;
      p.path.why = `${p.from} can't send in the simulation${src && src.reason ? ': ' + src.reason : ''}`;
      continue;
    }
    const t = sim.sendTest({ from: p.from, to: p.way.address || p.to, kind: 'icmp' });
    if (typeof t === 'string') {
      p.done = true;
      p.path.why = t;
    } else p.tests = [t];
  }
  sim.runTo(settleMs);
  for (const p of pend) {
    if (p.done || !p.tests.length) continue;
    const t = p.tests[0];
    if (!t.done || !t.ok) {
      p.done = true;
      p.path.why = `it did not work in the simulation before anything was off (${t.done ? t.result : 'no answer yet'})`;
    }
    p.tests = [];
  }
  const t0 = sim.now;
  const before = new Map(sim.staticRouteVerdicts().map((v) => [v.ref, v]));
  const lastSeq = (): number => {
    const log = sim.events();
    return log.length ? log[log.length - 1].seq : -1;
  };
  let seen = lastSeq();
  for (const r of off) {
    if (r.indexOf('device:') === 0) sim.powerOff(r.slice(7));
    else sim.fail(r);
  }

  // run: probe the waited paths after every change and once a second besides (pings in flight side by side: a lost one
  // times out only later, so it must not hold the next back)
  const events: SimEvent[] = [];
  let lastChange = t0;
  let lastProbe = -Infinity;
  let steps = 0;
  const waiting = (): Pending[] => pend.filter((p) => !p.done && p.expect === 'restored');
  const probeAll = (): void => {
    for (const p of pend) {
      if (p.done) continue;
      if (p.tests.length >= MAX_IN_FLIGHT) continue;
      const t = sim.sendTest({ from: p.from, to: p.target, kind: 'icmp' });
      if (typeof t !== 'string') p.tests.push(t);
    }
    lastProbe = sim.now;
  };
  // sessions still up at a device that is on, although their peer is off or their relation is down with what is off: their
  // timers have yet to run out (a BGP hold time is longer than any quiet spell), so the run goes on for them
  const stale = (): Array<{ protocol: string; device: string; peer: string; relation?: string }> =>
    sim.status().filter((r) => r.up && r.peer && CONTROL.has(r.protocol) && !offDevs.has(r.device) && (offDevs.has(r.peer) || (r.relation !== undefined && res.relations.get(r.relation) === 'down')));
  probeAll();
  for (;;) {
    // new log lines since the last step (the log keeps its last lines: by sequence number)
    const log = sim.events();
    let i = log.length;
    while (i > 0 && log[i - 1].seq > seen) i--;
    let changed = false;
    for (let k = i; k < log.length; k++) {
      const e = log[k];
      events.push(e);
      if (isChange(e) && !offDevs.has(e.device) && e.test === undefined) {
        changed = true;
        lastChange = e.t;
      }
    }
    seen = lastSeq();
    // answered pings: the earliest sent that was answered (the path worked when it left)
    for (const p of pend) {
      const ok = p.tests.filter((t) => t.done && t.ok);
      if (ok.length && !p.done) {
        p.done = true;
        p.path.state = 'restored';
        p.path.restoredMs = Math.max(0, Math.min(...ok.map((t) => t.started)) - t0);
        p.path.why = p.path.restoredMs === 0 ? 'it kept working' : `it worked again ${secs(p.path.restoredMs)} after the failure`;
      }
      p.tests = p.done ? [] : p.tests.filter((t) => !t.done);
    }
    if (changed || sim.now - lastProbe >= 1000) probeAll();
    const quiet = sim.now - lastChange >= quietMs;
    if (!waiting().length && quiet && !stale().length) {
      out.cut = 'settled';
      break;
    }
    if (sim.now - t0 >= horizonMs) {
      out.cut = 'horizon';
      break;
    }
    if (steps >= maxSteps) {
      out.cut = 'budget';
      break;
    }
    // the next moment something happens, but never past the next probe or the horizon
    sim.step(Math.max(1, Math.min(1000, t0 + horizonMs - sim.now)));
    steps++;
  }
  out.steps = steps;
  out.endMs = sim.now - t0;

  // the static routes: withdrawn (when its own interface went down) or blackholed (never)
  const after = sim.staticRouteVerdicts();
  const relevant = events.filter((e) => !offDevs.has(e.device) && e.test === undefined);
  const recompute = (dev: string, from: number): number | null => {
    for (const e of relevant) {
      if (e.t < from || e.kind !== 'route' || e.what !== 'routes recomputed') continue;
      const m = /^Routes recomputed at ([^(]*)/.exec(e.detail);
      const at = m ? m[1].split(',').map((x) => x.trim()) : [e.device];
      if (at.indexOf(dev) >= 0) return e.t - t0;
    }
    return null;
  };
  const blackholed: StaticRouteVerdict[] = [];
  for (const v of after) {
    const b = before.get(v.ref);
    if (!b || b.kind !== 'ok' || v.kind === 'ok' || offDevs.has(v.device)) continue;
    if (v.kind === 'blackholed') {
      blackholed.push(v);
      out.rows.push({ mechanism: 'Static route blackholed', where: verdictRouteText(v), timer: 'none: a static route has no tracking', detectMs: null, switchMs: null, never: true, why: v.why });
      continue;
    }
    const iface = b.iface;
    const down = relevant.find((e) => e.kind === 'link' && e.device === v.device && iface !== undefined && (e.what === iface + ' down' || e.what === iface + ' Down'));
    const detect = down ? down.t - t0 : null;
    out.rows.push({ mechanism: 'Static route withdrawn', where: verdictRouteText(v), timer: down ? timerOf(down.detail) || 'port down' : '', detectMs: detect, switchMs: detect !== null ? recompute(v.device, down ? down.t : t0) : null, why: v.why });
  }

  // detections in the log: carrier lost, sessions and adjacencies down, redundancy groups taking over
  const once = new Set<string>();
  for (const e of relevant) {
    let row: FailoverRow | null = null;
    if (e.kind === 'link' && e.state === 'down' && /lost carrier/.test(e.detail)) {
      row = { mechanism: 'Port down (loss of signal)', where: `${e.device}:${e.what.replace(/ down$/i, '')}`, timer: timerOf(e.detail), detectMs: e.t - t0, switchMs: recompute(e.device, e.t), why: e.detail };
    } else if (e.kind === 'state' && e.protocol === 'lacp' && /^(Detached|Defaulted|Expired)$/.test(e.state)) {
      const m = /^LACP (\S+) member (\S+)/.exec(e.detail);
      row = { mechanism: 'LACP member out', where: m ? `${m[1]} member ${m[2]}` : `${e.device} → ${e.peer}`, timer: timerOf(e.detail), detectMs: e.t - t0, switchMs: e.t - t0, why: e.detail };
    } else if (e.kind === 'state' && e.peer && DOWN_STATES.test(e.state)) {
      row = { mechanism: `${label(e.protocol)} ${e.protocol === 'bfd' || e.protocol === 'bgp' || e.protocol === 'ike' ? 'session' : 'adjacency'} down`, where: `${e.device} → ${e.peer}`, timer: timerOf(e.detail), detectMs: e.t - t0, switchMs: recompute(e.device, e.t), why: e.detail };
    } else if (e.kind === 'state' && FHRP.indexOf(e.protocol) >= 0 && /^(Master|Active)$/.test(e.state)) {
      row = { mechanism: `${label(e.protocol)} takeover`, where: e.device, timer: timerOf(e.detail), detectMs: e.t - t0, switchMs: e.t - t0, why: e.detail };
    }
    if (!row) continue;
    const key = row.mechanism + '|' + row.where;
    if (once.has(key)) continue;
    once.add(key);
    out.rows.push(row);
  }
  const at = (r: FailoverRow): number => (r.never ? Infinity : r.detectMs === null ? Infinity - 1 : r.detectMs);
  out.rows.sort((a, b) => at(a) - at(b) || cmp(a.mechanism, b.mechanism) || cmp(a.where, b.where));

  // sessions that should notice and had not when the run ended
  for (const r of stale()) {
    const key = `${label(r.protocol)} ${r.protocol === 'bfd' || r.protocol === 'bgp' || r.protocol === 'ike' ? 'session' : 'adjacency'} down|${r.device} → ${r.peer}`;
    if (once.has(key)) continue;
    once.add(key);
    out.rows.push({ mechanism: key.split('|')[0], where: `${r.device} → ${r.peer}`, timer: '', detectMs: null, switchMs: null, why: `not noticed within ${secs(out.endMs)} (${out.cut === 'budget' ? 'the work budget ended' : 'the horizon ended'})` });
  }
  out.rows.sort((a, b) => at(a) - at(b) || cmp(a.mechanism, b.mechanism) || cmp(a.where, b.where));

  // the paths: restored, or why not
  const bhDevs = new Set(blackholed.map((v) => v.device));
  for (const p of pend) {
    if (p.path.state !== 'not-measured' || p.path.why) continue;
    const relies = Array.from(p.way.stops).find((d) => bhDevs.has(d));
    if (relies !== undefined) {
      p.path.state = 'never';
      p.path.why = `${relies} keeps a blackholed static route (${blackholed.filter((v) => v.device === relies).map(verdictRouteText).join('; ')}): the traffic is lost until it is fixed`;
    } else if (p.expect === 'lost') {
      p.path.state = 'lost';
      p.path.why = 'no way is left in one direction or both (the failure analysis finds none)';
    } else p.path.why = out.cut === 'settled' ? 'it did not work again' : `not measured: the ${out.cut === 'horizon' ? `horizon of ${secs(horizonMs)}` : 'work budget'} ended first`;
  }
  out.paths = pend.map((p) => p.path);
  // whole milliseconds (the engine's times carry the cables' sub-millisecond delays)
  const r = (x: number | null): number | null => (x === null ? null : Math.round(x));
  for (const x of out.rows) {
    x.detectMs = r(x.detectMs);
    x.switchMs = r(x.switchMs);
  }
  for (const x of out.paths) x.restoredMs = r(x.restoredMs);
  out.endMs = Math.round(out.endMs);
  return out;
}

function secs(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(Math.round(ms / 100) / 10).toString()} s`;
}
