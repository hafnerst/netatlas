/**
 * The comparison of two models as people read it: the words of its lines, shared by the comparison window
 * (ui/compare-models.ts) and the saved files, and the two files themselves: a standalone HTML document (built with the
 * document tree, model/doc-tree.ts, so model text is only ever text) and a CSV (model/csv.ts cells).
 *
 * The differences come from model-diff.ts and functional-diff.ts, where secrets are already replaced; nothing here reads a
 * model's values again. Deterministic: no time in the files. Pure and DOM-free.
 */
import { csvText } from '../model/csv';
import { DocSection, Html, Inline, htmlDocument, list, markInvisible, para, span, strong, table } from '../model/html-doc';
import { FunctionalDiff, WeakSpots, functionalDiff, shownIssue, withWeakSpots } from './functional-diff';
import { FunctionalPart, FunctionalRow, PART_TITLE, functionalRows } from './functional-diff-text';
import { LoadedIssue, LoadedModel, ModelDiff, ObjectDiff, countDifferences, fieldText, modelDiff } from './model-diff';

export interface ComparedSide {
  /** the file's name ('' for a model never saved) */
  file: string;
  /** the model's title */
  title: string;
  /** as they may be shown (`shownIssue`): a path can quote a configuration line that holds a secret */
  errors: readonly LoadedIssue[];
}

export interface Comparison {
  /** the open model */
  before: ComparedSide;
  /** the chosen file */
  after: ComparedSide;
  model: ModelDiff;
  functional: FunctionalDiff;
  /** the functional half in words */
  rows: FunctionalRow[];
  counts: { model: number; display: number; functional: number; notComparable: number };
}

/**
 * Both halves of the comparison. Ask `notComparable` (model-diff.ts) first: this throws when the two can't be compared.
 * `weakLater`: without the weak spots, which `completed` puts in when they are counted.
 */
export function compareModels(before: LoadedModel, after: LoadedModel, names: { before: string; after: string }, weakLater = false): Comparison {
  const model = modelDiff(before, after);
  const side = (x: LoadedModel, file: string): ComparedSide => ({ file, title: x.model ? x.model.title : '', errors: x.errors.map(shownIssue) });
  const full = (x: LoadedModel) => ({ model: x.model as NonNullable<LoadedModel['model']>, errors: x.errors, warnings: x.warnings, findings: x.findings });
  const functional = functionalDiff(full(before), full(after), weakLater);
  return {
    before: side(before, names.before),
    after: side(after, names.after),
    model,
    functional,
    rows: functionalRows(functional),
    counts: { model: countDifferences(model.objects), display: countDifferences(model.display), functional: functional.counts.changes, notComparable: functional.counts.notComparable },
  };
}

/** A comparison computed with `weakLater`, now with its weak spots. */
export function completed(c: Comparison, weak: WeakSpots): Comparison {
  const functional = withWeakSpots(c.functional, weak);
  return { ...c, functional, rows: functionalRows(functional), counts: { ...c.counts, functional: functional.counts.changes } };
}

/** A comparison whose weak spots could not be counted: it says so instead of going on counting. */
export function uncounted(c: Comparison): Comparison {
  const row: FunctionalRow = { part: 'weak', kind: 'not_comparable', in: 'both', subject: 'Weak spots', text: 'could not be counted', details: [] };
  return { ...c, rows: c.rows.map((r) => (r.part === 'weak' ? row : r)), counts: { ...c.counts, notComparable: c.counts.notComparable + 1 } };
}

// ------------------------------------------------------------ the words

const count = (n: number, one: string, many = one + 's'): string => `${n} ${n === 1 ? one : many}`;

/** "3 model changes · 3 functional changes · 1 not comparable". */
export function countsText(c: Comparison): string {
  const n = c.counts;
  const parts = [n.model ? count(n.model, 'model change') : 'no model changes', n.functional ? count(n.functional, 'functional change') : 'no functional changes'];
  if (n.notComparable) parts.push(`${n.notComparable} not comparable`);
  if (n.display) parts.push(`${n.display} in layout and views`);
  return parts.join(' · ');
}

