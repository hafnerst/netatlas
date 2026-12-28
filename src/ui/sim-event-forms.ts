/**
 * The forms of Network events besides Send network packets: Join multicast
 * group, Leave multicast group, Start multicast stream and Interface actions. Each chooses its own
 * device and interface (nothing is taken from the diagram's selection unless
 * asked: a device's menu fills in its device, nothing else), shows what
 * applies, and disables its button with a short reason until it can be
 * carried out. The checks are the simulation's own (`joinProblem`,
 * `streamProblem`, whether an interface is shut, cabled or flapping), so the
 * form can't promise what the operation then refuses.
 */
import { parseAddress } from '../model/ip';
import { isSsmGroup } from '../analysis/mac';
import { OpaqueSpec, Simulation, TestSource } from '../analysis/sim/simulation';
import { el } from './dom';
import { appProfile, appSummary } from '../model/applications';
import { ROLE_BADGE, ROLE_TEXT, initiates, sends, technologyText } from '../model/interconnect';

/** What the forms ask of the controller. */
export interface EventFormHost {
  sim(): Simulation;
  join(dev: string, iface: string, group: string, sources: string[]): string;
  leave(dev: string, iface: string, group: string): string;
  stream(dev: string, iface: string, group: string, port: number, intervalMs: number, size: number): string;
  shut(dev: string, iface: string): string;
  flap(dev: string, iface: string): string;
  /** the reverse actions: No shut (Bring interface up), Stop flapping */
  noShut(dev: string, iface: string): string;
  /** a PPPoE client's Reconnect */
  reconnect(dev: string, iface: string): string;
  stopFlap(dev: string, iface: string): string;
  /** a device's interfaces, labelled as Send network packets labels them, with whether each is cabled */
  interfacesOf(dev: string): Array<{ id: string; label: string; cabled: boolean }>;
  /** the flapping cycle as the Layer 1 parameters set it ("down 5 s, up 10 s, 3 cycles") */
  flapTimes(): string;
  /** Start application: a client application's messages (its event in Active events) */
  startApp(dev: string, app: string): string;
}

type Opt = { value: string; label: string; disabled?: boolean; title?: string };

/** Fill a select's options again when they changed, keeping what is chosen while it is offered. */
function fill(doc: Document, s: HTMLSelectElement, opts: Opt[]): void {
  const key = opts.map((o) => `${o.value}|${o.label}|${o.disabled ? 1 : 0}`).join('/');
  if (s.getAttribute('data-key') === key) return;
  s.setAttribute('data-key', key);
  const was = s.value;
  while (s.firstChild) s.removeChild(s.firstChild);
  for (const o of opts) {
    const e = el(doc, 'option', { value: o.value, title: o.title || null }, [o.label]) as HTMLOptionElement;
    if (o.disabled) e.disabled = true;
    s.appendChild(e);
  }
  s.value = opts.some((o) => o.value === was) ? was : '';
}

/** A grid of label and control rows, as Send network packets has. */
function grid(doc: Document, rows: Array<[string, string, HTMLElement]>): HTMLElement {
  const g = el(doc, 'div', { class: 'sim-test-form' });
  for (const [id, label, control] of rows) {
    const l = el(doc, 'label', { for: id, 'data-row': id }, [label]);
    control.setAttribute('data-row', id);
    g.appendChild(l);
    g.appendChild(control);
  }
  return g;
}

function show(root: HTMLElement, id: string, on: boolean): void {
  for (const e of Array.from(root.querySelectorAll(`[data-row="${id}"]`))) (e as HTMLElement).hidden = !on;
}

/** The hosts that can join a group or send a stream: an IP stack, an address, not a router (a router joins by PIM). */
function hostOptions(sim: Simulation): Opt[] {
  return [{ value: '', label: 'Select…' }].concat(
    sim.testSources().map((x: TestSource) => {
      const sd = sim.simDevice(x.id);
      const why = !x.ok ? x.short : sd && sd.routes ? 'A router (joins by PIM)' : '';
      return { value: x.id, label: why ? `${x.id} — ${why}` : x.id, disabled: !!why, title: x.ok ? undefined : x.reason } as Opt;
    }),
  );
}

/** A host's interfaces with an address now (a DHCP client's without its lease: disabled). */
function hostIfaces(sim: Simulation, dev: string): Opt[] {
  const src = sim.testSources().find((x) => x.id === dev);
  if (!src) return [];
  return src.ifaces.map((i) => ({ value: i.id, label: i.label, disabled: !i.ready, title: i.status }));
}

/** A device and its interface: the device first, then one of its interfaces (one: chosen and shown). */
class Target {
  readonly dev: HTMLSelectElement;
  readonly iface: HTMLSelectElement;
  constructor(
    private doc: Document,
    id: string,
  ) {
    this.dev = el(doc, 'select', { id: id + '-dev' }) as HTMLSelectElement;
    this.iface = el(doc, 'select', { id: id + '-if' }) as HTMLSelectElement;
    this.dev.addEventListener('change', () => {
      this.iface.value = '';
      this.iface.removeAttribute('data-key');
    });
  }

