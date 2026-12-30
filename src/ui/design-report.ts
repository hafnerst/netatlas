/**
 * Export → Design report…: the whole model as one standalone, printable HTML
 * document for a design review (model/html-doc.ts): the diagrams with their
 * legends, then the facts an architect reviews, section by section: locations,
 * devices, addressing, Layer 2, routing, services, security, multicast and
 * non-IP interconnects, traffic demands, resilience, requirements and
 * findings, what the analysis assumes and leaves unknown, and every
 * documentation link.
 *
 * Every fact comes from the model or from the analysis that already computes
 * it (addressing overview, single points of failure, capacity, requirements,
 * consistency checks), never from a second definition here. Static results
 * are labelled as results on the configured model, never as runtime facts.
 * An empty value is "—"; a section the model has nothing for says so in one
 * line.
 *
 * Deterministic: every list is sorted by a total order (names in natural
 * order, then ids), so the same model gives the same bytes whatever the order
 * of its lists in the file. Ordered configuration keeps its order where the
 * order is its meaning (a policy's rules, a route filter's rules, a virtual
 * switch's uplinks). No time is written.
 *
 * One document tree (model/doc-tree.ts), two files: HTML (model/html-doc.ts)
 * and PDF (model/pdf-*.ts), so the two never differ in content.
 *
 * DOM-free: the diagrams come in as SVG text for the HTML and as vector
 * lists for the PDF (the app draws them, see App.reportDiagrams); node
 * tests build reports directly.
 */
import { runtimeIpv4, runtimeIpv4Label } from '../model/pppoe';
import { CLASS_TEXT as IC_CLASS_TEXT, SIGNAL_DATA_TEXT } from '../model/interconnect';
import { AddressingOverview, NetEntry, addressingOverview, countText } from '../analysis/addressing';
import { metresText, partsLine, partsOf, splitName, totalLengthM } from '../model/cable-parts';
import { DEMAND_NOT_CHECKED } from '../analysis/demand-service';
import { capacityAnalysis } from '../analysis/capacity';
import type { Finding } from '../analysis/checks';
import { impliedConnections } from '../analysis/implied';
import { evaluateExpectations } from '../analysis/expectations';
import { singlePointsOfFailure } from '../analysis/failure';
import { positionConsumers, positionState, receiverState, referenceState, referencesOf } from '../analysis/reference';
import { CLASS_TEXT, presentFinding } from '../analysis/findings';
import { verdictText } from '../analysis/result';
import { configuredParams } from '../analysis/settings-params';
import { durationText, formatValue, ifaceRef, paramDef } from '../analysis/sim/params';
import { appSummary } from '../model/applications';
import { portL2, vlanIds, vlanRangesText } from '../model/derive';
import { capabilities } from '../model/capabilities';
import { NO_DEVICE_TYPE, deviceTypeLabel, deviceTypeLine, roleLabel } from '../model/device-types';
import { docHref } from '../model/doc-link';
import { fingerprintId } from '../model/fingerprint';
import { ANTENNA_POWER, ANTENNA_TYPES, ANTI_JAM, Choice, GNSS_CONSTELLATIONS, GNSS_MODES, OSCILLATORS, SECURE_MODES, SECURE_SIGNALS, hasGnssReceiver, isGnssAntenna, referenceLabel } from '../model/gnss';
import * as H from '../model/html-doc';
import { pdfDocument } from '../model/pdf-doc';
import type { VectorPicture } from '../model/vector-picture';
import { policyRuleText } from '../model/net-policy';
import { compareNames } from '../model/order';
import { ruleText } from '../model/routing-policy';
import { SvcParam, deviceServices, secretShown, serviceDef } from '../model/service-registry';
import { routerIdFor } from '../model/services';
import { bpsText } from '../model/speed';
import { Device, FAILURE_DOMAIN_KINDS, Interface, Model, VPN_OPERATIONS, VPN_TECHNOLOGIES, WIFI_SECURITY, groupKindText, CLOUD_GROUP_KINDS, SEPARATION_IMPLEMENTATIONS, HV_PLATFORMS, CONTAINER_ENGINES } from '../model/types';
import { SavedView, viewSummary } from '../model/views';
import type { Issue } from '../validation/reader';
import { expectLine } from './design-checks';
import { spofRows } from './spof';
import { utilText } from './addressing';

// ------------------------------------------------------------------ input

/** A diagram drawn for the report: the SVG export of one page (null: it could not be drawn). */
export interface ReportDiagram {
  /** "Physical", "Logical", "Physical · Guest VLAN" */
  title: string;
  /** what the page shows, in words (a saved view's summary) */
  caption?: string;
  svg: string | null;
  /** the same picture as vectors, for the PDF (ui/vector-walk.ts); null or absent: the PDF names it as not drawn */
  vectors?: VectorPicture | null;
  width: number;
  height: number;
  /** why it is missing or what it leaves out */
  note?: string;
}

export interface ReportInput {
  model: Model;
  /** the NetAtlas version that writes the report */
  version: string;
  /** the model's file name, as the window names it */
  fileName: string;
  /** the model's problems: the format's errors and warnings, and the consistency checks' findings */
  issues: { errors: Issue[]; warnings: Issue[]; findings: Issue[] };
  /** list the automatic connections (the view's switch; default true) */
  autoConnections?: boolean;
  /** the diagrams in their order: Physical, Logical, then the saved views */
  diagrams: ReportDiagram[];
}

export interface ReportResult {
  html: string;
  /** what the report could not show (a diagram that could not be drawn …), for the message */
  lost: string[];
}

/** The report as a PDF file. */
export interface ReportPdf {
  pdf: Uint8Array;
  /** what the PDF could not show: what the HTML can't, and what a diagram's vectors leave out */
  lost: string[];
}

/** The report's document, as both files are written from it. */
export interface ReportSpec {
  spec: H.DocSpec;
  /** the diagrams' vector pictures, by the key of their image */
  pictures: Map<string, VectorPicture>;
  /** what neither file can show */
  lost: string[];
  /** what only the PDF leaves out (a diagram without vectors, what its vectors omit) */
  pdfLost: string[];
}

// ------------------------------------------------------------------ helpers

const cmp = (a: string, b: string): number => compareNames(a, b);
const byKey = <T>(items: readonly T[], key: (x: T) => string): T[] => items.slice().sort((x, y) => cmp(key(x), key(y)));
const plural = (n: number, one: string, many = one + 's'): string => `${n} ${n === 1 ? one : many}`;

/** Attributes (`attrs`) as "key: value" lines, sorted by key (every key the model holds, none invented). */
function attrsOf(attrs: ReadonlyArray<[string, string]>): H.Html {
  return H.join(
    byKey(attrs, (a) => a[0] + '\u0000' + a[1]).map(([k, v]) => [H.span('muted', k + ':'), ' ', v]),
    H.br(),
  );
}

/** An object's documentation links. */
function docsOf(model: Model, doc: string[] | undefined): H.Html {
  return H.join((doc || []).map((d) => H.docLink(d, model.docBase)), H.br());
}

function deviceName(model: Model, id: string): string {
  const d = model.index.devices.get(id);
  return d && d.label && d.label !== id ? `${d.label} (${id})` : id;
}

/** The location path of a group: "Campus › Building A › Rack 3". */
function groupPath(model: Model, id: string | undefined): string {
  const out: string[] = [];
  const seen = new Set<string>();
  for (let g = id ? model.index.groups.get(id) : undefined; g && !seen.has(g.id); g = g.parent ? model.index.groups.get(g.parent) : undefined) {
    seen.add(g.id);
    out.unshift(g.label || g.id);
  }
  return out.join(' › ');
}

/** A device's location: its group's path; a guest's is its host's. */
function locationOf(model: Model, d: Device): string {
  if (d.group) return groupPath(model, d.group);
  const host = d.host ? model.index.devices.get(d.host) : undefined;
  return host && host.group ? groupPath(model, host.group) + ` (host ${host.id})` : '';
}

const devicesSorted = (model: Model): Device[] => byKey(model.devices, (d) => d.id);
const portsSorted = (d: Device): Interface[] => byKey(d.interfaces, (i) => i.id);
const logicalSorted = (d: Device): Interface[] => byKey(d.logical, (i) => i.id);

/** A port's or interface's name: "sw1:Gi1/0/1". */
const ifName = (device: string, iface: string): string => `${device}:${iface}`;

/** The simulation attribute of a device as configured (null: not written), formatted as the inspector shows it. */
function simAttr(d: { simulation?: Map<string, number | string> }, key: string): string | null {
  const v = d.simulation ? d.simulation.get(key) : undefined;
  if (v === undefined) return null;
  try {
    return formatValue(paramDef(key), v);
  } catch (e) {
    return String(v);
  }
}

function issueSort(a: Issue, b: Issue): number {
  const sev = { error: 0, warning: 1, info: 2 };
  return sev[a.severity] - sev[b.severity] || cmp(a.check || '', b.check || '') || cmp(a.path, b.path) || cmp(a.message, b.message) || cmp((a.refs || []).join(' '), (b.refs || []).join(' '));
}

