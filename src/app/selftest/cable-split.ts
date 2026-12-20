// Self-test section "cable-split" (src/app/selftest.ts runs it; "#selftest=cable-split" runs it alone): a cable of an interconnect that
// divides (`split:` with legs): the fork and the legs in the Physical view, their parts, the Parts chain with a sub-chain per leg, and
// adding and removing a leg, adding and removing the split.
import { type SelfTestContext, tick } from './context';

export async function cableSplit(ctx: SelfTestContext): Promise<void> {
  const { app, doc, check, q } = ctx;
  const click = (e: Element): void => (e as HTMLElement).click();
  const base = [
    'netatlas: 1',
    'devices:',
    '  - {id: srv, type: router, interfaces: [{id: console, stack: opaque}]}',
    '  - {id: plc, type: endpoint, interfaces: [{id: com1, stack: opaque}]}',
    '  - {id: pc, type: endpoint, interfaces: [{id: usb0, stack: opaque}, {id: com2, stack: opaque}]}',
    '  - {id: hmi, type: endpoint, interfaces: [{id: com3, stack: opaque}, {id: com5, stack: opaque}]}',
    '  - {id: dev2, type: endpoint, interfaces: [{id: com4, stack: opaque}]}',
    'interconnects:',
    '  - id: console-y',
    '    topology: point_to_point',
    '    technology: {name: RS-232}',
    '    endpoints: [{port: "srv:console"}, {port: "plc:com1"}, {port: "pc:usb0"}]',
    '    parts:',
    '      - {connector: RJ45}',
    '      - {segment: "flat cable", length: 2m}',
    '      - split: "Y, RJ45 / 2 x RS-232"',
    '        label: y1',
    '        legs:',
    '          - {end: "plc:com1", parts: [{connector: DB9}]}',
    '          - end: "pc:usb0"',
    '            label: to the PC',
    '            parts: [{adapter: "RS-232 / USB", label: FTDI}, {connector: USB-A}]',
    '  - id: plain-serial',
    '    topology: point_to_point',
    '    technology: {name: RS-232}',
    '    endpoints: [{port: "hmi:com3"}, {port: "dev2:com4"}]',
  ];
  const res = app.loadText(base.concat('').join('\n'), 'cable-split.yaml', 'file');
  check('the model of the test opens', !!app.session && app.session.model.interconnects.length === 2, res.errors.map((e) => e.message).join('; '));
  app.setView('physical');
  await tick(30);
  const body = (): HTMLElement => q('#side-body') as HTMLElement;
  const all = (sel: string): Element[] => Array.from(doc.querySelectorAll(sel));
  const ref = 'interconnect:console-y';

  // ---- the diagram
  const fork = q(`#viewport .ic.fork[data-ref="${ref}"]`) as Element | null;
  const legs = all(`#viewport g.split-leg[data-ref="${ref}"]`);
  const trunk = all(`#viewport g.split-trunk[data-ref="${ref}"]`);
  check('the diagram draws the fork (a small block with its label) and a line to each leg’s end and one for the trunk', !!fork && /y1/.test(fork.textContent || '') && legs.length === 2 && trunk.length === 1, `${!!fork} legs ${legs.length} trunk ${trunk.length}`);
  check('the fork and the legs carry their fields: parts.2 and parts.2.legs.<j>', !!fork && fork.getAttribute('data-field') === 'parts.2' && legs.map((l) => l.getAttribute('data-field')).sort().join() === 'parts.2.legs.0,parts.2.legs.1', legs.map((l) => l.getAttribute('data-field')).join());
  const near = (a: number, b: number): boolean => Math.abs(a - b) < 2;
  const start = (g: Element): { x: number; y: number } => {
    const d = (g.querySelector('.ic-line') as Element).getAttribute('d') || '';
    const m = /^M([-\d.]+) ([-\d.]+)/.exec(d) || ['', '0', '0'];
    return { x: Number(m[1]), y: Number(m[2]) };
  };
  const ports = new Map(all(`#viewport .opaque-port[data-interconnect="console-y"]`).map((p) => [p.getAttribute('data-ref') as string, (p as SVGGraphicsElement).getBBox()]));
  const atPort = (g: Element, key: string): boolean => {
    const b = ports.get('iface:' + key);
    const s = start(g);
    return !!b && near(s.x, b.x + b.width / 2) && near(s.y, b.y + b.height / 2);
  };
  const legAt = (key: string): Element | undefined => legs.find((l) => l.getAttribute('data-port') === key);
  check('each leg’s line starts at its own port, and the trunk’s at the first endpoint’s', !!legAt('plc:com1') && atPort(legAt('plc:com1') as Element, 'plc:com1') && !!legAt('pc:usb0') && atPort(legAt('pc:usb0') as Element, 'pc:usb0') && atPort(trunk[0], 'srv:console'), `${ports.size} ports`);
  const mk = (): string[] => all(`#viewport [data-ref="${ref}"] .part-mark:not(.part-tag)`).map((m) => m.getAttribute('data-field') || '');
  check('parts are drawn on the trunk and on each leg, with their own fields', mk().sort().join() === 'parts.0,parts.2.legs.0.parts.0,parts.2.legs.1.parts.0,parts.2.legs.1.parts.1', mk().join());
  const markEls = all('#viewport .part-mark');
  const marks = markEls.map((m) => m.getBoundingClientRect());
  const ownOf = (e: Element): string => (e.getAttribute('data-ref') || '') + '#' + (e.getAttribute('data-part') || '');
  const labels = all('#viewport .ic-label, #viewport .port-label').map((e) => e.getBoundingClientRect());
  const hit = (a: DOMRect, b: DOMRect): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  check('no mark overlaps a label or another mark', !marks.some((m, i) => labels.some((l) => hit(m, l)) || marks.some((n, j) => j > i && ownOf(markEls[i]) !== ownOf(markEls[j]) && hit(m, n))), '');
  check('a picture export carries the fork and the legs', /class="[^"]*fork/.test(app.exportSvg()) && /split-leg/.test(app.exportSvg()), '');

  // ---- the chain
  const click2 = (el: Element): void => {
    const r = el.getBoundingClientRect();
    const o = { bubbles: true, cancelable: true, pointerId: 43, button: 0, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    el.dispatchEvent(new PointerEvent('pointerdown', o));
    el.dispatchEvent(new PointerEvent('pointerup', o));
  };
  app.select(ref);
  await tick(20);
  const chains = (): Element[] => Array.from(body().querySelectorAll('.parts-chain'));
  check('the Parts section shows the trunk, then one chain per leg (fork — parts — leg end)', chains().length === 3 && !!body().querySelector('.pc-split') && body().querySelectorAll('.pc-leg-end').length === 2 && /Leg 2 .*to the PC/.test(body().querySelectorAll('.pc-leg-end')[1].textContent || ''), `${chains().length}`);
  const pressed = (): string => Array.from(body().querySelectorAll('.parts-chain [aria-pressed="true"]')).map((b) => (b.textContent || '').trim()).join('|');
  const adapter = all('#viewport .part-mark[data-field="parts.2.legs.1.parts.0"] .part-box')[0];
  click2(adapter);
  await tick(20);
  check('a click on a leg’s pill selects that part in its leg’s chain and shows its form; the pill is highlighted', /FTDI/.test(pressed()) && !!body().querySelector('.parts-form [data-f="speed"]') && !!q('#viewport .part-mark.part-sel[data-part="2.legs.1.parts.0"]'), pressed());
  click2(q('#viewport .ic.fork .ic-bar') as Element);
  await tick(20);
  check('a click on the fork selects the split: its form has the kind, label, Add leg and Remove split; the fork is highlighted', (body().querySelector('.parts-form [data-f="text"]') as HTMLInputElement | null)?.value === 'Y, RJ45 / 2 x RS-232' && !!body().querySelector('[data-act="split-add-leg"]') && !!body().querySelector('[data-act="split-remove"]') && !!q('#viewport .ic.fork.part-sel'), pressed());
  click2(legAt('pc:usb0')!.querySelector('.hit') as Element);
  await tick(20);
  const rm = body().querySelector('[data-act="leg-remove"]') as HTMLButtonElement | null;
  check('a click on a leg’s line selects the leg: its form says where it ends; Remove leg is off while only two legs are left', !!rm && rm.disabled && /pc:usb0/.test(body().querySelector('.parts-form')!.textContent || ''), '');
  check('the Endpoints list does not remove an endpoint of the split by itself (disabled, with the reason)', Array.from(body().querySelectorAll('.ic-endpoint [data-act="del-item"]')).every((b) => (b as HTMLButtonElement).disabled) && (body().querySelector('[data-what="endpoint"]') as HTMLButtonElement).disabled, '');
  check('the chain’s buttons are buttons with names', Array.from(body().querySelectorAll('.parts-chain button')).every((b) => (b as HTMLElement).tabIndex >= 0 && !!(b.getAttribute('aria-label') || b.textContent)), '');

  // ---- editing the split
  const edit = async (sel: string, v: string): Promise<void> => {
    const i = q(sel) as HTMLInputElement;
    i.value = v;
    i.dispatchEvent(new Event('change', { bubbles: true }));
    await tick(20);
  };
  click(body().querySelector('.pc-split') as Element);
  await tick(20);
  await edit('#side-body .parts-form [data-f="label"]', 'ypiece');
  check('the split’s label is written, and the fork shows it', /label: ypiece/.test(app.exportText()) && /ypiece/.test((q('#viewport .ic.fork') as Element).textContent || ''), '');
  app.undo();
  await tick(20);

  // ---- add a leg: one undo step; the new endpoint comes with it
  const before = app.exportText();
  click(body().querySelector('[data-act="split-add-leg"]') as Element);
  await tick(20);
  const port = q('#side-body .parts-split-add select[data-f="port"]') as HTMLSelectElement;
  check('Add leg asks for an opaque port that no interconnect uses (not the ones already on a cable)', Array.from(port.options).map((o) => o.value).join('|') === '|pc:com2|hmi:com5', Array.from(port.options).map((o) => o.value).join('|'));
  click(body().querySelector('.parts-split-add [data-act="split-add"]') as Element);
  await tick(20);
  check('Add leg without a port says so and changes nothing', app.exportText() === before && /port/i.test(q('#toast')!.textContent || ''), q('#toast')!.textContent || '');
  port.value = 'hmi:com5';
  click(body().querySelector('.parts-split-add [data-act="split-add"]') as Element);
  await tick(30);
  check('Add leg adds the leg and its endpoint, selects the new leg and moves the focus into its form', /end: "?hmi:com5"?/.test(app.exportText()) && /port: "?hmi:com5"?/.test(app.exportText()) && body().querySelectorAll('.pc-leg-end').length === 3 && all(`#viewport g.split-leg[data-ref="${ref}"]`).length === 3, String(body().querySelectorAll('.pc-leg-end').length));
  app.undo();
  await tick(30);
  check('Undo takes the leg and its endpoint away in one step', app.exportText() === before && body().querySelectorAll('.pc-leg-end').length === 2, '');

  // ---- remove a leg (with a third one there), then the split
  click(body().querySelector('[data-act="split-add-leg"]') as Element);
  await tick(20);
  (q('#side-body .parts-split-add select[data-f="port"]') as HTMLSelectElement).value = 'pc:com2';
  click(body().querySelector('.parts-split-add [data-act="split-add"]') as Element);
  await tick(30);
  const with3 = app.exportText();
  click(body().querySelector('[data-act="leg-remove"]') as Element);
  await tick(30);
  check('Remove leg takes the leg and its endpoint off the cable, in one undo step', app.exportText() === before && /no longer an endpoint/.test(q('#toast')!.textContent || ''), q('#toast')!.textContent || '');
  app.undo();
  await tick(30);
  check('…and Undo brings it back', app.exportText() === with3, '');
  app.undo();
  await tick(30);
  click(body().querySelector('.pc-split') as Element);
  await tick(20);
  const keep = q('#side-body select[data-t="split-keep"]') as HTMLSelectElement;
  keep.value = '1';
  click(body().querySelector('[data-act="split-remove"]') as Element);
  await tick(30);
  const gone = app.exportText();
  check('Remove split lets the cable run on to the leg kept (the other leg’s port is no endpoint), says which ports went, and shows no fork', !/split:/.test(gone) && /usb-a/i.test(gone) && !/port: "?plc:com1"?/.test(gone) && /plc:com1/.test(q('#toast')!.textContent || '') && !q('#viewport .ic.fork'), q('#toast')!.textContent || '');
  app.undo();
  await tick(30);
  check('Undo puts the split back in one step', app.exportText() === before && !!q('#viewport .ic.fork'), '');

  // ---- add a split to a cable with two endpoints (the fifth kind of the + at the trunk's end)
  app.select('interconnect:plain-serial');
  await tick(20);
  const plus = body().querySelectorAll('.pc-plus');
  click(plus[plus.length - 1]);
  await tick(20);
  const kinds = Array.from(body().querySelectorAll('.parts-add button')).map((b) => b.textContent).join('|');
  check('+ at the end of a cable without a split offers Split as a fifth kind', kinds === 'Connector|Cable segment|Adapter|Media converter|Split', kinds);
  click(Array.from(body().querySelectorAll('.parts-add button')).find((b) => b.textContent === 'Split') as Element);
  await tick(20);
  (q('#side-body .parts-split-add select[data-f="port"]') as HTMLSelectElement).value = 'pc:com2';
  const b2 = app.exportText();
  click(body().querySelector('.parts-split-add [data-act="split-add"]') as Element);
  await tick(40);
  const t = app.exportText();
  check('Add split makes two legs (the second endpoint and the new port), draws the fork and shows the split’s form', /split: Y/.test(t) && /port: "?pc:com2"?/.test(t) && !!q('#viewport .ic.fork[data-ref="interconnect:plain-serial"]') && !!body().querySelector('.parts-form [data-f="text"]'), t.slice(-200));
  app.undo();
  await tick(30);
  check('Undo takes the split and the new endpoint away in one step', app.exportText() === b2, '');
  const shared = base.concat(['  - id: bus', '    topology: shared', '    technology: {name: CAN}', '    endpoints: [{port: "pc:com2"}, {port: "hmi:com5"}]', '']).join('\n');
  app.loadText(shared, 'cable-split-2.yaml', 'file');
  app.setView('physical');
  app.select('interconnect:bus');
  await tick(30);
  check('a shared interconnect has no Parts', !body().querySelector('.parts-chain'), '');

  // ---- a controller/target cable: the new endpoint needs its role, asked for right there
  const ct = base.map((l) => l.replace('endpoints: [{port: "srv:console"}, {port: "plc:com1"}, {port: "pc:usb0"}]', 'access: controller_target\n    endpoints: [{port: "srv:console", role: controller}, {port: "plc:com1", role: target}, {port: "pc:usb0", role: target}]')).join('\n') + '\n';
  const rc = app.loadText(ct, 'cable-split-4.yaml', 'file');
  app.setView('physical');
  app.select(ref);
  await tick(30);
  const ctBefore = app.exportText();
  click(body().querySelector('.pc-split') as Element);
  await tick(20);
  click(body().querySelector('[data-act="split-add-leg"]') as Element);
  await tick(20);
  (q('#side-body .parts-split-add select[data-f="port"]') as HTMLSelectElement).value = 'hmi:com5';
  const roleSel = q('#side-body .parts-split-add select[data-f="role"]') as HTMLSelectElement;
  check('with access controller_target the Add leg form asks for the role of the new endpoint, and refuses without one', rc.errors.length === 0 && roleSel.options.length > 2, rc.errors.map((e) => e.message).join('; '));
  click(body().querySelector('.parts-split-add [data-act="split-add"]') as Element);
  await tick(20);
  check('…and without a role nothing is added', app.exportText() === ctBefore && /role/i.test(q('#toast')!.textContent || ''), q('#toast')!.textContent || '');
  roleSel.value = 'target';
  click(body().querySelector('.parts-split-add [data-act="split-add"]') as Element);
  await tick(30);
  check('with a role the leg, its endpoint and the role are written in one undo step, and the model stays valid', /port: "?hmi:com5"?, role: target|port: "?hmi:com5"?\n\s+role: target/.test(app.exportText()) && !!app.session && app.session.model.interconnects[0].endpoints.length === 4, app.exportText().slice(-300));
  app.undo();
  await tick(30);
  check('Undo takes all of it away at once', app.exportText() === ctBefore, '');

  // ---- two legs are not joined: traffic from one to the other is an error at its field
  const at = base.indexOf('  - id: plain-serial');
  const bad = base.slice(0, at).concat(['    traffic:', '      - {initiator: "plc:com1", to: "pc:usb0", interval: 1s, size: 8}']).concat(base.slice(at), ['']).join('\n');
  const r2 = app.loadText(bad, 'cable-split-3.yaml', 'file');
  check('traffic from one leg to another is refused: "the legs of split … are not joined"', r2.errors.some((e) => /legs of split y1 are not joined/.test(e.message)), r2.errors.map((e) => e.message).join('; '));
  app.showTab('edit');
  app.editor.setFolded([]);
  const entry = q('#outline [data-act="select"][data-kind="interconnect"][data-index="0"]');
  if (entry) (entry as HTMLElement).click();
  await tick(30);
  const shown = Array.from(body().querySelectorAll('.field-err, .field-warn, .issue-list')).map((e) => e.textContent || '').join(' | ');
  check('…and the error is shown in the form of the cable, at its traffic field', /legs of split y1 are not joined/.test(shown), shown || 'nothing shown');
}
