/**
 * The tables of the protocol simulation, shown on request: a device's ARP
 * and neighbour table, a switch's MAC table, a device's connections (its
 * open ports, TCP connections and tests waiting), a firewall's session
 * table, and the packet inspector (one frame, layer by layer). Each is a
 * small non-modal panel titled with what it shows ("ARP table ·
 * hq-rtr1"), several at once, each movable by its title bar (or its move
 * button and the arrow keys), with a close button, closed by Esc. The
 * timers in effect head a table (configured or default, and the timer
 * scale); the rows update with the simulated time. Proper table markup;
 * changes are announced politely, at most every few seconds. Opening a
 * table changes nothing in the simulation; the panels close when it ends.
 */
import { ArpRow, ConnRow, GridTable, Headers, MacRow, McDecision, SessionRow, TableTimer } from '../analysis/sim/types';
import { el } from './dom';
import { tcpFlagsLong, tcpFlagsText, tcpHeaderLen } from '../analysis/sim/simulation';

export type TableKind = 'arp' | 'mac' | 'conn' | 'fw' | 'packet' | 'igmp' | 'querier' | 'snoop' | 'members' | 'mroute' | 'dhcp' | 'pppoe' | 'dnscache' | 'dnszone' | 'mqtt' | 'mqttc' | 'ipv6' | 'ptp' | 'ntp';

export interface ConnData {
  rows: ConnRow[];
  /** what it listens on, and why ("listening tcp/443 (device)") */
  listening: string;
}

export interface FwData {
  rows: SessionRow[];
  timers: TableTimer[];
}

export interface PacketData {
  /** its frame's headers (none: illustrative data on a non-IP interconnect, which has no headers at all) */
  hdr?: Headers;
  /** illustrative data on a non-IP interconnect: what it is, in rows, and its notice (analysis/sim/opaque.ts) */
  opaque?: { title: string; label: string; rows: Array<[string, string]>; notice: string };
  /** when it was on its way, and where ("t = 3.4 s, on cable l2 (r1 → fw1)") */
  where: string;
  /** Follow message: whether its conversation is followed, and the button's action */
  follow?: { on: boolean; act: () => void };
  /** the multicast forwarding decisions about this hop: the one that sent it, the one where it arrived */
  forwarding?: Array<{ title: string; d: McDecision }>;
  /** what the simulation does of its protocol (its support statement), for the Fidelity section */
  support?: { label: string; level: string; does: string; not?: string };
}

type AnyData = ArpData | MacData | ConnData | FwData | PacketData | GridTable;

const TITLES: { [k in TableKind]: string } = { arp: 'ARP table', mac: 'MAC table', conn: 'Connections', fw: 'Sessions', packet: 'Packet', igmp: 'IGMP / MLD groups', querier: 'Querier election', snoop: 'IGMP / MLD snooping', members: 'Group memberships', mroute: 'Multicast routes', dhcp: 'DHCP leases', pppoe: 'PPPoE sessions', dnscache: 'DNS cache', dnszone: 'DNS zone', mqtt: 'MQTT sessions', mqttc: 'MQTT clients', ipv6: 'IPv6 configuration', ptp: 'PTP clock', ntp: 'NTP status' };

export interface ArpData {
  v4: ArpRow[];
  v6: ArpRow[];
  timers: TableTimer[];
  scale: number;
}

export interface MacData {
  rows: MacRow[];
  timers: TableTimer[];
  scale: number;
}

interface Panel {
  kind: TableKind;
  dev: string;
  box: HTMLElement;
  body: HTMLElement;
  live: HTMLElement;
  lastCount: number;
  lastSaid: number;
  data: () => AnyData;
  back: Element | null;
  /** inside a box of the page (the simulation panel's Status side), not a panel of its own */
  inline?: boolean;
}

const STEP = 16;

/** Milliseconds as "4 s", "3 min 4 s", "4 h". */
export function duration(ms: number | null): string {
  if (ms === null) return '—';
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min${s % 60 ? ' ' + (s % 60) + ' s' : ''}`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h} h${m ? ' ' + m + ' min' : ''}`;
}

function timerText(t: TableTimer): string {
  return `${t.value} (${t.origin})`;
}

