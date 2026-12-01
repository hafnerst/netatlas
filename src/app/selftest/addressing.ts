// Self-test section "addressing" (src/app/selftest.ts runs it; "#selftest=addressing" runs it alone).
import { addressingOverview } from '../../analysis/addressing';
import { ModelDoc } from '../../editor/document';
import { addressingCsv } from '../../ui/addressing';
import { type SelfTestContext, tick } from './context';

export async function addressing(ctx: SelfTestContext): Promise<void> {
  const { app, doc, click, q, check } = ctx;
  // ------------------------------------------------ Analyze → Addressing overview
  {
    app.loadExampleNamed('addressing.yaml');
    click('[data-view-btn="logical"]');
    await tick();
    const yamlBefore = app.exportText();
    const undoBefore = (q('#btn-undo') as HTMLButtonElement).disabled;
    const entry = q('#btn-addressing') as HTMLButtonElement;
    check('Analyze → Addressing is in the menu with its key, enabled with a model; it opens the workspace, not a dialog', !!entry && !entry.disabled && /^Addressing$/.test((entry.querySelector('.mi-label') as HTMLElement).textContent || '') && (entry.querySelector('.mi-hint') as HTMLElement).textContent === 'I' && entry.closest('#analyze-menu') !== null && !entry.hasAttribute('aria-haspopup'));
    click('#analyze-btn');
    entry.click();
    await tick();
    const dlgOpen = (): boolean => app.addressingOpen;
    const rows = (): HTMLElement[] => Array.from(doc.querySelectorAll(':is(#toolwin, [data-an-root]) .addr-row')) as HTMLElement[];
    const m = app.session!.model;
    const ov = addressingOverview(m);
    const listings = ov.vrfs.reduce((s, g) => s + g.networks.length, 0);
    check(
      'the overview lists the networks of each VRF (default table first) with prefix, VLAN, name, gateway / VIP, hosts, allocation, the next unallocated address and the unallocated ranges; the context line says what it evaluates; the filter has the focus',
      dlgOpen() && rows().length === listings && doc.querySelectorAll(':is(#toolwin, [data-an-root]) .addr-vrf').length === ov.vrfs.length && /Default table/.test(q(':is(#toolwin, [data-an-root]) .addr-vrf h3')!.textContent || '') &&
        ['Prefix', 'VLAN', 'Name', 'Gateway / VIP', 'Hosts', 'Allocated', 'Next unallocated', 'Unallocated in model'].every((h) => (q(':is(#toolwin, [data-an-root]) .addr-table thead')!.textContent || '').indexOf(h) >= 0) &&
        /^Result shown: Configured model · Entire architecture · computed \d\d:\d\d:\d\d$/.test(q(':is(#toolwin, [data-an-root]) .an-ctx-line')!.textContent || '') &&
        doc.activeElement === q('#addr-filter') && /10\.10\.10\.1/.test(q(':is(#toolwin, [data-an-root]) .addr-row[data-addr-net="corp"] .addr-gw')!.textContent || '') && /1\.2 %/.test(q(':is(#toolwin, [data-an-root]) .addr-row[data-addr-net="corp"]')!.textContent || '') && /× \/64/.test(q(':is(#toolwin, [data-an-root]) .addr-row[data-addr-net="corp6"]')!.textContent || ''),
      `${rows().length} rows / ${listings}`,
    );
    // utilization is text, not only a bar
    check('utilization is written as text (the bar is only decoration)', rows().every((r) => /%|\/64|\/\d+/.test((r.querySelector('.addr-util') as HTMLElement).textContent || '')) && Array.from(doc.querySelectorAll(':is(#toolwin, [data-an-root]) .addr-bar')).every((b) => b.getAttribute('aria-hidden') === 'true'));
    // filter
    const filter = q('#addr-filter') as HTMLInputElement;
    filter.value = 'srv';
    filter.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    const shownIds = rows().map((r) => r.getAttribute('data-addr-net'));
    check('the filter narrows the rows (by member device here) and the status line says how many are shown; the focus stays in the filter', shownIds.join() === 'mgmt' && /^1 of \d+ network listings shown/.test(q('#addr-status')!.textContent || '') && doc.activeElement === filter, shownIds.join());
    filter.value = '';
    filter.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    // sort
    (q(':is(#toolwin, [data-an-root]) [data-addr-sort="util"]') as HTMLElement).click();
    await tick();
    const th = (q(':is(#toolwin, [data-an-root]) [data-addr-sort="util"]') as HTMLElement).closest('th') as HTMLElement;
    const firstAsc = rows()[0].getAttribute('data-addr-net');
    (q(':is(#toolwin, [data-an-root]) [data-addr-sort="util"]') as HTMLElement).click();
    await tick();
    const th2 = (q(':is(#toolwin, [data-an-root]) [data-addr-sort="util"]') as HTMLElement).closest('th') as HTMLElement;
    check(
      'a column header sorts (aria-sort ascending, then descending on a second press), and keeps the focus',
      th.getAttribute('aria-sort') === 'ascending' && th2.getAttribute('aria-sort') === 'descending' && rows()[0].getAttribute('data-addr-net') !== firstAsc && doc.activeElement === q(':is(#toolwin, [data-an-root]) [data-addr-sort="util"]'),
    );
    (q(':is(#toolwin, [data-an-root]) [data-addr-sort="prefix"]') as HTMLElement).click();
    await tick();
    // members
    const tog = q(':is(#toolwin, [data-an-root]) .addr-row[data-addr-net="corp"] [data-addr-toggle]') as HTMLElement;
    const mrow = doc.getElementById(tog.getAttribute('aria-controls') as string) as HTMLElement;
    const hiddenBefore = mrow.hidden;
    tog.click();
    await tick();
    check(
      'a network’s members open below it (aria-expanded): device, interface, address, how it is obtained, DNS name',
      hiddenBefore && !mrow.hidden && tog.getAttribute('aria-expanded') === 'true' && /dist/.test(mrow.textContent || '') && /10\.10\.10\.3\/24/.test(mrow.textContent || '') && /How/.test(mrow.textContent || '') && /Configured/.test(mrow.textContent || ''),
    );
    tog.click();
    await tick();
    check('duplicates, overlaps and addresses in no network are listed', !!q(':is(#toolwin, [data-an-root]) [data-addr-list="duplicates"]') && !!q(':is(#toolwin, [data-an-root]) [data-addr-list="overlaps"]') && doc.querySelectorAll(':is(#toolwin, [data-an-root]) [data-addr-list="orphans"] li').length === ov.orphans.length && ov.orphans.length > 0);
    // the page does not scroll sideways (the tables do, inside their region)
    check('the window fits the browser window: no sideways scrolling of the page', doc.documentElement.scrollWidth <= doc.documentElement.clientWidth + 1 && !!q(':is(#toolwin, [data-an-root]) .addr-scroll[role="region"][aria-label]'));
    // CSV
    const csv = addressingCsv(ov);
    check('the table as CSV: a header and a line per listing', csv.split('\r\n').length === listings + 2 && /^vrf,prefix,vlan,name,network_id/.test(csv));
    // a click on a network selects it in the diagram beside the window, which stays open
    (q(':is(#toolwin, [data-an-root]) .addr-row[data-addr-net="corp"] [data-addr-goto="network:corp"]') as HTMLElement).click();
    await tick();
    check('clicking a network selects it in the diagram; Analyze stays in front beside it (its panels, not a modal dialog)', dlgOpen() && app.session!.state.selected === 'network:corp' && !(q('#modal') as HTMLDialogElement).open && app.workspace() === 'analyze' && doc.body.getAttribute('data-workspace') === 'analyze');
    // a row selected: its members, allocation and unallocated ranges on the right, the network marked in the diagram
    (q('[data-an-root] .addr-row[data-addr-net="corp"] td:nth-child(2)') as HTMLElement).click();
    await tick();
    check('Analyze workspace: a network’s row selected shows its details on the right (members, allocation, unallocated) and marks it in the diagram', app.analyzeSelection() === 'net:|corp' && /Members/.test(q('#ws-an-right #an-detail')!.textContent || '') && /10.10.10.3/.test(q('#ws-an-right #an-detail')!.textContent || '') && !!q('#viewport [data-ref="network:corp"].ws-sel'), app.analyzeSelection());
    await app.exitWorkspace();
    await tick();
    // the key I opens it again, with its state; Esc closes it and the focus returns
    app.select(null);
    (q('#canvas') as unknown as HTMLElement).focus();
    doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'i', bubbles: true }));
    await tick();
    check('the key I opens the overview', dlgOpen());
    (q('#addr-filter') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await tick();
    check('Esc inside the panels (here: the filter) never leaves Analyze', dlgOpen());
    (q('#canvas') as unknown as HTMLElement).focus();
    // (layered: the network still selected from before — its evidence kept across leaving and coming back — is let go first)
    check('coming back keeps the network selected and its evidence on the right', app.analyzeSelection() === 'net:|corp' && !!q('#ws-an-right #an-detail[data-ev-kind="Network"]'), app.analyzeSelection());
    doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await tick();
    check('Esc in the diagram first lets the selected evidence go; Analyze stays', dlgOpen() && app.analyzeSelection() === '' && !!q('#ws-an-right .an-ev-empty'));
    (q('#canvas') as unknown as HTMLElement).focus();
    doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await tick();
    check('Esc in the diagram leaves it (the editing panels again); the model is unchanged and no undo step was added', !dlgOpen() && app.workspace() === 'edit' && !!q('#outline-body') && app.exportText() === yamlBefore && (q('#btn-undo') as HTMLButtonElement).disabled === undoBefore);
    // both themes: the overview is drawn with the theme's colours
    for (const theme of ['light', 'dark']) {
      app.theme.set(theme as 'light' | 'dark');
      void app.openAddressing();
      await tick();
      const cs = doc.defaultView!.getComputedStyle(q('#sim-dock') as HTMLElement);
      const link = doc.defaultView!.getComputedStyle(q(':is(#toolwin, [data-an-root]) .addr-row .ref') as HTMLElement).color;
      check(`${theme} theme: the overview uses the theme’s background and link colours`, cs.backgroundColor !== '' && link !== cs.backgroundColor && dlgOpen());
      await app.exitWorkspace();
      await tick();
    }
    // the Inspector offers the next free address
    app.select('iface:srv:eth0');
    click('[data-tab="edit"]');
    await tick();
    const nf = q('#side-body [data-next-free-field] select') as HTMLSelectElement | null;
    // (10.20.0.1 is the router's address in VRF MGMT on the same segment: one address space, so it is not offered)
    check('Edit tab: an interface offers the next unallocated address of a network of its VRF, not one another VRF uses on its segment', !!nf && Array.from(nf.options).some((o) => o.value === 'mgmt' && /→ 10\.20\.0\.2\/24/.test(o.textContent || '')), nf ? Array.from(nf.options).map((o) => o.textContent).join(' | ') : 'none');
    if (nf) {
      nf.value = 'mgmt';
      (q('#side-body [data-act="add-next-free"]') as HTMLElement).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 11 }));
      await tick();
    }
    check('“+ Add” appends that address to the interface (one undo step)', /- \{id: eth0, ip: \[10\.20\.0\.10\/24, 10\.20\.0\.2\/24\]/.test(app.exportText()) || /10\.20\.0\.2\/24/.test(app.exportText().slice(app.exportText().indexOf('id: srv'))), app.exportText().slice(app.exportText().indexOf('id: srv'), app.exportText().indexOf('id: srv') + 200));
    app.undo();
    await tick();
    check('… undo removes it', app.exportText() === yamlBefore);
    app.theme.set('dark');
    (app.mdoc as ModelDoc).markSaved();
  }
}