/** A finding of a consistency check as Design review reads it (analysis/findings.ts). */
export function issueFinding(is: Issue): Finding {
  return { check: is.check || '', severity: is.severity, message: is.message, refs: is.refs || [], at: { ref: (is.refs && is.refs[0]) || is.path, field: is.path } };
}

const SEVERITY_TEXT: { [k: string]: string } = { error: 'Error', warning: 'Warning', info: 'Information' };
const sevSpan = (s: string): H.Html => H.span(s === 'error' ? 'bad' : s === 'warning' ? 'warn' : 'muted', SEVERITY_TEXT[s] || s);

/** The note under every analysis result: what it is, and what it is not. */
const STATIC_NOTE = 'Results on the configured model: a static analysis of what the model states, not a measurement of a running network.';

/** A section that the model has nothing for: one line. */
const nothing = (what: string): H.Html => H.para(what, 'none');

// ------------------------------------------------------------------ the counts

/** The VLAN ids the model uses (networks and ports), sorted. */
function vlansOf(model: Model): number[] {
  const s = new Set<number>();
  for (const n of model.networks) if (n.vlan !== undefined) s.add(n.vlan);
  for (const d of model.devices) for (const i of d.interfaces.concat(d.logical)) for (const v of vlanIds(i.vlans)) s.add(v);
  return Array.from(s).sort((a, b) => a - b);
}

/** The VRF names the model uses (interfaces and routes), sorted. */
function vrfsOf(model: Model): string[] {
  const s = new Set<string>();
  for (const d of model.devices) {
    for (const i of d.interfaces.concat(d.logical)) if (i.vrf) s.add(i.vrf);
    for (const r of d.routes) if (r.vrf) s.add(r.vrf);
  }
  return Array.from(s).sort(cmp);
}

// ------------------------------------------------------------------ the report

/** The design report of a model as HTML. */
export function designReportHtml(input: ReportInput): ReportResult {
  const r = designReportSpec(input);
  return { html: H.htmlDocument(r.spec), lost: r.lost };
}

/** The design report of a model as PDF: the same document as the HTML. */
export function designReportPdf(input: ReportInput): ReportPdf {
  const r = designReportSpec(input);
  return { pdf: pdfDocument(r.spec, { pictures: r.pictures, fingerprint: fingerprintId(input.model) }), lost: r.lost.concat(r.pdfLost) };
}

/** The design report of a model as a document tree, with its diagrams' vector pictures. */
export function designReportSpec(input: ReportInput): ReportSpec {
  const { model } = input;
  const lost: string[] = [];
  const pdfLost: string[] = [];
  const pictures = new Map<string, VectorPicture>();
  const addr = addressingOverview(model);
  const findings = input.issues.findings.slice().sort(issueSort);
  const problems = input.issues.errors.concat(input.issues.warnings).sort(issueSort);
  const spofs = model.devices.length ? singlePointsOfFailure(model) : [];
  const run = model.expectations.length ? evaluateExpectations(model) : null;

  const sections: H.DocSection[] = [];
  sections.push(diagramsSection(input, lost, pictures, pdfLost));
  sections.push(locationsSection(model));
  sections.push(inventorySection(model));
  sections.push(addressingSection(model, addr));
  sections.push(layer2Section(model));
  sections.push(routingSection(model));
  sections.push(servicesSection(model, input.autoConnections !== false));
  sections.push(securitySection(model));
  sections.push(multicastSection(model));
  sections.push(demandsSection(model));
  sections.push(resilienceSection(model, spofs));
  sections.push(requirementsSection(model, run, findings, problems));
  sections.push(assumptionsSection(model));
  sections.push(appendixSection(model));

  // the cover's summary
  const types = new Map<string, number>();
  for (const d of model.devices) types.set(d.type, (types.get(d.type) || 0) + 1);
  const typeText = byKey(Array.from(types), (t) => deviceTypeLabel(t[0])).map(([t, n]) => `${n} × ${deviceTypeLabel(t)}`);
  const sev = (list: Issue[], s: string): number => list.filter((x) => x.severity === s).length;
  const verdicts = new Map<string, number>();
  if (run) for (const r of run.results) verdicts.set(r.verdict, (verdicts.get(r.verdict) || 0) + 1);
  const sites = model.groups.filter((g) => g.kind === 'site').length;
  const summary: Array<readonly [H.Inline, H.Inline]> = [
    ['Devices', model.devices.length ? [String(model.devices.length), ' (', typeText.join(', '), ')'] : '0'],
    ['Cables', String(model.links.length)],
    ['Non-IP interconnects', String(model.interconnects.length)],
    ['Networks', String(model.networks.length)],
    ['VLANs', String(vlansOf(model).length)],
    ['VRFs', String(vrfsOf(model).length)],
    ['Groups', `${model.groups.length} (${plural(sites, 'site')})`],
    ['Model problems', `${plural(sev(problems, 'error'), 'error')}, ${plural(sev(problems, 'warning'), 'warning')}`],
    ['Consistency findings', `${plural(sev(findings, 'error'), 'error')}, ${plural(sev(findings, 'warning'), 'warning')}, ${sev(findings, 'info')} information`],
    ['Single points of failure', `${spofs.length} (structural)`],
    ['Requirements', run ? `${run.results.length}: ${verdicts.get('satisfied') || 0} satisfied, ${verdicts.get('violated') || 0} violated, ${(verdicts.get('indeterminate') || 0) + (verdicts.get('unsupported') || 0)} indeterminate or unsupported` : 'none saved'],
  ];
  const meta: Array<readonly [H.Inline, H.Inline]> = [
    ['Model', model.title || input.fileName],
    ['File', input.fileName],
    ['Description', model.description || ''],
    ['Model format', `netatlas: ${model.version}`],
    ['Model fingerprint', H.code(fingerprintId(model))],
    ['Written by', input.version ? `NetAtlas ${input.version}` : 'NetAtlas (version not known)'],
  ];
  const spec: H.DocSpec = {
    title: `${model.title || input.fileName}: design report`,
    subtitle: 'Network design report, generated from the model by NetAtlas',
    meta,
    intro: [
      H.heading('Summary'),
      H.pairs(summary),
      H.note(['This report describes the network as the model configures it. ', STATIC_NOTE, ' The fingerprint identifies the model’s network facts: two reports with the same fingerprint describe the same network (positions in the diagrams aside).']),
    ],
    sections,
  };
  return { spec, pictures, lost, pdfLost };
}

// ------------------------------------------------------------------ 1 diagrams

function diagramsSection(input: ReportInput, lost: string[], pictures: Map<string, VectorPicture>, pdfLost: string[]): H.DocSection {
  const body: H.Html[] = [H.para('Each diagram is drawn as NetAtlas draws the page, with its legend and the overview of its networks. Saved views are drawn as opening them shows them.')];
  input.diagrams.forEach((d, i) => {
    if (!d.svg) {
      lost.push(`the diagram “${d.title}”${d.note ? ' (' + d.note + ')' : ''}`);
      body.push(H.heading(d.title), nothing(`Not drawn${d.note ? ': ' + d.note : ''}.`));
      return;
    }
    const key = 'diagram-' + (i + 1);
    if (d.vectors) {
      pictures.set(key, d.vectors);
      if (d.vectors.omitted.length) pdfLost.push(`from the diagram “${d.title}”: ${d.vectors.omitted.join(', ')}`);
    } else pdfLost.push(`the diagram “${d.title}” (no vector drawing of it)`);
    body.push(H.heading(d.title), H.figure(H.svgImage(d.svg, `${d.title} diagram`, d.width, d.height, key), d.caption ? [d.caption, d.note ? ' · ' + d.note : ''] : d.note || ''));
  });
  if (!input.diagrams.length) body.push(nothing('The model has nothing to draw.'));
  return { id: 'diagrams', title: 'Diagrams', body, landscape: true };
}

// ------------------------------------------------------------------ 2 locations

function locationsSection(model: Model): H.DocSection {
  if (!model.groups.length) return { id: 'locations', title: 'Locations', body: [nothing('The model has no groups (sites, buildings, rooms, racks …).')] };
  const kids = new Map<string, string[]>();
  for (const g of model.groups) {
    const p = g.parent && model.index.groups.has(g.parent) ? g.parent : '';
    if (!kids.has(p)) kids.set(p, []);
    (kids.get(p) as string[]).push(g.id);
  }
  const members = new Map<string, Device[]>();
  for (const d of model.devices) {
    const k = d.group || '';
    if (!members.has(k)) members.set(k, []);
    (members.get(k) as Device[]).push(d);
  }
  const label = (id: string): string => {
    const g = model.index.groups.get(id);
    return g ? g.label || g.id : id;
  };
  const rows: H.Inline[][] = [];
  const walk = (parent: string, depth: number, seen: Set<string>): void => {
    for (const id of byKey(kids.get(parent) || [], (x) => label(x) + '\u0000' + x)) {
      if (seen.has(id)) continue;
      seen.add(id);
      const g = model.index.groups.get(id);
      if (!g) continue;
      const devs = byKey(members.get(id) || [], (d) => d.id);
      rows.push([H.span('nowrap', ['\u2003'.repeat(depth), g.label || g.id]), groupKindText(g), H.code(g.id), H.join(devs.map((d) => d.id), ', '), g.description || '', attrsOf(g.attrs)]);
      walk(id, depth + 1, seen);
    }
  };
  walk('', 0, new Set());
  const loose = byKey((members.get('') || []).filter((d) => !d.host), (d) => d.id);
  return {
    id: 'locations',
    title: 'Locations',
    body: [
      H.para('The group hierarchy (site, building, room, rack …) with the devices placed directly in each group. A virtual machine or container is at its host’s location.'),
      H.table({ columns: ['Group', 'Kind', 'Id', 'Devices', 'Description', 'Attributes'], rows }),
      loose.length ? H.para(['Devices in no group: ', H.join(loose.map((d) => d.id), ', '), '.']) : null,
    ],
  };
}