/** A side in words: "campus.yaml", or what stands for a model without a file. */
export function sideName(s: ComparedSide): string {
  return s.file || 'untitled model';
}

const WHOLE: { [kind: string]: string } = { model: 'Model settings', checks: 'Check severities', layout: 'Layout' };

/** What an object is called in the list: "device gw", "cable lm", "Model settings". */
export function objectName(o: ObjectDiff): string {
  return o.id === '' ? WHOLE[o.kind] || o.kind : `${o.kind} ${o.id}`;
}

/** What else its change says: "from place 2 to 1", "probably renamed from gw-old"; '' for nothing. */
export function changeNote(o: ObjectDiff): string {
  const out: string[] = [];
  if (o.moved) out.push(`${o.change === 'moved' ? '' : 'moved '}from place ${o.moved.from} to ${o.moved.to}`);
  if (o.renamedFrom !== undefined) out.push(`probably renamed from ${o.renamedFrom}`);
  if (o.renamedTo !== undefined) out.push(`probably renamed to ${o.renamedTo}`);
  return out.join(', ');
}

/** What is said beside a removed cable: whose way is no longer drawn without it. */
export function cableNotes(o: ObjectDiff, rows: readonly FunctionalRow[]): string[] {
  if (o.kind !== 'cable' || o.change !== 'removed') return [];
  return rows.filter((r) => r.links && r.links.indexOf(o.id) >= 0).map((r) => `${r.subject} ${r.text}`);
}

/** An error of a side: "devices.r1.type: unknown type". */
export function issueText(e: LoadedIssue): string {
  return (e.line ? `line ${e.line}: ` : '') + (e.path ? `${e.path}: ` : '') + e.message;
}

/** Every object that differs, the ones inside others after them, each with the names of what it is in. */
export function flatObjects(objects: readonly ObjectDiff[], inside: readonly string[] = []): Array<{ o: ObjectDiff; path: string[] }> {
  const out: Array<{ o: ObjectDiff; path: string[] }> = [];
  for (const o of objects) {
    const path = inside.concat(objectName(o));
    // (an object that differs only in what is in it needs no line of its own: theirs name it)
    if (o.change !== 'changed' || o.fields.length || o.moved) out.push({ o, path });
    for (const x of flatObjects(o.children, path)) out.push(x);
  }
  return out;
}

export const DIRECTION = 'Read as from the open model to the chosen file: “added” is only in the chosen file, “removed” only in the open model.';

// ------------------------------------------------------------ HTML

const CHANGE_CLASS: { [k in ObjectDiff['change']]: string } = { added: 'ok', removed: 'bad', changed: 'warn', moved: 'warn' };
const CSS = '\ntable.diff td:first-child{width:32%}\ntable.diff td:nth-child(2){width:18%}\n';

function objectTable(objects: readonly ObjectDiff[], rows: readonly FunctionalRow[]): Html {
  return table({
    className: 'diff',
    columns: [{ label: 'Object' }, { label: 'Change' }, { label: 'What differs' }],
    rows: flatObjects(objects).map(({ o, path }) => {
      const say = changeNote(o);
      const lines: string[] = (o.about ? [o.about] : []).concat(o.fields.map((f) => (f.path ? f.path + ': ' : '') + fieldText(f)), cableNotes(o, rows).map((t) => 'Note: ' + t));
      return [strong(path.join(' › ')), [span(CHANGE_CLASS[o.change], o.change), say ? ' ' + say : ''], lines.length ? list(lines) : ''] as Inline[];
    }),
    empty: 'No differences.',
  });
}

/** What stands for a part without rows. */
export const PART_NONE: { readonly [k in FunctionalPart]: string } = { services: 'No service dependencies in either model.', weak: 'No weak spots in either model.', configuration: 'No devices in either model.', findings: 'No findings in either model.' };

