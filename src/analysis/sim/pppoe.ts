/**
 * PPPoE access (RFC 2516; the model: model/pppoe.ts), both sides.
 *
 * A client discovers its access concentrator with broadcast frames (PADI, PADO) and opens a session (PADR, PADS); then
 * it logs in and is given its address, gateway and DNS servers. PPP's own negotiation (LCP, PAP or CHAP, IPCP) is one
 * request and one answer here, and the credentials are not checked. The address is a /32: no ARP runs over PPP, each
 * end knows the other by the session (Engine.pppNeighbor), and the concentrator has a route to each client.
 *
 * A session ends by a PADT (the server's session limit, a reconnect), by its interface going down, or when three LCP
 * echoes in a row stay unanswered. The client then starts over; its next address may be another one.
 */
import { IpAddr, parseAddress } from '../../model/ip';
import { cmpAddr } from '../../model/netservices';
import { PppoeServer, pppoeServer } from '../../model/pppoe';
import { deviceInterfaces } from '../../model/types';
import { addrBig, bigAddr, compareAddr, formatAddr } from '../ipmath';
import { L3Iface, Lease } from '../net';
import { durationText } from './params';
import { ProtocolSim } from './protocols';
import type { Frame } from './engine';
import { Msg } from './types';

const BROADCAST = 'ff:ff:ff:ff:ff:ff';
/** the wait for an answer to a PADI, doubled each time (RFC 2516 §5.1), and its longest */
const RETRY = 5000;
const RETRY_MAX = 60000;
/** unanswered PADIs after which a round counts as failed (the client goes on) */
const ROUND = 4;
/** the wait for an answer to a PADR or the login */
const STEP_WAIT = 5000;
/** the pause before a client whose session ended dials again */
const REDIAL = 1000;
/** LCP echoes: their interval, and how many may stay unanswered */
const ECHO = 30000;
const ECHO_MISSES = 3;

type State = 'INIT' | 'DISCOVERY' | 'REQUEST' | 'LOGIN' | 'UP';

interface Client {
  dev: string;
  iface: string;
  mac: string;
  state: State;
  attempt: number;
  /** bumped whenever its timers are replaced */
  gen: number;
  service?: string;
  /** the server's MAC address and name, and the session's id */
  peer?: string;
  server?: string;
  session?: number;
  /** echoes sent since the last answer */
  missed: number;
  /** the address of its last session (what a new one is compared with) */
  last?: string;
  since: number;
}

/** A session at the server. */
interface Session {
  id: number;
  dev: string;
  iface: string;
  mac: string;
  client: string;
  ip: IpAddr;
  since: number;
  heard: number;
}

interface Data {
  from: string;
  /** what the client asks for; the session it is about */
  service?: string;
  session?: number;
  ip?: string;
  gateway?: string;
  dns?: string[];
  reason?: string;
}

/** A PPPoE client's state, for the display. */
export interface PppoeClientStatus {
  state: State;
  attempt: number;
  server?: string;
  since: number;
}

/** A row of a server's session table. */
export interface PppoeSessionRow {
  session: number;
  client: string;
  mac: string;
  ip: string;
  since: number;
  /** when the server ends it (undefined: no limit) */
  ends?: number;
}

export class PppoeSim {
  private clients = new Map<string, Client>();
  private servers = new Map<string, PppoeServer>();
  private sessions: Session[] = [];
  /** the last address of each client at each server, by "server|MAC" */
  private lastIp = new Map<string, IpAddr>();
  private nextSession = 1;
  /** told when a round of discovery got no answer (Send tests waiting for the address fail and say why) */
  onFailed: ((dev: string, iface: string, why: string) => void) | null = null;

