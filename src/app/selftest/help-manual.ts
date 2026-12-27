// Self-test section "help-manual" (src/app/selftest.ts runs it; "#selftest=help-manual" runs it alone).
import { type SelfTestContext, tick } from './context';

export async function helpManual(ctx: SelfTestContext): Promise<void> {
  const { app, doc, q, click, textsOf, check } = ctx;
  // ------------------------------------------------ Help: User Manual and License
  {
    app.mdoc && app.mdoc.markSaved();
    app.loadExample(0);
    app.setView('physical');
    await tick();
    const helpBtn = q('#help-btn') as HTMLButtonElement;
    const dlg = q('#modal') as HTMLDialogElement;
    const key = (target: Element, k: string): void => {
      target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
    };
    // the menu: Analyze, then Simulate, then Help, reached with the arrow keys like every menu
    click('#analyze-btn');
    key(q('#analyze-menu') as HTMLElement, 'ArrowRight');
    await tick();
    const simNext = !(q('#simulate-menu') as HTMLElement).hidden && (q('#simulate-btn') as HTMLElement).getAttribute('aria-expanded') === 'true';
    key(q('#simulate-menu') as HTMLElement, 'ArrowRight');
    await tick();
    const viaArrow = simNext && !(q('#help-menu') as HTMLElement).hidden && helpBtn.getAttribute('aria-expanded') === 'true' && doc.activeElement === q('#btn-help-start');
    const entries = textsOf('#help-menu button');
    key(q('#help-menu') as HTMLElement, 'Escape');
    await tick();
    check(
      'the Simulate menu right after Analyze, then Help: Getting started, User Manual, Keyboard shortcuts, About NetAtlas and License, reached with the arrow keys; Esc closes it and returns to its button',
      viaArrow && entries.join('|') === 'Getting started|User Manual|Keyboard shortcuts|About NetAtlas|License' && (q('#help-menu') as HTMLElement).hidden && doc.activeElement === helpBtn,
      `${viaArrow} ${entries.join('|')}`,
    );

    // User Manual: a large dialog, its text focused and scrolling inside itself, the screenshots embedded and decodable
    click('#help-btn');
    click('#btn-manual');
    await tick(20);
    const man = q('#modal .manual') as HTMLElement;
    const imgs = Array.prototype.slice.call(doc.querySelectorAll('#modal .manual img')) as HTMLImageElement[];
    const decoded = await Promise.all(
      imgs.map(
        (i) =>
          new Promise<boolean>((done) => {
            // loaded from its data: URL, with the size the manual gives it (a broken image fails; nothing waits forever)
            const im = new Image();
            im.onload = () => done(im.naturalWidth === Number(i.getAttribute('width')) && im.naturalHeight === Number(i.getAttribute('height')));
            im.onerror = () => done(false);
            setTimeout(() => done(false), 5000);
            im.src = i.src;
          }),
      ),
    );
    const secs = textsOf('#modal .man-sec > h3').join(' | ');
    const topics = [/Open or create a model/, /Save or export/, /Physical and Logical/, /light or dark theme/, /Find and filter/, /Select and edit/, /Create connections/, /Auto-arrange/];
    const r = dlg.getBoundingClientRect();
    const root = doc.documentElement;
    const fits = r.left >= 0 && r.top >= 0 && r.right <= root.clientWidth + 0.5 && r.bottom <= root.clientHeight + 0.5 && root.scrollHeight <= root.clientHeight && root.scrollWidth <= root.clientWidth;
    const scrolls = man.scrollHeight > man.clientHeight && getComputedStyle(man).overflowY === 'auto';
    check(
      'Help → User Manual: a large dialog titled "NetAtlas User Manual" with ×, Close and Esc; its text has the focus and scrolls inside the dialog; every basic task has a section; the screenshots are embedded data: images that decode, each with a caption and alt text',
      dlg.open && app.helpOpen === 'manual' && dlg.getAttribute('aria-labelledby') === 'modal-title' && (q('#modal-title') as HTMLElement).textContent === 'NetAtlas User Manual' &&
        !!q('#modal .modal-x[aria-label="Close"]') && !!q('#modal [data-value="close"]') && doc.activeElement === man &&
        topics.every((t) => t.test(secs)) && imgs.length >= 8 && decoded.every(Boolean) &&
        imgs.every((i) => /^data:image\/webp;base64,/.test(i.src) && !!i.alt && !!(i.closest('figure') as HTMLElement).querySelector('figcaption')) &&
        fits && scrolls && r.width > root.clientWidth * 0.6,
      `${secs} // ${imgs.length} images, decoded ${decoded.filter(Boolean).length}, fits ${fits}, scrolls ${scrolls}, focus ${doc.activeElement && doc.activeElement.className}`,
    );
    // the contents list scrolls to a section and puts the focus on its heading; the page's address does not change
    const hash = location.hash;
    man.scrollTop = 0;
    click('#modal [data-man-goto="man-arrange"]');
    await tick();
    const toArrange = doc.activeElement === q('#man-h-arrange') && man.scrollTop > 0 && location.hash === hash;
    // keys typed in the dialog never act on the page behind it (L would switch to the logical view)
    key(man, 'l');
    key(man, 'a');
    await tick();
    const behind = app.session!.state.view === 'physical' && !app.mdoc!.dirty;
    dlg.dispatchEvent(new Event('cancel', { cancelable: true }));
    await tick();
    check(
      'User Manual: the contents list moves to a section; the page’s shortcuts are off while it is open; Esc closes it and the focus returns to the Help button',
      toArrange && behind && !dlg.open && app.helpOpen === null && doc.activeElement === helpBtn,
      `${toArrange} ${behind} ${dlg.open} ${doc.activeElement && doc.activeElement.id}`,
    );

    // ux-general: the topics are in five groups plus a reference, a filter narrows them, and Help opens at a chapter
    click('#help-btn');
    click('#btn-manual');
    await tick(20);
    const groupTitles = (Array.prototype.map.call(doc.querySelectorAll('#modal .man-toc .man-group'), (h: Element) => h.textContent) as string[]).join('|');
    const allLinks = doc.querySelectorAll('#modal .man-toc .man-link').length;
    const sectionCount = doc.querySelectorAll('#modal .manual section.man-sec').length;
    const filterBox = q('#modal .man-filter') as HTMLInputElement;
    filterBox.value = 'broadcast';
    filterBox.dispatchEvent(new Event('input', { bubbles: true }));
    const shownLinks = Array.prototype.filter.call(doc.querySelectorAll('#modal .man-toc .man-link'), (b: HTMLElement) => !(b.closest('li') as HTMLElement).hidden) as HTMLElement[];
    const hiddenGroups = Array.prototype.filter.call(doc.querySelectorAll('#modal .man-group-box'), (b: HTMLElement) => b.hidden).length;
    filterBox.value = '';
    filterBox.dispatchEvent(new Event('input', { bubbles: true }));
    const restored = Array.prototype.every.call(doc.querySelectorAll('#modal .man-toc li'), (li: HTMLElement) => !li.hidden);
    check(
      'User Manual: topics in five groups and a reference, each topic listed once; the filter keeps the matching topics and hides empty groups',
      groupTitles === 'Basics|Edit the model|Model format|Analyze|Simulate|Reference' && allLinks === sectionCount && shownLinks.length >= 1 && shownLinks.every((b) => /broadcast/i.test(b.textContent || '')) && hiddenGroups === 5 && restored,
      `${groupTitles} ${allLinks}/${sectionCount} ${shownLinks.length} ${hiddenGroups} ${restored}`,
    );
    click('#modal [data-value="close"]');
    await tick();
    for (const [btn, section, what] of [['#btn-help-start', 'man-h-first-network', 'Getting started'], ['#btn-help-keys', 'man-h-keys', 'Keyboard shortcuts']] as Array<[string, string, string]>) {
      click('#help-btn');
      click(btn);
      await tick(20);
      check(`Help → ${what}: opens the manual at its chapter, the focus on its heading`, app.helpOpen === 'manual' && doc.activeElement === q('#' + section), `${app.helpOpen} ${doc.activeElement && doc.activeElement.id}`);
      click('#modal [data-value="close"]');
      await tick();
    }
    click('#help-btn');
    click('#btn-about');
    await tick(20);
    const about = (q('#modal .about') as HTMLElement).textContent || '';
    check('Help → About NetAtlas: the version, the model format, the license and that nothing leaves the computer', app.helpOpen === 'about' && /Version/.test(about) && /netatlas: 1/.test(about) && /Apache License/.test(about) && /sends nothing/.test(about), about);
    click('#modal [data-value="close"]');
    await tick();
    // the workspace banners carry a Help link to their chapter
    app.openAnalyze();
    await tick(30);
    const wsHelp = q('#ws-help-banner') as HTMLButtonElement;
    wsHelp.click();
    await tick(20);
    check('the Analyze banner has a Help button that opens the manual at the Analyze chapter', app.helpOpen === 'manual' && doc.activeElement === q('#man-h-windows'), `${app.helpOpen} ${doc.activeElement && doc.activeElement.id}`);
    click('#modal [data-value="close"]');
    await tick();
    await app.exitWorkspace();
    await tick(30);

    // License: Apache License, Version 2.0, and the full LICENSE text embedded (no link to load anything)
    click('#help-btn');
    click('#btn-license');
    await tick(20);
    const lic = q('#modal .license') as HTMLElement;
    const full = q('#modal .license-text') as HTMLElement;
    const licText = full ? full.textContent || '' : '';
    const smallDlg = dlg.getBoundingClientRect().width <= 562;
    const named = /licensed under the Apache License, Version 2\.0 \(SPDX: Apache-2\.0\)/.test(lic.textContent || '');
    const focusClose = doc.activeElement === q('#modal [data-value="close"]');
    (q('#modal .license-full') as HTMLDetailsElement).open = true;
    await tick();
    const fullShown = full.getBoundingClientRect().height > 50 && full.scrollHeight > full.clientHeight;
    click('#modal .modal-x');
    await tick();
    check(
      'Help → License: a small dialog that names the Apache License, Version 2.0, with the full LICENSE text embedded (scrolling in place, no links); × closes it and the focus returns to the Help button',
      named && smallDlg && focusClose && /^\s*Apache License\n\s*Version 2\.0, January 2004/.test(licText) && /END OF TERMS AND CONDITIONS/.test(licText) && licText.length > 10000 &&
        !lic.querySelector('a') && fullShown && !dlg.open && doc.activeElement === helpBtn,
      `${named} ${smallDlg} ${focusClose} ${licText.length} ${fullShown} ${dlg.open}`,
    );
    // without a model both entries work as well
    app.closeModel();
    click('#help-btn');
    click('#btn-license');
    await tick(20);
    const noModel = dlg.open && app.helpOpen === 'license';
    click('#modal [data-value="close"]');
    await tick();
    check('Help works without a model too (its entries are never disabled)', noModel && !dlg.open && !(q('#btn-manual') as HTMLButtonElement).disabled && !(q('#btn-license') as HTMLButtonElement).disabled);
  }

  // ------------------------------------------------ GEN-10: Help in a dialog's title row opens the manual over it
  {
    app.mdoc && app.mdoc.markSaved();
    app.loadExampleNamed('enterprise-wan.yaml');
    await tick(20);
    void app.openStartDialog();
    await tick(40);
    const dlg = q('#modal') as HTMLDialogElement;
    const help = q('#modal .modal-head .modal-help') as HTMLButtonElement | null;
    const boxes = Array.from(doc.querySelectorAll('#modal input[type="checkbox"]')) as HTMLInputElement[];
    check('GEN-10: the Start simulation dialog has a Help button in its title row (a text, not a bare icon)', dlg.open && !!help && help.textContent === 'Help' && boxes.length > 0, String(boxes.length));
    if (help && boxes.length) {
      // what was changed in the dialog before asking for help
      const flipped = boxes[0];
      flipped.checked = !flipped.checked;
      const was = boxes.map((b) => b.checked).join();
      help.focus();
      help.click();
      await tick(20);
      const ov = q('#help-over') as HTMLDialogElement;
      const head = q('#help-over .manual section#man-simulate h3') as HTMLElement | null;
      check('GEN-10: the manual opens on top, at the simulation chapter (its heading has the focus); the dialog beneath stays open', !!ov && ov.open && dlg.open && !!head && doc.activeElement === head, `${!!ov} ${!!head}`);
      click('#help-over [data-value="close"]');
      await tick(20);
      check('GEN-10: closing the manual returns to the dialog with what was typed and the focus on its Help button', !(q('#help-over') as HTMLDialogElement).open && dlg.open && boxes.map((b) => b.checked).join() === was && doc.activeElement === help, was);
    }
    (q('#modal [data-value="cancel"]') as HTMLElement | null)?.click();
    await tick(20);
    check('GEN-10: the dialog still answers (Cancel closes it) after the manual was opened over it', !dlg.open);
  }
}