// ------------------------------------------------------------------ 3 inventory

function managementOf(model: Model, d: Device): H.Html {
  return H.join(
    d.management
      .slice()
      .sort(cmp)
      .map((m) => {
        const i = model.index.interfaces.get(ifName(d.id, m));
        return [H.code(m), i && i.addresses.length ? ' ' + i.addresses.join(', ') : i && runtimeIpv4(i) ? ' ' + runtimeIpv4Label(i) : ''];
      }),
    H.br(),
  );
}

function routingOf(model: Model, d: Device): H.Html {
  return H.join(
    byKey(d.services, (s) => s.id).map((s) => {
      const def = model.services.get(s.id);
      const vals = byKey(Array.from(s.values), (e) => e[0]).map(([k, v]) => `${k} ${v}`);
      return [def ? def.label : s.id, vals.length ? ` (${vals.join(', ')})` : ''];
    }),
    H.br(),
  );
}

function inventorySection(model: Model): H.DocSection {
  if (!model.devices.length) return { id: 'devices', title: 'Device inventory', body: [nothing('The model has no devices.')] };
  const rows = devicesSorted(model).map((d) => {
    const rid = d.routerId ? d.routerId.text + (d.routerId.address && d.routerId.address !== d.routerId.text ? ` (${d.routerId.address})` : '') : '';
    return [
      [H.strong(d.id), d.label && d.label !== d.id ? [H.br(), d.label] : ''],
      deviceTypeLine(d),
      roleLabel(d.role),
      locationOf(model, d),
      managementOf(model, d),
      [routingOf(model, d), rid ? [H.br(), 'router ID ', rid] : ''],
      H.join(deviceServices(d).map((s) => s.label), ', '),
      String(d.interfaces.length + d.opaquePorts.length),
      d.description || '',
      docsOf(model, d.doc),
      attrsOf(d.attrs),
    ];
  });
  return {
    id: 'devices',
    title: 'Device inventory',
    landscape: true,
    body: [
      H.para('Every device: what it is, where it is, how it is managed, what it routes and runs. Ports are counted here and listed in the cable and port plan. Attributes are the model’s free-form attributes (attrs), all of them, as written.'),
      H.table({ columns: ['Device', 'Type', 'Role', 'Location', 'Management', 'Routing', 'Services', { label: 'Ports', numeric: true }, 'Description', 'Documentation', 'Attributes'], rows, className: 'compact' }),
    ],
  };
}

// ------------------------------------------------------------------ 4 addressing

function netRow(n: NetEntry, model: Model): H.Inline[] {
  const net = model.index.networks.get(n.id);
  return [
    H.span('nowrap', ['\u2003'.repeat(n.depth), H.code(n.text)]),
    [n.label || n.id, n.label && n.label !== n.id ? [' ', H.span('muted', `(${n.id})`)] : ''],
    n.vlan !== undefined ? String(n.vlan) : '',
    H.join(
      byKey(n.gateways, (g) => g.text).map((g) => [H.code(g.text), ' ', H.span('muted', g.kind === 'vip' ? `virtual, ${g.source}` : g.source)]),
      H.br(),
    ),
    `${countText(n.used)} of ${countText(n.size)} (${utilText(n)})`,
    H.join(byKey(n.pools, (p) => p.range).map((p) => `${p.range} on ${p.device}`), H.br()),
    net ? net.description || '' : '',
  ];
}

/** Does any network of the model have attributes? (the networks tables get their column only then) */
function networkAttrs(model: Model): boolean {
  return model.networks.some((n) => n.attrs.length > 0);
}

function addressingSection(model: Model, ov: AddressingOverview): H.DocSection {
  const parts: H.DocPart[] = [];
  if (!ov.vrfs.length && !model.networks.length) return { id: 'addressing', title: 'Addressing', body: [nothing('The model has no networks.')] };
  const withAttrs = networkAttrs(model);
  for (const g of ov.vrfs) {
    const title = g.vrf === '' ? 'Default routing table' : `VRF ${g.vrf}`;
    parts.push({
      id: H.slug('addr', g.vrf === '' ? 'default' : 'vrf-' + g.vrf) + '-' + parts.length,
      title: `Networks: ${title}`,
      body: H.table({
        columns: [{ label: 'Prefix', nowrap: true }, 'Network', { label: 'VLAN', numeric: true }, 'Gateways and virtual addresses', 'Addresses in use', 'DHCP pools', 'Description', ...(withAttrs ? ['Attributes'] : [])],
        rows: g.networks.map((n) => {
          const net = model.index.networks.get(n.id);
          return withAttrs ? [...netRow(n, model), net ? attrsOf(net.attrs) : ''] : netRow(n, model);
        }),
      }),
    });
  }
  const scopes: H.Inline[][] = [];
  for (const d of devicesSorted(model)) {
    const dh = d.netServices && d.netServices.dhcp;
    if (!dh) continue;
    for (const s of byKey(dh.scopes, (x) => (x.network || '') + '\u0000' + (x.range || ''))) scopes.push([d.id, s.network || '', s.range || '', s.gateway || '', s.dns.join(', '), s.exclude.join(', '), String(s.reservations.length), s.domain || '']);
  }
  parts.push({ id: 'addr-dhcp', title: 'DHCP scopes', body: H.table({ columns: ['Server', 'Network', 'Range', 'Gateway', 'DNS servers', 'Excluded', { label: 'Reservations', numeric: true }, 'Domain'], rows: scopes, empty: 'No DHCP scope is configured.' }) });
  parts.push({
    id: 'addr-conflicts',
    title: 'Duplicates, overlaps and addresses outside any network',
    body: [
      H.table({
        caption: 'Duplicate addresses',
        columns: ['VRF', 'Address', 'Used by', 'Certainty', 'Why'],
        rows: byKey(ov.duplicates, (x) => x.vrf + '\u0000' + x.text).map((x) => [x.vrf || 'default', H.code(x.text), x.owners.map((o) => ifName(o.device, o.iface)).sort(cmp).join(', '), x.certainty === 'conflict' ? H.span('bad', 'conflict') : H.span('warn', 'possible'), x.why]),
        empty: 'No address is used twice in one scope.',
      }),
      H.table({ caption: 'Overlapping prefixes', columns: ['VRF', 'Overlap'], rows: byKey(ov.overlaps, (x) => x.vrf + '\u0000' + x.message).map((x) => [x.vrf || 'default', x.message]), empty: 'No prefixes overlap.' }),
      H.table({ caption: 'Addresses outside any network', columns: ['VRF', 'Interface', 'Address'], rows: byKey(ov.orphans, (x) => x.vrf + '\u0000' + x.device + '\u0000' + x.iface + '\u0000' + x.address).map((x) => [x.vrf || 'default', ifName(x.device, x.iface), H.code(x.address)]), empty: 'Every address is in a network of the model.' }),
      H.note(STATIC_NOTE),
    ],
  });
  return { id: 'addressing', title: 'Addressing', landscape: true, body: [H.para('Networks per routing table (VRF), nested networks indented under the network that holds them. Use counts host addresses configured, reserved or in a DHCP pool.')], parts };
}

// ------------------------------------------------------------------ 5 layer 2