  sync(devs: Opt[], ifaces: (dev: string) => Opt[]): void {
    fill(this.doc, this.dev, devs);
    const ifs = this.dev.value ? ifaces(this.dev.value) : [];
    const ok = ifs.filter((o) => !o.disabled);
    fill(this.doc, this.iface, (ok.length === 1 ? [] : [{ value: '', label: ifs.length ? 'Select…' : this.dev.value ? 'No interfaces' : 'Choose a device first' }]).concat(ifs));
    if (ok.length === 1 && this.iface.value !== ok[0].value) this.iface.value = ok[0].value;
    this.iface.disabled = !this.dev.value || !ifs.length;
  }

  /** A device chosen in the diagram's menu: it, and its interface chosen anew. */
  set(dev: string): void {
    if (this.dev.value === dev) return;
    this.dev.value = dev;
    this.iface.value = '';
    this.iface.removeAttribute('data-key');
  }
}

/** A button with what blocks it said under it (its accessible description) and the result of the last one. */
function footer(doc: Document, id: string, buttons: HTMLButtonElement[]): { el: HTMLElement; need: HTMLElement; msg: HTMLElement } {
  const need = el(doc, 'p', { id: id + '-need', class: 'small muted sim-t-note' });
  const msg = el(doc, 'p', { id: id + '-msg', class: 'small', role: 'status' });
  for (const b of buttons) b.setAttribute('aria-describedby', id + '-need');
  return { el: el(doc, 'div', {}, [el(doc, 'div', { class: 'sp-row' }, buttons), need, msg]), need, msg };
}

function setNeed(need: HTMLElement, buttons: HTMLButtonElement[], why: string | null): void {
  if (need.textContent !== (why || '')) need.textContent = why || '';
  for (const b of buttons) b.disabled = !!why;
}

/** Join multicast group: a host's interface joins a group (and, for a source-specific group, its sources). */
export class JoinForm {
  readonly el: HTMLElement;
  private t: Target;
  private group: HTMLInputElement;
  private sources: HTMLInputElement;
  private btn: HTMLButtonElement;
  private f: { el: HTMLElement; need: HTMLElement; msg: HTMLElement };

  constructor(
    doc: Document,
    private host: EventFormHost,
  ) {
    this.t = new Target(doc, 'sim-j');
    this.group = el(doc, 'input', { type: 'text', id: 'sim-j-group', autocomplete: 'off', spellcheck: 'false', placeholder: 'e.g. 239.1.1.1 or ff15::1' }) as HTMLInputElement;
    this.sources = el(doc, 'input', { type: 'text', id: 'sim-j-src', autocomplete: 'off', spellcheck: 'false', placeholder: 'e.g. 10.30.0.30' }) as HTMLInputElement;
    this.btn = el(doc, 'button', { type: 'button', id: 'sim-j-go', class: 'sp-primary' }, ['Join group']) as HTMLButtonElement;
    this.f = footer(doc, 'sim-j', [this.btn]);
    this.el = el(doc, 'div', { class: 'sim-ev-form' }, [grid(doc, [['sim-j-dev', 'Device', this.t.dev], ['sim-j-if', 'Interface', this.t.iface], ['sim-j-group', 'Group', this.group], ['sim-j-src', 'Sources', this.sources]]), this.f.el]);
    for (const e of [this.t.dev, this.t.iface]) e.addEventListener('change', () => this.sync());
    for (const e of [this.group, this.sources]) e.addEventListener('input', () => this.sync());
    this.group.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') this.btn.click();
    });
    this.btn.addEventListener('click', () => {
      this.sync();
      if (this.btn.disabled) return;
      this.f.msg.textContent = this.host.join(this.t.dev.value, this.t.iface.value, this.group.value.trim(), this.srcList());
      this.sync();
    });
    this.sync();
  }

  private ssm(): boolean {
    const g = parseAddress(this.group.value.trim());
    return !!g && isSsmGroup(g);
  }

  private srcList(): string[] {
    return this.ssm() ? this.sources.value.split(/[,\s]+/).filter((x) => x) : [];
  }

  sync(): void {
    const sim = this.host.sim();
    this.t.sync(hostOptions(sim), (d) => hostIfaces(sim, d));
    // sources only for a source-specific group (232.0.0.0/8, ff3x::/32); emptied otherwise
    const ssm = this.ssm();
    if (!ssm && this.sources.value) this.sources.value = '';
    show(this.el, 'sim-j-src', ssm);
    const why = !this.t.dev.value ? 'Choose a host.' : !this.t.iface.value ? 'Choose its interface.' : !this.group.value.trim() ? 'Enter the group.' : sim.joinProblem(this.t.dev.value, this.t.iface.value, this.group.value.trim(), this.srcList());
    setNeed(this.f.need, [this.btn], why ? why.replace(/\.?$/, '.') : null);
  }

  setDevice(dev: string): void {
    this.t.set(dev);
    this.sync();
  }

  focus(): void {
    (this.t.dev.value ? this.group : this.t.dev).focus();
  }
}

