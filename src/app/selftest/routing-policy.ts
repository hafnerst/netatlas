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
    // a network policy: none on the router until its default action is chosen
    const np = q('#side-body .np-box') as HTMLDetailsElement | null;
    check('a network policy is one collapsed line too: none written, it forwards everything it routes', !!np && !np.open && /^Network policy · none: it forwards everything it routes$/.test(np.querySelector('summary')!.textContent || ''), np ? np.querySelector('summary')!.textContent || '' : 'no box');
    const start = q('#side-body .np-box select[data-t="np-add"]') as HTMLSelectElement;
    start.value = 'deny';
    start.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    check('… choosing its default action starts it (policy: {default: deny}), the box stays open with its rule table', /policy:\n\s+default: deny/.test(app.exportText()) && (q('#side-body .np-box') as HTMLDetailsElement).open && !!q('#side-body .np-box [data-rules="policy"] [data-act="rule-add"][data-v="permit"]'));
    (q('#side-body .np-box [data-act="rule-add"][data-v="permit"]') as HTMLElement).click();
    await tick();
    const src = q('#side-body .np-box .rule-table tbody tr input[data-t="csv"]') as HTMLInputElement;
    src.value = 'hq-core1, hq-core2';
    src.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    check('… a rule: action, source (a short list as text), in order', /rules:\n\s+- \{action: permit, source: \[hq-core1, hq-core2\]\}/.test(app.exportText()), app.exportText().slice(app.exportText().indexOf('policy:'), app.exportText().indexOf('policy:') + 120));
    app.undo();
    app.undo();
    app.undo();
    await tick();
    check('… undo, step by step, back to no policy', app.exportText() === before);
    app.select(null);
    app.mdoc!.markSaved();
  }
}
