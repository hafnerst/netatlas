/**
 * Export and import of a ruleset as CSV, XLSX or XLSM (REQ-RULESETS, 2026-12-22): the panel the ruleset editor
 * shows in its sheet area for Export… and Import… (RulesetEditorHost.exchange: the page has one <dialog>, the
 * editor's, so nothing here opens another).
 *
 *  Export: the model's rows (all, or the editor's selected ones, marked as a selection in the file) as a workbook
 *  (model/ruleset-sheets.ts rulesetXlsx: Table, Defines, Legend, warnings; XLSM with NetAtlas's checks macro from
 *  model/ruleset-vba.ts) or a CSV (values only). Downloaded locally; nothing leaves the machine.
 *
 *  Import: a file the user picks (CSV, XLSX or XLSM; the size refused before reading; macros never unpacked or
 *  read), read and validated (model/ruleset-sheets.ts), matched by netatlas-id to the model's rows
 *  (model/ruleset-import-plan.ts), shown as a plan (the editor's plan view: added, changed, unchanged, conflicting;
 *  field before → after; rows the file lacks are listed and kept), then written into the model as ONE change (one
 *  undo step): update + append. Replace all is separate, confirmed, and never comes from a selection. Any error in
 *  the file, or a conflict left unresolved: nothing is written. After a write the editor opens again over the rows.
 *
 * Model and file text reach the page only as text nodes (dom.ts `el`).
 */
import { RulePlan, PlanRow, PlanStatus, PLAN_STATUSES } from '../model/rule-plan';
import { columnIds, RulesetKind, RulesetRow } from '../model/ruleset';
import { ImportPlan, planRulesetImport, bulkChoices, replaceAllRows, updatedRows } from '../model/ruleset-import-plan';
import { importRulesetCsv, importRulesetXlsx, ImportedTable, rulesetCsv, rulesetXlsx } from '../model/ruleset-sheets';
import { vbaModuleSource } from '../model/ruleset-vba';
import { ZIP_CAPS } from '../model/zip';
import { el } from './dom';
import { downloadBlob, downloadText, readTextFile, safeFileNamePart } from './files';
import { renderPlan } from './plan-view';

export interface ExchangeHost {
  doc: Document;
  kind: RulesetKind;
  device: string;
  /** the model's rows of this ruleset now, in order */
  rows(): RulesetRow[];
  /** why the model can't be changed now ('' when it can): import is then off */
  readOnly: string;
  /** a communication matrix: what each row's connection mark says, by row id (the export's read-only `connection` column) */
  connections?(): ReadonlyMap<string, string>;
  /** write the ruleset's rows into the model as one change (one undo step named `label`) */
  write(rows: RulesetRow[], label: string): void;
  /** new row ids not used anywhere in the model */
  newIds(count: number): string[];
  /**
   * The editor's review (DECISIONS-RS-UX D7): the file's rows are handed to it and shown in its table, with the choices made
   * there and applied to the draft. Without it the panel shows the plan itself and writes into the model (the older path).
   */
  review?: (table: ImportedTable, notes: string[]) => void;
}

export type ExportFormat = 'xlsx' | 'xlsm' | 'csv';

/** The texts of the format choice (the README's and the manual's note on the macro say the same). */
export const FORMAT_TEXT: { [f in ExportFormat]: { label: string; short: string; hint: string } } = {
  xlsx: {
    label: 'Excel workbook (.xlsx)',
    short: 'Dropdowns and highlighting of problems by formulas; no macros. Recommended.',
    hint: 'Columns in groups (Source, Destination, Protocol, Decision, Extras), dropdowns for the list columns, and highlighting by formulas: empty required cells, values not in a list, fields that do not apply, and malformed IPv4 ranges, ports and ICMP values. No macros. A Legend sheet explains every column. Recommended.',
  },
  xlsm: {
    label: 'Excel workbook with NetAtlas checks (.xlsm)',
    short: 'As .xlsx, plus a macro that checks every cell as NetAtlas does and explains each problem.',
    hint: "As .xlsx, plus NetAtlas's own validation macro: it checks every cell as NetAtlas does (IPv6 too) and explains a problem in a note. A cell right of the table says whether the macros run. Excel blocks the macros of a downloaded file: right-click the file, Properties, tick Unblock, then open it and click Enable Content. If you don't want to run macros, use .xlsx (the highlighting, without the explanations) or CSV.",
  },
  csv: { label: 'CSV (.csv)', short: 'Only the values; NetAtlas checks every cell on import.', hint: 'Only the values: one row per rule, the columns in contract order, UTF-8 with a byte order mark, comma-separated. No checks in the file; NetAtlas checks every cell on import.' },
};