/**
 * Leave multicast group: a host's interface leaves one of its groups. The
 * groups offered are that interface's memberships now (IGMP or MLD by the
 * group's family), none chosen for you; a host without memberships is
 * listed with the reason. Its leave goes through the simulation like any
 * report; the event follows what the network had learned until it is gone.
 */
export class LeaveForm {
  readonly el: HTMLElement;
  private t: Target;
  private group: HTMLSelectElement;
  private ctx: HTMLElement;
  private btn: HTMLButtonElement;
  private f: { el: HTMLElement; need: HTMLElement; msg: HTMLElement };

  constructor(
    private doc: Document,
    private host: EventFormHost,
  ) {
    this.t = new Target(doc, 'sim-l');
    this.group = el(doc, 'select', { id: 'sim-l-group' }) as HTMLSelectElement;
    this.ctx = el(doc, 'p', { id: 'sim-l-ctx', class: 'small muted sim-t-note' });
    this.btn = el(doc, 'button', { type: 'button', id: 'sim-l-go', class: 'sp-primary' }, ['Leave group']) as HTMLButtonElement;
    this.f = footer(doc, 'sim-l', [this.btn]);
    this.el = el(doc, 'div', { class: 'sim-ev-form' }, [grid(doc, [['sim-l-dev', 'Device', this.t.dev], ['sim-l-if', 'Interface', this.t.iface], ['sim-l-group', 'Group', this.group]]), this.ctx, this.f.el]);
    for (const e of [this.t.dev, this.t.iface, this.group]) e.addEventListener('change', () => this.sync());
    this.btn.addEventListener('click', () => {
      this.sync();
      if (this.btn.disabled) return;
      this.f.msg.textContent = this.host.leave(this.t.dev.value, this.t.iface.value, this.group.value);
      this.sync();
    });
    this.sync();
  }

  sync(): void {
    const sim = this.host.sim();
    // the hosts with a membership now; the others listed with the reason
    const devs = hostOptions(sim).map((o) => (!o.value || o.disabled || sim.joinedGroups(o.value).length ? o : { ...o, label: `${o.value} — no membership`, disabled: true }));
    this.t.sync(devs, (d) => hostIfaces(sim, d).map((o) => (o.disabled || sim.joinedGroups(d).some((j) => j.iface === o.value) ? o : { ...o, label: `${o.label} — no membership`, disabled: true })));
    const groups = this.t.dev.value && this.t.iface.value ? sim.joinedGroups(this.t.dev.value).filter((j) => j.iface === this.t.iface.value) : [];
    fill(this.doc, this.group, [{ value: '', label: groups.length ? 'Select…' : this.t.iface.value ? 'No membership here' : 'Choose an interface first' }].concat(groups.map((j) => ({ value: j.group, label: `${j.group} (${(parseAddress(j.group) as { version: number }).version === 4 ? 'IGMP' : 'MLD'}${j.sources.length ? ', sources ' + j.sources.join(', ') : ''})` }))));
    this.group.disabled = !groups.length;
    const ctx = this.group.value ? sim.leaveContext(this.t.dev.value, this.t.iface.value, this.group.value) : '';
    if (this.ctx.textContent !== ctx) this.ctx.textContent = ctx;
    this.ctx.hidden = !ctx;
    const why = !this.t.dev.value ? 'Choose a host with a membership.' : !this.t.iface.value ? 'Choose its interface.' : !groups.length ? `${this.t.dev.value}:${this.t.iface.value} is no member of any group.` : !this.group.value ? 'Choose the group to leave.' : sim.leaveProblem(this.t.dev.value, this.t.iface.value, this.group.value);
    setNeed(this.f.need, [this.btn], why ? why.replace(/\.?$/, '.') : null);
  }

  setDevice(dev: string): void {
    this.t.set(dev);
    this.sync();
  }

  focus(): void {
    (this.t.dev.value ? this.group : this.t.dev).focus();
  }
}

/** Start multicast stream: a host sends UDP datagrams to a group every interval until Stop stream. */
export class StreamForm {
  readonly el: HTMLElement;
  private t: Target;
  private group: HTMLInputElement;
  private port: HTMLInputElement;
  private interval: HTMLInputElement;
  private size: HTMLInputElement;
  private btn: HTMLButtonElement;
  private f: { el: HTMLElement; need: HTMLElement; msg: HTMLElement };

