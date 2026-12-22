/**
 * Export and import of a ruleset as CSV, XLSX or XLSM (REQ-RULESETS, 2026-12-22), as two panels of the ruleset
 * editor (src/ui/ruleset-editor.ts shows them in its panel area: the page has one <dialog>, the editor's).
 *
 *  Export: the editor's rows (all, or the selected ones, marked as a selection in the file) as a workbook
 *  (model/ruleset-sheets.ts rulesetXlsx: Table, Defines, Legend, warnings; XLSM with NetAtlas's checks macro,
 *  model/ruleset-vba.ts) or a CSV (values only). Downloaded locally; nothing leaves the machine.
 *
 *  Import: a file the user picks (CSV, XLSX or XLSM; the size refused before reading; macros never unpacked or
 *  read), read and validated (model/ruleset-sheets.ts), matched by netatlas-id to the editor's rows
 *  (model/ruleset-import-plan.ts), shown as a plan (added, changed, unchanged, conflicting, invalid; field
 *  before → after; rows the file lacks are listed, never deleted), then applied to the editor's DRAFT as one step
 *  (update + append). The model changes only when the editor's Apply is pressed (one undo step); the editor's
 *  Cancel drops the import too. Replace all is a separate, confirmed choice and never comes from a selection.
 *  Any error in the file: nothing is applied.
 *
 * Model and file text reach the page only as text nodes (dom.ts `el`).
 */
import { RulesetKind, RulesetRow } from '../model/ruleset';
import { ImportPlan, planRulesetImport, planUpdates, replaceAllRows } from '../model/ruleset-import-plan';
import { ID_NOTE, importRulesetCsv, importRulesetXlsx, ImportedTable, rulesetCsv, rulesetXlsx } from '../model/ruleset-sheets';
import { vbaModuleSource } from '../model/ruleset-vba';
import { ZIP_CAPS } from '../model/zip';
import { el } from './dom';
import { downloadBlob, downloadText, readTextFile, safeFileNamePart } from './files';

export interface ExchangeHost {
  doc: Document;
  kind: RulesetKind;
  device: string;
  /** the editor's rows now (its draft), in order */
  rows(): RulesetRow[];
  /** the selected rows' ids (in the editor's order) */
  selectedIds(): string[];
  /** why the model can't be changed now ('' when it can): import is then off */
  readOnly: string;
  /** an update import: edits and appended rows onto the draft, as one draft step */
  applyUpdates(updates: Array<{ id: string; col: string; value: string }>, appended: Array<{ [col: string]: string }>): void;
  /** Replace all (confirmed): the draft's rows become these (ids given); absent: the editor offers no Replace all */
  replaceRows?(rows: RulesetRow[]): void;
  /** new row ids not used anywhere in the model or the draft */
  newIds(count: number): string[];
  /** the editor's plan view, when it has one (rows added/changed/… with field before → after); else this module's list */
  renderPlan?(plan: ImportPlan): HTMLElement;
  /** close the panel and announce `message` */
  done(message: string): void;
}

export type ExportFormat = 'xlsx' | 'xlsm' | 'csv';

/** The texts of the format choice (also the README's and the manual's note on the macro). */
export const FORMAT_TEXT: { [f in ExportFormat]: { label: string; hint: string } } = {
  xlsx: { label: 'Excel workbook (.xlsx)', hint: 'Dropdowns from the Defines sheet, warnings by formulas, a Legend sheet. No macros. Recommended.' },
  xlsm: {
    label: 'Excel workbook with NetAtlas checks (.xlsm)',
    hint: "As .xlsx, plus NetAtlas's own validation macro: it checks every cell as NetAtlas does and explains a problem in a note. Excel blocks macros in downloaded files until you unblock the file and enable them; if you don't want to run macros, use .xlsx or CSV.",
  },
  csv: { label: 'CSV (.csv)', hint: 'Only the values: one row per rule, the columns in contract order, UTF-8, comma-separated.' },
};

const plural = (n: number, one: string, many = one + 's'): string => `${n} ${n === 1 ? one : many}`;

/** The file name of an export: device, ruleset, "selection" when it is one. */
export function exportName(device: string, kind: RulesetKind, format: ExportFormat, selection: boolean): string {
  return `${safeFileNamePart(device) || 'device'}-${kind}${selection ? '-selection' : ''}.${format}`;
}

