/**
 * The rows of the single-component failures (separate measures —
 * requirements, configured dependencies, devices, relations — none summed,
 * each value explicit): the design report's table. spofRows, spofCsv and
 * spofText are pure.
 */
import { DEP_LABEL, DepChange } from '../analysis/dependencies';
import { Spof, SpofCandidate, refLabel } from '../analysis/failure';
import { ResultInfo, exportFooter, exportHeader } from '../analysis/result';
import { ExpChangeKind } from '../analysis/whatif';
import { Model } from '../model/types';
import { csvNumber, csvText } from '../model/csv';

export type SpofSort = 'element' | 'type' | 'reqs' | 'service' | 'cuts' | 'relations';

export interface SpofViewState {
  sort: SpofSort;
  desc: boolean;
  filter: string;
}

export function newSpofViewState(): SpofViewState {
  return { sort: 'reqs', desc: true, filter: '' };
}

/** A requirement a failure affects: its id and name, and how it fares. */
export interface ReqHit {
  id: string;
  name: string;
  change: ExpChangeKind;
}

/** One row of the table. */
export interface SpofRow {
  /** the object it stands for (a device, cable or aggregate interface) */
  ref: string;
  element: string;
  type: string;
  /** the devices cut off, in groups ("a, b; c"), then the guests that go down ("guests: web1, db1") ('' none) */
  cuts: string;
  relations: string;
  devicesCut: number;
  relationsDown: number;
  /** paths lost between devices that stay up */
  paths: number;
  /** devices cut off (guests that go down included) + relations down: kept for the CSV export only, never shown as a measure */
  impact: number;
  /** the configured dependencies that become unavailable (null: not checked yet) */
  service: number | null;
  /** the dependencies whose state can't be determined under it (null: not checked yet) */
  serviceIndet: number | null;
  /** what becomes unavailable, in words */
  serviceText: string;
  /** the saved requirements no longer satisfied (null: not checked yet), and those indeterminate under it */
  reqs: number | null;
  reqsIndet: number | null;
  reqText: string;
  /** the failure it stands for */
  fail: string[];
  /** the order of the report (structural first) */
  rank: number;
}

const TYPE: { [k in Spof['kind']]: string } = { device: 'Device', cable: 'Cable', lag: 'LAG', vswitch: 'Virtual switch', passthrough: 'Passthrough port', interconnect: 'Interconnect' };

/** "esx-01 vSwitch0" for a virtual switch ref. */
function vswitchName(ref: string): string {
  const p = ref.split(':');
  return `${p[1]} ${p.slice(2).join(':')}`;
}

function elementText(model: Model, s: { kind: Spof['kind']; ref: string; fail: string[]; note?: string }): string {
  return s.kind === 'lag'
    ? `${refLabel(model, s.ref)} (${s.fail.length} cables)`
    : s.kind === 'cable' || s.kind === 'interconnect'
      ? s.ref.slice(s.ref.indexOf(':') + 1)
      : s.kind === 'vswitch'
        ? `${vswitchName(s.ref)}${s.note ? ' (' + s.note + ')' : ''}`
        : refLabel(model, s.ref);
}

/** The service impact of a candidate, in words: "DNS: tv, laptop; DHCP: tv:wlan0". */
export function serviceText(changes: DepChange[]): string {
  const lost = changes.filter((c) => c.change === 'unavailable');
  const by = new Map<string, string[]>();
  for (const c of lost) {
    const k = DEP_LABEL[c.dep.kind];
    if (!by.has(k)) by.set(k, []);
    (by.get(k) as string[]).push(c.dep.kind === 'dhcp' ? c.dep.consumerRef.replace(/^iface:/, '') : c.dep.kind === 'application' || c.dep.kind === 'mqtt' ? c.dep.text.split(' → ')[0] : c.dep.consumer);
  }
  return Array.from(by.entries())
    .map(([k, v]) => `${k}: ${v.join(', ')}`)
    .join('; ');
}

/** A requirement change that means it is no longer satisfied. */
export const REQ_LOST: ExpChangeKind[] = ['isolation-violated', 'availability-lost'];

/**
 * The rows of a report: the structural single points (in their order), and
 * the candidates whose failure makes a configured dependency unavailable or
 * a saved requirement no longer satisfied although it cuts nothing off;
 * with each one's service and requirement impact once checked (by
 * candidate ref).
 */