  constructor(
    doc: Document,
    private host: EventFormHost,
  ) {
    this.t = new Target(doc, 'sim-s');
    this.group = el(doc, 'input', { type: 'text', id: 'sim-s-group', autocomplete: 'off', spellcheck: 'false', placeholder: 'e.g. 239.1.1.1' }) as HTMLInputElement;
    this.port = el(doc, 'input', { type: 'number', id: 'sim-s-port', min: '1', max: '65535', inputmode: 'numeric', placeholder: '1–65535' }) as HTMLInputElement;
    this.interval = el(doc, 'input', { type: 'number', id: 'sim-s-int', min: '0.1', max: '3600', step: '0.1', inputmode: 'decimal', value: '1' }) as HTMLInputElement;
    this.size = el(doc, 'input', { type: 'number', id: 'sim-s-size', min: '1', max: '65000', inputmode: 'numeric', value: '1316' }) as HTMLInputElement;
    this.btn = el(doc, 'button', { type: 'button', id: 'sim-s-go', class: 'sp-primary' }, ['Start stream']) as HTMLButtonElement;
    this.f = footer(doc, 'sim-s', [this.btn]);
    const unit = (i: HTMLElement, u: string): HTMLElement => el(doc, 'span', { class: 'pinput' }, [i, el(doc, 'span', { class: 'punit', 'aria-hidden': 'true' }, [u])]);
    this.interval.setAttribute('aria-label', 'Interval in seconds');
    this.size.setAttribute('aria-label', 'Datagram size in bytes');
    this.el = el(doc, 'div', { class: 'sim-ev-form' }, [
      grid(doc, [['sim-s-dev', 'Device', this.t.dev], ['sim-s-if', 'Interface', this.t.iface], ['sim-s-group', 'Group', this.group], ['sim-s-port', 'UDP port', this.port], ['sim-s-int', 'Interval', unit(this.interval, 's')], ['sim-s-size', 'Size', unit(this.size, 'bytes')]]),
      el(doc, 'p', { class: 'small muted sim-t-note' }, ['Sends datagrams until stopped; the members of the group receive them where multicast routing brings them.']),
      this.f.el,
    ]);
    for (const e of [this.t.dev, this.t.iface]) e.addEventListener('change', () => this.sync());
    for (const e of [this.group, this.port, this.interval, this.size]) e.addEventListener('input', () => this.sync());
    this.btn.addEventListener('click', () => {
      this.sync();
      if (this.btn.disabled) return;
      this.f.msg.textContent = this.host.stream(this.t.dev.value, this.t.iface.value, this.group.value.trim(), Number(this.port.value), Math.round(Number(this.interval.value) * 1000), Number(this.size.value));
      this.sync();
    });
    this.sync();
  }

  sync(): void {
    const sim = this.host.sim();
    this.t.sync(hostOptions(sim), (d) => hostIfaces(sim, d));
    const n = (e: HTMLInputElement): number => (e.value.trim() === '' ? NaN : Number(e.value));
    const port = n(this.port);
    const iv = n(this.interval);
    const size = n(this.size);
    const why = !this.t.dev.value
      ? 'Choose a host.'
      : !this.t.iface.value
        ? 'Choose its interface.'
        : !this.group.value.trim()
          ? 'Enter the group.'
          : sim.streamProblem(this.t.dev.value, this.t.iface.value, this.group.value.trim()) ||
            (this.port.value.trim() === '' ? 'Enter the UDP port.' : !(Number.isInteger(port) && port >= 1 && port <= 65535) ? 'The port is a whole number from 1 to 65535.' : !(iv >= 0.1 && iv <= 3600) ? 'The interval is 0.1 to 3600 s.' : !(Number.isInteger(size) && size >= 1 && size <= 65000) ? 'The size is a whole number from 1 to 65000 bytes.' : null);
    setNeed(this.f.need, [this.btn], why ? why.replace(/\.?$/, '.') : null);
  }

  setDevice(dev: string): void {
    this.t.set(dev);
    this.sync();
  }

  focus(): void {
    (this.t.dev.value ? this.group : this.t.dev).focus();
  }
}

/**
 * Start application: one of a device's client applications (a TCP or UDP
 * client, periodic messages, an MQTT client) runs as its profile says, its
 * messages to its peer as one event of Active events. The devices offered
 * are those with an application to start (the others listed disabled with
 * the reason); the application's summary says what it will do. Its
 * interval is real time, as a stream's is; nothing of its configuration is
 * changed here (that is the Edit tab's).
 */
export class AppForm {
  readonly el: HTMLElement;
  private dev: HTMLSelectElement;
  private app: HTMLSelectElement;
  private ctx: HTMLElement;
  private btn: HTMLButtonElement;
  private f: { el: HTMLElement; need: HTMLElement; msg: HTMLElement };

  constructor(
    private doc: Document,
    private host: EventFormHost,
  ) {
    this.dev = el(doc, 'select', { id: 'sim-a-dev' }) as HTMLSelectElement;
    this.app = el(doc, 'select', { id: 'sim-a-app' }) as HTMLSelectElement;
    this.ctx = el(doc, 'p', { id: 'sim-a-ctx', class: 'small muted sim-t-note' });
    this.btn = el(doc, 'button', { type: 'button', id: 'sim-a-go', class: 'sp-primary' }, ['Start application']) as HTMLButtonElement;
    this.f = footer(doc, 'sim-a', [this.btn]);
    this.app.setAttribute('aria-describedby', 'sim-a-ctx');
    this.el = el(doc, 'div', { class: 'sim-ev-form' }, [grid(doc, [['sim-a-dev', 'Device', this.dev], ['sim-a-app', 'Application', this.app]]), this.ctx, this.f.el]);
    this.dev.addEventListener('change', () => {
      this.app.value = '';
      this.app.removeAttribute('data-key');
      this.sync();
    });
    this.app.addEventListener('change', () => this.sync());
    this.btn.addEventListener('click', () => {
      this.sync();
      if (this.btn.disabled) return;
      this.f.msg.textContent = this.host.startApp(this.dev.value, this.app.value);
      this.sync();
    });
    this.sync();
  }

