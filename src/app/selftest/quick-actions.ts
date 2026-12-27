// Self-test section "quick-actions" (src/app/selftest.ts runs it; "#selftest=quick-actions" runs it alone).
import { ModelDoc } from '../../editor/document';
import { type SelfTestContext, tick } from './context';

export async function quickActions(ctx: SelfTestContext): Promise<void> {
  const { app, doc, expandOutline, q, check, click, answerDialog } = ctx;
  // ------------------------------------------------ quick actions in the object list
  {
    const md = (): ModelDoc => app.mdoc as ModelDoc;
    const fresh = async (): Promise<void> => {
      app.mdoc && app.mdoc.markSaved();
      app.loadExample(0);
      app.setView('physical');
      expandOutline();
      await tick();
    };
    /** a press with the mouse: pointerdown (where the editor acts) and the click after it */
    const press = (b: Element): void => {
      b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }));
      (b as HTMLElement).click();
    };
    const quickBtn = (act: string, kind: string, index: number): HTMLElement | null => q(`#outline-body .ol-quick [data-act="${act}"][data-kind="${kind}"][data-index="${index}"]`);
    await fresh();
    app.select('device:hq-rtr1');
    await tick();
    {
      // every row has the pair, named after the action and the object, and like the Edit tab's buttons;
      // shown only for the row under the pointer or with the keyboard focus (on a touch screen: the selected row)
      const rows = Array.prototype.slice.call(doc.querySelectorAll('#outline-body .ol-row')) as HTMLElement[];
      const bad: string[] = [];
      const touch = (doc.defaultView as Window).matchMedia('(hover: none)').matches;
      for (const row of rows) {
        const it = row.querySelector('.ol-item') as HTMLElement;
        const kind = it.getAttribute('data-kind') || '';
        const id = it.getAttribute('title') || '';
        const bs = Array.prototype.slice.call(row.querySelectorAll('.ol-quick button')) as HTMLElement[];
        // (a cable or an interconnect can't be duplicated: a copy would join ports that are taken)
        const want = kind === 'link' || kind === 'interconnect' ? ['del-entity'] : ['dup-entity', 'del-entity'];
        const names = want.map((a) => `${a === 'dup-entity' ? 'Duplicate' : 'Delete'} ${kind} ${id}`);
        if (bs.map((b) => b.getAttribute('data-act')).join() !== want.join()) bad.push(`${id}: not ${want.join(' and ')}`);
        else if (bs.map((b) => b.getAttribute('aria-label')).join() !== names.join()) bad.push(`${id}: named ${bs.map((b) => b.getAttribute('aria-label')).join(', ')}`);
        if (bs.length && it.contains(bs[0])) bad.push(`${id}: the actions are inside the entry`);
        const shown = getComputedStyle(row.querySelector('.ol-quick') as HTMLElement).display !== 'none';
        if (shown !== (touch && row.classList.contains('current'))) bad.push(`${id}: shown=${shown}`);
      }
      check(
        'object list: each row has Delete (and Duplicate, but for cables) beside (not inside) its entry, named with action and object; hidden unless the row is hovered, focused or (touch) selected',
        rows.length > 30 && !bad.length,
        `${rows.length} rows; ${bad.slice(0, 5).join('; ')}`,
      );
      // the rules that show them: hover (pointer devices), keyboard focus, and the selected row on touch screens
      const css = Array.prototype.map.call(doc.querySelectorAll('style'), (s: Element) => s.textContent).join('\n');
      check(
        'the quick actions are shown by hover, by keyboard focus, and on touch screens for the selected row',
        /\.ol-quick \{ display: none;/.test(css) && /@media \(hover: hover\) \{ \.ol-row:hover \.ol-quick \{ display: inline-flex; \} \}/.test(css) && /\.ol-row:focus-within \.ol-quick, \.ol-row\.acting \.ol-quick \{ display: inline-flex; \}/.test(css) && /@media \(hover: none\) \{ \.ol-row\.current \.ol-quick \{ display: inline-flex; \} \}/.test(css),
      );
    }
    {
      // Duplicate from the row of another object: the copy is added and selected, exactly as the Edit tab does it; the row's own select never runs
      const before = md().exportText();
      const count = md().entities('device').length;
      const fw = md().entities('device').findIndex((e) => e.id === 'hq-fw');
      press(quickBtn('dup-entity', 'device', fw) as HTMLElement);
      await tick();
      const viaQuick = md().exportText();
      const selQuick = app.session!.state.selected;
      const dirty = md().dirty && doc.body.getAttribute('data-dirty') === 'true';
      app.undo();
      await tick();
      const undone = md().exportText() === before;
      app.redo();
      await tick();
      const redone = md().exportText() === viaQuick;
      // the same through the Edit tab
      await fresh();
      app.select('device:hq-fw');
      click('[data-tab="edit"]');
      await tick();
      press(q('#side-body .insp-actions [data-act="dup-entity"]') as HTMLElement);
      await tick();
      check(
        'quick Duplicate: the same copy as the Edit tab’s Duplicate (new id, selected), marks the model modified, one undo step, redo; it never selects the row it sits on',
        md().entities('device').length === count + 1 && viaQuick === md().exportText() && selQuick === app.session!.state.selected && selQuick === 'device:hq-fw2' && dirty && undone && redone,
        `${selQuick} ${app.session!.state.selected} ${dirty} ${undone} ${redone}`,
      );
    }
    {
      // Delete: the Edit tab's confirmation; Cancel changes nothing (not even the selection), Delete removes it, undo brings it back
      await fresh();
      app.select('device:hq-rtr1');
      await tick();
      const before = md().exportText();
      const i2 = md().entities('device').findIndex((e) => e.id === 'hq-rtr2');
      press(quickBtn('del-entity', 'device', i2) as HTMLElement);
      await tick(10);
      const asked = (q('#modal[open] #modal-title') || { textContent: '' }).textContent === 'Delete device “hq-rtr2”?';
      await answerDialog('cancel');
      const kept = md().exportText() === before && app.session!.state.selected === 'device:hq-rtr1' && !md().dirty;
      press(quickBtn('del-entity', 'device', i2) as HTMLElement);
      await answerDialog('delete');
      await tick();
      const gone = !md().entities('device').some((e) => e.id === 'hq-rtr2') && md().dirty && app.session!.state.selected === null;
      const viaQuick = md().exportText();
      app.undo();
      await tick();
      const back = md().exportText() === before;
      await fresh();
      app.select('device:hq-rtr2');
      click('[data-tab="edit"]');
      await tick();
      press(q('#side-body .insp-actions [data-act="del-entity"]') as HTMLElement);
      await answerDialog('delete');
      await tick();
      check(
        'quick Delete: asks first like the Edit tab (Cancel keeps model and selection), deletes the same way, clears the selection, marks the model modified, and can be undone',
        asked && kept && gone && back && md().exportText() === viaQuick,
        `${asked} ${kept} ${gone} ${back}`,
      );
    }
    {
      // every kind of object: the quick actions give exactly what the Edit tab's buttons give
      const bad: string[] = [];
      for (const kind of ['device', 'link', 'network', 'relation', 'group', 'protocol'] as const) {
        for (const act of ['dup-entity', 'del-entity']) {
          await fresh();
          // a cable has no Duplicate, on its row or on the Edit tab
          if (act === 'dup-entity' && kind === 'link') {
            click(`#outline-body .ol-item[data-kind="${kind}"][data-index="0"]`);
            click('[data-tab="edit"]');
            await tick();
            if (quickBtn(act, kind, 0) || q(`#side-body .insp-actions [data-act="${act}"]`)) bad.push(`${kind}: offers ${act}`);
            continue;
          }
          const b = quickBtn(act, kind, 0);
          if (!b) {
            bad.push(`${kind}: no ${act}`);
            continue;
          }
          press(b);
          if (act === 'del-entity') await answerDialog('delete');
          await tick();
          const viaQuick = md().exportText();
          await fresh();
          click(`#outline-body .ol-item[data-kind="${kind}"][data-index="0"]`);
          click('[data-tab="edit"]');
          await tick();
          const e = q(`#side-body .insp-actions [data-act="${act}"]`);
          if (!e) {
            bad.push(`${kind}: the Edit tab has no ${act}`);
            continue;
          }
          press(e);
          if (act === 'del-entity') await answerDialog('delete');
          await tick();
          if (md().exportText() !== viaQuick) bad.push(`${kind}: ${act} differs from the Edit tab`);
        }
      }
      check('quick actions on every kind of object (device, link, network, relation, group, protocol) do exactly what the Edit tab’s Duplicate and Delete do', !bad.length, bad.join('; '));
    }
    {
      // with the keyboard: Enter on a focused quick action acts (a click without pointerdown), and the focus stays in the list
      await fresh();
      const fw = md().entities('device').findIndex((e) => e.id === 'hq-fw');
      const b = quickBtn('dup-entity', 'device', fw) as HTMLElement;
      // (a keyboard user reaches it from its row, which shows it while the row has the focus; checked with real keys in test/quick-actions.test.mjs)
      (b.parentElement as HTMLElement).style.display = 'inline-flex';
      b.focus();
      b.click();
      await tick();
      const focusAfter = doc.activeElement as HTMLElement | null;
      check(
        'Duplicate used from the keyboard: the copy is selected, its outline row in view, and the cursor in its first field (the ID) with the proposed id selected',
        !!focusAfter && focusAfter.getAttribute('data-t') === 'id' && (focusAfter as HTMLInputElement).value === 'hq-fw2' && (focusAfter as HTMLInputElement).selectionStart === 0 && (focusAfter as HTMLInputElement).selectionEnd === 6 && app.session!.state.selected === 'device:hq-fw2' && !!q('#outline-body .ol-item.active[data-ref="device:hq-fw2"]'),
        focusAfter ? `${focusAfter.className} ${focusAfter.getAttribute('data-t')}` : 'none',
      );
      md().markSaved();
    }
    {
      // the Objects list from the keyboard (A11Y-4): each section's heading and rows share one Tab stop (a roving
      // tabindex), the quick actions are out of the Tab order, and the arrows move within the section
      await fresh();
      const secs = Array.from(doc.querySelectorAll('#outline-body [data-section]'));
      const shape = secs.map((sec) => {
        const stops = Array.from(sec.querySelectorAll('.ol-toggle, .ol-item')).filter((e) => (e as HTMLElement).tabIndex === 0).length;
        const quickOut = Array.from(sec.querySelectorAll('.ol-quick button')).every((e) => (e as HTMLElement).tabIndex === -1);
        return `${sec.getAttribute('data-section')}:${stops}:${quickOut}`;
      });
      const head = q('#outline-body [data-section="device"] .ol-toggle') as HTMLElement;
      head.focus();
      const key = (k: string): boolean => (doc.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
      const handled = !key('ArrowDown');
      const first = doc.activeElement as HTMLElement;
      key('ArrowDown');
      const second = doc.activeElement as HTMLElement;
      const moved = handled && first.classList.contains('ol-item') && second.classList.contains('ol-item') && second !== first && second.tabIndex === 0 && first.tabIndex === -1 && head.tabIndex === -1;
      key('Home');
      const home = doc.activeElement === head && head.tabIndex === 0;
      // (the status bar is no live region; a model opened is said once in #status-live: A11Y-11)
      const live = q('#status-live') as HTMLElement;
      check('a model opened is announced once in its own status element, not by re-reading the status bar', !!live && live.getAttribute('role') === 'status' && /^Opened enterprise-wan\.yaml: /.test(live.textContent || '') && !q('#status')!.hasAttribute('aria-live'), live ? live.textContent || '' : 'missing');
      check(
        'Objects list: one Tab stop per section (heading and rows), the quick actions out of the Tab order; Down and Home move within the section and carry the Tab stop',
        secs.length >= 5 && shape.every((x) => /:1:true$/.test(x)) && moved && home,
        `${shape.join(' ')} moved=${moved} home=${home}`,
      );
    }
  }
}
