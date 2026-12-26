/**
 * The automatic connections in the app (extracted from App, as the workspace controllers are): the card of a selected
 * line or bundle, a device's Connections category, the list in the Relations tab, the tooltip, and the edits: Keep as
 * relation (one, a selection, all), + Add server from the list, Create relation from a matrix row. What the lines are
 * is decided in analysis/implied.ts and analysis/row-connection.ts; the edits are ModelDoc's, one undo step each.
 *
 * The host is App: the model and its document, the dialogs and toasts, the selection and the edit cycle.
 */
import { ImpliedConnection, ImpliedKind, UnresolvedServer, impliedConnections } from '../analysis/implied';
import { relationsForRows, rowConnection } from '../analysis/row-connection';
import type { AddedService } from '../analysis/server-place';
import { Session, isAutoRef } from '../diagram/session';
import type { AddServer } from '../editor/connections-doc';
import type { ModelDoc } from '../editor/document';
import { asRulesetRow } from '../model/grid-columns';
import type { GridRow } from '../model/grid-draft';
import { parseAddress } from '../model/ip';
import { Model, relationDevices } from '../model/types';
import { AutoConnHost, ConnView, DrawnView, MissingView, autoCard, connectionsKids, connectionsSummary, keepWithPreview } from './auto-conn';
import type { DialogOpts } from './dialogs';
import { el } from './dom';
import type { CategorySpec } from './form-kit';
import { plural } from './plural';
import type { RowConnections } from './ruleset-editor';

export interface AutoHost {
  doc: Document;
  session(): Session | null;
  mdoc(): ModelDoc | null;
  /** why nothing can be edited now ('' when it can) */
  lock(): string;
  dialog(opts: DialogOpts): Promise<string>;
  toast(msg: string): void;
  /** run an edit; one the lock refuses only says why */
  guarded(run: () => void): void;
  /** after an edit of the model: the panels, the history, the note */
  afterEdit(note?: string): void;
  select(ref: string | null, reveal: boolean): void;
  /** select an object and open the field of its form */
  openField(ref: string, field: string): void;
  /** the Edit workspace's Logical view, with this object selected and in sight */
  showLogical(ref: string): void;
  addServer(device: string, s: AddServer): void;
}

/** The service + Add server switches on for a kind; a DHCP server has no plan of its own. */
const ADDED: { readonly [k in ImpliedKind]?: AddedService } = { syslog: 'syslog', ntp: 'ntp', aaa: 'aaa', 'snmp-trap': 'monitoring', dns: 'dns' };
const KIND_WORD: { readonly [k in ImpliedKind]: string } = { syslog: 'syslog', ntp: 'NTP', nts: 'NTS', aaa: 'AAA', snmp: 'SNMP', capwap: 'CAPWAP', 'snmp-trap': 'SNMP trap', dns: 'DNS', dhcp: 'DHCP relay' };
/** the Relations tab lists this many; the rest is in the diagram and the devices' lists */
const LIST_MAX = 200;

export class AutoController {
  constructor(private readonly host: AutoHost) {}

  private model(): Model | null {
    const s = this.host.session();
    return s ? s.model : null;
  }

  private label(device: string): string {
    const m = this.model();
    const d = m ? m.index.devices.get(device) : undefined;
    return d ? d.label || d.id : device;
  }

  private view(c: ImpliedConnection): ConnView {
    return {
      ref: c.id, name: c.label, client: c.client, server: c.server,
      port: `${c.transport.toUpperCase()} ${c.ports.join('/')}`,
      source: c.sources.map((s) => s.text).join(' and '),
      note: c.run === 'none' ? 'Drawn only: the simulation doesn’t send it.' : '',
    };
  }

  private cardHost(): AutoConnHost {
    return {
      doc: this.host.doc,
      label: (d) => this.label(d),
      readOnly: () => this.host.lock(),
      keep: (refs) => this.keep(refs),
      goToSetting: (ref) => {
        const c = this.connections([ref])[0];
        if (c && c.sources.length) this.host.openField(c.sources[0].at.ref, c.sources[0].at.field);
      },
      dialog: (o) => this.host.dialog(o),
    };
  }

  /** The connections of some refs (lines, bundles), each once. */
  private connections(refs: readonly string[]): ImpliedConnection[] {
    const s = this.host.session();
    const out = new Map<string, ImpliedConnection>();
    if (s) for (const r of refs) for (const c of s.autoConnections(r)) out.set(c.id, c);
    return Array.from(out.values());
  }

  /** The automatic connections selected now ([]: something else is, or nothing). */
  selected(): string[] {
    const s = this.host.session();
    return s ? s.selection().filter(isAutoRef) : [];
  }

  /** The card of the selected automatic connection(s) in place of a form; false when none is selected. */
  renderCard(body: HTMLElement): boolean {
    const refs = this.selected();
    const list = this.connections(refs).map((c) => this.view(c));
    const s = this.host.session();
    if (!list.length || !s) return false;
    const drawn = refs.length === 1 ? s.autoLines().find((l) => l.ref === refs[0]) : undefined;
    const title = drawn && list.length > 1 ? `${drawn.text.replace(/ · auto$/, '')}: ${this.label(drawn.to.length === 1 ? drawn.to[0] : drawn.from[0])}` : `${list.length} automatic connections`;
    while (body.firstChild) body.removeChild(body.firstChild);
    body.appendChild(autoCard(this.cardHost(), title, list));
    return true;
  }

