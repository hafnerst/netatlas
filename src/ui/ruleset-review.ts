/**
 * The import review (DECISIONS-RS-UX D7): the rows of an imported file shown as the editor's table with what each one would do,
 * instead of a list of text lines. New rows are green with a "+"; a changed row is amber and each changed cell shows the file's
 * value with the old one struck through beneath, and a switch to keep the old value; a rule the file does not have is striped
 * red ("not in the file"); an unchanged row is plain and can be hidden. Each row has a tick, a bar ticks all of one kind
 * (Tick all, Tick new, Tick changed, Tick deletions — never preselected, confirmed with the count — and Clear ticks), and
 * "Take the ticked rows into the draft" makes ONE step in the editor's draft (Draft.applyUpdates); nothing is in the model
 * before the editor's Apply. The review takes the editor's body while it is open (UX2, Q3 (a)): its note column comes third,
 * so the hint that pairs a changed rule and the choice it offers are in sight, and the columns keep the grid's widths.
 *
 * The matching and the bulk semantics are the plan's (model/ruleset-import-plan.ts); this file only shows and chooses.
 * File and model text reach the page only as text nodes.
 */
import { GridColumn } from '../model/grid-columns';
import { ImportPlan, PlanChoices, PlanEdits, PlanEntry, PlanKind, RowChoice, bulkChoices, orderEffect, planEdits } from '../model/ruleset-import-plan';
import { RulesetRow } from '../model/ruleset';
import { el, icon } from './dom';

export interface ReviewHost {
  doc: Document;
  plan: ImportPlan;
  /** the columns the editor shows (without the id) */
  columns: readonly GridColumn[];
  /** one line over the review: what it applies to (the draft) */
  draftLine?: string;
  /** the draft's rows the plan was made against, in order */
  current(): readonly RulesetRow[];
  /** why nothing can be applied now ('' when it can) */
  readOnly: string;
  /** make the edits in the draft as one step; the reason it was refused, or null */
  apply(edits: PlanEdits, label: string): string | null;
  /** leave the review */
  cancel(): void;
  /** what the reader said about the file (columns read as, blank rows left out …) */
  notes: string[];
  announce(text: string): void;
}

type Chip = 'new' | 'changed' | 'missing' | 'unchanged' | 'other';
const CHIPS: ReadonlyArray<{ id: Chip; label: string }> = [
  { id: 'new', label: 'New' },
  { id: 'changed', label: 'Changed' },
  { id: 'missing', label: 'Not in the file' },
  { id: 'unchanged', label: 'Unchanged' },
  { id: 'other', label: 'Needs a choice' },
];
const PAGE = 300;

const plural = (n: number, one: string, many = one + 's'): string => `${n} ${n === 1 ? one : many}`;

function chipOf(e: PlanEntry): Chip {
  if (e.kind === 'new') return 'new';
  if (e.kind === 'changed') return 'changed';
  if (e.kind === 'missing') return 'missing';
  if (e.kind === 'unchanged' || e.kind === 'cosmetic') return 'unchanged';
  return 'other';
}

const REASON: { [k: string]: string } = {
  stale: 'changed here after the export, and the file has another version',
  'id-moved': 'its id belongs to another rule than the one this row matches',
  'unknown-id': 'its id is not in this ruleset',
  'duplicate-id': 'its id is in the file twice',
  'wrong-device': 'the file was exported from another device',
  errors: 'has errors',
};

