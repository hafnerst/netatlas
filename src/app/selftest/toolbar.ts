// Self-test section "toolbar" (src/app/selftest.ts runs it; "#selftest=toolbar" runs it alone).
import { ModelDoc } from '../../editor/document';
import { EXAMPLES, EXAMPLE_CATEGORIES } from '../../generated/examples';
import { exampleInfo } from '../../ui/examples';
import { Interface } from '../../model/types';
import { type SelfTestContext, inRealTime, tick } from './context';

export async function toolbar(ctx: SelfTestContext): Promise<void> {
  const { app, doc, check, q, STRATS, arrangeBtn, shown, click, textsOf, downloads, answerDialog, pictures, setField, count, expandOutline, exampleNamed } = ctx;
  const csp = doc.querySelector('meta[http-equiv="Content-Security-Policy"]');
  const policy = csp ? csp.getAttribute('content') || '' : '';
  check('CSP meta present and blocks network', /default-src 'none'/.test(policy) && /connect-src 'none'/.test(policy), policy);
  {
    const group = q('#arrange-group');
    const bs = STRATS.map(arrangeBtn);
    const rs = bs.map((b) => (b ? b.getBoundingClientRect() : null));
    check(
      'Auto-arrange: three options in the top toolbar (Default, Compact, Structured), labelled as one group, disabled without a status until a model is open (and the group hidden on the start screen: nothing to arrange); no check mark or edit icon',
      !!group && !!group.closest('header.topbar') && /^Auto-arrange$/.test((q('#arrange-title') as HTMLElement).textContent || '') && getComputedStyle(group).display === 'none' &&
        bs.every((b) => !!b && b.disabled && b.getAttribute('aria-pressed') === 'false' && b.getAttribute('aria-label') === 'Auto-arrange: ' + b.textContent) && rs.length === 3 &&
        bs.map((b) => b.textContent).join() === 'Default,Compact,Structured' && !q('.arrange-icon') && shown().st === '' && shown().desc === '' && !q('#layout-status') && !q('#btn-arrange') &&
        doc.querySelectorAll('header.topbar [data-view-btn]').length === 2,
      bs.map((b) => (b ? b.textContent + (b.disabled ? ' (disabled)' : '') : 'missing')).join(', '),
    );
  }

  // ------------------------------------------------ main menu (toolbar)
  {
    const bar = 'header.topbar';
    const menuBtn = q('#menu-btn') as HTMLButtonElement | null;
    const menu = q('#main-menu') as HTMLElement | null;
    // (View and Auto-arrange are hidden on the start screen; they are checked as visible direct controls once a model is open, below)
    const direct = ['#btn-undo', '#btn-redo', '[data-view-btn="physical"]', '[data-view-btn="logical"]', '#btn-arrange-default', '#btn-arrange-compact', '#btn-arrange-structured', '#menu-btn', '#export-btn', '#find-btn', '#help-btn'];
    const startHidden = ['[data-view-btn="physical"]', '[data-view-btn="logical"]', '#btn-arrange-default', '#btn-arrange-compact', '#btn-arrange-structured'];
    check(
      'toolbar: logo and version, the File, Export, Find and Help menus, and undo/redo, Physical/Logical and Auto-arrange as direct controls; no "Current model" button',
      !!q(bar + ' .brand svg') && /^v\d+\.\d+\.\d+/.test((q(bar + ' .brand .version') || { textContent: '' }).textContent || '') && !!menuBtn && /^File/.test((menuBtn.textContent || '').trim()) &&
        direct.every((d) => !!q(bar + ' ' + d) && (startHidden.indexOf(d) >= 0 || (!(q(bar + ' ' + d) as HTMLElement).closest('.dropdown') && (q(bar + ' ' + d) as HTMLElement).getBoundingClientRect().width > 10))) &&
        !q('#btn-model') && !q('#model-badge') && !/Current model/.test((q(bar) as HTMLElement).textContent || ''),
    );
    check(
      'New, Open, Save, Save as, Close and the examples are grouped in the File menu and nowhere else in the toolbar',
      !!menu && menu.hidden && menuBtn!.getAttribute('aria-expanded') === 'false' && ['#btn-new', '#open', '#btn-save', '#btn-save-as', '#btn-copy-link', '#btn-copy-view-link', '#btn-allow-edit', '#btn-compare-model', '#btn-close', '#btn-examples', '#menu-examples'].every((x) => !!q('#main-menu ' + x)) && !q('#btn-download') && !q('#examples') && !q(bar + ' select') &&
        doc.querySelectorAll(bar + ' > button, ' + bar + ' > .btn-group > button').length === 2,
      String(doc.querySelectorAll(bar + ' > button, ' + bar + ' > .btn-group > button').length),
    );
    click('#menu-btn');
    const entries = textsOf('#main-menu button');
    const mr = menu!.getBoundingClientRect();
    const labels = textsOf('#main-menu > button .mi-label');
    // the order shown: category by category (EXAMPLE_CATEGORIES), in catalog order inside each
    const shownExamples = EXAMPLE_CATEGORIES.map((c) => EXAMPLES.filter((e) => e.category === c.id)).reduce((a, b) => a.concat(b), []);
    check(
      'the File menu opens under its button with consistently named entries: New model, Open model…, Save model, Save model as…, Copy link to this model, Copy view-only link, Allow editing, Compare with model…, Close model, then "Open example" (a submenu); without a model only New and Open are available',
      !menu!.hidden && menuBtn!.getAttribute('aria-expanded') === 'true' && mr.height > 100 && mr.top >= menuBtn!.getBoundingClientRect().bottom - 1 &&
        labels.join('|') === 'New model|Open model…|Save model|Save model as…|Copy link to this model|Copy view-only link|Allow editing|Compare with model…|Close model|Open example' && /Ctrl\+S$/.test(entries[2]) && /Ctrl\+Shift\+S$/.test(entries[3]) &&
        entries.length === 10 + EXAMPLES.length && (q('#btn-allow-edit') as HTMLButtonElement).disabled && ['#btn-save', '#btn-save-as', '#btn-copy-link', '#btn-copy-view-link', '#btn-compare-model', '#btn-close'].every((x) => (q(x) as HTMLButtonElement).disabled && /Open or create a model first|Close the current model/.test(q(x)!.title)) &&
        q('#btn-save')!.nextElementSibling === q('#btn-save-as') && q('#btn-save-as')!.nextElementSibling === q('#btn-copy-link') && q('#btn-copy-link')!.nextElementSibling === q('#btn-copy-view-link') && q('#btn-copy-view-link')!.nextElementSibling === q('#btn-allow-edit') && q('#btn-allow-edit')!.nextElementSibling === q('#btn-compare-model') && q('#btn-compare-model')!.nextElementSibling === q('#btn-close') &&
        textsOf('#menu-examples .mi-label').join() === shownExamples.map((e) => exampleInfo(e).title).join() && q('#menu-examples')!.hidden && q('#btn-examples')!.getAttribute('aria-expanded') === 'false' && !(q('#btn-examples') as HTMLButtonElement).disabled && !q('#menu-examples .active-example') && shownExamples.length === EXAMPLES.length && !/editor-new-network|minimal-edited|metro-ring-arranged/.test(menu!.textContent || '') && !/editor-new-network|minimal-edited|metro-ring-arranged/.test(q('#empty')!.textContent || ''),
      entries.join(' | '),
    );
    menuBtn!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    const byEsc = menu!.hidden;
    click('#menu-btn');
    (q('#canvas') as unknown as Element).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 9 }));
    const byOutside = menu!.hidden;
    menuBtn!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    const focused = doc.activeElement === q('#btn-new');
    (q('#btn-new') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    const moved = doc.activeElement === q('#open');
    (q('#open') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    check('the File menu closes with Escape and when something else is pressed; arrow keys open it and move between entries', byEsc && byOutside && focused && moved && menu!.hidden && doc.activeElement === menuBtn, `${byEsc} ${byOutside} ${focused} ${moved}`);
    // ------------------------------------------------ Export menu (nothing to export yet)
    {
      const exBtn = q('#export-btn') as HTMLButtonElement;
      const exMenu = q('#export-menu') as HTMLElement;
      const formats = ['#btn-export-png', '#btn-export-svg', '#btn-export-drawio', '#btn-export-report-formats', '#btn-export-report', '#btn-export-report-pdf', '#btn-export-cableplan-formats', '#btn-export-cableplan', '#btn-export-cableplan-pdf', '#btn-export-cables', '#btn-export-ports', '#btn-export-device-config'].map((x) => q(x) as HTMLButtonElement);
      // the two documents with two formats each: an entry with a submenu (HTML…, PDF…), built as File → Open example
      const subs = [['#btn-export-report-formats', '#menu-export-report', 'Design report'], ['#btn-export-cableplan-formats', '#menu-export-cableplan', 'Cable and port plan']].map(([e, m, l]) => ({ entry: q(e) as HTMLButtonElement, menu: q(m) as HTMLElement, label: l }));
      const subLabels = subs.map((s) => textsOf('#' + s.menu.id + ' .mi-label').join('|'));
      const ariaOk = subs.every((s) => !!s.entry && !!s.menu && s.entry.getAttribute('aria-haspopup') === 'menu' && s.entry.getAttribute('aria-controls') === s.menu.id && s.entry.getAttribute('aria-expanded') === 'false' && s.menu.getAttribute('role') === 'menu' && s.menu.getAttribute('aria-label') === s.label && s.menu.classList.contains('submenu') && s.entry.nextElementSibling === s.menu && !!s.entry.querySelector('.sub-caret'));
      click('#export-btn');
      const open = !exMenu.hidden && exBtn.getAttribute('aria-expanded') === 'true';
      const direct = (Array.prototype.filter.call(exMenu.children, (c: Element) => c.tagName === 'BUTTON') as HTMLElement[]).map((c) => (c.querySelector('.mi-label') as HTMLElement).textContent);
      check(
        'an Export menu sits next to File, built like it, with eight entries: "Export view as PNG…", "Export view as SVG…", "Export as draw.io…", "Design report ▸" and "Cable and port plan ▸" (each a submenu with "HTML…" and "PDF…", marked up as File → Open example), "Cable list (CSV)…", "Port list (CSV)…" and "Device configuration (YAML)…" (the selected device’s); all disabled while there is no diagram, with the reason',
        !!exBtn && (q('#menu-btn') as HTMLElement).parentElement!.nextElementSibling === exBtn.parentElement && /^Export/.test((exBtn.textContent || '').trim()) && exBtn.className === (q('#menu-btn') as HTMLElement).className.replace(' active', '') + ' active' &&
          exMenu.className === menu!.className && exMenu.getAttribute('role') === 'menu' && open && direct.join('|') === 'Export view as PNG…|Export view as SVG…|Export as draw.io…|Design report|Cable and port plan|Cable list (CSV)…|Port list (CSV)…|Device configuration (YAML)…' && formats.every((b) => !!b && b.disabled && /Open or create a model first/.test(b.title)) &&
          ariaOk && subLabels.join(' / ') === 'HTML…|PDF… / HTML…|PDF…' && exMenu.querySelectorAll('[aria-haspopup]').length === 2 && subs.every((s) => s.menu.hidden) && !q('#btn-export-as') && !q('#export-formats') &&
          !q('#save-svg') && !/Save SVG/.test((q('main') as HTMLElement).textContent || '') && !/Save SVG/.test((q('header.topbar') as HTMLElement).textContent || ''),
        `${open} ${direct.join('|')} ${ariaOk} ${subLabels.join(' / ')} disabled=${formats.map((b) => b.disabled).join()}`,
      );
      {
        // no model: the keyboard stays on the button, the entries do nothing, and a submenu never opens (pressed, or asked directly)
        exBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        const nowhere = doc.activeElement === exBtn;
        for (const s of subs) {
          s.entry.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
          s.entry.click();
          app.setSubmenu(s.entry, true, true);
        }
        const neverOpen = subs.every((s) => s.menu.hidden && s.entry.getAttribute('aria-expanded') === 'false') && !subs.some((s) => s.menu.contains(doc.activeElement));
        check(
          'without a model the Export menu offers its seven entries (pictures, draw.io, the design report and the cable and port plan, the CSVs) disabled, with the reason; the keyboard cannot enter them and neither submenu opens; PDF is offered only for the two documents',
          nowhere && neverOpen && !exMenu.hidden && (exMenu.textContent || '').split('PDF').length === 3 && /Open or create a model first/.test((exMenu.querySelector('.menu-reason') as HTMLElement).textContent || ''),
          `${nowhere} ${neverOpen} ${!exMenu.hidden}`,
        );
        for (const b of formats) b.click();
      }
      const before = downloads.length;
      exBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      const closed = exMenu.hidden && exBtn.getAttribute('aria-expanded') === 'false';
      // one menu at a time, and the arrow keys move between the two menus
      click('#menu-btn');
      click('#export-btn');
      const oneOpen = menu!.hidden && !exMenu.hidden;
      exBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
      const toFile = !menu!.hidden && exMenu.hidden && doc.activeElement === q('#btn-new');
      (q('#btn-new') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      const toExport = menu!.hidden && !exMenu.hidden;
      (doc.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await tick(30);
      check('the disabled export does nothing; the Export menu closes with Escape; only one menu is open at a time and the left/right arrow keys switch between File and Export', downloads.length === before && closed && oneOpen && toFile && toExport && exMenu.hidden && menu!.hidden, `${downloads.length - before} ${closed} ${oneOpen} ${toFile} ${toExport}`);
    }

    // ------------------------------------------------ start screen
    {
      /** back to the start screen */
      const toStart = (): void => app.closeModel();
      const start = q('#empty') as HTMLElement;
      const shownNow = (e: HTMLElement | null): boolean => !!e && e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 0;
      const newBtn = q('#new-empty') as HTMLButtonElement;
      const openBtn = q('#open-empty') as HTMLButtonElement;
      const pick = q('#start-example') as HTMLSelectElement;
      const loadBtn = q('#start-load') as HTMLButtonElement;
      const startText = (start.textContent || '').replace(/\s+/g, ' ').trim();
      check(
        'start screen: the NetAtlas name with its logo and one sentence about the tool',
        doc.body.getAttribute('data-state') === 'empty' && shownNow(start) && (q('#empty h1') as HTMLElement).textContent === 'NetAtlas' && parseFloat(doc.defaultView!.getComputedStyle(q('#empty h1') as Element).fontSize) >= 24 &&
          shownNow(q('#empty .start-brand svg') as unknown as HTMLElement) && (q('#empty .start-tagline') as HTMLElement).textContent === 'Create and explore network architecture diagrams, fully offline.' && doc.querySelectorAll('#empty p').length === 2,
        startText,
      );
      const options = Array.prototype.map.call(pick.options, (o: HTMLOptionElement) => o.textContent) as string[];
      check(
        'start screen: three ways to begin — New model, Open model… (also the drop target), Load example from a picker',
        /^New model/.test((newBtn.textContent || '').trim()) && /^Open model…/.test((openBtn.textContent || '').trim()) && /Choose a YAML file, or drop one here/.test(openBtn.textContent || '') && /drop one here/.test(openBtn.textContent || '') && openBtn.classList.contains('start-drop') &&
          doc.defaultView!.getComputedStyle(openBtn).borderTopStyle === 'dashed' && (q('#empty label[for="start-example"]') as HTMLElement).textContent === 'Load example' && options[0] === 'Choose an example…' && options.length === 1 + EXAMPLES.length &&
          options.indexOf('Private house — three floors, Wi-Fi on VLANs (start here)') === 1 + shownExamples.findIndex((e) => e.name === 'private-house.yaml') && options.filter((o) => /start here/.test(o)).length === 1 && loadBtn.disabled && doc.querySelectorAll('#empty .start-card').length === 3 && [newBtn, openBtn, pick].every(shownNow),
        options.join(' | '),
      );
      const pickers = ['#start-example', '#ec-example'].map((id) => Array.from(doc.querySelectorAll(id + ' > optgroup')) as HTMLOptGroupElement[]);
      check(
        'the pickers of the start screen and of an empty model group the examples as the File menu does: the same categories in the same order, the same examples in each, every value the catalog number',
        pickers.every((gs) => gs.map((g) => g.label).join('|') === EXAMPLE_CATEGORIES.map((c) => c.label).join('|') &&
          gs.every((g, n) => Array.from(g.querySelectorAll('option')).map((o) => o.value).join() === EXAMPLES.map((e, i) => (e.category === EXAMPLE_CATEGORIES[n].id ? String(i) : '')).filter(Boolean).join())),
        pickers.map((gs) => gs.map((g) => `${g.label}: ${Array.from(g.querySelectorAll('option')).map((o) => o.value).join()}`).join(' | ')).join(' / '),
      );
      check(
        'start screen: no row of example links, no file names, no fixtures, no long description; the privacy note is one short line',
        !q('#empty .linkish') && !q('#empty [data-example]') && !q('#empty a') && !/\.ya?ml/.test(startText.replace('YAML', '')) && !/editor-new-network|minimal-edited|metro-ring-arranged/.test(startText) &&
          !/Content-Security-Policy|physical|logical|GRE|IPsec/i.test(startText) && startText.length - options.join('').length < 260 && ((q('#empty .start-note') as HTMLElement).textContent || '').length < 50,
        `${startText.length - options.join('').length} characters besides the example names: ${startText}`,
      );
      // keyboard: every action is a native control, reachable with Tab in reading order
      const order = Array.prototype.filter.call(doc.querySelectorAll('#empty button, #empty select, #empty a, #empty input'), (e: HTMLElement) => e.tabIndex >= 0) as HTMLElement[];
      newBtn.focus();
      const focusable = doc.activeElement === newBtn;
      pick.focus();
      check(
        'start screen: all actions are keyboard-accessible (buttons and a select, in reading order, with visible names)',
        order.map((e) => e.id).join() === 'new-empty,open-empty,start-example,start-load,start-help' && focusable && doc.activeElement === pick && newBtn.tagName === 'BUTTON' && openBtn.tagName === 'BUTTON' && pick.tagName === 'SELECT' &&
          !!pick.labels && pick.labels.length === 1 && loadBtn.textContent === 'Load',
        order.map((e) => e.id).join(),
      );

      // New model: an empty model, and straight into the editor
      newBtn.click();
      await tick(10);
      check(
        'start screen → New model creates an empty model and opens it in the editor',
        doc.body.getAttribute('data-state') === 'loaded' && !shownNow(start) && !!app.mdoc && app.mdoc.origin === 'new' && app.mdoc.exportText() === 'netatlas: 1\ntitle: New network\n' && !!q('[data-tab="edit"].active') &&
          !!q('#side-body [data-p=\'["title"]\']') && !app.mdoc.dirty,
      );
      toStart();

      // Open model…: the file picker of the existing loader (this browser has no open picker of its own)
      const inputClick = HTMLInputElement.prototype.click;
      let pickerOpened = 0;
      HTMLInputElement.prototype.click = function (this: HTMLInputElement): void {
        if (this.id === 'file') pickerOpened++;
      };
      openBtn.click();
      await tick(10);
      HTMLInputElement.prototype.click = inputClick;
      check('start screen → Open model… opens the file picker (for .yaml / .yml files)', pickerOpened === 1 && /\.yaml/.test((q('#file') as HTMLInputElement).accept) && doc.body.getAttribute('data-state') === 'empty');

      // drag and drop: the page takes over every drag, so the browser never navigates to a dropped file
      const dragEvent = (type: string, files: File[], text?: string): DragEvent => {
        const dt = new DataTransfer();
        for (const f of files) dt.items.add(f);
        if (text !== undefined) dt.setData('text/plain', text);
        return new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt });
      };
      /**
       * Drop, and wait until the file has been read and handled: for the load itself, never for a number of ticks (`inRealTime`).
       * Only the wait for the load to begin is bounded, so a drop that opens nothing fails its check instead of hanging; each of its
       * rounds reads a Blob, which takes real time too.
       */
      const dropFile = async (target: EventTarget, e: DragEvent): Promise<void> => {
        const loads: Array<Promise<unknown>> = [];
        const loadFile = app.loadFile;
        app.loadFile = (...args) => {
          const load = loadFile.apply(app, args);
          loads.push(load);
          return load;
        };
        try {
          target.dispatchEvent(e);
          for (let n = 0; n < 500 && !loads.length; n++) {
            await inRealTime(new Blob(['x']).arrayBuffer());
            await tick(10);
          }
          await inRealTime(Promise.all(loads));
        } finally {
          app.loadFile = loadFile;
        }
      };
      const idleBg = doc.defaultView!.getComputedStyle(openBtn).backgroundColor;
      const over = dragEvent('dragover', [new File(['x'], 'x.yaml')]);
      (q('#side') as HTMLElement).dispatchEvent(over);
      const marked = doc.body.classList.contains('dropping') && doc.defaultView!.getComputedStyle(openBtn).backgroundColor !== idleBg && doc.defaultView!.getComputedStyle(q('#drop-hint') as Element).display === 'none';
      doc.dispatchEvent(new DragEvent('dragleave', { bubbles: true }));
      check('dragging a file over the page marks the "Open model…" card as the drop target; the drag is taken over by the page', over.defaultPrevented && marked && !doc.body.classList.contains('dropping'), `${over.defaultPrevented} ${marked}`);

      const good = dragEvent('drop', [new File([exampleNamed('minimal.yaml')!.text], 'dropped.yaml', { type: 'application/yaml' })]);
      await dropFile(q('header.topbar') as HTMLElement, good);
      check(
        'dropping a YAML file anywhere on the page opens it (the same loader as the file picker); the browser does not navigate; without a writable file handle Save model stays unavailable',
        good.defaultPrevented && !!app.mdoc && app.mdoc.fileName === 'dropped.yaml' && app.mdoc.origin === 'file' && app.mdoc.valid && doc.body.getAttribute('data-state') === 'loaded' && !app.linked && (q('#btn-save') as HTMLButtonElement).disabled && !(q('#btn-save-as') as HTMLButtonElement).disabled && app.fileState().kind === 'unlinked',
        `${good.defaultPrevented} ${app.mdoc ? app.mdoc.fileName + ' ' + app.mdoc.origin : 'no model'} ${doc.body.getAttribute('data-state')} files=${good.dataTransfer ? good.dataTransfer.files.length : -1}`,
      );
      toStart();

      const bad = dragEvent('drop', [new File(['netatlas: 1\ndevices:\n  - &x {id: a}\n'], 'broken.yaml')]);
      await dropFile(openBtn, bad);
      const errText = (q('#errors') as HTMLElement).textContent || '';
      check(
        'an invalid file gives clear feedback: what could not be opened, where and why, and how to go on',
        bad.defaultPrevented && doc.body.getAttribute('data-state') === 'error' && !app.mdoc && shownNow(q('#errors')) && /Could not open broken\.yaml/.test(errText) && /line 3/i.test(errText) && /anchor/.test(errText) &&
          textsOf('#errors .error-actions button').join('|') === 'Open another model…|New model|Back to the start screen',
        errText.slice(0, 300),
      );
      const notYaml = dragEvent('drop', [new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0xff, 0xfe, 0x00, 0x01])], 'picture.png', { type: 'image/png' })]);
      await dropFile(doc.body, notYaml);
      const pngText = (q('#errors') as HTMLElement).textContent || '';
      click('#errors [data-act-top="start"]');
      check('a file that is not YAML at all is refused the same way, and "Back to the start screen" returns', notYaml.defaultPrevented && /Could not open picture\.png/.test(pngText) && doc.body.getAttribute('data-state') === 'empty' && shownNow(start) && !app.mdoc, pngText.slice(0, 200));
      const textDrop = dragEvent('drop', [], 'some text dragged from another window');
      (q('#canvas-wrap') as HTMLElement).dispatchEvent(textDrop);
      await tick(10);
      check('dropping something that is not a file (a link, text) changes nothing and says so', textDrop.defaultPrevented && doc.body.getAttribute('data-state') === 'empty' && /drop a YAML file/.test(q('#toast')!.textContent || '') && !(q('#toast') as HTMLElement).hidden);

      // Load example: choose, then load
      pick.value = '0';
      pick.dispatchEvent(new Event('change', { bubbles: true }));
      const browsing = doc.body.getAttribute('data-state') === 'empty' && !loadBtn.disabled;
      loadBtn.click();
      await tick(10);
      check('start screen → Load example: choosing enables "Load", and only "Load" (or Enter) opens the example', browsing && !!app.mdoc && app.mdoc.fileName === EXAMPLES[0].name && app.mdoc.origin === 'example' && pick.value === '' && loadBtn.disabled && !shownNow(start));
      toStart();
      pick.value = '2';
      pick.dispatchEvent(new Event('change', { bubbles: true }));
      pick.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await tick(10);
      check('… with the keyboard: Enter on the chosen example loads it', !!app.mdoc && app.mdoc.fileName === EXAMPLES[2].name);

      // replacing a model with unsaved changes is confirmed first, also for a dropped file
      app.mdoc!.setText(['title'], 'Unsaved work');
      const replacing = dragEvent('drop', [new File([EXAMPLES[0].text], 'other.yaml')]);
      doc.body.dispatchEvent(replacing);
      await tick(20);
      const asked = !!q('#modal[open]') && /Unsaved changes/.test(q('#modal')!.textContent || '') && /Opening the dropped file/.test(q('#modal')!.textContent || '');
      await answerDialog('cancel');
      await tick(30);
      check('a drop onto a model with unsaved changes asks first; Cancel keeps the model', replacing.defaultPrevented && asked && app.mdoc!.fileName === EXAMPLES[2].name && app.mdoc!.text(['title']) === 'Unsaved work' && app.mdoc!.dirty);
      app.mdoc!.undo();
      app.mdoc!.markSaved();

      // Export: enabled with a diagram, and it exports the view that is selected
      const exBtn = q('#export-btn') as HTMLButtonElement;
      const exMenu = q('#export-menu') as HTMLElement;
      const fileBtn = q('#menu-btn') as HTMLButtonElement;
      const fileMenu = q('#main-menu') as HTMLElement;
      const key = (target: HTMLElement, k: string): void => void target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
      (app as unknown as { updateChrome(): void }).updateChrome();
      {
        // the submenu of the File menu ("Open example ▸", ux2-menus; it was "Export view as…" before the Export menu became flat):
        // pointer and touch: a press on the entry opens the submenu in place and keeps the menu; nothing depends on hovering
        const item = q('#btn-examples') as HTMLButtonElement;
        const sub = q('#menu-examples') as HTMLElement;
        const shown = Array.from(sub.querySelectorAll('button')) as HTMLElement[];
        const [first, second] = shown;
        click('#menu-btn');
        for (const type of ['pointerenter', 'mouseenter', 'mouseover', 'pointermove']) item.dispatchEvent(new MouseEvent(type, { bubbles: true }));
        const notOnHover = sub.hidden;
        item.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
        const byPress = !sub.hidden && !fileMenu.hidden && item.getAttribute('aria-expanded') === 'true';
        const sr = sub.getBoundingClientRect();
        const mr2 = fileMenu.getBoundingClientRect();
        const ir = item.getBoundingClientRect();
        const last = shown[shown.length - 1];
        // the submenu can be taller than the window: the menu scrolls then, with the entry and the first example in view, and the last one within reach
        const starts = ir.top >= mr2.top - 0.5 && first.getBoundingClientRect().bottom <= mr2.bottom + 0.5;
        last.scrollIntoView({ block: 'nearest' });
        const lr = last.getBoundingClientRect();
        const reaches = lr.top >= mr2.top - 0.5 && lr.bottom <= mr2.bottom + 0.5;
        const inside = sr.height > 40 && sr.top >= ir.bottom - 1 && starts && reaches && sr.left >= mr2.left && sr.right <= mr2.right + 0.5 && mr2.right <= doc.documentElement.clientWidth && mr2.bottom <= doc.documentElement.clientHeight;
        const sizes = [first, second].map((x) => x.getBoundingClientRect().height);
        item.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
        const toggled = sub.hidden && !fileMenu.hidden && item.getAttribute('aria-expanded') === 'false';
        item.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
        click('#menu-btn');
        const collapsed = fileMenu.hidden && sub.hidden && item.getAttribute('aria-expanded') === 'false';
        check(
          '"Open example" opens its submenu (the examples) when pressed, not on hover; the submenu opens inside the menu, within the window (the menu scrolls to its last entry; the pressed entry stays in view), with equally tall entries; pressing again closes it, and it is closed when the menu closes',
          notOnHover && byPress && inside && sizes[0] > 24 && sizes[0] === sizes[1] && toggled && collapsed,
          `${notOnHover} ${byPress} ${inside} (starts ${starts}, reaches ${reaches}) ${sizes.join('/')} ${toggled} ${collapsed}`,
        );
        // keyboard: arrow down onto the entry, arrow right (or Enter/Space, a click without a pointer) opens and enters the submenu
        fileBtn.focus();
        key(fileBtn, 'ArrowDown');
        (q('#btn-close') as HTMLElement).focus();
        key(doc.activeElement as HTMLElement, 'ArrowDown');
        const onEntry = doc.activeElement === item && sub.hidden;
        key(item, 'ArrowDown');
        const staysOut = doc.activeElement !== first && sub.hidden;
        (q('#btn-close') as HTMLElement).focus();
        key(doc.activeElement as HTMLElement, 'ArrowDown');
        key(item, 'ArrowRight');
        const entered = !sub.hidden && doc.activeElement === first;
        key(doc.activeElement as HTMLElement, 'ArrowDown');
        const toSecond = doc.activeElement === second;
        key(doc.activeElement as HTMLElement, 'ArrowUp');
        const back = doc.activeElement === first;
        key(doc.activeElement as HTMLElement, 'ArrowUp');
        const toEntry = doc.activeElement === item && !sub.hidden;
        // down through every example in the order shown: the headings are passed over, and a group's first example shows its heading too
        const walked: string[] = [];
        const unseen: string[] = [];
        for (const b of shown) {
          key(doc.activeElement as HTMLElement, 'ArrowDown');
          const at = doc.activeElement as HTMLElement;
          walked.push(at.getAttribute('data-example') || at.id || at.tagName);
          const box = fileMenu.getBoundingClientRect();
          const r = at.getBoundingClientRect();
          if (at !== b || r.top < box.top - 0.5 || r.bottom > box.bottom + 0.5) unseen.push(b.textContent || '');
        }
        const wanted = EXAMPLE_CATEGORIES.map((c) => EXAMPLES.map((e, i) => (e.category === c.id ? String(i) : '')).filter(Boolean)).reduce((a, b) => a.concat(b), []);
        check('the arrow keys go through the examples in the order shown, category by category, each scrolled into view; no heading takes the focus', walked.length === EXAMPLES.length && walked.join() === wanted.join() && unseen.length === 0, `${walked.join()} (${unseen.join(', ')})`);
        // … and upwards, where the menu scrolls back: the heading above a group's first example is shown with it
        const headless: string[] = [];
        for (let n = shown.length - 2; n >= 0; n--) {
          key(doc.activeElement as HTMLElement, 'ArrowUp');
          const head = shown[n].previousElementSibling as HTMLElement;
          if (doc.activeElement !== shown[n] || (head.classList.contains('ex-cat') && head.getBoundingClientRect().top < fileMenu.getBoundingClientRect().top - 0.5)) headless.push(shown[n].textContent || '');
        }
        check('… and back up: a category’s first example comes into view with its heading', shown.length === EXAMPLES.length && headless.length === 0, headless.join(', '));
        item.focus();
        key(item, 'ArrowRight');
        key(doc.activeElement as HTMLElement, 'ArrowLeft');
        const left = sub.hidden && doc.activeElement === item && !fileMenu.hidden;
        item.click(); // Enter or Space on a button is a click without a pointer position
        const byEnter = !sub.hidden && doc.activeElement === first;
        key(doc.activeElement as HTMLElement, 'Escape');
        const escSub = sub.hidden && doc.activeElement === item && !fileMenu.hidden;
        key(item, 'Escape');
        const escMenu = fileMenu.hidden && doc.activeElement === fileBtn;
        check(
          'keyboard: arrow keys reach "Open example"; arrow right, Enter or Space open the submenu and move into it; up/down move through the examples; arrow left or Escape return to the entry, Escape again closes the menu',
          onEntry && staysOut && entered && toSecond && back && toEntry && left && byEnter && escSub && escMenu,
          [onEntry, staysOut, entered, toSecond, back, toEntry, left, byEnter, escSub, escMenu].join(' '),
        );
      }
      {
        // the Export menu with a diagram: seven entries, the two documents opening a submenu (HTML…, PDF…) as File → Open example does
        const top = ['#btn-export-png', '#btn-export-svg', '#btn-export-drawio', '#btn-export-report-formats', '#btn-export-cableplan-formats', '#btn-export-cables', '#btn-export-ports'].map((x) => q(x) as HTMLButtonElement);
        const subs = [
          { entry: q('#btn-export-report-formats') as HTMLButtonElement, menu: q('#menu-export-report') as HTMLElement, items: ['#btn-export-report', '#btn-export-report-pdf'].map((x) => q(x) as HTMLButtonElement) },
          { entry: q('#btn-export-cableplan-formats') as HTMLButtonElement, menu: q('#menu-export-cableplan') as HTMLElement, items: ['#btn-export-cableplan', '#btn-export-cableplan-pdf'].map((x) => q(x) as HTMLButtonElement) },
        ];
        const [png, , drawio] = top;
        const last = top[top.length - 1];
        click('#export-btn');
        const closedAtFirst = subs.every((s) => s.menu.hidden && s.entry.getAttribute('aria-expanded') === 'false');
        exBtn.focus();
        key(exBtn, 'ArrowDown');
        const onPng = doc.activeElement === png;
        // ArrowDown visits the seven entries in order, never into a closed submenu
        let walks = onPng;
        for (let i = 1; i < top.length; i++) {
          key(top[i - 1], 'ArrowDown');
          if (doc.activeElement !== top[i]) walks = false;
        }
        key(last, 'ArrowDown');
        const wraps = doc.activeElement === png;
        key(png, 'ArrowUp');
        const back = doc.activeElement === last;
        // each submenu: arrow right opens it and enters its first entry, down/up walk it, arrow left returns to its entry;
        // Enter (a click without a pointer) opens it too, Escape returns to the entry, a press opens it and keeps the menu
        const walked: string[] = [];
        for (const s of subs) {
          s.entry.focus();
          key(s.entry, 'ArrowRight');
          const entered = !s.menu.hidden && s.entry.getAttribute('aria-expanded') === 'true' && doc.activeElement === s.items[0] && s.menu.getBoundingClientRect().height > 20;
          key(s.items[0], 'ArrowDown');
          const second = doc.activeElement === s.items[1];
          key(s.items[1], 'ArrowUp');
          const first = doc.activeElement === s.items[0];
          key(s.items[0], 'ArrowLeft');
          const left = s.menu.hidden && doc.activeElement === s.entry && !exMenu.hidden && s.entry.getAttribute('aria-expanded') === 'false';
          s.entry.click();
          const byEnter = !s.menu.hidden && doc.activeElement === s.items[0];
          key(s.items[0], 'Escape');
          const escSub = s.menu.hidden && doc.activeElement === s.entry && !exMenu.hidden;
          s.entry.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
          const byPress = !s.menu.hidden && !exMenu.hidden && s.items.every((b) => !b.disabled && b.getClientRects().length > 0);
          s.entry.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
          const toggled = s.menu.hidden;
          walked.push([entered, second, first, left, byEnter, escSub, byPress, toggled].join('/'));
        }
        // the focus is visible on a submenu entry (the menu's own focus style), its text is not faded
        subs[0].entry.focus();
        key(subs[0].entry, 'ArrowRight');
        const cs = doc.defaultView!.getComputedStyle(subs[0].items[0]);
        const visibleFocus = doc.activeElement === subs[0].items[0] && subs[0].items[0].matches(':focus-visible') && cs.backgroundColor !== doc.defaultView!.getComputedStyle(subs[0].items[1]).backgroundColor && cs.opacity === '1';
        key(subs[0].items[0], 'ArrowLeft');
        key(subs[0].entry, 'Escape');
        const escMenu = exMenu.hidden && doc.activeElement === exBtn && subs.every((s) => s.menu.hidden);
        check(
          'with a diagram, the Export menu’s seven entries and the four submenu entries are enabled, the pictures name the view; the arrow keys walk the seven in order, over the separator (wrapping); arrow right or Enter open "Design report" and "Cable and port plan" and move into HTML…/PDF…, arrow left or Escape return to the entry, a press toggles the submenu and keeps the menu; Escape closes the menu',
          top.concat(...subs.map((s) => s.items)).every((b) => !b.disabled) && subs.every((s) => /HTML or a PDF/.test(s.entry.title)) && /logical|physical/.test(png.title) && /whole model/.test(drawio.title) &&
            closedAtFirst && onPng && walks && wraps && back && walked.every((w) => !/false/.test(w)) && visibleFocus && escMenu,
          [top.map((b) => b.disabled).join('/'), png.title, closedAtFirst, onPng, walks, wraps, back, walked.join(' '), visibleFocus, escMenu].join(' '),
        );
      }
      {
        // the Filters popover (TB-10): three sections, each a group named by its button; a closed section is one line with its summary
        app.pinToolbarLevel(4);
        await tick();
        const popBtn = q('#filters-pop-btn') as HTMLButtonElement;
        const pop = q('#filters-pop') as HTMLElement;
        popBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
        const focusFirst = !pop.hidden && doc.activeElement === q('#devices-btn');
        const groups = ['.devices-wrap', '.types-wrap', '#fp-show'].map((x) => q('#filters-pop ' + x) as HTMLElement | null);
        const named = groups.every((g) => !!g && g.getAttribute('role') === 'group' && !!doc.getElementById(g.getAttribute('aria-labelledby') || '') && g.getBoundingClientRect().height > 0);
        const sumOf = (id: string): string => (q(id) as HTMLElement).textContent!.replace(/\s+/g, ' ').trim();
        const before = sumOf('#fp-show-btn');
        const body = q('#fp-show-body') as HTMLElement;
        const shownLabels = !!q('#fp-show-body #opt-labels') && !body.hidden;
        const labels = q('#opt-labels') as HTMLInputElement;
        labels.click();
        const after = sumOf('#fp-show-btn');
        labels.click();
        const again = sumOf('#fp-show-btn');
        click('#fp-show-btn');
        const folded = body.hidden && (q('#fp-show-btn') as HTMLElement).getAttribute('aria-expanded') === 'false' && /^Show: all on/.test(sumOf('#fp-show-btn'));
        click('#fp-show-btn');
        const summaries = /^Devices: all/.test(sumOf('#devices-btn')) && /^Device types: All/.test(sumOf('#types-btn'));
        check(
          'the Filters popover has three sections (Devices, Device types, Show), each a named group whose button is its one-line summary ("Devices: all …", "Device types: All", "Show: all on" / "Show: 1 off"); Show folds; the focus goes to the first control',
          focusFirst && named && /^Show: all on/.test(before) && shownLabels && /^Show: 1 off/.test(after) && /^Show: all on/.test(again) && folded && !body.hidden && summaries,
          [focusFirst, named, before, shownLabels, after, again, folded, summaries].join(' | '),
        );
        popBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        app.pinToolbarLevel(null);
        await tick();
      }
      const names: string[] = [];
      const same: boolean[] = [];
      for (const view of ['logical', 'physical']) {
        click(`[data-view-btn="${view}"]`);
        for (const fmt of ['svg', 'png']) {
          const b = q('#btn-export-' + fmt) as HTMLButtonElement;
          click('#export-btn');
          const enabled = !b.disabled && new RegExp(view).test(b.title);
          const expected = app.exportSvg();
          const had = downloads.length;
          b.click();
          const closedAtOnce = exMenu.hidden;
          for (let n = 0; n < 300 && downloads.length === had; n++) await tick(10);
          const got = downloads.length > had ? downloads[downloads.length - 1] : undefined;
          if (got) await got.ready;
          names.push(got ? got.name : '?');
          const said = new RegExp(`Exported “datacenter-evpn-${view}\\.${fmt}”`).test(q('#toast')!.textContent || '');
          if (fmt === 'svg') same.push(enabled && closedAtOnce && said && !!got && got.text === expected && new RegExp(`Legend — ${view} view`).test(got.text) && new RegExp(`Networks — ${view} view`).test(got.text) && /class="svg-legend"/.test(got.text) && /class="svg-networks"/.test(got.text));
          else same.push(enabled && closedAtOnce && said && !!got && pictures.has(got.name) && pictures.get(got.name)!.size > 1000);
        }
      }
      check(
        'Export view as SVG… / PNG… exports whichever view is selected, named after the model and the view; the SVG has the same content as before (legend and Networks box); the menu closes and a message names the file',
        names.join() === 'datacenter-evpn-logical.svg,datacenter-evpn-logical.png,datacenter-evpn-physical.svg,datacenter-evpn-physical.png' && same.every((x) => x) && exMenu.hidden && downloads.length === downloads.filter((d) => d.name).length,
        names.join() + ' ' + same.join(),
      );
      check('the zoom bar has only zoom controls left, and Focus on the selection', textsOf('.zoombar button').join('|') === '+|−|Fit|◎ Focus' && !q('.zoombar #save-svg'), textsOf('.zoombar button').join('|'));
      toStart();
    }

    // ------------------------------------------------ File → Copy link to this model
    {
      const copyBtn = q('#btn-copy-link') as HTMLButtonElement;
      const open = !!app.mdoc;
      const st = app.command('file.copylink')!.state(app);
      const labelOk = q('#btn-copy-link .mi-label')!.textContent === 'Copy link to this model';
      check(
        'File → Copy link to this model is a command (file.copylink, also in the palette) that is available exactly while a model is open and says why it is not otherwise',
        open === !copyBtn.disabled && st.enabled === open && labelOk && (open || /Open or create a model first/.test(copyBtn.title)),
        `open ${open}, button ${copyBtn.disabled ? 'disabled' : 'enabled'}, state ${JSON.stringify(st)}`,
      );
    }
    // ------------------------------------------------ File → Copy view-only link, Allow editing (view-only mode)
    {
      const open = !!app.mdoc;
      const viewBtn = q('#btn-copy-view-link') as HTMLButtonElement;
      const allowBtn = q('#btn-allow-edit') as HTMLButtonElement;
      const view = app.command('file.copyviewlink')!.state(app);
      const allow = app.command('file.allowedit')!.state(app);
      check(
        'File → Copy view-only link follows the open model; File → Allow editing is available only in view-only mode and says why it is not; the "View only" marker shows only then',
        open === !viewBtn.disabled && view.enabled === open && allow.enabled === app.isViewOnly() && allowBtn.disabled === !app.isViewOnly() && (app.isViewOnly() || /Only while the model is view only/.test(allowBtn.title)) && (q('#view-pill') as HTMLElement).hidden === !app.isViewOnly(),
        `open ${open}, view-only ${app.isViewOnly()}, ${JSON.stringify([view, allow])}`,
      );
    }
    // ------------------------------------------------ File → Close model
    {
      const closeBtn = q('#btn-close') as HTMLButtonElement;
      const onStart = (): boolean => doc.body.getAttribute('data-state') === 'empty' && !app.mdoc && !app.session && (q('#empty') as HTMLElement).getBoundingClientRect().height > 0;
      const dialogText = (): string => (q('#modal[open]') ? q('#modal')!.textContent || '' : '');
      const buttons = (): string => textsOf('#modal[open] .modal-btns button').join('|');
      const choose = async (): Promise<void> => {
        click('#menu-btn');
        closeBtn.click();
        await tick(20);
      };

      // a clean model closes at once: a new model, an opened file and an example alike
      const clean: string[] = [];
      click('#btn-new');
      await tick(10);
      const enabled = !closeBtn.disabled;
      await choose();
      clean.push(`new:${!q('#modal[open]') && onStart()}`);
      await app.loadFile(new File([exampleNamed('minimal.yaml')!.text], 'mine.yaml'));
      {
        // with a model open the groups are there: View, Auto-arrange and Filters, visible, in the one-row header (not in a menu)
        const hd = q('header.topbar') as HTMLElement;
        const lvl = hd.getAttribute('data-tb');
        const inRow = (sel: string): boolean => {
          const e = q(sel) as HTMLElement | null;
          return !!e && e.getBoundingClientRect().width > 10 && e.getBoundingClientRect().bottom <= hd.getBoundingClientRect().bottom && !e.closest('.dropdown');
        };
        check(
          'with a model open, View and Auto-arrange are visible direct controls of the header (at level 0, or Arrange in its popover button at a narrower level), and the header is one row',
          hd.getBoundingClientRect().height < 60 && inRow('[data-view-btn="physical"]') && inRow('[data-view-btn="logical"]') && (lvl === '0' ? ['default', 'compact', 'structured'].every((st) => inRow('#btn-arrange-' + st)) : inRow('#arrange-menu-btn') || Number(lvl) >= 3),
          `level ${lvl}, height ${hd.getBoundingClientRect().height}`,
        );
      }
      await choose();
      clean.push(`file:${!q('#modal[open]') && onStart()}`);
      app.loadExample(0);
      await choose();
      clean.push(`example:${!q('#modal[open]') && onStart()}`);
      check('Close model is available once a model is open, and a model without unsaved changes closes at once and shows the start screen (new model, opened file, example)', enabled && closeBtn.disabled && clean.join() === 'new:true,file:true,example:true' && (q('#main-menu') as HTMLElement).hidden, clean.join());

      // unsaved changes: three choices. Cancel leaves the model and the editor untouched.
      await app.loadFile(new File([exampleNamed('minimal.yaml')!.text], 'mine.yaml'));
      app.select('device:r1');
      await setField('#side-body [data-p=\'["devices",0,"label"]\']', 'Router one');
      click('[data-view-btn="logical"]');
      const kept = app.mdoc;
      const stateBefore = [app.exportText(), app.session!.state.view, app.session!.state.selected, (q('[data-tab].active') as HTMLElement).getAttribute('data-tab'), kept!.canUndo(), (q('#side-body [data-p=\'["devices",0,"label"]\']') as HTMLTextAreaElement).value].join('|');
      const had = downloads.length;
      await choose();
      const asked = dialogText();
      const offered = buttons();
      check(
        'closing a model with unsaved changes asks: Cancel, Discard changes, or Save as and close… (the model is not linked to a file); in a browser without a save picker it says that a copy is downloaded first',
        /Close the model with unsaved changes\?/.test(asked) && offered === 'Cancel|Discard changes|Save as and close…' && /“mine\.yaml” has changes that have not been saved/.test(asked) && /“Save as and close…” downloads a copy of the model first \(this browser can’t save to a file you choose\)/.test(asked) &&
          !/save (it )?(back )?to the original|overwrite the original/i.test(asked),
        offered + ' // ' + asked,
      );
      await answerDialog('cancel');
      await tick(30);
      const stateAfter = [app.exportText(), app.session!.state.view, app.session!.state.selected, (q('[data-tab].active') as HTMLElement).getAttribute('data-tab'), app.mdoc!.canUndo(), (q('#side-body [data-p=\'["devices",0,"label"]\']') as HTMLTextAreaElement).value].join('|');
      check('Cancel leaves the model and the editor untouched (same model, still unsaved, same view, selection, tab and form; nothing downloaded)', app.mdoc === kept && kept!.dirty && stateAfter === stateBefore && downloads.length === had && doc.body.getAttribute('data-state') === 'loaded');
      // Escape is Cancel
      await choose();
      (q('#modal') as HTMLElement).dispatchEvent(new Event('cancel', { cancelable: true }));
      await tick(30);
      check('… and so does Escape', app.mdoc === kept && kept!.dirty && !q('#modal[open]'));

      // Save as and close: here a copy is downloaded first (the dialog says so, and that the opened file is not changed), then the start screen
      const yaml = app.exportText();
      await choose();
      await answerDialog('save');
      const copyText = dialogText();
      await answerDialog('download');
      for (let n = 0; n < 40 && downloads.length === had; n++) await tick(10);
      const got = downloads[downloads.length - 1];
      if (got) await got.ready;
      check(
        'Save as and close… downloads the current YAML as a copy (a new file, not the original name; the opened file is not changed) and then shows the start screen',
        downloads.length === had + 1 && !!got && got.name === 'mine-edited.yaml' && got.text === yaml && /label: Router one/.test(got.text) && onStart() && /Downloaded a copy, “mine-edited\.yaml”/.test(q('#toast')!.textContent || '') &&
          /can’t save to a file you choose/.test(copyText) && /“mine\.yaml” on your disk is not changed/.test(copyText) && /not linked to this model/.test(copyText),
        got ? got.name : 'no download',
      );

      // Discard changes: nothing is exported
      app.loadExample(2);
      app.mdoc!.setText(['title'], 'Changed example');
      (app as unknown as { updateChrome(): void }).updateChrome();
      await choose();
      const exampleText = dialogText();
      await answerDialog('discard');
      await tick(30);
      check('Discard changes closes without exporting; for an example the prompt does not talk about an opened file', onStart() && downloads.length === had + 1 && /“datacenter-evpn\.yaml” has changes/.test(exampleText) && /downloads a copy of the model first/.test(exampleText) && !/file you opened|on your disk/.test(exampleText), exampleText);
      // a new model that was edited is asked about too, and keeps its errors in view
      click('#btn-new');
      await tick(10);
      app.mdoc!.addEntity('relation');
      (app as unknown as { afterEdit(n?: string): void }).afterEdit();
      await choose();
      const newText = dialogText();
      await answerDialog('cancel');
      await tick(20);
      check('a new model with unsaved changes is asked about as well, and the prompt mentions its validation errors', /“new-network\.yaml” has changes/.test(newText) && /The model has \d+ validation errors?\./.test(newText) && !!app.mdoc && app.mdoc.origin === 'new');
      app.mdoc!.markSaved();

      // closing clears what belonged to the model, so the next one starts clean
      app.loadExample(0);
      click('[data-view-btn="logical"]');
      app.select('device:hq-rtr1');
      click('#outline [data-act="fold-all"]');
      click('#find-btn');
      click('#btn-outline-filter');
      const filter = q('#outline [data-t="outline-filter"]') as HTMLInputElement;
      filter.value = 'hq';
      filter.dispatchEvent(new Event('input', { bubbles: true }));
      (q('#search') as HTMLInputElement).value = 'hq';
      (q('#search') as HTMLInputElement).dispatchEvent(new Event('input', { bubbles: true }));
      (q('#opt-networks') as HTMLInputElement).click();
      click('#zoom-in');
      click('[data-tab="yaml"]');
      await choose();
      const gone = onStart() && doc.querySelectorAll('#viewport *').length === 0 && (q('#search') as HTMLInputElement).value === '' && (q('#search-results') as HTMLElement).hidden && doc.body.getAttribute('data-view') === 'none';
      app.loadExampleNamed('minimal.yaml');
      const foldedNow = (Array.prototype.map.call(doc.querySelectorAll('#outline [data-section]'), (e: Element) => e.getAttribute('data-section') + '=' + e.getAttribute('data-folded')) as string[]).join();
      check(
        'closing clears the selection and the view state: the next model opens in the physical view with nothing selected, no filter, default folding, all protocols and networks shown',
        gone && app.session!.state.view === 'physical' && app.session!.state.selected === null && app.session!.state.showNetworks && app.session!.state.hiddenProtocols.size === 0 && !(q('#outline .ol-ctx-hint') || { textContent: '' }).textContent &&
          !q('#outline [data-t="outline-filter"]') && !app.findOpen && foldedNow === 'device=false,link=true,network=false,relation=false,interconnect=false,group=false,protocol=true' && !q('[data-tab="yaml"].active') && !!q('[data-tab="edit"].active') && !app.mdoc!.dirty,
        `${gone} ${app.session!.state.view} ${app.session!.state.selected} ${foldedNow}`,
      );
      app.closeModel();
    }

    // ------------------------------------------------ + Port Range
    {
      click('#btn-new');
      await tick(10);
      click('#outline [data-act="add-entity"][data-kind="device"]');
      await tick();
      const m = (): ModelDoc => app.mdoc as ModelDoc;
      const ports = (): string[] => m().result.model!.devices[0].interfaces.map((i) => i.id);
      const type = async (sel: string, value: string): Promise<void> => {
        const i = q(sel) as HTMLInputElement;
        i.value = value;
        i.dispatchEvent(new Event('input', { bubbles: true }));
        await tick();
      };
      const create = (): HTMLButtonElement => q('#modal[open] [data-value="create"]') as HTMLButtonElement;
      const preview = (): string => (q('#range-preview') || { textContent: '' }).textContent || '';
      const head = '#side-body [data-list="interfaces"] .sub-head';
      check(
        '"+ Port Range" sits beside "+ Interface" in the Physical interfaces section',
        textsOf(head + ' button').join('|') === '+ Interface|+ Port Range' && !q('#side-body [data-list="logical"] [data-act="add-range"]'),
        textsOf(head + ' button').join('|'),
      );
      click(head + ' [data-act="add-range"]');
      await tick(20);
      check(
        'it asks for From and To names; nothing can be created until the range is valid',
        /Add a range of physical interfaces/.test(q('#modal')!.textContent || '') && !!q('#range-from') && !!q('#range-to') && textsOf('#modal .range-form label').join('|') === 'From|To' && create().disabled && doc.activeElement === q('#range-from') &&
          q('#range-preview')!.getAttribute('data-state') === 'empty',
      );
      await type('#range-from', 'ge 1/1');
      await type('#range-to', 'ge 1/24');
      const list = (q('#range-preview .range-list') || { textContent: '' }).textContent || '';
      check(
        'the preview lists the ports that will be created before anything is committed (ge 1/1 … ge 1/24), and says how they are stored',
        q('#range-preview')!.getAttribute('data-state') === 'ok' && /^24 physical interfaces will be created:/.test(preview()) && list.split(', ').length === 24 && /^ge 1\/1, ge 1\/2, ge 1\/3,/.test(list) && /ge 1\/23, ge 1\/24$/.test(list) &&
          /the ids are ge-1\/1 … ge-1\/24/.test(preview()) && !create().disabled && create().textContent === 'Create 24 ports' && ports().length === 0 && m().canUndo() === 'Add device',
        preview(),
      );
      const errors: string[] = [];
      for (const [a, b] of [['ge 1/1', 'ge 2/24'], ['ge 1/24', 'ge 1/1'], ['uplink', 'ge 1/24'], ['p1', 'p5000']]) {
        await type('#range-from', a);
        await type('#range-to', b);
        errors.push(`${q('#range-preview')!.getAttribute('data-state')}:${create().disabled}:${preview()}`);
      }
      (q('#range-to') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await tick(10);
      check(
        'invalid ranges show a clear error and cannot be created: different prefixes, reversed numbers, no port number, too large',
        errors.length === 4 && errors.every((x) => /^error:true:/.test(x)) && /must be the same in both names/.test(errors[0]) && /must be lower than the last/.test(errors[1]) && /does not end in a port number/.test(errors[2]) && /at most 256/.test(errors[3]) &&
          !!q('#modal[open]') && ports().length === 0,
        errors.join(' || '),
      );
      await answerDialog('cancel');
      await tick(20);
      check('Cancel creates nothing', ports().length === 0 && m().canUndo() === 'Add device' && !q('#modal[open]'));

      click(head + ' [data-act="add-range"]');
      await tick(20);
      await type('#range-from', 'ge 1/1');
      await type('#range-to', 'ge 1/24');
      create().click();
      await tick(30);
      const cards = (Array.prototype.map.call(doc.querySelectorAll('#side-body [data-list="interfaces"] > details.card'), (e: Element) => e.getAttribute('data-iface')) as string[]);
      const dev = m().result.model!.devices[0];
      check(
        'creating the range adds 24 physical interfaces in one undoable step, with nothing but an id and a label, shown in the usual alphabetical order',
        ports().length === 24 && ports()[0] === 'ge-1/1' && ports()[23] === 'ge-1/24' && dev.interfaces.every((i) => i.type === 'physical' && !i.addresses.length && /^ge 1\/\d+$/.test(i.label || '')) && dev.logical.length === 0 && m().result.model!.links.length === 0 &&
          m().valid && m().canUndo() === 'Add 24 ports' && cards.length === 24 && cards.slice(0, 3).join() === 'ge-1/1,ge-1/2,ge-1/3' && cards[9] === 'ge-1/10' && cards[23] === 'ge-1/24' &&
          /Physical interfaces \(24\)/.test(q('#side-body [data-list="interfaces"] h4')!.textContent || '') && /24 ports added/.test(q('#toast')!.textContent || '') && /- \{id: ge-1\/1, label: ge 1\/1\}/.test(app.exportText()),
        `${ports().length} ${m().canUndo()} ${cards.slice(0, 4).join()}`,
      );
      // the same range again is a duplicate; the single-interface action still works as before
      click(head + ' [data-act="add-range"]');
      await tick(20);
      await type('#range-from', 'ge 1/20');
      await type('#range-to', 'ge 1/30');
      const dup = preview();
      const dupDisabled = create().disabled;
      await answerDialog('cancel');
      await tick(20);
      click(head + ' [data-act="add-iface"]');
      await tick();
      check('a range that overlaps existing ports is rejected as a whole; "+ Interface" still adds a single interface', /Already on this device: ge 1\/20, ge 1\/21, ge 1\/22, ge 1\/23 and 1 more\. Nothing is created\./.test(dup) && dupDisabled && ports().length === 25 && ports()[24] === 'eth0' && m().canUndo() === 'Add interface', dup);
      // export -> reload, then undo
      const text = app.exportText();
      const back = ModelDoc.fromText(text, 'ports.yaml', 'file').doc as ModelDoc;
      m().undo();
      m().undo();
      (app as unknown as { afterEdit(n?: string): void }).afterEdit();
      check('the generated ports survive export → reload, and one undo removes the whole range', back.valid && back.exportText() === text && back.result.model!.devices[0].interfaces.length === 25 && back.result.model!.devices[0].interfaces[5].label === 'ge 1/6' && ports().length === 0);
      m().markSaved();
      app.closeModel();
    }

    // ------------------------------------------------ DHCP and DNS names
    {
      app.loadText(
        [
          'netatlas: 1',
          'devices:',
          '  - id: web1',
          '    interfaces:',
          '      - {id: eth0, label: Front, ip: [192.0.2.10/24, 2001:db8::10/64]}',
          '      - {id: eth1, ip: 198.51.100.10/24}',
          '      - eth2',
          '    logical_interfaces:',
          '      - {id: lo0, type: loopback, ip: 10.255.0.10/32}',
          '      - {id: vlan30, type: virtual}',
          '    dns_names:',
          '      - {name: mgmt.example.net, interfaces: [eth1]}',
          '',
        ].join('\n'),
        'dhcp.yaml',
      );
      await tick(10);
      click('#outline [data-act="select"][data-kind="device"][data-index="0"]');
      await tick(10);
      const m = (): ModelDoc => app.mdoc as ModelDoc;
      const inf = (id: string): Interface => m().result.model!.index.interfaces.get('web1:' + id) as Interface;
      const card = (id: string): string => `#side-body details.card[data-iface="${id}"]`;
      const sw = (id: string): HTMLElement => q(card(id) + ' [data-act="dhcp"]') as HTMLElement;
      const modal = (): string => (q('#modal[open]') || { textContent: '' }).textContent || '';
      const sections = textsOf('#side-body [data-group="ifaces"] section.sub h4, #side-body [data-group="dns"] section.sub h4');
      check(
        'every physical and logical interface except a loopback has a DHCP switch beside its addresses, off by default; DNS names (in Services) follow the interface sections',
        (Array.prototype.map.call(doc.querySelectorAll('#side-body details.card > .field[data-dhcp] > label + [data-act="dhcp"]'), (b: Element) => (b.closest('details.card') as Element).getAttribute('data-iface')) as string[]).join() === 'eth0,eth1,eth2,vlan30' &&
          !q(card('lo0') + ' [data-act="dhcp"]') && !!q(card('lo0') + ' .field input.append') && !(q(card('lo0') + ' .field input.append') as HTMLInputElement).disabled &&
          Array.prototype.every.call(doc.querySelectorAll('#side-body [data-act="dhcp"]'), (b: Element) => b.getAttribute('aria-checked') === 'false' && b.getAttribute('role') === 'switch') &&
          !inf('eth2').dhcp && /^Physical interfaces/.test(sections[0]) && /^Logical interfaces/.test(sections[1]) && sections[2] === 'DNS names (1)',
        sections.join('|'),
      );
      const before = app.exportText();
      sw('eth1').click();
      await tick(20);
      const asked = modal();
      await answerDialog('cancel');
      await tick(10);
      check(
        'turning DHCP on for an interface with addresses asks first and lists the addresses and DNS names it deletes; Cancel changes nothing',
        /Turn DHCP on for “eth1”\?/.test(asked) && /198\.51\.100\.10\/24/.test(asked) && /mgmt\.example\.net — it has no other interface, so the name is deleted too/.test(asked) && app.exportText() === before && m().canUndo() === null && !inf('eth1').dhcp,
        asked,
      );
      sw('eth1').click();
      await tick(20);
      await answerDialog('dhcp');
      await tick(20);
      const field = q(card('eth1') + ' .field[data-dhcp]') as HTMLElement;
      const inputs = Array.prototype.slice.call(field.querySelectorAll('input')) as HTMLInputElement[];
      check(
        'confirming deletes the addresses and the association and turns DHCP on in one undo step; manual addresses are greyed out and disabled',
        inf('eth1').dhcp && !inf('eth1').addresses.length && m().result.model!.devices[0].dnsNames.length === 0 && m().canUndo() === 'Turn DHCP on' && m().valid &&
          field.getAttribute('data-dhcp') === 'on' && sw('eth1').getAttribute('aria-checked') === 'true' && inputs.length === 1 && inputs[0].disabled && !!field.querySelector('.list-ed.disabled') &&
          /DHCP/.test(q(card('eth1') + ' .card-title')!.textContent || '') && /no network and no VLAN can be derived/.test(q(card('eth1') + ' [data-derived="iface-vlan"]')!.textContent || ''),
        `${inf('eth1').dhcp} ${inputs.length} ${m().canUndo()}`,
      );
      // an interface without addresses or DNS names: nothing to lose, so nothing is asked
      sw('eth2').click();
      await tick(20);
      check('DHCP on for an interface with nothing to delete needs no confirmation', inf('eth2').dhcp && !q('#modal[open]') && m().canUndo() === 'Turn DHCP on');
      sw('eth1').click();
      await tick(20);
      const field2 = q(card('eth1') + ' .field[data-dhcp]') as HTMLElement;
      check(
        'turning DHCP off brings back manual editing, not the deleted addresses',
        !inf('eth1').dhcp && !inf('eth1').addresses.length && !q('#modal[open]') && field2.getAttribute('data-dhcp') === 'off' && !(field2.querySelector('input.append') as HTMLInputElement).disabled && m().canUndo() === 'Turn DHCP off',
      );
      // + DNS name
      click('#side-body [data-act="add-dns"]');
      await tick(20);
      const offered = Array.prototype.map.call(doc.querySelectorAll('#dns-ifaces input[type="checkbox"]'), (b: Element) => (b as HTMLInputElement).value) as string[];
      const labels = textsOf('#dns-ifaces label');
      const createBtn = (): HTMLButtonElement => q('#modal[open] [data-value="create"]') as HTMLButtonElement;
      const disabledFirst = createBtn().disabled;
      const nameIn = q('#dns-name') as HTMLInputElement;
      nameIn.value = 'api.example.com';
      nameIn.dispatchEvent(new Event('input', { bubbles: true }));
      for (const id of ['eth0', 'lo0']) {
        const b = q(`#dns-ifaces input[value="${id}"]`) as HTMLInputElement;
        b.checked = true;
        b.dispatchEvent(new Event('change', { bubbles: true }));
      }
      await tick();
      const preview = (q('#dns-preview') || { textContent: '' }).textContent || '';
      check(
        '"+ DNS name" offers the interfaces with DHCP off by name, says which are excluded, and notes that a name belongs to the interface, not one of its addresses',
        offered.join() === 'eth0,eth1,lo0,vlan30' && labels[0] === 'Front (eth0)' && /DHCP is on: eth2/.test(q('[data-dns-excluded]')!.textContent || '') && disabledFirst && !createBtn().disabled &&
          /eth0 has 2 addresses: the name belongs to the interface, not to one address/.test(preview),
        offered.join() + ' | ' + preview,
      );
      createBtn().click();
      await tick(30);
      const chips = textsOf('#side-body [data-dns="api.example.com"] [data-dns-iface]');
      check(
        'the name is stored once with both interfaces (by id), shown with their names',
        JSON.stringify(m().result.model!.devices[0].dnsNames.map((x) => [x.name, x.interfaces])) === '[["api.example.com",["eth0","lo0"]]]' && m().canUndo() === 'Add DNS name' &&
          chips.length === 2 && /^Front \(eth0\)/.test(chips[0]) && /^lo0/.test(chips[1]) && /DNS names \(1\)/.test(textsOf('#side-body section[data-list="dns-names"] h4')[0] || ''),
        chips.join('|'),
      );
      // DHCP on an associated interface: the association is part of the confirmation
      sw('eth0').click();
      await tick(20);
      const asked2 = modal();
      await answerDialog('cancel');
      await tick(10);
      // deleting an associated interface removes the association with it
      click(card('lo0') + ' [data-act="del-iface"]');
      await tick(20);
      const asked3 = modal();
      await answerDialog('delete');
      await tick(20);
      check(
        'enabling DHCP or deleting an interface names the DNS associations it removes; after deleting, no reference is left',
        /These associations are removed:\s*api\.example\.com/.test(asked2) && !/deleted too/.test(asked2) && /association with the DNS name api\.example\.com is removed/.test(asked3) &&
          JSON.stringify(m().result.model!.devices[0].dnsNames.map((x) => x.interfaces)) === '[["eth0"]]' && m().valid && !inf('lo0'),
        asked3,
      );
      const text = app.exportText();
      const back = ModelDoc.fromText(text, 'dhcp.yaml', 'file').doc as ModelDoc;
      check(
        'DHCP and DNS names survive export → reload',
        back.valid && back.exportText() === text && /- \{id: eth2, ipv4: dhcp\}/.test(text) && /dns_names:\n {6}- \{name: api\.example\.com, interfaces: \[eth0\]\}/.test(text),
        text,
      );
      m().markSaved();
      app.closeModel();
    }

    click('#menu-btn');
    {
      // one line per example title: it never wraps (the subtitle is under it)
      click('#btn-examples');
      const items = Array.from(document.querySelectorAll('#menu-examples [data-example]')) as HTMLElement[];
      const line = parseFloat(getComputedStyle(items[0].querySelector('.mi-label') as HTMLElement).lineHeight) || 18;
      const tall = items.filter((b) => (b.querySelector('.mi-label') as HTMLElement).getBoundingClientRect().height > line * 1.5);
      check('the File menu lists each example by a one-line title, with a subtitle under it', items.every((b) => b.querySelector('.mi-sub') ? (b.querySelector('.mi-sub') as HTMLElement).getBoundingClientRect().top >= (b.querySelector('.mi-label') as HTMLElement).getBoundingClientRect().bottom - 1 : true) && items.length === EXAMPLES.length && tall.length === 0, tall.map((b) => b.textContent).join(', '));
      const groups = Array.from(document.querySelectorAll('#menu-examples > *')) as HTMLElement[];
      const heads = groups.map((g) => g.firstElementChild as HTMLElement);
      check(
        'the examples stand under a heading per category: a named group each, in the categories’ order; a heading is text, no entry and not focusable',
        heads.map((h) => h.textContent).join('|') === EXAMPLE_CATEGORIES.map((c) => c.label).join('|') &&
          groups.every((g, n) => g.getAttribute('role') === 'group' && !!heads[n].id && g.getAttribute('aria-labelledby') === heads[n].id && heads[n].tabIndex < 0 && heads[n].getAttribute('role') === 'presentation' && heads[n].getBoundingClientRect().height > 10 &&
            Array.from(g.children).slice(1).map((b) => `${b.tagName} ${b.getAttribute('role')} ${b.getAttribute('data-example')}`).join() === EXAMPLES.map((e, i) => (e.category === EXAMPLE_CATEGORIES[n].id ? `BUTTON menuitem ${i}` : '')).filter(Boolean).join()),
        groups.map((g) => `${g.getAttribute('aria-labelledby')}: ${g.children.length - 1}`).join(', '),
      );
    }
    click('#menu-examples [data-example="2"]');
    await tick(10);
    check('choosing an example from the menu loads it and closes the menu', menu!.hidden && !!app.mdoc && app.mdoc.fileName === EXAMPLES[2].name && !(q('#btn-save-as') as HTMLButtonElement).disabled, app.mdoc ? app.mdoc.fileName : 'nothing loaded');
    {
      // the loaded example is marked in the File menu, and so is whether its model was modified (also after undo / redo)
      const ex = (i: number): HTMLElement => q(`#menu-examples [data-example="${i}"]`) as HTMLElement;
      const exState = (i: number): string => `${ex(i).classList.contains('active-example')}/${ex(i).getAttribute('aria-current') || '-'}/${(ex(i).querySelector('.mi-state') as HTMLElement).textContent}/${ex(i).getAttribute('data-modified')}`;
      const others = (): boolean => EXAMPLES.every((_, i) => i === 2 || exState(i) === 'false/-//false');
      const loaded = exState(2);
      const saveOff = (q('#btn-save') as HTMLButtonElement).disabled && /not linked/.test(q('#btn-save')!.title) && app.fileState().kind === 'example' && /built-in example/.test(q('#status .file-state')!.textContent || '');
      app.mdoc!.setText(['title'], 'Minimal, edited');
      (app as unknown as { afterEdit(n?: string): void }).afterEdit();
      const edited = exState(2);
      const dot = q('#status .fname .mod-dot') !== null && q('#status .fname')!.getAttribute('data-modified') === 'true';
      app.undo();
      const undone = exState(2);
      const noDot = !q('#status .fname .mod-dot') && !app.mdoc!.dirty;
      app.redo();
      const redone = exState(2);
      app.undo();
      check(
        'File menu: the loaded example is marked (open), and separately whether its model is modified; undo back to the loaded state clears "modified", redo sets it again; Save model stays unavailable for an example',
        loaded === 'true/true/open/false' && edited === 'true/true/open · modified/true' && dot && undone === 'true/true/open/false' && noDot && redone === 'true/true/open · modified/true' && others() && saveOff && !app.mdoc!.dirty,
        [loaded, edited, undone, redone, String(saveOff)].join(' | '),
      );
    }

    // the model and its settings without a "Current model" button: the model panel stays, the settings open from the Edit tab
    // (minimal.yaml: two routers)
    app.loadExampleNamed('minimal.yaml');
    await tick();
    app.select('device:r1');
    await tick();
    const panel = (q('#outline') as HTMLElement).getBoundingClientRect();
    const listed = doc.querySelectorAll('#outline [data-ref]').length;
    app.select(null);
    await tick();
    click('[data-tab="edit"]');
    await tick();
    const settingsBtn = Array.prototype.find.call(doc.querySelectorAll('#side-body button'), (x: Element) => /Edit model settings/.test(x.textContent || '')) as HTMLElement | undefined;
    if (settingsBtn) settingsBtn.click();
    await tick();
    const head = (q('#side-body .insp-head') || { textContent: '' }).textContent || '';
    check(
      'without the "Current model" button the model stays open and visible (model panel with its entries, diagram), and its settings (title, description) open from the Edit tab',
      !q('#btn-model') && doc.body.getAttribute('data-state') === 'loaded' && panel.width > 100 && panel.height > 100 && listed >= 2 && count('g.device') === 2 && !!settingsBtn && !!q('[data-tab="edit"].active') && /^model/.test(head) && /Minimal example/.test(head) &&
        !!q('#side-body [data-p=\'["title"]\']') && !!q('#side-body [data-p=\'["description"]\']') && app.session!.state.selected === null,
      `${panel.width}x${panel.height} ${listed} ${head}`,
    );
    await setField('#side-body [data-p=\'["title"]\']', 'Renamed model');
    check('the title is edited there, and undo takes it back', (app.mdoc as ModelDoc).text(['title']) === 'Renamed model' && !!(app.mdoc as ModelDoc).canUndo() && !(q('#btn-undo') as HTMLButtonElement).disabled);
    check(
      'the model outline has no "Document" entry, and the interface says "model", not "document"',
      !q('#outline .ol-doc') && !q('#outline [data-kind="document"]') && !/Document/.test(q('#outline')!.textContent || '') && !/[Dd]ocument/.test(q('#side-body')!.textContent || '') && !/[Dd]ocument/.test(q('header.topbar')!.textContent || ''),
    );
    (app.mdoc as ModelDoc).markSaved();

    // ---------------------------------------------- collapsible outline sections
    app.loadExampleNamed('enterprise-wan.yaml');
    await tick();
    const m0 = app.session!.model;
    const sec = (k: string): HTMLElement => q(`#outline [data-section="${k}"]`) as HTMLElement;
    const folded = (): string => (Array.prototype.map.call(doc.querySelectorAll('#outline [data-section]'), (e: Element) => e.getAttribute('data-section') + '=' + e.getAttribute('data-folded')) as string[]).join();
    const shownIn = (k: string): number => sec(k).querySelectorAll('.ol-item').length;
    const toggle = (k: string): HTMLElement => sec(k).querySelector('[data-act="fold"]') as HTMLElement;
    check(
      'outline sections fold: Links and Protocols start folded to a heading with their count, the others are open',
      folded() === 'device=false,link=true,network=false,relation=false,interconnect=false,group=false,protocol=true' && shownIn('link') === 0 && shownIn('device') === m0.devices.length && new RegExp(`\\(${m0.links.length}\\)`).test(toggle('link').textContent || '') &&
        toggle('link').getAttribute('aria-expanded') === 'false' && toggle('device').getAttribute('aria-expanded') === 'true' && !!sec('link').querySelector('[data-act="add-entity"]'),
      folded(),
    );
    toggle('link').click();
    const opened = shownIn('link') === m0.links.length && toggle('link').getAttribute('aria-expanded') === 'true';
    toggle('device').click();
    check('a heading toggles its section; folding changes nothing in the model', opened && shownIn('device') === 0 && folded().indexOf('device=true,link=false') === 0 && !(app.mdoc as ModelDoc).dirty && (app.mdoc as ModelDoc).canUndo() === null, folded());
    click('#outline [data-act="fold-all"]');
    const allFolded = doc.querySelectorAll('#outline .ol-item').length === 0 && doc.querySelectorAll('#outline [data-section][data-folded="true"]').length === 7 && /Expand all/.test(q('#outline [data-act="fold-all"]')!.textContent || '');
    // what would be lost from view stays: the selected entry, and what is related to it as a count
    app.select('device:hq-rtr1');
    const selShown = textsOf('#outline .ol-item .ol-label').join() === 'hq-rtr1' && !!q('#outline .ol-item.ctx-selected');
    const relatedMark = (toggle('link').querySelector('.ol-related') || { textContent: '' }).textContent || '';
    check('"Collapse all" folds every section; a folded section still shows the selected entry and how many of its entries are related', allFolded && selShown && /^• \d+$/.test(relatedMark), `${allFolded} ${selShown} "${relatedMark}"`);
    app.select(null);
    // the filter (Find → Filter object list…) looks into folded sections
    click('#find-btn');
    click('#btn-outline-filter');
    const filter = q('#outline [data-t="outline-filter"]') as HTMLInputElement;
    filter.value = 'isp1';
    filter.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    const found = textsOf('#outline .ol-item');
    const f2 = q('#outline [data-t="outline-filter"]') as HTMLInputElement;
    f2.value = '';
    f2.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    check('the filter finds entries in folded sections', found.length >= 3 && found.every((x) => /isp1/i.test(x)) && doc.querySelectorAll('#outline .ol-item').length === 0, found.join(' | '));
    // errors inside a folded section are counted on its heading
    const broken = app.loadText('netatlas: 1\ndevices:\n  - {id: a, interfaces: [e0]}\nlinks:\n  - {id: l1, a: "a:e0", b: nowhere}\n', 'broken-link.yaml', 'file');
    const badge = (sec('link').querySelector('[data-act="fold"] .ol-badge.err') || { textContent: '' }).textContent || '';
    check('a folded section shows the number of problems inside it on its heading', broken.ok && badge === '1' && shownIn('link') === 0, badge);
    // adding to a folded section opens it
    sec('network').querySelector<HTMLElement>('[data-act="add-entity"]')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 4 }));
    await tick();
    check('"+ Add" on a folded section opens it and shows the new entry', sec('network').getAttribute('data-folded') === 'false' && shownIn('network') === 1);
    (app.mdoc as ModelDoc).markSaved();
    expandOutline();
    check('"Expand all" opens every section again', doc.querySelectorAll('#outline [data-section][data-folded="true"]').length === 0 && /Collapse all/.test(q('#outline [data-act="fold-all"]')!.textContent || ''));
  }
}
