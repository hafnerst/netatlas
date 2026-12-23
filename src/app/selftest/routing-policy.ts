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
    // the NAT rules: a group of their own on every device that routes, with an empty state that starts the first (TASK-UX2)
    const natG = q('#side-body [data-group="nat"]') as HTMLElement | null;
    const natStart = q('#side-body [data-group="nat"] [data-act="rs-open"][data-v="nat_rules"]') as HTMLElement | null;
    check('a router without NAT rules still shows its NAT rules as a group of their own (not inside the policy), saying none yet and that they are not simulated without a NAT service, with "Add the first NAT rule…"', !!natG && !natG.closest('.np-box') && /none · no NAT service: not simulated/.test((natG.querySelector('.fold-sum') as HTMLElement | null)?.textContent || '') && !!natStart && natStart.textContent === 'Add the first NAT rule…' && /No NAT rules yet/.test(natG.textContent || ''), natG ? (natG.textContent || '').slice(0, 160) : 'no NAT group');
    natStart!.click();
    await tick(40);
    check('… it opens the NAT rules editor on that router, empty (nothing in the model until Apply)', !!q('#modal[open].ruleset-dialog') && /NAT rules/.test((q('#modal .rs-status') as HTMLElement).textContent || '') && (q('#modal .rs-grid') as HTMLElement).getAttribute('aria-rowcount') === '1' && app.exportText() === before, (q('#modal .rs-status') as HTMLElement | null)?.textContent || 'no editor');
    (q('#modal [data-rs="cancel"]') as HTMLElement).click();
    await tick(20);
    const start = q('#side-body .np-box select[data-t="np-add"]') as HTMLSelectElement;
    start.value = 'deny';
    start.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    check('… choosing its default action starts it (enabled, default_action: deny, one filter group), the box stays open with its communication matrix and "Configure communication matrix…"', /policy:\n\s+enabled: true\n\s+default_action: deny\n\s+filter_groups:/.test(app.exportText()) && (q('#side-body .np-box[data-np]') as HTMLDetailsElement).open && (q('#side-body .np-box [data-rules="communication_matrix"] [data-act="rs-open"]') as HTMLElement | null)?.textContent === 'Configure communication matrix…' && /^0 rows/.test((q('#side-body .np-box [data-rs-summary="communication_matrix"]') as HTMLElement).textContent || ''));
    (q('#side-body .np-box [data-rules="communication_matrix"] [data-act="rs-open"]') as HTMLElement).click();
    await tick(40);
    check('… "Configure communication matrix…" opens the full-window ruleset editor on that device’s communication matrix', !!q('#modal[open].ruleset-dialog') && /Communication matrix/.test((q('#modal .rs-status') as HTMLElement).textContent || '') && /enabled/.test((q('#modal .rs-status') as HTMLElement).textContent || ''), (q('#modal .rs-status') as HTMLElement | null)?.textContent || 'no editor');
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
  // ---- Propose rows from relations…: the rows a firewall without a policy would need for the relations through it, to review and tick
  {
    const yaml = 'netatlas: 1\ntitle: Relations through firewalls\ndevices:\n  - {id: pc, type: endpoint, interfaces: [{id: eth0, ip: 10.0.1.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.1.1}]}\n  - id: fw\n    type: firewall\n    interfaces: [{id: in, ip: 10.0.1.1/24}, {id: out, ip: 10.0.2.1/24}]\n    policy: {enabled: true, default_action: deny}\n  - id: fw2\n    type: firewall\n    interfaces: [{id: a, ip: 10.0.4.1/24}, {id: b, ip: 10.0.3.1/24}]\n  - {id: srv, type: server, interfaces: [{id: eth0, ip: 10.0.2.10/24}, {id: eth1, ip: 10.0.4.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.2.1}, {prefix: 10.0.3.0/24, via: 10.0.4.1}]}\n  - {id: db, type: server, interfaces: [{id: eth0, ip: 10.0.3.10/24}], routes: [{prefix: 0.0.0.0/0, via: 10.0.3.1}]}\nlinks:\n  - {id: l1, a: "pc:eth0", b: "fw:in"}\n  - {id: l2, a: "fw:out", b: "srv:eth0"}\n  - {id: l3, a: "fw2:a", b: "srv:eth1"}\n  - {id: l4, a: "fw2:b", b: "db:eth0"}\nrelations:\n  - {id: sql, protocol: https, endpoints: [srv, db]}\n';
    app.loadText(yaml, 'relations-through.yaml', 'file');
    await tick();
    (q('[data-tab="edit"]') as HTMLElement).click();
    await tick();
    const before = app.exportText();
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
    app.select('device:fw', true);
    await tick();
    check('… a firewall with a policy offers no proposal', !q('#side-body [data-act="rs-propose"]'));
    app.select(null);
    app.mdoc!.markSaved();
  }
  // ---- a Layer 2 switch: an ACL / firewall policy card too; Stateful is a toggle, off by default; Propose rows from relations…
  {
    const yaml = 'netatlas: 1\ntitle: Switch ACL\ndevices:\n  - id: sw\n    type: switch\n    igmp_mld_snooping: {1: enabled}\n    interfaces: [{id: p1, vlans: 1}, {id: p2, vlans: 1}]\n  - {id: a, type: server, interfaces: [{id: eth0, ip: 10.0.0.1/24}]}\n  - {id: b, type: server, interfaces: [{id: eth0, ip: 10.0.0.2/24}]}\nlinks:\n  - {id: l1, a: "a:eth0", b: "sw:p1"}\n  - {id: l2, a: "b:eth0", b: "sw:p2"}\nrelations:\n  - {id: web, protocol: https, endpoints: [a, b]}\n';
    app.loadText(yaml, 'switch-acl.yaml', 'file');
    await tick();
    app.select('device:sw', true);
    (q('[data-tab="edit"]') as HTMLElement).click();
    await tick();
    const before = app.exportText();
    const np = q('#side-body .np-box[data-np="sw"]') as HTMLDetailsElement | null;
    check('a Layer 2 switch has the ACL / firewall policy card: none written, it forwards everything it bridges; Propose rows from relations… is offered', !!np && /^ACL \/ firewall policy · none: it forwards everything it bridges$/.test(np.querySelector('summary')!.textContent || '') && !!q('#side-body [data-act="rs-propose"][data-dev="sw"]'), np ? np.querySelector('summary')!.textContent || '' : 'no card');
    const start = q('#side-body .np-box[data-np="sw"] select[data-t="np-add"]') as HTMLSelectElement;
    start.value = 'deny';
    start.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    const tg = q('#side-body .np-box[data-np="sw"] [data-act="pol-stateful"]') as HTMLButtonElement | null;
    check('… its Stateful is a toggle, off by default (nothing written)', !!tg && tg.getAttribute('role') === 'switch' && tg.getAttribute('aria-checked') === 'false' && !/stateful:/.test(app.exportText()));
    tg!.click();
    await tick();
    const tg2 = q('#side-body .np-box[data-np="sw"] [data-act="pol-stateful"]') as HTMLButtonElement | null;
    check('… on writes stateful: true', !!tg2 && tg2.getAttribute('aria-checked') === 'true' && /stateful: true/.test(app.exportText()));
    tg2!.click();
    await tick();
    check('… off removes it again (stateless is a switch’s default)', !/stateful:/.test(app.exportText()));
    app.undo();
    app.undo();
    app.undo();
    await tick();
    check('… one undo step each', app.exportText() === before);
    app.select(null);
    app.mdoc!.markSaved();
  }
}