  constructor(private P: ProtocolSim) {
    for (const d of P.m.devices.slice().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
      const sd = P.sd(d.id);
      if (!sd) continue;
      const srv = pppoeServer(d);
      if (srv) this.servers.set(d.id, srv);
      for (const i of deviceInterfaces(d)) {
        const l3 = i.pppoe ? sd.l3.get(i.id) : undefined;
        if (i.pppoe && l3) this.clients.set(d.id + ':' + i.id, { dev: d.id, iface: i.id, mac: l3.mac, state: 'INIT', attempt: 0, gen: 0, service: i.pppoe.serviceName, missed: 0, since: 0 });
      }
    }
    if (!this.clients.size && !this.servers.size) return;
    P.handlers.set('pppoe', (dev, l3, msg, _pkt, frame) => {
      if (l3 && frame) this.receive(dev, l3, msg, frame);
    });
    P.ifaceHooks.push((dev, l3, up) => {
      const c = this.clients.get(dev + ':' + l3.id);
      if (c && up && c.state === 'INIT') this.dialSoon(c, 'its link is up', this.P.e.jitter(dev));
      if (c && !up) this.down(c, 'its link went down', false);
      if (!up) for (const s of this.sessions.filter((x) => x.dev === dev && x.iface === l3.id)) this.endSession(s, `${dev}:${l3.id} went down`, false);
    });
    P.bootHooks.push(() => {
      for (const c of this.clients.values()) if (this.P.e.isL3Up(c.dev, c.iface)) this.dialSoon(c, 'it starts', this.P.e.jitter(c.dev));
    });
  }

  clientStatus(dev: string, iface: string): PppoeClientStatus | null {
    const c = this.clients.get(dev + ':' + iface);
    return c ? { state: c.state, attempt: c.attempt, server: c.server, since: c.since } : null;
  }

  /** The sessions of a server (null: it is none). */
  sessionRows(dev: string): PppoeSessionRow[] | null {
    const srv = this.servers.get(dev);
    if (!srv) return null;
    return this.sessions
      .filter((s) => s.dev === dev)
      .sort((a, b) => cmpAddr(a.ip, b.ip))
      .map((s) => ({ session: s.id, client: s.client, mac: s.mac, ip: formatAddr(s.ip), since: s.since, ends: srv.limit !== undefined ? s.since + srv.limit : undefined }));
  }

  /** Reconnect now: the client ends its session and dials again (false: it has none). */
  reconnect(dev: string, iface: string): boolean {
    const c = this.clients.get(dev + ':' + iface);
    if (!c || c.state !== 'UP') return false;
    this.toPeer(c, 'PADT', `${dev}:${iface} ends its session ${c.session} (reconnect)`, { session: c.session, reason: 'the client reconnects' });
    this.down(c, 'it reconnects', true);
    return true;
  }

  // ------------------------------------------------------------ messages

  private msg(from: string, type: string, detail: string, d: Partial<Data>): Msg {
    return { protocol: 'pppoe', type, label: `PPPoE ${type}`, detail, data: { from, ...d } as { [k: string]: unknown } };
  }

  private send(dev: string, iface: string, dst: string, m: Msg): void {
    const sd = this.P.sd(dev);
    const l3 = sd ? sd.l3.get(iface) : undefined;
    if (!l3) return;
    this.P.e.note('message', 'pppoe', dev, '', m.type, '', m.detail, this.P.e.now, m);
    this.P.e.emit(dev, l3, { src: l3.mac, dst, msg: m, pdu: true });
  }

  private toPeer(c: Client, type: string, detail: string, d: Partial<Data>): void {
    if (c.peer) this.send(c.dev, c.iface, c.peer, this.msg(c.dev, type, detail, d));
  }

  private receive(dev: string, l3: L3Iface, msg: Msg, frame: Frame): void {
    const d = (msg.data || {}) as unknown as Data;
    const c = this.clients.get(dev + ':' + l3.id);
    if (c) this.clientIn(c, msg.type, d, frame.src);
    else {
      const srv = this.servers.get(dev);
      if (srv && srv.interfaces.indexOf(l3.id) >= 0) this.serverIn(dev, srv, l3, msg.type, d, frame.src);
    }
  }

  // ------------------------------------------------------------ the client

