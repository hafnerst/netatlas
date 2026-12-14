// Self-test section "interfaces" (src/app/selftest.ts runs it; "#selftest=interfaces" runs it alone).
import { ModelDoc } from '../../editor/document';
import { type SelfTestContext, tick } from './context';

export async function interfaces(ctx: SelfTestContext): Promise<void> {
  const { app, doc, q, check, drawnProblems, click, setField } = ctx;
  // ------------------------------------------------ interfaces in the diagram, and connecting them
  {
    const md = (): ModelDoc => app.mdoc as ModelDoc;
    const center = (e: Element): { x: number; y: number } => {
      const r = e.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    };
    const ptr = (e: Element, type: string, button = 0): void => {
      const c = center(e);
      e.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: c.x, clientY: c.y, button, pointerId: 31, isPrimary: true }));
    };
    const leftClick = (e: Element): void => {
      ptr(e, 'pointerdown');
      ptr(e, 'pointerup');
    };
    const rightClick = (e: Element): MouseEvent => {
      const c = center(e);
      const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: c.x, clientY: c.y, button: 2 });
      e.dispatchEvent(ev);
      return ev;
    };
    const el = (ref: string): Element => q(`#viewport [data-endpoint][data-ref="${ref}"]`) as unknown as Element;
    const cls = (ref: string): string => ['conn-source', 'conn-ok', 'conn-no', 'conn-start'].filter((c) => el(ref) && el(ref).classList.contains(c)).join();
    const toastText = (): string => q('#toast')!.textContent || '';

    // physical view: every port of a shown device, cabled or not
    app.loadExampleNamed('device-types.yaml');
    app.setView('physical');
    await tick();
    const chips = (Array.prototype.map.call(doc.querySelectorAll('#viewport g.port-chip'), (e: Element) => e.getAttribute('data-ref')) as string[]).join();
    const chipTexts = (Array.prototype.map.call(doc.querySelectorAll('#viewport g.port-chip text'), (e: Element) => e.textContent) as string[]).join();
    check(
      'physical view: a device’s ports without a cable are drawn as selectable chips in its box, each with its full name (also in a long run of similar names); ports with a cable stay ports',
      chips === 'iface:access:Et3,iface:access:Et4,iface:access:Et5,iface:access:Et6,iface:access:Et7,iface:access:Et8,iface:sep:mgmt0' && chipTexts === 'Et3,Et4,Et5,Et6,Et7,Et8,mgmt0' && !q('#viewport .if-chip-prefix') && !!q('#viewport rect.port[data-ref="iface:access:Et1"]') && drawnProblems().length === 0,
      chips + ' ' + chipTexts + ' ' + drawnProblems().slice(0, 3).join('; '),
    );
    // left click selects the interface and opens it in the Edit tab; it never starts a connection
    leftClick(el('iface:access:Et5'));
    await tick();
    check(
      'left-clicking an interface chip selects that interface and opens it in the Edit tab (its card open); no connection is started',
      app.session!.state.selected === 'iface:access:Et5' && !!q('[data-tab="edit"].active') && !!q('#side-body details.card[open]') && /Et5/.test((q('#side-body details.card[open] .card-title') as HTMLElement).textContent || '') && !app.connecting && !q('#canvas.connecting'),
      String(app.session!.state.selected),
    );
    app.select(null);
    // where a connection can start: ports without a cable and devices, not a port that has one
    const startable = cls('iface:access:Et3') === 'conn-start' && cls('device:nms') === 'conn-start' && cls('iface:access:Et1') === '';
    // the right-click on the background is the browser's, not ours
    const bg = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
    (q('#canvas') as unknown as Element).dispatchEvent(bg);
    // first right-click: the draft starts at that endpoint, with a line to the pointer
    const first = rightClick(el('iface:access:Et3'));
    const svg = q('#canvas') as unknown as Element;
    const c3 = center(el('device:nms'));
    svg.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: c3.x, clientY: c3.y, pointerId: 32 }));
    const line = q('#conn-line');
    check(
      'right-click on an eligible endpoint starts a connection: the browser menu is suppressed only there, the endpoint is marked, compatible endpoints are marked, incompatible ones are not, and a line follows the pointer',
      startable && !bg.defaultPrevented && first.defaultPrevented && app.connecting && !!q('#canvas.connecting') && cls('iface:access:Et3') === 'conn-source' && cls('device:nms') === 'conn-ok' && cls('iface:access:Et4') === 'conn-ok' &&
        cls('iface:access:Et1') === 'conn-no' && cls('device:access') === 'conn-no' && !!line && line.getAttribute('x2') !== null && !(q('#connect-bar') as HTMLElement).hidden,
      [startable, bg.defaultPrevented, first.defaultPrevented, cls('iface:access:Et3'), cls('device:nms'), cls('iface:access:Et1'), cls('device:access'), !!line].join(' '),
    );
    // an incompatible second endpoint: refused with the reason, the first endpoint is kept
    const refused = rightClick(el('iface:access:Et1'));
    await tick();
    check(
      'right-clicking an incompatible endpoint creates nothing: a short message says why, and the first endpoint stays chosen',
      refused.defaultPrevented && app.connecting && /Not connected: port “access:Et1” already has a cable/.test(toastText()) && cls('iface:access:Et3') === 'conn-source' && !md().dirty && md().canUndo() === null,
      toastText(),
    );
    // Esc cancels
    doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    check('Esc cancels an unfinished connection: no line, no marks, nothing added', !app.connecting && !q('#conn-line') && !q('#canvas.connecting') && cls('iface:access:Et3') === 'conn-start' && (q('#connect-bar') as HTMLElement).hidden && !md().dirty);
    // switching views cancels too
    rightClick(el('iface:access:Et3'));
    app.setView('logical');
    const cancelledBySwitch = !app.connecting && !q('#conn-line');
    app.setView('physical');
    check('switching views clears an unfinished connection safely', cancelledBySwitch && !app.connecting);
    // second right-click on a compatible endpoint: a new link in the Edit tab, not yet in the model
    rightClick(el('iface:access:Et3'));
    rightClick(el('device:nms'));
    await tick();
    const idIn = q('#draft-id') as HTMLInputElement | null;
    const draftText = (q('#side-body') as HTMLElement).textContent || '';
    const create = q('#draft-create') as HTMLButtonElement | null;
    check(
      'the second right-click opens a new physical link in the Edit tab with both ends filled in (the device end stays the whole device) and the ID field focused; nothing is added before it is created',
      !app.connecting && !!idIn && doc.activeElement === idIn && idIn.value === 'access-nms' && /New physical link/.test(draftText) && /interface access Et3/.test(draftText) && /device nms/.test(draftText) && /Not in the model yet/.test(draftText) &&
        !!create && !create.disabled && !md().dirty && md().canUndo() === null && !/access-nms/.test(app.exportText()),
      draftText.slice(0, 300),
    );
    // an invalid ID keeps Create disabled, with the reason; a valid one enables it
    idIn!.value = 'bad id';
    idIn!.dispatchEvent(new Event('input', { bubbles: true }));
    const badId = create!.disabled && /An ID uses letters/.test(q('#draft-err-id')!.textContent || '') && idIn!.getAttribute('aria-invalid') === 'true';
    idIn!.value = 'l-access-nms';
    idIn!.dispatchEvent(new Event('input', { bubbles: true }));
    const goodId = !create!.disabled && (q('#draft-err-id')!.textContent || '') === '';
    click('#draft-create');
    await tick();
    const y = app.exportText();
    check(
      'Create adds the link with stable references (one undo step), selects it and draws it; the uncabled-port chip becomes a cabled port',
      badId && goodId && /- \{id: l-access-nms, a: "access:Et3", b: nms\}/.test(y) && md().valid && md().canUndo() === 'Add link l-access-nms' && app.session!.state.selected === 'link:l-access-nms' &&
        !!q('#viewport g.link[data-ref="link:l-access-nms"]') && !q('#viewport g.port-chip[data-ref="iface:access:Et3"]') && !!q('#viewport rect.port[data-ref="iface:access:Et3"]') && md().dirty,
      y.split('\n').filter((l) => /l-access-nms/.test(l)).join(' / '),
    );
    app.undo();
    check('undo removes the new link again; the port is an uncabled chip again', !/l-access-nms/.test(app.exportText()) && !!q('#viewport g.port-chip[data-ref="iface:access:Et3"]') && !md().dirty);
    // the keyboard equivalent: select an endpoint, C, pick the second endpoint in the bar
    app.select('iface:access:Et4');
    doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true }));
    await tick();
    const pick = q('#connect-pick') as HTMLSelectElement;
    const options = Array.prototype.map.call(pick.options, (o: HTMLOptionElement) => o.value) as string[];
    const kb = app.connecting && doc.activeElement === pick && options.indexOf('device:nms') >= 0 && options.indexOf('iface:access:Et1') < 0 && options.indexOf('iface:access:Et4') < 0;
    pick.value = 'device:nms';
    pick.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await tick();
    const kbDraft = !!q('#draft-id') && doc.activeElement === q('#draft-id');
    (q('#draft-id') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await tick();
    check(
      'keyboard: C on a selected device or interface starts a connection and focuses the list of compatible endpoints; Enter opens the draft; Esc in the draft discards it (nothing added)',
      kb && kbDraft && !q('#draft-id') && !md().dirty && /discarded; nothing was added/.test(toastText()),
      `${kb} ${kbDraft} ${options.length}`,
    );

    // logical view: every logical interface, and relations between them
    app.loadExampleNamed('datacenter-evpn.yaml');
    app.setView('logical');
    await tick();
    const vchips = (Array.prototype.map.call(doc.querySelectorAll('#viewport g.logical-chip'), (e: Element) => e.getAttribute('data-ref')) as string[]).sort();
    check(
      'logical view: every logical interface of a shown device is drawn and selectable (loopbacks as rows, virtual and tunnel interfaces as chips), also without a relation',
      vchips.indexOf('iface:leaf1:Vlan100') >= 0 && vchips.indexOf('iface:leaf1:Vxlan1') >= 0 && !!q('#viewport g.loop-chip[data-ref^="iface:leaf1:"]') && !q('#viewport [data-endpoint][data-ref="iface:leaf1:Et1"]') && drawnProblems().length === 0,
      vchips.join() + ' loop=' + !!q('#viewport g.loop-chip[data-ref^="iface:leaf1:"]') + ' et1=' + !!q('#viewport [data-endpoint][data-ref="iface:leaf1:Et1"]') + ' ' + drawnProblems().slice(0, 3).join('; '),
    );
    // a relation needs different devices
    rightClick(el('device:leaf1'));
    rightClick(el('iface:leaf1:Vlan100'));
    await tick();
    const selfRefused = app.connecting && /same device/.test(toastText());
    doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    // two relations between the same logical interfaces
    const relate = async (id: string, protocol: string, label: string): Promise<{ disabled: boolean; dup: string }> => {
      rightClick(el('iface:leaf1:Vlan100'));
      rightClick(el('iface:leaf2:Vlan100'));
      await tick();
      const set = (k: string, v: string): void => {
        const i = q('#draft-' + k) as HTMLInputElement;
        i.value = v;
        i.dispatchEvent(new Event('input', { bubbles: true }));
      };
      const emptyProtocol = (q('#draft-create') as HTMLButtonElement).disabled && /^Choose a protocol \(or type its name\)\.$/.test(q('#draft-err-protocol')!.textContent || '');
      set('id', id);
      set('protocol', protocol);
      set('label', label);
      const r = { disabled: (q('#draft-create') as HTMLButtonElement).disabled || !emptyProtocol, dup: q('#draft-err-ends')!.textContent || '' };
      if (!r.disabled) click('#draft-create');
      await tick();
      return r;
    };
    const r1 = await relate('bgp-vlan-a', 'bgp', 'tenant A');
    const r2dup = await relate('bgp-vlan-b', 'bgp', 'tenant A');
    const dupKept = !!q('#draft-id');
    const setLabel = (v: string): void => {
      const i = q('#draft-label') as HTMLInputElement;
      i.value = v;
      i.dispatchEvent(new Event('input', { bubbles: true }));
    };
    setLabel('tenant B');
    const r2ok = !(q('#draft-create') as HTMLButtonElement).disabled;
    click('#draft-create');
    await tick();
    const m = md().result.model!;
    const both = ['bgp-vlan-a', 'bgp-vlan-b'].map((x) => m.index.relations.get(x));
    check(
      'a logical interface can take part in several relations: a second relation between the same interfaces is refused only while it repeats the first (same protocol, label, direction), and allowed with another label',
      selfRefused && !r1.disabled && r2dup.disabled && /The same relation already exists \(“bgp-vlan-a”/.test(r2dup.dup) && dupKept && r2ok && both.every((r) => !!r && r.endpoints.map((e) => e.device + ':' + e.iface).join() === 'leaf1:Vlan100,leaf2:Vlan100') && md().valid,
      `${selfRefused} ${JSON.stringify(r1)} ${JSON.stringify(r2dup)} ${r2ok}`,
    );
    // both are drawn separately and selectable, editable, exported and reloaded
    const drawnA = !!q('#viewport g.rel[data-ref="relation:bgp-vlan-a"]') && !!q('#viewport g.rel[data-ref="relation:bgp-vlan-b"]');
    app.select('relation:bgp-vlan-b');
    await tick();
    await setField('#side-body [data-p=\'["relations",' + md().findEntity('relation', 'bgp-vlan-b')!.index + ',"description"]\']', 'second session on the same VLAN interfaces');
    const svgText = app.exportSvg();
    const back = ModelDoc.fromText(app.exportText(), 'x.yaml', 'file').doc as ModelDoc;
    const bm = back.result.model!;
    check(
      'two relations on the same interfaces are drawn as separate lanes, each selectable and editable; both are in the SVG export and survive export → reload',
      drawnA && app.session!.state.selected === 'relation:bgp-vlan-b' && /data-ref="relation:bgp-vlan-a"/.test(svgText) && /data-ref="relation:bgp-vlan-b"/.test(svgText) && !/id="conn-line"|class="[^"]*conn-(start|source|ok|no)/.test(svgText) &&
        back.valid && bm.index.relations.get('bgp-vlan-a')!.label === 'tenant A' && bm.index.relations.get('bgp-vlan-b')!.description === 'second session on the same VLAN interfaces',
      `${drawnA} ${app.session!.state.selected}`,
    );
    md().markSaved();
  }
  // ------------------------------------------------ the edges ports sit on (device: Ports on, interface: its side)
  {
    const md = (): ModelDoc => app.mdoc as ModelDoc;
    app.loadExampleNamed('device-types.yaml');
    app.setView('physical');
    app.select('device:access');
    click('[data-tab="edit"]');
    await tick();
    const dev = (): { portSides?: string[]; logicalSide?: string } => md().result.model!.index.devices.get('access') as { portSides?: string[]; logicalSide?: string };
    const boxes = (): HTMLInputElement[] => Array.prototype.slice.call(doc.querySelectorAll('#side-body .port-sides-box input[data-side]')) as HTMLInputElement[];
    const flip = async (e: HTMLInputElement | HTMLSelectElement, v: boolean | string): Promise<void> => {
      if (e instanceof HTMLInputElement) e.checked = v as boolean;
      else e.value = v as string;
      e.dispatchEvent(new Event('change', { bubbles: true }));
      await tick();
    };
    const section = (): HTMLDetailsElement | null => q('#side-body details[data-group="diagram"]') as HTMLDetailsElement | null;
    const sum0 = section() ? (section()!.querySelector('summary') as HTMLElement).textContent || '' : '';
    check(
      'a device form has a folded Diagram section: "Ports on" with the four edges all ticked (no key written) and the own port of the Logical view on Automatic',
      !!section() && !section()!.open && boxes().map((b) => b.getAttribute('data-side') + (b.checked ? '+' : '-')).join() === 'top+,bottom+,left+,right+' && /every edge/.test(sum0) && dev().portSides === undefined && !/port_sides/.test(app.exportText()) && (section()!.querySelector('select[data-t="logical-side"]') as HTMLSelectElement).value === '',
      sum0,
    );
    await flip(boxes()[0], false);
    check(
      'unticking an edge writes port_sides with the others, in the format’s order; the section opens and says so',
      dev().portSides!.join() === 'bottom,left,right' && /port_sides/.test(app.exportText()) && !!section() && section()!.open && /bottom, left, right/.test((section()!.querySelector('summary') as HTMLElement).textContent || ''),
      String(dev().portSides),
    );
    await flip(boxes()[1], false);
    await flip(boxes()[2], false);
    const undoMark = md().canUndo();
    await flip(boxes()[3], false);
    const msg = section() ? (section()!.querySelector('.field-warn') as HTMLElement | null) : null;
    check(
      'unticking the last edge is refused: it stays ticked, a message at the field says why, and nothing is written',
      dev().portSides!.join() === 'right' && boxes().map((b) => b.checked).join() === 'false,false,false,true' && !!msg && /At least one edge/.test(msg.textContent || '') && (md().canUndo()) === undoMark,
      String(dev().portSides) + ' ' + (msg ? msg.textContent : 'no message'),
    );
    // an interface's own side wins over the device's edges, and the form notes it
    app.select('iface:access:Et1');
    click('[data-tab="edit"]');
    await tick();
    const side = (): HTMLSelectElement => q('#side-body details.card[open] select[data-t="port-side"]') as HTMLSelectElement;
    const lside = (): HTMLSelectElement => q('#side-body details.card[open] select[data-t="logical-side"]') as HTMLSelectElement;
    check(
      'an interface form offers its side in the physical view (Automatic, Top, Bottom, Left, Right) and in the logical view (Automatic, Left, Right)',
      !!side() && Array.prototype.map.call(side().options, (o: HTMLOptionElement) => o.value).join() === ',top,bottom,left,right' && !!lside() && Array.prototype.map.call(lside().options, (o: HTMLOptionElement) => o.value).join() === ',left,right' && side().value === '',
      side() ? side().value : 'no select',
    );
    await flip(side(), 'top');
    const iface = (): { side?: string; logicalSide?: string } => md().result.model!.index.interfaces.get('access:Et1') as { side?: string; logicalSide?: string };
    const note = q('#side-body details.card[open] .side-note');
    check(
      'choosing a side writes the interface’s side, even outside the device’s Ports on (no warning), with a note that the port’s own side wins',
      iface().side === 'top' && !!note && /Outside/.test(note.textContent || '') && md().result.warnings.concat(md().result.errors).filter((i) => /side/.test(i.message)).length === 0,
      String(iface().side) + ' ' + (note ? note.textContent : 'no note'),
    );
    await flip(lside(), 'left');
    check('the logical-view side is its own key: the physical side stays', iface().logicalSide === 'left' && iface().side === 'top', JSON.stringify(iface()));
    await flip(side(), '');
    await flip(lside(), '');
    check('Automatic removes the key again', iface().side === undefined && iface().logicalSide === undefined && !/\bside:/.test(app.exportText()), JSON.stringify(iface()));
    // the device's own port in the logical view
    app.select('device:access');
    click('[data-tab="edit"]');
    await tick();
    const own = q('#side-body details[data-group="diagram"] select[data-t="logical-side"]') as HTMLSelectElement;
    await flip(own, 'right');
    check('the device’s own port in the logical view is set to Right', dev().logicalSide === 'right', String(dev().logicalSide));
    await flip(boxes()[0], true);
    await flip(boxes()[1], true);
    await flip(boxes()[2], true);
    check('ticking all four edges again removes port_sides', dev().portSides === undefined && !/port_sides/.test(app.exportText()), String(dev().portSides));
    md().markSaved();
  }
}