function layer2Section(model: Model): H.DocSection {
  const vlans = vlansOf(model);
  const parts: H.DocPart[] = [];
  const carried = new Map<number, Map<string, string[]>>();
  for (const d of model.devices)
    for (const i of d.interfaces.concat(d.logical)) {
      if (i.type !== 'physical' && !i.members.length) continue;
      for (const v of vlanIds(i.vlans)) {
        if (!carried.has(v)) carried.set(v, new Map());
        const m = carried.get(v) as Map<string, string[]>;
        if (!m.has(d.id)) m.set(d.id, []);
        (m.get(d.id) as string[]).push(i.id);
      }
    }
  parts.push({
    id: 'l2-vlans',
    title: 'VLAN plan',
    body: H.table({
      columns: [{ label: 'VLAN', numeric: true }, 'Networks', 'Carried by (device: ports)', { label: 'Ports', numeric: true }],
      rows: vlans.map((v) => {
        const nets = byKey(
          model.networks.filter((n) => n.vlan === v),
          (n) => n.id,
        );
        const by = carried.get(v) || new Map<string, string[]>();
        const devs = Array.from(by.keys()).sort(cmp);
        let ports = 0;
        by.forEach((p) => (ports += p.length));
        return [String(v), H.join(nets.map((n) => [n.label || n.id, n.cidr ? [' ', H.code(n.cidr)] : '']), H.br()), H.join(devs.map((d) => [H.strong(d), ': ', (by.get(d) as string[]).slice().sort(cmp).join(', ')]), H.br()), String(ports)];
      }),
      empty: 'The model uses no VLANs.',
    }),
  });
  const switches = devicesSorted(model).filter((d) => capabilities(d).switchFeatures);
  const prio = (d: Device): number => {
    const v = d.simulation ? d.simulation.get('bridge-priority') : undefined;
    return typeof v === 'number' ? v : 32768;
  };
  const on = switches.filter((d) => (d.simulation ? d.simulation.get('stp-mode') : undefined) !== 'off');
  const low = on.length ? Math.min(...on.map(prio)) : 0;
  const roots = on.filter((d) => prio(d) === low);
  const cfg = configuredParams(model);
  parts.push({
    id: 'l2-stp',
    title: 'Spanning tree',
    body: switches.length
      ? [
          H.table({
            columns: ['Switch', 'Mode', { label: 'Bridge priority', numeric: true }, 'Priority per VLAN', 'Edge ports (PortFast)'],
            rows: switches.map((d) => {
              const edge = simAttr(d, 'stp-edge') === 'on' ? 'every port' : portsSorted(d).filter((i) => (cfg.get(ifaceRef(d.id, i.id))?.get('stp-edge') || { value: 'off' }).value === 'on').map((i) => i.id).join(', ');
              return [d.id, simAttr(d, 'stp-mode') || 'not set (RSTP by default)', [String(prio(d)), d.simulation && d.simulation.has('bridge-priority') ? '' : H.span('muted', ' (default)')], simAttr(d, 'bridge-priority-vlans') || '', edge];
            }),
          }),
          H.note(
            roots.length === 1
              ? ['By the configured priorities, ', H.strong(roots[0].id), ` is the root bridge (priority ${low}). Per-VLAN priorities can make another switch the root of a VLAN.`]
              : roots.length > 1
                ? [`${roots.length} switches share the lowest configured priority (${low}): `, roots.map((d) => d.id).join(', '), '. The root among them is the one with the lowest bridge MAC address, which decides on the running network.']
                : 'Every switch has spanning tree off.',
          ),
        ]
      : [nothing('The model has no switches.')],
  });
  const lags: H.Inline[][] = [];
  for (const d of devicesSorted(model))
    for (const i of logicalSorted(d)) {
      if (!i.members.length) continue;
      const l2 = portL2(model, d.id, i.id);
      lags.push([d.id, H.code(i.id), i.members.slice().sort(cmp).join(', '), i.minLinks !== undefined ? String(i.minLinks) : '', l2 ? l2.kind : '', i.vlans.length ? vlanRangesText(vlanIds(i.vlans)) : '', i.native !== undefined ? String(i.native) : '', i.addresses.join(', '), i.description || '']);
    }
  parts.push({ id: 'l2-lags', title: 'Aggregates (LAGs)', body: H.table({ columns: ['Device', 'Aggregate', 'Members', { label: 'Min links', numeric: true }, 'Mode', 'VLANs', { label: 'Native', numeric: true }, 'Addresses', 'Description'], rows: lags, empty: 'The model has no link aggregates.' }) });
  return { id: 'layer2', title: 'Layer 2', body: [H.para('The VLANs, where they are carried, the spanning tree as configured, and the link aggregates.')], parts };
}

// ------------------------------------------------------------------ 6 routing

/** A static route's name and description: both when both are written (the description on its own line). */
function routeWords(r: { name?: string; description?: string }): H.Inline {
  if (r.name && r.description) return [r.name, H.br(), H.span('muted', r.description)];
  return r.name || r.description || '';
}

function routingSection(model: Model): H.DocSection {
  const parts: H.DocPart[] = [];
  const procs: H.Inline[][] = [];
  const policies: H.Inline[][] = [];
  for (const d of devicesSorted(model))
    for (const s of byKey(d.services, (x) => x.id)) {
      const def = model.services.get(s.id);
      const rid = routerIdFor(d, s.id);
      const vals = byKey(Array.from(s.values), (e) => e[0]).map(([k, v]) => {
        const p = def ? def.params.find((x) => x.key === k) : undefined;
        return `${p ? p.label : k}: ${v}`;
      });
      const ifs = byKey(
        d.interfaces.concat(d.logical).filter((i) => i.services.some((x) => x.id === s.id)),
        (i) => i.id,
      ).map((i) => {
        const c = i.services.find((x) => x.id === s.id);
        const v = c ? byKey(Array.from(c.values), (e) => e[0]).map(([k, x]) => `${k} ${x}`) : [];
        return `${i.id}${v.length ? ' (' + v.join(', ') + ')' : ''}`;
      });
      procs.push([d.id, def ? def.label : s.id, H.join(vals, H.br()), rid ? rid.text + (rid.address && rid.address !== rid.text ? ` (${rid.address})` : '') : '', H.join(ifs, H.br())]);
      const p = s.policy;
      if (p) {
        const lines: H.Inline[] = [];
        if (p.advertise && p.advertise.length) lines.push('advertise ' + p.advertise.join(', '));
        if (p.defaultRoute) lines.push('default route ' + p.defaultRoute.replace('_', ' '));
        if (p.redistribute.length) lines.push('redistribute ' + p.redistribute.join(', '));
        for (const r of p.import) lines.push('import: ' + ruleText(r, 'import'));
        for (const r of p.export) lines.push('export: ' + ruleText(r, 'export'));
        policies.push([d.id, def ? def.label : s.id, H.join(lines, H.br())]);
      }
    }
  parts.push({ id: 'rt-protocols', title: 'Routing protocols per device', body: H.table({ columns: ['Device', 'Protocol', 'Settings (AS, area …)', 'Router ID', 'Interfaces and their settings'], rows: procs, empty: 'No device enables a routing protocol.' }) });
  const routing = new Set(Array.from(model.services.keys()));
  const adj = byKey(
    model.relations.filter((r) => routing.has(r.protocol)),
    (r) => r.protocol + '\u0000' + r.id,
  );
  parts.push({
    id: 'rt-adjacencies',
    title: 'Adjacencies and sessions',
    body: H.table({
      columns: ['Protocol', 'Relation', 'Endpoints', 'Carried over', 'Description'],
      rows: adj.map((r) => {
        const def = model.services.get(r.protocol);
        return [def ? def.label : r.protocol, r.label ? [r.label, ' ', H.span('muted', `(${r.id})`)] : r.id, r.endpoints.map((e) => (e.iface ? ifName(e.device, e.iface) : e.device)).join(r.direction === 'unidirectional' ? ' → ' : ' — '), r.over.slice().sort(cmp).join(', '), r.description || ''];
      }),
      empty: 'The model has no routing relations.',
    }),
  });
  const routes: H.Inline[][] = [];
  // (the Attributes column only when a route has attributes)
  const routeAttrs = model.devices.some((d) => d.routes.some((r) => r.attrs.length > 0));
  for (const d of devicesSorted(model))
    for (const r of d.routes.slice().sort((a, b) => cmp(a.vrf || '', b.vrf || '') || cmp(a.prefix, b.prefix) || (a.distance || 1) - (b.distance || 1) || cmp(a.via || '', b.via || '') || cmp(a.iface || '', b.iface || '')))
      routes.push([d.id, r.vrf || '', H.code(r.prefix), r.blackhole ? H.span('warn', 'discard (black hole)') : [r.via ? H.code(r.via) : '', r.via && r.iface ? ' via ' : '', r.iface || ''], r.distance !== undefined ? String(r.distance) : '', r.metric !== undefined ? String(r.metric) : '', routeWords(r), ...(routeAttrs ? [attrsOf(r.attrs)] : [])]);
  parts.push({ id: 'rt-static', title: 'Static routes', body: H.table({ columns: ['Device', 'VRF', { label: 'Prefix', nowrap: true }, 'Next hop', { label: 'Distance', numeric: true }, { label: 'Metric', numeric: true }, 'Name or description', ...(routeAttrs ? ['Attributes'] : [])], rows: routes, empty: 'The model has no static routes.' }) });
  parts.push({ id: 'rt-policy', title: 'Routing policy', body: [H.table({ columns: ['Device', 'Protocol', 'Policy (rules in their order: the first match decides)'], rows: policies, empty: 'No routing protocol has a policy (advertisements, redistribution, filters) in the model.' })] });
  // the protocols the model defines or restyles (its `protocols:`), with their descriptions: only when it has some
  const own = byKey(Array.from(model.protocols.values()).filter((p) => p.custom), (p) => p.id);
  if (own.length)
    parts.push({
      id: 'rt-defined',
      title: 'Protocols the model defines',
      body: H.table({ columns: ['Protocol', 'Id', 'Category', 'Description'], rows: own.map((p) => [p.label, H.code(p.id), p.category, p.description || '']) }),
    });
  return { id: 'routing', title: 'Routing', body: [H.para('The routing protocols each device enables with their settings, the adjacencies the model draws, static routes and routing policy, as configured.')], parts };
}

