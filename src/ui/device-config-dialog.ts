/**
 * The dialog of "Export device configuration…": what the file will not carry
 * (reported), and what blocks it (no file is made while anything does). Text
 * only: every value is a text node.
 */
import type { DcFinding, DeviceConfigResult } from '../analysis/device-config';
import type { DialogOpts } from './dialogs';
import { el } from './dom';

function list(doc: Document, id: string, items: DcFinding[]): HTMLElement {
  return el(doc, 'ul', { id, class: 'dc-list' }, items.map((f) => el(doc, 'li', {}, [el(doc, 'code', {}, [f.what]), ': ' + f.why])));
}

/** The parts of a device's configuration, in the order the dialog lists them: a title and the first segments of a path (`what`) that belong to it. */
const AREAS: Array<{ title: string; keys: string[] }> = [
  { title: 'Interfaces and VLANs', keys: ['interfaces', 'signal_ports', 'vlan_names', 'vlans', 'port_pairs', 'management'] },
  { title: 'Routing', keys: ['protocols', 'routes'] },
  { title: 'Filter rules and NAT', keys: ['policy', 'communication_matrix', 'nat', 'nat_rules'] },
  { title: 'Services', keys: ['services', 'dns_names'] },
  { title: 'Settings and users', keys: ['settings', 'users', 'roles', 'passthrough'] },
  { title: 'Relations', keys: ['relations'] },
];
const OTHER = 'The device itself';

/** Up to this many entries, every part of the list is open from the start. */
const OPEN_UP_TO = 8;

export interface LeftOut {
  title: string;
  /** the entries of the part (not the lines: entries with one reason share a line) */
  count: number;
  lines: Array<{ whats: string[]; why: string }>;
}

/** What the file leaves out, by part of the configuration; entries with the same reason are one line. The order within a part is the export's. */
export function leftOutByArea(items: DcFinding[]): LeftOut[] {
  const by = new Map<string, DcFinding[]>();
  for (const f of items) {
    const first = f.what.split('.')[0];
    const area = AREAS.filter((a) => a.keys.indexOf(first) >= 0)[0];
    const title = area ? area.title : OTHER;
    by.set(title, (by.get(title) || []).concat(f));
  }
  const out: LeftOut[] = [];
  for (const title of [OTHER].concat(AREAS.map((a) => a.title))) {
    const list = by.get(title);
    if (!list) continue;
    const lines = new Map<string, string[]>();
    for (const f of list) lines.set(f.why, (lines.get(f.why) || []).concat(f.what));
    out.push({ title, count: list.length, lines: Array.from(lines, ([why, whats]) => ({ whats, why })) });
  }
  return out;
}

/** The list of what the file leaves out: one foldable part per area, each line a reason and the paths it is about (many ports can share one). */
function leftOut(doc: Document, items: DcFinding[]): HTMLElement {
  return el(doc, 'div', { id: 'dc-not' }, leftOutByArea(items).map((a) =>
    el(doc, 'details', { class: 'dc-area', ...(items.length <= OPEN_UP_TO ? { open: '' } : {}) }, [
      el(doc, 'summary', {}, [`${a.title} (${a.count})`]),
      el(doc, 'ul', { class: 'dc-list' }, a.lines.map((l) => {
        const paths: Array<Node | string> = [];
        l.whats.forEach((w, i) => paths.push(...(i ? [', '] : []), el(doc, 'code', {}, [w])));
        return el(doc, 'li', {}, [l.why + ': ', ...paths]);
      })),
    ])));
}

/** The dialog for one result: a Download button only when nothing blocks. */
export function deviceConfigDialog(doc: Document, res: DeviceConfigResult, fileName: string): DialogOpts {
  const body: Array<Node | string> = [];
  if (res.blockers.length) {
    body.push(el(doc, 'p', { id: 'dc-blocked', role: 'alert' }, [`${res.device} cannot be exported yet: leaving out what follows could change what the device allows. Fix it in the model, then export again.`]));
    body.push(el(doc, 'h3', {}, [`Blocking (${res.blockers.length})`]), list(doc, 'dc-blockers', res.blockers));
  } else body.push(el(doc, 'p', { id: 'dc-ready' }, [`The configuration of ${res.device} is ready: only what the model states, no defaults and no secrets. File: ${fileName}`]));
  if (res.notRepresented.length) {
    body.push(el(doc, 'h3', {}, [`Not in the file (${res.notRepresented.length})`]), leftOut(doc, res.notRepresented));
    body.push(el(doc, 'p', { class: 'help small' }, ['The model holds these, the file does not. The same list is in the file, under not_represented.']));
  }
  const buttons: DialogOpts['buttons'] = [{ label: 'Close', value: 'cancel' }];
  if (!res.blockers.length) buttons.push({ label: 'Download', value: 'download', kind: 'primary' });
  return { title: `Export device configuration: ${res.device}`, body, buttons, className: 'dc-dialog' };
}
