// Self-test section "vlan-ports" (src/app/selftest.ts runs it; "#selftest=vlan-ports" runs it alone).
import { legendOf } from '../../diagram/legend';
import { contrast } from '../../diagram/palette';
import { ModelDoc } from '../../editor/document';
import { relatedRefs } from '../../model/queries';
import { type SelfTestContext, searchHits, tick } from './context';

export async function vlanPorts(ctx: SelfTestContext): Promise<void> {
  const { app, doc, check, click, q, count, drawnProblems } = ctx;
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
    // Edit several ports…: the ports as tiles, access or trunk (or none), one undo step
    app.select('iface:acc1:Gi1/0/5');
    await tick();
    const openPorts = async (): Promise<void> => {
      click('#side-body button[data-command="edit.bulk-ports"]');
      await tick(10);
    };
    await openPorts();
    const tile = (id: string): HTMLElement | null => q(`#ports-strip [data-port="${id}"]`);
    const nameOf = (id: string): string => (tile(id) ? tile(id)!.getAttribute('aria-label') || '' : 'none');
    const on = (id: string): boolean => !!tile(id) && tile(id)!.getAttribute('aria-pressed') === 'true';
    const ticked = (): string[] => Array.from(doc.querySelectorAll('#ports-strip [aria-pressed="true"]')).map((x) => x.getAttribute('data-port') || '');
    const set = (id: string, v: string): void => {
      const i = q('#' + id) as HTMLInputElement | HTMLSelectElement | null;
      if (!i) return;
      i.value = v;
      i.dispatchEvent(new Event(i.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
    };
    const keyOn = (key: string, shift = false): void => {
      (doc.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey: shift, bubbles: true, cancelable: true }));
    };
    const press = (id: string, shift = false): void => void tile(id)!.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: shift }));
    const choose = (id: string): void => (q(`#ports-dialog [data-ports-action="${id}"]`) as HTMLElement).click();
    const prevText = (): string => (q('#ports-preview') || { textContent: '' }).textContent || '';
    const stateNow = (): string => q('#ports-preview')!.getAttribute('data-state') || '';
    const applyBtn = (): HTMLButtonElement => q('#ports-apply') as HTMLButtonElement;
    const closeIt = async (): Promise<void> => {
      (q('#modal [data-value="cancel"]') as HTMLElement).click();
      await tick();
    };
    check(
      'Edit several ports…: a dialog that shows every port of the device at once, the selected one chosen, with the focus on it',
      /Edit several ports of acc1/.test((q('#modal[open]') || { textContent: '' }).textContent || '') && doc.querySelectorAll('#ports-strip [data-port]').length === 22 && ticked().join() === 'Gi1/0/5' && tile('Gi1/0/48')!.getClientRects().length > 0 && doc.activeElement === tile('Gi1/0/5'),
      ticked().join(),
    );
    check('a tile says its port in words: what it carries and what it connects to', /access VLAN 10/.test(nameOf('Gi1/0/5')) && /trunk 10, 20, 99 \(native 99\), cable to core1:Gi1\/0\/1/.test(nameOf('Gi1/0/48')), nameOf('Gi1/0/48'));
    check('… what is still to choose is a neutral hint, not a red error (data-state incomplete), Apply unavailable', stateNow() === 'incomplete' && !q('#ports-preview .field-err') && /Choose the VLAN/.test(prevText()) && applyBtn().disabled, prevText());
    set('ports-filter', 'trunk');
    await tick();
    const shownIds = (): string[] => (Array.from(doc.querySelectorAll('#ports-strip [data-port]')) as HTMLElement[]).filter((x) => x.getClientRects().length > 0).map((x) => x.getAttribute('data-port') || '');
    check('the filter matches a mode: "trunk" shows the two trunks only', shownIds().join() === 'Gi1/0/47,Gi1/0/48', shownIds().join());
    set('ports-filter', 'Gi1/0/1');
    await tick();
    click('#ports-dialog [data-pick="all"]');
    await tick();
    check('All chooses the ports shown (a name or a neighbour matches), no hidden one', ['Gi1/0/1', 'Gi1/0/10', 'Gi1/0/19'].every(on) && !on('Gi1/0/2') && !on('Gi1/0/20') && !on('Gi1/0/5'), ticked().join());
    click('#ports-dialog [data-pick="none"]');
    set('ports-filter', '');
    await tick();
    check('None: no port is chosen; the preview asks for ports and Apply is unavailable', ticked().length === 0 && applyBtn().disabled && /Choose the ports/.test(prevText()) && stateNow() === 'incomplete', prevText());
    press('Gi1/0/5');
    press('Gi1/0/14', true);
    await tick();
    check('Shift+click chooses the run between two ports (Gi1/0/5–14)', ticked().length === 10 && on('Gi1/0/9') && !on('Gi1/0/4') && !on('Gi1/0/15') && /^10 of 22 ports chosen/.test(q('#ports-count')!.textContent || ''), q('#ports-count')!.textContent || '');
    // access: one VLAN from the model's VLANs, with its name
    const accessOpts = Array.from((q('#ports-vlan') as HTMLSelectElement).options).map((o) => o.textContent || '');
    check('Access VLAN (the default) offers the model’s VLANs with their names and "Other…"', (q('#ports-dialog [data-ports-action="access"]') as HTMLInputElement).checked && accessOpts.indexOf('30 · Lab') >= 0 && accessOpts.indexOf('Other…') >= 0, accessOpts.join(' | '));
    set('ports-vlan', '30');
    await tick();
    check('… the preview groups what changes: 6 ports from VLAN 10, 4 from VLAN 20', /6 ports: access 10 → access 30 \(Gi1\/0\/5–10\)/.test(prevText()) && /4 ports: access 20 → access 30 \(Gi1\/0\/11–14\)/.test(prevText()) && !applyBtn().disabled, prevText());
    set('ports-vlan', 'other');
    set('ports-vlan-other', '4095');
    await tick();
    check('… "Other…" takes a number not yet used; one that is not a VLAN ID is refused', !(q('#ports-vlan-other') as HTMLElement).hidden && applyBtn().disabled && stateNow() === 'error' && /not a VLAN ID/.test(prevText()), prevText());
    set('ports-vlan-other', '10');
    await tick();
    check('ports that already are what is chosen are named and left alone', /4 ports: access 20 → access 10 \(Gi1\/0\/11–14\)/.test(prevText()) && /6 ports left alone: already so \(Gi1\/0\/5–10\)/.test(prevText()), prevText());
    // the keyboard: arrows move, Shift+arrow extends the run
    tile('Gi1/0/14')!.focus();
    keyOn('ArrowRight', true);
    await tick();
    check('Shift+ArrowRight takes the next port into the choice and moves the focus', ticked().length === 11 && on('Gi1/0/15') && doc.activeElement === tile('Gi1/0/15'), ticked().join());
    press('Gi1/0/15');
    await tick();
    // trunk: several VLANs, then a native VLAN of those only
    choose('trunk');
    await tick();
    const nativeOpts = (): string => Array.from((q('#ports-native') as HTMLSelectElement).options).map((o) => o.value).join();
    check('Set VLAN list shows the model’s VLANs as checkboxes, a field for more, and a native VLAN that offers only "None" until VLANs are chosen', q('#ports-trunk-list')!.querySelectorAll('input[type="checkbox"]').length >= 4 && !!q('#ports-vlans') && nativeOpts() === '' && applyBtn().disabled && !q('#ports-preview .field-err') && /Choose the VLANs of the trunk/.test(prevText()), nativeOpts());
    const box = (v: string): HTMLInputElement => q(`#ports-trunk-list input[data-vlan="${v}"]`) as HTMLInputElement;
    box('10').click();
    await tick();
    check('one VLAN is no trunk: the preview says to choose Access VLAN, Apply stays unavailable', /A trunk carries two or more VLANs/.test(prevText()) && applyBtn().disabled, prevText());
    box('20').click();
    set('ports-vlans', '100-102');
    await tick();
    check('the native VLAN offers None and the trunk’s chosen VLANs only (10, 20, 100–102), so one that isn’t carried can’t be chosen', nativeOpts() === ',10,20,100,101,102', nativeOpts());
    set('ports-native', '20');
    await tick();
    check('the preview names the trunk with its native VLAN', /6 ports: access 10 → trunk 10, 20, 100-102 \(native 20\)/.test(prevText()) && !applyBtn().disabled, prevText());
    box('20').click();
    await tick();
    check('unticking the native VLAN takes it out of the choices and back to None', nativeOpts() === ',10,100,101,102' && (q('#ports-native') as HTMLSelectElement).value === '' && !/\(native/.test(prevText()), prevText());
    set('ports-vlans', '100-102 x');
    await tick();
    check('a VLAN field that is not VLANs or ranges is refused, with the text', /“x” is not a VLAN ID/.test(prevText()) && applyBtn().disabled, prevText());
    set('ports-vlans', '100-102');
    box('20').click();
    set('ports-native', '10');
    await tick();
    applyBtn().click();
    await tick();
    const ex = app.exportText();
    check(
      '… applied in one undo step: Gi1/0/5–14 are trunks of 10, 20, 100–102 with native 10; the others are as they were; the dialog stays open',
      ['5', '6', '9', '10', '11', '14'].every((n) => new RegExp(`\\{id: Gi1/0/${n}, vlans: \\[10, 20, 100-102\\], native: 10\\}`).test(ex)) && /\{id: Gi1\/0\/4, vlans: 10\}/.test(ex) && /\{id: Gi1\/0\/15, vlans: 20\}/.test(ex) && md.canUndo() === 'Edit 10 ports of acc1' && !!q('#modal[open]') && /trunk/.test(nameOf('Gi1/0/5')),
      md.canUndo() || '',
    );
    await closeIt();
    md.undo();
    await afterEdit();
    check('… one undo: the file as it was', app.exportText() === yamlBefore);
    app.select('device:acc1');
    await tick();
    await openPorts();
    check('opened from the device (no port selected), nothing is chosen', ticked().length === 0, ticked().join());
    press('Gi1/0/5');
    press('Gi1/0/14', true);
    set('ports-vlan', '30');
    await tick();
    applyBtn().click();
    await tick();
    const ex2 = app.exportText();
    check(
      'Access VLAN 30 on Gi1/0/5–14 is written as vlans: 30 on each, in one undo step',
      ['5', '6', '9', '10', '11', '14'].every((n) => new RegExp(`\\{id: Gi1/0/${n}, vlans: 30\\}`).test(ex2)) && /\{id: Gi1\/0\/4, vlans: 10\}/.test(ex2) && /\{id: Gi1\/0\/15, vlans: 20\}/.test(ex2) && md.canUndo() === 'Edit 10 ports of acc1',
      md.canUndo() || '',
    );
    click('#ports-undo');
    await tick();
    check('Undo in the dialog takes it back', app.exportText() === yamlBefore);
    click('#ports-dialog [data-pick="trunks"]');
    choose('remove');
    set('ports-vlans', '1 - 4094');
    await tick();
    check('Remove VLANs, all of them: the preview says the two trunks have no VLAN then', /trunk 10, 20, 99 \(native 99\) → no VLAN \(Gi1\/0\/48\)/.test(prevText()) && !applyBtn().disabled, prevText());
    applyBtn().click();
    await tick();
    const ex3 = app.exportText();
    check('… the ports lose their VLANs and native VLAN (the description stays)', /\{id: Gi1\/0\/47, description: to acc3\}/.test(ex3) && /\{id: Gi1\/0\/48, description: uplink to core1\}/.test(ex3), ex3.split('\n').filter((l) => /Gi1\/0\/4[78],/.test(l)).join(' | '));
    await closeIt();
    md.undo();
    await afterEdit();
    check('… one undo: the file as it was', app.exportText() === yamlBefore);
    // ports whose VLANs can't be set here: a routed port, an aggregate's members; the aggregate has a tile
    app.select('device:core1');
    await tick();
    await openPorts();
    click('#ports-dialog [data-pick="all"]');
    set('ports-vlan', '30');
    await tick();
    check(
      'a routed port and an aggregate’s members are left alone, each with the reason; the aggregate itself is a port',
      /left alone: a routed port carries no VLAN \(Te1\/3\)/.test(prevText()) && /left alone: a member of Po1: it takes the VLANs of Po1 \(Te1\/1–2\)/.test(prevText()) && /trunk 10, 20, 99 \(native 99\), 2 member ports/.test(nameOf('Po1')) && /→ access 30 \(Gi1\/0\/1, Po1\)/.test(prevText()) && !tile('Vlan10'),
      `${prevText()} · ${nameOf('Po1')}`,
    );
    check('ports whose numbers repeat show their kind too (Gi1, Te1, Po1)', ['Gi1/0/1', 'Te1/1', 'Po1'].map((x) => tile(x)!.querySelector('.pt-num')!.textContent).join() === 'Gi1,Te1,Po1');
    await closeIt();
    check('Close changes nothing', app.exportText() === yamlBefore && !md.canUndo());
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
    // a refused aggregate: its members are still the aggregate's (decided from the file's members lists), so their VLANs aren't set here
    app.loadText('netatlas: 1\ndevices:\n  - id: sw\n    type: switch\n    interfaces: [{id: g1, vlans: 10}, {id: g2, vlans: 10}, {id: g3, vlans: 10}]\n    logical_interfaces:\n      - {id: "Po 1!", type: virtual, members: [g1, g2], vlans: [10, 20]}\n', 'refused-lag.yaml');
    await tick();
    app.select('device:sw');
    await tick();
    click('#side-body button[data-command="edit.bulk-ports"]');
    await tick(10);
    click('#ports-dialog [data-pick="all"]');
    set('ports-vlan', 'other');
    set('ports-vlan-other', '40');
    await tick();
    check('the members of an aggregate the model refuses are left alone too (g1, g2), g3 changes', /2 ports left alone: a member of Po 1!: it takes the VLANs of Po 1! \(g1–2\)/.test(prevText()) && /1 port: access 10 → access 40 \(g3\)/.test(prevText()), prevText());
    await closeIt();
  }
}
