// Self-test section "consistency-checks" (src/app/selftest.ts runs it; "#selftest=consistency-checks" runs it alone).
import { CHECKS } from '../../analysis/checks';
import { ModelDoc } from '../../editor/document';
import { type SelfTestContext, tick } from './context';

export async function consistencyChecks(ctx: SelfTestContext): Promise<void> {
  const { app, doc, click, check, q, setField } = ctx;
  // ------------------------------------------------ consistency checks: Problems tab, settings, fields
  {
    app.loadExampleNamed('consistency-checks.yaml');
    click('[data-view-btn="physical"]');
    click('[data-tab="problems"]');
    await tick();
    const md = (): ModelDoc => app.mdoc as ModelDoc;
    const items = (): HTMLElement[] => Array.from(doc.querySelectorAll('#side-body [data-problems="checks"] .issue')) as HTMLElement[];
    const all = md().findings.length;
    const ids = new Set(items().map((i) => i.getAttribute('data-check')));
    check(
      'Problems: the file’s own problems and the consistency checks are listed apart; the demo shows a finding of every check, each with its id, title, message and the objects it concerns',
      md().valid && !!q('#side-body [data-problems="format"]') && items().length === all && CHECKS.every((c) => ids.has(c.id)) &&
        items().every((i) => !!i.querySelector('.check-id') && !!i.querySelector('.check-title') && !!i.querySelector('.msg')) && !!q('#side-body [data-problems="checks"] .issue-objects [data-goto]'),
      `${items().length} of ${all}; missing: ${CHECKS.filter((c) => !ids.has(c.id)).map((c) => c.id).join(',')}`,
    );
    check('the severity of a finding is written, not only coloured', items().every((i) => /^(error|warning|info)$/.test((i.querySelector('.sev') || { textContent: '' }).textContent || '')));
    const warnings = md().findings.filter((f) => f.severity === 'warning').length;
    const wBtn = q('#side-body [data-problems-filter="warning"]') as HTMLElement;
    wBtn.click();
    await tick();
    const again = q('#side-body [data-problems-filter="warning"]') as HTMLElement;
    check(
      'the severity filter hides the warnings (a toggle button with aria-pressed, focus kept) and shows them again',
      items().length === all - warnings && again.getAttribute('aria-pressed') === 'false' && doc.activeElement === again && items().every((i) => !i.classList.contains('warning')),
      `${items().length} / ${all - warnings}`,
    );
    again.click();
    await tick();
    check('… all findings again', items().length === all && q('#side-body [data-problems-filter="warning"]')!.getAttribute('aria-pressed') === 'true');
    const ov = q('#side-body .pr-overrides');
    check('the checks the model changes are named: duplicate-mac as info', !!ov && ov.getAttribute('data-overrides') === 'duplicate-mac=info' && /duplicate-mac as info/.test(ov.textContent || ''));
    // an object a finding concerns: a click selects it
    const goto = q('#side-body [data-check="duplicate-router-id"] [data-goto="device:r2"]') as HTMLElement | null;
    if (goto) goto.click();
    await tick();
    check('an object named in a finding is a link that selects it', !!goto && app.session!.state.selected === 'device:r2');
    // the finding itself goes to its field
    click('[data-tab="problems"]');
    await tick();
    const mtuItem = q('#side-body .issue[data-check="link-mtu-mismatch"]') as HTMLElement;
    mtuItem.click();
    await tick();
    const mtuIn = q(`#side-body input[data-p$='"mtu"]']`) as HTMLInputElement | null;
    const mtuField = mtuIn ? (mtuIn.closest('.field') as HTMLElement) : null;
    check(
      'clicking a finding opens its object in the Edit tab; the field it concerns shows the message',
      app.session!.state.selected === 'iface:r1:e0' && !!mtuIn && mtuIn.value === '9000' && !!mtuField && /MTU 9000 at r1:e0, 1500 at r2:e0/.test(mtuField.textContent || ''),
      mtuField ? mtuField.textContent || '' : 'no MTU field',
    );
    // fix it in the field: the finding goes
    await setField(`#side-body input[data-p$='"mtu"]']`, '1500');
    check('editing the MTU to match removes the finding (one undo step)', !md().findings.some((f) => f.check === 'link-mtu-mismatch') && md().findings.length === all - 1);
    app.undo();
    await tick();
    // the model's check settings
    click('[data-tab="problems"]');
    await tick();
    click('#side-body [data-problems-settings]');
    await tick();
    const sel = (id: string): HTMLSelectElement | null => q(`#side-body [data-group="checks"] select[data-t="check-setting"][data-k="${id}"]`) as HTMLSelectElement | null;
    check(
      'the model settings list every check with its default and what this model makes of it',
      !!q('#side-body [data-group="checks"]') && doc.querySelectorAll('#side-body [data-group="checks"] select[data-t="check-setting"]').length === CHECKS.length && sel('duplicate-mac')!.value === 'info' && sel('lag-min-links')!.value === '' && !!sel('lag-min-links')!.getAttribute('aria-label'),
    );
    await setField('#side-body [data-group="checks"] select[data-k="lag-min-links"]', 'off');
    check('a check switched off writes the checks section and its findings go', /\nchecks:\n {2}duplicate-mac: info\n {2}lag-min-links: off\n/.test(app.exportText()) && !md().findings.some((f) => f.check === 'lag-min-links'), app.exportText().slice(-120));
    await setField('#side-body [data-group="checks"] select[data-k="lag-min-links"]', 'error');
    check('… another severity changes the findings’ severity', md().findings.filter((f) => f.check === 'lag-min-links').every((f) => f.severity === 'error') && /lag-min-links: error/.test(app.exportText()));
    app.undo();
    app.undo();
    await tick();
    check('… and undo restores the defaults', !/lag-min-links:/.test(app.exportText()) && md().findings.length === all);
    // a port's speed and duplex at a link end
    app.select('link:t4');
    click('[data-tab="edit"]');
    await tick();
    const lIndex = md().findEntity('link', 't4')!.index;
    const dpx = q(`#side-body select[data-t="end-duplex"][data-p='["links",${lIndex},"b"]']`) as HTMLSelectElement | null;
    const spd = q(`#side-body input[data-t="end-text"][data-p='["links",${lIndex},"b","speed"]']`) as HTMLInputElement | null;
    check('a link end has its port’s speed and duplex in the Edit tab', !!dpx && dpx.value === 'half' && !!spd && spd.value === '100M');
    await setField(`#side-body select[data-t="end-duplex"][data-p='["links",${lIndex},"b"]']`, 'full');
    await setField(`#side-body input[data-t="end-text"][data-p='["links",${lIndex},"b","speed"]']`, '1G');
    check(
      'setting them to match the other end clears the duplex and speed findings',
      !md().findings.some((f) => f.check === 'link-duplex-mismatch' || f.check === 'link-speed-mismatch') && /b: \{device: sw2, interface: p4, speed: 1G, duplex: full\}/.test(app.exportText()),
      app.exportText().match(/- id: t4[\s\S]{0,160}/)?.[0],
    );
    app.undo();
    app.undo();
    md().markSaved();
  }
}