// ------------------------------------------------------------------ 7 services

/**
 * A service's values (or one list entry's) in words, by key. A parameter of
 * type secret is printed only as its placeholder (`<radius-secret>`), never
 * as written otherwise: validation warns about a real secret, but a model
 * can hold one, and a report is made to be shared.
 */
function valuesText(v: { [k: string]: unknown }, params: ReadonlyArray<SvcParam>): string {
  const secret = new Set(params.filter((p) => p.type === 'secret').map((p) => p.key));
  return Object.keys(v)
    .sort(cmp)
    .map((k) => {
      const t = Array.isArray(v[k]) ? (v[k] as unknown[]).join(', ') : String(v[k]);
      return `${k}: ${secret.has(k) ? secretShown(t) : t}`;
    })
    .join('; ');
}

/** What each device's settings and services connect it to and no relation of the model describes: null when there is none (the report then has no such part). */
function autoConnectionsPart(model: Model): H.DocPart | null {
  const open = impliedConnections(model).connections.filter((c) => !c.coveredBy.length);
  if (!open.length) return null;
  const rows = open.map((c): H.Inline[] => [c.client, c.server, c.run === 'none' ? `${c.label} (not simulated)` : c.label, `${c.transport.toUpperCase()} ${c.ports.join(', ')}`, H.join(c.sources.map((x) => x.text), H.br())]);
  return { id: 'svc-auto', title: 'Automatic connections (from settings and services)', body: [H.para('Connections that settings and services imply and no relation of the model describes, by the device that asks.'), H.table({ columns: ['Device', 'Connects to', 'Protocol', 'Port', 'From settings'], rows, empty: '' })] };
}

/**
 * Time and position by satellite: the receivers with their antennas, each clock with its references, each device that takes
 * its position from another. Null when the model has none of them (its report then has no such part). What a receiver
 * states of resisting jamming and spoofing is printed as stated; of its key only that it is set (secretShown).
 */
function timePositionPart(model: Model): H.DocPart | null {
  const devs = devicesSorted(model);
  const name = (l: ReadonlyArray<Choice>, id: string | undefined): string => (id === undefined ? '' : (l.find((x) => x.id === id) || { label: id }).label);
  const lines = (l: Array<string | null | undefined | false>): H.Inline => H.join(l.filter((x): x is string => !!x), H.br());
  const receivers: H.Inline[][] = [];
  for (const d of devs) {
    if (!hasGnssReceiver(d)) continue;
    const g = d.gnss;
    const s = g ? g.secure : undefined;
    const st = receiverState(model, d.id);
    receivers.push([
      d.id,
      g && g.mode ? name(GNSS_MODES, g.mode) : '',
      lines([g && g.constellations.map((c) => name(GNSS_CONSTELLATIONS, c)).join(', '), g && g.bands.join(', ')]),
      lines([g && g.surveyIn !== undefined && `survey-in ${durationText(g.surveyIn)}`, g && g.position && `${g.position.lat}°, ${g.position.lon}°${g.position.heightM !== undefined ? `, ${g.position.heightM} m` : ''}`]),
      s ? lines([[name(SECURE_MODES, s.mode), name(SECURE_SIGNALS, s.signal)].filter((x) => x).join(', '), s.key !== undefined ? `key ${secretShown(s.key)}` : 'no key stated', s.keyExpires && `key expires ${s.keyExpires}`, s.antiJam && `against jamming: ${name(ANTI_JAM, s.antiJam)}`, s.antiSpoof === true && 'rejects spoofed signals (as stated)']) : '',
      lines([st.text, ...st.stated.map((x) => `as stated: ${x}`)]),
    ]);
  }
  const antennas = devs.filter((d) => isGnssAntenna(d)).map((d): H.Inline[] => {
    const a = d.antenna;
    return [d.id, name(ANTENNA_TYPES, a && a.type), a && a.bands ? a.bands.join(', ') : '', a && a.gainDb !== undefined ? `${a.gainDb} dB` : '', a && a.lna ? `amplifier; power: ${name(ANTENNA_POWER, a.poweredBy || 'external')}` : a && a.lna === false ? 'no amplifier' : ''];
  });
  const clocks: H.Inline[][] = [];
  for (const d of devs)
    for (const service of ['ptp', 'ntp'] as const) {
      const refs = referencesOf(model, d.id, service);
      const st = refs.length ? referenceState(model, d.id, service) : null;
      if (!st) continue;
      const v = ((d.appServices as NonNullable<typeof d.appServices>).get(service) as { values: { [k: string]: unknown } }).values;
      clocks.push([
        d.id,
        service.toUpperCase(),
        lines(refs.map((r, k) => `${k + 1}. ${referenceLabel(r.kind)}${r.via !== undefined ? ` at ${r.via}` : ''}`)),
        typeof v.oscillator === 'string' ? name(OSCILLATORS, v.oscillator) : '',
        typeof v.holdover === 'number' ? durationText(v.holdover) : 'not stated',
        lines([st.text, ...st.stated.map((x) => `as stated: ${x}`)]),
      ]);
    }
  const consumers = positionConsumers(model).map((id): H.Inline[] => {
    const st = positionState(model, id);
    return [id, lines(st ? st.inputs.map((x) => `${x.kind === 'port' ? 'port' : 'relation'} ${x.id}${x.source !== undefined ? ` from ${x.source}` : ''}`) : []), st ? lines([st.text, ...st.stated.map((x) => `as stated: ${x}`)]) : ''];
  });
  if (!receivers.length && !antennas.length && !clocks.length && !consumers.length) return null;
  return {
    id: 'svc-time-position',
    title: 'Time and position sources',
    body: [
      H.para('Followed from each clock and each consumer to the receiver, its antenna and their power, with everything of the model on. Holdover, oscillators and the protection against jamming and spoofing are what the model states: nothing of them is measured or verified.'),
      H.table({ caption: 'Clocks and their references, in order of preference', columns: ['Device', 'Service', 'References', 'Oscillator', 'Holdover', 'State'], rows: clocks, empty: 'No clock states a reference.' }),
      H.table({ caption: 'GNSS receivers', columns: ['Device', 'Mode', 'Systems and bands', 'Place', 'Military signal (configuration only)', 'State'], rows: receivers, empty: 'The model has no GNSS receiver.' }),
      H.table({ caption: 'GNSS antennas', columns: ['Device', 'Type', 'Bands', 'Gain', 'Amplifier and power'], rows: antennas, empty: 'The model has no GNSS antenna.' }),
      H.table({ caption: 'Devices that take their position from another', columns: ['Device', 'Sources', 'State'], rows: consumers, empty: 'No device takes its position from another.' }),
    ],
  };
}

