// Self-test section "edit-header" (src/app/selftest.ts runs it; "#selftest=edit-header" runs it alone).
import { showDialog, showToast } from '../../ui/dialogs';
import { type SelfTestContext, tick } from './context';

export async function editHeader(ctx: SelfTestContext): Promise<void> {
  const { app, doc, q, check, click, setField } = ctx;
  // ------------------------- the edit header, the interaction help, the YAML mark
  {
    const view = doc.defaultView as Window;
    const main = q('main') as HTMLElement;
    const rect = (e: Element): DOMRect => e.getBoundingClientRect();
    const LONG = 'a-very-long-device-identifier-that-keeps-going-' + 'x'.repeat(17);
    const LABEL = 'Long label '.repeat(12).trim();
    app.loadText(`netatlas: 1\ntitle: Header test\ndevices:\n  - id: ${LONG}\n    label: ${LABEL}\n    group: no-such-group\n    type: server\n  - id: b\n`, 'header.yaml', 'file');
    // setup: the view this section's checks were written in (in a full run the section before leaves it)
    app.setView('logical');
    app.select('device:' + LONG);
    await tick();
    const head = (): HTMLElement => q('#side-body .insp-head') as HTMLElement;
    const part = (sel: string): HTMLElement => head().querySelector(sel) as HTMLElement;
    /** what does not fit: anything outside the header, a clipped name, a page or panel that scrolls sideways */
    const misfits = (): string[] => {
      const bad: string[] = [];
      const h = rect(head());
      if (head().scrollWidth > head().clientWidth + 1) bad.push('header overflows');
      for (const [name, sel] of [['type', '.badge'], ['state', '.ih-status'], ['Duplicate', '[data-act="dup-entity"]'], ['Delete', '[data-act="del-entity"]'], ['name', 'h3']]) {
        const r = rect(part(sel));
        if (r.left < h.left - 0.5 || r.right > h.right + 0.5 || r.width < 1) bad.push(name + ' outside the header');
      }
      const h3 = part('h3');
      if (h3.scrollWidth > h3.clientWidth + 1 || (h3.textContent || '').indexOf(LONG) < 0) bad.push('name clipped');
      const body = q('#side-body') as HTMLElement;
      if (body.scrollWidth > body.clientWidth + 1) {
        const edge = rect(body).left + body.clientWidth;
        const wide = Array.prototype.filter.call(body.querySelectorAll('*'), (e: Element) => rect(e).right > edge + 1).map((e: Element) => e.tagName + '.' + e.getAttribute('class') + (e.getAttribute('data-t') ? '[' + e.getAttribute('data-t') + ']' : ''));
        bad.push('panel scrolls sideways: ' + wide.slice(0, 4).join(', '));
      }
      if (doc.documentElement.scrollWidth > doc.documentElement.clientWidth || doc.documentElement.scrollHeight > doc.documentElement.clientHeight) bad.push('page scrolls');
      return bad;
    };
    const dup = (): HTMLButtonElement => part('[data-act="dup-entity"]') as HTMLButtonElement;
    const del = (): HTMLButtonElement => part('[data-act="del-entity"]') as HTMLButtonElement;
    const labelShown = (b: HTMLElement): boolean => view.getComputedStyle(b.querySelector('.ib-label') as HTMLElement).display !== 'none';
    const st = part('.ih-status');
    check(
      'edit header: type, validation state and actions in one row, the full name below it; actions with accessible names and tooltips; Delete looks destructive; the problem it counts is shown once, at its field',
      !!head() && part('.ih-row .badge').textContent === 'device' && st.getAttribute('data-state') === 'error' && /^1 error$/.test((st.textContent || '').trim()) && !!st.title &&
        dup().getAttribute('aria-label') === `Duplicate device ${LONG}` && /Duplicate/.test(dup().title) && del().getAttribute('aria-label') === `Delete device ${LONG}` && /Delete/.test(del().title) &&
        del().classList.contains('danger') && view.getComputedStyle(del()).color !== view.getComputedStyle(dup()).color && !!dup().querySelector('svg') && !!del().querySelector('svg') &&
        Math.abs(rect(dup()).top - rect(part('.badge')).top) < 12 && rect(part('h3')).top >= rect(dup()).bottom - 1 && labelShown(dup()) && labelShown(del()) && misfits().length === 0 &&
        // its one problem (the unknown group) is shown once, at its field: no list under the header repeats it (FORM-4)
        !q('#side-body .issue-list') && Array.prototype.filter.call(doc.querySelectorAll('#side-body [data-shown-issue]'), (m: Element) => /no-such-group/.test(m.textContent || '')).length === 1,
      misfits().join('; ') + ' ' + (st.textContent || ''),
    );
    for (const w of [300, 240]) {
      main.style.gridTemplateColumns = `150px minmax(0, 1fr) ${w}px`;
      await tick(30);
      check(
        `edit header in a ${w}px side panel: nothing clipped or outside, no page or panel scrolling; the actions keep their icon, accessible name and tooltip`,
        misfits().length === 0 && !labelShown(dup()) && !!dup().getAttribute('aria-label') && !!del().title && rect(dup()).width >= 20 && rect(del()).width >= 20,
        misfits().join('; '),
      );
    }
    main.style.gridTemplateColumns = '';
    await tick(30);
    // a model without problems says so in the same place
    app.select('device:b');
    await tick();
    check('an object without problems: the header says "No problems" and no issue list follows', part('.ih-status').getAttribute('data-state') === 'ok' && /No problems/.test(part('.ih-status').textContent || '') && !q('#side-body .issue-list'));

    // interaction help: grouped, every documented action, readable, adapting to the room
    const keys = q('#keys') as HTMLDetailsElement;
    // ux-general: the card is folded by default (it took 190 px of every tab); the checks below read it open
    const foldedByDefault = !keys.open;
    keys.open = true;
    const groups = Array.prototype.slice.call(keys.querySelectorAll('.keys-group')) as HTMLElement[];
    const pairs = (Array.prototype.map.call(keys.querySelectorAll('dl > div'), (d: Element) => `${((d.querySelector('dt') as HTMLElement).textContent || '').replace(/\s+/g, ' ').trim()}: ${(d.querySelector('dd') as HTMLElement).textContent}`) as string[]).join(' | ');
    const keyMisfits = (): string[] => {
      const bad: string[] = [];
      const k = rect(keys);
      if (keys.scrollWidth > keys.clientWidth + 1) bad.push('help scrolls sideways');
      Array.prototype.forEach.call(keys.querySelectorAll('dt, dd, h4, summary'), (e: HTMLElement) => {
        const r = rect(e);
        if (r.right > k.right + 0.5 || r.left < k.left - 0.5) bad.push(`"${e.textContent}" outside`);
        if (parseFloat(view.getComputedStyle(e).fontSize) < 10.5) bad.push(`"${e.textContent}" too small`);
      });
      return bad;
    };
    check(
      'interaction help: folded by default; when opened, in two labelled groups (Pointer, Keyboard) listing every documented action',
      foldedByDefault && keys.open && keys.tagName === 'DETAILS' && /Mouse & keyboard/.test((keys.querySelector('summary') as HTMLElement).textContent || '') && groups.length === 2 &&
        groups.map((g) => (g.querySelector('h4') as HTMLElement).textContent).join() === 'Pointer,Keyboard' &&
        pairs === 'Drag background: pan | Wheel: zoom | Drag node: move | Click: select | Shift+click: select several | Shift+drag: select area | Right-click: connect (a device: its menu) | Esc: clear | Arrows: pan / move selected | Tab, Arrows: go to an object | /: find | Ctrl+K: command palette | F6: next panel | P / L: view | Ctrl+Z / Y: undo / redo | C: connect | Ctrl+S: save',
      pairs,
    );
    check('… readable: side by side in a wide panel, nothing outside it, no text below 10.5px', Math.abs(rect(groups[0]).top - rect(groups[1]).top) < 2 && keyMisfits().length === 0, keyMisfits().join('; '));
    // a dialog whose highlighted button is dangerous opens on Cancel; a primary one keeps its focus
    const focusOf = async (buttons: Array<{ label: string; value: string; kind?: 'primary' | 'danger' }>): Promise<string> => {
      const done = showDialog(doc, { title: 'Focus check', body: ['Is this right?'], buttons });
      await tick(10);
      const at = doc.activeElement as HTMLElement | null;
      const v = at && at.closest('#modal') ? at.getAttribute('data-value') || at.tagName : 'outside';
      (q('#modal [data-value="cancel"]') as HTMLButtonElement).click();
      await done;
      return v;
    };
    const onDanger = await focusOf([{ label: 'Cancel', value: 'cancel' }, { label: 'Delete', value: 'go', kind: 'danger' }]);
    const onPrimary = await focusOf([{ label: 'Cancel', value: 'cancel' }, { label: 'Save', value: 'go', kind: 'primary' }]);
    const onBoth = await focusOf([{ label: 'Cancel', value: 'cancel' }, { label: 'Discard', value: 'x', kind: 'danger' }, { label: 'Save', value: 'go', kind: 'primary' }]);
    check('a dialog whose highlighted button is dangerous opens with the focus on Cancel; one with a primary button keeps it on that', onDanger === 'cancel' && onPrimary === 'go' && onBoth === 'go', `${onDanger} / ${onPrimary} / ${onBoth}`);
    // the toast waits while the pointer is over it
    const toast = q('#toast') as HTMLElement;
    showToast(doc, 'Saved.');
    toast.dispatchEvent(new MouseEvent('mouseenter'));
    await tick(3800);
    const stayed = !toast.hidden;
    toast.dispatchEvent(new MouseEvent('mouseleave'));
    showToast(doc, 'x'.repeat(120));
    await tick(3800);
    check('the toast stays while the pointer is over it, and a long message stays longer than 3.5 s', stayed && !toast.hidden, `${stayed} ${toast.hidden}`);
    toast.hidden = true;
    main.style.gridTemplateColumns = '150px minmax(0, 1fr) 240px';
    await tick(30);
    check('… in a narrow panel the groups stack, and still nothing is cut off', rect(groups[1]).top >= rect(groups[0]).bottom - 1 && keyMisfits().length === 0, keyMisfits().join('; '));
    main.style.gridTemplateColumns = '';
    await tick(30);
    const openHeight = rect(keys).height;
    (keys.querySelector('summary') as HTMLElement).click();
    const folded = !keys.open && rect(keys).height < openHeight - 30;
    (keys.querySelector('summary') as HTMLElement).click();
    check('… it folds to its heading and opens again', folded && keys.open);
    keys.open = false;

    // the YAML mark: the entry of the selected object, found by structure, never by searching for its id
    const TRAP =
      'netatlas: 1\ntitle: core\n# - id: core   (a comment that looks like an entry)\ndevices:\n  - id: edge\n    label: core\n    description: "id: core"\n    interfaces: [{id: e0}]\n' +
      '  - id: core\n    label: Core switch\n    interfaces:\n      - {id: e0}\n      - id: e1\n        description: uplink\n  - id: access\n    description: |\n      - id: core\n        not: an entry\n    interfaces: [{id: e0}]\n' +
      'links:\n  - id: l1\n    a: {device: edge, interface: e0}\n    b: {device: core, interface: e0}\n';
    app.loadText(TRAP, 'trap.yaml', 'file');
    click('[data-tab="yaml"]');
    app.select('device:core');
    await tick();
    const ta = (): HTMLTextAreaElement => q('#yaml-src') as HTMLTextAreaElement;
    const band = (): HTMLElement => q('.yaml-hl') as HTMLElement;
    const lines = (): string[] => ta().value.split('\n');
    /** the expected entry: from its "- id:" line up to the next entry of the list */
    const entry = (id: string, next: string): string => `${lines().indexOf('  - id: ' + id) + 1}-${lines().indexOf(next)}`;
    const mark = (): string => ta().getAttribute('data-mark') || '';
    /** the band lies exactly behind the marked lines, inside the text area */
    const bandOk = (): boolean => {
      const [a, b] = mark().split('-').map(Number);
      if (!a || band().hidden) return false;
      const cs = view.getComputedStyle(ta());
      const lh = parseFloat(cs.lineHeight);
      const top = rect(ta()).top + ta().clientTop + parseFloat(cs.paddingTop) + (a - 1) * lh - ta().scrollTop;
      return Math.abs(rect(band()).top - top) < 1 && Math.abs(rect(band()).height - (b - a + 1) * lh) < 1 && rect(band()).left >= rect(ta()).left;
    };
    const text0 = ta().value;
    const mentions = lines().filter((l) => /\bcore\b/.test(l)).length;
    check(
      'YAML tab: selecting a device marks its entry and nothing else, although its id also appears as a title, label, quoted text, comment, reference and inside another entry’s text',
      !!q('[data-tab="yaml"].active') && mentions >= 6 && mark() === entry('core', '  - id: access') && bandOk() && ta().value === app.exportText() && /Device “core”: lines \d+–\d+ \(marked\)/.test(q('#yaml-sel')!.textContent || ''),
      `${mark()} ≠ ${entry('core', '  - id: access')} (${mentions})`,
    );
    // the mark never changes the text, the caret, the text selection or the scroll position
    ta().focus();
    ta().setSelectionRange(3, 8);
    app.select('device:edge');
    await tick();
    check(
      'selecting another object (diagram or search) moves the mark and keeps the YAML tab, the text, the focus, the caret and the text selection',
      !!q('[data-tab="yaml"].active') && mark() === entry('edge', '  - id: core') && bandOk() && ta().value === text0 && doc.activeElement === ta() && ta().selectionStart === 3 && ta().selectionEnd === 8,
      mark(),
    );
    (q('#outline-body .ol-item[data-ref="device:access"]') as HTMLElement).click();
    await tick();
    check('selecting in the left list keeps the YAML tab too, and marks the entry (its text is not mistaken for another entry)', !!q('[data-tab="yaml"].active') && mark() === `${lines().indexOf('  - id: access') + 1}-${lines().indexOf('links:')}`, mark());
    app.select('iface:core:e1');
    await tick();
    check('an interface: the mark covers that interface’s entry only', mark() === `${lines().indexOf('      - id: e1') + 1}-${lines().indexOf('      - id: e1') + 2}` && bandOk(), mark());
    app.select('device:core');
    await tick();
    // typing: the entry is found again in the changed text; the text area is left alone
    ta().scrollTop = 0;
    const typed = '# a line typed above\n' + text0;
    ta().value = typed;
    ta().dispatchEvent(new Event('input', { bubbles: true }));
    await tick(250);
    check('typing above the entry moves the mark with it, without touching the text or the scroll position', mark() === entry('core', '  - id: access') && ta().value === typed && ta().scrollTop === 0 && bandOk(), mark());
    ta().value = typed.replace('  - id: access', '  - &x id: access');
    ta().dispatchEvent(new Event('input', { bubbles: true }));
    await tick(250);
    check('while the YAML is not valid nothing is marked, and the note says why', mark() === '' && band().hidden && q('#yaml-sel')!.getAttribute('data-state') === 'unmarked' && /not marked/.test(q('#yaml-sel')!.textContent || ''));
    ta().value = typed;
    ta().dispatchEvent(new Event('input', { bubbles: true }));
    await tick(250);
    check('… and the mark is back once it is valid again', mark() === entry('core', '  - id: access') && bandOk());
    click('[data-yaml="apply"]');
    await tick();
    check('after Apply (the text is reformatted) the mark follows the entry in the new text', ta().value === app.exportText() && mark() === entry('core', '  - id: access') && bandOk(), mark());
    app.undo();
    await tick();
    check('after undo as well', !!q('[data-tab="yaml"].active') && ta().value === app.exportText() && ta().value.indexOf('# a line typed above') < 0 && mark() === entry('core', '  - id: access'), mark());
    app.redo();
    app.undo();
    // renaming: the mark follows the object to its new id
    click('[data-tab="edit"]');
    await setField('#side-body [data-t="id"]', 'core-renamed');
    click('[data-tab="yaml"]');
    await tick();
    check('after renaming the object, the mark is on its entry under the new id', mark() === entry('core-renamed', '  - id: access') && /“core-renamed”/.test(q('#yaml-sel')!.textContent || ''), mark());
    // a long file: a selected entry out of sight is scrolled into view once; afterwards the reader's scroll position is respected
    if (app.mdoc) app.mdoc.markSaved();
    app.loadExampleNamed('enterprise-wan.yaml');
    check('opening another file: no selection, nothing marked', mark() === '' && q('#yaml-sel')!.getAttribute('data-state') === 'none' && !!q('[data-tab="yaml"].active'));
    app.select('device:hq-log');
    await tick();
    const shownAt = ta().scrollTop;
    const visible = rect(band()).bottom > rect(ta()).top && rect(band()).top < rect(ta()).bottom;
    ta().scrollTop = 0;
    app.select('device:hq-log');
    await tick();
    check(
      'in a long file the newly selected entry is scrolled into view once; re-rendering the same selection keeps the scroll position the reader chose',
      shownAt > 0 && visible && ta().scrollTop === 0 && bandOk(),
      `${shownAt} ${visible} ${ta().scrollTop}`,
    );
    // what the shown view never draws: said under the name, with the way to the view that draws it
    click('[data-tab="edit"]');
    app.setView('physical');
    app.select('device:hq-log');
    await tick();
    const none = !q('#side-body .ih-elsewhere');
    app.setView('logical');
    app.select('link:l-hq-isp2');
    await tick();
    const note = q('#side-body .ih-elsewhere') ? q('#side-body .ih-elsewhere')!.textContent || '' : '';
    click('#side-body [data-act="show-in"]');
    await tick();
    check('a cable selected in the Logical view: its header says it is not drawn there; Show in Physical switches, keeps it selected, and the note is gone', none && note === 'Not drawn in the Logical view. Show in Physical' && app.session!.state.view === 'physical' && app.session!.state.selected === 'link:l-hq-isp2' && !q('#side-body .ih-elsewhere'), note);
    // cables to a whole device are attachments too
    app.select('device:inet');
    await tick();
    const sum = Array.from(doc.querySelectorAll('#side-body .fold-sum')).map((e) => e.textContent || '').join(' | ');
    check('a cloud whose cables name no port says how many end at it (never just “0 ports”)', /\d+ cables, no named ports/.test(sum) && !/\b0 ports/.test(sum), sum);
    // the headings of the Objects list: the count in its own element, never cut off
    const heads = Array.from(doc.querySelectorAll('#outline .ol-toggle')) as HTMLElement[];
    check('Objects list: every heading shows its whole count at any width', heads.length > 3 && heads.every((h) => /^ \(\d+\)$/.test(h.querySelector('.ol-count')!.textContent || '') && h.querySelector('.ol-count')!.scrollWidth <= h.querySelector('.ol-count')!.clientWidth + 1), heads.map((h) => h.textContent).join(' | '));
    app.select(null);
    click('[data-tab="legend"]');
  }
}