const PARTS: readonly FunctionalPart[] = ['services', 'weak', 'configuration', 'findings'];

/** The comparison as one HTML file: everything the window lists, with nothing folded or cut. */
export function comparisonHtml(c: Comparison, meta: { version: string }): string {
  const errors = (s: ComparedSide, what: string): Html[] => (s.errors.length ? [para(strong(`${what} has ${count(s.errors.length, 'error')}; it is compared as far as it could be read:`)), list(s.errors.map(issueText))] : []);
  const problems = errors(c.before, 'The open model').concat(errors(c.after, 'The chosen file'));
  const sections: DocSection[] = [];
  if (problems.length) sections.push({ id: 'errors', title: 'Errors in the files', body: problems });
  sections.push({ id: 'model', title: 'Model differences', body: objectTable(c.model.objects, c.rows) });
  sections.push({
    id: 'functional',
    title: 'Functional differences',
    body: para('What NetAtlas works out from each model, compared: static analysis, not a test of a running network.'),
    parts: PARTS.map((p) => ({
      id: p,
      title: PART_TITLE[p],
      body: table({
        className: 'diff',
        columns: [{ label: 'About' }, { label: 'Result' }, { label: 'Details' }],
        rows: c.rows.filter((r) => r.part === p).map((r) => [strong(r.subject), r.kind === 'unchanged' ? span('muted', r.text) : r.kind === 'not_comparable' ? span('warn', r.text) : r.text, r.details.length ? list(r.details) : ''] as Inline[]),
        empty: PART_NONE[p],
      }),
    })),
  });
  sections.push({ id: 'layout', title: 'Layout and views', body: [para('Only what is drawn differs here, not the network.'), objectTable(c.model.display, [])] });
  const side = (s: ComparedSide): string => sideName(s) + (s.title ? ` (${s.title})` : '');
  return htmlDocument({
    title: 'Model comparison',
    subtitle: `${sideName(c.before)} compared with ${sideName(c.after)}`,
    meta: [
      ['Open model (before)', side(c.before)],
      ['Chosen file (after)', side(c.after)],
      ['Result', countsText(c)],
      ['Made with', 'NetAtlas ' + meta.version],
    ],
    intro: para(DIRECTION),
    sections,
    css: CSS,
  });
}

// ------------------------------------------------------------ CSV

const T = (s: string): string => csvText(markInvisible(s));

/** The comparison as CSV: one line per difference, note or error, with the same words as the window. */
export function comparisonCsv(c: Comparison): string {
  const out: string[][] = [['part', 'object', 'change', 'details']];
  const errors = (s: ComparedSide, what: string): void => s.errors.forEach((e) => out.push(['Errors in the files', what, 'error', issueText(e)]));
  errors(c.before, 'open model');
  errors(c.after, 'chosen file');
  const objects = (part: string, all: readonly ObjectDiff[], rows: readonly FunctionalRow[]): void => {
    for (const { o, path } of flatObjects(all)) {
      const name = path.join(' › ');
      // (a changed object without a move is said by its fields)
      if (o.change !== 'changed' || o.moved) out.push([part, name, o.change === 'changed' ? 'moved' : o.change, [changeNote(o).replace(/^moved /, ''), o.about].filter((x) => x).join('; ')]);
      for (const f of o.fields) out.push([part, name, 'changed', (f.path ? f.path + ': ' : '') + fieldText(f)]);
      for (const t of cableNotes(o, rows)) out.push([part, name, 'note', t]);
    }
  };
  objects('Model differences', c.model.objects, c.rows);
  for (const r of c.rows) out.push(['Functional differences: ' + PART_TITLE[r.part], r.subject, r.kind === 'not_comparable' ? 'not comparable' : r.kind, [r.text].concat(r.details).join('; ')]);
  objects('Layout and views', c.model.display, []);
  return out.map((r) => r.map(T).join(',')).join('\n') + '\n';
}
