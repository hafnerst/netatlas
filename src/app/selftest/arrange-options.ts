// Self-test section "arrange-options" (src/app/selftest.ts runs it; "#selftest=arrange-options" runs it alone).
import { ModelDoc } from '../../editor/document';
import { type SelfTestContext, tick } from './context';

export async function arrangeOptions(ctx: SelfTestContext): Promise<void> {
  const { app, doc, click, shown, arrangeBtn, q, check, status, shows, answerDialog, STRATS } = ctx;
  // ------------------------------------------------ Auto-arrange options in the application
  {
    app.loadExampleNamed('metro-ring.yaml');
    app.setView('physical');
    const md = (): ModelDoc => app.mdoc as ModelDoc;
    const pos =(v: 'physical' | 'logical'): string => JSON.stringify(Array.from(app.session!.positionsFor(v)));
    const want = (v: 'physical' | 'logical', st: 'default' | 'compact' | 'structured'): string => JSON.stringify(Array.from(md().autoLayout(v, st)));
    const logBefore = pos('logical');
    click('#btn-arrange-compact');
    await tick(10);
    const compactShown = pos('physical') === want('physical', 'compact') && shown().current === 'compact' && arrangeBtn('compact').getAttribute('aria-disabled') === 'true' && !arrangeBtn('compact').disabled && !arrangeBtn('default').disabled && !arrangeBtn('structured').disabled && /arranged with Compact/.test(shown().desc);
    const undoLabel = md().canUndo();
    click('#btn-arrange-structured');
    await tick(10);
    const structuredShown = pos('physical') === want('physical', 'structured') && shown().current === 'structured';
    // Structured draws every cable with horizontal and vertical segments only, and says so on the scene
    const straight = (): boolean => {
      const scene = q('#canvas .scene');
      const paths = Array.from(doc.querySelectorAll('#canvas .cable-line'));
      return !!scene && scene.classList.contains('orthogonal') && paths.length > 0 && paths.every((pa) => {
        const pts = (pa.getAttribute('d') || '').match(/-?[\d.]+/g)!.map(Number);
        for (let k = 0; k + 3 < pts.length; k += 2) if (Math.abs(pts[k] - pts[k + 2]) > 0.15 && Math.abs(pts[k + 1] - pts[k + 3]) > 0.15) return false;
        return true;
      });
    };
    const rightAngles = straight();
    click('#btn-arrange-structured');
    await tick(10);
    check(
      'Auto-arrange → Compact and → Structured arrange the physical view (one undo step each), the matching option is selected and disabled, the others stay available; Structured draws the cables at right angles only; the logical view is not changed',
      compactShown && undoLabel === 'Auto-arrange (physical view, Compact)' && structuredShown && rightAngles && md().canUndo() === 'Auto-arrange (physical view, Structured)' && pos('logical') === logBefore && status('logical') === 'auto',
      `${compactShown} ${undoLabel} ${structuredShown} ${rightAngles}`,
    );
    // a device moved after Structured: its cables are routed again, still at right angles; undo takes the move back
    {
      const sv0 = app.session!;
      const id0 = sv0.model.devices[0].id;
      const p0 = sv0.positionsFor('physical').get(id0)!;
      md().movePositions('physical', new Map([[id0, { x: p0.x + 120, y: p0.y + 60 }]]), 'Move ' + id0);
      (app as unknown as { afterEdit(n?: string): void }).afterEdit();
      const stillStraight = straight() && shown().current === '' && /keep the right angles of Structured/.test(shown().desc);
      app.undo();
      check('a device moved after Structured: no option is selected, the lines keep their right angles (the status says so); undo brings Structured back', stillStraight && shown().current === 'structured', `${stillStraight} ${shown().desc}`);
    }
    // the match comes from the positions and the routing: undo brings Compact back as the selected option, with standard routing
    app.undo();
    const back = shown().current === 'compact' && !q('#canvas .scene')!.classList.contains('orthogonal');
    // a manual move: nothing matches, all three can be used, and replacing it asks first
    const sv = app.session!;
    const id = sv.model.devices[0].id;
    const p = sv.positionsFor('physical').get(id)!;
    md().movePositions('physical', new Map([[id, { x: p.x + 333, y: p.y + 77 }]]), 'Move ' + id);
    (app as unknown as { afterEdit(n?: string): void }).afterEdit();
    const manual = shows('physical', 'manual');
    click('#btn-arrange-compact');
    await tick(10);
    const asked = !!q('#modal[open]') && /Replace manual positions in the physical view\?/.test(q('#modal')!.textContent || '') && !!q('#modal [data-value="arrange"]') && /Compact/.test(q('#modal [data-value="arrange"]')!.textContent || '');
    await answerDialog('cancel');
    const kept = sv.positionsFor('physical').get(id)!.x === p.x + 333;
    check('the selected option follows the positions (after undo: Compact); after a manual move no option is selected, and replacing manual positions with any option asks first (Cancel keeps them)', back && manual && asked && kept, `${back} ${manual} ${asked} ${kept}`);
    // a filtered view: the options arrange the shown devices only, temporarily
    const yaml = app.exportText();
    app.setDevices(sv.model.devices.slice(0, 4).map((d) => d.id));
    click('#btn-arrange-structured');
    await tick(10);
    const filtered = app.session!.filteredArrangedWith('physical');
    check('in a filtered view an option arranges the shown devices only, temporarily: the YAML is unchanged and the option is selected', filtered[0] === 'structured' && shown().current === 'structured' && app.exportText() === yaml && (q('#arrange-group') as HTMLElement).getAttribute('data-filtered') === 'true', filtered.join());
    app.setDevices(sv.model.devices.map((d) => d.id));
    md().markSaved();
    // identical results: a model with one device gets the same positions from every strategy; the tie is resolved in favour of Default
    app.newModel();
    md().addEntity('device');
    (app as unknown as { afterEdit(n?: string): void }).afterEdit();
    const same = STRATS.map((st) => `${st}:${arrangeBtn(st).getAttribute('aria-pressed')}/${arrangeBtn(st).disabled || arrangeBtn(st).getAttribute('aria-disabled') === 'true'}/${arrangeBtn(st).classList.contains('same')}`).join(' ');
    check(
      'when strategies give identical positions, Default is the selected one and the others are disabled and say they give the same positions (they never pretend to differ)',
      // (Structured routes at right angles and puts the device on its grid: it is a change)
      same === 'default:true/true/false compact:false/true/true structured:false/false/false' && /gives exactly the same positions as Default/.test(arrangeBtn('compact').title) && /\(Compact gives the same positions\)/.test(shown().desc),
      same + ' ' + shown().desc,
    );
    md().markSaved();
  }
}
