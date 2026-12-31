// Self-test section "viewer" (src/app/selftest.ts runs it; "#selftest=viewer" runs it alone).
import { ModelDoc } from '../../editor/document';
import { DEVICE_TYPES, TYPE_GROUPS } from '../../model/device-types';
import { selectionContext, relatedRefs, contextState } from '../../model/queries';
import { type SelfTestContext, tick } from './context';

export async function viewer(ctx: SelfTestContext): Promise<void> {
  const { app, doc, click, q, check, status, STRATS, arrangeBtn, shows, shown, arrangeLook, count, FIXTURES } = ctx;
  // ------------------------------------------------ viewer interactions
  // setup: every section of the Objects list open (in a full run the toolbar section leaves it so)
  app.setOutlineFolded([]);
  app.loadExampleNamed('enterprise-wan.yaml');
  click('[data-view-btn="physical"]');
  const svg = doc.getElementById('canvas') as unknown as SVGSVGElement;
  const vp = doc.getElementById('viewport') as unknown as SVGGElement;
  const pe = (type: string, x: number, y: number): PointerEvent =>
    new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 7, button: 0, isPrimary: true });
  const devEl = q('#viewport g.device[data-ref="device:hq-fw"] .dev-box') as unknown as SVGGraphicsElement;
  const r = devEl.getBoundingClientRect();
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  devEl.dispatchEvent(pe('pointerdown', cx, cy));
  svg.dispatchEvent(pe('pointerup', cx, cy));
  check('click selects a device (and opens it in the editor)', !!app.session && app.session.state.selected === 'device:hq-fw' && (q('#side-body .inspector [data-t="id"]') as HTMLInputElement).value === 'hq-fw');
  const typeSel = (Array.from(doc.querySelectorAll('#side-body .inspector select[data-p]')) as HTMLSelectElement[]).find((x) => {
    const p = JSON.parse(x.getAttribute('data-p') || '[]');
    return p.length === 3 && p[0] === 'devices' && p[2] === 'type';
  });
  const typeOpts = typeSel ? Array.from(typeSel.options).map((o) => o.textContent).join('|') : '';
  // the types are offered in groups (Network, Security, Compute, Equipment, General), each in the format's order
  const grouped = TYPE_GROUPS.map((g) => ({ label: g.label, types: DEVICE_TYPES.filter((t) => t.group === g.id).map((t) => t.label) })).filter((g) => g.types.length);
  const groups = typeSel ? (Array.from(typeSel.querySelectorAll('optgroup')) as HTMLOptGroupElement[]).map((g) => g.label + ':' + Array.from(g.querySelectorAll('option')).map((o) => o.textContent).join(',')) : [];
  check(
    'device type is chosen from the types by display name, in groups',
    !!typeSel && typeSel.value === 'firewall' && typeOpts === 'Select device type|' + grouped.map((g) => g.types.join('|')).join('|') && typeSel.options.length === DEVICE_TYPES.length + 1 && groups.join(';') === grouped.map((g) => g.label + ':' + g.types.join(',')).join(';') && grouped.length === 5,
    typeOpts + ' / ' + groups.join(';'),
  );
  devEl.dispatchEvent(pe('pointerdown', cx, cy));
  svg.dispatchEvent(pe('pointermove', cx + 60, cy + 30));
  svg.dispatchEvent(pe('pointermove', cx + 120, cy + 60));
  svg.dispatchEvent(pe('pointerup', cx + 120, cy + 60));
  {
    const dm = app.mdoc as ModelDoc;
    const fw = dm.result.model!.layout.physical.get('hq-fw');
    check(
      'dragging a device stores its position in the model (physical view only, one undo step)',
      !!fw && dm.dirty && dm.canUndo() === 'Move hq-fw' && dm.hasStoredLayout('physical') && !dm.hasStoredLayout('logical'),
      JSON.stringify(fw),
    );
    check('status after dragging: Physical "Manually adjusted", Logical still "Auto-arranged"', status('physical') === 'manual' && status('logical') === 'auto', status('physical') + ' / ' + status('logical'));
    {
      const bs = STRATS.map(arrangeBtn);
      check(
        'the Auto-arrange options show it: none is selected, all three can be clicked; the group’s hover text and accessible description say "manually adjusted"',
        shows('physical', 'manual') && bs.every((b) => !b.disabled && b.tagName === 'BUTTON' && b.getAttribute('aria-pressed') === 'false' && doc.defaultView!.getComputedStyle(b).cursor !== 'not-allowed') && q('#arrange-group')!.getAttribute('aria-describedby') === 'arrange-status',
        JSON.stringify(shown()) + ' ' + arrangeLook(),
      );
    }
    check('every Auto-arrange option is enabled while the view matches none of them', STRATS.every((st) => !arrangeBtn(st).disabled));
  }
  const t0 = vp.getAttribute('transform');
  const sr = svg.getBoundingClientRect();
  svg.dispatchEvent(pe('pointerdown', sr.left + 5, sr.top + 5));
  svg.dispatchEvent(pe('pointermove', sr.left + 105, sr.top + 55));
  svg.dispatchEvent(pe('pointerup', sr.left + 105, sr.top + 55));
  const t1 = vp.getAttribute('transform');
  check('dragging the background pans', t0 !== t1, `${t0} -> ${t1}`);
  svg.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -300, clientX: sr.left + 200, clientY: sr.top + 200 }));
  check('mouse wheel zooms', vp.getAttribute('transform') !== t1);
  doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
  check('undo reverts the drag (and the stored positions)', !(app.mdoc as ModelDoc).hasStoredLayout('physical'));
  check('status after undo: back to "Auto-arranged"', status('physical') === 'auto' && status('logical') === 'auto');
  check(
    '… and Default is selected and disabled (the view is arranged with it); the description says so',
    shows('physical', 'auto') && /arranged with Default/.test(shown().desc) && arrangeBtn('default').getAttribute('aria-pressed') === 'true' && !arrangeBtn('compact').disabled && !arrangeBtn('structured').disabled,
    JSON.stringify(shown()) + ' ' + arrangeLook(),
  );
  {
    // the current (aria-disabled) Auto-arrange option can't be triggered: not by a click, a touch / pointer press, Enter / Space on it, or the A key
    const dm = app.mdoc as ModelDoc;
    const undoBefore = dm.canUndo();
    const yamlBefore = app.exportText();
    const b = arrangeBtn('default');
    const r = b.getBoundingClientRect();
    b.click();
    b.dispatchEvent(pe('pointerdown', r.left + 5, r.top + 5));
    b.dispatchEvent(pe('pointerup', r.left + 5, r.top + 5));
    b.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    b.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    await tick(10);
    check(
      'a disabled Auto-arrange does nothing by mouse, touch, keyboard or the A shortcut (no dialog, no undo step, no stored layout, YAML unchanged)',
      b.getAttribute('aria-disabled') === 'true' && !b.disabled && !q('#modal[open]') && dm.canUndo() === undoBefore && !dm.hasStoredLayout('physical') && app.exportText() === yamlBefore,
      `${dm.canUndo()}`,
    );
  }
  {
    const panelShown = (): boolean => {
      const o = q('#outline') as HTMLElement;
      const r = o.getBoundingClientRect();
      const cs = doc.defaultView!.getComputedStyle(o);
      const c = (q('#canvas-wrap') as HTMLElement).getBoundingClientRect();
      // visible, with content, and beside the diagram (not on top of it)
      return cs.display !== 'none' && cs.visibility === 'visible' && r.width >= 150 && r.height > 200 && o.querySelectorAll('.ol-item').length > 10 && (r.right <= c.left + 1 || r.top >= c.bottom - 1);
    };
    const noToggle = !q('#btn-outline') && !Array.prototype.some.call(doc.querySelectorAll('header.topbar button'), (b: Element) => /Model/.test(b.textContent || '')) && !doc.body.classList.contains('no-outline');
    const a = panelShown();
    app.select('device:hq-fw');
    const b = panelShown();
    click('[data-view-btn="logical"]');
    const c = panelShown();
    app.select('relation:gre-muc');
    const d2 = panelShown();
    click('[data-view-btn="physical"]');
    app.select(null);
    check('there is no Model toggle button; the model panel is always visible (while selecting objects and switching views) and never covers the diagram', noToggle && a && b && c && d2 && panelShown(), JSON.stringify([noToggle, a, b, c, d2]));
  }
  doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', bubbles: true }));
  check('keyboard shortcut L switches to the logical view', doc.body.getAttribute('data-view') === 'logical');
  check('switching views: the button shows the status of the view on screen', shows('logical', 'auto'), JSON.stringify(shown()));
  doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  check('Escape clears the selection', !!app.session && app.session.state.selected === null);

  click('[data-view-btn="logical"]');
  const ipsec = q('#viewport g.rel[data-ref="relation:ipsec-muc"] .tube-outer');
  const gre = q('#viewport g.rel[data-ref="relation:gre-muc"] .tube-outer');
  const ospf = q('#viewport g.rel[data-ref="relation:ospf-muc"] .rel-line');
  const w = (e: Element | null): number => (e ? parseFloat(e.getAttribute('stroke-width') || '0') : 0);
  check(
    'OSPF drawn inside GRE (both bound to the tunnel interfaces: narrower, on the same path); IPsec, bound to the underlay ports, on its own path',
    !!ipsec && !!gre && !!ospf && w(ospf) < w(gre) && ospf!.getAttribute('d') === gre!.getAttribute('d') && gre!.getAttribute('d') !== ipsec!.getAttribute('d'),
  );
  check('custom protocol MACsec rendered', !!q('#viewport g.rel.proto-macsec'));
  const svgText = app.exportSvg();
  check(
    'SVG export is standalone: resolved colours as attributes, an explicit background, no stylesheet, no CSS variable, no prefers-color-scheme, no script, no external refs',
    /^<svg[\s\S]*<rect class="export-background"[^>]*fill="#[0-9a-f]{6}"[\s\S]*relation:gre-muc[\s\S]*<\/svg>$/.test(svgText) && !/<style|var\(--|prefers-color-scheme|<script|https?:\/\/(?!www\.w3\.org)/.test(svgText),
    (svgText.match(/<style|var\(--[a-z-]*|prefers-color-scheme/g) || []).slice(0, 5).join(', '),
  );
  {
    // the exported file is parsed and laid out on its own, as a viewer would, and measured with real font metrics
    type Box = { x: number; y: number; w: number; h: number };
    const measure = (text: string, sel = 'g.svg-legend'): { ok: boolean; labels: string[]; why: string; box: Box } => {
      const parsed = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement as unknown as SVGSVGElement;
      const holder = doc.createElement('div');
      // off screen at its natural size (scaled down to nothing, text metrics become meaningless)
      holder.setAttribute('style', 'position:absolute;left:-30000px;top:0;width:6000px;height:6000px;visibility:hidden');
      parsed.setAttribute('id', 'export-canvas');
      holder.appendChild(doc.importNode(parsed, true));
      doc.body.appendChild(holder);
      const root = holder.firstChild as SVGSVGElement;
      const why: string[] = [];
      const lg = root.querySelector(sel) as SVGGElement | null;
      let at: Box = { x: 0, y: 0, w: 0, h: 0 };
      const vpEl = root.querySelector('#viewport') as SVGGElement;
      let labels: string[] = [];
      if (!lg) why.push('no legend in the file');
      else {
        labels = Array.prototype.map.call(lg.querySelectorAll('text'), (t: Element) => t.textContent) as string[];
        const vb = (root.getAttribute('viewBox') || '').split(' ').map(Number);
        const tr = /translate\(([-0-9.]+) ([-0-9.]+)\)/.exec(lg.getAttribute('transform') || '') || ['', '0', '0'];
        const lb = lg.getBBox();
        const box = { x: Number(tr[1]) + lb.x, y: Number(tr[2]) + lb.y, w: lb.width, h: lb.height };
        at = box;
        const db = vpEl.getBBox();
        const frame = lg.querySelector('.lg-box') as SVGRectElement;
        if (!(box.x >= db.x + db.width)) why.push(`legend (x ${box.x}) is not right of the diagram (ends at ${db.x + db.width})`);
        if (!(box.x >= vb[0] && box.y >= vb[1] && box.x + box.w <= vb[0] + vb[2] && box.y + box.h <= vb[1] + vb[3])) why.push('legend is clipped by the viewBox ' + vb.join(' '));
        if (!(db.x >= vb[0] - 1 && db.y >= vb[1] - 1 && db.x + db.width <= vb[0] + vb[2] + 1 && db.y + db.height <= vb[1] + vb[3] + 1)) why.push('diagram is clipped by the viewBox');
        // measured text stays inside the legend's frame
        if (lb.width > Number(frame.getAttribute('width')) + 1 || lb.height > Number(frame.getAttribute('height')) + 1) why.push(`text leaves the frame (${lb.width} > ${frame.getAttribute('width')})`);
        const size = parseFloat(doc.defaultView!.getComputedStyle(lg.querySelector('.lg-label') as Element).fontSize);
        if (!(size >= 11)) why.push('label font size ' + size);
        if (lg.querySelector('use, image, foreignObject')) why.push('legend refers to content outside the file');
        if (Number(root.getAttribute('width')) !== Math.round(vb[2]) || Number(root.getAttribute('height')) !== Math.round(vb[3])) why.push('width/height do not match the viewBox');
      }
      doc.body.removeChild(holder);
      return { ok: !why.length, labels, why: why.join('; '), box: at };
    };
    const lgL = measure(svgText);
    check(
      'SVG export (logical view) contains its own legend: protocols and symbols, beside the diagram, not clipped, text inside its frame',
      lgL.ok && lgL.labels[0] === 'Legend — logical view' && ['IPsec', 'GRE', 'OSPF', 'MACsec *', 'IP network'].every((x) => lgL.labels.indexOf(x) >= 0),
      lgL.why + ' // ' + lgL.labels.join(' | '),
    );
    click('[data-view-btn="physical"]');
    const physText = app.exportSvg();
    const lgP = measure(physText);
    check(
      'SVG export (physical view) contains its own legend: device types, cable media, speed, locations',
      lgP.ok && lgP.labels[0] === 'Legend — physical view' && ['Router', 'Firewall', 'Fiber', 'Copper', '100G', 'site', 'rack'].every((x) => lgP.labels.indexOf(x) >= 0) && lgP.labels.indexOf('IPsec') < 0 &&
        !/<script|https?:\/\/(?!www\.w3\.org)/.test(physText),
      lgP.why + ' // ' + lgP.labels.join(' | '),
    );
    {
      // the networks overview: its own titled box in the legend's style, beside the legend, per view
      const apart = (a: Box, b: Box): boolean => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
      const nwL = measure(svgText, 'g.svg-networks');
      const nwP = measure(physText, 'g.svg-networks');
      check(
        'SVG exports of both views contain a separate, titled "Networks" box: beside the diagram and the legend, not clipped, text inside its frame',
        nwL.ok && nwP.ok && nwL.labels[0] === 'Networks — logical view' && nwP.labels[0] === 'Networks — physical view' && apart(nwL.box, lgL.box) && apart(nwP.box, lgP.box) && nwL.box.x >= lgL.box.x + lgL.box.w && nwP.box.x >= lgP.box.x + lgP.box.w,
        nwL.why + ' // ' + nwP.why,
      );
      check(
        'the Networks box names each network with its prefix and VLAN (enterprise WAN: “Users” 10.10.10.0/24 · VLAN 10)',
        nwP.labels.some((x) => /10\.10\.10\.0\/24 · VLAN 10/.test(x)) && nwL.labels.some((x) => /10\.10\.10\.0\/24 · VLAN 10/.test(x)) && /<g class="svg-networks"/.test(physText),
        nwP.labels.join(' | '),
      );
      check('the diagram on screen has no Networks box drawn into it (export only)', !q('#canvas .svg-networks'));
    }
    // a model with several disconnected components and an unconnected device
    app.loadExampleNamed('metro-ring.yaml');
    const mP = measure(app.exportSvg());
    click('[data-view-btn="logical"]');
    const mL = measure(app.exportSvg());
    check('disconnected components (metro ring): the legend is beside all of them in both views', mP.ok && mL.ok, mP.why + ' // ' + mL.why);
    {
      // view-specific lists: a network that only loopbacks are in belongs to the logical picture alone
      app.loadText(FIXTURES.find((e) => e.name === 'editor-new-network.yaml')!.text, 'editor-new-network.yaml', 'example');
      click('[data-view-btn="physical"]');
      const p = measure(app.exportSvg(), 'g.svg-networks');
      click('[data-view-btn="logical"]');
      const l = measure(app.exportSvg(), 'g.svg-networks');
      (q('#opt-networks') as HTMLInputElement).click();
      const hidden = measure(app.exportSvg(), 'g.svg-networks');
      (q('#opt-networks') as HTMLInputElement).click();
      const has = (m: { labels: string[] }, name: string): boolean => m.labels.indexOf(name) >= 0;
      check(
        'the Networks box lists only the networks of the exported view (loopback network: logical only; port networks: physical)',
        p.ok && l.ok && has(p, 'Core link') && has(p, 'Management') && !has(p, 'Router loopbacks') && has(l, 'Router loopbacks') && has(l, 'Core link') && p.labels.some((x) => /^2 of 3 in the model/.test(x)),
        p.labels.join(' | ') + ' // ' + l.labels.join(' | '),
      );
      check(
        'with network nodes switched off, the logical list holds only what the drawn relations and loopbacks use',
        hidden.ok && has(hidden, 'Router loopbacks') && !has(hidden, 'Core link') && !has(hidden, 'Management'),
        hidden.labels.join(' | '),
      );
      app.loadExampleNamed('minimal.yaml');
      const none = measure(app.exportSvg(), 'g.svg-networks');
      check('a view without relevant networks says so in the box (clear empty state)', none.ok && none.labels[0] === 'Networks — logical view' && none.labels.some((x) => /The model defines no networks\./.test(x)), none.labels.join(' | '));
      app.loadExampleNamed('metro-ring.yaml');
      click('[data-view-btn="logical"]');
    }
    check('the diagram on screen has no legend drawn into it (export only)', !q('#canvas .svg-legend'));
    app.loadExampleNamed('enterprise-wan.yaml');
    click('[data-view-btn="logical"]');
  }
  click('[data-view-btn="physical"]');
  app.select('relation:gre-muc');
  check('selecting GRE tunnel highlights its physical path (3 cables)', count('.cable.hl') === 3, String(count('.cable.hl')));
  app.select(null);

  // ------------------------------------ device filter: Devices, Labels, Groups / Locations, Networks
  {
    if (app.mdoc) app.mdoc.markSaved();
    app.loadExampleNamed('enterprise-wan.yaml');
    click('[data-view-btn="physical"]');
    const s = (): NonNullable<typeof app.session> => app.session!;
    const md = (): ModelDoc => app.mdoc as ModelDoc;
    const hint = q('#filter-hint') as HTMLElement;
    const btn = q('#devices-btn') as HTMLButtonElement;
    // (these controls are in the header's row at level 0; at a narrower window they are in the Filters popover)
    app.pinToolbarLevel(0);
    const right = (Array.prototype.map.call(doc.querySelectorAll('#view-filters > .devices-wrap, #view-filters > .types-wrap, #view-filters > label.opt:not([hidden])'), (e: Element) => (e.textContent || '').replace(/\s+/g, ' ').trim()) as string[]);
    const vis = (sel: string): boolean => !!q(sel) && (q(sel) as HTMLElement).offsetParent !== null;
    check(
      'top-right diagram controls: Devices (all selected), Device types (all), Labels, Groups / Locations, in both views; Networks, Routes and Automatic connections only in the logical view; no Underlay, Endpoints or Servers switches',
      /^Devices: all \(16\)/.test(right[0] || '') && /^Device types: All/.test(right[1] || '') && right[2] === 'Labels' && right[3] === 'Groups / Locations' && right[4] === 'Networks' && right[5] === 'Routes' && right[6] === 'Automatic connections' && right.length === 7 && !vis('#opt-auto') && (q('#opt-auto') as HTMLInputElement).checked && !q('#opt-underlay') &&
        (q('#opt-labels') as HTMLInputElement).checked && (q('#opt-groups') as HTMLInputElement).checked && vis('#opt-groups') && !vis('#opt-networks') && !vis('#opt-routes') && (q('#opt-routes') as HTMLInputElement).checked && !btn.disabled && hint.hidden && !s().isFiltered() &&
        !q('#opt-type-endpoint') && !q('#opt-type-server') && vis('#types-btn') && !(q('#types-btn') as HTMLButtonElement).disabled,
      right.join(' | '),
    );
    app.pinToolbarLevel(null);
    const fullPhys = JSON.stringify(Array.from(s().positionsFor('physical')));
    const yaml = app.exportText();
    const undo = md().canUndo();
    btn.click();
    await tick();
    const boxes = (): HTMLInputElement[] => Array.prototype.slice.call(doc.querySelectorAll('#devices-list input[type="checkbox"]'));
    check('the Devices panel lists every device, all selected, with Select all and Clear', !(q('#devices-panel') as HTMLElement).hidden && boxes().length === 16 && boxes().every((b) => b.checked) && btn.getAttribute('aria-expanded') === 'true' && !!q('#devices-all') && !!q('#devices-none'));
    const keep = ['hq-rtr1', 'hq-rtr2', 'hq-fw', 'hq-core1', 'isp1-pe', 'inet'];
    for (const b of boxes()) {
      if (keep.indexOf(b.getAttribute('data-device') || '') >= 0) continue;
      b.checked = false;
      b.dispatchEvent(new Event('change', { bubbles: true }));
    }
    await tick();
    const shownDevices = (): string[] => (Array.prototype.map.call(doc.querySelectorAll('#viewport g.device'), (e: Element) => (e.getAttribute('data-ref') || '').slice(7)) as string[]).sort();
    check(
      'deselecting devices shows a filtered physical view of the 6 selected devices, with the temporary-positions hint and the count on the button',
      shownDevices().join() === keep.slice().sort().join() && !hint.hidden && (hint.textContent || '').indexOf('Filtered-view positions are temporary and are not saved in YAML.') >= 0 && hint.getAttribute('role') === 'status' &&
        /Devices: 6 of 16/.test(btn.textContent || '') && btn.classList.contains('filtered') && /showing 6 of 16 devices/.test(q('#status')!.textContent || '') &&
        !q('#viewport [data-ref="link:l-hq-isp2"]') && !!q('#viewport [data-ref="link:l-rtr1-fw"]') && !q('#viewport [data-ref="group:branch-muc"]') && !!q('#viewport [data-ref="group:hq-core"]'),
      shownDevices().join(),
    );
    check('the hint is outside the diagram (never part of an export)', !q('#canvas #filter-hint') && !/not saved in YAML/.test(app.exportSvg()));
    (q('#devices-find') as HTMLInputElement).value = 'hq-';
    q('#devices-find')!.dispatchEvent(new Event('input', { bubbles: true }));
    const rows = (Array.prototype.filter.call(doc.querySelectorAll('#devices-list label'), (l: HTMLElement) => !l.hidden) as HTMLElement[]).length;
    (q('#devices-panel') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    check('the panel filters its list without changing the selection, and Esc closes it', rows === 7 && (q('#devices-panel') as HTMLElement).hidden && doc.activeElement === btn && s().selectedDevices().size === 6, String(rows));
    // a move in the filtered view is temporary
    check('the filtered view starts auto-arranged (Default) for its devices; the Auto-arrange group says so', status('physical') === 'auto' && (q('#arrange-group') as HTMLElement).getAttribute('data-filtered') === 'true' && /^The filtered physical view is arranged with Default/.test(shown().desc) && shown().title === shown().desc && arrangeLook() === 'done', shown().desc + ' ' + arrangeLook());
    {
      const el2 = q('#viewport g.device[data-ref="device:hq-fw"] .dev-box') as unknown as SVGGraphicsElement;
      const rr = el2.getBoundingClientRect();
      const x = rr.left + rr.width / 2;
      const y = rr.top + rr.height / 2;
      el2.dispatchEvent(pe('pointerdown', x, y));
      svg.dispatchEvent(pe('pointermove', x + 80, y + 40));
      svg.dispatchEvent(pe('pointermove', x + 160, y + 80));
      svg.dispatchEvent(pe('pointerup', x + 160, y + 80));
    }
    const moved = JSON.stringify(s().positionsFor('physical').get('hq-fw'));
    check(
      'dragging in a filtered view moves the device for now only: no undo step, no stored position, the YAML unchanged; the status says "moved"',
      app.exportText() === yaml && md().canUndo() === undo && !md().hasStoredLayout('physical') && status('physical') === 'manual' && /temporarily moved/.test(shown().desc) && !md().dirty,
      `${moved} ${md().canUndo()} ${status('physical')}`,
    );
    click('[data-view-btn="logical"]');
    await tick();
    const logShown = shownDevices();
    check(
      'switching views: the logical view of the same devices, auto-arranged on its own (no move leaks), relations only among them',
      status('logical') === 'auto' && logShown.every((d) => keep.indexOf(d) >= 0) && logShown.indexOf('hq-rtr1') >= 0 && !q('#viewport [data-ref="relation:gre-muc"]') && !!q('#viewport [data-ref="relation:ibgp-hq"]') && (vis('#opt-networks') || !!q('#more-filters #opt-networks')),
      logShown.join(),
    );
    click('[data-view-btn="physical"]');
    check('back in the physical view, its temporary move is still there', JSON.stringify(s().positionsFor('physical').get('hq-fw')) === moved && status('physical') === 'manual');
    // Groups / Locations hides frames, never devices
    (q('#opt-groups') as HTMLInputElement).click();
    const hiddenFrames = count('g.group');
    const devsNoFrames = shownDevices().join();
    (q('#opt-groups') as HTMLInputElement).click();
    check('Groups / Locations off hides the frames and keeps every device in place; on brings them back', hiddenFrames === 0 && devsNoFrames === keep.slice().sort().join() && count('g.group') >= 3 && JSON.stringify(s().positionsFor('physical').get('hq-fw')) === moved);
    // Auto-arrange in a filtered view: the subset only, temporary, no confirmation needed
    click('#btn-arrange-default');
    await tick(10);
    check('Auto-arrange in a filtered view re-arranges the shown devices only, temporarily: no dialog, YAML and undo unchanged', !q('#modal[open]') && status('physical') === 'auto' && app.exportText() === yaml && md().canUndo() === undo, status('physical'));
    // Select all: the complete diagram with its saved positions, unchanged
    btn.click();
    click('#devices-all');
    await tick();
    check(
      'Select all restores the complete diagram exactly as it was, hides the hint and gives Auto-arrange its normal meaning back',
      !s().isFiltered() && hint.hidden && JSON.stringify(Array.from(s().positionsFor('physical'))) === fullPhys && count('g.device') === 16 && /Devices: all \(16\)/.test(btn.textContent || '') && (q('#arrange-group') as HTMLElement).getAttribute('data-filtered') === null && /^The physical view is arranged with Default/.test(shown().desc) && app.exportText() === yaml,
    );
    (q('#devices-panel') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  }

  // ------------------------------------ selection context in the element lists
  {
    const olItems = (): HTMLButtonElement[] => Array.from(doc.querySelectorAll('#outline-body .ol-item[data-ref]')) as HTMLButtonElement[];
    const total = olItems().length;
    const olBtn = (ref: string): HTMLButtonElement | null => doc.querySelector(`#outline-body .ol-item[data-ref="${ref}"]`) as HTMLButtonElement | null;
    // outline and diagram agree with the model-derived context; nothing hidden, reordered or disabled
    // reachable from the keyboard: its section's one Tab stop, or a row of that section's roving group (the arrows reach it: A11Y-4)
    const keyboardReachable = (b: HTMLButtonElement): boolean => {
      const sec = b.closest('[data-section]');
      return b.tabIndex === 0 || (b.tabIndex === -1 && !!sec && Array.from(sec.querySelectorAll('.ol-toggle, .ol-item')).some((e) => (e as HTMLElement).tabIndex === 0));
    };
    const ctxOk = (ref: string): [boolean, string] => {
      const s = app.session!;
      const ctx = selectionContext(s.model, ref);
      const keep = relatedRefs(s.model, ref);
      const bad: string[] = [];
      if (!ctx || s.state.selected !== (ref.indexOf('hub:') === 0 ? 'relation:' + ref.slice(4) : ref)) bad.push('session selection ' + s.state.selected);
      const items = olItems();
      if (items.length !== total) bad.push(`entries ${items.length}/${total}`);
      for (const b of items) {
        const r = b.getAttribute('data-ref') as string;
        const want = contextState(ctx, r);
        if (b.getAttribute('data-ctx') !== want) bad.push(`${r}: ${b.getAttribute('data-ctx')} ≠ ${want}`);
        if (b.disabled || !keyboardReachable(b) || b.hidden || doc.defaultView!.getComputedStyle(b).display === 'none' || doc.defaultView!.getComputedStyle(b).visibility !== 'visible') bad.push(r + ' not usable');
      }
      if (doc.querySelectorAll('#outline-body .ctx-selected').length !== 1) bad.push('not exactly one selected entry');
      const hint = q('#outline-body .ol-ctx-hint');
      if (!hint || hint.getAttribute('data-related') !== String(ctx ? ctx.related.size : -1)) bad.push('hint');
      // the hint names what the marks mean and nothing else (no "others dimmed"); the dimming itself is still there
      else if ((hint.textContent || '').trim() !== `▸ selected · • related (${ctx ? ctx.related.size : 0})`) bad.push('hint text "' + hint.textContent + '"');
      if (items.some((b) => b.getAttribute('data-ctx') === 'unrelated') && !q('#outline-body .ol-item.ctx-unrelated')) bad.push('unrelated entries are not dimmed');
      // the diagram highlights (at least) the list context, and nothing outside relatedRefs
      const drawn = Array.from(doc.querySelectorAll('#viewport [data-ref]'));
      for (const e of drawn) {
        const r = e.getAttribute('data-ref') as string;
        if (e.classList.contains('hl') !== keep.has(r)) bad.push('diagram ' + r);
        if (ctx && (r === ctx.selected || ctx.related.has(r)) && !e.classList.contains('hl')) bad.push('diagram misses ' + r);
      }
      return [!bad.length, bad.slice(0, 6).join('; ')];
    };
    const stateOf = (ref: string): string | null => (olBtn(ref) ? olBtn(ref)!.getAttribute('data-ctx') : 'missing');
    const clickDevice = (ref: string): void => {
      const box = q(`#viewport g.device[data-ref="${ref}"] .dev-box`) as unknown as SVGGraphicsElement;
      const b = box.getBoundingClientRect();
      box.dispatchEvent(pe('pointerdown', b.left + b.width / 2, b.top + b.height / 2));
      svg.dispatchEvent(pe('pointerup', b.left + b.width / 2, b.top + b.height / 2));
    };

    check('no selection: list entries at normal prominence', olItems().every((b) => !b.hasAttribute('data-ctx')) && !(q('#outline-body .ol-ctx-hint') || { textContent: '' }).textContent);
    /**
     * where every row and its label is, and how wide the menu is: must not change with the selection
     * (on a touch screen the selected row shows its quick actions at its end, which may only shorten its label)
     */
    const geo = (): string => {
      const ol = q('#outline') as HTMLElement;
      const rows = olItems().map((b) => {
        const r = (b.closest('.ol-row') as HTMLElement).getBoundingClientRect();
        const l = (b.querySelector('.ol-label') as HTMLElement).getBoundingClientRect();
        return `${b.getAttribute('data-ref')}@${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)}/${Math.round(l.left)}`;
      });
      return rows.join(';') + `|${ol.clientWidth}|${ol.scrollWidth}|${ol.offsetWidth}`;
    };
    const firstDiff = (a: string, b: string): string => {
      const x = a.split(';');
      const y = b.split(';');
      for (let i = 0; i < Math.max(x.length, y.length); i++) if (x[i] !== y[i]) return `${x[i]} → ${y[i]}`;
      return '';
    };
    const geo0 = geo();
    clickDevice('device:muc-sw');
    const geoSel = geo();
    let [ok, why] = ctxOk('device:muc-sw');
    check('diagram click on muc-sw: lists and diagram show the same selection context', ok, why);
    check(
      '… muc-sw selected; its cables and group directly related; the neighbour router (only via a cable) and others dimmed',
      stateOf('device:muc-sw') === 'selected' && stateOf('link:l-muc-sw') === 'related' && stateOf('link:l-muc-ap') === 'related' && stateOf('group:branch-muc') === 'related' &&
        stateOf('device:muc-rtr') === 'unrelated' && stateOf('device:hq-fw') === 'unrelated' && stateOf('relation:ospf-muc') === 'unrelated',
    );
    const selEl = olBtn('device:muc-sw')!;
    const relEl = olBtn('link:l-muc-sw')!;
    const unEl = olBtn('device:hq-fw')!;
    const view = doc.defaultView!;
    check(
      'states differ without colour: marker / bar / weight, and text for screen readers',
      selEl.getAttribute('aria-current') === 'true' && !!selEl.querySelector('.ctx-mark.sel') && view.getComputedStyle(selEl).fontWeight === '600' && view.getComputedStyle(selEl).boxShadow !== 'none' &&
        !!relEl.querySelector('.ctx-mark.rel') && !unEl.querySelector('.ctx-mark.sel, .ctx-mark.rel') && !(unEl.querySelector('.ctx-mark') as HTMLElement).textContent &&
        /\(selected\)/.test(selEl.textContent || '') && /\(directly related\)/.test(relEl.textContent || '') && /\(not related\)/.test(unEl.textContent || ''),
    );
    check('dimmed entries stay readable (not transparent, not hidden)', view.getComputedStyle(unEl).opacity === '1' && view.getComputedStyle(unEl).visibility === 'visible');
    unEl.focus();
    const focused = doc.activeElement === unEl;
    unEl.click();
    [ok, why] = ctxOk('device:hq-fw');
    check('an unrelated entry is focusable and selectable; the context moves to it', focused && ok && stateOf('device:hq-fw') === 'selected' && stateOf('device:muc-sw') === 'unrelated', why);
    const geoSwitch = geo();
    doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    const geoClear = geo();
    check(
      'the left menu does not move when selecting, switching or clearing: same width, every entry and its label in the same place; the selection hint has its own fixed row',
      geoSel === geo0 && geoSwitch === geo0 && geoClear === geo0 && !!q('#outline-body .ol-tools .ol-ctx-hint'),
      firstDiff(geo0, geoSel) || firstDiff(geo0, geoSwitch) || firstDiff(geo0, geoClear),
    );

    const fromOutline: Array<[string, () => boolean]> = [
      ['link:l-muc-sw', () => stateOf('device:muc-sw') === 'related' && stateOf('device:muc-rtr') === 'related' && stateOf('link:l-muc-ap') === 'unrelated'],
      ['network:net-transit', () => stateOf('device:hq-rtr1') === 'related' && stateOf('relation:ospf-hq-area0') === 'related' && stateOf('device:muc-rtr') === 'unrelated'],
      // carried over IPsec directly; the cables IPsec rides on are only indirect (the diagram still shows that path)
      ['relation:gre-muc', () => stateOf('relation:ipsec-muc') === 'related' && stateOf('relation:ospf-muc') === 'related' && stateOf('link:l-muc-inet') === 'unrelated' && count('.cable.hl') === 3],
      ['group:hq-core', () => stateOf('device:hq-core1') === 'related' && stateOf('group:hq') === 'related' && stateOf('group:hq-edge') === 'unrelated' && stateOf('device:hq-rtr1') === 'unrelated'],
      ['protocol:macsec', () => stateOf('relation:macsec-peer') === 'related' && stateOf('device:hq-core1') === 'unrelated' && count('g.rel.proto-macsec.hl') + count('.hl') > 0],
      ['device:muc-sw', () => stateOf('link:l-muc-sw') === 'related'],
    ];
    for (const [ref, extra] of fromOutline) {
      olBtn(ref)!.click();
      [ok, why] = ctxOk(ref);
      check(`selecting ${ref.split(':')[0]} ${ref.split(':')[1]} from the list: direct relations related, indirect ones dimmed`, ok && extra(), why);
    }
    app.select('relation:gre-muc');
    click('[data-view-btn="logical"]');
    [ok, why] = ctxOk('relation:gre-muc');
    check('switching to the logical view keeps lists and diagram consistent (no stale highlighting)', ok, why);
    app.showTab('relations');
    const li = (r: string): string => {
      const b = q(`#side-body .rel-list button.ref[data-goto="${r}"]`);
      return b && b.parentElement ? b.parentElement.className : 'missing';
    };
    check('right-hand Relations list shows the same context', li('relation:gre-muc') === 'ctx-selected' && li('relation:ipsec-muc') === 'ctx-related' && li('relation:syslog-fw') === 'ctx-unrelated', [li('relation:gre-muc'), li('relation:ipsec-muc'), li('relation:syslog-fw')].join(' '));
    (q('#side-body .rel-list button.ref[data-goto="relation:ospf-muc"]') as HTMLButtonElement).click();
    [ok, why] = ctxOk('relation:ospf-muc');
    check('selecting in the right-hand list updates the left list and the diagram', ok && stateOf('relation:ospf-muc') === 'selected' && stateOf('relation:gre-muc') === 'related', why);
    click('[data-view-btn="physical"]');
    [ok, why] = ctxOk('relation:ospf-muc');
    check('… and switching back to the physical view as well', ok, why);
    app.select('iface:muc-rtr:wan0');
    [ok, why] = ctxOk('iface:muc-rtr:wan0');
    check('selecting a port marks its device; its cable and relations are related', ok && stateOf('device:muc-rtr') === 'selected' && stateOf('link:l-muc-inet') === 'related' && stateOf('relation:ipsec-muc') === 'related' && stateOf('link:l-muc-sw') === 'unrelated', why);
    doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    check(
      'clearing the selection returns every entry to normal prominence',
      app.session!.state.selected === null && olItems().every((b) => !b.hasAttribute('data-ctx')) && !(q('#outline-body .ol-ctx-hint') || { textContent: '' }).textContent && count('.dim') === 0 && count('.hl') === 0,
    );
  }
  {
    // several devices: Shift+click adds, the Edit tab's card, dragging one moves all in one undo step
    app.fit();
    const ps = (type: string, x: number, y: number, shiftKey = false): PointerEvent =>
      new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 8, button: 0, isPrimary: true, shiftKey });
    const at = (id: string): { el: Element; x: number; y: number } | null => {
      const el = q(`#viewport .node[data-ref="device:${id}"] > rect.dev-box`);
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { el, x: b.left + b.width / 2, y: b.top + 6 };
    };
    const ids = ['hq-fw', 'hq-rtr1', 'muc-rtr'];
    const pts = ids.map(at);
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (!p) continue;
      p.el.dispatchEvent(ps('pointerdown', p.x, p.y, i > 0));
      svg.dispatchEvent(ps('pointerup', p.x, p.y, i > 0));
    }
    const st = app.session!.state;
    const title = q('#side-body .inspector h3');
    check(
      'Shift+click selects several devices: each marked selected, the last one primary, and the Edit tab says how many with a link to each',
      st.multi.join(' ') === ids.map((i) => 'device:' + i).join(' ') && st.selected === 'device:muc-rtr' && count('.node.selected') === 3 && !!title && title.textContent === '3 objects selected' && doc.querySelectorAll('#side-body .multi-list button.ref[data-goto]').length === 3,
      `${st.multi.join(' ')} | ${st.selected} | ${count('.node.selected')} marked | ${title ? title.textContent : 'no card'} | ${doc.querySelectorAll('#side-body .multi-list button.ref[data-goto]').length} links`,
    );
    const dm = app.mdoc as ModelDoc;
    const before = new Map(app.session!.positionsFor('physical'));
    const serial = dm.undoTop();
    const p0 = pts[0]!;
    p0.el.dispatchEvent(ps('pointerdown', p0.x, p0.y));
    svg.dispatchEvent(ps('pointermove', p0.x + 40, p0.y + 20));
    svg.dispatchEvent(ps('pointermove', p0.x + 80, p0.y + 40));
    svg.dispatchEvent(ps('pointerup', p0.x + 80, p0.y + 40));
    const after = app.session!.positionsFor('physical');
    const d = (id: string): string => {
      const a = before.get(id);
      const b = after.get(id);
      return a && b ? `${b.x - a.x},${b.y - a.y}` : 'none';
    };
    check(
      'dragging one of them moves all three by the same offset, as one undo step ("Move 3 devices")',
      d('hq-fw') !== '0,0' && d('hq-fw') === d('hq-rtr1') && d('hq-fw') === d('muc-rtr') && dm.canUndo() === 'Move 3 devices' && app.session!.state.multi.length === 3,
      ids.map(d).join(' ') + ' ' + dm.canUndo(),
    );
    app.undo();
    const back = app.session!.positionsFor('physical');
    check('one Ctrl+Z puts all three back', dm.undoTop() === serial && ids.every((id) => JSON.stringify(back.get(id)) === JSON.stringify(before.get(id))));
    doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    check('Esc ends the selection of several', app.session!.state.multi.length === 0 && app.session!.state.selected === null && count('.node.selected') === 0);
  }
  // seen from far away: the names and icons only, as large as the boxes allow; an export has every text
  {
    app.loadExampleNamed('enterprise-wan.yaml');
    app.setView('physical');
    const zoomTo = (k: number): void => app.zoomBy(k / (parseInt(q('#zoom-level')!.textContent || '100', 10) / 100));
    zoomTo(0.3);
    await tick();
    const names = Array.from(doc.querySelectorAll('#viewport .node.device .far-text')) as SVGTextElement[];
    const inBox = Array.from(doc.querySelectorAll('#viewport .node.device')).every((n) => {
      const b = n.querySelector('.dev-box')!.getBoundingClientRect();
      return Array.from(n.querySelectorAll('.far-text')).every((t) => t.getBoundingClientRect().left >= b.left - 1.5 && t.getBoundingClientRect().right <= b.right + 1.5);
    });
    const hidden = doc.defaultView!.getComputedStyle(q('#viewport .node.device .dev-sub') as Element).visibility;
    const size = Math.min(...names.map((t) => t.getBoundingClientRect().height));
    const sizes = names.map((t) => Number(t.getAttribute('font-size')));
    check('… and all names are about the same size', sizes.length > 0 && Math.max(...sizes) <= Math.min(...sizes) * 1.25, sizes.join(' '));
    const svg = app.exportSvg();
    check('zoomed out to 30 %: every device box shows its name larger, inside the box; what could not be read is hidden', count('.node.device .far-name') === app.session!.model.devices.length && inBox && hidden === 'hidden' && size > 7, `${names.length} ${inBox} ${hidden} ${size}`);
    check('… an export made then has every text and none of the enlarged names', svg.indexOf('far-') < 0 && !/visibility:\s*hidden/.test(svg) && /dev-sub/.test(svg));
    app.loadExampleNamed('interconnects.yaml');
    app.setView('physical');
    zoomTo(0.4);
    await tick();
    const bars = Array.from(doc.querySelectorAll('#viewport .node.interconnect')) as Element[];
    check('… and a bus’s bar shows its name too, inside the bar', bars.length >= 3 && bars.every((n) => {
      const b = n.querySelector('.ic-bar')!.getBoundingClientRect();
      const t = n.querySelector('.far-text');
      const r = t && t.getBoundingClientRect();
      return !!r && !!t!.textContent && r.left >= b.left - 1.5 && r.right <= b.right + 1.5 && r.top >= b.top - 1.5 && r.bottom <= b.bottom + 1.5;
    }), bars.map((n) => (n.querySelector('.far-text') || n).textContent).join(' | '));
    app.loadExampleNamed('operations-center.yaml');
    app.setView('physical');
    zoomTo(0.4);
    await tick();
    const uplink = q('#viewport .vwire-uplink[data-ref="iface:cl-host:eth0"]') as SVGPathElement | null;
    const wireDash = (uplink && uplink.getAttribute('stroke-dasharray')) || '';
    check('… a host\'s uplink is interrupted where the host\'s name stands on it, but not in an export', /^[\d.]+ [\d.]+ [\d.]+ 0$/.test(wireDash) && !/<path[^>]*vwire[^>]*stroke-dasharray/.test(app.exportSvg()), wireDash);
    app.loadExampleNamed('enterprise-wan.yaml');
    app.setView('physical');
    zoomTo(1);
    await tick();
    check('zoomed in to 100 % the boxes show everything again', count('.far-name') === 0 && doc.defaultView!.getComputedStyle(q('#viewport .node.device .dev-sub') as Element).visibility === 'visible');
    app.fit();
  }
}