const plural = (n: number, one: string, many = one + 's'): string => `${n} ${n === 1 ? one : many}`;

/** The ruleset's name in a sentence ("the communication matrix", "the NAT rules"): never the YAML key (R2-5). */
export const kindTitle = (kind: RulesetKind): string => (kind === 'nat_rules' ? 'the NAT rules' : 'the communication matrix');

/** The file name of an export: device, ruleset, "selection" when it is one. */
export function exportName(device: string, kind: RulesetKind, format: ExportFormat, selection: boolean): string {
  return `${safeFileNamePart(device) || 'device'}-${kind}${selection ? '-selection' : ''}.${format}`;
}

/** The bytes or text of an export, or why not. */
export function exportFile(h: Pick<ExchangeHost, 'kind' | 'device' | 'rows' | 'connections'>, format: ExportFormat, selectedIds: readonly string[] | null): { name: string; blob?: Blob; text?: string; notes: string[] } | { error: string } {
  const all = h.rows();
  const sel = selectedIds ? new Set(selectedIds) : null;
  const rows = sel ? all.filter((r) => sel.has(r.id || '')) : all;
  if (sel && !rows.length) return { error: 'None of the selected rows is in the model yet: apply the editor\'s changes first.' };
  const e = { kind: h.kind, device: h.device, rows, ...(sel ? { selectionOf: all.length } : {}), ...(h.connections ? { connections: h.connections() } : {}) };
  const name = exportName(h.device, h.kind, format, !!sel);
  if (format === 'csv') {
    const c = rulesetCsv(e);
    if ('error' in c) return c;
    const notes = c.notRoundTripping.length ? [`${plural(c.notRoundTripping.length, 'cell')} start with an apostrophe before =, +, - or @ and will not come back unchanged from a CSV file; the .xlsx keeps them.`] : [];
    return { name, text: c.text, notes };
  }
  const x = rulesetXlsx(e, format === 'xlsm' ? { vbaSource: vbaModuleSource(h.kind) } : {});
  if ('error' in x) return x;
  const type = format === 'xlsm' ? 'application/vnd.ms-excel.sheet.macroEnabled.12' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  return { name, blob: new Blob([x.bytes as BlobPart], { type }), notes: [] };
}

/** A file's rows as an imported table of this ruleset, or why not (size first, then the reader's checks). */
export async function readImportFile(file: File, kind: RulesetKind): Promise<{ table: ImportedTable; notes: string[] } | { error: string }> {
  const name = file.name.toLowerCase();
  if (/\.csv$|\.txt$/.test(name)) {
    const t = await readTextFile(file);
    if ('error' in t) return t;
    const r = importRulesetCsv(kind, t.text);
    if ('error' in r) return { error: r.line ? `Line ${r.line}: ${r.error}` : r.error };
    return { table: r, notes: [] };
  }
  if (!/\.xlsx$|\.xlsm$/.test(name)) return { error: 'Choose a .csv, .xlsx or .xlsm file (.xls and .xlsb are not supported).' };
  if (file.size > ZIP_CAPS.maxFile) return { error: `The file is ${(file.size / 1048576).toFixed(1)} MiB; the limit is ${ZIP_CAPS.maxFile / 1048576} MiB.` };
  const r = await importRulesetXlsx(new Uint8Array(await file.arrayBuffer()), [kind]);
  if ('error' in r) return r;
  const t = r.tables[0];
  if (!t) {
    const near = r.caseVariants.length ? ` (it has "${r.caseVariants[0][1].slice(0, 40)}": the name must be exactly ${kind})` : '';
    return { error: `The workbook has no sheet named ${kind}${near}.` };
  }
  return { table: t, notes: r.macros ? ['The workbook holds macros: they were ignored (never opened or run).'] : [] };
}

const REASON: { [k: string]: string } = {
  stale: 'changed in NetAtlas after the export, and the file has another version',
  'unknown-id': 'its id is not in this ruleset (deleted since the export, or another file)',
  'duplicate-id': 'its id is in the file twice (a copied row: clear the copy\'s netatlas-id)',
  'wrong-device': 'the file was exported from another device',
  errors: 'has errors',
};