export function renderReview(h: ReviewHost): HTMLElement {
  const d = h.doc;
  const plan = h.plan;
  let choices: PlanChoices = { rows: new Map() };
  const hasChange = plan.entries.some((e) => e.kind !== 'unchanged' && e.kind !== 'cosmetic');
  const shown = new Set<Chip>(hasChange ? ['new', 'changed', 'missing', 'other'] : ['unchanged']);
  let page = 1;
  let confirmDelete = false;

  const root = el(d, 'section', { class: 'rs-review-box', 'aria-labelledby': 'rs-rv-title' });
  const head = el(d, 'div', { class: 'rs-rv-head' }, [el(d, 'h3', { id: 'rs-rv-title' }, ['Review the import']), h.draftLine ? el(d, 'span', { class: 'rs-rv-draft' }, [h.draftLine]) : null]);
  const bar = el(d, 'div', { class: 'rs-rv-bar', role: 'toolbar', 'aria-label': 'Tick rows' });
  const chips = el(d, 'div', { class: 'rs-rv-chips', role: 'group', 'aria-labelledby': 'rs-rv-show' });
  const summary = el(d, 'p', { class: 'rs-rv-sum', role: 'status', 'aria-live': 'polite' });
  // the file's row order: off unless chosen, its effect shown before anything is taken
  const orderBox = el(d, 'div', { class: 'rs-rv-order' });
  const orderCheck = el(d, 'input', { type: 'checkbox', 'data-act': 'rs-import-order' }) as HTMLInputElement;
  const orderText = el(d, 'div', { id: 'rs-rv-order-effect' });
  if (plan.orderDiffers) {
    orderCheck.disabled = !!h.readOnly;
    orderCheck.setAttribute('aria-describedby', 'rs-rv-order-effect');
    orderCheck.addEventListener('change', () => {
      choices = { ...choices, fileOrder: orderCheck.checked };
      redraw(false);
    });
    orderBox.appendChild(el(d, 'label', { class: 'rs-exchange-opt' }, [orderCheck, ' Use the row order of the file']));
    orderBox.appendChild(orderText);
  }
  const wrap = el(d, 'div', { class: 'rs-rv-wrap' });
  const foot = el(d, 'div', { class: 'rs-rv-foot' });
  root.appendChild(head);
  root.appendChild(el(d, 'div', { class: 'rs-rv-tools' }, [bar, chips]));
  root.appendChild(summary);
  if (plan.orderDiffers) root.appendChild(orderBox);
  root.appendChild(wrap);
  root.appendChild(foot);

  const count = (k: PlanKind): number => plan.entries.filter((e) => e.kind === k).length;
  const nNew = count('new');
  const nChanged = count('changed');
  const nMissing = count('missing');

  const taken = (i: number): boolean => !!(choices.rows.get(i) || { take: false }).take;
  const setChoice = (i: number, c: RowChoice | null): void => {
    if (c) choices.rows.set(i, c);
    else choices.rows.delete(i);
  };

  const button = (label: string, cls: string, act: () => void, title = '', disabled = false): HTMLButtonElement => {
    const b = el(d, 'button', { type: 'button', class: 'mini ' + cls, title: title || null }, [label]) as HTMLButtonElement;
    b.disabled = disabled || !!h.readOnly;
    b.addEventListener('click', act);
    return b;
  };

  const drawBar = (): void => {
    bar.textContent = '';
    confirmDelete = confirmDelete && nMissing > 0;
    // (R2-15: these only tick rows; the footer's button takes them into the draft, and only the editor's Apply writes the model)
    bar.appendChild(button(`Tick all (${nNew + nChanged})`, '', () => { choices = bulkChoices(plan, 'apply-all', choices); redraw(); h.announce(`New and changed rows ticked`); }, 'Tick every new and every changed row. Never the rows that need a choice, and never a deletion', nNew + nChanged === 0));
    bar.appendChild(button(`Tick new (${nNew})`, '', () => { choices = bulkChoices(plan, 'add-new', choices); redraw(); }, 'Tick the new rows', nNew === 0));
    bar.appendChild(button(`Tick changed (${nChanged})`, '', () => { choices = bulkChoices(plan, 'update-changed', choices); redraw(); }, 'Tick the changed rows', nChanged === 0));
    bar.appendChild(
      button(
        confirmDelete ? `Tick ${plural(nMissing, 'deletion')}: press again` : `Tick deletions (${nMissing})`,
        'danger',
        () => {
          if (!confirmDelete) {
            confirmDelete = true;
            return drawBar();
          }
          confirmDelete = false;
          choices = bulkChoices(plan, 'delete-missing', choices);
          redraw();
        },
        plan.scope === 'none' ? 'The file has no ids: it is taken as the whole ruleset, so a rule it lacks is one to delete' : 'Tick the rules the file does not have for deletion. Never ticked by another button',
        nMissing === 0,
      ),
    );
    bar.appendChild(button('Clear ticks', '', () => { choices = { rows: new Map(), fileOrder: choices.fileOrder }; redraw(); }, 'Untick everything', choices.rows.size === 0));
  };

  const drawChips = (): void => {
    chips.textContent = '';
    chips.appendChild(el(d, 'span', { class: 'rs-rv-showlabel', id: 'rs-rv-show' }, ['Show:']));
    for (const c of CHIPS) {
      const n = plan.entries.filter((e) => chipOf(e) === c.id).length;
      if (!n) continue;
      const b = el(d, 'button', { type: 'button', class: 'mini rs-rv-chip', 'aria-pressed': shown.has(c.id) ? 'true' : 'false', 'data-chip': c.id }, [icon(d, 'ok'), `${c.label} (${n})`]);
      b.addEventListener('click', () => {
        if (shown.has(c.id)) shown.delete(c.id);
        else shown.add(c.id);
        page = 1;
        redraw();
      });
      chips.appendChild(b);
    }
  };

  const valueCells = (e: PlanEntry, i: number, tr: HTMLElement): void => {
    const diff = new Map((e.diffs || []).map((x) => [x.column, x]));
    for (const c of h.columns) {
      const text = String(e.row[c.id] ?? '');
      const df = diff.get(c.id);
      const td = el(d, 'td', { class: 'rs-rv-cell' + (c.mono ? ' mono' : '') + (c.kind === 'enum' ? ' rs-rv-enum' : '') + (c.group && c.group.first ? ' rs-gfirst' : '') + (df && !df.cosmetic ? ' rs-rv-chg' : '') });
      if (e.kind === 'changed' && df && !df.cosmetic) {
        const keep = choices.rows.get(i) && choices.rows.get(i)!.cells && choices.rows.get(i)!.cells![c.id] === false;
        td.appendChild(el(d, 'span', { class: 'rs-rv-new' + (keep ? ' rs-rv-off' : '') }, [df.after || '(empty)']));
        td.appendChild(el(d, 's', { class: 'rs-rv-old' }, [df.before || '(empty)']));
        const sw = el(d, 'input', { type: 'checkbox', class: 'rs-rv-take', 'aria-label': `Take the file’s ${c.id} of ${e.id || 'this rule'}`, title: 'Take the file’s value (untick to keep the old one)', 'data-col': c.id }) as HTMLInputElement;
        sw.checked = !keep;
        sw.disabled = !!h.readOnly;
        sw.addEventListener('change', () => {
          const cur = choices.rows.get(i) || { take: false };
          const cells = { ...(cur.cells || {}) };
          if (sw.checked) delete cells[c.id];
          else cells[c.id] = false;
          setChoice(i, { ...cur, cells });
          redraw(false);
        });
        td.appendChild(sw);
      } else td.appendChild(d.createTextNode(text));
      tr.appendChild(td);
    }
  };

  const rowFor = (e: PlanEntry, i: number): HTMLElement => {
    const k = chipOf(e);
    const cls = { new: 'rs-rv-n', changed: 'rs-rv-c', missing: 'rs-rv-m', unchanged: 'rs-rv-u', other: e.kind === 'invalid' ? 'rs-rv-bad' : 'rs-rv-w' }[k];
    const tr = el(d, 'tr', { class: 'rs-rv-row ' + cls, 'data-entry': String(i), 'data-kind': e.kind });
    const tick = el(d, 'input', { type: 'checkbox', 'aria-label': e.kind === 'missing' ? `Delete ${e.id || 'this rule'}` : `Take ${e.id || 'line ' + e.line}` }) as HTMLInputElement;
    const tickable = e.kind === 'new' || e.kind === 'changed' || e.kind === 'missing' || (e.kind === 'conflict' && e.reason === 'stale');
    tick.checked = taken(i);
    tick.disabled = !tickable || !!h.readOnly;
    tick.addEventListener('change', () => {
      const cur = choices.rows.get(i) || { take: false };
      if (tick.checked) setChoice(i, { ...cur, take: true });
      else setChoice(i, cur.cells ? { ...cur, take: false } : null);
      redraw(false);
    });
    tr.appendChild(el(d, 'td', { class: 'rs-rv-tick' }, [tick]));
    const mark = { new: '+', changed: '~', missing: '−', unchanged: '', other: '?' }[k];
    const word = { new: 'new', changed: 'changed', missing: 'not in the file', unchanged: 'unchanged', other: e.kind === 'invalid' ? 'has errors' : 'needs a choice' }[k];
    tr.appendChild(el(d, 'td', { class: 'rs-rv-state' }, [el(d, 'span', { 'aria-hidden': 'true' }, [mark]), el(d, 'span', { class: 'sr-only' }, [word])]));
    const note: string[] = [];
    if (e.kind === 'missing') note.push('not in the file');
    if (e.reason) note.push(REASON[e.reason] || e.reason);
    if (e.kind === 'invalid') {
      const p = (e.warnings || [])[0];
      note.push(p ? `${p.column}: ${p.message}` : 'see the file');
    }
    if (e.kind === 'cosmetic') note.push('spelling only');
    if (e.kind === 'ambiguous') note.push(`matches ${plural((e.candidates || []).length, 'rule')}: choose one, or add it as new`);
    if (e.hint) note.push(e.hint.text);
    // the note comes third (R2-1): "not in the file", the reason a row needs a choice, the hint that pairs it with a rule
    const last = el(d, 'td', { class: 'rs-rv-note' }, [note.join(' · ')]);
    // a row that needs a choice: add it as a new rule, or update one of the rules it could be
    if (e.kind === 'ambiguous' || (e.kind === 'conflict' && (e.reason === 'id-moved' || e.reason === 'unknown-id' || e.reason === 'duplicate-id')) || (e.kind === 'new' && e.hint)) {
      const sel = el(d, 'select', { 'aria-label': `What to do with ${e.id || 'line ' + e.line}`, class: 'rs-rv-pick' }, [el(d, 'option', { value: '' }, ['Leave it out'])]) as HTMLSelectElement;
      if (e.kind !== 'new') sel.appendChild(el(d, 'option', { value: 'new' }, ['Add as a new rule']));
      const cands = e.candidates || (e.hint ? [plan.entries[e.hint.entry].index as number] : []);
      for (const ci of cands) if (ci !== undefined) sel.appendChild(el(d, 'option', { value: 'pair:' + ci }, [`Update rule ${String(h.current()[ci] ? h.current()[ci].id : ci + 1)}`]));
      const cur = choices.rows.get(i);
      if (cur && cur.take) sel.value = cur.asNew ? 'new' : cur.pair !== undefined ? 'pair:' + cur.pair : '';
      sel.addEventListener('change', () => {
        if (!sel.value) setChoice(i, null);
        else if (sel.value === 'new') setChoice(i, { take: true, asNew: true });
        else setChoice(i, { take: true, pair: Number(sel.value.slice(5)) });
        redraw(false);
      });
      if (note.length) last.appendChild(el(d, 'br'));
      last.appendChild(sel);
    }
    tr.appendChild(last);
    tr.appendChild(el(d, 'td', { class: 'rs-rv-id mono' }, [e.id || (e.line ? `line ${e.line}` : '')]));
    valueCells(e, i, tr);
    return tr;
  };

  const drawTable = (): void => {
    wrap.textContent = '';
    const list = plan.entries.map((e, i) => ({ e, i })).filter((x) => shown.has(chipOf(x.e)));
    const table = el(d, 'table', { class: 'rs-rv-table' });
    // the column widths are the grid's, so a value reads as it does there (R2-1 (c))
    const cg = el(d, 'colgroup', {}, [el(d, 'col', { class: 'rs-rv-c-tick' }), el(d, 'col', { class: 'rs-rv-c-state' }), el(d, 'col', { class: 'rs-rv-c-note' }), el(d, 'col', { class: 'rs-rv-c-id' })]);
    let width = 30 + 24 + 240 + 76; // (the four leading columns: styles.css)
    for (const c of h.columns) {
      const col = el(d, 'col');
      col.style.width = c.width + 'px';
      width += c.width;
      cg.appendChild(col);
    }
    table.appendChild(cg);
    table.style.width = width + 'px'; // a fixed layout keeps these widths; the box scrolls sideways
    // the group band over the names, as in the grid (R2-1 (d)); fixed text, never model text
    const band = el(d, 'tr', { class: 'rs-rv-band', 'aria-hidden': 'true' }, [el(d, 'th', { colspan: '4', class: 'rs-rv-blead' }, [''])]);
    let seg: HTMLElement | null = null;
    let segId: string | null = null;
    for (const c of h.columns) {
      const gid = c.group ? c.group.id : '';
      if (!seg || gid !== segId) {
        seg = el(d, 'th', { colspan: '0', class: 'rs-rv-bseg' + (c.group ? ' rs-g' + c.group.tone : '') }, [c.group ? c.group.label : '']);
        band.appendChild(seg);
        segId = gid;
      }
      seg.setAttribute('colspan', String(Number(seg.getAttribute('colspan')) + 1));
    }
    const head = el(d, 'tr', {}, [el(d, 'th', { scope: 'col' }, [el(d, 'span', { class: 'sr-only' }, ['Take'])]), el(d, 'th', { scope: 'col' }, [el(d, 'span', { class: 'sr-only' }, ['Change'])]), el(d, 'th', { scope: 'col' }, ['Note']), el(d, 'th', { scope: 'col' }, ['id'])]);
    for (const c of h.columns) head.appendChild(el(d, 'th', { scope: 'col', class: c.group && c.group.first ? 'rs-gfirst' : '', title: c.legend.meaning }, [c.id]));
    table.appendChild(el(d, 'thead', {}, [band, head]));
    const tb = el(d, 'tbody');
    for (const x of list.slice(0, page * PAGE)) tb.appendChild(rowFor(x.e, x.i));
    table.appendChild(tb);
    wrap.appendChild(table);
    if (!list.length) wrap.appendChild(el(d, 'p', { class: 'help' }, ['No row of the chosen kinds. Use the buttons above to show more.']));
    if (list.length > page * PAGE) {
      const more = button(`Show ${Math.min(PAGE, list.length - page * PAGE)} more of ${list.length - page * PAGE}`, '', () => { page++; drawTable(); });
      wrap.appendChild(more);
    }
  };

  /** What the choice does, in words: nothing moves until the box is ticked, and the first matching row decides. */
  const drawOrder = (): void => {
    if (!plan.orderDiffers) return;
    orderText.textContent = '';
    const line = (t: string, cls = 'help'): void => void orderText.appendChild(el(d, 'p', { class: cls }, [t]));
    const rule = 'A rule the file does not have stays right after the rule it follows now.';
    const effect = orderEffect(plan, h.current(), choices);
    if ('error' in effect) return line(effect.error);
    if (!effect.moved.length) return line(`The rules that are ticked and matched are in the same order: nothing moves. ${rule}`);
    const names = effect.moved.slice(0, 8).join(', ') + (effect.moved.length > 8 ? ` and ${effect.moved.length - 8} more` : '');
    line(`${choices.fileOrder ? '' : 'If ticked: '}${plural(effect.moved.length, 'rule')} ${effect.moved.length === 1 ? 'moves' : 'move'} (${names}). ${rule}`);
    if (!effect.turned.length) return line(effect.complete ? 'The first matching rule decides: no two rules that change places can match the same traffic and decide it differently.' : 'The first matching rule decides: too many pairs to compare them all — check the order before Apply.');
    // (the line that matters most here: a warning, not one more hint)
    const said = el(d, 'div', { class: 'rs-problem-text' }, ['The first matching rule decides. These may now decide the same traffic differently:']);
    const list = el(d, 'ul', {});
    for (const t of effect.turned.slice(0, 5)) list.appendChild(el(d, 'li', {}, [`${t.first} comes before ${t.second}`]));
    said.appendChild(list);
    if (effect.turned.length > 5 || !effect.complete) said.appendChild(d.createTextNode('… and possibly more pairs.'));
    orderText.appendChild(el(d, 'div', { class: 'rs-problem rs-problem-warn rs-rv-turned' }, [icon(d, 'warning'), said]));
  };

  const drawFoot = (): void => {
    foot.textContent = '';
    const edits = planEdits(plan, h.current(), choices);
    const ok = !('error' in edits);
    // the summary says what the FILE has and what is ticked, apart (R2-15): before any tick it never reads as "no changes"
    const has = [nNew ? `${nNew} new` : '', nChanged ? `${nChanged} changed` : '', nMissing ? `${nMissing} not in it` : ''].filter((x) => x).join(', ');
    const fileLine = has ? `The file has ${has}.` : plan.orderDiffers ? 'The file changes no rule’s cells.' : 'The file changes no rule.';
    const reorder = !('error' in edits) && !!edits.order;
    if ('error' in edits) summary.textContent = choices.rows.size ? edits.error : `Ticked: none yet. ${fileLine}`;
    else {
      const upd = new Set(edits.updates.map((u) => u.id)).size;
      const n = edits.appended.length + upd + edits.deletedIds.length;
      const order = reorder ? ' The rows take the file’s order.' : '';
      summary.textContent = n || reorder ? `Ticked: ${edits.appended.length} to add, ${upd} to update, ${edits.deletedIds.length} to delete.${order} ${fileLine} Nothing is in the model until the editor’s Apply.` : `Ticked: none yet. ${fileLine}`;
    }
    const total = ok ? (edits as PlanEdits).appended.length + (edits as PlanEdits).updates.length + (edits as PlanEdits).deletedIds.length : 0;
    foot.appendChild(el(d, 'span', { class: 'rs-rv-notes' }, [h.notes.join(' ')]));
    foot.appendChild(button('Discard the import', '', () => h.cancel()));
    const go = button('Take the ticked rows into the draft', 'primary', () => {
      const e = planEdits(plan, h.current(), choices);
      if ('error' in e) {
        summary.textContent = e.error;
        return;
      }
      const err = h.apply(e, `Import ${plan.kind}`);
      if (err) summary.textContent = err;
    }, 'Make the ticked changes in the editor’s draft as one step; Apply of the editor then writes them into the model', !ok || (total === 0 && !reorder));
    go.setAttribute('data-act', 'rs-review-apply');
    foot.appendChild(go);
  };

  const redraw = (full = true): void => {
    drawBar();
    drawChips();
    if (full) drawTable();
    else {
      // a tick changes the rows' look and the summary, not which rows are shown
      drawTable();
    }
    drawOrder();
    drawFoot();
  };
  redraw();
  return root;
}
