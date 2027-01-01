/**
 * The functional differences as rows of plain words: one definition for the comparison window, its HTML and CSV and
 * the script, so all of them say the same. Text of the models is in it as it is: a caller writes it as text only. Pure.
 */
import type { ConfigDiff, ConfigLine, ConfigSide, FindingDiff, FunctionalDiff } from './functional-diff';

export type FunctionalPart = 'services' | 'weak' | 'configuration' | 'findings';

export const PART_TITLE: { readonly [k in FunctionalPart]: string } = { services: 'Services', weak: 'Weak spots', configuration: 'Device configuration', findings: 'Findings' };

export interface FunctionalRow {
  part: FunctionalPart;
  /** change: counts as a functional change; not_comparable; unchanged; note: said beside the changes, counted nowhere */
  kind: 'change' | 'not_comparable' | 'unchanged' | 'note';
  /** the object to select, in the model(s) that have it ("device:gw"); none for a row about several */
  ref?: string;
  /** which model has the object */
  in: 'both' | 'before' | 'after';
  /** "gw → msrv syslog", "gw", "msrv, col" */
  subject: string;
  /** "reachable → unreachable", "interfaces.e0.admin_state: up → down" */
  text: string;
  /** the reason, or what blocks: more lines under it */
  details: string[];
  /** note rows: the removed cables it belongs to (ids) */
  links?: string[];
}

function sideText(s: ConfigSide): string {
  if (s.state === 'absent') return 'none';
  if (s.state === 'not_stated') return 'not stated';
  if (s.state === 'not_represented') return 'not represented';
  return s.text === undefined || s.text === '' ? '""' : s.text;
}

/** One changed line of a device's configuration in words. */
export function configLineText(l: ConfigLine): string {
  if (l.change === 'moved') return `${l.path}: moved from place ${l.before.text} to ${l.after.text}`;
  // a secret changed, and nothing else that can be shown
  if (l.secret && l.before.text === l.after.text) return `${l.path}: secret changed`;
  const more = l.secret ? ' (secret changed)' : '';
  // two notes that differ in their reason only
  if (l.before.state === 'not_represented' && l.after.state === 'not_represented') return `${l.path}: not represented, ${l.before.text} → ${l.after.text}`;
  return `${l.path}: ${sideText(l.before)} → ${sideText(l.after)}${more}`;
}

const CONFIG_TEXT: { [k in ConfigDiff['status']]: string } = {
  unchanged: 'unchanged',
  changed: 'changed',
  blocked: 'export now blocked',
  unblocked: 'export no longer blocked',
  not_comparable: 'not comparable: blocked in both',
  no_config: 'an unmanaged switch: it has no configuration',
  added: 'new device',
  removed: 'device removed',
};

const findingText = (f: FindingDiff): string => `${f.severity}: ${f.message}`;

/** The object of a finding to select: the first it names that is an object of the diagram, or nothing. */
const findingRef = (f: FindingDiff): string | undefined => f.refs.find((r) => /^(device|iface|link|network|relation|group|interconnect):/.test(r));

