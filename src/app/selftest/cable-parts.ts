// Self-test section "cable-parts" (src/app/selftest.ts runs it; "#selftest=cable-parts" runs it alone).
import { type SelfTestContext, tick } from './context';

export async function cableParts(ctx: SelfTestContext): Promise<void> {
  const { app, doc, check, q } = ctx;
  const click = (e: Element): void => (e as HTMLElement).click();
  const text = [
    'netatlas: 1',
    'devices:',
    '  - {id: sw1, type: router, interfaces: [{id: ge6}, {id: ge7}, {id: ge8}]}',
    '  - {id: cam1, type: server, interfaces: [{id: eth0}]}',
    '  - {id: sw2, type: server, interfaces: [{id: ge1}, {id: ge2}]}',
    '  - {id: gps, type: router, interfaces: [{id: com1, stack: opaque}]}',
    '  - {id: rx, type: endpoint, interfaces: [{id: com2, stack: opaque}]}',
    'links:',
    '  - id: l-cam',
    '    a: "sw1:ge6"',
    '    b: "cam1:eth0"',
    '    medium: copper',
    '    speed: 100M',
    '    label: camera uplink',
    '    doc: [manuals/mc.pdf]',
    '    parts:',
    '      - {converter: "RJ45 / FO MM", label: mc-a, speed: 100M}',
    '      - {segment: fiber-mm, length: 450m}',
    '      - {converter: "FO MM / RJ45", label: mc-b}',
    '  - {id: l-plain, a: "sw1:ge7", b: "sw2:ge1", medium: copper}',
    '  - id: l-tick',
    '    a: "sw1:ge8"',
    '    b: "sw2:ge2"',
    '    parts: [{connector: LC}, {converter: "FO MM / RJ45"}, {converter: "RJ45 / FO MM"}]',
    'interconnects:',
    '  - id: gps-serial',
    '    topology: point_to_point',
    '    technology: {name: RS-232}',
    '    endpoints: [{port: "gps:com1", data: send}, {port: "rx:com2", data: receive}]',
    '    parts: [{connector: DB9}, {segment: "extension 1 m"}, {adapter: "RS-232 / USB", label: FTDI}]',
    '',
  ].join('\n');
  const res = app.loadText(text, 'cable-parts.yaml', 'file');
  check('the model of the test opens', !!app.session && app.session.model.links.length === 3, res.errors.map((e) => e.message).join('; '));
  app.setView('physical');
  await tick(30);
  // (the marks of a part: its pill or tick; a label's tag beside it is counted apart, `tags`)
  const marks = (ref: string): Element[] => Array.from(doc.querySelectorAll(`#viewport [data-ref="${ref}"] .part-mark:not(.part-tag)`));
  const kinds = (ref: string): string => marks(ref).map((e) => (/part-(converter|adapter|connector)/.exec(e.getAttribute('class') || '') || ['', '?'])[1]).join();
  check('converters are pills and connectors ticks on the line, in order from end A; a cable without parts has none', kinds('link:l-cam') === 'converter,converter' && kinds('link:l-tick') === 'connector,converter,converter' && marks('link:l-plain').length === 0, kinds('link:l-cam') + ' | ' + kinds('link:l-tick'));
  const pill = marks('link:l-cam')[0];
  check('a pill names its label, and says the kind and its text on hover', /mc-a/.test(pill.textContent || '') && /Media converter: RJ45 \/ FO MM/.test((pill.querySelector('title') as Element).textContent || ''), pill.textContent || '');
  const stretch = q('#viewport [data-ref="link:l-cam"] .part-stretch .part-line') as Element;
  const base = q('#viewport [data-ref="link:l-cam"] .cable-line') as Element;
  check('the fibre stretch is drawn in its own medium, over the copper line', !!stretch && stretch.getAttribute('stroke') !== base.getAttribute('stroke'), `${stretch && stretch.getAttribute('stroke')} / ${base.getAttribute('stroke')}`);
  const near = (a: DOMRect, b: DOMRect): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  const labels = Array.from(doc.querySelectorAll('#viewport .link-label, #viewport .ic-label')).map((e) => e.getBoundingClientRect());
  const markEls = Array.from(doc.querySelectorAll('#viewport .part-mark'));
  const allMarks = markEls.map((e) => e.getBoundingClientRect());
  const ownOf = (e: Element): string => (e.getAttribute('data-ref') || '') + '#' + (e.getAttribute('data-part') || '');
  const ports = Array.from(doc.querySelectorAll('#viewport .port')).map((e) => e.getBoundingClientRect());
  const clash: string[] = [];
  allMarks.forEach((m, i) => {
    labels.forEach((l, j) => near(m, l) && clash.push(`mark${i}/label${j}`));
    ports.forEach((p, j) => near(m, p) && clash.push(`mark${i}/port${j}`));
    allMarks.forEach((n, j) => j > i && ownOf(markEls[i]) !== ownOf(markEls[j]) && near(m, n) && clash.push(`mark${i}/mark${j}`));
  });
  check('pills and ticks overlap no label, no port and no other mark', markEls.filter((e) => !e.classList.contains('part-tag')).length === 7 && !clash.length, `${allMarks.length} marks; ${clash.join(' ')}`);
  check('the interconnect draws its connector and adapter too', kinds('interconnect:gps-serial') === 'connector,adapter', kinds('interconnect:gps-serial'));
  check('a picture export carries the pills and the stretches', /part-pill/.test(app.exportSvg()) && /part-stretch/.test(app.exportSvg()), '');

  // the documentation link icon of a cable with parts keeps clear of their marks: the real one (beside the label) and the ghost (a selected cable without one)
  const rectOf = (e: Element): DOMRect => e.getBoundingClientRect();
  const realDoc = q('#viewport [data-ref="link:l-cam"].doc-link, #viewport .doc-link[data-doc-of="link:l-cam"]') as Element | null;
  check('the documentation icon of a cable with parts and a label is beside the label, clear of every pill, tick and stretch', !!realDoc && !Array.from(doc.querySelectorAll('#viewport [data-ref="link:l-cam"] .part-mark')).some((m) => near(rectOf(realDoc), rectOf(m))), realDoc ? '' : 'no icon');
  for (const id of ['l-plain', 'l-tick', 'gps-serial']) {
    const ref = (id === 'gps-serial' ? 'interconnect:' : 'link:') + id;
    app.select(ref);
    await tick(20);
    const ghost = q('#doc-ghost') as Element | null;
    const pm = Array.from(doc.querySelectorAll(`#viewport [data-ref="${ref}"] .part-mark`));
    const ghostOk = !!ghost && !pm.some((m) => near(rectOf(ghost), rectOf(m)));
    check(`the ghost link icon of the selected ${ref} (no label: on the line) keeps clear of its ${pm.length} part marks`, ghostOk, ghost ? pm.map((m) => JSON.stringify(rectOf(m))).join(' ') + ' ghost ' + JSON.stringify(rectOf(ghost)) : 'no ghost');
  }
  app.select(null);
  await tick(10);

  // ---- selecting a part: the diagram click, then the chain
  const clickPart = (el: Element): void => {
    const r = el.getBoundingClientRect();
    const o = { bubbles: true, cancelable: true, pointerId: 41, button: 0, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    el.dispatchEvent(new PointerEvent('pointerdown', o));
    el.dispatchEvent(new PointerEvent('pointerup', o));
  };
  clickPart(marks('link:l-cam')[1].querySelector('.part-box') as Element);
  await tick(20);
  const body = (): HTMLElement => q('#side-body') as HTMLElement;
  const chain = (): Element[] => Array.from(body().querySelectorAll('.parts-chain .pc-part'));
  const on = (): string => chain().filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.getAttribute('data-index')).join();
  check('a click on a pill selects the cable and its part in the chain (aria-pressed), and the pill is marked', app.session!.state.selected === 'link:l-cam' && chain().length === 3 && on() === '2', `${app.session!.state.selected} ${on()}`);
  check('the part’s own form is below the chain (the converter’s side texts, label, speed; no length)', !!body().querySelector('.parts-form [data-f="speed"]') && !body().querySelector('.parts-form [data-f="length"]') && (body().querySelector('.parts-form [data-f="text"]') as HTMLInputElement).value === 'FO MM / RJ45', '');
  check('the selected part is highlighted in the diagram', !!q('#viewport .part-mark.part-sel') && (q('#viewport .part-mark.part-sel') as Element).getAttribute('data-part') === '2', '');
  // a segment: its form has the length
  click(chain()[1] as HTMLElement);
  await tick(20);
  check('choosing the segment in the chain shows its length field and marks its stretch in the diagram', (body().querySelector('.parts-form [data-f="length"]') as HTMLInputElement).value === '450m' && !!q('#viewport .part-stretch.part-sel'), on());
  // keyboard: the chain buttons are real buttons in the tab order
  check('the chain’s buttons are buttons with names (the + says where it adds)', Array.from(body().querySelectorAll('.parts-chain button')).every((b) => (b as HTMLElement).tabIndex >= 0 && !!(b.getAttribute('aria-label') || b.textContent)) && /Add a part at the start/.test((body().querySelector('.pc-plus') as Element).getAttribute('aria-label') || ''), '');

  // ---- editing: text, length, add, replace, remove: each one undo step
  const edit = async (sel: string, v: string): Promise<void> => {
    const i = q(sel) as HTMLInputElement;
    i.value = v;
    i.dispatchEvent(new Event('change', { bubbles: true }));
    await tick(20);
  };
  await edit('#side-body .parts-form [data-f="length"]', '1.2km');
  check('editing a segment’s length writes it', /length: 1\.2km/.test(app.exportText()), '');
  app.undo();
  await tick(20);
  check('Undo puts the length back in one step', /length: 450m/.test(app.exportText()), '');
  const before = app.exportText();
  click(body().querySelectorAll('.pc-plus')[3] as HTMLElement);
  await tick(20);
  check('+ at the end offers the four kinds', Array.from(body().querySelectorAll('.parts-add button')).map((b) => b.textContent).join('|') === 'Connector|Cable segment|Adapter|Media converter', '');
  click(body().querySelector('.parts-add [data-kind="connector"]') as HTMLElement);
  await tick(20);
  check('adding a connector at the end appends it, selects it and puts the cursor in its name', /connector: RJ45\b/.test(app.exportText()) && chain().length === 4 && on() === '3' && doc.activeElement === body().querySelector('.parts-form [data-f="text"]'), `${chain().length} ${on()} ${doc.activeElement && (doc.activeElement as HTMLElement).tagName}`);
  app.undo();
  await tick(20);
  check('Undo removes it in one step', app.exportText() === before, '');
  click(chain()[0] as HTMLElement);
  await tick(20);
  const rep = q('#side-body .parts-form select[data-t="part-replace"]') as HTMLSelectElement;
  rep.value = 'adapter';
  rep.dispatchEvent(new Event('change', { bubbles: true }));
  await tick(20);
  check('Replace with… turns the converter into an adapter and keeps its label and speed', /adapter: "RJ45 \/ FO MM"/.test(app.exportText()) && /label: mc-a/.test(app.exportText()) && chain()[0].classList.contains('pc-adapter'), '');
  app.undo();
  await tick(20);
  click(body().querySelector('.parts-form [data-act="part-remove"]') as HTMLElement);
  await tick(20);
  check('Remove takes the part out of the chain and the diagram, in one undo step', chain().length === 2 && marks('link:l-cam').length === 1, String(chain().length));
  app.undo();
  await tick(20);
  check('Undo brings it back', chain().length === 3 && app.exportText() === before, '');

  // ---- problems at the part: two converters in a row
  app.select('link:l-tick');
  await tick(20);
  const warn = Array.from(body().querySelectorAll('.field-warn, .field-err')).map((e) => e.textContent || '').join(' | ');
  check('a problem of a part (converters with no segment between) is shown once, in the form, and the chain marks the part', /no cable segment between/.test(warn + ' ' + (body().querySelector('.issue-list') ? (body().querySelector('.issue-list') as Element).textContent : '')) && !!body().querySelector('.pc-part.has-issue'), warn);

  // ---- right-click a cable: Insert media converter…
  app.select(null);
  const cable = q('#viewport g.cable[data-ref="link:l-plain"] .hit') as Element;
  const cr = cable.getBoundingClientRect();
  cable.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: cr.left + cr.width / 2, clientY: cr.top + cr.height / 2 }));
  await tick(10);
  const menu = q('#cable-menu') as HTMLElement | null;
  check('a right-click on a cable opens its menu: Insert media converter…, Edit parts…; the first item has the focus', !!menu && Array.from(menu.querySelectorAll('[role="menuitem"]')).map((b) => b.textContent).join('|') === 'Insert media converter…|Edit parts…' && doc.activeElement === menu.querySelector('[role="menuitem"]'), menu ? menu.textContent || '' : 'no menu');
  click(menu!.querySelector('[role="menuitem"]') as HTMLElement);
  await tick(20);
  const dlg = q('#mc-count') as HTMLSelectElement | null;
  check('the dialog asks for one or a pair, the end and the fibre', !!dlg && !!q('#mc-end') && !!q('#mc-fibre'), '');
  (q('#mc-fibre') as HTMLSelectElement).value = 'sm';
  const ok = Array.from(doc.querySelectorAll('dialog button, .dialog button')).find((b) => (b.textContent || '') === 'Insert') as HTMLElement | undefined;
  if (ok) ok.click();
  await tick(30);
  const t = app.exportText();
  check('Insert puts a converter pair with single-mode fibre on the cable, says so, and Undo takes it back in one step', /id: l-plain[\s\S]*?parts:[\s\S]*?converter: RJ45 \/ FO SM[\s\S]*?segment: fiber-sm[\s\S]*?converter: FO SM \/ RJ45/.test(t) && /Media converter pair inserted on l-plain/.test(q('#toast')!.textContent || ''), q('#toast')!.textContent || '');
  app.undo();
  await tick(20);
  check('…and Undo removes all three parts at once', !/id: l-plain[\s\S]{0,200}parts:/.test(app.exportText().split('id: l-tick')[0]), '');

  // ---- the interconnect form: a chain too, not for a shared one
  app.select('interconnect:gps-serial');
  await tick(20);
  check('a point-to-point interconnect’s form has Parts', chain().length === 3, String(chain().length));

  // ---- a configured label is always drawn (a link's and an interconnect's), clear of the other marks; the legend lists the parts
  app.loadExampleNamed('lab-setup.yaml');
  await tick(30);
  const tagsOf = (ref: string): string[] => Array.from(doc.querySelectorAll(`#viewport .part-tag[data-ref="${ref}"] .part-tag-text`)).map((e) => e.textContent || '');
  check('lab-setup: the link l-mc draws its connector’s, converters’ (glyph pills) and segment’s label, the interconnect console-y its connector’s', tagsOf('link:l-mc').sort().join('|') === 'J2|mc-a|mc-b|patch-1 · 80m' && tagsOf('interconnect:console-y').join('|') === 'J1', tagsOf('link:l-mc').join('|') + ' / ' + tagsOf('interconnect:console-y').join('|'));
  const drawn = Array.from(doc.querySelectorAll('#viewport .part-mark text, #viewport .fork .ic-bar-label')).map((e) => e.textContent || '');
  const missing = ['mc-a', 'mc-b', 'J2', 'patch-1 · 80m', 'J1', 'FTDI', 'y1'].filter((t) => !drawn.some((d) => d === t || d === '⇄ ' + t));
  check('every configured label of lab-setup is drawn (a glyph-only pill carries its label as a tag): mc-a, mc-b, J2, patch-1 · 80m, J1, FTDI, y1', missing.length === 0, 'missing ' + missing.join(', ') + ' of ' + drawn.join('|'));
  const boxes = Array.from(doc.querySelectorAll('#viewport .part-mark')).map((m) => (m as unknown as SVGGraphicsElement).getBoundingClientRect());
  const over = boxes.some((a, i) => boxes.some((b, j) => j > i && a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5));
  check('…no part mark or tag overlaps another', boxes.length > 0 && !over, String(boxes.length));
  click(q('[data-tab="legend"]') as Element);
  await tick();
  const legendText = (q('#side-body') as Element).textContent || '';
  check('the Legend lists the cable parts: converter or adapter, connector, segment and the split', /Cable parts/.test(legendText) && /Media converter or adapter/.test(legendText) && /Connector: a tick/.test(legendText) && /Cable segment/.test(legendText) && /Split of a cable/.test(legendText), legendText.slice(0, 200));
  app.loadExampleNamed('private-house.yaml');
  await tick(30);
  check('a model without parts has no Cable parts in its Legend', !/Cable parts/.test((q('#side-body') as Element).textContent || ''), '');
}
