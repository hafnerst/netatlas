// Self-test section "vlan-ports" (src/app/selftest.ts runs it; "#selftest=vlan-ports" runs it alone).
import { legendOf } from '../../diagram/legend';
import { contrast } from '../../diagram/palette';
import { ModelDoc } from '../../editor/document';
import { relatedRefs } from '../../model/queries';
import { type SelfTestContext, searchHits, tick } from './context';

export async function vlanPorts(ctx: SelfTestContext): Promise<void> {
  const { app, doc, check, click, q, answerDialog, count, drawnProblems } = ctx;
  // ------------------------------------------------ VLANs on ports (the VLAN example)
  {
    // setup: every section of the Objects list open (in a full run the toolbar section leaves it so)
    app.setOutlineFolded([]);
    app.loadExampleNamed('vlan-ports.yaml');
    await tick();
    const md = app.mdoc as ModelDoc;
    const yamlBefore = app.exportText();
    const afterEdit = async (): Promise<void> => {
      (app as unknown as { afterEdit(n?: string): void }).afterEdit();
      await tick();
    };
    check(
      'the VLAN example: valid, and its deliberate mistakes are the findings (acc3’s native VLAN, and VLAN 30 that acc1 does not allow)',
      md.valid && !md.warnings.length && md.findings.map((f) => f.check).sort().join() === 'vlan-native-mismatch,vlan-trunk-mismatch',
      md.findings.map((f) => f.message).join(' | '),
    );
    click('[data-view-btn="physical"]');
    app.select('iface:acc1:Gi1/0/48');
    click('[data-tab="edit"]');
    await tick();
    const combo = (port: string): HTMLInputElement | null => q(`#side-body input[data-t="vlan-combo"][aria-label="Add VLANs to ${port}"]`) as HTMLInputElement | null;
    const chipsOf = (port: string): string[] => Array.from(doc.querySelectorAll(`#side-body [aria-label="VLANs of ${port}"] [role="listitem"]`)).map((c) => c.getAttribute('data-vlan') || '');
    const badgeOf = (port: string): string => {
      const c = combo(port);
      const f = c ? (c.closest('.field') as HTMLElement) : null;
      const b = f ? f.querySelector('.mode-badge') : null;
      return b ? b.textContent || '' : '';
    };
    const natOf = (port: string): HTMLSelectElement | null => q(`#side-body select[data-t="vlan-native"][aria-label="Native VLAN of ${port}"]`) as HTMLSelectElement | null;
    check(
      'a trunk’s card: its VLANs as chips (each removable, named), the mode badge in words (Trunk · 10, 20, 99 (native 99)), and a Native VLAN picker',
      chipsOf('Gi1/0/48').join() === '10,20,99' && badgeOf('Gi1/0/48') === 'Trunk · 10, 20, 99 (native 99)' &&
        !!q('#side-body button[data-act="vlan-remove"][aria-label="Remove VLAN 20 from Gi1/0/48"]') && !!natOf('Gi1/0/48') && natOf('Gi1/0/48')!.value === '99',
      chipsOf('Gi1/0/48').join() + ' / ' + badgeOf('Gi1/0/48'),
    );
    // an access port: the combobox from the keyboard
    app.select('iface:acc1:Gi1/0/1');
    await tick();
    const c1 = combo('Gi1/0/1') as HTMLInputElement;
    const listOf = (c: HTMLInputElement): HTMLElement | null => doc.getElementById(c.getAttribute('aria-controls') || '');
    check(
      'an access port: “Access · VLAN 10”; the VLAN field is an ARIA combobox (role, aria-autocomplete, aria-expanded, a listbox), closed at first, its help linked',
      badgeOf('Gi1/0/1') === 'Access · VLAN 10' && !!c1 && c1.getAttribute('role') === 'combobox' && c1.getAttribute('aria-autocomplete') === 'list' && c1.getAttribute('aria-expanded') === 'false' &&
        !!listOf(c1) && listOf(c1)!.getAttribute('role') === 'listbox' && listOf(c1)!.hidden && !!doc.getElementById(c1.getAttribute('aria-describedby') || ''),
      badgeOf('Gi1/0/1'),
    );
    c1.focus();
    c1.value = '2';
    c1.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    const opts = Array.from(listOf(c1)!.querySelectorAll('[role="option"]')).map((o) => (o.textContent || '').replace(/\s+/g, ' ').trim());
    check('typing opens the model’s VLANs with their names (not the ones it has)', c1.getAttribute('aria-expanded') === 'true' && opts.length === 1 && opts[0] === 'VLAN 20 staff', opts.join(' | '));
    c1.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    await tick();
    const act = doc.getElementById(c1.getAttribute('aria-activedescendant') || '');
    check('↓ moves to an option (aria-activedescendant, aria-selected)', !!act && act.getAttribute('aria-selected') === 'true' && act.getAttribute('data-value') === '20');
    c1.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await tick();
    check(
      'Enter adds it: the port is a trunk of 10, 20 (one undo step), the badge says so, and a Native VLAN picker appears',
      /\{id: Gi1\/0\/1, vlans: \[10, 20\]\}/.test(app.exportText()) && md.canUndo() === 'Set VLANs' && badgeOf('Gi1/0/1') === 'Trunk · 10, 20' && !!natOf('Gi1/0/1'),
      badgeOf('Gi1/0/1'),
    );
    // a range typed, then a comma: added; Backspace in the empty field removes the last one
    const c2 = combo('Gi1/0/1') as HTMLInputElement;
    c2.focus();
    c2.value = '30-31,';
    c2.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    check('a range typed with a comma is added as a range', /\{id: Gi1\/0\/1, vlans: \[10, 20, 30-31\]\}/.test(app.exportText()) && chipsOf('Gi1/0/1').join() === '10,20,30-31', chipsOf('Gi1/0/1').join());
    const c3 = combo('Gi1/0/1') as HTMLInputElement;
    c3.focus();
    c3.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }));
    await tick();
    check('Backspace in the empty field removes the last VLAN', chipsOf('Gi1/0/1').join() === '10,20', chipsOf('Gi1/0/1').join());
    // the native VLAN
    const nat = natOf('Gi1/0/1') as HTMLSelectElement;
    nat.value = '10';
    nat.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    check('the Native VLAN picker writes it (one undo step); the badge names it', /\{id: Gi1\/0\/1, vlans: \[10, 20\], native: 10\}/.test(app.exportText()) && md.canUndo() === 'Set native VLAN' && badgeOf('Gi1/0/1') === 'Trunk · 10, 20 (native 10)', badgeOf('Gi1/0/1'));
    md.undo();
    md.undo();
    md.undo();
    md.undo();
    await afterEdit();
    check('… undone step by step: the file as it was', app.exportText() === yamlBefore);
    // the mandatory VLANs: removing the last one is an error at the field and in Problems, which leads back to it
    app.select('iface:acc1:Gi1/0/1');
    await tick();
    click('#side-body button[data-act="vlan-remove"][aria-label="Remove VLAN 10 from Gi1/0/1"]');
    await tick();
    const fieldOf = (port: string): HTMLElement | null => {
      const c = combo(port);
      return c ? (c.closest('.field') as HTMLElement) : null;
    };
    const fieldErr = (): string => {
      const f = fieldOf('Gi1/0/1');
      return f ? Array.from(f.querySelectorAll('.field-err')).map((e) => e.textContent || '').join(' ') : '';
    };
    check(
      'a switch port without VLANs: an error at its field (marked “*”, the badge says “No VLANs”, not in colour alone) and in the Problems tab',
      /"Gi1\/0\/1" of switch "acc1" needs its VLANs/.test(fieldErr()) && md.errors.some((e) => e.path === 'devices.acc1.interfaces[0].vlans') && !!fieldOf('Gi1/0/1') && /VLANs \*/.test(fieldOf('Gi1/0/1')!.textContent || '') && badgeOf('Gi1/0/1') === 'No VLANs',
      fieldErr() + ' / ' + badgeOf('Gi1/0/1'),
    );
    app.select(null);
    click('[data-tab="problems"]');
    await tick();
    const item = Array.from(doc.querySelectorAll('#side-body [data-problems="format"] .issue')).find((x) => /needs its VLANs/.test(x.textContent || '')) as HTMLElement | undefined;
    if (item) item.click();
    await tick();
    check('clicking the problem opens the port in the Edit tab with the focus in its VLAN field', !!item && app.session!.state.selected === 'iface:acc1:Gi1/0/1' && doc.activeElement === combo('Gi1/0/1'), doc.activeElement ? `${doc.activeElement.tagName} ${doc.activeElement.getAttribute('data-t') || ''} ${doc.activeElement.getAttribute('aria-label') || ''}` : 'nothing focused');
    // suggestions: "Same as Gi1/0/…" and "VLANs of the connected port"
    const sugg = (): HTMLButtonElement[] => Array.from(doc.querySelectorAll('#side-body [aria-label="Suggestions for the VLANs of Gi1/0/1"] button[data-act="vlan-copy"]')) as HTMLButtonElement[];
    check('suggestions: the same VLANs as a neighbouring port, in a labelled group of buttons', sugg().map((b) => b.textContent).indexOf('Same as Gi1/0/2') >= 0, sugg().map((b) => b.textContent).join(' | '));
    const same = sugg().find((b) => b.textContent === 'Same as Gi1/0/2');
    if (same) same.click();
    await tick();
    check('… one click fills it in: the error is gone', /\{id: Gi1\/0\/1, vlans: 10\}/.test(app.exportText()) && md.valid && !fieldErr(), fieldErr());
    md.undo();
    md.undo();
    await afterEdit();
    check('… undone: the file as it was', app.exportText() === yamlBefore);
    // the connected port's VLANs
    app.select('iface:acc3:Gi0/1');
    click('[data-tab="edit"]');
    await tick();
    const conn = (Array.from(doc.querySelectorAll('#side-body button[data-act="vlan-copy"]')) as HTMLButtonElement[]).find((b) => b.textContent === 'VLANs of the connected port');
    check('“VLANs of the connected port” offers the far end’s VLANs (acc1:Gi1/0/47), with what they are', !!conn && /acc1:Gi1\/0\/47: Trunk · 10, 20 \(native 10\)/.test(conn.title), conn ? conn.title : '');
    if (conn) conn.click();
    await tick();
    check('… a click makes the two ends agree: the mismatch findings go', /\{id: Gi0\/1, vlans: \[10, 20\], native: 10, description: uplink to acc1\}/.test(app.exportText()) && !md.findings.some((f) => /^vlan-/.test(f.check || '')), md.findings.map((f) => f.check).join());
    md.undo();
    await afterEdit();
    // a Layer 3 switch's routed port
    app.select('iface:core1:Te1/3');
    await tick();
    const routed = q(`#side-body input[data-act="port-routed"][data-p='["devices",0,"interfaces",3]']`) as HTMLInputElement | null;
    check('a routed port of a Layer 3 switch: “Routed”, a labelled checkbox, and no VLANs to enter', !!routed && routed.checked && !!combo('Te1/3') && combo('Te1/3')!.disabled && badgeOf('Te1/3') === 'Routed' && !!routed.closest('label'), badgeOf('Te1/3'));
    // Assign VLANs to ports…: ports ticked in a list, access or trunk (or none), one undo step
    app.select('iface:acc1:Gi1/0/5');
    await tick();
    click('#side-body button[data-act="assign-vlans"]');
    await tick(10);
    const dlg = q('#modal[open]');
    const optOf = (id: string): HTMLElement | null => q(`#assign-ports-list [data-port="${id}"]`);
    const on = (id: string): boolean => !!optOf(id) && optOf(id)!.getAttribute('aria-selected') === 'true';
    const ticked = (): string[] => Array.from(doc.querySelectorAll('#assign-ports-list [aria-selected="true"]')).map((x) => x.getAttribute('data-port') || '');
    const set = (id: string, v: string): void => {
      const i = q('#' + id) as HTMLInputElement | HTMLSelectElement | null;
      if (!i) return;
      i.value = v;
      i.dispatchEvent(new Event(i.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
    };
    const keyOn = (sel: string, key: string, shift = false): void => {
      (q(sel) as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey: shift, bubbles: true, cancelable: true }));
    };
    const prevText = (): string => (q('#assign-preview') || { textContent: '' }).textContent || '';
    const assignBtn = (): HTMLButtonElement | null => q('#modal[open] [data-value="assign"]') as HTMLButtonElement | null;
    check(
      'Assign VLANs to ports…: a dialog with a port drop-down (closed), the selected port already ticked, and no From / To fields',
      !!dlg && /Assign VLANs to ports of acc1/.test(dlg.textContent || '') && !q('#assign-from') && !q('#assign-to') && ticked().join() === 'Gi1/0/5' && q('#assign-ports-btn')!.getAttribute('aria-expanded') === 'false' && (q('.assign-panel') as HTMLElement).hidden && /^1 port: Gi1\/0\/5/.test(q('#assign-ports-btn')!.textContent || ''),
      q('#assign-ports-btn') ? q('#assign-ports-btn')!.textContent || '' : 'no button',
    );
    check('… what is still to choose is a neutral hint, not a red error: "Choose the VLAN…" (data-state incomplete), Assign unavailable', q('#assign-preview')!.getAttribute('data-state') === 'incomplete' && !q('#assign-preview .field-err') && /Choose the VLAN of the access ports/.test(prevText()) && assignBtn()!.disabled, prevText());
    check('the button’s arrow is decoration (aria-hidden), so the accessible name is the words only', !!q('#assign-ports-btn [aria-hidden="true"]') && !/▾/.test(Array.from(q('#assign-ports-btn')!.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent).join('')));
    // the list: every port of the device with what it is now, a filter, Select all shown / Clear
    (q('#assign-ports-btn') as HTMLElement).click();
    await tick();
    const lb = q('#assign-ports-list') as HTMLElement;
    check(
      'the port list is a multi-select listbox of all the device’s ports, each with its mode now; it takes the focus on the filter',
      lb.getAttribute('role') === 'listbox' && lb.getAttribute('aria-multiselectable') === 'true' && lb.querySelectorAll('[role="option"]').length === 22 && /Access · VLAN 10/.test((optOf('Gi1/0/5') || { textContent: '' }).textContent || '') && /Trunk · 10, 20, 99 \(native 99\)/.test((optOf('Gi1/0/48') || { textContent: '' }).textContent || '') && /core1:Gi1\/0\/1/.test((optOf('Gi1/0/48') || { textContent: '' }).textContent || '') && q('#assign-ports-btn')!.getAttribute('aria-expanded') === 'true' && doc.activeElement === q('#assign-ports-filter'),
      lb.querySelectorAll('[role="option"]').length + ' options',
    );
    set('assign-ports-filter', 'trunk');
    await tick();
    const shownIds = (): string[] => Array.from(lb.querySelectorAll('[role="option"]')).filter((x) => !(x as HTMLElement).hidden).map((x) => x.getAttribute('data-port') || '');
    check('the filter matches a mode: "trunk" shows the two trunks only', shownIds().join() === 'Gi1/0/47,Gi1/0/48', shownIds().join());
    set('assign-ports-filter', 'Gi1/0/1');
    await tick();
    (q('#assign-ports-all') as HTMLElement).click();
    await tick();
    check('Select all shown ticks the shown ports (names and what they connect to match) and keeps the one already ticked; hidden ports stay as they were', ['Gi1/0/1', 'Gi1/0/5', 'Gi1/0/10', 'Gi1/0/19'].every(on) && !on('Gi1/0/2') && !on('Gi1/0/20'), ticked().join());
    (q('#assign-ports-clear') as HTMLElement).click();
    set('assign-ports-filter', '');
    await tick();
    check('Clear unticks every port; the button asks to choose ports and Assign is unavailable', ticked().length === 0 && /^Choose ports/.test(q('#assign-ports-btn')!.textContent || '') && !!assignBtn() && assignBtn()!.disabled && /Choose the ports first/.test(prevText()) && q('#assign-preview')!.getAttribute('data-state') === 'incomplete' && !q('#assign-preview .field-err'), prevText());
    // a run: Shift+click replaces the old From / To
    optOf('Gi1/0/5')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    optOf('Gi1/0/14')!.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    await tick();
    check('Shift+click ticks the run between two ports (Gi1/0/5–14); the button says so', ticked().length === 10 && on('Gi1/0/9') && !on('Gi1/0/4') && !on('Gi1/0/15') && /^10 ports: Gi1\/0\/5–14/.test(q('#assign-ports-btn')!.textContent || ''), q('#assign-ports-btn')!.textContent || '');
    // access: one VLAN from the model's VLANs, with its name
    const accessOpts = Array.from((q('#assign-access') as HTMLSelectElement).options).map((o) => o.textContent || '');
    check('Access (the default) offers the model’s VLANs with their names and "Other…"; until one is chosen Assign is unavailable', (q('#assign-mode-access') as HTMLInputElement).checked && accessOpts.indexOf('30 · Lab') >= 0 && accessOpts.indexOf('Other…') >= 0 && !!assignBtn() && assignBtn()!.disabled && /Choose the VLAN of the access ports/.test(prevText()), accessOpts.join(' | '));
    set('assign-access', '30');
    await tick();
    check('… the preview says what changes: 10 ports become Access · VLAN 30', /10 ports become Access · VLAN 30:\s*Gi1\/0\/5–14/.test(prevText()) && !assignBtn()!.disabled, prevText());
    set('assign-access', 'other');
    set('assign-access-other', '4095');
    await tick();
    check('… "Other…" takes a number not yet used; one that is not a VLAN ID is refused', !(q('#assign-access-other') as HTMLElement).hidden && assignBtn()!.disabled && /not a VLAN ID/.test(prevText()), prevText());
    set('assign-access-other', '10');
    await tick();
    check('ports whose VLAN already is the chosen one are named unchanged, not rewritten (access VLAN 10: Gi1/0/5–10 are unchanged)', /4 ports become Access · VLAN 10:\s*Gi1\/0\/11–14/.test(prevText()) && /6 unchanged \(already Access · VLAN 10\): Gi1\/0\/5–10/.test(prevText()), prevText());
    set('assign-access-other', '30');
    await tick();
    // keyboard: the list takes arrows, Space and Esc, and the focus returns to the button
    (q('#assign-ports-btn') as HTMLElement).click();
    await tick();
    keyOn('#assign-ports-btn', 'ArrowDown');
    await tick();
    check('ArrowDown on the button opens the list, with the focus on the filter', q('#assign-ports-btn')!.getAttribute('aria-expanded') === 'true' && doc.activeElement === q('#assign-ports-filter'));
    set('assign-ports-filter', 'Gi1/0/2');
    await tick();
    keyOn('#assign-ports-filter', 'ArrowDown');
    await tick();
    const activePort = (): string => (lb.getAttribute('aria-activedescendant') ? (doc.getElementById(lb.getAttribute('aria-activedescendant') as string) as HTMLElement).getAttribute('data-port') || '' : '');
    check('ArrowDown in the filter moves to the list, whose active option is the first shown (aria-activedescendant)', doc.activeElement === lb && activePort() === 'Gi1/0/2', activePort());
    keyOn('#assign-ports-list', 'ArrowDown');
    keyOn('#assign-ports-list', ' ');
    await tick();
    check('ArrowDown moves the active option and Space ticks it (Gi1/0/20 is the next shown after Gi1/0/2)', activePort() === 'Gi1/0/20' && on('Gi1/0/20') && ticked().length === 11, activePort() + ' ' + ticked().join());
    keyOn('#assign-ports-list', 'ArrowUp');
    keyOn('#assign-ports-list', ' ', true);
    await tick();
    check('Shift+Space ticks the run from the last port touched to the active one (Gi1/0/2 and Gi1/0/20 are shown, only shown ports join)', on('Gi1/0/2') && ticked().length === 12, ticked().join());
    keyOn('#assign-ports-list', 'Escape');
    await tick();
    check('Esc closes the list, not the dialog; the focus returns to the button', !!q('#modal[open]') && q('#assign-ports-btn')!.getAttribute('aria-expanded') === 'false' && doc.activeElement === q('#assign-ports-btn') && (q('.assign-panel') as HTMLElement).hidden);
    optOf('Gi1/0/2')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    optOf('Gi1/0/20')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await tick();
    check('(back to the 10 ports Gi1/0/5–14)', ticked().length === 10 && /^10 ports: Gi1\/0\/5–14/.test(q('#assign-ports-btn')!.textContent || ''), ticked().join());
    // trunk: several VLANs, then a native VLAN of those only
    (q('#assign-mode-trunk') as HTMLElement).click();
    await tick();
    check('Trunk shows the model’s VLANs as checkboxes, a field for more, and a native VLAN that offers only "None" until VLANs are chosen', !(q('#modal .assign-sect[data-mode="trunk"]') as HTMLElement).hidden && (q('#modal .assign-sect[data-mode="access"]') as HTMLElement).hidden && q('#assign-trunk-list')!.querySelectorAll('input[type="checkbox"]').length >= 4 && Array.from((q('#assign-native') as HTMLSelectElement).options).map((o) => o.textContent).join('|') === 'None (all tagged)' && (q('#assign-native') as HTMLSelectElement).value === '' && assignBtn()!.disabled && !q('#assign-preview .field-err') && /Choose the VLANs of the trunk/.test(prevText()), Array.from((q('#assign-native') as HTMLSelectElement).options).map((o) => o.textContent).join('|'));
    const box = (v: string): HTMLInputElement => q(`#assign-trunk-list input[data-vlan="${v}"]`) as HTMLInputElement;
    box('10').click();
    await tick();
    check('one VLAN is no trunk: the preview says to choose Access, Assign stays unavailable', /A trunk carries two or more VLANs/.test(prevText()) && assignBtn()!.disabled, prevText());
    box('20').click();
    set('assign-trunk-extra', '100-102');
    await tick();
    const nativeOpts = (): string => Array.from((q('#assign-native') as HTMLSelectElement).options).map((o) => o.value).join();
    check('the native VLAN offers None and the trunk’s chosen VLANs only (10, 20, 100–102), so one that isn’t carried can’t be chosen', nativeOpts() === ',10,20,100,101,102', nativeOpts());
    set('assign-native', '20');
    await tick();
    check('the preview names the trunk with its native VLAN', /10 ports become Trunk · 10, 20, 100[-–]102 \(native 20\):\s*Gi1\/0\/5–14/.test(prevText()) && !assignBtn()!.disabled, prevText());
    box('20').click();
    await tick();
    check('unticking the native VLAN takes it out of the choices and back to None', nativeOpts() === ',10,100,101,102' && (q('#assign-native') as HTMLSelectElement).value === '' && /\(native/.test(prevText()) === false, prevText());
    set('assign-trunk-extra', '100-102 x');
    await tick();
    check('a VLAN field that is not VLANs or ranges is refused, with the text', /“x” is not a VLAN ID/.test(prevText()) && assignBtn()!.disabled, prevText());
    set('assign-trunk-extra', '100-102');
    box('20').click();
    set('assign-native', '10');
    await tick();
    await answerDialog('assign');
    const ex = app.exportText();
    check(
      '… applied in one undo step: Gi1/0/5–14 are trunks of 10, 20, 100–102 with native 10; the others are as they were',
      ['5', '6', '9', '10', '11', '14'].every((n) => new RegExp(`\\{id: Gi1/0/${n}, vlans: \\[10, 20, 100-102\\], native: 10\\}`).test(ex)) && /\{id: Gi1\/0\/4, vlans: 10\}/.test(ex) && /\{id: Gi1\/0\/15, vlans: 20\}/.test(ex) && md.canUndo() === 'Assign VLANs to 10 ports',
      md.canUndo() || '',
    );
    md.undo();
    await afterEdit();
    check('… one undo: the file as it was', app.exportText() === yamlBefore);
    // access, written by the dialog; Remove VLANs
    app.select('device:acc1');
    await tick();
    click('#side-body button[data-act="assign-vlans"]');
    await tick(10);
    check('opened from the device (no port selected), nothing is ticked', ticked().length === 0 && !on('Gi1/0/5'), ticked().join());
    (q('#assign-ports-btn') as HTMLElement).click();
    optOf('Gi1/0/5')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    optOf('Gi1/0/14')!.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    set('assign-access', '30');
    await tick();
    await answerDialog('assign');
    const ex2 = app.exportText();
    check(
      'Access VLAN 30 on Gi1/0/5–14 is written as vlans: 30 on each, in one undo step',
      ['5', '6', '9', '10', '11', '14'].every((n) => new RegExp(`\\{id: Gi1/0/${n}, vlans: 30\\}`).test(ex2)) && /\{id: Gi1\/0\/4, vlans: 10\}/.test(ex2) && /\{id: Gi1\/0\/15, vlans: 20\}/.test(ex2) && md.canUndo() === 'Assign VLANs to 10 ports',
      md.canUndo() || '',
    );
    md.undo();
    await afterEdit();
    click('#side-body button[data-act="assign-vlans"]');
    await tick(10);
    (q('#assign-ports-btn') as HTMLElement).click();
    optOf('Gi1/0/47')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    optOf('Gi1/0/48')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    (q('#assign-mode-remove') as HTMLElement).click();
    await tick();
    check('Remove VLANs: the preview says the two trunks become "No VLANs"', /2 ports become No VLANs:\s*Gi1\/0\/47, Gi1\/0\/48/.test(prevText()) && !assignBtn()!.disabled, prevText());
    await answerDialog('assign');
    const ex3 = app.exportText();
    check('… the ports lose their VLANs and native VLAN (the description stays)', /\{id: Gi1\/0\/47, description: to acc3\}/.test(ex3) && /\{id: Gi1\/0\/48, description: uplink to core1\}/.test(ex3), ex3.split('\n').filter((l) => /Gi1\/0\/4[78],/.test(l)).join(' | '));
    md.undo();
    await afterEdit();
    check('… one undo: the file as it was', app.exportText() === yamlBefore);
    // ports that can't be chosen: a routed port, an aggregate's members; the aggregate is listed
    app.select('device:core1');
    await tick();
    click('#side-body button[data-act="assign-vlans"]');
    await tick(10);
    (q('#assign-ports-btn') as HTMLElement).click();
    await tick();
    const dis = (id: string): string => (optOf(id) && optOf(id)!.getAttribute('aria-disabled') === 'true' ? (optOf(id)!.textContent || '') : '');
    check(
      'a routed port and an aggregate’s members are listed but can’t be ticked, each saying why; the aggregate itself is listed',
      /Routed: no VLANs/.test(dis('Te1/3')) && /Member of Po1/.test(dis('Te1/1')) && /Member of Po1/.test(dis('Te1/2')) && !!optOf('Po1') && !optOf('Po1')!.hasAttribute('aria-disabled') && /Trunk · 10, 20, 99 \(native 99\)/.test(optOf('Po1')!.textContent || '') && !optOf('Vlan10'),
      Array.from(lb.querySelectorAll('[role="option"]')).map((x) => x.getAttribute('data-port') + (x.getAttribute('aria-disabled') ? '(off)' : '')).join(' '),
    );
    optOf('Te1/3')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    (q('#assign-ports-all') as HTMLElement).click();
    await tick();
    check('a click on a disabled port, and Select all shown, never tick one: only Gi1/0/1 and Po1 are ticked', ticked().sort().join() === 'Gi1/0/1,Po1', ticked().join());
    await answerDialog('cancel');
    check('Cancel changes nothing', app.exportText() === yamlBefore && !md.canUndo());
    // a VLAN interface: its bridge ports, read-only, grouped by mode, each a link
    app.select('iface:core1:Vlan10');
    await tick();
    const bp = q('#side-body [data-derived="bridge-ports"]');
    const bpText = bp ? (bp.textContent || '').replace(/\s+/g, ' ') : '';
    check(
      'a VLAN interface shows its bridge ports, read-only and grouped by mode: Trunk: Gi1/0/1, Po1 (no member list to edit)',
      !!bp && /Bridge ports \(VLAN 10\)/.test(bpText) && /Trunk: Gi1\/0\/1, Po1/.test(bpText) && !bp.querySelector('input, select') && !!bp.closest('details') && !bp.closest('details')!.querySelector('[data-t="member-append"]'),
      bpText,
    );
    const link = bp ? (bp.querySelector('button[data-goto="iface:core1:Po1"]') as HTMLElement | null) : null;
    // highlighting both ways: the VLAN interface lights its bridge ports and their cables (Po1's members too)
    const hl = (ref: string): boolean => Array.from(doc.querySelectorAll(`#viewport [data-ref="${ref}"]`)).some((e) => e.classList.contains('hl'));
    check('selecting the VLAN interface highlights its bridge ports and their cables, an aggregate’s members too', hl('iface:core1:Gi1/0/1') && hl('iface:core1:Te1/1') && hl('link:up-acc1') && hl('link:lag-2') && !hl('link:routed-up'));
    if (link) link.click();
    await tick();
    const rel = relatedRefs(app.session!.model, 'iface:core1:Po1');
    check('… a bridge port is a link to it; the port highlights its VLAN interfaces', app.session!.state.selected === 'iface:core1:Po1' && rel.has('iface:core1:Vlan10') && rel.has('iface:core1:Vlan99'));
    // the device's port list and the Objects list carry the modes
    app.select('device:acc1');
    click('[data-tab="details"]');
    await tick();
    const row = (port: string): string => {
      const r = q(`#side-body tr[data-iface="${port}"] .mode-badge`);
      return r ? r.textContent || '' : '';
    };
    check('the port list of a device shows each port’s mode in words', row('Gi1/0/1') === 'Access · VLAN 10' && row('Gi1/0/48') === 'Trunk · 10, 20, 99 (native 99)', row('Gi1/0/1') + ' / ' + row('Gi1/0/48'));
    const olVlan = (id: string): HTMLElement | null => q(`#outline-body .ol-item[data-ref="link:${id}"] .ol-vlan`);
    const olText = (id: string): string => (olVlan(id) || { textContent: '' }).textContent || '';
    check(
      'the Objects list shows what each cable’s ports carry, once when they agree, both and ⚠ when they don’t (spelled out for screen readers)',
      olText('up-acc1').indexOf('T 10,20,99 · N 99') === 0 && /⚠/.test(olText('wrong-native')) && !!olVlan('wrong-native') && olVlan('wrong-native')!.classList.contains('mismatch') &&
        /they disagree/.test((olVlan('wrong-native')!.querySelector('.sr-only') || { textContent: '' }).textContent || '') && !olVlan('routed-up'),
      olText('up-acc1') + ' | ' + olText('wrong-native'),
    );
    // the diagram: the ports' tags, a trunk's look, the legend
    const tags = Array.from(doc.querySelectorAll('#viewport .port-tag')).map((t) => (t.textContent || '').trim());
    check('the diagram labels each port with its VLANs (A 10, T 10,20,99 · N 99) and draws trunks with a heavier frame', tags.indexOf('A 10') >= 0 && tags.indexOf('T 10,20,99 · N 99') >= 0 && count('.port.trunk') > 0 && count('.cable.net-mismatch') === 1, tags.slice(0, 8).join(' | '));
    const legendItems = legendOf(app.session!.model, 'physical').sections.reduce((all: string[], x) => all.concat(x.items.concat(x.more || []).map((i) => i.label)), []);
    check('the legend explains the port tags and the trunk look', legendItems.some((l) => /^Port VLANs: A 10 access port/.test(l)) && legendItems.some((l) => /trunk port \(several VLANs, thick frame\)/.test(l)), legendItems.filter((l) => /VLAN|trunk/i.test(l)).join(' | '));
    // the logical view: one row per VLAN interface
    click('[data-view-btn="logical"]');
    await tick();
    const rows = Array.from(doc.querySelectorAll('#viewport g.if-entry')).map((e) => e.getAttribute('data-ref') || '');
    check('the logical view has one row per VLAN interface', ['iface:core1:Vlan10', 'iface:core1:Vlan20', 'iface:core1:Vlan99', 'iface:acc1:Vlan99', 'iface:rtr1:bvi30'].every((r) => rows.filter((x) => x === r).length === 1), rows.filter((r) => /Vlan|bvi/.test(r)).join(' | '));
    click('[data-view-btn="physical"]');
    await tick();
    // both themes: the badges and the Objects list tags are readable; the example draws cleanly
    app.select('iface:acc1:Gi1/0/48');
    click('[data-tab="edit"]');
    await tick();
    const rgbaOf = (x: string): number[] | null => {
      const m = /rgba?\(([^)]+)\)/.exec(x);
      if (!m) return null;
      const v = m[1].split(',').map((y) => parseFloat(y));
      return [v[0], v[1], v[2], v.length > 3 ? v[3] : 1];
    };
    const hexOf = (v: number[]): string => '#' + v.slice(0, 3).map((x) => Math.round(x).toString(16).padStart(2, '0')).join('');
    const shownBg = (el: HTMLElement): string => {
      const layers: number[][] = [];
      for (let e: HTMLElement | null = el; e; e = e.parentElement) {
        const b = rgbaOf(doc.defaultView!.getComputedStyle(e).backgroundColor);
        if (b && b[3] > 0) layers.push(b);
        if (b && b[3] >= 1) break;
      }
      let seen = [255, 255, 255];
      for (const l of layers.reverse()) seen = seen.map((v, i) => l[i] * l[3] + v * (1 - l[3]));
      return hexOf(seen);
    };
    for (const theme of ['light', 'dark']) {
      app.theme.set(theme as 'light' | 'dark');
      await tick();
      const els = [q('#side-body .mode-badge'), q('#outline-body .ol-vlan:not(.mismatch)'), q('#outline-body .ol-vlan.mismatch')].filter((x): x is HTMLElement => !!x);
      const ratios = els.map((el) => contrast(hexOf(rgbaOf(doc.defaultView!.getComputedStyle(el).color) || [0, 0, 0]), shownBg(el)));
      check(`${theme} theme: the mode badge and the Objects list’s VLAN tags are readable (AA)`, els.length === 3 && ratios.every((r) => r >= 4.5), ratios.map((r) => r.toFixed(2)).join(', '));
      check(`${theme} theme: the VLAN example draws without overlaps or clipped text`, drawnProblems().length === 0, drawnProblems().slice(0, 3).join(' | '));
    }
    // Find: by VLAN
    const hits = searchHits(app.session!.model, 'vlan 30');
    check('Find by VLAN: “vlan 30” finds the ports and cables of VLAN 30', hits.indexOf('iface:acc3:Gi0/3') >= 0 && hits.indexOf('iface:rtr1:ge-0/0/1') >= 0 && hits.indexOf('link:l-lab1') >= 0, hits.join(' | '));
    app.select(null);
    md.markSaved();
    // a refused aggregate: its members are still the aggregate's (decided from the file's members lists), so they can't be ticked
    app.loadText('netatlas: 1\ndevices:\n  - id: sw\n    type: switch\n    interfaces: [{id: g1, vlans: 10}, {id: g2, vlans: 10}, {id: g3, vlans: 10}]\n    logical_interfaces:\n      - {id: "Po 1!", type: virtual, members: [g1, g2], vlans: [10, 20]}\n', 'refused-lag.yaml');
    await tick();
    app.select('device:sw');
    await tick();
    click('#side-body button[data-act="assign-vlans"]');
    await tick(10);
    const refused = Array.from(doc.querySelectorAll('#assign-ports-list [role="option"]')).map((x) => `${x.getAttribute('data-port')}${x.getAttribute('aria-disabled') === 'true' ? '(off)' : ''}`).join(' ');
    check('the members of an aggregate the model refuses are not tickable either (g1, g2 off, g3 free)', refused !== '' && /g1\(off\) g2\(off\)/.test(refused) && /g3(?!\()/.test(refused), refused);
    await answerDialog('cancel');
  }
}