/** An import plan as the editor's plan model (model/rule-plan.ts), for renderPlan. Rows the file lacks are not "removed": an update keeps them. */
export function toRulePlan(plan: ImportPlan, problems: Map<number, string>): RulePlan {
  const rows: PlanRow[] = [];
  for (const e of plan.entries) {
    // rules not in the file are listed under the plan (kept unless their deletion is chosen), never as "removed"
    if (e.kind === 'missing') continue;
    const status: PlanStatus = e.kind === 'new' ? 'added' : e.kind === 'cosmetic' ? 'unchanged' : e.kind === 'changed' || e.kind === 'unchanged' ? e.kind : 'conflict';
    const cells =
      e.kind === 'new'
        ? columnIds(plan.kind).filter((c) => e.row[c]).map((c) => ({ col: c, before: '', after: String(e.row[c]) }))
        : (e.diffs || []).map((d) => ({ col: d.column, before: d.before, after: d.after }));
    const notes = [`line ${e.line}`];
    if (e.reason) notes.push(REASON[e.reason] || e.reason);
    if (e.kind === 'invalid' && problems.has(e.line)) notes.push(problems.get(e.line) as string);
    if (e.kind === 'ambiguous') notes.push(`its match fits ${plural((e.candidates || []).length, 'rule')}: added as new only if you choose so`);
    if (e.kind === 'cosmetic') notes.push('spelling only');
    if (e.hint) notes.push(e.hint.text);
    rows.push({ id: e.id || `new (line ${e.line})`, status, cells, note: notes.join(' · ') });
  }
  const counts = {} as { [s in PlanStatus]: number };
  for (const s of PLAN_STATUSES) counts[s] = 0;
  for (const r of rows) counts[r.status]++;
  return { rows, counts };
}

/** The export panel: format, all rows or the selection, Download. */
function exportPanel(h: ExchangeHost, selectedIds: string[], close: (result: 'reload' | 'done', message?: string) => void): HTMLElement {
  const d = h.doc;
  const msg = el(d, 'p', { class: 'rs-exchange-msg', role: 'status' });
  // each format in one line; the full texts in a disclosure (R2-5)
  const radios = (Object.keys(FORMAT_TEXT) as ExportFormat[]).map((f, i) =>
    el(d, 'label', { class: 'rs-exchange-opt' }, [
      el(d, 'input', { type: 'radio', name: 'rs-export-format', value: f, ...(i === 0 ? { checked: '' } : {}) }),
      ' ',
      el(d, 'span', { class: 'rs-exchange-label' }, [FORMAT_TEXT[f].label]),
      el(d, 'span', { class: 'hint' }, [FORMAT_TEXT[f].short]),
    ]),
  );
  const more = el(d, 'details', { class: 'rs-exchange-more' }, [
    el(d, 'summary', {}, ['What each format checks']),
    ...(Object.keys(FORMAT_TEXT) as ExportFormat[]).map((f) => el(d, 'p', { class: 'hint' }, [el(d, 'strong', {}, [FORMAT_TEXT[f].label + ': ']), FORMAT_TEXT[f].hint])),
  ]);
  // the selection only when rows are selected: an option that cannot apply is not offered
  const scope = selectedIds.length
    ? el(d, 'label', { class: 'rs-exchange-opt' }, [
        el(d, 'input', { type: 'checkbox', name: 'rs-export-selection' }),
        ` Only the ${plural(selectedIds.length, 'selected row')} (marked as a selection in the file: importing it updates those rows and never replaces the ruleset)`,
      ])
    : el(d, 'p', { class: 'hint' }, ['All rows. To export only some, select them in the table first.']);
  const go = el(d, 'button', { type: 'button', class: 'primary', 'data-act': 'rs-export-go' }, ['Download']);
  const box = el(d, 'section', { class: 'rs-exchange', 'aria-label': `Export ${kindTitle(h.kind)} of ${h.device}` }, [
    el(d, 'fieldset', {}, [el(d, 'legend', {}, ['Format'])].concat(radios)),
    more,
    scope,
    el(d, 'p', { class: 'hint' }, ['The file holds the rows as they are in the model; changes not yet applied in the editor are not in it. NetAtlas fills the last column, netatlas-id: leave it blank for new rows.']),
    msg,
    // (the editor moves the actions into its panel's footer, which stays in sight)
    el(d, 'div', { class: 'rs-exchange-actions' }, [go]),
  ]);
  go.addEventListener('click', () => {
    const checked = box.querySelector('input[name="rs-export-format"]:checked') as HTMLInputElement | null;
    const f = (checked ? checked.value : 'xlsx') as ExportFormat;
    const selBox = box.querySelector('input[name="rs-export-selection"]') as HTMLInputElement | null;
    const only = !!(selBox && selBox.checked);
    const r = exportFile(h, f, only ? selectedIds : null);
    if ('error' in r) {
      msg.textContent = r.error;
      return;
    }
    if (r.text !== undefined) downloadText(d, r.text, r.name, 'text/csv;charset=utf-8');
    else downloadBlob(d, r.blob as Blob, r.name);
    close('done', `Downloaded ${r.name}.${r.notes.length ? ' ' + r.notes.join(' ') : ''}`);
  });
  return box;
}