  private dialSoon(c: Client, why: string, wait: number): void {
    const gen = ++c.gen;
    c.state = 'INIT';
    c.attempt = 0;
    this.P.e.after(wait, () => {
      if (c.gen === gen && c.state === 'INIT') this.discover(c, why);
    });
  }

  private discover(c: Client, why: string): void {
    if (!this.P.e.deviceOn(c.dev) || !this.P.e.isL3Up(c.dev, c.iface)) {
      c.state = 'INIT';
      return;
    }
    c.state = 'DISCOVERY';
    c.attempt++;
    const gen = ++c.gen;
    this.send(c.dev, c.iface, BROADCAST, this.msg(c.dev, 'PADI', `PADI from ${c.dev}:${c.iface} (${c.mac}), broadcast: which access concentrator offers ${c.service ? `the service "${c.service}"` : 'a session'}? (${c.attempt === 1 ? why : 'attempt ' + c.attempt})`, { service: c.service }));
    const wait = Math.min(RETRY_MAX, RETRY * Math.pow(2, Math.min(c.attempt - 1, 10)));
    this.P.e.after(wait, () => {
      if (c.gen !== gen || c.state !== 'DISCOVERY') return;
      if (c.attempt % ROUND === 0) {
        const text = `no PADO after ${c.attempt} PADIs; it goes on asking`;
        this.P.e.note('state', 'pppoe', c.dev, '', 'no access concentrator', 'no session', `${c.dev}:${c.iface} has no PPPoE session: ${text}`);
        if (this.onFailed) this.onFailed(c.dev, c.iface, text);
      }
      this.discover(c, why);
    });
  }

  /** A step of the client that waits for its answer, or starts over. */
  private step(c: Client, state: State, what: string): void {
    c.state = state;
    const gen = ++c.gen;
    this.P.e.after(STEP_WAIT, () => {
      if (c.gen === gen && c.state === state) this.discover(c, `no answer to its ${what}`);
    });
  }

  private clientIn(c: Client, type: string, d: Data, src: string): void {
    if (type === 'PADO' && c.state === 'DISCOVERY') {
      c.peer = src;
      c.server = d.from;
      this.step(c, 'REQUEST', 'PADR');
      this.toPeer(c, 'PADR', `PADR from ${c.dev}:${c.iface} to ${d.from}: it asks for a session`, { service: c.service });
      return;
    }
    if (src !== c.peer) return;
    if (type === 'PADS' && c.state === 'REQUEST') {
      c.session = d.session;
      this.step(c, 'LOGIN', 'login');
      this.toPeer(c, 'Login', `${c.dev}:${c.iface} logs in on session ${d.session} (PPP: LCP, authentication, IPCP) and asks for an address`, { session: d.session });
      return;
    }
    if (d.session !== c.session) return;
    if (type === 'Address' && c.state === 'LOGIN' && d.ip && d.gateway) {
      this.bound(c, d);
      return;
    }
    if (type === 'Echo-Reply' && c.state === 'UP') {
      c.missed = 0;
      return;
    }
    if (type === 'PADT' && c.state !== 'INIT') this.down(c, d.reason || `${c.server} ended it`, true);
  }

  private bound(c: Client, d: Data): void {
    const l3 = (this.P.sd(c.dev).l3.get(c.iface)) as L3Iface;
    const ip = parseAddress(d.ip as string) as IpAddr;
    const gateway = parseAddress(d.gateway as string) as IpAddr;
    const now = this.P.e.now;
    c.state = 'UP';
    c.attempt = 0;
    c.missed = 0;
    c.since = now;
    const gen = ++c.gen;
    const dns = (d.dns || []).map((x) => parseAddress(x) as IpAddr);
    const l: Lease = { dev: c.dev, iface: c.iface, addr: { addr: ip, net: { version: 4, bytes: ip.bytes, prefix: 32 }, text: `${formatAddr(ip)}/32` }, vrf: l3.vrf, gateway, dns, server: gateway, kind: 'ppp', bound: now, expires: Infinity };
    const was = c.last;
    c.last = formatAddr(ip);
    this.P.e.note('state', 'pppoe', c.dev, c.server || '', 'Session up', 'up', `${c.dev}:${c.iface} has ${formatAddr(ip)} by PPPoE session ${c.session} with ${c.server}${was === undefined ? '' : was === c.last ? ' (the address it had before)' : ` (before: ${was})`}; gateway ${formatAddr(gateway)}${dns.length ? `; DNS ${dns.map(formatAddr).join(', ')}` : ''}`);
    this.P.e.pppNeighbor(c.dev, c.iface, gateway, c.peer as string);
    this.P.e.bindLease(l);
    this.echo(c, gen);
  }

