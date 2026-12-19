/**
 * The saved requirements as lines, summaries, text and CSV (the design
 * report's rows; the exports carry the context). Pure.
 */
import { ExpectationRun } from '../analysis/expectations';
import { LAYER_LABEL } from '../analysis/communication';
import { Verdict, contextText, exportFooter, exportHeader, verdictText } from '../analysis/result';
import { EXPECT_KINDS, Expectation, Model } from '../model/types';
import { csvText } from '../model/csv';

const EV: { [v: string]: Verdict } = { satisfied: 'satisfied', violated: 'violated', indeterminate: 'indeterminate', unsupported: 'unsupported' };

export function expectLine(e: Expectation): string {
  const k = EXPECT_KINDS.find((x) => x.id === e.expect);
  const what = k ? k.label.toLowerCase() : e.expect;
  const to = e.to ? ` → ${e.to}` : e.expect === 'timing' ? '' : ' → its configured peer';
  const enf = e.enforce && e.enforce !== 'unreachable' ? (e.enforce === 'policy' ? ' (denied by policy)' : ` (denied at ${e.boundary || '?'})`) : e.method ? ` by ${e.method === 'either' ? 'PTP or NTP' : e.method.toUpperCase()}` : '';
  return `${e.from}${to}${e.service ? ' · ' + e.service : ''}: ${what}${enf}${e.failure.length ? ` after the failure of ${e.failure.join(', ')}` : ''}`;
}

/** The counts of a run, in words: "5 requirements: 3 satisfied, 1 violated, 1 indeterminate". */
export function runSummary(run: ExpectationRun): string {
  const n = run.results.length;
  const c: { [k: string]: number } = {};
  for (const r of run.results) c[r.verdict] = (c[r.verdict] || 0) + 1;
  const parts = ['satisfied', 'violated', 'indeterminate', 'unsupported'].filter((k) => c[k]).map((k) => `${c[k]} ${k}`);
  return `${n} requirement${n === 1 ? '' : 's'}${parts.length ? ': ' + parts.join(', ') : ''}`;
}


/** The evaluation as text (Copy and Save as text). */
export function designText(o: { title: string; version?: string; outdated: boolean }, model: Model, run: ExpectationRun): string {
  const lines = exportHeader({ analysis: 'Design review: requirements', title: o.title, info: run.info, version: o.version, outdated: o.outdated });
  lines.push(runSummary(run) + '.');
  lines.push('');
  for (const r of run.results) {
    const e = model.expectations.find((x) => x.id === r.id);
    lines.push(`[${verdictText(EV[r.verdict], 'check')}] ${r.name} (${r.id})`);
    if (e) lines.push(`  ${expectLine(e)}`);
    lines.push(`  ${r.reason}`);
    for (const d of r.detail) lines.push(`  ${d}`);
    if (r.check && !r.check.error) for (const l of r.check.layers) lines.push(`    ${LAYER_LABEL[l.id]}: ${l.verdict} — ${l.text}`);
  }
  lines.push('');
  for (const l of exportFooter(run.info)) lines.push(l);
  return lines.join('\n') + '\n';
}

/** The evaluation as CSV: one line per requirement, the context in every line. Every cell is text (model/csv.ts: a formula-like one starts with an apostrophe). */
export function designCsv(model: Model, run: ExpectationRun, outdated: boolean): string {
  const head = ['id', 'name', 'expect', 'from', 'to', 'service', 'failure', 'verdict', 'reason', 'context'];
  const ctx = contextText(run.info.context) + (outdated ? ' (outdated)' : '');
  const lines = [head.join(',')];
  for (const r of run.results) {
    const e = model.expectations.find((x) => x.id === r.id);
    lines.push([r.id, r.name, r.expect, e ? e.from : '', e && e.to ? e.to : '', e && e.service ? e.service : '', e ? e.failure.join('; ') : '', r.verdict, r.reason, ctx].map(csvText).join(','));
  }
  return lines.join('\r\n') + '\r\n';
}
