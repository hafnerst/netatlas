// Self-test section "routing-policy" (src/app/selftest.ts runs it; "#selftest=routing-policy" runs it alone).
import { type SelfTestContext, tick } from './context';

export async function routingPolicy(ctx: SelfTestContext): Promise<void> {
  const { app, q, check } = ctx;
  // ---- routing policy in the editor: collapsed by default, compact ordered rule tables, one undo step per change
  {
    app.loadExample(0);
    await tick();
    app.select('device:hq-rtr1');
    (q('[data-tab="edit"]') as HTMLElement).click();
    await tick();
    const before = app.exportText();
    const box = q('#side-body .rp-box[data-rp="bgp"]') as HTMLDetailsElement | null;
    check('a routing protocol’s policy is one collapsed line on its card (nothing on every device by default)', !!box && !box.open && /^Routing policy · none: every connected network is advertised, every route accepted$/.test(box.querySelector('summary')!.textContent || ''), box ? box.querySelector('summary')!.textContent || '' : 'no box');
    check('… OSPF (link-state) has no export rules to edit', !!q('#side-body .rp-box[data-rp="ospf"] [data-rules="import"]') && !q('#side-body .rp-box[data-rp="ospf"] [data-rules="export"]'));
    (q('#side-body .rp-box[data-rp="bgp"] [data-rules="export"] [data-act="rule-add"][data-v="deny"]') as HTMLElement).click();
    await tick();
    const after = app.exportText();
    const row = q('#side-body .rp-box[data-rp="bgp"] [data-rules="export"] .rule-table tbody tr');
    check('… “+ deny rule” adds an ordered rule with the action chosen (flow style), the box opens with its table', /export: \[\{action: deny\}\]|export:\n\s+- \{action: deny\}/.test(after) && !!row && (q('#side-body .rp-box[data-rp="bgp"]') as HTMLDetailsElement).open && /export 1 rule/.test(q('#side-body .rp-box[data-rp="bgp"] summary')!.textContent || ''), after.slice(after.indexOf('bgp:'), after.indexOf('bgp:') + 120));
    app.undo();
    await tick();
    check('… undo removes it (one step)', app.exportText() === before);
    // an ACL / firewall policy: none on the router until its default action is chosen
    const np = q('#side-body .np-box[data-np]') as HTMLDetailsElement | null;
    check('an ACL / firewall policy is one collapsed line too: none written, it forwards everything it routes', !!np && !np.open && /^ACL \/ firewall policy · none: it forwards everything it routes$/.test(np.querySelector('summary')!.textContent || ''), np ? np.querySelector('summary')!.textContent || '' : 'no box');
    const start = q('#side-body .np-box select[data-t="np-add"]') as HTMLSelectElement;
    start.value = 'deny';
    start.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    check('… choosing its default action starts it (enabled, default_action: deny, one filter group), the box stays open with its communication matrix and "Configure entries…"', /policy:\n\s+enabled: true\n\s+default_action: deny\n\s+filter_groups:/.test(app.exportText()) && (q('#side-body .np-box[data-np]') as HTMLDetailsElement).open && !!q('#side-body .np-box [data-rules="communication_matrix"] [data-act="rs-open"]') && /^0 rows/.test((q('#side-body .np-box [data-rs-summary="communication_matrix"]') as HTMLElement).textContent || ''));
    (q('#side-body .np-box [data-rules="communication_matrix"] [data-act="rs-open"]') as HTMLElement).click();
    await tick(40);
    check('… "Configure entries…" opens the full-window ruleset editor on that device’s communication matrix', !!q('#modal[open].ruleset-dialog') && /Communication matrix/.test((q('#modal .rs-status') as HTMLElement).textContent || '') && /enabled/.test((q('#modal .rs-status') as HTMLElement).textContent || ''), (q('#modal .rs-status') as HTMLElement | null)?.textContent || 'no editor');
    const key = (el: Element, k: string): void => void el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
    const beforeInsert = app.exportText();
    (q('#modal [data-rs="insert"]') as HTMLElement).click();
    await tick(10);
    check('… a new row gets its id (cm-<n>, the next in the model) and nothing else; nothing is in the YAML before Apply', !!q('#modal .rs-row[data-id^="cm-"]') && app.exportText() === beforeInsert, Array.from(document.querySelectorAll('#modal .rs-row')).map((r) => r.getAttribute('data-id')).join());
    const act = (): HTMLElement => document.activeElement as HTMLElement;
    key(act(), 'ArrowRight');
    key(act(), 'ArrowRight');
    key(act(), 'Enter');
    (act() as HTMLInputElement).value = '10.0.0.0/24';
    key(act(), 'Enter');
    (q('#modal [data-rs="apply"]') as HTMLElement).click();
    await tick(40);
    check('… Apply writes the row once, the cell under its contract id', !q('#modal[open]') && /communication_matrix:\n\s+- \{id: cm-\d+, s-ip: 10\.0\.0\.0\/24\}/.test(app.exportText()), app.exportText().slice(app.exportText().indexOf('communication_matrix:'), app.exportText().indexOf('communication_matrix:') + 120));
    check('… and the Inspector says "1 row"', /^1 row/.test((q('#side-body .np-box [data-rs-summary="communication_matrix"]') as HTMLElement).textContent || ''));
    app.undo();
    app.undo();
    await tick();
    check('… undo, step by step (the whole apply is one step), back to no policy', app.exportText() === before);
    app.select(null);
    app.mdoc!.markSaved();
  }
}