function servicesSection(model: Model, auto: boolean): H.DocSection {
  const parts: H.DocPart[] = [];
  const devs = devicesSorted(model);
  // DNS
  const zones: H.Inline[][] = [];
  for (const d of devs) {
    const dns = d.netServices && d.netServices.dns;
    if (!dns) continue;
    for (const z of byKey(dns.zones, (x) => x.name)) zones.push([d.id, z.name, H.join(byKey(z.records, (r) => r.name + '\u0000' + r.type + '\u0000' + r.value).map((r) => `${r.name} ${r.type} ${r.value}`), H.br()), '']);
    if (dns.reverse.length || dns.forwarders.length || dns.listen) zones.push([d.id, H.span('muted', 'server'), '', [dns.reverse.length ? 'reverse zones ' + dns.reverse.slice().sort(cmp).join(', ') + ' ' : '', dns.forwarders.length ? 'forwarders ' + dns.forwarders.join(', ') + ' ' : '', dns.listen ? 'listens on ' + dns.listen : '']]);
  }
  parts.push({ id: 'svc-dns', title: 'DNS', body: H.table({ columns: ['Server', 'Zone', 'Records written', 'Server settings'], rows: zones, empty: 'No DNS server is configured. (DHCP scopes are under Addressing.)' }) });
  // the registry's services (NTP, PTP, AAA, syslog, NAT, load balancing …)
  const reg = new Map<string, H.Inline[][]>();
  for (const d of devs)
    if (d.appServices)
      for (const [id, inst] of byKey(Array.from(d.appServices), (e) => e[0])) {
        if (id === 'gnss') continue; // (its own part, below)
        if (!reg.has(id)) reg.set(id, []);
        const def = serviceDef(id);
        const lists = Object.keys(inst.lists)
          .sort(cmp)
          .map((k) => {
            const l = def && def.lists ? def.lists.find((x) => x.key === k) : undefined;
            // an entry of a list whose definition is not known: none of its values is printed as a secret could be among them
            return `${k}: ${inst.lists[k].map((e) => (l ? valuesText(e, l.params) : '(not shown)')).join(' | ')}`;
          });
        // a service whose definition is not known: its values are not printed (any of them could be a secret)
        (reg.get(id) as H.Inline[][]).push([d.id, def ? valuesText(inst.values, def.params) : '(not shown)', H.join(lists, H.br())]);
      }
  const regRows: H.Inline[][] = [];
  for (const id of Array.from(reg.keys()).sort(cmp)) {
    const def = serviceDef(id);
    for (const r of reg.get(id) as H.Inline[][]) regRows.push([def ? def.label : id, ...r]);
  }
  parts.push({ id: 'svc-registry', title: 'Network services (NTP, PTP, AAA, syslog, NAT, load balancing …)', body: H.table({ columns: ['Service', 'Device', 'Settings', 'Lists'], rows: regRows, empty: 'No device runs such a service.' }) });
  const implied = auto ? autoConnectionsPart(model) : null;
  if (implied) parts.push(implied);
  const sources = timePositionPart(model);
  if (sources) parts.push(sources);
  const apps: H.Inline[][] = [];
  for (const d of devs) for (const a of byKey(d.applications || [], (x) => x.id)) apps.push([d.id, appSummary(a), a.description || '']);
  parts.push({ id: 'svc-apps', title: 'Applications (including MQTT)', body: H.table({ columns: ['Device', 'Application', 'Description'], rows: apps, empty: 'No application is configured.' }) });
  const wifi: H.Inline[][] = [];
  for (const d of devs)
    if (d.wireless)
      for (const w of byKey(d.wireless.networks, (x) => x.id)) {
        const sec = WIFI_SECURITY.find((s) => s.id === w.security);
        wifi.push([d.id, w.ssid || w.id, w.untagged ? 'untagged' : w.vlan !== undefined ? String(w.vlan) : '', w.radio || '', sec ? sec.label : w.security || '', [d.wireless.controller ? 'controller ' + d.wireless.controller : '', w.forwarding ? ` (${w.forwarding})` : '']]);
      }
  parts.push({ id: 'svc-wireless', title: 'Wireless networks', body: [H.table({ columns: ['Device', 'SSID', 'VLAN', 'Radio', 'Security', 'Controller'], rows: wifi, empty: 'No wireless network is configured.' }), wifi.length ? H.para('Passphrases are not printed.', 'muted') : null] });
  // virtualization
  const hv: H.Inline[][] = [];
  for (const d of devs)
    if (d.hypervisor) {
      const h = d.hypervisor;
      const plat = HV_PLATFORMS.find((p) => p.id === h.platform);
      const sw = byKey(h.vswitches, (s) => s.name).map((s) => [H.strong(s.name), ` uplinks ${s.uplinks.join(', ') || '—'}`, s.teaming ? `, ${s.teaming.replace(/_/g, ' ')}` : '', s.portGroups.length ? '; port groups ' + byKey(s.portGroups, (p) => p.name).map((p) => `${p.name}${p.guestTagging ? ' (guest tagging)' : p.vlans.length ? ' (VLAN ' + vlanRangesText(vlanIds(p.vlans)) + ')' : ''}`).join(', ') : '']);
      const guests = devs.filter((g) => g.host === d.id).map((g) => g.id);
      hv.push([d.id, plat ? plat.label : h.platform || '', h.cluster || '', [h.cpu !== undefined ? `${h.cpu} cores ` : '', h.ram || ''], H.join(sw, H.br()), guests.join(', ')]);
    }
  for (const d of devs)
    if (d.containerEngine) {
      const c = d.containerEngine;
      const eng = CONTAINER_ENGINES.find((e) => e.id === c.engine);
      const nets = byKey(c.networks, (n) => n.name).map((n) => `${n.name} (${n.driver || '—'}${n.subnet ? ' ' + n.subnet : ''})`);
      hv.push([d.id, eng ? eng.label : c.engine || 'Container engine', '', '', H.join(nets, H.br()), devs.filter((g) => g.host === d.id).map((g) => g.id).join(', ')]);
    }
  const guests = devs.filter((g) => g.host || g.cloudInstance).map((g) => [g.id, deviceTypeLabel(g.type), g.host || (g.cloudInstance ? 'cloud instance' : ''), g.guestOs || g.image || '', [g.vcpu !== undefined ? `${g.vcpu} vCPU ` : '', g.ram || '']]);
  parts.push({
    id: 'svc-virtual',
    title: 'Virtualization',
    body: [
      H.table({ caption: 'Hosts', columns: ['Host', 'Platform or engine', 'HA cluster', 'Resources', 'Virtual switches or container networks', 'Guests'], rows: hv, empty: 'No hypervisor or container engine is configured.' }),
      H.table({ caption: 'Guests', columns: ['Guest', 'Type', 'Host', 'OS or image', 'Resources'], rows: guests, empty: 'No virtual machine or container.' }),
    ],
  });
  const clouds = byKey(
    model.groups.filter((g) => CLOUD_GROUP_KINDS.some((k) => k.id === g.kind)),
    (g) => groupPath(model, g.id),
  );
  parts.push({ id: 'svc-cloud', title: 'Public cloud', body: H.table({ columns: ['Group', 'Kind', 'Devices'], rows: clouds.map((g) => [groupPath(model, g.id), groupKindText(g), devs.filter((d) => d.group === g.id).map((d) => d.id).join(', ')]), empty: 'The model has no public cloud groups.' }) });
  return { id: 'services', title: 'Services', landscape: true, body: [H.para('The network services the model configures. DHCP scopes are listed under Addressing; VPN gateways and Security gateways under Security.')], parts };
}

// ------------------------------------------------------------------ 8 security

function securitySection(model: Model): H.DocSection {
  const parts: H.DocPart[] = [];
  const devs = devicesSorted(model);
  const zones: H.Inline[][] = [];
  const fw: H.Html[] = [];
  for (const d of devs) {
    const p = d.policy;
    if (!p) continue;
    for (const z of byKey(p.zones, (x) => x.name)) zones.push([d.id, z.name, z.interfaces.slice().sort(cmp).join(', ')]);
    fw.push(
      H.heading([deviceName(model, d.id), ' · ', deviceTypeLine(d)], 4),
      H.para([p.enabled === undefined ? H.span('warn', 'enabled: not stated (not evaluated)') : p.enabled ? 'Enabled' : H.span('warn', 'disabled (filters nothing)'), ' · Default action: ', p.defaultAction === 'deny' ? H.span('ok', 'deny') : p.defaultAction === 'allow' ? H.span('warn', 'allow') : H.span('warn', 'not written'), ' · ', p.stateful === undefined ? 'stateful: not written' : p.stateful ? 'stateful' : 'stateless']),
      ...(p.filterGroups.length ? [H.para(['Filter groups: ', p.filterGroups.map((g) => `${g.name} (${g.bind.map((b) => `${b.at} ${b.dir}`).join(', ') || 'bound nowhere'})`).join('; ')])] : []),
      H.table({ columns: [{ label: '#', numeric: true }, 'Row (in its order: the first that decides wins)'], rows: p.rules.map((r, k) => [String(k + 1), policyRuleText(r)]), empty: 'No rows: the default action applies to everything.' }),
    );
  }
  parts.push({ id: 'sec-zones', title: 'Zones', body: H.table({ columns: ['Device', 'Zone', 'Interfaces'], rows: zones, empty: 'No policy defines zones.' }) });
  parts.push({ id: 'sec-policy', title: 'Firewalls and policies', body: fw.length ? fw : [nothing('No device has a network policy.')] });
  const ids = devs.filter((d) => capabilities(d).inspection || d.portPairs.length);
  parts.push({
    id: 'sec-inline',
    title: 'IDS/IPS and inline devices',
    body: H.table({ columns: ['Device', 'Type and mode', 'Port pairs', 'Management'], rows: ids.map((d) => [d.id, deviceTypeLine(d), H.join(d.portPairs.map((p) => `${p.a} ${p.direction === 'a_to_b' ? '→' : '↔'} ${p.b}${p.copy.length ? ' (copy to ' + p.copy.join(', ') + ')' : ''}`), H.br()), d.management.slice().sort(cmp).join(', ')]), empty: 'The model has no IDS/IPS or inline devices.' }),
  });
  const sep: H.Html[] = [];
  for (const d of devs) {
    const s = d.separation;
    if (!s) continue;
    const impl = SEPARATION_IMPLEMENTATIONS.find((x) => x.id === s.implementation);
    sep.push(
      H.heading(deviceName(model, d.id), 4),
      H.pairs([
        ['Implementation', impl ? impl.label : s.implementation || ''],
        ['Domains', H.join(byKey(s.domains, (x) => x.name).map((x) => `${x.name} (${x.interfaces.join(', ')})`), H.br())],
        ['Permitted directions', s.directions.map((x) => `${x.from} → ${x.to}`).join(', ')],
      ]),
      H.table({ columns: ['Rule', 'From → to', 'Source', 'Destination', 'Protocol and ports', 'Profile'], rows: s.rules.map((r) => [r.id, `${r.from} → ${r.to}`, r.source, r.destination, `${r.protocol}${r.ports ? ' ' + r.ports : ''}`, r.profile || '']), empty: 'No transfer rule.' }),
    );
  }
  parts.push({ id: 'sec-gateways', title: 'Security gateways', body: sep.length ? sep : [nothing('The model has no Security gateways.')] });
  const vpn: H.Inline[][] = [];
  for (const d of devs) {
    const v = d.vpn;
    if (!v) continue;
    const op = VPN_OPERATIONS.find((x) => x.id === v.operation);
    const tech = VPN_TECHNOLOGIES.find((x) => x.id === v.technology);
    const tunnels = v.tunnels
      .slice()
      .sort(cmp)
      .map((t) => {
        const i = model.index.interfaces.get(ifName(d.id, t));
        return `${t}${i && i.source ? ' (source ' + i.source.text + ')' : ''}${i && i.destination ? ' to ' + i.destination.text : ''}`;
      });
    vpn.push([d.id, op ? op.label : v.operation || '', tech ? tech.label : v.technology || '', H.join(tunnels, H.br()), [v.listener ? 'listens on ' + v.listener : '', v.pool ? ' pool ' + v.pool : ''], v.protected.slice().sort(cmp).join(', ')]);
  }
  parts.push({ id: 'sec-vpn', title: 'VPN gateways and IPsec', body: H.table({ columns: ['Device', 'Operation', 'Technology', 'Tunnels', 'Remote access', 'Protected networks'], rows: vpn, empty: 'The model has no VPN gateways.' }) });
  return { id: 'security', title: 'Security', landscape: true, body: [H.para('Zones and boundaries, every network policy with its rules in their order, inline security devices, Security gateways and VPN gateways, as configured. NAT is listed under Services with the other network services.')], parts };
}