  private echo(c: Client, gen: number): void {
    this.P.e.after(ECHO, () => {
      if (c.gen !== gen || c.state !== 'UP') return;
      if (c.missed >= ECHO_MISSES) {
        this.down(c, `${ECHO_MISSES} LCP echoes stayed unanswered`, true);
        return;
      }
      c.missed++;
      this.toPeer(c, 'Echo-Request', `LCP Echo-Request from ${c.dev}:${c.iface} on session ${c.session}`, { session: c.session });
      this.echo(c, gen);
    });
  }

  /** The client's session is over: its address goes, with the translations that used it. */
  private down(c: Client, why: string, redial: boolean): void {
    const had = this.P.e.leases.get(c.dev + ':' + c.iface);
    if (c.state === 'UP') this.P.e.note('state', 'pppoe', c.dev, c.server || '', 'Session ended', 'down', `The PPPoE session of ${c.dev}:${c.iface} with ${c.server} ended after ${durationText(this.P.e.now - c.since)} (${why})${had ? `: it has no address now, ${formatAddr(had.addr.addr)} is gone` : ''}`);
    c.gen++;
    c.state = 'INIT';
    c.attempt = 0;
    c.session = undefined;
    c.since = this.P.e.now;
    if (had) {
      if (had.gateway) this.P.e.pppNeighbor(c.dev, c.iface, had.gateway, null);
      this.P.e.dropLease(c.dev, c.iface, 'its PPPoE session ended');
      this.P.e.flushNat(c.dev, had.addr.addr);
    }
    if (redial) this.dialSoon(c, 'its session ended', REDIAL);
  }

  // ------------------------------------------------------------ the server

