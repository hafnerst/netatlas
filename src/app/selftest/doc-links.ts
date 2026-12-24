// Self-test section "doc-links" (src/app/selftest.ts runs it; "#selftest=doc-links" runs it alone).
import { type SelfTestContext, tick } from './context';

export async function docLinks(ctx: SelfTestContext): Promise<void> {
  const { app, doc, check, q, setField } = ctx;
  // ------------------------------------------------ documentation links (doc:)
  {
    app.loadText(
      [
        'netatlas: 1',
        'doc_base: file:///srv/netdocs',
        'devices:',
        '  - {id: a, type: router, doc: runbooks/a.pdf, interfaces: [{id: e0, ip: 10.0.0.1/24}]}',
        '  - {id: b, type: router, doc: "javascript:alert(1)", interfaces: [{id: e0, ip: 10.0.0.2/24}]}',
        'links:',
        '  - {id: l1, a: "a:e0", b: "b:e0", doc: "https:' + '//wiki.example/l1"}',
      ].join('\n'),
      'doc-links.yaml',
      'file',
    );
    app.setView('physical');
    await tick(30);
    const icons = Array.from(doc.querySelectorAll('#viewport .doc-link'));
    const of = (ref: string): Element | undefined => icons.find((e) => e.getAttribute('data-doc-of') === ref);
    check('doc: a link icon for the device and the cable; none for a refused link', !!of('device:a') && !!of('link:l1') && !of('device:b'), icons.map((e) => e.getAttribute('data-doc-of')).join());
    check('… the icons carry the URL as data only: nothing on screen has an href', !doc.querySelector('#viewport [href]') && !!of('device:a') && of('device:a')!.getAttribute('data-doc') === 'file:///srv/netdocs/runbooks/a.pdf');
    const win = doc.defaultView as Window;
    const origOpen = win.open;
    const opened: Array<[string, string, string]> = [];
    (win as unknown as { open: (u?: string, t?: string, f?: string) => null }).open = (u?: string, t?: string, f?: string) => {
      opened.push([String(u), String(t), String(f)]);
      return null;
    };
    try {
      const icon = of('link:l1');
      const box = icon ? (icon.querySelector('.doc-box') as Element) : null;
      if (box) {
        const r = box.getBoundingClientRect();
        const at = { bubbles: true, cancelable: true, button: 0, pointerId: 21, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
        box.dispatchEvent(new PointerEvent('pointermove', at));
        const tip = q('#tooltip') as HTMLElement;
        check('… the pointer over the icon shows the configured URL', !!tip && !tip.hidden && Array.prototype.some.call(tip.children, (l: Element) => l.textContent === 'https:' + '//wiki.example/l1'), tip ? tip.textContent || '' : '');
        box.dispatchEvent(new PointerEvent('pointerdown', at));
        box.dispatchEvent(new PointerEvent('pointerup', at));
        await tick();
      }
      check('… a click on the icon opens the link in a new tab, without opener or referrer', opened.length === 1 && opened[0][0] === 'https:' + '//wiki.example/l1' && opened[0][1] === '_blank' && /noopener/.test(opened[0][2]) && /noreferrer/.test(opened[0][2]), JSON.stringify(opened));
      check('… and selects nothing', !app.session!.state.selected, String(app.session!.state.selected));
      check('… a refused URL is never opened', !app.openDocLink('javascript:alert(1)') && !app.openDocLink('data:text/html,x') && opened.length === 1);
    } finally {
      win.open = origOpen;
    }
    const svg = app.exportSvg();
    check('… the SVG export makes each icon a hyperlink to its URL', svg.indexOf('href="file:///srv/netdocs/runbooks/a.pdf"') >= 0 && svg.indexOf('href="https:' + '//wiki.example/l1"') >= 0 && !/href="javascript:/i.test(svg));
    app.mdoc!.markSaved();
  }
  // ------------------------------------------------ the Documentation link in the Edit tab: in Identity, never folded
  {
    app.loadText(
      [
        'netatlas: 1',
        'doc_base: file:///srv/netdocs',
        'groups:',
        '  - {id: g1, doc: "https:' + '//wiki.example/g1"}',
        'devices:',
        '  - {id: a, type: router, group: g1, doc: runbooks/a.pdf, interfaces: [{id: e0, ip: 10.0.0.1/24}, {id: e1}]}',
        '  - {id: b, type: router, doc: "javascript:alert(1)", interfaces: [{id: e0, ip: 10.0.0.2/24}]}',
        '  - {id: c, type: switch, interfaces: [{id: p1}]}',
        'links:',
        '  - {id: l1, a: "a:e0", b: "b:e0", doc: "https:' + '//wiki.example/l1"}',
        'networks:',
        '  - {id: n1, cidr: 10.0.0.0/24, doc: "https:' + '//wiki.example/n1"}',
        'relations:',
        '  - {id: r1, protocol: ospf, endpoints: [a, b], doc: "https:' + '//wiki.example/r1"}',
        'interconnects:',
        '  - {id: x1, topology: point_to_point, technology: {name: RS-485}, endpoints: [{port: "a:e1"}, {port: "c:p1"}], doc: "https:' + '//wiki.example/x1"}',
      ].join('\n'),
      'doc-fields.yaml',
      'file',
    );
    await tick(30);
    const body = q('#side-body') as HTMLElement;
    // what the Edit tab shows of an object's link, right after selecting it, without opening or scrolling anything
    const look = async (ref: string): Promise<{ ok: boolean; open: boolean; head: HTMLElement | null; why: string }> => {
      app.select(ref);
      app.showTab('edit');
      await tick();
      body.scrollTop = 0;
      // (a device's link is in Identity's fold line "Hostname, group, notes, link")
      const fold = body.querySelector('[data-group="identity"] details[data-group="id-more"]') as HTMLDetailsElement | null;
      const inFold = !!fold;
      if (fold && !fold.open) {
        fold.setAttribute('data-auto-open', '');
        fold.open = true;
        await tick();
      }
      const inp = body.querySelector('input[data-t="doc-link"]') as HTMLInputElement | null;
      const f = inp ? (inp.closest('.field') as HTMLElement) : null;
      const br = body.getBoundingClientRect();
      const r = f ? f.getBoundingClientRect() : null;
      const grp = f ? f.closest('section[data-group]') : null;
      const folded = !!(inp && inp.closest('details:not([open])'));
      const label = f ? (f.querySelector('label') as HTMLElement | null) : null;
      const ok = !!inp && !folded && inFold === /^device:/.test(ref) && !!grp && grp.getAttribute('data-group') === 'identity' && grp.tagName === 'SECTION' && !!r && r.height > 0 && r.top >= br.top && r.bottom <= br.bottom && !!label && /^Documentation link/.test(label.textContent || '');
      const head = body.querySelector('.insp-head [data-act="open-doc"]') as HTMLElement | null;
      return { ok, open: !!(f && f.querySelector('[data-act="open-doc"]')), head, why: `${ref}: ${grp ? grp.getAttribute('data-group') : 'no field'} folded=${folded} ${r ? Math.round(r.top - br.top) + '..' + Math.round(r.bottom - br.top) + '/' + Math.round(br.height) : ''}` };
    };
    const kinds: Array<[string, string]> = [['device:a', 'device'], ['link:l1', 'link'], ['network:n1', 'network'], ['relation:r1', 'relation'], ['interconnect:x1', 'interconnect'], ['group:g1', 'group']];
    for (const [ref, kind] of kinds) {
      const x = await look(ref);
      check(`Edit: ${kind === 'interconnect' ? 'an' : 'a'} ${kind}'s Documentation link is in its Identity section (a device’s in its "Hostname, group, notes, link" line; no scrolling), with a link, its Open ↗ and the header's "Open documentation"`, x.ok && x.open && !!x.head && /^Open documentation/.test(x.head.textContent || ''), x.why + ` open=${x.open} head=${x.head ? x.head.textContent : '-'}`);
    }
    const notes = body.querySelector('[data-group="notes"]');
    check('… Notes holds the description only', !!notes && !notes.querySelector('input[data-t="doc-link"]'), notes ? notes.textContent || '' : 'no Notes');
    const none = await look('device:c');
    check('… an object without a link shows the empty field, and no open action', none.ok && !none.open && !none.head, none.why);
    const refused = await look('device:b');
    check('… a refused link (javascript:) is shown as text in the field, and nothing offers to open it', refused.ok && !refused.open && !refused.head && (body.querySelector('input[data-t="doc-link"]') as HTMLInputElement).value === 'javascript:alert(1)', refused.why);
    const win = doc.defaultView as Window;
    const origOpen = win.open;
    const opened: string[] = [];
    (win as unknown as { open: (u?: string, t?: string, f?: string) => null }).open = (u?: string, t?: string, f?: string) => {
      opened.push(`${u} ${t} ${f}`);
      return null;
    };
    try {
      const x = await look('device:a');
      // scrolled to the end of the form: the header's action still opens the link resolved from the model
      body.scrollTop = body.scrollHeight;
      // the path a person takes: a [data-act] button acts on pointerdown (app.ts)
      if (x.head) x.head.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }));
      await tick();
      check('… the header\'s "Open documentation" opens the link, resolved against doc_base, in a new tab without opener', opened.length === 1 && /^file:\/\/\/srv\/netdocs\/runbooks\/a\.pdf _blank .*noopener/.test(opened[0]), opened.join(' | '));
      // the button carries the key, never the URL: a changed attribute cannot redirect it
      const y = await look('link:l1');
      if (y.head) {
        y.head.setAttribute('data-doc-p', JSON.stringify(['devices', 1, 'doc', 0]));
        y.head.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }));
        await tick();
      }
      check('… a tampered button opens nothing that is not an allowed link of the model', opened.length === 1, opened.join(' | '));
    } finally {
      win.open = origOpen;
    }
    app.mdoc!.markSaved();
  }
  // ------------------------------------------------ several links on one object: the stacked icon, its menu, the header, the palette, the suggestions
  {
    const W = 'https:' + '//wiki.example/';
    app.loadText(
      [
        'netatlas: 1',
        'doc_base: file:///srv/netdocs',
        'devices:',
        '  - id: a',
        '    type: router',
        '    doc:',
        '      - runbooks/a.pdf',
        `      - "${W}a"`,
        '      - "javascript:alert(1)"',
        '    interfaces: [{id: e0, ip: 10.0.0.1/24}]',
        `  - {id: b, type: router, doc: "${W}b", interfaces: [{id: e0, ip: 10.0.0.2/24}]}`,
        '  - id: c',
        '    type: switch',
        '    interfaces: [{id: p1, vlans: [10]}]',
        'links:',
        `  - {id: l1, a: "a:e0", b: "b:e0", doc: ["${W}b"]}`,
      ].join('\n'),
      'doc-multi.yaml',
      'file',
    );
    app.setView('physical');
    await tick(30);
    const iconOf = (ref: string): Element | undefined => Array.from(doc.querySelectorAll('#viewport .doc-link')).find((e) => e.getAttribute('data-doc-of') === ref);
    const ia = iconOf('device:a');
    const ib = iconOf('device:b');
    check('doc (several): the icon of an object with several links is a stack of two boxes (shape, not colour); one link keeps the single box', !!ia && ia.classList.contains('doc-multi') && ia.getAttribute('data-doc-count') === '2' && ia.querySelectorAll('.doc-box').length === 2 && !!ib && !ib.classList.contains('doc-multi') && ib.querySelectorAll('.doc-box').length === 1, ia ? ia.outerHTML.slice(0, 200) : 'no icon');
    // the ghost link icon: on the selected object without links only (never exported); several links are one hyperlink icon each in the SVG
    const ghosts = (): Element[] => Array.from(doc.querySelectorAll('#viewport .doc-ghost'));
    app.select('device:c');
    await tick(30);
    const g1 = ghosts();
    app.select('device:a');
    await tick(30);
    const g2 = ghosts();
    app.select('device:c');
    await tick(30);
    const svgText = app.exportSvg();
    const anchors = (svgText.match(/<a [^>]*href="[^"]*"/g) || []).map((m) => m.replace(/^.*href="|"$/g, ''));
    check(
      'doc (ghost): a selected object without links shows a faint dashed icon (named "Add a documentation link" on hover, never in an export); one with links shows none; an icon of two links is two hyperlinks in the SVG',
      g1.length === 1 && g1[0].getAttribute('data-doc-of') === 'device:c' && g2.length === 0 && !/doc-ghost/.test(svgText) && anchors.filter((h) => h.indexOf('wiki.example/a') >= 0 || h.indexOf('runbooks/a.pdf') >= 0).length === 2,
      `${g1.length} ${g2.length} ${anchors.join(' ')}`,
    );
    app.select(null);
    const errs = app.mdoc!.errors.filter((e) => /doc/.test(e.path));
    check('… a refused item of the list is an error naming that item; the other links still count', errs.length === 1 && errs[0].path === 'devices.a.doc[2]' && /^documentation link 3 /.test(errs[0].message), JSON.stringify(errs));
    const win = doc.defaultView as Window;
    const origOpen = win.open;
    const opened: string[] = [];
    (win as unknown as { open: (u?: string, t?: string, f?: string) => null }).open = (u?: string, t?: string, f?: string) => {
      opened.push(`${u} ${t} ${f}`);
      return null;
    };
    const menu = (): HTMLElement | null => q('.doc-menu[role="menu"]');
    const items = (): HTMLElement[] => Array.from(doc.querySelectorAll('.doc-menu [role="menuitem"]')) as HTMLElement[];
    const key = (k: string): void => {
      const t = doc.activeElement as HTMLElement;
      t.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
    };
    try {
      const box = ia ? (ia.querySelector('.doc-box:not(.doc-back)') as Element) : null;
      if (box) {
        const r = box.getBoundingClientRect();
        const at = { bubbles: true, cancelable: true, button: 0, pointerId: 22, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
        box.dispatchEvent(new PointerEvent('pointermove', at));
        const tip = q('#tooltip') as HTMLElement;
        check('… the pointer over it lists the links', !!tip && !tip.hidden && /2 documentation links/.test(tip.textContent || '') && (tip.textContent || '').indexOf('runbooks/a.pdf') >= 0 && (tip.textContent || '').indexOf(W + 'a') >= 0, tip ? tip.textContent || '' : '');
        box.dispatchEvent(new PointerEvent('pointerdown', at));
        box.dispatchEvent(new PointerEvent('pointerup', at));
        await tick();
      }
      const m = menu();
      const it = items();
      check('… a click on it opens a menu (role="menu") beside the icon, one entry per allowed link, a short name with the full URL as its title; nothing is opened yet', !!m && it.length === 2 && (it[0].textContent || '').indexOf('a.pdf') === 0 && it[0].title === 'file:///srv/netdocs/runbooks/a.pdf' && it[1].title === W + 'a' && opened.length === 0 && !app.session!.state.selected, `${it.map((x) => x.textContent + ' ' + x.title).join(' | ')} opened=${opened.length}`);
      if (box) {
        const r = box.getBoundingClientRect();
        box.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, pointerId: 22, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
      }
      const tipNow = q('#tooltip') as HTMLElement | null;
      check('… while the menu is open, the icon\'s tooltip is hidden (also when the pointer moves on the icon)', !!m && !!tipNow && tipNow.hidden, tipNow ? tipNow.textContent || '' : 'no tooltip');
      const mr = m ? m.getBoundingClientRect() : null;
      const ir = ia ? ia.getBoundingClientRect() : null;
      check('… next to the icon, inside the window', !!mr && !!ir && Math.abs(mr.left - ir.left) < 40 && (Math.abs(mr.top - ir.bottom) < 12 || Math.abs(mr.bottom - ir.top) < 12) && mr.right <= win.innerWidth && mr.bottom <= win.innerHeight, JSON.stringify({ mr, ir }));
      check('… the focus is on its first entry; Arrow Down, Arrow Down (wraps), End and Home move it', (() => {
        const seq: boolean[] = [doc.activeElement === it[0]];
        key('ArrowDown');
        seq.push(doc.activeElement === it[1]);
        key('ArrowDown');
        seq.push(doc.activeElement === it[0]);
        key('End');
        seq.push(doc.activeElement === it[1]);
        key('Home');
        seq.push(doc.activeElement === it[0]);
        return seq.every((x) => x);
      })());
      // a changed attribute of an entry can't redirect it: the entry's link is the model's
      it[1].setAttribute('title', 'javascript:alert(1)');
      it[1].setAttribute('data-doc-i', '0');
      it[1].focus();
      it[1].click();
      await tick();
      check('… choosing an entry opens its link from the model in a new tab, without opener, and closes the menu', opened.length === 1 && opened[0].indexOf(W + 'a _blank') === 0 && /noopener/.test(opened[0]) && !menu(), opened.join(' | '));
      // the form's header: several links open the same menu; Esc closes it and gives the focus back
      app.select('device:a');
      app.showTab('edit');
      await tick();
      const head = q('#side-body .insp-head [data-act="open-doc"]');
      if (head) {
        head.focus();
        head.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }));
        await tick();
      }
      check('… the header\'s "Open documentation (2)…" opens the menu (aria-haspopup)', !!head && /^Open documentation \(2\)/.test(head.textContent || '') && head.getAttribute('aria-haspopup') === 'menu' && items().length === 2 && doc.activeElement === items()[0], head ? head.textContent || '' : 'no header action');
      key('Escape');
      await tick();
      check('… Esc closes it and the focus is back on the header\'s button', !menu() && !!head && doc.activeElement === head, String(doc.activeElement && (doc.activeElement as HTMLElement).outerHTML.slice(0, 80)));
      // the rows: one per link, Open ↗ for allowed ones only, the refused one shown as text with its message
      const rows = Array.from(doc.querySelectorAll('#side-body .doc-row')) as HTMLElement[];
      const vals = rows.map((r) => (r.querySelector('input') as HTMLInputElement).value);
      const opens = rows.map((r) => !!r.querySelector('[data-act="open-doc"]'));
      const field = rows.length ? (rows[0].closest('.field') as HTMLElement) : null;
      check('Edit (several): one row per link with Open ↗ (allowed ones only) and ×, then + Add link; the refused one is shown as text with its message', rows.length === 3 && vals[2] === 'javascript:alert(1)' && opens.join() === 'true,true,false' && rows.every((r) => !!r.querySelector('[data-act="doc-remove"]')) && !!field && !!field.querySelector('[data-act="doc-add"]') && /documentation link 3/.test(field.textContent || ''), `${vals.join(' | ')} ${opens.join()}`);
      const oneLine = rows.filter((r) => !!r.querySelector('[data-act="open-doc"]')).map((r) => {
        const b = r.querySelector('[data-act="open-doc"]') as HTMLElement;
        const inp = r.querySelector('input') as HTMLInputElement;
        const bh = b.getBoundingClientRect().height;
        return bh > 0 && bh <= inp.getBoundingClientRect().height + 1;
      });
      check('… Open ↗ stays on one line (no taller than its field)', oneLine.length === 2 && oneLine.every((x) => x), oneLine.join());
      // the palette's command: one link opens, several offer the menu
      app.select('device:b');
      await tick();
      app.runCommand('doc.open');
      await tick();
      check('… the palette\'s "Open documentation link of selection": one link opens it', opened.length === 2 && opened[1].indexOf(W + 'b _blank') === 0 && !menu(), opened.join(' | '));
      app.select('device:a');
      await tick();
      app.runCommand('doc.open');
      await tick();
      check('… several: the menu', items().length === 2 && doc.activeElement === items()[0], String(items().length));
      key('Escape');
      await tick();
      // + Add link: a new empty row with the cursor in it; × removes a link
      app.showTab('edit');
      await tick();
      const add = q('#side-body [data-act="doc-add"]');
      if (add) add.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }));
      await tick();
      const fresh = doc.activeElement as HTMLInputElement;
      check('… + Add link adds an empty row and puts the cursor in it; nothing is written yet', !!fresh && fresh.getAttribute('data-t') === 'doc-link' && fresh.value === '' && doc.querySelectorAll('#side-body .doc-row').length === 4 && app.mdoc!.docLinks(['devices', 0, 'doc']).length === 3, String(doc.activeElement && (doc.activeElement as HTMLElement).outerHTML.slice(0, 120)));
      const rm = doc.querySelectorAll('#side-body [data-act="doc-remove"]')[2] as HTMLElement | undefined;
      if (rm) rm.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }));
      await tick();
      check('… × removes that link only (written as a list)', JSON.stringify(app.mdoc!.docLinks(['devices', 0, 'doc'])) === JSON.stringify(['runbooks/a.pdf', W + 'a']) && !app.mdoc!.errors.some((e) => /doc/.test(e.path)), JSON.stringify(app.mdoc!.docLinks(['devices', 0, 'doc'])));
      // the suggestions of an empty link field
      app.select('device:c');
      app.showTab('edit');
      await tick();
      const inp = q('#side-body input[data-t="doc-link"]') as HTMLInputElement | null;
      if (inp) {
        inp.focus();
        inp.click();
      }
      await tick();
      const opts = (): HTMLElement[] => Array.from(doc.querySelectorAll('#side-body .doc-suggest [role="option"]')) as HTMLElement[];
      const o1 = opts();
      check('Edit: an empty link field offers the links of the model (a combobox): each once, the most used first, then alphabetical; refused ones never; the full URL as the title', !!inp && inp.getAttribute('role') === 'combobox' && inp.getAttribute('aria-expanded') === 'true' && o1.length === 3 && o1[0].title === W + 'b' && /· 2×/.test(o1[0].textContent || '') && o1[1].title === W + 'a' && o1[2].title === 'file:///srv/netdocs/runbooks/a.pdf' && !o1.some((o) => /javascript/.test(o.title)), o1.map((o) => o.textContent + ' ' + o.title).join(' | '));
      if (inp) {
        inp.value = 'pdf';
        inp.dispatchEvent(new Event('input', { bubbles: true }));
      }
      await tick();
      const o2 = opts();
      check('… typing filters them', o2.length === 1 && (o2[0].textContent || '').indexOf('a.pdf') === 0, o2.map((o) => o.textContent).join(' | '));
      if (inp) {
        inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
        const activeOk = !!o2[0] && inp.getAttribute('aria-activedescendant') === o2[0].id && o2[0].getAttribute('aria-selected') === 'true';
        inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        await tick();
        const text = app.mdoc!.exportText();
        check('… Arrow Down and Enter choose one: the field gets the link and it is written as a list (also for one link)', activeOk && JSON.stringify(app.mdoc!.docLinks(['devices', 2, 'doc'])) === JSON.stringify(['runbooks/a.pdf']) && /\n {4}doc:\n {6}- runbooks\/a\.pdf\n/.test(text), text.slice(text.indexOf('id: c'), text.indexOf('id: c') + 120));
      }
      check('… and Esc closes the list', (() => {
        app.showTab('edit');
        const add2 = q('#side-body [data-act="doc-add"]');
        if (add2) add2.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }));
        const f = doc.activeElement as HTMLInputElement;
        const had = !!f && f.getAttribute('aria-expanded') === 'true';
        f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        return had && f.getAttribute('aria-expanded') === 'false' && !doc.querySelector('#side-body .doc-suggest');
      })());
    } finally {
      win.open = origOpen;
    }
    app.mdoc!.markSaved();
  }
  // ------------------------------------------------ attributes on the diagram (show_attrs)
  {
    app.loadText(
      [
        'netatlas: 1',
        'show_attrs: [serial]',
        'devices:',
        '  - {id: a, type: router, attrs: {serial: SN-A-0001, vendor: Acme}, interfaces: [{id: e0, ip: 10.0.0.1/24}]}',
        '  - {id: b, type: router, interfaces: [{id: e0, ip: 10.0.0.2/24}]}',
        'links:',
        '  - {id: l1, a: "a:e0", b: "b:e0", speed: 1G, attrs: {length: 3 m}}',
      ].join('\n'),
      'show-attrs.yaml',
      'file',
    );
    await tick();
    const own = (): string => Array.prototype.map.call(doc.querySelectorAll('#viewport .dev-addr[data-ref="device:a"] text'), (t: Element) => t.textContent || '').join(' | ');
    const cableLabel = (): string => (q('#viewport text.link-label[data-ref="link:l1"]') || { textContent: '' }).textContent || '';
    check('show_attrs: the named attribute is drawn in the device box; the others are not', /serial SN-A-0001/.test(own()) && !/Acme/.test(own()), own());
    app.select(null);
    app.editor.sel = { kind: 'document', index: 0 };
    app.showTab('edit');
    await tick();
    const field = q('#side-body [data-show-attrs]');
    const offered = field ? Array.from(field.querySelectorAll('select[data-t="show-attr-append"] option')).map((o) => (o as HTMLOptionElement).value).filter((v) => !!v) : [];
    check('… the model settings show it as a chip and offer the other keys the devices and cables use', !!field && !!field.querySelector('[data-member="serial"]') && JSON.stringify(offered) === JSON.stringify(['length', 'vendor']), JSON.stringify(offered));
    await setField('#side-body [data-show-attrs] select[data-t="show-attr-append"]', 'length');
    check('… choosing one writes it and the cable draws it under its label', JSON.stringify(app.mdoc!.result.model!.showAttrs) === JSON.stringify(['serial', 'length']) && /length 3 m/.test(cableLabel()), cableLabel());
    for (const k of ['length', 'serial']) {
      const del = q(`#side-body [data-show-attrs] [data-member="${k}"] button[data-act="show-attr-del"]`) as HTMLElement | null;
      if (del) del.click();
      await tick();
    }
    check('… removing the last chip removes show_attrs, and the box draws no attribute', !/show_attrs/.test(app.exportText()) && !/serial/.test(own()), app.exportText().slice(0, 80));
    app.mdoc!.markSaved();
  }
}
