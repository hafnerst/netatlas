// Self-test section "device-view" (src/app/selftest.ts runs it; "#selftest=device-view" runs it alone).
import { type SelfTestContext, tick } from './context';

export async function deviceView(ctx: SelfTestContext): Promise<void> {
  const { app, doc, check, q, click, downloads, pictures } = ctx;
  // ------------------------------------------------ the Device view: one device and its neighbours, in a pop-up
  const res = app.loadText(
    [
      'netatlas: 1',
      'devices:',
      '  - id: a',
      '    label: Edge router',
      '    type: router',
      '    description: The site’s edge',
      '    attrs: {vendor: Acme, model: R-900, serial: SN-4711}',
      '    interfaces: [{id: e0, ip: 10.0.0.1/24}, {id: e1}]',
      '  - {id: b, type: router, interfaces: [{id: e0, ip: 10.0.0.2/24}]}',
      '  - {id: c, type: switch, interfaces: [{id: p1, vlans: 10}]}',
      'links:',
      '  - {id: l1, a: "a:e0", b: "b:e0"}',
      '  - {id: l2, a: "a:e1", b: "c:p1"}',
      'relations:',
      '  - {id: r1, protocol: bgp, endpoints: ["a:e0", "b:e0"]}',
      '',
    ].join('\n'),
    'device-view.yaml',
    'file',
  );
  check('the model of the test opens', !!app.session && app.session.model.devices.length === 3, res.errors.map((e) => e.message).join('; '));
  if (!app.session) return;
  app.setView('physical');
  await tick(30);
  const yamlBefore = app.exportText();
  const undoBefore = app.mdoc!.canUndo();
  const dlg = (): HTMLDialogElement => q('#modal') as HTMLDialogElement;
  const isOpen = (): boolean => dlg().open && dlg().classList.contains('dv-dialog');
  const card = (id: string): HTMLElement | null => q(`#dv-pane .dv-card[data-device="${id}"]`) as HTMLElement | null;
  const canvas = q('#canvas') as unknown as HTMLElement;
  const cmd = app.commands.find((c) => c.id === 'view.device');

  // a dialog shown before (Start simulation…, cancelled) leaves nothing on the shared <dialog> that acts later: in a
  // full run its Enter listener once pressed its old Start and closed the Device view at an Enter on a card
  const started = app.openStartDialog();
  await tick();
  dlg().dispatchEvent(new Event('cancel', { cancelable: true }));
  check('(setup) the Start simulation dialog opened and was cancelled; nothing started', (await started) === false && !dlg().open);

  // the command's state: off with a reason without a selected device
  app.select(null);
  await tick();
  const offState = cmd ? cmd.state(app) : null;
  check('Device view… (palette, V) is unavailable without a selected device, saying why', !!offState && !offState.enabled && /Select a device/.test(offState.reason || ''), offState ? offState.reason || '' : 'no command');

  // V with a device selected opens it, on the view on screen
  app.select('device:a');
  await tick();
  canvas.focus();
  canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', bubbles: true, cancelable: true }));
  await tick();
  const st = app.deviceViewState;
  check('V opens the Device view of the selected device, as a modal pop-up, on the Physical view it was opened from', isOpen() && !!st && st.device === 'a' && st.view === 'physical' && (q('#modal-title') as HTMLElement).textContent === 'Device view: Edge router', JSON.stringify(st));
  const centre = (q('#dv-pane .dv-centre') as Element | null)?.textContent || '';
  check('the device in the middle shows its facts and every attribute: vendor, model, serial, its note', /vendor/.test(centre) && /Acme/.test(centre) && /R-900/.test(centre) && /SN-4711/.test(centre) && /The site’s edge/.test(centre), centre);
  const cb = card('b');
  const cc = card('c');
  check('a neighbour’s card shows its address on that connection and its type; a switch port without one says L2 only', !!cb && /10\.0\.0\.2\/24/.test(cb.textContent || '') && /Router/.test(cb.textContent || '') && !!cc && /L2 only/.test(cc.textContent || '') && /switch/i.test(cc.textContent || ''));
  check('the line names its two ports', /e0 → e0/.test((q('#dv-pane') as HTMLElement).textContent || ''));
  check('the cards are buttons in the Tab order, named for a screen reader', !!cb && cb.getAttribute('role') === 'button' && cb.getAttribute('tabindex') === '0' && /Router/.test(cb.getAttribute('aria-label') || ''));
  check('the focus starts on the view switch, in the pop-up', (doc.activeElement as HTMLElement | null)?.getAttribute('data-mode') === 'physical');

  // Enter on a card re-centres on it; Back returns
  cb!.focus();
  cb!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  await tick();
  const st2 = app.deviceViewState;
  check('Enter on a neighbour’s card puts it in the middle (the title says so), the pop-up stays open, and the card of the device left has the focus', !!st2 && st2.device === 'b' && st2.history.join() === 'a' && isOpen() && /Device view: b/.test((q('#modal-title') as HTMLElement).textContent || '') && doc.activeElement === card('a'), JSON.stringify(st2));
  const back = q('#modal .dv-back') as HTMLButtonElement;
  check('Back is available after a re-centre', !!back && !back.disabled);
  back.click();
  await tick();
  const st3 = app.deviceViewState;
  check('Back returns to the device before; Back is then unavailable', !!st3 && st3.device === 'a' && !st3.history.length && back.disabled, JSON.stringify(st3));

  // the Physical | Logical switch
  click('#modal .dv-mode[data-mode="logical"]');
  await tick();
  const st4 = app.deviceViewState;
  const lb = card('b');
  check('Logical shows the relations: the BGP peer with its session address, no card for the switch it has no relation with', !!st4 && st4.view === 'logical' && !!lb && /10\.0\.0\.2\/24/.test(lb.textContent || '') && /BGP/.test((q('#dv-pane') as HTMLElement).textContent || '') && !card('c'));
  check('… and the switch shows which is on (aria-pressed)', (q('#modal .dv-mode[data-mode="logical"]') as HTMLElement).getAttribute('aria-pressed') === 'true' && (q('#modal .dv-mode[data-mode="physical"]') as HTMLElement).getAttribute('aria-pressed') === 'false');
  check('the diagram behind it keeps its view and selection', app.session.state.view === 'physical' && app.session.state.selected === 'device:a');

  // Save picture ▾ (footer): a keyboard menu, PNG and SVG through the view's picture export
  const saveBtn = q('#modal .dv-save-btn') as HTMLButtonElement | null;
  const saveMenu = (): HTMLElement | null => q('#dv-save-menu') as HTMLElement | null;
  check('the footer has Save picture ▾ beside Show in diagram, a menu button', !!saveBtn && saveBtn.getAttribute('aria-haspopup') === 'menu' && saveBtn.getAttribute('aria-expanded') === 'false' && saveBtn.nextElementSibling === saveMenu() && (saveBtn.parentElement as HTMLElement).nextElementSibling === q('#modal [data-value="show"]'));
  saveBtn!.click();
  await tick();
  const items = (): HTMLElement[] => Array.from(doc.querySelectorAll('#dv-save-menu [role="menuitem"]')) as HTMLElement[];
  check('it opens a menu of PNG and SVG with the focus on PNG', !saveMenu()!.hidden && saveBtn!.getAttribute('aria-expanded') === 'true' && items().map((x) => x.getAttribute('data-format')).join() === 'png,svg' && doc.activeElement === items()[0]);
  saveMenu()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
  const onSvg = doc.activeElement === items()[1];
  saveMenu()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  await tick();
  check('↓ moves to SVG; Esc closes the menu (not the pop-up) and the focus returns to the button', onSvg && saveMenu()!.hidden && isOpen() && doc.activeElement === saveBtn && saveBtn!.getAttribute('aria-expanded') === 'false');
  const saveAs = async (format: 'png' | 'svg'): Promise<{ name: string; text: string } | undefined> => {
    const had = downloads.length;
    saveBtn!.click();
    await tick();
    const item = items().find((x) => x.getAttribute('data-format') === format);
    if (item) item.click();
    // (the download is awaited, as the picture export's own checks do: a PNG is encoded asynchronously)
    for (let n = 0; n < 1500 && downloads.length === had; n++) await tick(10);
    const d = downloads.length > had ? downloads[downloads.length - 1] : undefined;
    if (d) await d.ready;
    return d;
  };
  const png = await saveAs('png');
  const pngBlob = png ? pictures.get(png.name) : undefined;
  check('PNG downloads “<model>-<device>-<view>.png”, a PNG image; the pop-up stays open', !!png && png.name === 'device-view-a-logical.png' && !!pngBlob && pngBlob.type === 'image/png' && pngBlob.size > 1000 && isOpen(), png ? png.name : 'no download');
  const svg = await saveAs('svg');
  const svgText = svg ? svg.text : '';
  check(
    'SVG downloads “device-view-a-logical.svg”: a standalone picture with the device in the middle (its name and facts), a neighbour’s card and the line’s protocol, in the theme’s resolved colours on its own background',
    !!svg && svg.name === 'device-view-a-logical.svg' && /^<svg[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/.test(svgText) && /Edge router/.test(svgText) && /SN-4711/.test(svgText) && /class="dv-card"[^>]*data-device="b"/.test(svgText) && /BGP/.test(svgText) && /export-background/.test(svgText) && /data-theme="(dark|light)"/.test(svgText) && / fill="#[0-9a-f]{6}"/i.test(svgText) && !/tabindex/.test(svgText),
    svg ? svg.name + ' ' + svgText.length : 'no download',
  );

  // Esc closes it; the focus returns to where it was
  dlg().dispatchEvent(new Event('cancel', { cancelable: true }));
  await tick();
  check('Esc closes the Device view and the focus returns to the diagram, where it was', !isOpen() && app.deviceViewState === null && doc.activeElement === canvas);

  // the device's right-click menu, in the Logical view: it starts on Logical
  app.setView('logical');
  await tick(30);
  const node = q('#viewport g[data-ref="device:a"]') as unknown as Element;
  const nr = node.getBoundingClientRect();
  node.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: nr.left + nr.width / 2, clientY: nr.top + nr.height / 2, button: 2 }));
  await tick();
  const item = Array.from(doc.querySelectorAll('#dev-menu [role="menuitem"]')).find((x) => /Device view/.test(x.textContent || '')) as HTMLElement | undefined;
  check('the device’s right-click menu offers Device view…', !!item);
  if (item) item.click();
  await tick();
  const st5 = app.deviceViewState;
  check('… which opens it on the Logical view it was opened from', isOpen() && !!st5 && st5.device === 'a' && st5.view === 'logical', JSON.stringify(st5));
  click('#modal .modal-x');
  await tick();
  check('× closes it; the focus is on the diagram', !isOpen() && doc.activeElement === canvas);

  // Export device configuration…: the device's right-click menu opens a dialog that says what the file carries
  node.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: nr.left + nr.width / 2, clientY: nr.top + nr.height / 2, button: 2 }));
  await tick();
  const exp = Array.from(doc.querySelectorAll('#dev-menu [role="menuitem"]')).find((x) => /Export device configuration/.test(x.textContent || '')) as HTMLElement | undefined;
  check('the device’s right-click menu offers Export device configuration…', !!exp);
  if (exp) exp.click();
  await tick();
  const dcText = (q('#modal') as HTMLElement).textContent || '';
  check('… which opens its dialog (ready or blocked, never both) with Download only when nothing blocks', dlg().open && /Export device configuration: a/.test(dcText) && !!q('#dc-ready') !== !!q('#dc-blocked') && !!q('#modal [data-value="download"]') === !!q('#dc-ready'), dcText.slice(0, 160));
  check('… and it carries no free-form attribute of the device (SN-4711 is one)', !/SN-4711/.test(dcText));
  click('#modal [data-value="cancel"]');
  await tick();
  check('Close ends it without a file', !dlg().open);

  // the command palette
  app.setView('physical');
  await tick(30);
  app.select('device:a');
  doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }));
  await tick();
  const pin = q('#palette-input') as HTMLInputElement;
  pin.value = 'device view';
  pin.dispatchEvent(new Event('input', { bubbles: true }));
  await tick();
  pin.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  await tick(30);
  check('the command palette runs Device view… on the selected device', isOpen() && !!app.deviceViewState && app.deviceViewState.device === 'a');
  click('#modal [data-value="cancel"]');
  await tick();

  // the device form's header
  app.showTab('edit');
  await tick();
  const hb = q('#side-body [data-act="device-view"]') as HTMLElement | null;
  check('the device form’s header has a Device view button (its icon, named and with a tooltip)', !!hb && /^Device view of a$/.test(hb.getAttribute('aria-label') || '') && /Device view/.test(hb.title) && !!hb.querySelector('svg'));
  if (hb) hb.click();
  await tick();
  check('… which opens it on that device', isOpen() && !!app.deviceViewState && app.deviceViewState.device === 'a');

  // Show in diagram: closes it and selects the device in the middle
  // (a card is an SVG group: a pointer click, as a person gives it)
  const toB = card('b');
  if (toB) toB.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  await tick();
  click('#modal [data-value="show"]');
  await tick();
  check('Show in diagram closes it and selects the device that was in the middle (a click on a card had re-centred it)', !isOpen() && app.session.state.selected === 'device:b');

  check('nothing in the model changed: the YAML is the same, no undo step', app.exportText() === yamlBefore && app.mdoc!.canUndo() === undoBefore);

  // ------------------------------------------------ a cable's parts and a split cable, from both of its sides
  const res2 = app.loadText(
    [
      'netatlas: 1',
      'devices:',
      '  - {id: srv, type: endpoint, interfaces: [{id: console, stack: opaque}, {id: eth0}]}',
      '  - {id: plc, type: endpoint, interfaces: [{id: com1, stack: opaque}]}',
      '  - {id: pc, type: endpoint, interfaces: [{id: usb0, stack: opaque}, {id: eth0}]}',
      'links:',
      '  - id: l-fibre',
      '    a: "pc:eth0"',
      '    b: "srv:eth0"',
      '    parts:',
      '      - {converter: "RJ45 / FO MM", label: mc-a}',
      '      - {segment: fiber-mm, length: 80m}',
      '      - {converter: "FO MM / RJ45", label: mc-b}',
      'interconnects:',
      '  - id: console-y',
      '    topology: point_to_point',
      '    technology: {name: RS-232}',
      '    endpoints: [{port: "srv:console"}, {port: "plc:com1"}, {port: "pc:usb0"}]',
      '    parts:',
      '      - {connector: RJ45}',
      '      - split: "Y, RJ45 / 2 x RS-232"',
      '        label: y1',
      '        legs:',
      '          - {end: "plc:com1", label: to the PLC, parts: [{connector: DB9}]}',
      '          - end: "pc:usb0"',
      '            label: to the PC',
      '            parts: [{adapter: "RS-232 / USB", label: FTDI}]',
      '',
    ].join('\n'),
    'device-view-parts.yaml',
    'file',
  );
  check('(setup) the model with cable parts and a split opens', !!app.session && app.session.model.devices.length === 3, res2.errors.map((e) => e.message).join('; '));
  if (!app.session) return;
  app.setView('physical');
  await tick(30);
  const partsYaml = app.exportText();
  // the pane's texts, a wrapped one's lines joined by a space (its hover left out)
  const flat = (): string =>
    Array.from(doc.querySelectorAll('#dv-pane text'))
      .map((t) => {
        const lines = Array.from(t.querySelectorAll('tspan'));
        return lines.length ? lines.map((x) => x.textContent || '').join(' ') : t.textContent || '';
      })
      .join(' | ');
  const hovers = (): string[] => Array.from(doc.querySelectorAll('#dv-pane title')).map((t) => (t.textContent || '').trim());
  app.openDeviceView('srv');
  await tick();
  const fromTrunk = Array.from(doc.querySelectorAll('#dv-pane .dv-card')).map((c) => c.getAttribute('data-device'));
  check(
    'the trunk end of a split cable: one line per leg, each with its leg’s label and its parts in short (the fork, the adapter)',
    isOpen() && fromTrunk.filter((x) => x === 'plc').length === 1 && fromTrunk.filter((x) => x === 'pc').length === 2 && /to the PLC · via y1/.test(flat()) && /to the PC · via y1, FTDI/.test(flat()),
    `${fromTrunk.join()} | ${flat()}`,
  );
  check('a cable with converters names them on its line, from the device outward; the full parts are its hover', /via mc-b, mc-a/.test(flat()) && hovers().indexOf('converter mc-b · fiber-mm 80m · converter mc-a') >= 0 && hovers().indexOf('RJ45 · split y1 · adapter FTDI') >= 0, hovers().join(' | '));
  // re-centre on a leg's end: it reaches the trunk end only, never the other leg's end
  const toPlc = card('plc');
  if (toPlc) toPlc.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  await tick();
  const fromLeg = Array.from(doc.querySelectorAll('#dv-pane .dv-card')).map((c) => c.getAttribute('data-device'));
  check('a leg’s end of a split cable reaches the trunk end over its own leg, never the other leg’s end', !!app.deviceViewState && app.deviceViewState.device === 'plc' && fromLeg.join() === 'srv' && /to the PLC · via y1/.test(flat()) && hovers().indexOf('DB9 · split y1 · RJ45') >= 0, `${fromLeg.join()} | ${flat()}`);
  // Save picture takes the parts with it
  const had = downloads.length;
  (q('#modal .dv-save') as HTMLButtonElement).click();
  await tick();
  (q('#dv-save-menu [data-format="svg"]') as HTMLElement).click();
  for (let n = 0; n < 1500 && downloads.length === had; n++) await tick(10);
  const partsSvg = downloads.length > had ? downloads[downloads.length - 1] : undefined;
  if (partsSvg) await partsSvg.ready;
  const partsText = partsSvg ? partsSvg.text : '';
  check('its saved SVG has the leg and the parts too', !!partsSvg && partsSvg.name === 'device-view-parts-plc-physical.svg' && /to the PLC/.test(partsText) && /DB9 · split y1 · RJ45/.test(partsText), partsSvg ? partsSvg.name : 'no download');
  click('#modal .modal-x');
  await tick();
  check('(the parts) nothing in the model changed', !isOpen() && app.exportText() === partsYaml);
}
