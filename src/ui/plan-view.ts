/**
 * Draws a `RulePlan` (model/rule-plan.ts): a summary line, a filter by status and one line per row with the fields'
 * before → after. Used by the editor's Review and the hosts view, and by the rule import's preview. Text only: every value
 * reaches the page as a text node. A long plan is capped (each row is cheap, but a 5000-row import is not a list to read);
 * the rest is counted.
 */
import { PLAN_STATUSES, PlanRow, PlanStatus, RulePlan } from '../model/rule-plan';
import { el } from './dom';

const MARK: { [s in PlanStatus]: string } = { conflict: '!', removed: '−', added: '+', changed: '~', moved: '↕', unchanged: '=' };
const WORD: { [s in PlanStatus]: string } = { conflict: 'in conflict', removed: 'removed', added: 'added', changed: 'changed', moved: 'moved', unchanged: 'unchanged' };

const q = (t: string): string => (t === '' ? '(empty)' : `“${t.length > 60 ? t.slice(0, 57) + '…' : t}”`);

/** The text of one plan row, e.g. `~ cm-3: s-host “web” → “web1”`. */
export function planLine(r: PlanRow): string {
  const f = r.cells.map((c) => `${c.col} ${q(c.before)} → ${q(c.after)}`).join('; ');
  return `${MARK[r.status]} ${r.id} ${WORD[r.status]}${r.note ? ` (${r.note})` : ''}${f && r.status !== 'unchanged' ? `: ${f}` : ''}`;
}

/**
 * One plan row as the import review shows a change (R2-16): the mark, the id, what happens, then each field with the old
 * value struck through and the new one after it. Its text is planLine's, so a reader of the text gets the same words.
 */
function planItem(doc: Document, r: PlanRow): HTMLElement {
  const li = el(doc, 'li', { 'data-status': r.status, class: 'rs-pl-' + r.status }, [
    el(doc, 'span', { class: 'rs-pl-mark', 'aria-hidden': 'true' }, [MARK[r.status]]),
    ' ',
    el(doc, 'span', { class: 'rs-pl-id mono' }, [r.id]),
    ` ${WORD[r.status]}${r.note ? ` (${r.note})` : ''}`,
  ]);
  if (r.cells.length && r.status !== 'unchanged') {
    li.appendChild(doc.createTextNode(': '));
    r.cells.forEach((c, k) => {
      if (k) li.appendChild(doc.createTextNode('; '));
      li.appendChild(el(doc, 'span', { class: 'rs-pl-cell' }, [el(doc, 'span', { class: 'rs-pl-col mono' }, [c.col]), ' ', el(doc, 's', { class: 'rs-pl-old' }, [q(c.before)]), ' → ', el(doc, 'span', { class: 'rs-pl-new' }, [q(c.after)])]));
    });
  }
  return li;
}

export interface PlanViewOptions {
  /** at most this many rows are listed (default 100) */
  cap?: number;
  /** also list the unchanged rows (default: only counted) */
  showUnchanged?: boolean;
  /** the heading line before the counts */
  lead?: string;
}

/** The plan as an element: counts, a status filter and the list. */
export function renderPlan(doc: Document, plan: RulePlan, opts: PlanViewOptions = {}): HTMLElement {
  const cap = opts.cap || 100;
  const root = el(doc, 'div', { class: 'rs-plan', 'data-rs-plan': '' });
  const parts = PLAN_STATUSES.filter((s) => plan.counts[s] > 0).map((s) => `${plan.counts[s]} ${WORD[s]}`);
  root.appendChild(el(doc, 'p', { class: 'rs-plan-sum', 'data-rs-plan-sum': '' }, [(opts.lead ? opts.lead + ' ' : '') + (parts.length ? parts.join(', ') + '.' : 'No rows.')]));
  const list = el(doc, 'ul', { class: 'rs-review', 'data-rs-plan-list': '' });
  const more = el(doc, 'p', { class: 'muted' });
  let filter: PlanStatus | 'all' = 'all';
  let unchanged = !!opts.showUnchanged;
  const draw = (): void => {
    while (list.firstChild) list.removeChild(list.firstChild);
    let shown = 0;
    let total = 0;
    for (const r of plan.rows) {
      if (filter !== 'all' && r.status !== filter) continue;
      if (filter === 'all' && r.status === 'unchanged' && !unchanged) continue;
      total++;
      if (shown >= cap) continue;
      shown++;
      list.appendChild(planItem(doc, r));
    }
    more.textContent = total > shown ? `…and ${total - shown} more.` : '';
  };
  const present = PLAN_STATUSES.filter((s) => plan.counts[s] > 0);
  if (present.length > 1) {
    const sel = el(doc, 'select', { 'aria-label': 'Show rows', 'data-rs-plan-filter': '' }, [el(doc, 'option', { value: 'all' }, ['all changes']), ...present.map((s) => el(doc, 'option', { value: s }, [WORD[s]]))]) as HTMLSelectElement;
    sel.addEventListener('change', () => {
      filter = sel.value as PlanStatus | 'all';
      draw();
    });
    root.appendChild(sel);
  }
  if (plan.counts.unchanged > 0) {
    const cb = el(doc, 'input', { type: 'checkbox', id: 'rs-plan-unch' }) as HTMLInputElement;
    cb.checked = unchanged;
    cb.addEventListener('change', () => {
      unchanged = cb.checked;
      draw();
    });
    root.appendChild(el(doc, 'label', { class: 'rs-chk', for: 'rs-plan-unch' }, [cb, ` also list the ${plan.counts.unchanged} unchanged`]));
  }
  root.appendChild(list);
  root.appendChild(more);
  draw();
  return root;
}
