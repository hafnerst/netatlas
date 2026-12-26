// Self-test section "bulk-edits" (src/app/selftest.ts runs it; "#selftest=bulk-edits" runs it alone).
import { type SelfTestContext, tick } from './context';

export async function bulkEdits(ctx: SelfTestContext): Promise<void> {
  const { app, doc, q, check } = ctx;
  // ---- edit several ports: one dialog, its ports shown at once, previewed, one undo step
  {
    const bkYaml = 'netatlas: 1\ntitle: Bulk check\ndevices:\n  - id: sw\n    type: switch\n    interfaces:\n      - {id: p1, vlans: 10}\n      - {id: p2, vlans: 10}\n      - {id: p3, vlans: [10, 20], native: 10}\n';
    app.loadText(bkYaml, 'bulk-check.yaml', 'file');
    await tick();
    app.select('device:sw', true);
    await tick();
    const btn = q('#side [data-command="edit.bulk-ports"]') as HTMLButtonElement | null;
    check('a switch’s Inspector offers Edit several ports…', !!btn && !btn.disabled && /Edit several ports…/.test(btn.textContent || ''), btn ? btn.textContent || '' : 'none');
    (btn!.closest('details') as HTMLDetailsElement).open = true;
    // (the form remembers an open fold on its toggle event)
    await tick(10);
    btn!.click();
    await tick();
    check('… one dialog, with every port shown at once, each with its On / Off', !!q('#modal[open] #ports-dialog') && /Edit several ports of sw/.test(q('#modal')!.textContent || '') && doc.querySelectorAll('#ports-strip [data-port]').length === 3 && Array.from(doc.querySelectorAll('#ports-strip [data-port-switch]')).every((x) => x.textContent === 'On' && x.getAttribute('aria-checked') === 'true' && (x as HTMLElement).getClientRects().length > 0));
    const before = app.exportText();
    const press = (sel: string): void => void (q(sel) as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    press('#ports-dialog [data-pick="all"]');
    const said = (): string => q('#ports-help')!.textContent || '';
    (q('#ports-dialog [data-ports-action="trunk"]') as HTMLElement).click();
    const trunk = said();
    (q('#ports-dialog [data-ports-action="trunk-vlan"]') as HTMLElement).click();
    check('“Trunk VLANs” and “VLAN on trunks” each say in one line what they do: the whole list, or one VLAN and the others stay', /whole list/.test(trunk) && /one VLAN and keeps the others/.test(said()), `${trunk} | ${said()}`);
    (q('#ports-dialog [data-vlan-change="add"]') as HTMLElement).click();
    const vsel = q('#ports-vlan') as HTMLSelectElement;
    vsel.value = 'other';
    vsel.dispatchEvent(new Event('change', { bubbles: true }));
    const vin = q('#ports-vlan-other') as HTMLInputElement;
    vin.value = '30';
    vin.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    const lines = (k: string): string[] => Array.from(doc.querySelectorAll(`#ports-preview [data-preview="${k}"]`)).map((r) => r.textContent || '');
    check('… the preview groups: the trunk changes, the access ports are left alone with the reason; nothing changed yet', lines('change').length === 1 && /^1 port: .*\(p3\)$/.test(lines('change')[0]) && lines('left').some((l) => /^2 ports left alone: .*access port/.test(l)) && app.exportText() === before, lines('change').concat(lines('left')).join(' | '));
    press('#ports-apply');
    await tick();
    check('… Apply writes the trunk only', /\{id: p3, vlans: \[10, 20, 30\], native: 10\}/.test(app.exportText()) && /\{id: p1, vlans: 10\}/.test(app.exportText()), app.exportText());
    press('#ports-undo');
    await tick();
    check('… undone at once, in the dialog', app.exportText() === before && (q('#ports-undo') as HTMLButtonElement).disabled);
    // one port's state: one click, one undo step
    press('#ports-strip [data-port-switch="p2"]');
    await tick();
    const sw2 = q('#ports-strip [data-port-switch="p2"]')!;
    check('one click on a port’s On disables it in the model at once and shows Off', /\{id: p2, admin_state: down, vlans: 10\}/.test(app.exportText()) && sw2.textContent === 'Off' && sw2.getAttribute('aria-checked') === 'false' && app.mdoc!.canUndo() === 'Disable p2 of sw', app.mdoc!.canUndo() || '');
    press('#ports-strip [data-port-switch="p2"]');
    await tick();
    check('… and one more enables it', /\{id: p2, admin_state: up, vlans: 10\}/.test(app.exportText()) && sw2.textContent === 'On');
    (q('#modal [data-value="cancel"]') as HTMLElement).click();
    await tick();
    check('after Close the focus is back on the button', !q('#modal[open]') && doc.activeElement === q('#side-body [data-command="edit.bulk-ports"]'), String(doc.activeElement && doc.activeElement.outerHTML.slice(0, 80)));
    app.undo();
    app.undo();
    await tick();
    check('two undos: as it was', app.exportText() === before);
    app.mdoc!.markSaved();
  }
}