  /** The tooltip of a line or a bundle: what it is, and where it comes from. */
  tooltip(ref: string): string[] {
    const list = this.connections([ref]).map((c) => this.view(c));
    if (!list.length) return [];
    if (list.length === 1) {
      const c = list[0];
      return [`${c.name}: ${this.label(c.client)} → ${this.label(c.server)}`, c.port, `From ${c.source}`].concat(c.note ? [c.note] : [], ['Automatic connection: not in the file']);
    }
    const MAX = 6;
    return [`${list.length} automatic connections: ${list[0].name}, ${list[0].port}`].concat(list.slice(0, MAX).map((c) => `From ${c.source}`), list.length > MAX ? [`and ${list.length - MAX} more. Select it to list them`] : []);
  }

  /** What a relation of the model says of the settings that imply the same connection ('' nothing). */
  matches(relation: string): string {
    const m = this.model();
    const c = m ? impliedConnections(m).connections.filter((x) => x.coveredBy.indexOf(relation) >= 0) : [];
    return c.length ? `Matches settings: ${c[0].sources.map((s) => s.text).join(' and ')}${c.length > 1 ? ` and ${c.length - 1} more` : ''}` : '';
  }

  /** The small mark under the heading of a relation that settings imply too. */
  markMatches(body: HTMLElement, ref: string | null): void {
    const text = ref && /^(relation|hub):/.test(ref) ? this.matches(ref.slice(ref.indexOf(':') + 1)) : '';
    const head = text ? body.querySelector('.insp-head, .details h3') : null;
    if (head && head.parentElement) head.parentElement.insertBefore(el(this.host.doc, 'p', { class: 'auto-matches small' }, [text]), head.nextSibling);
  }

  // ------------------------------------------------------------ edits

  /** Write automatic connections as relations: one undo step; the one written is selected. */
  private keep(refs: string[]): void {
    const list = this.connections(refs);
    if (!list.length) return;
    this.host.guarded(() => {
      const d = this.host.mdoc();
      if (!d) return;
      const ids = d.keepAsRelations(list.reduce((a, c) => a.concat(c.keep), [] as ImpliedConnection['keep']));
      const wasSelected = this.selected().length > 0;
      this.host.afterEdit(ids.length === 1 ? `Kept as the relation ${ids[0]}.` : `Kept as ${ids.length} relations.`);
      if (wasSelected && list.length === 1 && ids.length) this.host.select('relation:' + ids[0], false);
    });
  }

  /** How many automatic connections there are to keep. */
  count(): number {
    const s = this.host.session();
    return s ? s.allAutoConnections().length : 0;
  }

  /** Keep all automatic connections as relations, after a preview. */
  async keepAll(): Promise<void> {
    const s = this.host.session();
    if (s) await keepWithPreview(this.cardHost(), s.allAutoConnections().map((c) => this.view(c)));
  }

  // ------------------------------------------------------------ lists

  /** The Connections category of a device's form; null when it has none. */
  category(device: string): CategorySpec | null {
    const m = this.model();
    if (!m || !m.index.devices.has(device)) return null;
    const im = impliedConnections(m);
    const own = im.connections.filter((c) => c.client === device || c.server === device);
    const auto = own.filter((c) => !c.coveredBy.length).map((c) => this.view(c));
    const covering = new Set(own.reduce((a, c) => a.concat(c.coveredBy), [] as string[]));
    const drawn: DrawnView[] = [];
    for (const r of m.relations) {
      const ends = relationDevices(r);
      if (ends.indexOf(device) < 0) continue;
      const others = ends.filter((x, i) => x !== device && ends.indexOf(x) === i).map((x) => this.label(x));
      const p = m.protocols.get(r.protocol);
      const arrow = r.direction === 'bidirectional' ? '↔' : ends[ends.length - 1] === device ? '←' : '→';
      drawn.push({ ref: 'relation:' + r.id, text: `${p ? p.label : r.protocol} ${arrow} ${others.slice(0, 4).join(', ')}${others.length > 4 ? ` and ${others.length - 4} more` : ''}`, matches: covering.has(r.id) });
    }
    const missing = im.unresolved.filter((u) => u.client === device).map((u) => this.missing(u));
    if (!auto.length && !drawn.length && !missing.length) return null;
    return {
      key: 'connections', title: 'Connections', warn: missing.length > 0,
      summary: connectionsSummary(auto, drawn, missing),
      info: 'Its relations, and the connections that settings and services imply. Automatic ones are drawn dashed in the Logical view and are not in the file.',
      kids: connectionsKids(this.cardHost(), device, auto, drawn, missing),
    };
  }