  private serverIn(dev: string, srv: PppoeServer, l3: L3Iface, type: string, d: Data, src: string): void {
    const reply = (t: string, detail: string, x: Partial<Data>): void => this.send(dev, l3.id, src, this.msg(dev, t, detail, x));
    const mine = this.sessions.find((s) => s.dev === dev && s.iface === l3.id && s.mac === src && (d.session === undefined || s.id === d.session));
    if (type === 'PADI') {
      if (srv.serviceName !== undefined && d.service && d.service !== srv.serviceName) {
        this.P.e.note('drop', 'pppoe', dev, d.from, 'PADI', '', `${dev} does not answer the PADI of ${d.from}: it asks for the service "${d.service}", ${dev} offers "${srv.serviceName}"`);
        return;
      }
      reply('PADO', `PADO from ${dev} to ${d.from}: it offers a session`, {});
    } else if (type === 'PADR') {
      // (a client that asks again has lost its session)
      if (mine) this.endSession(mine, `${d.from} asked for a new one`, false);
      const ip = this.pick(dev, srv, src);
      if (!ip) {
        this.P.e.note('drop', 'pppoe', dev, d.from, 'PADR', '', `${dev} gives ${d.from} no session: its pool (${formatAddr(srv.start)}-${formatAddr(srv.end)}) has no free address left`);
        return;
      }
      const now = this.P.e.now;
      const s: Session = { id: this.nextSession++, dev, iface: l3.id, mac: src, client: d.from, ip, since: now, heard: now };
      this.sessions.push(s);
      this.watch(s);
      reply('PADS', `PADS from ${dev} to ${d.from}: session ${s.id}`, { session: s.id });
    } else if (type === 'Login' && mine) {
      const now = this.P.e.now;
      mine.since = now;
      mine.heard = now;
      this.lastIp.set(dev + '|' + src, mine.ip);
      this.P.e.pppNeighbor(dev, l3.id, mine.ip, src);
      this.P.e.routingChanged();
      reply('Address', `${dev} accepts the login of ${d.from} (the credentials are not checked) and gives it ${formatAddr(mine.ip)}, gateway ${formatAddr(srv.gateway)}${srv.dns.length ? `, DNS ${srv.dns.map(formatAddr).join(', ')}` : ''}${srv.limit !== undefined ? `; it ends the session after ${durationText(srv.limit)}` : ''}`, { session: mine.id, ip: formatAddr(mine.ip), gateway: formatAddr(srv.gateway), dns: srv.dns.map(formatAddr) });
      const limit = srv.limit;
      if (limit !== undefined)
        this.P.e.after(limit, () => {
          if (this.sessions.indexOf(mine) >= 0) this.endSession(mine, `the session limit of ${durationText(limit)}`, true);
        });
    } else if (type === 'Echo-Request' && mine) {
      mine.heard = this.P.e.now;
      reply('Echo-Reply', `LCP Echo-Reply from ${dev} on session ${mine.id}`, { session: mine.id });
    } else if (type === 'PADT' && mine) this.endSession(mine, d.reason || `${d.from} ended it`, false);
    else if (type === 'Echo-Request' || type === 'Login') reply('PADT', `PADT from ${dev} to ${d.from}: it has no session ${d.session}`, { session: d.session, reason: `${dev} does not know the session` });
  }

  /** A client that is gone without a word: its session ends once no echo came for as long as the client itself would wait. */
  private watch(s: Session): void {
    const quiet = ECHO * (ECHO_MISSES + 1);
    this.P.e.after(quiet, () => {
      if (this.sessions.indexOf(s) < 0) return;
      if (this.P.e.now - s.heard >= quiet) this.endSession(s, `nothing heard from ${s.client} for ${durationText(quiet)}`, false);
      else this.watch(s);
    });
  }

  private endSession(s: Session, why: string, tell: boolean): void {
    const i = this.sessions.indexOf(s);
    if (i < 0) return;
    this.sessions.splice(i, 1);
    this.P.e.note('state', 'pppoe', s.dev, s.client, 'Session ended', 'down', `${s.dev} ends session ${s.id} of ${s.client} (${formatAddr(s.ip)}): ${why}`);
    if (tell && this.P.e.deviceOn(s.dev)) this.send(s.dev, s.iface, s.mac, this.msg(s.dev, 'PADT', `PADT from ${s.dev} to ${s.client}: session ${s.id} ends (${why})`, { session: s.id, reason: why }));
    this.P.e.pppNeighbor(s.dev, s.iface, s.ip, null);
    this.P.e.routingChanged();
  }

  /** A client's address: the next free one after its last (or its last, when the server keeps it), else any free one. */
  private pick(dev: string, srv: PppoeServer, mac: string): IpAddr | null {
    const used = this.sessions.filter((s) => s.dev === dev).map((s) => s.ip);
    const free = (a: IpAddr): boolean => !used.some((u) => compareAddr(u, a) === 0);
    const last = this.lastIp.get(dev + '|' + mac);
    if (last && !srv.renumber && free(last)) return last;
    const first = addrBig(srv.start);
    const size = addrBig(srv.end) - first + BigInt(1);
    let at = last ? addrBig(last) - first + BigInt(1) : BigInt(0);
    // (at most one more than the addresses in use has to be looked at, and the last one is kept for the end)
    for (let n = 0; n <= used.length + 1 && BigInt(n) < size; n++, at++) {
      const a = bigAddr(first + (at % size), 4);
      if (free(a) && !(last && compareAddr(a, last) === 0)) return a;
    }
    return last && free(last) ? last : null;
  }
}