/** The bytes or text of an export, or why not. Pure apart from reading the host's rows. */
export function exportFile(h: Pick<ExchangeHost, 'kind' | 'device' | 'rows' | 'selectedIds'>, format: ExportFormat, onlySelected: boolean): { name: string; blob?: Blob; text?: string; notes: string[] } | { error: string } {
  const all = h.rows();
  const sel = onlySelected ? new Set(h.selectedIds()) : null;
  const rows = sel ? all.filter((r) => sel.has(r.id || '')) : all;
  if (sel && !rows.length) return { error: 'No rows are selected.' };
  const e = { kind: h.kind, device: h.device, rows, ...(sel ? { selectionOf: all.length } : {}) };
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

/** The export panel: format, all rows or the selection, Download. */
export function exportPanel(h: ExchangeHost): HTMLElement {
  const d = h.doc;
  const selCount = h.selectedIds().length;
  const msg = el(d, 'p', { class: 'rs-exchange-msg', role: 'status' });
  const radios = (Object.keys(FORMAT_TEXT) as ExportFormat[]).map((f, i) =>
    el(d, 'label', { class: 'rs-exchange-opt' }, [
      el(d, 'input', { type: 'radio', name: 'rs-export-format', value: f, ...(i === 0 ? { checked: '' } : {}) }),
      ' ',
      el(d, 'span', { class: 'rs-exchange-label' }, [FORMAT_TEXT[f].label]),
      el(d, 'span', { class: 'hint' }, [FORMAT_TEXT[f].hint]),
    ]),
  );
  const scope = el(d, 'label', { class: 'rs-exchange-opt' }, [
    el(d, 'input', { type: 'checkbox', name: 'rs-export-selection', ...(selCount ? {} : { disabled: '' }) }),
    ` Only the ${plural(selCount, 'selected row')} (the file is marked as a selection: importing it updates those rows and never replaces the ruleset)`,
  ]);
  const go = el(d, 'button', { type: 'button', class: 'primary', 'data-act': 'rs-export-go' }, ['Download']);
  const box = el(d, 'section', { class: 'rs-exchange', 'aria-label': 'Export the ruleset' }, [
    el(d, 'h3', {}, ['Export ' + h.kind]),
    el(d, 'fieldset', {}, [el(d, 'legend', {}, ['Format'])].concat(radios)),
    scope,
    el(d, 'p', { class: 'hint' }, [`The last column, netatlas-id, is filled by NetAtlas: leave it blank for new rows. ${ID_NOTE.split('. ').slice(1, 2).join('')}.`]),
    el(d, 'div', { class: 'rs-exchange-actions' }, [go]),
    msg,
  ]);
  go.addEventListener('click', () => {
    const f = ((box.querySelector('input[name="rs-export-format"]:checked') as HTMLInputElement | null)?.value || 'xlsx') as ExportFormat;
    const only = !!(box.querySelector('input[name="rs-export-selection"]') as HTMLInputElement).checked;
    const r = exportFile(h, f, only);
    if ('error' in r) {
      msg.textContent = r.error;
      return;
    }
    if (r.text !== undefined) downloadText(d, r.text, r.name, 'text/csv;charset=utf-8');
    else downloadBlob(d, r.blob as Blob, r.name);
    h.done(`Downloaded ${r.name}.${r.notes.length ? ' ' + r.notes.join(' ') : ''}`);
  });
  return box;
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

/** This module's own plan list (when the editor gives no plan view): counts, then each row that is not unchanged. */
export function planList(d: Document, plan: ImportPlan): HTMLElement {
  const c = plan.counts;
  const head = `${plural(c.changed, 'row')} changed, ${plural(c.added + c.unmatched, 'row')} new, ${plural(c.unchanged, 'row')} unchanged` + (c.conflict ? `, ${plural(c.conflict, 'conflict')}` : '') + (c.invalid ? `, ${plural(c.invalid, 'row')} with errors` : '');
  const items: HTMLElement[] = [];
  const REASON: { [k: string]: string } = {
    stale: 'changed in NetAtlas after the export, and in the file too',
    'unknown-id': 'its id is not in this ruleset (deleted since the export, or another file)',
    'duplicate-id': 'its id is in the file twice (a copied row)',
    'wrong-device': 'the file was exported from another device',
    errors: 'has errors',
  };
  for (const e of plan.entries) {
    if (e.kind === 'unchanged' && !e.cosmetic) continue;
    const what = e.kind === 'conflict' || e.kind === 'invalid' ? `${e.kind}: ${REASON[e.reason || ''] || ''}` : e.kind === 'unchanged' ? 'unchanged (spelling only)' : e.kind;
    const diffs = (e.diffs || []).map((x) => el(d, 'li', {}, [el(d, 'code', {}, [x.column]), ': ', el(d, 'span', { class: 'rs-before' }, [x.before || '(empty)']), ' → ', el(d, 'span', { class: 'rs-after' }, [x.after || '(empty)'])]));
    items.push(el(d, 'li', { class: 'rs-plan-' + e.kind }, [`Line ${e.line}${e.id ? ` (${e.id})` : ''}: ${what}`, diffs.length ? el(d, 'ul', {}, diffs) : null]));
  }
  const extra: Array<HTMLElement | null> = [
    plan.missing.length ? el(d, 'p', {}, [`Not in the file (kept, never deleted by an update): ${plan.missing.join(', ')}.`]) : null,
    plan.reordered ? el(d, 'p', {}, ['The file has the rows in another order: an update keeps NetAtlas\'s order (Replace all takes the file\'s).']) : null,
    plan.selection ? el(d, 'p', {}, ['The file is a selection: it updates its rows only.']) : null,
  ];
  return el(d, 'div', { class: 'rs-plan' }, [el(d, 'p', { class: 'rs-plan-counts' }, [head]), items.length ? el(d, 'ul', {}, items) : null].concat(extra));
}

/** The import panel: choose a file, see its plan, apply it to the editor's rows (or Replace all, confirmed). */
export function importPanel(h: ExchangeHost): HTMLElement {
  const d = h.doc;
  const msg = el(d, 'p', { class: 'rs-exchange-msg', role: 'status', 'aria-live': 'polite' });
  const planBox = el(d, 'div', { class: 'rs-exchange-plan' });
  const input = el(d, 'input', { type: 'file', accept: '.csv,.xlsx,.xlsm,text/csv', 'aria-label': 'The file to import', ...(h.readOnly ? { disabled: '' } : {}) }) as HTMLInputElement;
  const box = el(d, 'section', { class: 'rs-exchange', 'aria-label': 'Import into the ruleset' }, [
    el(d, 'h3', {}, ['Import ' + h.kind]),
    el(d, 'p', { class: 'hint' }, [
      'A CSV, .xlsx or .xlsm file with this ruleset\'s columns. Rows are matched by netatlas-id; leave it blank for new rows (NetAtlas gives them ids). A file without that column (the original template) can only be appended. The import goes into the editor first: nothing changes in the model until you press Apply.',
    ]),
    h.readOnly ? el(d, 'p', { class: 'rs-readonly' }, [`Import is off: ${h.readOnly}.`]) : null,
    input,
    planBox,
    msg,
  ]);
  let plan: ImportPlan | null = null;
  const show = (): void => {
    planBox.textContent = '';
    if (!plan) return;
    const p = plan;
    planBox.appendChild(h.renderPlan ? h.renderPlan(p) : planList(d, p));
    const stale = p.entries.filter((e) => e.kind === 'conflict' && e.reason === 'stale' && e.id);
    const take = new Set<string>();
    if (stale.length) {
      const list = el(d, 'fieldset', {}, [el(d, 'legend', {}, ['Rows changed in NetAtlas after the export: take the file\'s version?'])]);
      for (const e of stale) {
        const cb = el(d, 'input', { type: 'checkbox', 'data-id': e.id as string }) as HTMLInputElement;
        cb.addEventListener('change', () => (cb.checked ? take.add(e.id as string) : take.delete(e.id as string)));
        list.appendChild(el(d, 'label', { class: 'rs-exchange-opt' }, [cb, ` ${e.id} (line ${e.line})`]));
      }
      planBox.appendChild(list);
    }
    let appendTemplate: HTMLInputElement | null = null;
    if (p.counts.unmatched) {
      appendTemplate = el(d, 'input', { type: 'checkbox' }) as HTMLInputElement;
      planBox.appendChild(el(d, 'label', { class: 'rs-exchange-opt' }, [appendTemplate, ` Append its ${plural(p.counts.unmatched, 'row')} as new rows (the file has no netatlas-id column; nothing is matched by label or address)`]));
    }
    const apply = el(d, 'button', { type: 'button', class: 'primary', 'data-act': 'rs-import-apply' }, ['Apply to the editor']);
    apply.addEventListener('click', () => {
      const u = planUpdates(p, { takeFile: take, appendUnmatched: !!(appendTemplate && appendTemplate.checked) });
      if ('error' in u) {
        msg.textContent = u.error;
        return;
      }
      h.applyUpdates(u.updates, u.appended);
      h.done(`Imported into the editor: ${plural(new Set(u.updates.map((x) => x.id)).size, 'row')} changed, ${plural(u.appended.length, 'row')} added. Press Apply to write them to the model.`);
    });
    const actions: HTMLElement[] = [apply];
    if (h.replaceRows && !p.selection) {
      const all = el(d, 'button', { type: 'button', class: 'danger', 'data-act': 'rs-import-replace' }, ['Replace all…']);
      all.addEventListener('click', () => {
        if (all.getAttribute('data-confirm') !== 'yes') {
          all.setAttribute('data-confirm', 'yes');
          all.textContent = `Replace all ${plural(h.rows().length, 'row')} with the file's ${plural(p.entries.length, 'row')}? Press again`;
          return;
        }
        const rows = replaceAllRows(p, h.rows(), (n) => h.newIds(n));
        if ('error' in rows) {
          msg.textContent = rows.error;
          return;
        }
        (h.replaceRows as (r: RulesetRow[]) => void)(rows);
        h.done(`Replaced the editor's rows with the file's ${plural(rows.length, 'row')}. Press Apply to write them to the model.`);
      });
      actions.push(all);
    }
    planBox.appendChild(el(d, 'div', { class: 'rs-exchange-actions' }, actions));
  };
  input.addEventListener('change', async () => {
    plan = null;
    show();
    msg.textContent = '';
    const f = input.files && input.files[0];
    if (!f || h.readOnly) return;
    const r = await readImportFile(f, h.kind);
    if ('error' in r) {
      msg.textContent = r.error;
      return;
    }
    plan = planRulesetImport(h.device, h.rows(), r.table);
    const notes = r.notes.concat(r.table.mapped.length ? [`Columns read as: ${r.table.mapped.join(', ')}.`] : [], r.table.blank ? [`${plural(r.table.blank, 'blank row')} left out.`] : []);
    msg.textContent = notes.join(' ');
    show();
  });
  return box;
}
