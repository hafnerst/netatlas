/**
 * The cable and port plan as one standalone, printable document, HTML or
 * PDF (one document tree, model/doc-tree.ts, for both), for whoever
 * installs, tests and builds the system. Built on the shared
 * document writer (model/html-doc.ts): every model value is escaped text,
 * only validated documentation links become links, there is no script and no
 * external reference, and no time in the output (the same model gives the
 * same bytes).
 *
 * It states what it is: the configured model, not what is installed. A blank
 * cell means the model holds no value; the Result, Date and Signature columns
 * of the test plan are empty for writing in on paper.
 */
import { Model } from '../model/types';
import { DocSection, DocSpec, Inline, br, docLink, em, htmlDocument, join, list, note, pairs, para, ref, small, span, strong, table, block, code } from '../model/html-doc';
import { fingerprintId } from '../model/fingerprint';
import { pdfDocument } from '../model/pdf-doc';
import { metresText } from '../model/cable-parts';
import { CablePlan, CableRow, PlanEnd, PlanLeg, PortRow, buildCablePlan, locationText } from './cable-plan';

export interface CablePlanMeta {
  /** NetAtlas's version, as shown in the app */
  version: string;
}

const loc = (p: string[]): string => locationText(p);

function endCell(e: PlanEnd): Inline {
  if (e.device === '') return '';
  const settings = [e.speed, e.duplex ? e.duplex + ' duplex' : ''].filter((x) => x).join(', ');
  const l2 = [e.mode, e.vlans ? 'VLAN ' + e.vlans : '', e.native ? 'native ' + e.native : ''].filter((x) => x).join(', ');
  return [
    strong(`${e.device}${e.port ? ':' + e.port : ''}`),
    e.deviceLabel && e.deviceLabel !== e.device ? ' ' + e.deviceLabel : '',
    br(),
    small(loc(e.location)),
    settings ? [br(), settings] : '',
    e.aggregate ? [br(), 'aggregate ' + e.aggregate] : '',
    l2 ? [br(), l2] : '',
    e.addresses.length ? [br(), e.addresses.join(', ')] : '',
  ];
}

function moreCell(attrs: Array<[string, string]>, description: string, doc: string[], base: string | undefined, extra: Inline[] = []): Inline {
  return [
    attrs.length ? pairs(attrs, 'attrs') : '',
    description ? para(description) : '',
    doc.length ? join(doc.map((d) => docLink(d, base)), br()) : '',
    ...extra,
  ];
}

const sectionTitle = (_n: number, s: string): string => s;

/** The document, as text. */
export function cablePlanHtmlOf(model: Model, plan: CablePlan, meta: CablePlanMeta): string {
  return htmlDocument(cablePlanSpec(model, plan, meta));
}

