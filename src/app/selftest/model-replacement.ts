// Self-test section "model-replacement" (src/app/selftest.ts runs it; "#selftest=model-replacement" runs it alone).
import { ModelDoc } from '../../editor/document';
import { type SelfTestContext, tick } from './context';

export async function modelReplacement(ctx: SelfTestContext): Promise<void> {
  const { app, doc, q, check } = ctx;
  // ---- model replacement: nothing of the old model's results, selections or pending work survives
  {
    app.loadExampleNamed('ot-network.yaml');
    await tick();
    app.openDesignChecks();
    app.refreshDesignChecks();
    await tick();
    const a = q('#dc-status')!.textContent || '';
    app.openSpof();
    await tick();
    const genA = app.modelGeneration();
    const running = !app.spofServiceDone();
    app.runCommand('analyze.checks');
    await tick();
    await app.enterExperiments();
    app.runExperimentNow('cabinet-outage');
    await app.exitWorkspace();
    app.runCommand('analyze.checks');
    await tick();
    app.loadExampleNamed('timing-ptp.yaml');
    await tick();
    const b = q('#dc-status')!.textContent || '';
    const rows = Array.from(doc.querySelectorAll('[data-an-root] tr[data-exp]')).map((r) => r.getAttribute('data-exp')).join(',');
    check('another model loaded with Design review in front: its own saved requirements, not evaluated yet (never model A’s verdicts); Analyze stays, bound to it; nothing ran on its own; the session’s history was model A’s and is cleared', /^3 requirements: 2 satisfied, 1 violated/.test(a) && /^4 saved requirements, not evaluated yet\./.test(b) && rows === 'plc-time,plc-time-gm-a,rt-ntp,rt-ntp-gm-a' && app.analyzeTask() === 'review' && !app.simulationOn() && app.analysisHistory().length === 0, `${a} → ${b} [${rows}]`);
    check('… the old model’s experiment runs, selections and pending work are gone (a new model generation; the report’s job is the new model’s or none)', app.modelGeneration() > genA && app.experimentRuns('cabinet-outage').length === 0 && app.analyzeSelection() === '' && app.experimentRunning() === null);
    void running;
    // the consistency findings are the new model's own
    app.openReview('findings');
    await tick();
    const findings = q('#dc-find-h') ? (q('#dc-find-h')!.closest('section') as HTMLElement).textContent || '' : '';
    check('… and its consistency findings are its own (refreshed with the model)', !!q('#dc-find-h') && !/eng-ws|plc\/registers/.test(findings));
    app.openDesignChecks();
    await tick();
    // an ordinary edit is not a replacement: the result stays, marked outdated
    app.refreshDesignChecks();
    await tick();
    const md = app.mdoc as ModelDoc;
    md.remove(['links', md.findEntity('link', 'l-drv')!.index], 'Remove cable');
    (app as unknown as { afterEdit(n?: string): void }).afterEdit();
    await tick();
    check('an ordinary edit keeps the evaluation, marked outdated (Refresh computes it again), never cleared', /4 requirements/.test(q('#dc-status')!.textContent || '') && !!q('[data-an-root] .an-outdated'));
    app.undo();
    await app.exitWorkspace();
    md.markSaved();
  }
}
