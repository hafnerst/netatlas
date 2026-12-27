// Self-test section "dns-and-help" (src/app/selftest.ts runs it; "#selftest=dns-and-help" runs it alone).
import { type SelfTestContext, tick } from './context';

export async function dnsAndHelp(ctx: SelfTestContext): Promise<void> {
  const { app, doc, click, drawnProblems, check, q, textsOf, STRATS, arrangeBtn, shown } = ctx;
  // ------------- DNS names (logical view), help texts, Details = Edit header, toolbar filters, file name, Find menu
  {
    if (app.mdoc) app.mdoc.markSaved();
    const view = doc.defaultView as Window;
    const rect = (e: Element): DOMRect => e.getBoundingClientRect();
    // setup: every section of the Objects list open (in a full run the toolbar section leaves it so)
    app.setOutlineFolded([]);
    app.loadExampleNamed('enterprise-wan.yaml');
    click('[data-view-btn="logical"]');
    await tick();
    const m = app.session!.model;
    const chips = (): string[] => (Array.prototype.map.call(doc.querySelectorAll('#viewport g.dns-chip'), (g: Element) => (Array.prototype.map.call(g.querySelectorAll('text'), (t: Element) => t.textContent || '') as string[]).join('')) as string[]).sort();
    const drawnDevices = new Set(Array.prototype.map.call(doc.querySelectorAll('#viewport g.device'), (e: Element) => (e.getAttribute('data-ref') || '').slice(7)) as string[]);
    const expected = Array.from(new Set(m.devices.filter((d) => drawnDevices.has(d.id)).reduce((a: string[], d) => a.concat(d.dnsNames.map((x) => x.name)), []))).sort();
    const problemsNow = drawnProblems();
    check(
      'logical view: each configured DNS name once under its device (a name of two interfaces is not repeated), in its own dashed chip, readable and inside it; the physical view shows none',
      expected.length >= 3 && chips().join() === expected.join() && problemsNow.length === 0 && !!q('#viewport g.dns-chip[data-ref="device:hq-rtr1"]'),
      `${chips().join()} vs ${expected.join()} ${problemsNow.slice(0, 3).join('; ')}`,
    );
    const svgText = app.exportSvg();
    const png = await app.exportPng();
    check(
      'the logical SVG and PNG exports carry the DNS names, and the legend names them as configured (not looked up)',
      expected.every((n) => svgText.indexOf(`data-dns="${n}"`) >= 0) && /DNS name \(as configured, not looked up\)/.test(svgText) && png.width > 0,
    );
    (q('#opt-labels') as HTMLInputElement).click();
    await tick();
    const svgNoLabels = app.exportSvg();
    check('Labels off hides the DNS names, on screen and in the export with its legend entry', chips().length === 0 && svgNoLabels.indexOf('data-dns=') < 0 && !/DNS name \(as configured/.test(svgNoLabels));
    (q('#opt-labels') as HTMLInputElement).click();
    app.setDevices(m.devices.map((d) => d.id).filter((id) => id !== 'hq-rtr1'));
    await tick();
    check('a device left out by the Devices filter takes its DNS names with it', chips().indexOf('hq-rtr1.acme.example') < 0 && chips().indexOf('syslog.acme.example') >= 0 === drawnDevices.has('hq-log'), chips().join());
    app.setDevices(m.devices.map((d) => d.id));
    click('[data-view-btn="physical"]');
    await tick();
    check('… and the physical view draws no DNS names', chips().length === 0);

    // short help: no routine explanation longer than a line or two
    app.select('device:hq-rtr1');
    click('[data-tab="edit"]');
    await tick();
    const helps = Array.prototype.map.call(doc.querySelectorAll('#side-body .help, #side-body .muted.small:not(.used-by)'), (e: Element) => (e.textContent || '').trim()) as string[];
    const long = helps.filter((t) => t.length > 90);
    const labelField = Array.prototype.find.call(doc.querySelectorAll('#side-body .field'), (f: Element) => ((f.querySelector(':scope > label') || { textContent: '' }).textContent || '') === 'Label') as HTMLElement | undefined;
    check(
      'editor help is short: no hint over 90 characters in a device form; the label hint is just that line breaks are kept',
      helps.length > 3 && long.length === 0 && !!labelField && ((labelField.querySelector('.help') || { textContent: '' }).textContent || '') === 'Line breaks are kept.',
      long.join(' | '),
    );
    click('[data-tab="legend"]');
    await tick();
    const legendNotes = Array.prototype.map.call(doc.querySelectorAll('#side-body p'), (e: Element) => (e.textContent || '').trim()) as string[];
    check(
      'the physical legend shows ports and network differences as symbols, not as a paragraph',
      legendNotes.every((t) => t.length <= 90) && !legendNotes.some((t) => /Small squares are ports/.test(t)) && /Port \(label: interface name\)/.test(q('#side-body')!.textContent || ''),
      legendNotes.join(' | '),
    );

    // Details and Edit: one header design, the same identity and problem state; the id is in the header, not a first row
    const headOf = (): { kind: string; name: string; id: string; state: string; text: string } => {
      const h = q('#side-body .insp-head') as HTMLElement;
      const t = (sel: string): string => ((h && h.querySelector(sel)) || { textContent: '' }).textContent || '';
      return { kind: t('.badge'), name: t('.ih-name'), id: t('.ih-id'), state: h ? (h.querySelector('.ih-status') as HTMLElement).getAttribute('data-state') || '' : '', text: t('.ih-status') };
    };
    const sameHeads = async (ref: string): Promise<[boolean, string]> => {
      app.select(ref);
      click('[data-tab="edit"]');
      await tick();
      const e = headOf();
      click('[data-tab="details"]');
      await tick();
      const d = headOf();
      const firstRow = ((q('#side-body table.kv th') || { textContent: '' }).textContent || '').trim();
      return [JSON.stringify(e) === JSON.stringify(d) && !!d.kind && !!d.name && d.state !== '' && firstRow !== 'id', `${JSON.stringify(e)} / ${JSON.stringify(d)} first row "${firstRow}"`];
    };
    for (const ref of ['device:hq-log', 'link:l-rtr1-fw', 'relation:gre-muc', 'network:net-transit']) {
      const [ok, why] = await sameHeads(ref);
      check(`Details and Edit show the same header for ${ref}: kind, name, ID beside it, problem state; Details no longer starts with an "id" row`, ok, why);
    }
    const idEl = q('#side-body .insp-head .ih-id') as HTMLElement;
    check('the ID in the header is plain text that can be selected and copied on its own', !!idEl && idEl.textContent === 'net-transit' && view.getComputedStyle(idEl).userSelect !== 'none');
    const broken = app.loadText('netatlas: 1\ndevices:\n  - id: r1\n    group: nowhere\n  - id: r2\n', 'broken.yaml', 'file');
    const [okBroken, whyBroken] = await sameHeads('device:r1');
    check('an object with an error: the same "1 error" state in Details and Edit', broken.ok && okBroken && headOf().state === 'error' && /1 error/.test(headOf().text), whyBroken);

    // the bottom bar: the file name as a badge at its start; a long one is shortened and never widens the page
    const LONGNAME = 'acme-'.repeat(30) + 'network.yaml';
    app.loadText('netatlas: 1\ntitle: Long name\ndevices:\n  - id: a\n', LONGNAME, 'file');
    await tick();
    const badge = q('#status .fname') as HTMLElement;
    const bar = rect(q('#status') as HTMLElement);
    check(
      'status bar: the file name is a badge at the start (full name and how it is saved as tooltip); a long name is cut with "…" inside the bar, the rest of the status follows on the same line, the page does not scroll',
      !!badge && badge === (q('#status') as HTMLElement).firstElementChild && badge.title.indexOf(LONGNAME + ': ') === 0 && /not linked to a file/.test(badge.title) &&
        (q('#status .fname-text') as HTMLElement).scrollWidth > (q('#status .fname-text') as HTMLElement).clientWidth && view.getComputedStyle(q('#status .fname-text') as HTMLElement).textOverflow === 'ellipsis' &&
        rect(badge).right <= bar.right && /1 device\b/.test(q('#status .status-rest')!.textContent || '') && Math.abs(rect(q('#status .status-rest') as HTMLElement).top - rect(badge).top) < 6 &&
        doc.documentElement.scrollWidth <= doc.documentElement.clientWidth,
    );

    // the toolbar filters: one row; in a narrow toolbar the lower-priority ones go into "Filters", which says what is off
    app.loadExampleNamed('enterprise-wan.yaml');
    click('[data-view-btn="logical"]');
    await tick();
    // (the Filters row exists at the header's level 0; at a narrower window the group lives in the Filters popover)
    app.pinToolbarLevel(0);
    const top = q('header.topbar') as HTMLElement;
    const more = q('#more-filters-btn') as HTMLButtonElement;
    const group = q('#view-filters') as HTMLElement;
    const inline = (): string[] => (Array.prototype.map.call(group.querySelectorAll(':scope > label.opt'), (e: Element) => (e.textContent || '').trim()) as string[]);
    const oneRow = (): boolean => {
      const parts = (Array.prototype.slice.call(group.children) as HTMLElement[]).filter((e) => e.offsetWidth > 0);
      const mid = parts.map((e) => rect(e).top + rect(e).height / 2);
      return mid.every((y) => Math.abs(y - mid[0]) < 2.5);
    };
    const ORDER = ['Labels', 'Groups / Locations', 'Networks', 'Routes'];
    const wideInline = inline();
    check(
      'wide window: the filters on one row, by priority; whatever does not fit is in the Filters drop-down (none in a window wide enough)',
      wideInline.length >= 1 && wideInline.join() === ORDER.slice(0, wideInline.length).join() && more.hidden === (wideInline.length === ORDER.length) && oneRow(),
      wideInline.join(),
    );
    // (the header no longer wraps, so a narrow toolbar is made by giving the Filters slot no more than its minimum room, the narrowest it can get)
    const slot = q('#filters-slot') as HTMLElement;
    slot.style.maxWidth = '0px';
    app.layoutFilters();
    await tick();
    const narrowInline = inline();
    check(
      'narrow toolbar: the filters stay on one row; Devices and Device types stay; Routes, then Networks, … move into the Filters drop-down by priority',
      // the ones that stay inline are the highest-priority ones, in order (possibly none at this width)
      oneRow() && !more.hidden && narrowInline.length <= wideInline.length && narrowInline.join() === ORDER.slice(0, narrowInline.length).join() &&
        !!q('#more-filters #opt-routes') && !!q('#view-filters > .devices-wrap') && !!q('#view-filters > .types-wrap') && rect(group).right <= rect(top).right + 0.5 && doc.documentElement.scrollWidth <= doc.documentElement.clientWidth,
      narrowInline.join(),
    );
    more.focus();
    more.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    await tick();
    const firstInside = doc.activeElement as HTMLInputElement;
    const opened = !(q('#more-filters') as HTMLElement).hidden && more.getAttribute('aria-expanded') === 'true' && !!firstInside && (q('#more-filters') as HTMLElement).contains(firstInside);
    const servers = q('#opt-routes') as HTMLInputElement;
    servers.click();
    await tick();
    const offShown = /1 off/.test(more.textContent || '') && more.classList.contains('filtered') && /Routes/.test(more.getAttribute('aria-label') || '') && !app.session!.state.showRoutes;
    (q('#more-filters') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await tick();
    check(
      'the Filters drop-down works from the keyboard (arrow down opens it at its first switch, Esc closes it and returns to the button), and its button says that a filter inside is off',
      opened && offShown && (q('#more-filters') as HTMLElement).hidden && doc.activeElement === more,
      `${opened} ${more.textContent}`,
    );
    slot.style.maxWidth = '';
    app.layoutFilters();
    await tick();
    check(
      'back to a wide toolbar: the same filters are inline again, with their state kept (Routes still off, shown unchecked)',
      inline().join() === wideInline.join() && !servers.checked && (wideInline.length === ORDER.length ? more.hidden && servers.parentElement!.parentElement === group : !more.hidden && /1 off/.test(more.textContent || '')) && oneRow(),
      inline().join(),
    );
    servers.click();
    await tick();
    app.pinToolbarLevel(null);

    // the Find menu: Find in diagram… and Filter object list… live there (and nowhere else), with the menus' keyboard rules
    const viewBtn = q('#find-btn') as HTMLButtonElement;
    {
      // its name in both views: the visible text (which is also the button's accessible name), the tooltip and the menu's label;
      // the View group of Physical / Logical keeps its own name
      const names: string[] = [];
      for (const v of ['physical', 'logical']) {
        click(`[data-view-btn="${v}"]`);
        names.push([(viewBtn.textContent || '').replace('▾', '').trim(), viewBtn.getAttribute('aria-label') === null, viewBtn.title, (q('#find-menu') as HTMLElement).getAttribute('aria-label'), (q('#view-title') as HTMLElement).textContent].join('|'));
      }
      check(
        'the menu with Find in diagram… and Filter object list… is named "Find" in both views (text, accessible name, tooltip, the menu’s label); the Physical / Logical group is still "View"',
        names.every((n) => n === 'Find|true|Find: find in the diagram, filter the object list|Find|View'),
        names.join(' / '),
      );
    }
    click('#export-btn');
    (q('#export-menu') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    await tick();
    const viaArrow = !(q('#find-menu') as HTMLElement).hidden && viewBtn.getAttribute('aria-expanded') === 'true' && (q('#find-menu') as HTMLElement).contains(doc.activeElement);
    const entries = textsOf('#find-menu button');
    check(
      'Find menu next to Export: Find in diagram… (/), Filter object list…, Saved views…, Applications, VLANs and VRFs… and Command palette… (Ctrl+K), nothing that edits, reached with the arrow keys like File and Export; no search box in the toolbar, no filter box always in the outline',
      viaArrow && entries.join(' | ') === 'Find in diagram…/ | Filter object list… | Saved views… | Applications, VLANs and VRFs… | Command palette…Ctrl+K' && !q('header.topbar #search') && !q('header.topbar [data-t="outline-filter"]') &&
        /in the diagram/.test((q('#btn-find') as HTMLElement).title) && /object list/.test((q('#btn-outline-filter') as HTMLElement).title) && /diagram is not changed/.test((q('#btn-outline-filter') as HTMLElement).title),
      `${viaArrow} ${entries.join(' | ')}`,
    );
    click('#edit-btn');
    const edits = textsOf('#edit-menu button');
    check('Edit menu beside Undo and Redo: Profiles…, Coverage…, Compare devices…, Roles and users… and Keep all automatic connections…', !(q('#edit-menu') as HTMLElement).hidden && (q('#find-menu') as HTMLElement).hidden && edits.join(' | ') === 'Profiles… | Coverage… | Compare devices… | Roles and users… | Keep all automatic connections…', edits.join(' | '));
    click('#find-btn');
    (q('#find-menu') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    click('#find-btn');
    click('#btn-find');
    await tick();
    const s = q('#search') as HTMLInputElement;
    const findOpened = app.findOpen && doc.activeElement === s && (q('#find-menu') as HTMLElement).hidden;
    s.value = 'hq-fw';
    s.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    const hits = doc.querySelectorAll('#search-results [data-goto]').length;
    s.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await tick();
    const picked = app.session!.state.selected === 'device:hq-fw';
    s.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await tick();
    check('Find → Find in diagram… opens the Find bar with the cursor in it; typing lists matches, Enter selects the first, Esc closes the bar', findOpened && hits >= 1 && picked && !app.findOpen && s.value === '' && (q('#find-bar') as HTMLElement).getAttribute('aria-label') === 'Find in diagram', `${findOpened} ${hits} ${picked}`);
    (doc.activeElement as HTMLElement | null)?.blur?.();
    doc.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true }));
    await tick();
    check('"/" still opens Find', app.findOpen && doc.activeElement === s);
    app.closeFind();
    click('#find-btn');
    click('#btn-outline-filter');
    await tick();
    const of = q('#outline [data-t="outline-filter"]') as HTMLInputElement;
    const ofOpened = !!of && doc.activeElement === of && of.placeholder === 'Filter the object list…';
    const diagramBefore = new XMLSerializer().serializeToString(q('#viewport') as Element);
    of.value = 'muc';
    of.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    const listed = textsOf('#outline .ol-item .ol-label');
    const of2 = q('#outline [data-t="outline-filter"]') as HTMLInputElement;
    of2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await tick();
    check(
      'Find → Filter object list… shows the filter at the top of the outline with the cursor in it; it filters the list, not the diagram; Esc clears and removes it',
      ofOpened && new XMLSerializer().serializeToString(q('#viewport') as Element) === diagramBefore && listed.indexOf('muc-rtr') >= 0 && listed.indexOf('hq-rtr1') < 0 && !q('#outline [data-t="outline-filter"]') && textsOf('#outline .ol-item').length > listed.length,
      listed.join(' | '),
    );
    app.mdoc!.markSaved();
    // a filter switched off before closing: the start screen shows the defaults again
    (q('#opt-labels') as HTMLInputElement).click();
    const labelsOff = !(q('#opt-labels') as HTMLInputElement).checked && !app.session!.state.showLabels;
    app.closeModel();
    check('without a model both View entries are disabled, like Export', (q('#btn-find') as HTMLButtonElement).disabled && (q('#btn-outline-filter') as HTMLButtonElement).disabled && !app.openFind());
    {
      // the start screen: every diagram filter is greyed out and inert, inline or in the Filters drop-down, in either view
      const ids = ['opt-labels', 'opt-groups', 'opt-networks', 'opt-routes', 'opt-auto'];
      const boxes = ids.map((id) => q('#' + id) as HTMLInputElement);
      const devBtn = q('#devices-btn') as HTMLButtonElement;
      const moreBtn = q('#more-filters-btn') as HTMLButtonElement;
      const typesBtn = q('#types-btn') as HTMLButtonElement;
      const allOff = (): boolean => boxes.every((b) => b.disabled && b.checked) && devBtn.disabled && typesBtn.disabled && moreBtn.disabled;
      const wide = allOff() && doc.body.getAttribute('data-state') === 'empty';
      // greyed out: in the inactive text colour (--disabled-text, the same in both themes), no longer by an opacity
      const probe = doc.createElement('span');
      probe.style.color = 'var(--disabled-text)';
      doc.body.appendChild(probe);
      const greyText = doc.defaultView!.getComputedStyle(probe).color;
      probe.remove();
      const faded = boxes.every((b) => doc.defaultView!.getComputedStyle(b.closest('label.opt') as Element).color === greyText && doc.defaultView!.getComputedStyle(b.closest('label.opt') as Element).opacity === '1');
      // clicks, keyboard focus and Space do nothing
      const tried: string[] = [];
      for (const b of boxes) {
        b.click();
        b.focus();
        if (doc.activeElement === b) tried.push('focus ' + b.id);
        b.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
        (b.closest('label') as HTMLElement).click();
        if (!b.checked) tried.push('changed ' + b.id);
      }
      // a narrow toolbar collapses filters into the drop-down: its button is disabled too, and it does not open
      const top = q('header.topbar') as HTMLElement;
      top.style.maxWidth = '360px';
      app.layoutFilters();
      await tick();
      const collapsed = !moreBtn.hidden;
      moreBtn.click();
      app.openMoreFilters(true, true);
      moreBtn.focus();
      moreBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      await tick();
      const panelClosed = (q('#more-filters') as HTMLElement).hidden && moreBtn.getAttribute('aria-expanded') === 'false' && doc.activeElement !== moreBtn;
      devBtn.click();
      typesBtn.click();
      const devClosed = (q('#devices-panel') as HTMLElement).hidden && (q('#types-panel') as HTMLElement).hidden;
      top.style.maxWidth = '';
      app.layoutFilters();
      check(
        'start screen: Devices, Device types, Labels, Groups / Locations, Networks and Routes are disabled and greyed out, also when collapsed into a disabled Filters drop-down; clicks, focus and keys change nothing',
        labelsOff && wide && faded && !tried.length && collapsed && moreBtn.disabled && panelClosed && devClosed && allOff() && !app.session,
        `${labelsOff} ${wide} ${faded} ${tried.join()} collapsed=${collapsed} ${panelClosed} ${devClosed}`,
      );
      // the Auto-arrange button: disabled, no status, and the A key does nothing
      doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
      await tick(10);
      check('start screen: the Auto-arrange options are disabled without a status, and A does nothing', STRATS.every((st) => arrangeBtn(st).disabled) && shown().st === '' && shown().current === '' && !q('#modal[open]') && !app.mdoc);
    }
    app.loadExample(0);
    {
      const ids = ['opt-labels', 'opt-groups'];
      const ss = app.session!;
      const physOk = ids.every((id) => !(q('#' + id) as HTMLInputElement).disabled && (q('#' + id) as HTMLInputElement).checked) && !(q('#devices-btn') as HTMLButtonElement).disabled && !(q('#types-btn') as HTMLButtonElement).disabled && !(q('#more-filters-btn') as HTMLButtonElement).disabled;
      click('[data-view-btn="logical"]');
      const net = q('#opt-networks') as HTMLInputElement;
      const logOk = !net.disabled && net.checked;
      click('[data-view-btn="physical"]');
      check(
        'opening a model enables every diagram filter again with its default (all on), in the physical and the logical view',
        physOk && logOk && ss.state.showLabels && ss.state.showGroups && ss.state.showNetworks && ss.state.hiddenTypes.size === 0 && !ss.isFiltered(),
        `${physOk} ${logOk}`,
      );
    }
  }
}
