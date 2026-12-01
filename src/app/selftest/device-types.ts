// Self-test section "device-types" (src/app/selftest.ts runs it; "#selftest=device-types" runs it alone).
import { ModelDoc } from '../../editor/document';
import { DEVICE_TYPES } from '../../model/device-types';
import { type SelfTestContext, tick } from './context';

export async function deviceTypes(ctx: SelfTestContext): Promise<void> {
  const { app, doc, q, check, click } = ctx;
  // ------------------------------------ device-type visibility: the Device types filter
  {
    if (app.mdoc) app.mdoc.markSaved();
    app.loadExampleNamed('device-types.yaml');
    const s = (): NonNullable<typeof app.session> => app.session!;
    const md = (): ModelDoc => app.mdoc as ModelDoc;
    const tbtn = q('#types-btn') as HTMLButtonElement;
    const tpanel = q('#types-panel') as HTMLElement;
    // the checkbox of a type in the (opened) Device types panel
    const tbox = (k: string): HTMLInputElement => {
      if (tpanel.hidden) tbtn.click();
      return q(`#types-list input[data-type-keys="${k}"]`) as HTMLInputElement;
    };
    const ep = { click: (): void => tbox('endpoint').click(), get checked(): boolean { return tbox('endpoint').checked; } };
    // (the example's server is a hypervisor: its row's keys are "server:hypervisor")
    const svBox = (): HTMLInputElement => {
      if (tpanel.hidden) tbtn.click();
      return q('#types-list label[data-type-row="server"] input') as HTMLInputElement;
    };
    const sv = { click: (): void => svBox().click(), get checked(): boolean { return svBox().checked; } };
    const m = s().model;
    const typed = (t: string): string[] => m.devices.filter((d) => d.type === t).map((d) => d.id);
    const eps = typed('endpoint');
    const srv = typed('server');
    const onScreen = (): string[] => (Array.prototype.map.call(doc.querySelectorAll('#viewport g.device'), (e: Element) => (e.getAttribute('data-ref') || '').slice(7)) as string[]).sort();
    const inSvg = (svgText: string, id: string): boolean => svgText.indexOf(`data-ref="device:${id}"`) >= 0;
    const posOf = (view: 'physical' | 'logical'): string => JSON.stringify(Array.from(s().positionsFor(view)));
    const yaml = app.exportText();
    const undo = md().canUndo();
    const full = { physical: posOf('physical'), logical: posOf('logical') };
    tbtn.click();
    await tick();
    const rows = Array.prototype.map.call(doc.querySelectorAll('#types-list label:not(.tp-sub)'), (r: Element) => [r.getAttribute('data-type-row'), ((r.querySelector('span') as HTMLElement).textContent || '').trim(), (r.querySelector('.tp-count') as HTMLElement).textContent]) as string[][];
    const used = DEVICE_TYPES.filter((t) => m.devices.some((d) => d.type === t.id));
    check(
      'Device types: next to Devices, "Device types: All" for a new model; one checked row per type the model uses, by its display name and in the format\'s order, with its number of devices; types the model does not use are left out',
      /^Device types: All/.test(tbtn.textContent || '') && tbtn.getAttribute('aria-expanded') === 'true' && rows.length === used.length && rows.every((r, i) => r[0] === used[i].id && r[1] === used[i].label && Number(r[2]) === m.devices.filter((d) => d.type === used[i].id).length) &&
        Array.prototype.every.call(doc.querySelectorAll('#types-list input'), (b: HTMLInputElement) => b.checked && !b.disabled) && (q('#devices-btn') as HTMLElement).parentElement!.nextElementSibling === tbtn.parentElement && rows.find((r) => r[0] === 'endpoint')![2] === '2',
      JSON.stringify(rows),
    );
    check('the panel is a labelled dialog; the first type has the focus after the keyboard opens it (Arrow Down), and Esc closes it and returns the focus', (() => {
      tpanel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      const closed = tpanel.hidden && doc.activeElement === tbtn && tbtn.getAttribute('aria-expanded') === 'false';
      tbtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      const first = q('#types-list input') as HTMLElement;
      return closed && !tpanel.hidden && doc.activeElement === first && tpanel.getAttribute('role') === 'dialog' && /Device types/.test(tpanel.getAttribute('aria-label') || '');
    })());
    for (const view of ['physical', 'logical'] as const) {
      click(`[data-view-btn="${view}"]`);
      await tick();
      const before = onScreen();
      const pos = new Map(s().positionsFor(view));
      ep.click();
      await tick();
      const noEp = onScreen();
      const svgNoEp = app.exportSvg();
      const png = await app.exportPng();
      const kept = Array.from(s().positionsFor(view)).every(([id, p]) => !m.index.devices.has(id) || (!!pos.get(id) && pos.get(id)!.x === p.x && pos.get(id)!.y === p.y));
      const epLinks = m.links.filter((l) => eps.indexOf(l.a.device) >= 0 || eps.indexOf(l.b.device) >= 0);
      check(
        `${view} view: Endpoint off hides the endpoints and what depends on them, on screen and in the SVG and PNG exports; every other device stays where it was; the button and the status bar say "${used.length - 1} of ${used.length}"`,
        eps.every((id) => noEp.indexOf(id) < 0 && !inSvg(svgNoEp, id)) && noEp.every((id) => before.indexOf(id) >= 0) && noEp.length > 0 && kept && png.width > 0 && png.height > 0 && s().isFiltered() &&
          !(q('#filter-hint') as HTMLElement).hidden && epLinks.every((l) => !q(`#viewport [data-ref="link:${l.id}"]`) && svgNoEp.indexOf(`data-ref="link:${l.id}"`) < 0) && (view === 'logical' || epLinks.length > 0) &&
          new RegExp(`^Device types: ${used.length - 1} of ${used.length}`).test(tbtn.textContent || '') && tbtn.classList.contains('filtered') && /off: Endpoint/.test(tbtn.getAttribute('aria-label') || '') &&
          new RegExp(`device types: ${used.length - 1} of ${used.length} \\(off: Endpoint\\)`).test(q('#status')!.textContent || ''),
        `${noEp.join()} kept=${kept} ${tbtn.textContent}`,
      );
      sv.click();
      await tick();
      const none = onScreen();
      const svgNone = app.exportSvg();
      check(`${view} view: Server off as well hides both types; the export follows`, eps.concat(srv).every((id) => none.indexOf(id) < 0 && !inSvg(svgNone, id)) && none.length > 0 && !sv.checked && !ep.checked && /off: .*Endpoint/.test(tbtn.getAttribute('aria-label') || '') && /off: .*Server/.test(tbtn.getAttribute('aria-label') || ''), none.join());
      ep.click();
      await tick();
      const epBack = onScreen();
      check(`${view} view: Endpoint on again while Server stays off brings back the endpoints only`, srv.every((id) => epBack.indexOf(id) < 0) && eps.every((id) => (before.indexOf(id) >= 0) === (epBack.indexOf(id) >= 0)), epBack.join());
      sv.click();
      await tick();
      check(
        `${view} view: both on again: the complete diagram with its saved positions; the YAML, the undo history and the saved layout are unchanged`,
        onScreen().join() === before.join() && !s().isFiltered() && posOf(view) === full[view] && app.exportText() === yaml && md().canUndo() === undo && (q('#filter-hint') as HTMLElement).hidden && ep.checked && sv.checked && /^Device types: All/.test(tbtn.textContent || ''),
      );
    }
    // Clear and Select all
    click('[data-view-btn="physical"]');
    tbox('endpoint');
    click('#types-none');
    await tick();
    const cleared = onScreen();
    const clearedText = tbtn.textContent || '';
    click('#types-all');
    await tick();
    check(
      'Clear hides every device ("Device types: 0 of N", every box unchecked); Select all brings back the complete diagram with its saved positions',
      cleared.length === 0 && new RegExp(`^Device types: 0 of ${used.length}`).test(clearedText) && !s().isFiltered() && posOf('physical') === full.physical && Array.prototype.every.call(doc.querySelectorAll('#types-list input'), (b: HTMLInputElement) => b.checked),
      clearedText,
    );
    tpanel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    // combined with the Devices selection
    const btn = q('#devices-btn') as HTMLButtonElement;
    // (the hypervisor among the example's servers)
    const hv = m.devices.filter((d) => d.type === 'server' && !!d.hypervisor).map((d) => d.id)[0];
    const pick = ['edge', eps[0], hv];
    app.setDevices(pick);
    await tick();
    const subsetPos = posOf('physical');
    sv.click();
    await tick();
    tpanel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    btn.click();
    await tick();
    const row = q(`#devices-list [data-device-row="${hv}"]`);
    const total = m.devices.length;
    check(
      'with a device selection, Server off narrows it: the selected server leaves the diagram, the selection itself is kept (its row stays checked and says "hidden: type Hypervisor server off": it is a hypervisor), and the counts say what is shown',
      onScreen().join() === ['edge', eps[0]].sort().join() && s().selectedDevices().size === 3 && new RegExp(`Devices: 2 of ${total}`).test(btn.textContent || '') && !!row && row.classList.contains('type-hidden') && /hidden: type Hypervisor server off/.test(row.textContent || '') &&
        (row.querySelector('input') as HTMLInputElement).checked && new RegExp(`showing 2 of ${total} devices`).test(q('#status')!.textContent || ''),
      `${onScreen().join()} ${btn.textContent}`,
    );
    (q('#devices-panel') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    ep.click();
    await tick();
    check('… Endpoint off as well leaves only the selected router', onScreen().join() === 'edge' && s().selectedDevices().size === 3);
    ep.click();
    sv.click();
    await tick();
    tpanel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    btn.click();
    await tick();
    check(
      '… both on again: exactly the previous selection, with its devices where they were; the saved layout is untouched',
      onScreen().join() === pick.slice().sort().join() && posOf('physical') === subsetPos && s().selectedDevices().size === 3 && app.exportText() === yaml && !md().dirty && !(row && (q(`#devices-list [data-device-row="${srv[0]}"]`) as HTMLElement).classList.contains('type-hidden')),
    );
    (q('#devices-panel') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    app.setDevices(m.devices.map((d) => d.id));
    check('Select all brings back the complete diagram', !s().isFiltered() && posOf('physical') === full.physical);
    // a model with Layer 2 and Layer 3 switches: Switch with two sub-entries
    app.loadExampleNamed('protocol-simulation.yaml');
    await tick();
    const pm = s().model;
    const l2 = pm.devices.filter((d) => d.type === 'switch' && !d.layer3).map((d) => d.id);
    const l3 = pm.devices.filter((d) => d.type === 'switch' && d.layer3).map((d) => d.id);
    const sw = tbox('switch:l2 switch:l3');
    const sub2 = q('#types-list [data-type-row="switch:l2"]') as HTMLElement;
    const sub3 = q('#types-list [data-type-row="switch:l3"]') as HTMLElement;
    const subsOk = !!sw && !!sub2 && !!sub3 && sub2.classList.contains('tp-sub') && /Layer 2/.test(sub2.textContent || '') && (sub2.querySelector('.tp-count') as HTMLElement).textContent === String(l2.length) &&
      (q('#types-list [data-type-row="switch"] .tp-count') as HTMLElement).textContent === String(l2.length + l3.length);
    (sub2.querySelector('input') as HTMLInputElement).click();
    await tick();
    const shown = s().shownDevices();
    check(
      'Switch is one entry with Layer 2 and Layer 3 under it when the model has both: Layer 2 off hides only the Layer 2 switches, and Switch shows a mixed state',
      subsOk && l2.length > 0 && l3.length > 0 && l2.every((id) => !shown.has(id)) && l3.every((id) => shown.has(id)) && tbox('switch:l2 switch:l3').indeterminate && /off: Layer 2 switch/.test(tbtn.getAttribute('aria-label') || ''),
    );
    tbox('switch:l2 switch:l3').click();
    await tick();
    check('… checking Switch shows both kinds again', !s().isFiltered() && !tbox('switch:l2 switch:l3').indeterminate && tbox('switch:l2').checked);
    tpanel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  }
}