export function functionalRows(d: FunctionalDiff): FunctionalRow[] {
  const out: FunctionalRow[] = [];
  for (const c of d.dependencies.changes) {
    const row: FunctionalRow = { part: 'services', kind: 'change', ref: c.ref, in: c.status === 'added' ? 'after' : c.status === 'removed' ? 'before' : 'both', subject: c.label, text: '', details: [] };
    if (c.before && c.after) {
      row.text = c.status === 'verdict' ? `${c.before.word} → ${c.after.word}` : `${c.after.word}, but differently`;
      if (c.status === 'verdict') row.details.push(c.after.reason);
      if (c.before.text !== c.after.text) row.details.push(`${c.before.text} → ${c.after.text}`);
      else if (c.status === 'target') row.details.push(`${c.before.reason} → ${c.after.reason}`);
    } else if (c.after) {
      row.text = `new: ${c.after.word}`;
      row.details.push(c.after.reason);
    } else if (c.before) row.text = `no longer a dependency (was ${c.before.word})`;
    out.push(row);
  }
  for (const n of d.dependencies.undrawn) out.push({ part: 'services', kind: 'note', ref: 'iface:' + n.iface, in: 'both', subject: n.label, text: 'is not established any more: its way is no longer drawn', details: [n.text], links: n.links });
  const u = d.dependencies.unchanged;
  const same = [u.available ? `${u.available} available` : '', u.unavailable ? `${u.unavailable} unavailable` : '', u.undecided ? `${u.undecided} not determined on either side` : ''].filter((x) => x);
  if (same.length) out.push({ part: 'services', kind: 'unchanged', in: 'both', subject: 'Other dependencies', text: `unchanged: ${same.join(', ')}`, details: [] });

  const w = d.weakSpots;
  if (!w) out.push({ part: 'weak', kind: 'unchanged', in: 'both', subject: 'Weak spots', text: 'counting those of both models …', details: [] });
  else {
    for (const s of w.added) out.push({ part: 'weak', kind: 'change', ref: s.ref, in: s.alone ? 'after' : 'both', subject: s.label, text: s.alone ? 'new, and a weak spot' : 'now a weak spot', details: [`its loss alone: ${s.takes.join(', ')}`] });
    for (const s of w.resolved) out.push({ part: 'weak', kind: 'change', ref: s.ref, in: s.alone ? 'before' : 'both', subject: s.label, text: s.alone ? 'removed, was a weak spot' : 'no longer a weak spot', details: [`before, its loss alone: ${s.takes.join(', ')}`] });
    const any = w.added.length + w.resolved.length > 0;
    if (w.unchanged || !any) out.push({ part: 'weak', kind: 'unchanged', in: 'both', subject: any ? 'Other weak spots' : 'No new or resolved weak spots', text: w.unchanged ? `${w.unchanged} on both sides` : 'none on either side', details: [] });
  }

  const quiet: string[] = [];
  const none: string[] = [];
  for (const c of d.configurations) {
    if (c.status === 'unchanged') quiet.push(c.device);
    else if (c.status === 'no_config') none.push(c.device);
    else {
      const blockers = c.status === 'blocked' || c.status === 'not_comparable' || c.status === 'added' ? c.blockersAfter : c.status === 'unblocked' ? c.blockersBefore : [];
      out.push({
        part: 'configuration',
        kind: c.status === 'not_comparable' ? 'not_comparable' : 'change',
        ref: 'device:' + c.device,
        in: c.status === 'added' ? 'after' : c.status === 'removed' ? 'before' : 'both',
        subject: c.device,
        text: CONFIG_TEXT[c.status],
        details: c.lines.map(configLineText).concat(blockers.map((b) => `blocked by ${b.what}: ${b.why}`)),
      });
    }
  }
  if (quiet.length) out.push({ part: 'configuration', kind: 'unchanged', in: 'both', subject: quiet.join(', '), text: 'unchanged', details: [] });
  if (none.length) out.push({ part: 'configuration', kind: 'unchanged', in: 'both', subject: none.join(', '), text: `no configuration (unmanaged switch${none.length > 1 ? 'es' : ''})`, details: [] });

  const finding = (f: FindingDiff, side: 'before' | 'after' | 'both', subject: string, details: string[] = []): void => {
    const row: FunctionalRow = { part: 'findings', kind: 'change', in: side, subject, text: findingText(f), details };
    const ref = findingRef(f);
    if (ref !== undefined) row.ref = ref;
    out.push(row);
  };
  for (const f of d.findings.added) finding(f, 'after', 'new');
  for (const f of d.findings.resolved) finding(f, 'before', 'resolved');
  for (const f of d.findings.changed) finding(f.after, 'both', 'changed', [`was ${findingText(f.before)}`]);
  const off = d.findings.checksNotRun;
  if (off.length) {
    const who = off.length === 2 ? 'both files have errors, so their checks' : `the ${off[0] === 'before' ? 'first' : 'second'} file has errors, so its checks`;
    out.push({ part: 'findings', kind: 'not_comparable', in: 'both', subject: 'Consistency checks', text: `not comparable: ${who} did not run`, details: [] });
  }
  const n = d.findings.unchanged;
  const any = d.findings.added.length + d.findings.resolved.length + d.findings.changed.length > 0;
  if (n || (!any && !off.length)) out.push({ part: 'findings', kind: 'unchanged', in: 'both', subject: any ? 'Other findings' : 'No new or resolved findings', text: n ? `${n} unchanged` : 'none on either side', details: [] });
  return out;
}
