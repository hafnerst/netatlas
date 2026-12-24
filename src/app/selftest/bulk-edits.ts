// Self-test section "bulk-edits" (src/app/selftest.ts runs it; "#selftest=bulk-edits" runs it alone).
import { type SelfTestContext, tick } from './context';

export async function bulkEdits(ctx: SelfTestContext): Promise<void> {
  const { app, doc, q, check } = ctx;
  // ---- edit several ports: a panel in the Inspector, previewed, one undo step
  {
    const bkYaml = 'netatlas: 1\ntitle: Bulk check\ndevices:\n  - id: sw\n    type: switch\n    interfaces:\n      - {id: p1, vlans: 10}\n      - {id: p2, vlans: 10}\n      - {id: p3, vlans: [10, 20], native: 10}\n';
    app.loadText(bkYaml, 'bulk-check.yaml', 'file');
    await tick();
    app.select('device:sw', true);
    await tick();
    const btn = q('#side [data-command="edit.bulk-ports"]') as HTMLButtonElement | null;
    check('a switch’s Inspector offers Edit several ports…', !!btn && !btn.disabled && /Edit several ports…/.test(btn.textContent || ''), btn ? btn.textContent || '' : 'none');
    btn!.click();
    await tick();
    check('… the panel stands in the Inspector, not in a window', !!q('#side-body #ports-panel') && !app.toolWindow() && /Edit several ports of sw/.test(q('#ports-panel')!.textContent || ''));
    const before = app.exportText();
    const press = (sel: string): void => void (q(sel) as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    press('#ports-panel [data-pick="all"]');
    press('#ports-panel [data-ports-action="trunk-vlan"]');
    press('#ports-panel [data-vlan-change="add"]');
    const vin = q('#ports-vlan') as HTMLInputElement;
    vin.value = '30';
    vin.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    const lines = (k: string): string[] => Array.from(doc.querySelectorAll(`#ports-preview [data-preview="${k}"]`)).map((r) => r.textContent || '');
    check('… the preview groups: the trunk changes, the access ports are left alone with the reason; nothing changed yet', lines('change').length === 1 && /^1 port: .*\(p3\)$/.test(lines('change')[0]) && lines('left').some((l) => /^2 ports left alone: .*access port/.test(l)) && app.exportText() === before, lines('change').concat(lines('left')).join(' | '));
    press('#ports-apply');
    await tick();
    check('… Apply writes the trunk only', /\{id: p3, vlans: \[10, 20, 30\], native: 10\}/.test(app.exportText()) && /\{id: p1, vlans: 10\}/.test(app.exportText()), app.exportText());
    app.undo();
    await tick();
    check('… undone at once', app.exportText() === before);
    app.mdoc!.markSaved();
  }
}