/** The import panel: choose a file, see its plan, write it into the model (or Replace all, confirmed). */
function importPanel(h: ExchangeHost, close: (result: 'reload' | 'done', message?: string) => void): HTMLElement {
  const d = h.doc;
  const msg = el(d, 'p', { class: 'rs-exchange-msg', role: 'status', 'aria-live': 'polite' });
  const planBox = el(d, 'div', { class: 'rs-exchange-plan' });
  const input = el(d, 'input', { type: 'file', accept: '.csv,.xlsx,.xlsm,text/csv', 'aria-label': 'The file to import', 'data-act': 'rs-import-file', ...(h.readOnly ? { disabled: '' } : {}) }) as HTMLInputElement;
  const box = el(d, 'section', { class: 'rs-exchange', 'aria-label': `Import into ${kindTitle(h.kind)} of ${h.device}` }, [
    el(d, 'p', { class: 'hint' }, [
      `A CSV, .xlsx or .xlsm file with the columns of ${kindTitle(h.kind)}, in any order (a workbook may have NetAtlas's column groups in row 1). A row is matched by its id where the file has one (the column netatlas-id, which Export fills, or a column named id), otherwise by what the rule matches (addresses, ports, protocol, direction, interfaces, filter group). You never need an id column. You review every row before anything goes into the draft.`,
    ]),
    h.readOnly ? el(d, 'p', { class: 'rs-readonly' }, [`Import is off: ${h.readOnly}.`]) : null,
    input,
    planBox,
    msg,
  ]);
  const write = (rows: RulesetRow[] | { error: string }, label: string, what: string): void => {
    if ('error' in rows) {
      msg.textContent = rows.error;
      return;
    }
    h.write(rows, label);
    close('reload', what);
  };
  const show = (plan: ImportPlan, problems: Map<number, string>): void => {
    planBox.textContent = '';
    const c = plan.counts;
    const lead = `${plural(c.changed, 'row')} changed, ${plural(c.new, 'row')} new, ${plural(c.unchanged + c.cosmetic, 'row')} unchanged` + (c.missing ? `, ${plural(c.missing, 'rule')} not in the file` : '') + (c.ambiguous ? `, ${plural(c.ambiguous, 'row')} ambiguous` : '') + (c.conflict ? `, ${plural(c.conflict, 'conflict')}` : '') + (c.invalid ? `, ${plural(c.invalid, 'row')} with errors (nothing is written until they are fixed)` : '');
    planBox.appendChild(renderPlan(d, toRulePlan(plan, problems), { lead }));
    const notIn = plan.entries.filter((e) => e.kind === 'missing').map((e) => e.id || `row ${(e.index as number) + 1}`);
    if (notIn.length) planBox.appendChild(el(d, 'p', {}, [`Not in the file, kept unless you choose to delete them: ${notIn.join(', ')}.`]));
    if (plan.reordered) planBox.appendChild(el(d, 'p', {}, ["The file has the rows in another order: an update keeps NetAtlas's order (Replace all takes the file's)."]));
    if (plan.scope === 'selection') planBox.appendChild(el(d, 'p', {}, ['The file is a selection: it updates its rows only.']));
    // Import = Apply all (new and changed rows); stale rows, ambiguous rows and deletions only when ticked
    const choices = bulkChoices(plan, 'apply-all');
    const tick = (label: string, act: string, on: (checked: boolean) => void): void => {
      const cb = el(d, 'input', { type: 'checkbox', 'data-act': act }) as HTMLInputElement;
      cb.addEventListener('change', () => on(cb.checked));
      planBox.appendChild(el(d, 'label', { class: 'rs-exchange-opt' }, [cb, label]));
    };
    const stale = plan.entries.map((e, i) => (e.kind === 'conflict' && e.reason === 'stale' ? i : -1)).filter((i) => i >= 0);
    if (stale.length) {
      const list = el(d, 'fieldset', {}, [el(d, 'legend', {}, ["Rows changed in NetAtlas after the export: take the file's version?"])]);
      for (const i of stale) {
        const e = plan.entries[i];
        const cb = el(d, 'input', { type: 'checkbox', 'data-id': e.id as string }) as HTMLInputElement;
        cb.addEventListener('change', () => (cb.checked ? choices.rows.set(i, { take: true }) : choices.rows.delete(i)));
        list.appendChild(el(d, 'label', { class: 'rs-exchange-opt' }, [cb, ` ${e.id} (line ${e.line})`]));
      }
      planBox.appendChild(list);
    }
    const ambiguous = plan.entries.map((e, i) => (e.kind === 'ambiguous' ? i : -1)).filter((i) => i >= 0);
    if (ambiguous.length) tick(` Add the ${plural(ambiguous.length, 'ambiguous row')} as new rules`, 'rs-import-append', (on) => ambiguous.forEach((i) => (on ? choices.rows.set(i, { take: true, asNew: true }) : choices.rows.delete(i))));
    const missing = plan.entries.map((e, i) => (e.kind === 'missing' ? i : -1)).filter((i) => i >= 0);
    if (missing.length) tick(` Delete the ${plural(missing.length, 'rule')} not in the file` + (plan.scope === 'none' ? ' (the file is taken as the whole ruleset)' : ''), 'rs-import-delete', (on) => missing.forEach((i) => (on ? choices.rows.set(i, { take: true }) : choices.rows.delete(i))));
    const apply = el(d, 'button', { type: 'button', class: 'primary', 'data-act': 'rs-import-apply' }, ['Import']);
    apply.addEventListener('click', () => {
      const rows = updatedRows(plan, h.rows(), choices, (n) => h.newIds(n));
      write(rows, `Import ${h.kind}`, `Imported ${plural(Array.from(choices.rows.values()).filter((x) => x.take).length, 'row')} of the file.`);
    });
    const actions: HTMLElement[] = [apply];
    if (plan.scope !== 'selection') {
      const all = el(d, 'button', { type: 'button', class: 'danger', 'data-act': 'rs-import-replace' }, ['Replace all…']);
      all.addEventListener('click', () => {
        if (all.getAttribute('data-confirm') !== 'yes') {
          all.setAttribute('data-confirm', 'yes');
          all.textContent = `Replace all ${plural(h.rows().length, 'row')} with the file's ${plural(plan.entries.length, 'row')}: press again`;
          return;
        }
        write(replaceAllRows(plan, h.rows(), (n) => h.newIds(n)), `Replace ${h.kind}`, `Replaced the ruleset with the file's ${plural(plan.entries.length, 'row')}.`);
      });
      actions.push(all);
    }
    planBox.appendChild(el(d, 'div', { class: 'rs-exchange-actions' }, actions));
  };
  input.addEventListener('change', async () => {
    planBox.textContent = '';
    msg.textContent = '';
    const f = input.files && input.files[0];
    if (!f || h.readOnly) return;
    const r = await readImportFile(f, h.kind);
    if ('error' in r) {
      msg.textContent = r.error;
      return;
    }
    const problems = new Map<number, string>();
    for (const row of r.table.rows) {
      const p = row.problems.find((x) => x.severity === 'error');
      if (p) problems.set(row.line, `${p.column}: ${p.message}`);
    }
    const notes = r.notes.concat(r.table.mapped.length ? [`Columns read as: ${r.table.mapped.join(', ')}.`] : [], r.table.blank ? [`${plural(r.table.blank, 'blank row')} left out.`] : []);
    msg.textContent = notes.join(' ');
    if (h.review) {
      h.review(r.table, notes);
      close('done', 'Review the rows of the file: tick what to take, then Take the ticked rows into the draft.');
      return;
    }
    show(planRulesetImport(h.device, h.rows(), r.table), problems);
  });
  return box;
}

/** The panel for the editor's Export… or Import… (RulesetEditorHost.exchange.panel). */
export function exchangePanel(h: ExchangeHost, which: 'export' | 'import', selectedIds: string[], close: (result: 'reload' | 'done', message?: string) => void, review?: ExchangeHost['review']): HTMLElement {
  return which === 'export' ? exportPanel(h, selectedIds, close) : importPanel(review ? { ...h, review } : h, close);
}