// ------------------------------------------------------------------ 9 multicast and interconnects

function multicastSection(model: Model): H.DocSection {
  const rows: H.Inline[][] = [];
  for (const d of devicesSorted(model))
    for (const i of byKey(d.interfaces.concat(d.logical), (x) => x.id)) {
      const m = i.multicast;
      if (!m || (!m.joins.length && !m.streams.length)) continue;
      rows.push([ifName(d.id, i.id), H.join(byKey(m.joins, (j) => j.group).map((j) => `${j.group}${j.sources.length ? ' (sources: ' + j.sources.join(', ') + ')' : ''}`), H.br()), H.join(byKey(m.streams, (s) => s.group + ':' + s.port).map((s) => `${s.group}:${s.port}, ${s.size} B every ${s.interval} ms`), H.br())]);
    }
  const pim = devicesSorted(model).filter((d) => d.services.some((s) => s.id === 'pim'));
  const ics = byKey(model.interconnects, (x) => x.id);
  // the class column and the power summary only when a model has a signal or power interconnect (a data-only model's report stays as it was)
  const classes = ics.some((c) => c.class !== 'data');
  const power = ics.filter((c) => c.class === 'power');
  // the parts columns and tables only when a cable has parts or a split (a model without them keeps its report as it was)
  const withParts = ics.some((c) => partsOf(c).length || c.split);
  const partsCell = (c: Model['interconnects'][number]): H.Inline => {
    if (!c.split) return partsLine(partsOf(c));
    const s = c.split;
    return H.join([
      partsOf(c).length ? 'trunk: ' + partsLine(partsOf(c)) : 'trunk: no parts',
      `split: ${splitName(s)}`,
      ...s.legs.map((g, j) => `leg ${j + 1} to ${g.end}${g.label ? ' (' + g.label + ')' : ''}${(g.parts || []).length ? ': ' + partsLine(g.parts || []) : ''}`),
    ], H.br());
  };
  const linksWithParts = byKey(model.links.filter((l) => partsOf(l).length), (x) => x.id);
  const lenCell = (m: number | null): string => (m === null ? '' : metresText(m));
  return {
    id: 'multicast',
    title: 'Multicast and non-IP interconnects',
    body: [
      H.heading('Multicast'),
      H.table({ columns: ['Interface', 'Joins (groups)', 'Sends (streams)'], rows, empty: 'No interface joins or sends multicast.' }),
      pim.length ? H.para(['PIM is enabled on ', pim.map((d) => d.id).join(', '), '; its rendezvous points are under Routing.']) : null,
      H.heading('Non-IP interconnects'),
      H.table({
        columns: ['Interconnect', ...(classes ? ['Class'] : []), 'Technology', 'Protocol', 'Topology', 'Connector', ...(withParts ? ['Parts'] : []), classes ? 'Attachments (device:port, role, direction)' : 'Attachments (device:port, role, data)', 'Description', 'Attributes'],
        rows: ics.map((c) => [c.label ? [c.label, ' ', H.span('muted', `(${c.id})`)] : c.id, ...(classes ? [IC_CLASS_TEXT[c.class]] : []), `${c.technology.name}${c.technology.version ? ' ' + c.technology.version : ''}`, c.protocol ? `${c.protocol.name}${c.protocol.version ? ' ' + c.protocol.version : ''}` : '', c.topology.replace(/_/g, ' '), c.connector || '', ...(withParts ? [partsCell(c)] : []), H.join(byKey(c.endpoints, (e) => e.device + ':' + e.port).map((e) => `${ifName(e.device, e.port)} (${e.role.replace(/_/g, ' ')}${c.class === 'power' ? '' : c.class === 'signal' ? ', ' + SIGNAL_DATA_TEXT[e.data].toLowerCase() : ', ' + e.data})`), H.br()), c.description || '', attrsOf(c.attrs)]),
        empty: 'The model has no non-IP interconnects.',
      }),
      ...(linksWithParts.length
        ? [H.table({
            caption: 'Cables with passive parts (from end A to end B)',
            columns: ['Cable', 'Ends', 'Parts', { label: 'Length', numeric: true }],
            rows: linksWithParts.map((l) => [l.cable || l.id, `${l.a.iface !== undefined ? ifName(l.a.device, l.a.iface) : l.a.device} – ${l.b.iface !== undefined ? ifName(l.b.device, l.b.iface) : l.b.device}`, partsLine(partsOf(l)), lenCell(totalLengthM(partsOf(l)))]),
          })]
        : []),
      ...(power.length
        ? [H.table({
            caption: 'Power: supplies and the loads they feed',
            columns: ['Power line', 'Technology', 'Supplied by', 'Feeds'],
            rows: power.map((c) => [c.label ? [c.label, ' ', H.span('muted', `(${c.id})`)] : c.id, c.technology.name, H.join(byKey(c.endpoints.filter((e) => e.role === 'supply'), (e) => e.device + ':' + e.port).map((e) => ifName(e.device, e.port)), H.br()), H.join(byKey(c.endpoints.filter((e) => e.role === 'load'), (e) => e.device + ':' + e.port).map((e) => ifName(e.device, e.port)), H.br())]),
          })]
        : []),
    ],
  };
}

// ------------------------------------------------------------------ 10 demands

function demandsSection(model: Model): H.DocSection {
  if (!model.demands.length) return { id: 'demands', title: 'Traffic demands', body: [nothing('The model states no traffic demands.')] };
  const cap = capacityAnalysis(model);
  const verdict = (v: string): H.Html => (v === 'fits' ? H.span('ok', 'fits') : v === 'exceeds' ? H.span('bad', 'exceeds a link') : v === 'distribution' ? H.span('warn', 'depends on how it is shared') : H.span('muted', v === 'not-applicable' ? 'not applicable' : 'unknown'));
  const rows = byKey(
    cap.demands.filter((r) => r.demand.source === 'demand'),
    (r) => r.demand.id,
  ).map((r) => [r.demand.label && r.demand.label !== r.demand.id ? [r.demand.label, ' ', H.span('muted', `(${r.demand.id})`)] : r.demand.id, [r.ends || `${r.demand.from} → ${r.demand.to}`, ...(r.demand.service ? [H.br(), r.demand.service] : r.connectivity === 'lost' ? [] : [H.br(), H.span('muted', DEMAND_NOT_CHECKED)])], bpsText(r.demand.bps), r.connectivity === 'retained' ? `${plural(r.paths, 'path')}` : r.connectivity === 'lost' ? H.span('bad', 'no path') : H.span('muted', 'unknown'), verdict(r.verdict), [r.text, r.perFlow ? [H.br(), r.perFlow] : '']]);
  const over = byKey(
    cap.loads.filter((l) => l.verdict !== 'fits'),
    (l) => l.resource.id,
  ).map((l) => [l.resource.what, l.resource.direction || '', l.resource.capacity !== null ? bpsText(l.resource.capacity) : H.span('muted', 'speed not known'), bpsText(l.worst), verdict(l.verdict), l.demands.slice().sort(cmp).join(', ')]);
  return {
    id: 'demands',
    title: 'Traffic demands',
    landscape: true,
    body: [
      H.para('Each demand of the model traced over the configured paths (the path tracer of Trace path), with the link that decides whether it fits: the bottleneck.'),
      H.table({ columns: ['Demand', 'From → to', { label: 'Bandwidth', numeric: true }, 'Paths', 'Verdict', 'Bottleneck'], rows }),
      H.table({ caption: 'Links that do not certainly fit (all demands together)', columns: ['Link', 'Direction', { label: 'Speed', numeric: true }, { label: 'Load (worst case)', numeric: true }, 'Verdict', 'Demands'], rows: over, empty: 'Every link carries its demands.' }),
      H.note([STATIC_NOTE, ' ', cap.assumptions.join(' ')]),
    ],
  };
}

