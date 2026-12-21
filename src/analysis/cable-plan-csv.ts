/**
 * The cable list and the port list as CSV (RFC 4180, CRLF), for label
 * printers, ERP and test tools. One row per cable, one per physical port;
 * a header row; a stable column order; the free-form `attrs` keys as extra
 * columns, sorted by key ("attr:<key>"; in the port list the device's own
 * attrs follow as "device_attr:<key>", repeated on each of its ports). Every cell goes through
 * model/csv.ts: text cells neutralise a formula, numbers stay numbers.
 * An empty cell means the model holds no value, never a success.
 * Several values in one cell are joined with ", " (never ";": a spreadsheet in a locale that separates with ";" would split the cell).
 */
import { Model } from '../model/types';
import { csvNumber, csvText } from '../model/csv';
import { markInvisible } from '../model/html-doc';
import { CablePlan, CableRow, PlanEnd, PortRow, NONE, buildCablePlan, locationText } from './cable-plan';

/** A text cell: invisible and reordering characters are shown as ⟨U+XXXX⟩ (as in the HTML plan), then neutralised and quoted. */
const T = (s: string): string => csvText(markInvisible(s));
const N = (s: string): string => (s === '' ? '' : csvNumber(Number(s)));
const attrCell = (attrs: Array<[string, string]>, key: string): string => T(attrs.filter((a) => a[0] === key).map((a) => a[1]).join(', '));
const loc = (p: string[]): string => T(p.length ? locationText(p) : '');

function endCells(e: PlanEnd): string[] {
  return [loc(e.location), T(e.device), T(e.deviceLabel), T(e.deviceType), T(e.port), T(e.speed), T(e.duplex), T(e.aggregate), T(e.mode), T(e.vlans), N(e.native), T(e.addresses.join(', '))];
}
const END_HEAD = ['location', 'device', 'device_label', 'device_type', 'port', 'port_speed', 'port_duplex', 'aggregate', 'mode', 'vlans', 'native_vlan', 'addresses'];

export const CABLE_COLUMNS = ['cable_id', 'cable_id_source', 'entry_id', 'kind', 'label', 'medium', 'speed', 'direction', 'wireless_network', 'technology']
  .concat(END_HEAD.map((h) => 'a_' + h), END_HEAD.map((h) => 'b_' + h))
  .concat(['further_ends', 'label_a', 'label_b', 'findings', 'description', 'documentation', 'via', 'length_m', 'split', 'leg', 'leg_label']);

export const PORT_COLUMNS = ['location', 'device', 'device_label', 'device_type', 'port', 'port_label', 'non_ip', 'status', 'cable_id', 'far_end', 'port_speed', 'port_duplex', 'cable_speed', 'mode', 'vlans', 'native_vlan', 'aggregate', 'addresses', 'mtu', 'management', 'settings', 'description'];

/** The cable list of a plan. */
export function cableListCsvOf(plan: CablePlan): string {
  const head = CABLE_COLUMNS.map(T).concat(plan.cableAttrKeys.map((k) => T('attr:' + k)));
  const lines = [head.join(',')];
  const num = (m: number | null): string => (m === null ? '' : csvNumber(Math.round(m * 1000) / 1000));
  for (const c of plan.cables as CableRow[]) {
    // a split cable is one row per leg: each is a whole way from the trunk end to a leg's end (its parts: the trunk's, then the leg's)
    const ways: Array<{ b: PlanEnd; labelB: string; via: string; len: number | null; leg: string; legLabel: string }> = c.legs.length
      ? c.legs.map((g, j) => ({ b: g.end, labelB: g.labelText, via: g.channelVia, len: g.lengthM, leg: String(j + 1), legLabel: g.label }))
      : [{ b: c.b, labelB: c.labelB, via: c.via, len: c.lengthM, leg: '', legLabel: '' }];
    for (const w of ways) {
      const cells = [T(c.cableId), T(c.cableIdSource), T(c.id), T(c.kind), T(c.label), T(c.medium), T(c.speed), T(c.direction), T(c.wirelessNetwork), T(c.technology)]
        .concat(endCells(c.a), endCells(w.b))
        .concat([T(c.more.join(', ')), T(c.legs.length ? `${c.cableId} ${c.a.device}:${c.a.port || NONE} → ${w.b.device}:${w.b.port || NONE}` : c.labelA), T(w.labelB), T(c.findings.join(', ')), T(c.description), T(c.doc.join(', '))])
        .concat([T(w.via), num(w.len), T(c.split), N(w.leg), T(w.legLabel)])
        .concat(plan.cableAttrKeys.map((k) => attrCell(c.attrs, k)));
      lines.push(cells.join(','));
    }
  }
  return lines.join('\r\n') + '\r\n';
}

/** The port list of a plan. */
export function portListCsvOf(plan: CablePlan): string {
  const head = PORT_COLUMNS.map(T).concat(plan.portAttrKeys.map((k) => T('attr:' + k)), plan.deviceAttrKeys.map((k) => T('device_attr:' + k)));
  const lines = [head.join(',')];
  // the device's own attributes, repeated on each of its ports (the plan has no device list)
  const devAttrs = new Map<string, Array<[string, string]>>();
  for (const s of plan.sheets) for (const d of s.devices) devAttrs.set(d.device, d.attrs);
  for (const p of plan.ports as PortRow[]) {
    const cells = [loc(p.location), T(p.device), T(p.deviceLabel), T(p.deviceType), T(p.port), T(p.portLabel), T(p.opaque ? 'yes' : 'no'), T(p.free ? 'free' : 'used'), T(p.cables.join(', ')), T(p.farEnds.join(', ')), T(p.speed), T(p.duplex), T(p.cableSpeed), T(p.mode), T(p.vlans), N(p.native), T(p.aggregate), T(p.addresses.join(', ')), N(p.mtu), T(p.management ? 'yes' : 'no'), T(p.settings.join(', ')), T(p.description)].concat(
      plan.portAttrKeys.map((k) => attrCell(p.attrs, k)),
      plan.deviceAttrKeys.map((k) => attrCell(devAttrs.get(p.device) || [], k)),
    );
    lines.push(cells.join(','));
  }
  return lines.join('\r\n') + '\r\n';
}

/** One row per cable and interconnect. */
export function cableListCsv(model: Model): string {
  return cableListCsvOf(buildCablePlan(model));
}

/** One row per physical port (and non-IP port), cabled or free. */
export function portListCsv(model: Model): string {
  return portListCsvOf(buildCablePlan(model));
}