/** The document as a tree, as both files are written from it. */
export function cablePlanSpec(model: Model, plan: CablePlan, meta: CablePlanMeta): DocSpec {
  const base = model.docBase;
  const used = plan.ports.filter((p) => !p.free).length;
  const missingCount = plan.missing.reduce((n, g) => n + g.items.length, 0);

  const summary: DocSection = {
    id: 'summary',
    title: sectionTitle(1, 'Summary'),
    body: [
      para('This plan lists what the configured model says about cables and ports: it is not an inspection of what is installed. A blank or "—" cell means the model holds no value for it, never that the value is fine. Cable length, connector, transceiver, rack unit, model and serial number have no field in the model format: they appear only where the model keeps them as free-form attributes ("More" columns).'),
      table({
        columns: ['Item', { label: 'Count', numeric: true }],
        rows: [
          ['Cables (links)', plan.cables.filter((c) => c.kind === 'link').length],
          ['Non-IP interconnects', plan.cables.filter((c) => c.kind === 'interconnect').length],
          ['Ports', plan.ports.length],
          ['Ports used', used],
          ['Ports free', plan.ports.length - used],
          ['Logical interfaces', plan.logical.length],
          ['Devices', plan.sheets.reduce((n, s) => n + s.devices.length, 0)],
          ['Test lines', plan.tests.length],
          ['Missing facts (see Missing data)', missingCount],
        ],
        className: 'compact',
      }),
      note('Cable id: the cable id written on the link (the "cable" key); if none is written, the link\'s own id is used and listed under Missing data.'),
      ref('missing', 'Go to the missing data'),
    ],
  };

  const bom: DocSection = {
    id: 'bom',
    title: sectionTitle(2, 'Bill of materials'),
    body: [
      table({ caption: 'Cables by medium and speed', columns: ['Medium', 'Speed', { label: 'Count', numeric: true }], rows: plan.bom.cables.map((c) => [c.medium, c.speed, c.count]), empty: 'No cables.', className: 'compact' }),
      ...(plan.bom.parts.length
        ? [table({
            caption: 'Cable parts (connectors, segments, adapters, converters and splits on all cables)',
            columns: ['Part', 'Text', { label: 'Count', numeric: true }, { label: 'Total length', numeric: true }],
            rows: plan.bom.parts.map((p) => [p.kind, p.text, p.count, p.lengthM === null ? (p.unmeasured ? `no length (${p.unmeasured})` : '') : metresText(p.lengthM) + (p.unmeasured ? ` + ${p.unmeasured} without a length` : '')]),
            className: 'compact',
          })]
        : []),
      table({ caption: 'Devices by type', columns: ['Type', { label: 'Count', numeric: true }], rows: plan.bom.devicesByType.map((c) => [c.type, c.count]), empty: 'No devices.', className: 'compact' }),
      table({ caption: 'Devices by location', columns: ['Location', { label: 'Count', numeric: true }], rows: plan.bom.devicesByLocation.map((c) => [loc(c.location), c.count]), empty: 'No devices.', className: 'compact' }),
      table({ caption: 'Ports per device', columns: ['Device', { label: 'Used', numeric: true }, { label: 'Free', numeric: true }], rows: plan.bom.ports.map((p) => [`${p.device}${p.label && p.label !== p.device ? ' (' + p.label + ')' : ''}`, p.used, p.free]), empty: 'No devices.', className: 'compact' }),
    ],
  };

  const legCell = (g: PlanLeg): Inline => [endCell(g.end), g.label ? [br(), em(g.label)] : '', g.via ? [br(), 'via ' + g.via] : '', g.description ? [br(), small(g.description)] : ''];
  const cableRows = (c: CableRow): Inline[] => [
    strong(c.cableId),
    [c.kind === 'interconnect' ? (c.class === 'signal' || c.class === 'power' ? c.class + ' interconnect' : 'interconnect') : '', c.label].filter((x) => x).join(' · '),
    [
      join([c.medium, c.speed, c.direction !== 'both ways' ? c.direction : '', c.wirelessNetwork ? 'Wi-Fi ' + c.wirelessNetwork : '', c.technology], ' · '),
      c.via ? [br(), (c.legs.length ? 'trunk: ' : 'via ') + c.via] : '',
      c.split ? [br(), 'split: ' + c.split] : '',
    ],
    endCell(c.a),
    c.legs.length ? join(c.legs.map(legCell), br()) : endCell(c.b),
    c.legs.length ? [code(c.labelA), ...c.legs.map((g) => [br(), code(g.labelText)])] : [code(c.labelA), br(), code(c.labelB), c.more.length ? [br(), 'also: ' + c.more.join(', ')] : ''],
    moreCell(c.attrs, c.description, c.doc, base, c.findings.length ? [list(c.findings.map((f) => span('warn', f)))] : []),
  ];
  const cables: DocSection = {
    id: 'cables',
    title: sectionTitle(3, 'Cable list'),
    landscape: true,
    body: table({
      columns: ['Cable', 'Label / kind', 'Medium · speed', 'End A', 'End B', 'Label text', 'More and findings'],
      rows: plan.cables.map(cableRows),
      empty: 'The model has no cables.',
      className: 'compact',
    }),
  };

  const portCells = (p: PortRow): Inline[] => [
    strong(p.port),
    p.portLabel,
    p.free ? span('muted', 'free') : p.cables.join(', '),
    p.free ? '' : p.farEnds.join(', '),
    [p.speed, p.duplex].filter((x) => x).join(' ') || (p.cableSpeed ? 'cable ' + p.cableSpeed : ''),
    [p.mode, p.vlans ? 'VLAN ' + p.vlans : '', p.native ? 'native ' + p.native : ''].filter((x) => x).join(', '),
    p.aggregate,
    p.addresses.join(', '),
    p.mtu,
    p.management ? 'management' : '',
    moreCell(p.attrs, p.description, [], base, p.settings.length ? [small(p.settings.join('; '))] : []),
  ];
  const PORT_COLS = ['Port', 'Label', 'Cable', 'Far end', 'Speed', 'Mode · VLANs', 'Aggregate', 'Addresses', 'MTU', 'Use', 'More'];

  const sheetParts = plan.sheets.map((s, i) => ({
    id: 'sheet-' + (i + 1),
    title: s.location.length ? loc(s.location) : 'No location (device without a group)',
    body: block(
      s.devices.map((d) =>
        block([
          para([strong(d.device), d.label !== d.device ? ' ' + d.label : '', ' · ', d.type, d.kind ? ' · ' + d.kind : '', d.role ? ' · ' + d.role : '', ' · ', `${d.used} of ${d.used + d.free} ports used`]),
          d.attrs.length || d.description ? para(moreCell(d.attrs, d.description, [], base)) : null,
          table({ columns: PORT_COLS, rows: d.ports.map(portCells), empty: 'No ports.', className: 'compact' }),
        ]),
      ),
    ),
  }));
  const sheets: DocSection = {
    id: 'sheets',
    title: sectionTitle(4, 'Build sheets'),
    landscape: true,
    body: para('One sheet per location (site › building › room › rack), each device with its ports, the cable on each and the far end. For assembly and cabling.'),
    parts: sheetParts,
  };

  const ports: DocSection = {
    id: 'ports',
    title: sectionTitle(5, 'Port list'),
    landscape: true,
    body: table({
      columns: ['Location', 'Device'].concat(PORT_COLS),
      rows: plan.ports.map((p) => [loc(p.location), strong(p.device)].concat(portCells(p) as never[])),
      empty: 'The model has no ports.',
      className: 'compact',
    }),
  };

  const logical: DocSection = {
    id: 'logical',
    title: sectionTitle(6, 'Logical interfaces'),
    landscape: true,
    body: table({
      columns: ['Location', 'Device', 'Interface', 'Type', 'VRF', 'Addresses', 'Detail', 'MTU', 'More'],
      rows: plan.logical.map((l) => [loc(l.location), l.device, strong(l.id), l.type, l.vrf, l.addresses.join(', '), l.detail, l.mtu, moreCell(l.attrs, l.description, [], base)]),
      empty: 'No loopbacks, VLAN interfaces, tunnels or aggregates.',
      className: 'compact',
    }),
  };

  const tests: DocSection = {
    id: 'tests',
    title: sectionTitle(7, 'Test plan'),
    landscape: true,
    body: [
      para('Every line is derived from the configuration only: it says what the model expects, not what was measured. Fill in Result, Date and Signature on paper.'),
      table({
        columns: ['No.', 'Check', 'Expected', { label: 'Result', blank: true }, { label: 'Date', blank: true }, { label: 'Signature', blank: true }],
        rows: plan.tests.map((t) => [t.id, t.check, t.expected, '', '', '']),
        empty: 'The model gives nothing to test.',
        className: 'compact tests',
      }),
    ],
  };

  const missing: DocSection = {
    id: 'missing',
    title: sectionTitle(8, 'Missing data'),
    body: plan.missing.map((g) =>
      block([
        para([strong(g.title), ' — ', span(g.items.length ? 'warn' : 'ok', g.items.length ? String(g.items.length) : 'none')]),
        g.items.length ? list(g.items.map((i) => code(i))) : null,
      ]),
    ),
  };

  return {
    title: `${plan.title || 'Network'} — cable and port plan`,
    subtitle: 'Cable and port plan',
    meta: [
      ['Model', plan.title],
      ['Description', model.description],
      ['Model format', 'netatlas: ' + model.version],
      ['Made with', 'NetAtlas ' + meta.version],
      ['Basis', 'The configured model (static); not an inspection of installed equipment'],
    ],
    sections: [summary, bom, cables, sheets, ports, logical, tests, missing],
  };
}

/** The cable and port plan of a model as a standalone HTML document. */
export function cablePlanHtml(model: Model, meta: CablePlanMeta): string {
  return cablePlanHtmlOf(model, buildCablePlan(model), meta);
}

/** The cable and port plan of a model as a PDF file: the same document as the HTML. */
export function cablePlanPdf(model: Model, meta: CablePlanMeta): Uint8Array {
  return pdfDocument(cablePlanSpec(model, buildCablePlan(model), meta), { fingerprint: fingerprintId(model) });
}