  sync(): void {
    const sim = this.host.sim();
    const devs: Opt[] = [{ value: '', label: 'Select…' }];
    for (const d of sim.model.devices.slice().sort((a, b) => (a.id < b.id ? -1 : 1))) {
      if (!d.applications || !d.applications.length) continue;
      const n = sim.startableApps(d.id).length;
      devs.push({ value: d.id, label: n ? d.id : `${d.id} — listeners only`, disabled: !n });
    }
    fill(this.doc, this.dev, devs);
    const apps = this.dev.value ? sim.startableApps(this.dev.value) : [];
    fill(this.doc, this.app, [{ value: '', label: apps.length ? 'Select…' : this.dev.value ? 'No application to start' : 'Choose a device first' }].concat(apps.map((a) => ({ value: a.id, label: appSummary(a) }))));
    if (apps.length === 1 && !this.app.value) this.app.value = apps[0].id;
    this.app.disabled = !apps.length;
    const a = this.app.value ? apps.find((x) => x.id === this.app.value) : undefined;
    const p = a ? appProfile(a.profile) : undefined;
    const ctx = a && p ? `${p.help}${a.interval ? ` Every ${a.interval / 1000} s of real time${a.count ? `, ${a.count} message${a.count === 1 ? '' : 's'}` : ', until stopped'}.` : p.id === 'mqtt_client' ? '' : ' One message.'}` : devs.length === 1 ? 'No device of the model has an application to start (Edit tab → Services → Applications).' : '';
    if (this.ctx.textContent !== ctx) this.ctx.textContent = ctx;
    this.ctx.hidden = !ctx;
    const why = !this.dev.value ? 'Choose a device with an application.' : !this.app.value ? 'Choose the application.' : sim.appProblem(this.dev.value, this.app.value);
    setNeed(this.f.need, [this.btn], why ? why.replace(/\.?$/, '.') : null);
  }

  setDevice(dev: string): void {
    if (this.dev.value !== dev) {
      this.dev.value = dev;
      this.app.value = '';
      this.app.removeAttribute('data-key');
    }
    this.sync();
  }

  focus(): void {
    (this.dev.value ? this.app : this.dev).focus();
  }
}

/**
 * Interface actions: Shut interface and Start flapping for a device's interface. The form follows the
 * chosen interface's state in the simulation, whatever changed it (these buttons, the diagram's menus,
 * Active events, a flap's own cycles): shut, its first button is Bring interface up; flapping, its second
 * is Stop flapping; the state is said in words with an icon, and the form is marked. An explicit shut
 * stops the interface's flapping first; a shut interface can't start flapping. Stop flapping ends the
 * flapping where it is: the cable is up again unless something else holds it down, which is the state
 * it had before it flapped when nothing else changed it.
 */
export class IfaceForm {
  readonly el: HTMLElement;
  private t: Target;
  private shutBtn: HTMLButtonElement;
  private flapBtn: HTMLButtonElement;
  /** Reconnect: shown for a PPPoE client's interface only */
  private pppBtn: HTMLButtonElement;
  private state: HTMLElement;
  private times: HTMLElement;
  private f: { el: HTMLElement; need: HTMLElement; msg: HTMLElement };
  /** the last press of each button (a second press right after it is not taken as the reverse action) */
  private pressed = new Map<HTMLButtonElement, number>();

  constructor(
    doc: Document,
    private host: EventFormHost,
  ) {
    this.t = new Target(doc, 'sim-i');
    this.shutBtn = el(doc, 'button', { type: 'button', id: 'sim-i-shut', class: 'sp-primary' }, ['Shut interface']) as HTMLButtonElement;
    this.flapBtn = el(doc, 'button', { type: 'button', id: 'sim-i-flap', class: 'sp-primary' }, ['Start flapping']) as HTMLButtonElement;
    this.state = el(doc, 'p', { id: 'sim-i-state', class: 'small sim-i-state' });
    this.times = el(doc, 'p', { id: 'sim-i-times', class: 'small muted sim-t-note' });
    this.pppBtn = el(doc, 'button', { type: 'button', id: 'sim-i-reconnect', class: 'sp-primary', hidden: '' }, ['Reconnect']) as HTMLButtonElement;
    this.f = footer(doc, 'sim-i', [this.shutBtn, this.flapBtn, this.pppBtn]);
    this.t.iface.setAttribute('aria-describedby', 'sim-i-state');
    this.el = el(doc, 'div', { class: 'sim-ev-form sim-i-form' }, [grid(doc, [['sim-i-dev', 'Device', this.t.dev], ['sim-i-if', 'Interface', this.t.iface]]), this.state, this.times, this.f.el]);
    for (const e of [this.t.dev, this.t.iface]) e.addEventListener('change', () => this.sync());
    this.shutBtn.addEventListener('click', () => this.press(this.shutBtn, () => (this.isShut() ? this.host.noShut(this.dev(), this.iface()) : this.host.shut(this.dev(), this.iface()))));
    this.flapBtn.addEventListener('click', () => this.press(this.flapBtn, () => (this.isFlapping() ? this.host.stopFlap(this.dev(), this.iface()) : this.host.flap(this.dev(), this.iface()))));
    this.pppBtn.addEventListener('click', () => this.press(this.pppBtn, () => this.host.reconnect(this.dev(), this.iface())));
    this.sync();
  }