  private missing(u: UnresolvedServer): MissingView {
    const why = u.text.indexOf(u.host + ': ') === 0 ? u.text.slice(u.host.length + 2) : u.text;
    const out: MissingView = { name: KIND_WORD[u.kind], host: u.host, why, source: u.source.text };
    const service = ADDED[u.kind];
    if (service && u.why === 'not-in-model' && parseAddress(u.host)) out.add = () => this.host.addServer(u.client, { address: u.host, service, client: u.client, ...this.aaaProtocol(u) });
    return out;
  }

  /** AAA: the protocol the setting's entry asks for, so the added server speaks it. */
  private aaaProtocol(u: UnresolvedServer): { protocol?: string } {
    const m = this.model();
    const d = m && u.kind === 'aaa' ? m.index.devices.get(u.client) : undefined;
    const v = d && d.settings ? d.settings.get('aaa.servers') : undefined;
    const row = Array.isArray(v) ? (v as unknown[]).find((x) => x instanceof Map && String((x as Map<string, unknown>).get('host')).trim() === u.host) : undefined;
    const p = row ? (row as Map<string, unknown>).get('protocol') : undefined;
    return p === undefined ? {} : { protocol: String(p) };
  }

  /** The automatic connections in the Relations tab, under the relations. */
  renderList(body: HTMLElement): void {
    const s = this.host.session();
    const all = s ? s.allAutoConnections().map((c) => this.view(c)) : [];
    if (!all.length) return;
    const d = this.host.doc;
    const lock = this.host.lock();
    const keep = el(d, 'button', { type: 'button', 'data-auto-act': 'keep-all', title: lock || null }, ['Keep all as relations…']) as HTMLButtonElement;
    keep.disabled = !!lock;
    keep.addEventListener('click', () => void this.keepAll());
    body.appendChild(
      el(d, 'section', { class: 'auto-section' }, [
        el(d, 'h4', {}, [`automatic (${all.length})`]),
        el(d, 'p', { class: 'muted small' }, ['From settings and services, not in the file.']),
        keep,
        el(d, 'ul', { class: 'reflist' }, all.slice(0, LIST_MAX).map((c) => el(d, 'li', {}, [el(d, 'button', { type: 'button', class: 'ref', 'data-goto': c.ref, title: 'From ' + c.source }, [`${c.name}: ${this.label(c.client)} → ${this.label(c.server)}`])]))),
        all.length > LIST_MAX ? el(d, 'p', { class: 'muted small' }, [`and ${all.length - LIST_MAX} more`]) : '',
      ]),
    );
  }

  // ------------------------------------------------------------ the communication matrix

  /**
   * Write the relations of matrix rows (by their ids, as the model has them now). `joinSerial`: into that undo step.
   * Returns what was written, in words ('' nothing: the rows have their relations).
   */
  createForRows(device: string, rows: readonly GridRow[], joinSerial?: number): string {
    const d = this.host.mdoc();
    const m = d ? d.result.model : null;
    if (!d || !m || !rows.length) return '';
    const plan = relationsForRows(m, rows.map((r) => ({ device, row: asRulesetRow(r.id, r.cells) }))).create;
    if (!plan.length) return '';
    const ids = d.createRelationsFromRows(plan.map((p) => ({ relation: p.relation, rows: p.rows.map((x) => ({ device: x.device, row: x.row.id || '' })) })), joinSerial === undefined ? {} : { joinSerial });
    return ids.length === 1 ? `Relation ${ids[0]} created: ${plan[0].text}` : ids.length ? `${plural(ids.length, 'relation')} created` : '';
  }

  /** What the matrix editor's marks need (`rows`: the matrix as the model has it after a write). */
  rowConnections(device: string, rows: () => GridRow[]): RowConnections {
    // (an unread model has no marks to give: the editor opened on a model that could be read)
    const now = (): Model => {
      const d = this.host.mdoc();
      return (d && d.result.model) || (this.model() as Model);
    };
    return {
      stateOf: (r) => {
        const c = rowConnection(now(), device, asRulesetRow(r.id, r.cells));
        if (c.state === 'modelled') return { state: 'modelled', text: c.text, ref: 'relation:' + c.relation };
        if (c.state === 'auto') return { state: 'auto', text: c.text, ref: c.connection.coveredBy.length ? 'relation:' + c.connection.coveredBy[0] : c.connection.id };
        if (c.state === 'none') return { state: 'none', text: c.text.replace(/^Not modelled: /, '') };
        return { state: 'no', text: c.text };
      },
      plan: (list) => relationsForRows(now(), list.map((r) => ({ device, row: asRulesetRow(r.id, r.cells) }))).create.map((p) => ({ text: p.text, rows: p.rows.map((x) => x.row.id || '') })),
      create: (ids) => {
        const lock = this.host.lock();
        if (lock) return lock;
        const want = new Set(ids);
        const text = this.createForRows(device, rows().filter((r) => want.has(r.id)));
        if (!text) return 'the row is not in the model, or it has its relation';
        this.host.afterEdit();
        return { rows: rows(), text };
      },
      show: (ref) => this.host.showLogical(ref),
    };
  }
}
