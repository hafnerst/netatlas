/**
 * Propose rows from relations… (a firewall without rows): the rows that
 * would permit what the model's relations carry through it
 * (analysis/relation-rows.ts), each ticked to add (exact ones ticked, the
 * ones to review not), and the pairs that could not be traced. Add = one
 * undo step (ModelDoc.addProposedRows); Cancel changes nothing. Model text
 * reaches the page only as text nodes.
 */
import { RelationProposal, Untraced } from '../analysis/relation-rows';
import { RulesetKind, RulesetRow, columnIds } from '../model/ruleset';
import { DialogOpts } from './dialogs';
import { el } from './dom';

type Ask = (opts: DialogOpts) => Promise<string>;

/** A row in words: its id and its written cells in the contract's order ("cm-3: s-ip 10.0.0.0/24 · d-port 443 · …"). */
export function rowLine(kind: RulesetKind, row: RulesetRow): string {
  const cells = columnIds(kind)
    .filter((k) => row[k] !== undefined && row[k] !== '')
    .map((k) => `${k} ${row[k]}`);
  return `${row.id ? row.id + ': ' : ''}${cells.join(' · ')}${row.relation ? ' · relation ' + row.relation : ''}`;
}

/** Propose rows from relations…: the proposals to tick; resolves with the rows to add, or null (Cancel). */
export async function askPropose(doc: Document, ask: Ask, device: string, proposals: RelationProposal[], untraced: Untraced[], context: string): Promise<RulesetRow[] | null> {
  const body = el(doc, 'div', { class: 'propose-win', id: 'rs-propose' });
  body.appendChild(el(doc, 'p', { class: 'muted small' }, [`${device} has no rows yet. These would permit what the model’s relations carry through it (one BI row per pair of a relation’s devices whose traced path crosses ${device}). Tick the ones to add. A policy that ${device} lacks, or its missing default action, is written with them (enabled, default deny); a default action already chosen stays. Nothing is added by itself, and drawing a relation never adds a row. ${context}`]));
  const boxes: Array<{ cb: HTMLInputElement; p: RelationProposal }> = [];
  if (!proposals.length) body.appendChild(el(doc, 'p', { class: 'small' }, [`No relation’s traced path crosses ${device}.`]));
  proposals.forEach((p, k) => {
    const cb = el(doc, 'input', { type: 'checkbox', id: `rs-prop-${k}`, 'data-rs-prop': String(k) }) as HTMLInputElement;
    cb.checked = p.status === 'exact';
    boxes.push({ cb, p });
    body.appendChild(
      el(doc, 'div', { class: 'propose-item', 'data-status': p.status }, [
        el(doc, 'label', { for: `rs-prop-${k}` }, [cb, ' ', el(doc, 'strong', {}, [`relation ${p.relation}`]), ` (${p.protocol}) ${p.from} ↔ ${p.to}`, p.status === 'review' ? el(doc, 'span', { class: 'warn' }, [` — to review: ${p.why || ''}`]) : '']),
        el(doc, 'p', { class: 'small mono' }, [rowLine('communication_matrix', p.row)]),
      ]),
    );
  });
  if (untraced.length) {
    const ul = el(doc, 'ul', { class: 'small' });
    for (const u of untraced) ul.appendChild(el(doc, 'li', {}, [`relation ${u.relation}: ${u.from} ↔ ${u.to} — ${u.why}`]));
    body.appendChild(el(doc, 'div', { id: 'rs-untraced' }, [el(doc, 'p', { class: 'small' }, ['Not traced (whether they cross is not known; nothing is proposed for them):']), ul]));
  }
  const v = await ask({ title: `Propose rows from relations — ${device}`, body: [body], buttons: [{ label: 'Add the ticked rows', value: 'apply', kind: 'primary' }, { label: 'Cancel', value: 'cancel' }], className: 'propose-dialog', closeButton: true, help: 'protocols' });
  return v === 'apply' ? boxes.filter((b) => b.cb.checked).map((b) => b.p.row) : null;
}