  private dev(): string {
    return this.t.dev.value;
  }

  private iface(): string {
    return this.t.iface.value;
  }

  private isShut(): boolean {
    return !!this.dev() && !!this.iface() && this.host.sim().isShut(this.dev(), this.iface());
  }

  private isFlapping(): boolean {
    return !!this.dev() && !!this.iface() && !!this.host.sim().flapOf(`iface:${this.dev()}:${this.iface()}`);
  }

  /** A button pressed: its action once (a second press within half a second counts as the same press). */
  private press(b: HTMLButtonElement, act: () => string): void {
    const now = Date.now();
    const last = this.pressed.get(b);
    if (last !== undefined && now - last < 500) return;
    this.pressed.set(b, now);
    this.sync();
    if (b.disabled) return;
    this.f.msg.textContent = act();
    this.sync();
  }

  sync(): void {
    const sim = this.host.sim();
    const devs: Opt[] = [{ value: '', label: 'Select…' }].concat(sim.model.devices.slice().sort((a, b) => (a.id < b.id ? -1 : 1)).map((d) => ({ value: d.id, label: d.id })));
    const flapping = (dev: string, i: string): boolean => !!sim.flapOf(`iface:${dev}:${i}`);
    this.t.sync(devs, (d) => this.host.interfacesOf(d).map((i) => ({ value: i.id, label: i.label + (sim.isShut(d, i.id) ? ' (shut)' : i.cabled && flapping(d, i.id) ? ' (flapping)' : '') })));
    const dev = this.dev();
    const i = this.iface();
    const info = dev && i ? this.host.interfacesOf(dev).find((x) => x.id === i) : undefined;
    const t = `Flapping: ${this.host.flapTimes()} (the Layer 1 parameters of the setup).`;
    if (this.times.textContent !== t) this.times.textContent = t;
    const shut = this.isShut();
    const flap = this.isFlapping();
    // the buttons say what they will do to this interface now
    const sl = shut ? 'Bring interface up' : 'Shut interface';
    const fl = flap ? 'Stop flapping' : 'Start flapping';
    if (this.shutBtn.textContent !== sl) this.shutBtn.textContent = sl;
    if (this.flapBtn.textContent !== fl) this.flapBtn.textContent = fl;
    this.shutBtn.setAttribute('data-op', shut ? 'noshut' : 'shut');
    this.flapBtn.setAttribute('data-op', flap ? 'stop' : 'start');
    const ppp = dev && i ? sim.pppoeStatus(dev, i) : null;
    this.pppBtn.hidden = !ppp;
    this.pppBtn.disabled = !ppp || ppp.state !== 'UP';
    // its state, marked (an icon and words, not the colour alone): administrative and in operation apart
    let text = '';
    let mark = '';
    if (dev && i) {
      const st = sim.portStatus(dev, i);
      const oper = st.oper === 'up' ? 'link up' : st.oper === 'no cable' ? 'no cable' : st.oper === 'negotiating' ? 'link coming up' : `link down${st.why && st.why !== 'shut' ? ` (${st.why})` : ''}`;
      if (shut) {
        mark = 'shut';
        text = `⏻ Shut: administratively down · ${oper}`;
      } else if (flap) {
        const fo = sim.flapOf(`iface:${dev}:${i}`);
        const n = sim.params.num('flap-cycles');
        mark = 'flapping';
        text = `↯ Flapping: ${fo && fo.down ? 'down' : 'up'} now, cycle ${fo ? fo.done + (fo.down ? 1 : 0) : 0}${n ? ' of ' + n : ''} · administratively up`;
      } else text = `Administratively up · ${oper}`;
      if (ppp) text += ` · ${ppp.state === 'UP' ? `PPPoE session with ${ppp.server || '?'}` : 'no PPPoE session, dialling in'}`;
    }
    if (this.state.textContent !== text) this.state.textContent = text;
    if (mark) this.el.setAttribute('data-state', mark);
    else this.el.removeAttribute('data-state');
    const base = !dev ? 'Choose a device.' : !i ? 'Choose its interface.' : null;
    const flapWhy = base || (flap ? null : shut ? `${dev}:${i} is shut: bring it up first.` : !info || !info.cabled ? `${dev}:${i} has no cable to flap.` : null);
    this.shutBtn.disabled = !!base;
    this.flapBtn.disabled = !!flapWhy;
    // the reason for what is disabled, or what a press will also do
    const why = base || flapWhy || (flap ? 'Shut interface stops the flapping first.' : null);
    if (this.f.need.textContent !== (why || '')) this.f.need.textContent = why || '';
  }

