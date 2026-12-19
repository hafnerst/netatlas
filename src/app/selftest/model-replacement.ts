// Self-test section "model-replacement" (src/app/selftest.ts runs it; "#selftest=model-replacement" runs it alone).
import { ModelDoc } from '../../editor/document';
import { type SelfTestContext, tick } from './context';

export async function modelReplacement(ctx: SelfTestContext): Promise<void> {
  const { app, q, check } = ctx;
  // ---- model replacement: nothing of the old model's results, selections or pending work survives
  {
    app.loadExampleNamed('ot-network.yaml');
    await tick();
    app.openAnalyze();
    await tick();
    app.turnOff('device:cell-sw');
    await tick();
    const a = app.offRefs().join();
    const genA = app.modelGeneration();
    await app.enterExperiments();
    app.runExperimentNow('cabinet-outage');
    await app.exitWorkspace();
    app.openAnalyze();
    await tick();
    app.loadExampleNamed('timing-ptp.yaml');
    await tick();
    check('another model loaded with Analyze in front: everything is on again (never model A’s what-if); Analyze stays, bound to the new model, its switches are its own', a === 'device:cell-sw' && app.offRefs().length === 0 && app.analyzeTask() === 'analyze' && app.workspace() === 'analyze' && !q('#onoff-banner .onoff-banner') && !!q('#onoff-list [data-onoff="device:gm-a"]') && !q('#onoff-list [data-onoff="device:cell-sw"]') && /Everything is on/.test(q('#ws-an-right')!.textContent || ''));
    check('… the old model’s experiment runs, selections and pending work are gone (a new model generation)', app.modelGeneration() > genA && app.experimentRuns('cabinet-outage').length === 0 && app.analyzeSelection() === '' && app.experimentRunning() === null);
    // an ordinary edit is not a replacement: what is off stays off, its result follows the edit
    app.turnOff('link:' + app.session!.model.links[0].id);
    await tick();
    const md = app.mdoc as ModelDoc;
    const was = app.offRefs().length;
    md.remove(['links', md.findEntity('link', app.session!.model.links[1].id)!.index], 'Remove cable');
    (app as unknown as { afterEdit(n?: string): void }).afterEdit();
    await tick();
    check('an ordinary edit keeps what is off, and the answer follows the model', was === 1 && app.offRefs().length === 1 && !!q('#onoff-banner .onoff-banner'));
    app.undo();
    await app.exitWorkspace();
    md.markSaved();
  }
}
