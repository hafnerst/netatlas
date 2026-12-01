// Self-test section "auto-arrange" (src/app/selftest.ts runs it; "#selftest=auto-arrange" runs it alone).
import { ModelDoc } from '../../editor/document';
import { EXAMPLES } from '../../generated/examples';
import { strNode } from '../../yaml/parse';
import { type SelfTestContext, tick } from './context';

export async function autoArrange(ctx: SelfTestContext): Promise<void> {
  const { app, doc, click, q, check, drawnProblems, status, shows, shown, arrangeLook, answerDialog, exampleNamed, FIXTURES } = ctx;
  // ---------------------------------------------------- auto-arrange
  {
    const rects = (): string => {
      const out: string[] = [];
      doc.querySelectorAll('#viewport g.node[data-ref]').forEach((g) => {
        const r = g.querySelector('rect');
        if (r) out.push(`${g.getAttribute('data-ref')}@${r.getAttribute('x')},${r.getAttribute('y')}`);
      });
      return out.sort().join(' ');
    };
    const wanIdx = EXAMPLES.findIndex((e) => /enterprise-wan/.test(e.name));
    app.loadExampleNamed('enterprise-wan.yaml');
    click('[data-view-btn="physical"]');
    const physBefore = rects();
    {
      // groups are placed by their cabling: the providers between the Internet above and the HQ routers below
      const top = (sel: string): DOMRect => (q('#viewport ' + sel) as Element).getBoundingClientRect();
      const prov = top('g.group[data-ref="group:providers"] .group-box');
      const hq = top('g.group[data-ref="group:hq"] .group-box');
      const inet = top('g.device[data-ref="device:inet"] .dev-box');
      const pe1 = top('g.device[data-ref="device:isp1-pe"] .dev-box');
      const r1 = top('g.device[data-ref="device:hq-rtr1"] .dev-box');
      check(
        'Auto-arrange places the provider group by its cables: under the Internet, above the HQ routers it feeds, and over them',
        inet.bottom < prov.top && prov.bottom < hq.top && pe1.left + pe1.width / 2 > hq.left && pe1.left + pe1.width / 2 < hq.right && Math.abs(pe1.left - r1.left) < hq.width / 3 && !drawnProblems().length,
        JSON.stringify([Math.round(inet.bottom), Math.round(prov.top), Math.round(prov.bottom), Math.round(hq.top)]),
      );
    }
    click('[data-view-btn="logical"]');
    const logBefore = rects();
    check('loading a file does not store positions or mark it changed; status "Auto-arranged"', !(app.mdoc as ModelDoc).hasStoredLayout('physical') && !(app.mdoc as ModelDoc).dirty && status('physical') === 'auto' && status('logical') === 'auto');
    const ad = app.mdoc as ModelDoc;
    /** the positions shown in a view, and the view's part of the layout section */
    const viewState = (v: 'physical' | 'logical'): string => JSON.stringify([Array.from(ad.displayedPositions(v).entries()), Array.from(ad.result.model!.layout[v].entries()), Array.from(ad.result.model!.layout.manual[v])]);
    {
      // a freshly loaded model already shows the auto-arranged layout in both views: nothing to arrange
      const undoLabel = ad.canUndo();
      const press = async (): Promise<void> => {
        click('#btn-arrange-default');
        doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
        await tick(10);
      };
      const logicalDone = shows('logical', 'auto');
      await press();
      click('[data-view-btn="physical"]');
      const physicalDone = shows('physical', 'auto');
      await press();
      click('[data-view-btn="logical"]');
      check(
        'a freshly loaded model: Auto-arrange is disabled with the check mark in the logical and the physical view; a click or A changes nothing (no dialog, nothing stored, no undo step)',
        logicalDone && physicalDone && !q('#modal[open]') && !ad.hasStoredLayout('logical') && !ad.hasStoredLayout('physical') && ad.canUndo() === undoLabel && rects() === logBefore && !ad.dirty,
        JSON.stringify(shown()) + ' ' + arrangeLook(),
      );
    }
    // manual move, then arrange restores the deterministic positions; undo brings the manual one back
    ad.movePositions('logical', new Map([['hq-fw', { x: 4321, y: 1234 }]]), 'Move hq-fw');
    app.mdoc && app.select(null);
    (app as unknown as { afterEdit(n?: string): void }).afterEdit();
    const moved = rects();
    check('a manual move changes only that node', moved !== logBefore && moved.split(' ').filter((x, i) => x !== logBefore.split(' ')[i]).every((x) => /device:hq-fw|iface:hq-fw/.test(x)));
    check('status after a logical move: Logical "Manually adjusted", Physical unchanged', status('logical') === 'manual' && status('physical') === 'auto');
    {
      // the views are tracked independently; the button follows the view on screen, and switching moves nothing
      const inLogical = shows('logical', 'manual');
      click('[data-view-btn="physical"]');
      const inPhysical = shows('physical', 'auto');
      click('[data-view-btn="logical"]');
      check('the button follows the shown view (logical: manually adjusted, physical: matches); switching views rearranges nothing', inLogical && inPhysical && shows('logical', 'manual') && rects() === moved, JSON.stringify(shown()));
    }
    // returning the node to its calculated position counts as auto-arranged again (derived, not a flag)
    ad.movePositions('logical', new Map([['hq-fw', ad.autoLayout('logical').get('hq-fw')!]]), 'Move hq-fw back');
    (app as unknown as { afterEdit(n?: string): void }).afterEdit();
    check('moving the node back to its calculated position shows "Auto-arranged"', status('logical') === 'auto' && rects() === logBefore);
    doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
    check('undo of that shows "Manually adjusted" again', status('logical') === 'manual' && rects() === moved);
    {
      // positions set by hand are only replaced after a confirmation that says what changes
      const physState = viewState('physical');
      const logState = viewState('logical');
      const textBefore = app.exportText();
      const undoBefore = ad.canUndo();
      click('#btn-arrange-default');
      await tick(10);
      const asked = q('#modal[open]') ? q('#modal')!.textContent || '' : '';
      check(
        'Auto-arrange asks before replacing manual positions and explains what changes (which objects, this view only, undo)',
        /Replace manual positions in the logical view\?/.test(asked) && /1 object was positioned by hand in the logical view: hq-fw/.test(asked) && /physical view is not changed/.test(asked) && /Ctrl\+Z/.test(asked) &&
          !q('#modal [data-value="both"]') && !!q('#modal [data-value="cancel"]') && !!q('#modal [data-value="arrange"]'),
        asked,
      );
      await answerDialog('cancel');
      check(
        'Cancel leaves both views untouched (positions, stored layout, YAML, undo history, status)',
        rects() === moved && viewState('logical') === logState && viewState('physical') === physState && app.exportText() === textBefore && ad.canUndo() === undoBefore && status('logical') === 'manual' && status('physical') === 'auto',
      );
      click('#btn-arrange-default');
      await answerDialog('arrange');
      check('after confirming, Auto-arrange ignores manual positions (same result as before the move)', rects() === logBefore && status('logical') === 'auto');
      check('… and the other view is exactly as it was', viewState('physical') === physState);
    }
    doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
    check('undo restores the manual position', rects() === moved && status('logical') === 'manual');
    doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'y', ctrlKey: true, bubbles: true }));
    check('redo: "Auto-arranged" again', status('logical') === 'auto' && shows('logical', 'auto'));
    // export -> reload: identical positions in both views
    const exported = app.exportText();
    app.loadText(exported, 'arranged.yaml', 'file');
    click('[data-view-btn="logical"]');
    const logReload = rects();
    click('[data-view-btn="physical"]');
    check('arrange -> export -> reload keeps every position (both views)', logReload === logBefore && rects() === physBefore && !(app.mdoc as ModelDoc).dirty);
    check('status after export -> reload: both "Auto-arranged"', status('physical') === 'auto' && status('logical') === 'auto');
    {
      // a manual adjustment survives export -> reload, and a model edit is not a manual adjustment
      const md = app.mdoc as ModelDoc;
      md.movePositions('physical', new Map([['hq-log', { x: -700, y: 40 }]]), 'Move hq-log');
      app.loadText(md.exportText(), 'manual.yaml', 'file');
      check('status after exporting and reloading a manually adjusted layout: Physical "Manually adjusted"', status('physical') === 'manual' && status('logical') === 'auto' && shows('physical', 'manual'), JSON.stringify(shown()));
      const re = app.mdoc as ModelDoc;
      re.arrange(['physical', 'logical']);
      re.addEntity('device', [['id', strNode('hq-spare')], ['type', strNode('switch')], ['group', strNode('hq-core')]]);
      (app as unknown as { afterEdit(n?: string): void }).afterEdit();
      check('a model edit is not reported as a manual adjustment ("Edited since arranged")', status('physical') === 'edited' && status('logical') === 'edited' && shown().st === 'edited' && shown().current === '' && arrangeLook() === 'todo' && /no longer matches an Auto-arrange option/.test(shown().desc), JSON.stringify(shown()) + ' ' + arrangeLook());
      re.markSaved();
    }
    // an equivalent file with every list reversed arranges identically
    const shuffled = ModelDoc.fromText(EXAMPLES[wanIdx].text, 'shuffled.yaml', 'file').doc as ModelDoc;
    const rev = (n: import('../../yaml/parse').YNode): void => {
      if (n.kind === 'seq') {
        n.items.reverse();
        n.items.forEach(rev);
      } else if (n.kind === 'map') {
        const e = Array.from(n.entries.entries()).reverse();
        n.entries = new Map(e);
        e.forEach(([, v]) => rev(v.value));
      }
    };
    rev(shuffled.root);
    // endpoint order of unidirectional relations carries meaning: restore those
    const revText = shuffled.exportText().replace('endpoints: [hq-rtr1, muc-rtr]', 'endpoints: [muc-rtr, hq-rtr1]').replace('endpoints: ["hq-log:eno1", hq-fw]', 'endpoints: [hq-fw, "hq-log:eno1"]');
    check('reversed file keeps the direction of unidirectional relations', /endpoints: \[muc-rtr, hq-rtr1\]/.test(revText) && /endpoints: \[hq-fw, "hq-log:eno1"\]/.test(revText));
    app.loadText(revText, 'reversed.yaml', 'file');
    const rd = app.mdoc as ModelDoc;
    rd.arrange(['physical', 'logical']);
    const layoutText = (t: string): string => t.slice(t.indexOf('\nlayout:'));
    // the same model in its original order, with both views arranged
    const straight = ModelDoc.fromText(EXAMPLES[wanIdx].text, 'straight.yaml', 'file').doc as ModelDoc;
    straight.arrange(['physical', 'logical']);
    check('an equivalent file with all lists and keys in reverse order arranges identically', layoutText(rd.exportText()) === layoutText(straight.exportText()) && /\n {2}physical:/.test(layoutText(rd.exportText())));
    rd.markSaved();
    // cross-engine determinism: metro-ring-arranged.yaml was computed in Node when the app was built
    const src = exampleNamed('metro-ring.yaml');
    const ref = FIXTURES.find((e) => e.name === 'metro-ring-arranged.yaml');
    if (src && ref) {
      const md = ModelDoc.fromText(src.text, 'metro-ring.yaml', 'file').doc as ModelDoc;
      md.arrange(['physical', 'logical']);
      check('this browser computes exactly the positions that were computed at build time (metro-ring-arranged.yaml)', layoutText(md.exportText()) === layoutText(ref.text));
    }
  }
}