  setTarget(dev: string, iface?: string): void {
    this.t.set(dev);
    this.sync();
    if (iface) {
      this.t.iface.value = iface;
      this.sync();
    }
  }

  focus(): void {
    (this.t.dev.value ? this.t.iface : this.t.dev).focus();
  }
}

/**
 * Send illustrative data: abstract data along the non-IP data interconnects (never a signal or power line)
 * (analysis/sim/opaque.ts) — an interconnect, the attachment that initiates
 * it, where the data comes from and where it goes (another port, or every
 * port of the interconnect that receives), Count, Interval and a size. The
 * button says why it can't send, from the simulation's own rules (roles,
 * data directions, explicit transit). One direction: no reply is made.
 */
export class OpaqueForm {
  readonly el: HTMLElement;
  private ic: HTMLSelectElement;
  private init: HTMLSelectElement;
  private from: HTMLSelectElement;
  private to: HTMLSelectElement;
  private count: HTMLInputElement;
  private interval: HTMLInputElement;
  private size: HTMLInputElement;
  private btn: HTMLButtonElement;
  private f: { el: HTMLElement; need: HTMLElement; msg: HTMLElement };

  constructor(
    private doc: Document,
    private host: { sim(): Simulation; send(spec: OpaqueSpec): string },
  ) {
    this.ic = el(doc, 'select', { id: 'sim-o-ic' }) as HTMLSelectElement;
    this.init = el(doc, 'select', { id: 'sim-o-init' }) as HTMLSelectElement;
    this.from = el(doc, 'select', { id: 'sim-o-from' }) as HTMLSelectElement;
    this.to = el(doc, 'select', { id: 'sim-o-to' }) as HTMLSelectElement;
    this.count = el(doc, 'input', { id: 'sim-o-count', type: 'number', min: '1', max: '100', value: '1' }) as HTMLInputElement;
    this.interval = el(doc, 'input', { id: 'sim-o-interval', type: 'number', min: '0', step: '0.1', value: '1' }) as HTMLInputElement;
    this.size = el(doc, 'input', { id: 'sim-o-size', type: 'number', min: '1', value: '64' }) as HTMLInputElement;
    this.btn = el(doc, 'button', { type: 'button', id: 'sim-o-send', class: 'sp-primary' }, ['Send illustrative data']) as HTMLButtonElement;
    this.f = footer(doc, 'sim-o', [this.btn]);
    const note = el(doc, 'p', { class: 'small muted sim-t-note', role: 'note' }, ['Illustrative traffic — protocol behaviour not simulated (no enumeration, addressing, arbitration or acknowledgment). One direction: nothing replies.']);
    this.el = el(doc, 'div', { class: 'sim-ev-form sim-o-form' }, [
      grid(doc, [
        ['sim-o-ic', 'Interconnect', this.ic],
        ['sim-o-init', 'Initiated by', this.init],
        ['sim-o-from', 'Data from', this.from],
        ['sim-o-to', 'Data to', this.to],
        ['sim-o-count', 'Count', this.count],
        ['sim-o-interval', 'Interval (s)', this.interval],
        ['sim-o-size', 'Size (bytes, illustrative)', this.size],
      ]),
      note,
      this.f.el,
    ]);
    this.ic.addEventListener('change', () => {
      for (const s of [this.init, this.from, this.to]) {
        s.value = '';
        s.removeAttribute('data-key');
      }
      this.sync();
    });
    for (const e of [this.init, this.from, this.to, this.count, this.interval, this.size]) e.addEventListener('change', () => this.sync());
    this.btn.addEventListener('click', () => {
      this.sync();
      if (this.btn.disabled) return;
      this.f.msg.textContent = this.host.send(this.spec());
      this.sync();
    });
    this.sync();
  }

  private spec(): OpaqueSpec {
    const sim = this.host.sim();
    const ic = sim.model.index.interconnects.get(this.ic.value);
    const every = this.to.value === '*' && !!ic;
    const to = every && ic ? ic.endpoints.filter((e) => e.data !== 'send' && `${e.device}:${e.port}` !== this.from.value).map((e) => `${e.device}:${e.port}`) : this.to.value ? [this.to.value] : [];
    return { initiator: this.init.value, from: this.from.value, to, count: Math.max(1, Math.min(100, Math.round(Number(this.count.value) || 1))), interval: Math.max(0, Number(this.interval.value) || 0) * 1000, size: Math.max(1, Math.round(Number(this.size.value) || 1)) };
  }

