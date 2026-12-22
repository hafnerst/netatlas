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
    check('… choosing its default action starts it (enabled, default_action: deny, one filter group), the box stays open with its communication matrix', /policy:\n\s+enabled: true\n\s+default_action: deny\n\s+filter_groups:/.test(app.exportText()) && (q('#side-body .np-box[data-np]') as HTMLDetailsElement).open && !!q('#side-body .np-box [data-rules="communication_matrix"] [data-act="rs-add"]'));
    (q('#side-body .np-box [data-rules="communication_matrix"] [data-act="rs-add"]') as HTMLElement).click();
    await tick();
    const sip = q('#side-body .np-box [data-rules="communication_matrix"] .rule-table tbody tr input[aria-label^="s-ip of cm-"]') as HTMLInputElement | null;
    check('… a row gets its id (cm-<n>, the next in the model) and nothing else; its fields say what they mean', !!sip && /communication_matrix:\n\s+- \{id: cm-\d+\}/.test(app.exportText()) && /Source address range/.test(sip.title), app.exportText().slice(app.exportText().indexOf('communication_matrix:'), app.exportText().indexOf('communication_matrix:') + 80));
    (sip as HTMLInputElement).value = '10.0.0.0/24';
    (sip as HTMLInputElement).dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    check('… a cell is written under its contract id', /- \{id: cm-\d+, s-ip: 10\.0\.0\.0\/24\}/.test(app.exportText()), app.exportText().slice(app.exportText().indexOf('communication_matrix:'), app.exportText().indexOf('communication_matrix:') + 120));
    app.undo();
    app.undo();
    app.undo();
    await tick();
    check('… undo, step by step, back to no policy', app.exportText() === before);
    app.select(null);
    app.mdoc!.markSaved();
  }
  // ---- the earlier forms: Convert to rulesets… (a preview with a choice per item, Apply = one undo step) and Propose rows from relations…
  {
    const old = 'netatlas: 1\ntitle: Earlier rules\ndevices:\n  - {id: pc, type: endpoint, interfaces: [{id: eth0, ip: 10.0.1.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.1.1}]}\n  - id: fw\n    type: firewall\n    interfaces: [{id: in, ip: 10.0.1.1/24}, {id: out, ip: 10.0.2.1/24}]\n    policy:\n      default: deny\n      rules:\n        - {name: web, action: permit, destination: 10.0.2.10, proto: tcp, dport: 443}\n  - id: fw2\n    type: firewall\n    interfaces: [{id: a, ip: 10.0.4.1/24}, {id: b, ip: 10.0.3.1/24}]\n  - {id: srv, type: server, interfaces: [{id: eth0, ip: 10.0.2.10/24}, {id: eth1, ip: 10.0.4.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.2.1}, {prefix: 10.0.3.0/24, via: 10.0.4.1}]}\n  - {id: db, type: server, interfaces: [{id: eth0, ip: 10.0.3.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.3.1}]}\nlinks:\n  - {id: l1, a: "pc:eth0", b: "fw:in"}\n  - {id: l2, a: "fw:out", b: "srv:eth0"}\n  - {id: l3, a: "fw2:a", b: "srv:eth1"}\n  - {id: l4, a: "fw2:b", b: "db:eth0"}\nrelations:\n  - {id: sql, protocol: https, endpoints: [srv, db]}\n';
    app.loadText(old, 'earlier-rules.yaml', 'file');
    await tick();
    app.select('device:fw', true);
    (q('[data-tab="edit"]') as HTMLElement).click();
    await tick();
    const before = app.exportText();
    const conv = q('#side-body [data-act="rs-convert"]') as HTMLButtonElement | null;
    check('a device with rules in the earlier form: its card offers Convert to rulesets… and Convert all…', !!conv && !!q('#side-body [data-act="rs-convert-all"]'));
    conv!.click();
    await tick();
    const item = q('#rs-convert [data-rs-item="fw|policy.rules[0]"]');
    check('… the preview: the earlier rule, exact, with the row it becomes and a choice (write its rows); nothing changed yet', !!item && item.getAttribute('data-status') === 'exact' && /d-ip 10\.0\.2\.10\/32/.test(item.textContent || '') && (q('#rs-convert select[data-rs-choice]') as HTMLSelectElement).value === 'accept' && /Apply converts 1 block: 1 row written/.test(q('#rs-convert-sum')!.textContent || '') && app.exportText() === before, item ? item.textContent || '' : 'no item');
    (q('#modal [data-value="apply"]') as HTMLElement).click();
    await tick();
    check('… Apply writes the rows and removes the earlier keys (default becomes default_action)', /policy:\n\s+enabled: true\n\s+default_action: deny\n\s+filter_groups:/.test(app.exportText()) && /communication_matrix:\n\s+- id: cm-1\n/.test(app.exportText()) && !/\n\s+rules:\n/.test(app.exportText()));
    app.undo();
    await tick();
    check('… one undo step brings the earlier form back', app.exportText() === before);
    // a firewall without a policy: the rows its relations would need, to review and tick
    app.select('device:fw2', true);
    await tick();
    const prop = q('#side-body [data-act="rs-propose"]') as HTMLButtonElement | null;
    check('a firewall without a policy offers Propose rows from relations…', !!prop);
    prop!.click();
    await tick();
    const cb = q('#rs-propose input[data-rs-prop="0"]') as HTMLInputElement | null;
    check('… the relation through it proposed as one BI row, ticked (exact), with its relation; nothing added yet', !!cb && cb.checked && /relation sql/.test(q('#rs-propose')!.textContent || '') && /dir BI/.test(q('#rs-propose')!.textContent || '') && app.exportText() === before);
    (q('#modal [data-value="apply"]') as HTMLElement).click();
    await tick();
    check('… adding it gives fw2 a policy (enabled, default deny) and the row with relation: sql', /id: fw2[\s\S]*policy:\n\s+enabled: true\n\s+default_action: deny[\s\S]*communication_matrix:\n\s+- id: cm-\d+[\s\S]*relation: sql/.test(app.exportText()));
    app.undo();
    await tick();
    check('… one undo step', app.exportText() === before);
    app.select(null);
    app.mdoc!.markSaved();
  }
}
