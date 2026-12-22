/**
 * The two dialogs that bring rules written in an earlier form, or carried
 * only by relations, into the rulesets (model/ruleset.ts):
 *
 *   Convert to rulesets…   (a device, or every device: Convert all…) each
 *                          earlier item with its rows, exact or to review
 *                          (with the reason), and the user's choice: write
 *                          its rows, delete the earlier rule, or leave it —
 *                          a block with an item left stays in the earlier
 *                          form as a whole. Apply = one undo step.
 *   Propose rows from relations…  (a firewall without a policy) the rows
 *                          that would permit what the model's relations
 *                          carry through it, each ticked to add (exact ones
 *                          ticked, the ones to review not), and the pairs
 *                          that could not be traced. Apply = one undo step.
 *
 * Cancel changes nothing. Model text reaches the page only as text nodes.
 */
import { RelationProposal, Untraced } from '../analysis/relation-rows';
import { RulesetKind, RulesetRow, columnIds } from '../model/ruleset';
import { DeviceConvert, ItemChoice, LegacyBlock, choiceKey, convertSummary, initialChoices } from '../model/ruleset-convert';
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

const BLOCK_TEXT: { [b in LegacyBlock]: string } = {
  policy: 'Policy rules (policy.default, policy.rules) → communication matrix',
  allow: 'Allow list (simulation.allow) → communication matrix, with a policy (default deny)',
  nat: 'NAT rules (services.nat.rules) → nat_rules',
};

const CHOICE_TEXT: { [c in ItemChoice]: string } = {
  accept: 'Write its rows',
  delete: 'Delete the earlier rule (no row)',
  keep: 'Leave it (its block stays in the earlier form)',
};

/** "Apply: 7 rows written, 1 earlier rule deleted; 2 items left in the earlier form" */
export function summaryText(plan: DeviceConvert[], choices: Map<string, ItemChoice>): string {
  const s = convertSummary(plan, choices);
  if (!s.blocks) return `Nothing to convert yet: every block has an item left in the earlier form${s.kept ? ` (${s.kept})` : ''}. Decide its items to convert it.`;
  return `Apply converts ${s.blocks} block${s.blocks === 1 ? '' : 's'}: ${s.rows} row${s.rows === 1 ? '' : 's'} written${s.deleted ? `, ${s.deleted} earlier rule${s.deleted === 1 ? '' : 's'} deleted` : ''}${s.kept ? `; ${s.kept} item${s.kept === 1 ? '' : 's'} left in the earlier form (their blocks too)` : ''}. One undo step.`;
}

/** Convert to rulesets…: the plan with its choices; resolves with the choices to apply, or null (Cancel). */
export async function askConvert(doc: Document, ask: Ask, plan: DeviceConvert[], title: string): Promise<Map<string, ItemChoice> | null> {
  const choices = initialChoices(plan);
  const body = el(doc, 'div', { class: 'convert-win', id: 'rs-convert' });
  body.appendChild(el(doc, 'p', { class: 'muted small' }, ['Each rule written in the earlier form, with the rows it becomes. Exact: the rows decide what the rule decided. To review: they can’t be exact (the reason is given) — write them and fix them in the communication matrix, delete the rule, or leave it. A block is converted only when each of its items is decided. Nothing changes before Apply.']));
  const sum = el(doc, 'p', { id: 'rs-convert-sum', role: 'status', class: 'small' }, [summaryText(plan, choices)]);
  for (const d of plan) {
    const sec = el(doc, 'section', { class: 'convert-dev', 'data-device': d.device }, [el(doc, 'h3', {}, [d.device])]);
    for (const b of ['policy', 'allow', 'nat'] as LegacyBlock[]) {
      const items = d.items.filter((x) => x.block === b);
      if (!items.length && !(b === 'policy' && d.legacyDefault)) continue;
      sec.appendChild(el(doc, 'h4', {}, [BLOCK_TEXT[b]]));
      if (b === 'policy' && d.legacyDefault) sec.appendChild(el(doc, 'p', { class: 'small' }, [`default: ${d.defaultAction === 'allow' ? 'permit' : 'deny'} → default_action: ${d.defaultAction || '(not readable)'}; enabled: true`]));
      const kind: RulesetKind = b === 'nat' ? 'nat_rules' : 'communication_matrix';
      for (const it of items) {
        const key = choiceKey(d.device, it.from);
        const sel = el(doc, 'select', { 'data-rs-choice': key, 'aria-label': `${d.device} ${it.from}: what to do` }) as HTMLSelectElement;
        for (const c of ['accept', 'delete', 'keep'] as ItemChoice[]) sel.appendChild(el(doc, 'option', { value: c }, [CHOICE_TEXT[c]]));
        sel.value = choices.get(key) || 'keep';
        sel.addEventListener('change', () => {
          choices.set(key, sel.value as ItemChoice);
          sum.textContent = summaryText(plan, choices);
        });
        const rows = el(doc, 'ul', { class: 'small mono' });
        for (const r of it.rows) rows.appendChild(el(doc, 'li', {}, [rowLine(kind, r)]));
        sec.appendChild(
          el(doc, 'div', { class: 'convert-item', 'data-rs-item': key, 'data-status': it.status }, [
            el(doc, 'p', {}, [el(doc, 'strong', {}, [it.from]), ` ${it.was} — `, it.status === 'exact' ? el(doc, 'span', { class: 'ok' }, ['exact']) : el(doc, 'span', { class: 'warn' }, [`to review: ${it.why || ''}`])]),
            rows,
            sel,
          ]),
        );
      }
    }
    body.appendChild(sec);
  }
  body.appendChild(sum);
  const v = await ask({ title, body: [body], buttons: [{ label: 'Apply', value: 'apply', kind: 'primary' }, { label: 'Cancel', value: 'cancel' }], className: 'convert-dialog', closeButton: true, help: 'protocols' });
  return v === 'apply' ? choices : null;
}

/** Propose rows from relations…: the proposals to tick; resolves with the rows to add, or null (Cancel). */
export async function askPropose(doc: Document, ask: Ask, device: string, proposals: RelationProposal[], untraced: Untraced[], context: string): Promise<RulesetRow[] | null> {
  const body = el(doc, 'div', { class: 'convert-win', id: 'rs-propose' });
  body.appendChild(el(doc, 'p', { class: 'muted small' }, [`${device} has no policy: its traffic is not evaluated. Earlier releases let the traffic of the model’s relations through it. These rows would permit that traffic (one BI row per pair of devices whose traced path crosses ${device}). Tick the ones to add: ${device} gets a policy (enabled, default deny) with them. Drawing a relation never adds a row. ${context}`]));
  const boxes: Array<{ cb: HTMLInputElement; p: RelationProposal }> = [];
  if (!proposals.length) body.appendChild(el(doc, 'p', { class: 'small' }, [`No relation’s traced path crosses ${device}.`]));
  proposals.forEach((p, k) => {
    const cb = el(doc, 'input', { type: 'checkbox', id: `rs-prop-${k}`, 'data-rs-prop': String(k) }) as HTMLInputElement;
    cb.checked = p.status === 'exact';
    boxes.push({ cb, p });
    body.appendChild(
      el(doc, 'div', { class: 'convert-item', 'data-status': p.status }, [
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
  const v = await ask({ title: `Propose rows from relations — ${device}`, body: [body], buttons: [{ label: 'Add the ticked rows', value: 'apply', kind: 'primary' }, { label: 'Cancel', value: 'cancel' }], className: 'convert-dialog', closeButton: true, help: 'protocols' });
  return v === 'apply' ? boxes.filter((b) => b.cb.checked).map((b) => b.p.row) : null;
}