  sync(): void {
    const sim = this.host.sim();
    const m = sim.model;
    const k = (e: { device: string; port: string }): string => `${e.device}:${e.port}`;
    fill(this.doc, this.ic, [{ value: '', label: 'Select…' } as Opt].concat(m.interconnects.filter((x) => x.class === 'data').map((x) => ({ value: x.id, label: `${x.id} — ${technologyText(x)}` }))));
    const ic = m.index.interconnects.get(this.ic.value);
    const eps = ic ? ic.endpoints : [];
    const first = ic ? 'Select…' : 'Choose an interconnect first';
    fill(this.doc, this.init, [{ value: '', label: first } as Opt].concat(eps.map((e) => ({ value: k(e), label: `${k(e)} (${ROLE_BADGE[e.role]})`, disabled: !ic || !initiates(ic, e), title: ROLE_TEXT[e.role] }))));
    // between peers the data is the initiator's own; with controllers it is the controller's or a target's
    const peer = !!ic && ic.access === 'peer';
    fill(this.doc, this.from, [{ value: '', label: first } as Opt].concat(eps.map((e) => ({ value: k(e), label: k(e), disabled: !sends(e) || (peer && !!this.init.value && k(e) !== this.init.value) }))));
    if (peer && this.init.value && this.from.value !== this.init.value) this.from.value = this.init.value;
    // to: a port of this interconnect, every receiving port of it (a bus), or a port beyond an explicit transit
    const all = Array.from(m.index.opaquePorts.keys()).filter((x) => m.index.portInterconnect.has(x) && x !== this.from.value).sort();
    const every: Opt[] = ic && ic.topology === 'shared' ? [{ value: '*', label: `Every receiving port of ${ic.id}` }] : [];
    fill(this.doc, this.to, [{ value: '', label: first } as Opt].concat(every, all.map((x) => ({ value: x, label: x }))));
    for (const s of [this.init, this.from, this.to]) s.disabled = !ic;
    // why it can't send: the simulation's own check
    const spec = this.spec();
    let why: string | null = !ic ? 'Choose an interconnect.' : !spec.initiator ? 'Choose who initiates it.' : !spec.from ? 'Choose where the data comes from.' : !spec.to.length ? 'Choose where it goes.' : null;
    if (!why)
      for (const t of spec.to) {
        const r = sim.opaqueRoute(spec.from, t, spec.initiator);
        if (typeof r === 'string') {
          why = r.charAt(0).toUpperCase() + r.slice(1) + '.';
          break;
        }
      }
    setNeed(this.f.need, [this.btn], why);
  }

  focus(): void {
    this.ic.focus();
  }
}

/**
 * Non-IP failures: an interconnect failed (a point-to-point connection or a
 * bus segment), a participant detached, an opaque port shut — each with its
 * way back in Active events. No electrical fault beyond them is inferred.
 */
export class OpaqueFailForm {
  readonly el: HTMLElement;
  private target: HTMLSelectElement;
  private btn: HTMLButtonElement;
  private f: { el: HTMLElement; need: HTMLElement; msg: HTMLElement };

  constructor(
    private doc: Document,
    private host: { sim(): Simulation; fail(what: 'interconnect' | 'attachment' | 'port', key: string): string },
  ) {
    this.target = el(doc, 'select', { id: 'sim-of-target' }) as HTMLSelectElement;
    this.btn = el(doc, 'button', { type: 'button', id: 'sim-of-fail', class: 'sp-primary' }, ['Fail interconnect']) as HTMLButtonElement;
    this.f = footer(doc, 'sim-of', [this.btn]);
    this.el = el(doc, 'div', { class: 'sim-ev-form sim-of-form' }, [grid(doc, [['sim-of-target', 'What fails', this.target]]), this.f.el]);
    this.target.addEventListener('change', () => this.sync());
    this.btn.addEventListener('click', () => {
      const v = this.target.value;
      const i = v.indexOf('=');
      if (i < 0) return;
      this.f.msg.textContent = this.host.fail(v.slice(0, i) as 'interconnect' | 'attachment' | 'port', v.slice(i + 1));
      this.sync();
    });
    this.sync();
  }

  sync(): void {
    const sim = this.host.sim();
    const o = sim.opaqueDown();
    const opts: Opt[] = [{ value: '', label: 'Select…' }];
    // (only data interconnects: nothing of a signal or power line is simulated)
    const dataIcs = sim.model.interconnects.filter((x) => x.class === 'data');
    for (const ic of dataIcs) opts.push({ value: 'interconnect=' + ic.id, label: `Interconnect ${ic.id}${o.failed.has(ic.id) ? ' (failed)' : ''}`, disabled: o.failed.has(ic.id) });
    for (const ic of dataIcs)
      for (const e of ic.endpoints) {
        const key = `${e.device}:${e.port}`;
        const off = o.detached.has(ic.id + '|' + key);
        opts.push({ value: 'attachment=' + key, label: `Detach ${key} from ${ic.id}${off ? ' (detached)' : ''}`, disabled: off });
      }
    for (const key of Array.from(sim.model.index.opaquePorts.keys()).sort()) opts.push({ value: 'port=' + key, label: `Shut port ${key}${o.shut.has(key) ? ' (shut)' : ''}`, disabled: o.shut.has(key) });
    fill(this.doc, this.target, opts);
    const v = this.target.value;
    const word = v.indexOf('attachment=') === 0 ? 'Detach' : v.indexOf('port=') === 0 ? 'Shut port' : 'Fail interconnect';
    if (this.btn.textContent !== word) this.btn.textContent = word;
    setNeed(this.f.need, [this.btn], v ? null : 'Choose what fails; restore it from Active events.');
  }
}