export class TablePanels {
  private panels: Panel[] = [];
  private inlineP: Panel | null = null;
  /** a panel was closed (× or Esc) */
  onClose: ((kind: TableKind) => void) | null = null;

  constructor(private doc: Document) {}

  /** The open tables (for tests): the panels, and the table shown in the simulation panel. */
  open(): Array<{ kind: TableKind; dev: string }> {
    const out = this.panels.map((p) => ({ kind: p.kind, dev: p.dev }));
    if (this.inlineP) out.push({ kind: this.inlineP.kind, dev: this.inlineP.dev });
    return out;
  }

  /** The table shown inside the simulation panel (null: none). */
  shownInline(): { kind: TableKind; dev: string } | null {
    return this.inlineP ? { kind: this.inlineP.kind, dev: this.inlineP.dev } : null;
  }

  /** A device's table inside a box of the page (the simulation panel's Status side), in place of what was there; it updates with the time. */
  inline(host: HTMLElement, kind: TableKind, dev: string, data: () => AnyData): void {
    while (host.firstChild) host.removeChild(host.firstChild);
    const body = el(this.doc, 'div', { class: 'st-body st-inline' });
    const live = el(this.doc, 'p', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
    host.appendChild(body);
    host.appendChild(live);
    this.inlineP = { kind, dev, box: host, body, live, lastCount: -1, lastSaid: 0, data, back: null, inline: true };
    this.render(this.inlineP);
  }

  /** The simulation panel shows something else. */
  dropInline(): void {
    this.inlineP = null;
  }

  /** Open a device's table beside a point (a device's box on screen), or bring it forward when it is open. */
  show(kind: TableKind, dev: string, near: { x: number; y: number; w: number; h: number } | null, data: () => AnyData): HTMLElement {
    const known = this.panels.find((p) => p.kind === kind && p.dev === dev);
    if (known) {
      if (kind === 'packet') known.data = data;
      // (opened again from elsewhere — another piece of evidence: closing it goes back there)
      const from = this.doc.activeElement;
      if (from && !known.box.contains(from)) known.back = from;
      this.render(known);
      (known.box.querySelector('.st-close') as HTMLElement).focus();
      return known.box;
    }
    const id = `st-${kind}-${this.panels.length}-${Math.floor(Math.random() * 1e6)}`;
    const title = `${TITLES[kind]} · ${dev}`;
    const close = el(this.doc, 'button', { type: 'button', class: 'st-close', 'aria-label': `Close the ${title}`, title: 'Close (Esc)' }, ['×']);
    const move = el(this.doc, 'button', { type: 'button', class: 'st-move', 'aria-label': `Move the ${title} (arrow keys)`, title: 'Move: drag the title, or the arrow keys here (Shift: faster)' }, ['⠿']);
    const head = el(this.doc, 'div', { class: 'st-head' }, [move, el(this.doc, 'h3', { id: id + '-t', class: 'st-title' }, [title]), close]);
    const body = el(this.doc, 'div', { class: 'st-body' });
    const live = el(this.doc, 'p', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
    const box = el(this.doc, 'section', { class: 'sim-table-panel', role: 'dialog', 'aria-labelledby': id + '-t', 'data-table': kind, 'data-device': dev }, [head, body, live]);
    this.doc.body.appendChild(box);
    const p: Panel = { kind, dev, box, body, live, lastCount: -1, lastSaid: 0, data, back: this.doc.activeElement };
    this.panels.push(p);
    this.render(p);
    this.place(p, near);
    close.addEventListener('click', () => this.close(p));
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.close(p);
      }
    });
    move.addEventListener('keydown', (e) => {
      const d: { [k: string]: [number, number] } = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      const v = d[e.key];
      if (!v) return;
      e.preventDefault();
      const s = e.shiftKey ? 4 * STEP : STEP;
      this.moveBy(p, v[0] * s, v[1] * s);
    });
    // drag by the title bar
    head.addEventListener('pointerdown', (e) => {
      if ((e.target as Element).closest('button')) return;
      const r = box.getBoundingClientRect();
      const ox = e.clientX - r.left;
      const oy = e.clientY - r.top;
      const mv = (ev: PointerEvent): void => this.moveTo(p, ev.clientX - ox, ev.clientY - oy);
      const up = (): void => {
        this.doc.removeEventListener('pointermove', mv);
        this.doc.removeEventListener('pointerup', up);
      };
      this.doc.addEventListener('pointermove', mv);
      this.doc.addEventListener('pointerup', up);
      e.preventDefault();
    });
    close.focus();
    return box;
  }

  private place(p: Panel, near: { x: number; y: number; w: number; h: number } | null): void {
    const win = this.doc.defaultView;
    const vw = win ? win.innerWidth : 1200;
    const w = Math.min(560, vw - 32);
    p.box.style.width = w + 'px';
    const n = this.panels.length - 1;
    let x: number;
    let y: number;
    if (near) {
      // beside the device, never on it: right of it, else left of it
      x = near.x + near.w + 12 <= vw - w - 8 ? near.x + near.w + 12 : Math.max(8, near.x - w - 12);
      y = near.y + n * 24;
    } else {
      x = vw - w - 24 - n * 24;
      y = 80 + n * 24;
    }
    this.moveTo(p, x, y);
  }

  private moveTo(p: Panel, x: number, y: number): void {
    const win = this.doc.defaultView;
    const vw = win ? win.innerWidth : 1200;
    const vh = win ? win.innerHeight : 800;
    const r = p.box.getBoundingClientRect();
    const w = r.width || 400;
    const h = Math.min(r.height || 200, vh - 16);
    // always wholly inside the browser window (it can be moved aside, never out)
    p.box.style.left = Math.round(Math.max(8, Math.min(vw - w - 8, x))) + 'px';
    p.box.style.top = Math.round(Math.max(8, Math.min(vh - h - 8, y))) + 'px';
  }

  private moveBy(p: Panel, dx: number, dy: number): void {
    const r = p.box.getBoundingClientRect();
    this.moveTo(p, r.left + dx, r.top + dy);
  }

  close(p: Panel): void {
    const i = this.panels.indexOf(p);
    if (i < 0) return;
    this.panels.splice(i, 1);
    if (p.box.parentNode) p.box.parentNode.removeChild(p.box);
    let back = p.back as HTMLElement | null;
    // (an evidence link drawn again meanwhile: the same link, found by what it names)
    const ref = back && back.getAttribute ? back.getAttribute('data-diag-ref') : null;
    if (back && !back.isConnected && ref) back = Array.prototype.find.call(this.doc.querySelectorAll('[data-diag-ref]'), (x: Element) => x.getAttribute('data-diag-ref') === ref) || null;
    if (back && back.isConnected && typeof back.focus === 'function') back.focus();
    if (this.onClose) this.onClose(p.kind);
  }

  /** The open panel of a kind (the packet inspector), or null. */
  panelOf(kind: TableKind): HTMLElement | null {
    const p = this.panels.find((x) => x.kind === kind);
    return p ? p.box : null;
  }

  closeKind(kind: TableKind, dev: string): boolean {
    const p = this.panels.find((x) => x.kind === kind && x.dev === dev);
    if (!p) return false;
    this.close(p);
    return true;
  }

  closeAll(): void {
    for (const p of this.panels.slice()) {
      this.panels.splice(this.panels.indexOf(p), 1);
      if (p.box.parentNode) p.box.parentNode.removeChild(p.box);
    }
    this.inlineP = null;
  }

  /** The rows again (with the simulated time); each panel stays inside the window as it grows. */
  update(): void {
    if (this.inlineP) {
      if (this.inlineP.box.isConnected) this.render(this.inlineP);
      else this.inlineP = null;
    }
    for (const p of this.panels) {
      if (p.kind !== 'packet') this.render(p);
      const r = p.box.getBoundingClientRect();
      this.moveTo(p, r.left, r.top);
    }
  }

  private render(p: Panel): void {
    const body = p.body;
    while (body.firstChild) body.removeChild(body.firstChild);
    if (p.kind === 'packet') {
      body.appendChild(this.packet(p.data() as PacketData));
      return;
    }
    if (p.kind === 'conn' || p.kind === 'fw') {
      const n = p.kind === 'conn' ? this.connPanel(p) : this.fwPanel(p);
      this.announce(p, n);
      return;
    }
    if (p.kind === 'igmp' || p.kind === 'querier' || p.kind === 'snoop' || p.kind === 'members' || p.kind === 'mroute' || p.kind === 'dhcp' || p.kind === 'pppoe' || p.kind === 'dnscache' || p.kind === 'dnszone' || p.kind === 'mqtt' || p.kind === 'mqttc' || p.kind === 'ipv6' || p.kind === 'ptp' || p.kind === 'ntp') {
      this.announce(p, this.gridPanel(p));
      return;
    }
    const d = p.data() as ArpData | MacData;
    const timers = el(this.doc, 'dl', { class: 'st-timers' });
    for (const t of d.timers) timers.appendChild(el(this.doc, 'div', {}, [el(this.doc, 'dt', {}, [t.label]), el(this.doc, 'dd', {}, [timerText(t)])]));
    timers.appendChild(el(this.doc, 'div', {}, [el(this.doc, 'dt', {}, ['Timer scale']), el(this.doc, 'dd', {}, [d.scale === 1 ? 'real time (1:1)' : `1:${d.scale} — the timers run ${d.scale} times faster in this simulation; the values above are unchanged`])]));
    body.appendChild(timers);
    let count = 0;
    if (p.kind === 'arp') {
      const a = d as ArpData;
      body.appendChild(this.arpTable(`ARP table (IPv4) of ${p.dev}`, a.v4, false));
      if (a.v6.length) body.appendChild(this.arpTable(`Neighbour table (IPv6) of ${p.dev}`, a.v6, true));
      count = a.v4.length + a.v6.length;
    } else {
      const m = d as MacData;
      body.appendChild(this.macTable(`MAC table of ${p.dev}`, m.rows));
      count = m.rows.length;
    }
    this.announce(p, count);
  }

  /** Announce changes politely, without flooding: the number of entries, at most every 5 s of real time. */
  private announce(p: Panel, count: number): void {
    const now = Date.now();
    if (count !== p.lastCount && now - p.lastSaid > 5000) {
      if (p.lastCount >= 0) p.live.textContent = `${TITLES[p.kind]} of ${p.dev}: ${count} entr${count === 1 ? 'y' : 'ies'}`;
      p.lastCount = count;
      p.lastSaid = now;
    }
  }

  private head(cols: string[]): HTMLElement {
    return el(this.doc, 'thead', {}, [el(this.doc, 'tr', {}, cols.map((h) => el(this.doc, 'th', { scope: 'col' }, [h])))]);
  }

  /** A device's connections: open ports, TCP connections with their state, tests waiting for an answer. */
  private connPanel(p: Panel): number {
    const d = p.data() as ConnData;
    p.body.appendChild(el(this.doc, 'p', { class: 'small' }, [d.listening]));
    const cols = ['Protocol', 'Local', 'Remote', 'State', 'For', 'Age', 'Timer'];
    const t = el(this.doc, 'table', { class: 'st-table' });
    t.appendChild(el(this.doc, 'caption', {}, [`Connections of ${p.dev}`]));
    t.appendChild(this.head(cols));
    const tb = el(this.doc, 'tbody');
    if (!d.rows.length) tb.appendChild(el(this.doc, 'tr', {}, [el(this.doc, 'td', { colspan: String(cols.length), class: 'muted' }, ['No open port and no connection.'])]));
    for (const r of d.rows) {
      tb.appendChild(
        el(this.doc, 'tr', { 'data-state': r.state, 'data-proto': r.proto }, [
          el(this.doc, 'td', {}, [r.proto.toUpperCase()]),
          el(this.doc, 'td', { class: 'mono' }, [r.local || '—']),
          el(this.doc, 'td', { class: 'mono' }, [r.remote]),
          el(this.doc, 'td', {}, [r.state]),
          el(this.doc, 'td', { class: 'small' }, [r.what]),
          el(this.doc, 'td', {}, [r.state === 'LISTEN' || r.state === 'open' ? '—' : duration(r.age)]),
          el(this.doc, 'td', {}, [duration(r.remaining)]),
        ]),
      );
    }
    t.appendChild(tb);
    p.body.appendChild(el(this.doc, 'div', { class: 'st-scroll' }, [t]));
    return d.rows.length;
  }

  /** A firewall's sessions, with its policy and timeouts in effect at the top. */
  private fwPanel(p: Panel): number {
    const d = p.data() as FwData;
    const timers = el(this.doc, 'dl', { class: 'st-timers' });
    for (const x of d.timers) timers.appendChild(el(this.doc, 'div', {}, [el(this.doc, 'dt', {}, [x.label]), el(this.doc, 'dd', {}, [timerText(x)])]));
    p.body.appendChild(timers);
    const cols = ['Protocol', 'Flow', 'State', 'Permitted by', 'Age', 'Expires in'];
    const t = el(this.doc, 'table', { class: 'st-table' });
    t.appendChild(el(this.doc, 'caption', {}, [`Session table of ${p.dev}`]));
    t.appendChild(this.head(cols));
    const tb = el(this.doc, 'tbody');
    if (!d.rows.length) tb.appendChild(el(this.doc, 'tr', {}, [el(this.doc, 'td', { colspan: String(cols.length), class: 'muted' }, ['No session: traffic a row permits opens one; a firewall whose policy is not evaluated keeps none.'])]));
    for (const r of d.rows) {
      tb.appendChild(
        el(this.doc, 'tr', { 'data-state': r.state }, [
          el(this.doc, 'td', {}, [r.proto === 'other' ? 'IP' : r.proto.toUpperCase()]),
          el(this.doc, 'td', { class: 'mono' }, [r.flow]),
          el(this.doc, 'td', {}, [r.state]),
          el(this.doc, 'td', {}, [r.rule]),
          el(this.doc, 'td', {}, [duration(r.age)]),
          el(this.doc, 'td', {}, [duration(r.remaining)]),
        ]),
      );
    }
    t.appendChild(tb);
    p.body.appendChild(el(this.doc, 'div', { class: 'st-scroll' }, [t]));
    return d.rows.length;
  }

  /** A multicast table: the timers in effect and its notes at the top, then the rows. */
  private gridPanel(p: Panel): number {
    const d = p.data() as GridTable;
    const timers = el(this.doc, 'dl', { class: 'st-timers' });
    for (const x of d.timers) timers.appendChild(el(this.doc, 'div', {}, [el(this.doc, 'dt', {}, [x.label]), el(this.doc, 'dd', {}, [timerText(x)])]));
    p.body.appendChild(timers);
    for (const n of d.notes) p.body.appendChild(el(this.doc, 'p', { class: 'small' }, [n]));
    const t = el(this.doc, 'table', { class: 'st-table' });
    t.appendChild(el(this.doc, 'caption', {}, [d.caption]));
    t.appendChild(this.head(d.cols));
    const tb = el(this.doc, 'tbody');
    if (!d.rows.length) tb.appendChild(el(this.doc, 'tr', {}, [el(this.doc, 'td', { colspan: String(d.cols.length), class: 'muted' }, [d.empty])]));
    for (const r of d.rows) tb.appendChild(el(this.doc, 'tr', { 'data-key': r[0] + '|' + r[1] }, r.map((c, i) => el(this.doc, 'td', { class: i < 2 ? 'mono' : '' }, [c]))));
    t.appendChild(tb);
    p.body.appendChild(el(this.doc, 'div', { class: 'st-scroll' }, [t]));
    return d.rows.length;
  }

  /** The packet inspector: a frame's headers, layer by layer. */
  private packet(d: PacketData): HTMLElement {
    const box = el(this.doc, 'div', { class: 'pi' });
    // illustrative data on a non-IP interconnect: no layers (no Ethernet, IP or transport header exists), its rows and the notice
    if (d.opaque || !d.hdr) {
      const o = d.opaque || { title: 'No headers', label: '', rows: [], notice: '' };
      box.appendChild(el(this.doc, 'p', { class: 'small' }, [`${o.label} — ${d.where}`]));
      const dl = el(this.doc, 'dl');
      for (const [k, v] of o.rows) dl.appendChild(el(this.doc, 'div', { style: 'display:contents' }, [el(this.doc, 'dt', {}, [k]), el(this.doc, 'dd', {}, [v])]));
      box.appendChild(el(this.doc, 'section', { class: 'pi-layer pi-opaque' }, [el(this.doc, 'h4', {}, [o.title]), dl]));
      if (o.notice) box.appendChild(el(this.doc, 'p', { class: 'pi-notice', role: 'note' }, [el(this.doc, 'span', { 'aria-hidden': 'true' }, ['ⓘ ']), o.notice]));
      return box;
    }
    const h = d.hdr;
    box.appendChild(el(this.doc, 'p', { class: 'small' }, [`${h.label} — ${h.cast}; ${d.where}`]));
    if (d.follow) {
      const fb = el(this.doc, 'button', { type: 'button', class: d.follow.on ? 'pi-follow' : 'primary pi-follow', 'aria-pressed': d.follow.on ? 'true' : 'false', id: 'pi-follow' }, [d.follow.on ? 'Stop following' : 'Follow message']);
      const act = d.follow.act;
      fb.addEventListener('click', () => act());
      box.appendChild(el(this.doc, 'p', { class: 'pi-tools' }, [fb, el(this.doc, 'span', { class: 'muted small' }, [' Its replies too; it alone sets the pace, with a trail.'])]));
    }
    // a multicast hop: what the device that sent it decided, and the one it arrived at (port by port, short reasons)
    for (const x of d.forwarding || []) {
      const sec = el(this.doc, 'section', { class: 'pi-layer pi-fwd', 'data-device': x.d.dev, 'data-layer': x.d.layer });
      sec.appendChild(el(this.doc, 'h4', {}, [x.title]));
      sec.appendChild(el(this.doc, 'p', { class: 'small' }, [x.d.text + '.']));
      sec.appendChild(el(this.doc, 'p', { class: 'small muted' }, [`${x.d.layer === 'l2' ? 'Layer 2 switching' : 'Layer 3 routing'} · ${x.d.mode} · group ${x.d.group} · in on ${x.d.ingress || '—'}`]));
      const ul = el(this.doc, 'ul', { class: 'pi-ports' });
      for (const p of x.d.ports) ul.appendChild(el(this.doc, 'li', { 'data-port': p.port, 'data-sent': p.sent ? 'yes' : 'no' }, [el(this.doc, 'span', { 'aria-hidden': 'true' }, [p.sent ? '→ ' : '✕ ']), el(this.doc, 'span', { class: 'mono' }, [p.port]), `: ${p.sent ? 'sent' : 'not sent'} — ${p.why}`]));
      sec.appendChild(ul);
      box.appendChild(sec);
    }
    const layer = (title: string, rows: Array<[string, string]>): void => {
      const dl = el(this.doc, 'dl');
      for (const [k, v] of rows) dl.appendChild(el(this.doc, 'div', { style: 'display:contents' }, [el(this.doc, 'dt', {}, [k]), el(this.doc, 'dd', { class: /MAC|address|Sender|Target|Source|Destination/.test(k) ? 'mono' : '' }, [v])]));
      box.appendChild(el(this.doc, 'section', { class: 'pi-layer' }, [el(this.doc, 'h4', {}, [title]), dl]));
    };
    layer('Layer 2 – Ethernet', [
      ['Source MAC', h.l2.src],
      ['Destination MAC', `${h.l2.dst} (${h.l2.dstNote})`],
      ['VLAN tag', h.l2.vlan === null ? 'none (untagged on this cable)' : `802.1Q, VLAN ${h.l2.vlan}`],
      ['EtherType', h.l2.ethertype],
      ['Frame size', `${h.l2.bytes} bytes`],
    ]);
    if (h.arp) layer('ARP', [['Operation', h.arp.op], ['Sender MAC', h.arp.senderMac], ['Sender IP address', h.arp.senderIp], ['Target MAC', h.arp.targetMac], ['Target IP address', h.arp.targetIp]]);
    h.l3.forEach((ip, i) => {
      const rows: Array<[string, string]> = [
        ['Source address', ip.src],
        ['Destination address', ip.dst],
        [ip.version === 4 ? 'TTL' : 'Hop limit', String(ip.ttl)],
        ['Protocol', ip.proto],
        ['Length', `${ip.len} bytes`],
      ];
      if (ip.version === 4) rows.splice(3, 0, ['Don’t Fragment', ip.df ? 'set' : 'not set']);
      if (ip.frag) rows.push(['Fragment', ip.frag]);
      if (ip.options) rows.push(['Options', ip.options]);
      if (ip.encap) rows.push(['Carries', `${ip.encap}, with the packet below inside`]);
      layer(`Layer 3 – IPv${ip.version}${h.l3.length > 1 ? (i === 0 ? ' (outer)' : i === h.l3.length - 1 ? ' (inner)' : ` (${i + 1})`) : ''}`, rows);
    });
    const l4 = h.l4;
    if (l4 && l4.igmp) {
      // IGMP (IP protocol 2) or MLD (ICMPv6)
      const f = l4.igmp;
      const rows: Array<[string, string]> = [['Message', f.type], ['Version', f.version]];
      if (f.group) rows.push(['Group', f.group]);
      if (f.maxResp !== undefined) rows.push(['Max response time', `${f.maxResp} s`]);
      if (f.sources && f.sources.length) rows.push(['Sources', f.sources.join(', ')]);
      if (f.records && f.records.length) rows.push(['Records', f.records.join('; ')]);
      if (l4.icmpType !== undefined) rows.push(['ICMPv6 type', String(l4.icmpType)]);
      layer(`Layer 3 – ${l4.proto === 'igmp' ? 'IGMP (2)' : 'MLD (ICMPv6)'}`, rows);
    } else if (l4) {
      const rows: Array<[string, string]> = [];
      if (l4.proto === 'icmp') {
        rows.push(['Type and code', `${l4.icmpType} / ${l4.icmpCode}${l4.icmpName ? ' — ' + l4.icmpName : ''}`]);
        if (l4.echoId !== undefined) rows.push(['Identifier, sequence', `${l4.echoId}, ${l4.echoSeq}`]);
        if (l4.mtu) rows.push(['Next-hop MTU', String(l4.mtu)]);
        if (l4.quote) rows.push(['Quoted header', `${l4.quote.src} → ${l4.quote.dst} ${l4.quote.proto.toUpperCase()}${l4.quote.sport !== undefined ? ' ' + l4.quote.sport + ' → ' + l4.quote.dport : ''}, TTL ${l4.quote.ttl}`]);
      } else if (l4.proto === 'other') rows.push(['IP protocol', String(l4.num)]);
      else {
        rows.push(['Source port', String(l4.sport)], ['Destination port', String(l4.dport)]);
        if (l4.proto === 'tcp') rows.push(['Flags', `${tcpFlagsText(l4.flags)} ${tcpFlagsLong(l4.flags)}`]);
        if (l4.seq !== undefined && l4.proto === 'tcp') rows.push(['Sequence, acknowledgement', `${l4.seq}${l4.ack !== undefined ? ', ' + l4.ack : ''}`]);
        if (l4.mss !== undefined) rows.push(['Options', `MSS ${l4.mss} (the largest segment its sender takes)`]);
        if (l4.proto === 'tcp') rows.push(['Header length', `${tcpHeaderLen(l4)} bytes${l4.mss !== undefined ? ' (20 and the MSS option, 4)' : ''}`]);
      }
      layer(`Layer 4 – ${l4.proto === 'icmp' ? (h.l3.length && h.l3[h.l3.length - 1].version === 6 ? 'ICMPv6' : 'ICMP') : l4.proto === 'other' ? 'protocol' : l4.proto.toUpperCase()}`, rows);
    }
    if (h.app) layer(h.app.title, h.app.rows);
    layer('Payload', [['Carries', h.payload]]);
    // why it was sent then: what caused it, what it waited for
    const why: Array<[string, string]> = [['Caused by', h.causedBy || 'its own timer or start (nothing it answers)']];
    why.push(['Waited for', h.waited && h.waited.length ? h.waited.join('; ') : 'nothing: sent at once']);
    layer('Timing', why);
    // which fields the simulation computed, which it leaves out, and what is only described
    const computed = ['addresses and MACs', 'the VLAN tag', h.l3.length ? (h.l3[0].version === 4 ? 'TTL, DF and fragments' : 'the hop limit and fragments') : '', l4 && l4.proto === 'icmp' ? 'the ICMP type, code and quoted header' : '', l4 && (l4.proto === 'tcp' || l4.proto === 'udp') ? 'the ports' : '', l4 && l4.proto === 'tcp' ? 'the TCP flags, sequence and acknowledgement numbers (the connection’s own state)' : '', 'the sizes'].filter((x) => x);
    const fid: Array<[string, string]> = [
      ['Computed', computed.join(', ') + ': what the simulation works with.'],
      ['Left out', 'checksums, IP identification and options, the TCP window and options: nothing in the simulation depends on them.'],
      ['Described', `the payload (${d.support ? d.support.label : h.protocol}) in words: its contents are the simulation’s own records, not the protocol’s field layout${d.support && d.support.not ? ` — not simulated: ${d.support.not.replace(/\.$/, '')}` : ''}.`],
    ];
    layer('Fidelity', fid);
    return box;
  }

  private arpTable(caption: string, rows: ArpRow[], v6: boolean): HTMLElement {
    const head = ['IP address', 'MAC address', 'Interface', 'VLAN', 'Type', 'State', 'Age', 'Expires in'];
    const t = el(this.doc, 'table', { class: 'st-table' });
    t.appendChild(el(this.doc, 'caption', {}, [caption]));
    t.appendChild(el(this.doc, 'thead', {}, [el(this.doc, 'tr', {}, head.map((h) => el(this.doc, 'th', { scope: 'col' }, [h])))]));
    const tb = el(this.doc, 'tbody');
    if (!rows.length) tb.appendChild(el(this.doc, 'tr', {}, [el(this.doc, 'td', { colspan: String(head.length), class: 'muted' }, [v6 ? 'No neighbours yet.' : 'Empty: nothing resolved yet.'])]));
    for (const r of rows) {
      tb.appendChild(
        el(this.doc, 'tr', { 'data-ip': r.ip, 'data-type': r.type }, [
          el(this.doc, 'td', { class: 'mono' }, [r.ip]),
          el(this.doc, 'td', { class: 'mono' }, [r.mac ? r.mac + (r.macSimulated ? ' (simulated)' : '') : '(incomplete)']),
          el(this.doc, 'td', {}, [r.iface]),
          el(this.doc, 'td', {}, [r.vlan ? String(r.vlan) : '—']),
          el(this.doc, 'td', {}, [r.type === 'virtual' ? 'virtual (VRRP …)' : r.type]),
          el(this.doc, 'td', {}, [r.state || '—']),
          el(this.doc, 'td', {}, [duration(r.age)]),
          el(this.doc, 'td', {}, [duration(r.remaining)]),
        ]),
      );
    }
    t.appendChild(tb);
    return el(this.doc, 'div', { class: 'st-scroll' }, [t]);
  }

  private macTable(caption: string, rows: MacRow[]): HTMLElement {
    const head = ['MAC address', 'VLAN', 'Port', 'Type', 'Age', 'Expires in'];
    const t = el(this.doc, 'table', { class: 'st-table' });
    t.appendChild(el(this.doc, 'caption', {}, [caption]));
    t.appendChild(el(this.doc, 'thead', {}, [el(this.doc, 'tr', {}, head.map((h) => el(this.doc, 'th', { scope: 'col' }, [h])))]));
    const tb = el(this.doc, 'tbody');
    if (!rows.length) tb.appendChild(el(this.doc, 'tr', {}, [el(this.doc, 'td', { colspan: String(head.length), class: 'muted' }, ['Empty: nothing learned yet.'])]));
    for (const r of rows) {
      tb.appendChild(
        el(this.doc, 'tr', { 'data-mac': r.mac, 'data-port': r.port, 'data-type': r.type }, [
          el(this.doc, 'td', { class: 'mono' }, [r.mac + (r.macSimulated ? ' (simulated)' : '')]),
          el(this.doc, 'td', {}, [r.vlan ? String(r.vlan) : 'untagged']),
          el(this.doc, 'td', {}, [r.port]),
          el(this.doc, 'td', {}, [r.type]),
          el(this.doc, 'td', {}, [r.type === 'static' ? '—' : duration(r.age)]),
          el(this.doc, 'td', {}, [duration(r.remaining)]),
        ]),
      );
    }
    t.appendChild(tb);
    return el(this.doc, 'div', { class: 'st-scroll' }, [t]);
  }
}