export function spofRows(model: Model, list: Spof[], service: Map<string, DepChange[]> | null = null, cands: SpofCandidate[] = [], reqs: Map<string, ReqHit[]> | null = null): SpofRow[] {
  const fill = (ref: string): Pick<SpofRow, 'service' | 'serviceIndet' | 'serviceText' | 'reqs' | 'reqsIndet' | 'reqText'> => {
    const ch = service ? service.get(ref) : undefined;
    const rq = reqs ? reqs.get(ref) : undefined;
    const lost = rq ? rq.filter((x) => REQ_LOST.indexOf(x.change) >= 0) : [];
    return {
      service: ch ? ch.filter((c) => c.change === 'unavailable').length : null,
      serviceIndet: ch ? ch.filter((c) => c.change === 'indeterminate').length : null,
      serviceText: ch ? serviceText(ch) : '',
      reqs: rq ? lost.length : null,
      reqsIndet: rq ? rq.filter((x) => x.change === 'indeterminate').length : null,
      reqText: lost.map((x) => x.name).join(', '),
    };
  };
  const rows: SpofRow[] = list.map((s, i) => {
    const devicesCut = s.isolated.reduce((n, g) => n + g.length, 0) + s.guests.length + s.powerless.length;
    const cuts = s.isolated.map((g) => g.join(', ')).join('; ');
    return {
      ref: s.ref,
      // the Type column says what it is: a cable by its id alone (not "cable l-1"); a virtual switch with why it is one
      element: elementText(model, s),
      type: TYPE[s.kind],
      cuts: [cuts, s.guests.length ? 'guests: ' + s.guests.join(', ') : '', s.powerless.length ? 'without power: ' + s.powerless.join(', ') : ''].filter((x) => x).join('; '),
      relations: s.relations.join(', '),
      devicesCut,
      relationsDown: s.relations.length,
      paths: s.paths,
      impact: devicesCut + s.relations.length,
      ...fill(s.ref),
      fail: s.fail,
      rank: i,
    };
  });
  if (service || reqs) {
    for (const c of cands) {
      if (rows.some((r) => r.ref === c.ref)) continue;
      const f = fill(c.ref);
      if (!f.service && !f.reqs) continue;
      rows.push({ ref: c.ref, element: elementText(model, c), type: TYPE[c.kind], cuts: '', relations: '', devicesCut: 0, relationsDown: 0, paths: 0, impact: 0, ...f, fail: c.fail, rank: rows.length });
    }
  }
  return rows;
}

const cmpStr = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The rows shown: filtered (every word must occur in the row's text) and sorted; ties keep the report's order. */
export function shownSpofRows(rows: SpofRow[], st: SpofViewState): SpofRow[] {
  const words = st.filter.toLowerCase().split(/\s+/).filter((w) => w);
  const hit = (r: SpofRow): boolean => {
    const text = `${r.element} ${r.type} ${r.cuts} ${r.relations} ${r.serviceText} ${r.reqText}`.toLowerCase();
    return words.every((w) => text.indexOf(w) >= 0);
  };
  const num = (v: number | null): number => (v === null ? -1 : v);
  const key = (r: SpofRow): number | string => (st.sort === 'reqs' ? num(r.reqs) : st.sort === 'service' ? num(r.service) : st.sort === 'element' ? r.element.toLowerCase() : st.sort === 'type' ? r.type : st.sort === 'cuts' ? r.devicesCut : r.relationsDown);
  const out = rows.filter(hit);
  out.sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    const c = typeof ka === 'number' ? (ka as number) - (kb as number) : cmpStr(ka as string, kb as string);
    return (st.desc ? -c : c) || a.rank - b.rank;
  });
  return out;
}

/** The rows as CSV (a header row, then one line per row; the context in every line). Counts are number cells, everything else text cells (model/csv.ts). */
export function spofCsv(rows: SpofRow[], context = 'Configured model · Entire architecture'): string {
  const head = ['element', 'type', 'cuts_off', 'relations_down', 'devices_cut_off', 'relations_down_count', 'paths_lost', 'structural_impact', 'services_unavailable', 'service_impact', 'requirements_unsatisfied', 'requirements', 'context'];
  return [head.join(',')].concat(rows.map((r) => [csvText(r.element), csvText(r.type), csvText(r.cuts), csvText(r.relations), csvNumber(r.devicesCut), csvNumber(r.relationsDown), csvNumber(r.paths), csvNumber(r.impact), r.service === null ? '' : csvNumber(r.service), csvText(r.serviceText), r.reqs === null ? '' : csvNumber(r.reqs), csvText(r.reqText), csvText(context)].join(','))).join('\n') + '\n';
}

/** A measure as an explicit value: a count, None affected, Checking, Not evaluated, with what is indeterminate. */
export function measureText(n: number | null, indet: number | null, running: boolean, unit: [string, string]): string {
  if (n === null) return running ? 'Checking' : 'Not evaluated';
  const base = n ? `${n} ${n === 1 ? unit[0] : unit[1]}` : 'None affected';
  return indet ? `${base}; ${indet} indeterminate` : base;
}

/** The rows as plain text, one block per row, with the context and coverage. */
export function spofText(model: Model, rows: SpofRow[], o: { info?: ResultInfo; version?: string; outdated?: boolean } = {}): string {
  const lines = o.info ? exportHeader({ analysis: 'Resilience: single-component failures', title: model.title, info: o.info, version: o.version, outdated: o.outdated }) : [`Resilience: single-component failures — ${model.title}`];
  lines.push(`${rows.length} single-component failure${rows.length === 1 ? '' : 's'} with an effect.`, '');
  for (const r of rows) {
    lines.push(`${r.type} ${r.element}`);
    lines.push(`  requirements no longer satisfied: ${measureText(r.reqs, r.reqsIndet, false, ['requirement', 'requirements'])}${r.reqText ? ' (' + r.reqText + ')' : ''}`);
    lines.push(`  configured dependencies unavailable: ${measureText(r.service, r.serviceIndet, false, ['dependency', 'dependencies'])}${r.serviceText ? ' (' + r.serviceText + ')' : ''}`);
    lines.push(`  devices disconnected: ${r.devicesCut ? `${r.devicesCut} (${r.cuts})` : 'none'}`);
    lines.push(`  relations unavailable: ${r.relations || 'none'}`);
    lines.push(`  paths lost between devices that stay up: ${r.paths || 'none'}`);
  }
  if (o.info) {
    lines.push('');
    for (const l of exportFooter(o.info)) lines.push(l);
  }
  return lines.join('\n') + '\n';
}