// ------------------------------------------------------------------ 11 resilience

function resilienceSection(model: Model, spofs: ReturnType<typeof singlePointsOfFailure>): H.DocSection {
  const rows = spofRows(model, spofs).map((r) => [r.element, r.type, r.cuts, r.relations, r.paths ? String(r.paths) : '']);
  const doms = byKey(model.failureDomains, (d) => d.id).map((d) => {
    const k = FAILURE_DOMAIN_KINDS.find((x) => x.id === d.kind);
    return [d.label && d.label !== d.id ? [d.label, ' ', H.span('muted', `(${d.id})`)] : d.id, k ? k.label : d.kind, d.members.slice().sort(cmp).join(', '), d.description || ''];
  });
  const exps = byKey(model.experiments, (e) => e.id).map((e) => [e.name && e.name !== e.id ? [e.name, ' ', H.span('muted', `(${e.id})`)] : e.id, e.scope.kind === 'entire' ? 'entire architecture' : `${e.scope.kind}${e.scope.value ? ' ' + e.scope.value : ''}`, `${Math.round(e.duration / 1000)} s`, `${plural(e.actions.length, 'action')}, ${plural(e.observations.length, 'observation')}`, e.description || '', e.problems.length ? H.span('warn', e.problems.join('; ')) : '']);
  return {
    id: 'resilience',
    title: 'Resilience',
    body: [
      H.heading('Single points of failure'),
      H.para('Each device, cable, aggregate or virtual switch whose failure alone cuts devices off from the rest of the network, takes relations down or ends paths between devices that stay up (the weak spots of Analyze; a path is an ordered pair of addressed devices, there and back). The services and requirements each one breaks are not evaluated.'),
      H.table({ columns: ['Element', 'Type', 'Cuts off', 'Relations down', { label: 'Paths lost', numeric: true }], rows, empty: model.devices.length ? 'No single device, cable or aggregate cuts anything off.' : 'The model has no devices.' }),
      H.heading('Failure domains'),
      H.table({ columns: ['Domain', 'Kind', 'Members', 'Description'], rows: doms, empty: 'The model defines no failure domains.' }),
      H.heading('Saved experiments'),
      H.table({ columns: ['Experiment', 'Scope', { label: 'Duration', numeric: true }, 'Steps', 'Description', 'Can’t run because'], rows: exps, empty: 'The model has no saved experiments.' }),
      exps.length ? H.para('Experiments run in the protocol simulation; their results are not part of this report.', 'muted') : null,
      H.note(STATIC_NOTE),
    ],
  };
}

// ------------------------------------------------------------------ 12 requirements and findings

function requirementsSection(model: Model, run: ReturnType<typeof evaluateExpectations> | null, findings: Issue[], problems: Issue[]): H.DocSection {
  const vText = (v: string): H.Html => H.span(v === 'satisfied' ? 'ok' : v === 'violated' ? 'bad' : 'warn', verdictText(v as 'satisfied', 'check'));
  const reqs = run
    ? byKey(run.results, (r) => r.id).map((r) => {
        const e = model.expectations.find((x) => x.id === r.id);
        return [r.name && r.name !== r.id ? [r.name, ' ', H.span('muted', `(${r.id})`)] : r.id, e ? expectLine(e) : '', vText(r.verdict), [r.reason, r.detail.length ? [H.br(), H.join(r.detail, H.br())] : '']];
      })
    : [];
  const fRows = findings.map((is) => {
    const p = presentFinding(issueFinding(is));
    return [sevSpan(is.severity), CLASS_TEXT[p.cls], p.check, [p.problem, p.consequence ? [H.br(), H.span('muted', p.consequence)] : ''], (is.refs || []).map((r) => r.replace(/^[a-z]+:/, '')).join(', '), p.action];
  });
  return {
    id: 'requirements',
    title: 'Requirements and findings',
    landscape: true,
    body: [
      H.heading('Design requirements'),
      H.table({ columns: ['Requirement', 'What it requires', { label: 'Verdict', nowrap: true }, 'Reason'], rows: reqs, empty: 'The model has no saved design requirements.' }),
      H.heading('Consistency findings'),
      H.para('What the consistency checks find in the configuration, most severe first, as the Problems tab shows them.'),
      H.table({ columns: [{ label: 'Severity', nowrap: true }, 'Class', 'Check', 'Finding', 'Concerns', 'Next step'], rows: fRows, empty: 'The consistency checks find nothing.', className: 'compact' }),
      H.heading('Problems in the model file'),
      H.table({ columns: ['Severity', 'Where', 'Problem'], rows: problems.map((is) => [sevSpan(is.severity), H.code(is.path || '(document)'), is.message]), empty: 'The model file has no errors or warnings.' }),
      H.note(STATIC_NOTE),
    ],
  };
}

// ------------------------------------------------------------------ 13 assumptions

function assumptionsSection(model: Model): H.DocSection {
  const ends = model.links.flatMap((l) => [l.a, l.b]);
  const counts: Array<[string, number]> = [
    ['Devices without a type (generic)', model.devices.filter((d) => d.type === NO_DEVICE_TYPE).length],
    ['Devices in no location (group), guests aside', model.devices.filter((d) => !d.group && !d.host).length],
    ['Cables without a speed', model.links.filter((l) => !l.speed).length],
    ['Cables without a cable id or label', model.links.filter((l) => !l.cable && !l.label).length],
    ['Cable ends without a port', ends.filter((e) => !e.iface).length],
    ['Cable ends without a port speed', ends.filter((e) => !e.speed).length],
    ['Ports without a cable', model.devices.reduce((n, d) => n + d.interfaces.filter((i) => !model.index.ifaceLink.has(ifName(d.id, i.id))).length, 0)],
    ['Networks without a VLAN', model.networks.filter((n) => n.vlan === undefined).length],
    ['Routers and Layer 3 devices without a router ID', model.devices.filter((d) => d.services.length && !d.routerId).length],
  ];
  return {
    id: 'assumptions',
    title: 'Assumptions and limits',
    body: [
      H.para(['This report is generated from the model, the configured design: ', H.strong('every result is a static analysis of what the model states'), '. It does not observe a running network: a route, an adjacency or a reachable service here means the configuration provides for it, not that it works on the devices. A value the model leaves out is shown as “—” and is never taken as fine.']),
      H.table({ caption: 'What the model leaves unknown', columns: ['What', { label: 'Count', numeric: true }], rows: counts.map(([k, n]) => [k, String(n)]) }),
      H.para('The model format has no keys for a cable’s length or connector, transceivers, rack units, hardware models or serial numbers. Where they are written as free-form attributes (attrs), this report shows them as written, under Attributes.'),
      H.para('What NetAtlas analyses and what it leaves out is listed in its documentation, docs/LIMITATIONS.md, in the NetAtlas repository.'),
      H.para('Not in this report: the protocol simulation and its results, the simulation’s timing parameters, the diagrams’ positions, and the services and requirements each single point of failure breaks (NetAtlas does not evaluate them).'),
    ],
  };
}

// ------------------------------------------------------------------ 14 appendix

function appendixSection(model: Model): H.DocSection {
  const rows: H.Inline[][] = [];
  const add = (kind: string, id: string, doc: string[] | undefined): void => {
    for (const d of doc || []) rows.push([kind, id, H.docLink(d, model.docBase), docHref(d, model.docBase) ? '' : H.span('muted', 'not a valid link')]);
  };
  for (const g of byKey(model.groups, (x) => x.id)) add('Group', g.id, g.doc);
  for (const d of byKey(model.devices, (x) => x.id)) add('Device', d.id, d.doc);
  for (const l of byKey(model.links, (x) => x.id)) add('Cable', l.id, l.doc);
  for (const n of byKey(model.networks, (x) => x.id)) add('Network', n.id, n.doc);
  for (const r of byKey(model.relations, (x) => x.id)) add('Relation', r.id, r.doc);
  for (const c of byKey(model.interconnects, (x) => x.id)) add('Interconnect', c.id, c.doc);
  return {
    id: 'appendix',
    title: 'Appendix: documentation links',
    body: [
      H.table({ columns: ['Object', 'Id', 'Link', ''], rows, empty: 'The model has no documentation links.' }),
      rows.length ? H.para(model.docBase ? ['Relative links are resolved against the model’s doc_base ', H.code(model.docBase), '.'] : 'A relative link is shown as text: without a doc_base in the model it has no address of its own.', 'muted') : null,
    ],
  };
}

/** The saved views in the report's order: by name, then id (never the file's order). */
export function reportViews(model: Model): SavedView[] {
  return model.views.slice().sort((a, b) => cmp(a.name, b.name) || cmp(a.id, b.id));
}

/** A saved view's caption in the report. */
export function viewCaption(v: SavedView): string {
  return (v.description ? v.description + ' · ' : '') + viewSummary(v);
}
