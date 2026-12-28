// Self-test section "experiments" (src/app/selftest.ts runs it; "#selftest=experiments" runs it alone).
import type { Experiment } from '../../model/experiments';
import { type SelfTestContext, tick } from './context';

export async function experiments(ctx: SelfTestContext): Promise<void> {
  const { app, doc, check, q } = ctx;
  // ---- the Experiments workspace: the panels, an explicit Run, the step states and verdicts, Stop, Reset, the editor
  {
    const exYaml = 'netatlas: 1\ntitle: Experiment check\ndevices:\n  - {id: a, type: endpoint, interfaces: [{id: e0, ip: 10.0.0.1/24}]}\n  - {id: b, type: endpoint, interfaces: [{id: e0, ip: 10.0.0.2/24}]}\nlinks:\n  - {id: l1, a: "a:e0", b: "b:e0"}\nexperiments:\n  - id: cut\n    name: The cable cut\n    duration: 40s\n    actions:\n      - {id: ping1, at: 5s, do: send, target: a, to: b}\n      - {at: 15s, do: fail, target: l1}\n      - {id: ping2, at: 20s, do: send, target: a, to: b}\n    observe:\n      - {at: 12s, of: send, target: ping1, expect: delivered}\n      - {of: send, target: ping2, expect: failed}\n      - {of: link, target: l1, expect: down}\n';
    const loaded = app.loadText(exYaml, 'experiment-check.yaml', 'file');
    await tick();
    const before = app.exportText();
    const undoBefore = app.mdoc!.canUndo();
    await app.enterExperiments();
    await tick();
    check('entering Experiments changes nothing in the model and adds no undo step', app.exportText() === before && app.mdoc!.canUndo() === undoBefore);
    check(
      'Simulate → Experiments… enters the Experiments workspace: its panels named (Experiments, Step, Experiment run), the banner with Exit Experiments, Simulate marked; the experiment selected; nothing has run (opening never starts one)',
      loaded.ok && app.workspace() === 'experiments' && q('#sim-setup-title')!.textContent === 'Experiments' && q('#sim-actions-title')!.textContent === 'Step' && q('#sim-dock-title')!.textContent === 'Experiment run' && /Exit Experiments/.test(q('#ws-exit-banner')!.textContent || '') && q('#simulate-btn')!.getAttribute('aria-current') === 'true' && q('[data-an-root], .ex-item[data-exp="cut"]')!.getAttribute('aria-pressed') === 'true' && app.experimentRuns('cut').length === 0 && !app.simulationOn() && /Nothing has run: press Run/.test(q('#ex-progress')!.textContent || '') && !(q('#ex-run') as HTMLButtonElement).disabled,
    );
    check('… before a run, a short summary (start, duration, actions, observations, scope) and what it will do, in order, each step with its time', /StartFreshly booted.*Duration40 s.*Actions3.*Observations3.*ScopeEntire model \(2 devices\)/.test(q('#ex-summary')!.textContent || '') && /At 5 s: Send from a → b/.test(q('.ex-plan')!.textContent || '') && /At 12 s: delivery of “ping1” — expect delivered/.test(q('.ex-plan')!.textContent || ''));
    // Run, through its button: it plays in the diagram (the simulation's pacing and dots), only its own traffic shown
    (q('#ex-run') as HTMLElement).click();
    await tick();
    const pb = app.experimentPlayback();
    check('Run plays the experiment in the diagram: the shared simulation controller with the experiment’s simulation, only its traffic shown, no in-diagram events; editing paused; Pause, the speed and Skip to result (the primary button) offered', !!pb && !!pb.experiment && app.simulationOn() && pb.sim === app.experimentRunner()!.simulation && !!app.editLock() && !!q('#ex-pause') && !!q('#ex-speed') && !!q('#ex-skip') && q('#ex-skip')!.classList.contains('primary') && !pb.diagramClick('device:a', 10, 10) && app.workspace() === 'experiments');
    if (pb) {
      // the clock runs as the pacing says: advance it (as frames would), and see the experiment's send on screen
      for (let k = 0; k < 60 && !pb.pacer.items.some((it) => it.f.test !== undefined); k++) pb.advance(100);
      const shown = pb.drawItems();
      check('… its send’s messages are drawn as dots (the experiment’s own operation); nothing unrelated is', shown.length > 0 && shown.every((d) => app.experimentRunner()!.relevance.classify(d.f) !== null), `${shown.length} drawn`);
    }
    (q('#ex-pause') as HTMLElement).click();
    await tick();
    check('… Pause holds its clock (Play resumes it)', !!pb && !pb.playing && (q('#ex-pause') as HTMLElement).textContent === 'Play' && /^Paused on scenario time/.test(q('#ex-progress')!.textContent || ''));
    // Skip to result: the rest at once, the same events
    (q('#ex-skip') as HTMLElement).click();
    await tick();
    const obs = (): string => Array.from(doc.querySelectorAll('#ws-exp-dock .ex-obs li')).map((x) => x.getAttribute('data-outcome')).join(',');
    const steps = Array.from(doc.querySelectorAll('#ws-exp-dock .ex-steplog li')).map((x) => x.getAttribute('data-state')).join(',');
    check('Run: from a clean start on scenario time; each action submitted (or refused, with why), each observation’s verdict with what was found; the diagram marks the targets with their verdicts', app.experimentRuns('cut').length === 1 && app.experimentRuns('cut')[0].timing === 'scenario' && obs() === 'satisfied,satisfied,satisfied' && steps === 'submitted,submitted,submitted' && /Done: 3 observations: 3 satisfied/.test(q('#ex-progress')!.textContent || '') && !!q('#viewport [data-ref="link:l1"].ws-ok') && !app.simulationOn() && !app.editLock() && !app.experimentPlayback(), `${obs()} / ${steps}`);
    app.runExperimentNow('cut');
    await tick();
    (q('#ex-compare') as HTMLElement).click();
    await tick();
    check('… run again from the same start: the same verdicts; Compare with the previous run says so', /Every observation came out as before/.test(q('#ex-compare-cut')!.textContent || '') && /The event sequences are the same/.test(q('#ex-compare-cut')!.textContent || ''), q('#ex-compare-cut') ? q('#ex-compare-cut')!.textContent || '' : 'no comparison');
    // Stop: the run ends where it is, what was not reached is said; nothing of it goes on afterwards
    (q('#ex-run') as HTMLElement).click();
    (q('#ex-stop') as HTMLElement).click();
    await tick();
    const runs3 = app.experimentRuns('cut').length;
    for (let k = 0; k < 10; k++) await tick();
    const last = app.experimentRuns('cut')[runs3 - 1];
    check('Stop ends the run where it is: undecided observations say so; no callback of it runs afterwards (nothing more is added)', !app.experimentRunning() && !!last && last.state === 'stopped' && last.observations.some((o) => /not decided: the run was stopped/.test(o.actual)) && app.experimentRuns('cut').length === runs3 && /^Stopped/.test(q('#ex-progress')!.textContent || ''));
    (q('#ex-reset') as HTMLElement).click();
    await tick();
    check('Reset results: the runs of this session are gone; what it will do is shown again', app.experimentRuns('cut').length === 0 && !!q('.ex-plan') && app.exportText() === before);
    // ---- the editor: a new experiment, a step's kind chosen and kept while it is incomplete
    (q('#ex-new') as HTMLElement).click();
    await tick();
    const sel = (id: string, v: string): void => {
      const s = q('#' + id) as HTMLSelectElement;
      s.focus();
      s.value = v;
      s.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const ex = (): Experiment => app.session!.model.experiments[1];
    check('New experiment: added (one undo step) and selected, its name field focused; nothing runs', app.session!.model.experiments.length === 2 && app.experimentSelection().exp === ex().id && doc.activeElement === q('#ex-name') && !app.experimentRunning());
    sel('ex-add-action', 'power_off');
    await tick();
    check('+ Add action: the step is added and selected at once, though its target is not configured yet; the entry says so (⚠) and Run says why it can’t run', ex().actions.length === 1 && app.experimentSelection().list === 'actions' && app.experimentSelection().index === 0 && (q('#ex-kind') as HTMLSelectElement).value === 'power_off' && /⚠/.test(q('[data-ex-step="actions:0"]')!.textContent || '') && (q('#ex-run') as HTMLButtonElement).disabled && /can’t run yet/.test((q('#ex-run') as HTMLElement).title));
    sel('ex-kind', 'shut');
    await tick();
    check('choosing another action is accepted and kept after the panels are drawn again; the keyboard stays on the choice', (q('#ex-kind') as HTMLSelectElement).value === 'shut' && ex().actions[0].do === 'shut' && doc.activeElement === q('#ex-kind') && !!q('#ex-target-dev'));
    sel('ex-target-dev', 'a');
    await tick();
    check('a device chosen for an interface target is kept as a draft (not written yet); its interfaces are offered', (q('#ex-target-dev') as HTMLSelectElement).value === 'a' && !(q('#ex-target-own') as HTMLSelectElement).disabled && ex().actions[0].target === '' && doc.activeElement === q('#ex-target-own'));
    sel('ex-target-own', 'e0');
    await tick();
    check('… the interface completes it: written (a:e0), the step configured (✓)', ex().actions[0].target === 'a:e0' && !ex().actions[0].missing.length && /✓/.test(q('[data-ex-step="actions:0"]')!.textContent || ''));
    sel('ex-kind', 'join');
    await tick();
    check('a kind that takes the same target keeps it; its own required field appears, said missing while the step stays editable', ex().actions[0].target === 'a:e0' && !!q('#ex-f-group') && (q('#ex-f-group') as HTMLElement).getAttribute('aria-invalid') === 'true' && ex().actions[0].missing.indexOf('group') >= 0 && !q('#ex-note'));
    sel('ex-kind', 'power_off');
    await tick();
    check('a kind that can’t take the target clears it deliberately, and says what it cleared', ex().actions[0].target === '' && /Cleared: target/.test(q('#ex-note')!.textContent || ''));
    sel('ex-target', 'b');
    await tick();
    sel('ex-add-observation', 'device');
    await tick();
    check('+ Add observation: selected at once with its expected outcome preset (operational); its target still to choose', ex().observations.length === 1 && app.experimentSelection().list === 'observe' && (q('#ex-expect') as HTMLSelectElement).value === 'operational' && ex().observations[0].missing.indexOf('target') >= 0);
    sel('ex-target', 'b');
    await tick();
    sel('ex-expect', 'off');
    await tick();
    check('… configured: the experiment can run now (and still nothing ran)', !ex().problems.length && !(q('#ex-run') as HTMLButtonElement).disabled && app.experimentRuns(ex().id).length === 0);
    const y1 = app.exportText();
    app.undo();
    await tick();
    check('undo takes the last choice back (one step); the selection stays on the step', ex().observations[0].expect === 'operational' && app.experimentSelection().list === 'observe' && (q('#ex-expect') as HTMLSelectElement).value === 'operational');
    app.redo();
    await tick();
    check('… redo brings it back', app.exportText() === y1 && (q('#ex-expect') as HTMLSelectElement).value === 'off');
    // saved and loaded again: the steps as configured
    const name = ex().name;
    app.loadText(y1, 'experiment-check.yaml', 'file');
    await tick();
    const back = app.session!.model.experiments[1];
    check('saved and loaded again: the steps as configured (the workspace stays, bound to the loaded model)', app.workspace() === 'experiments' && !!back && back.name === name && back.actions[0].do === 'power_off' && back.actions[0].target === 'b' && back.observations[0].expect === 'off' && app.experimentRuns('cut').length === 0);
    // the saved expectations as an observation: what the model has, never invented
    app.selectExperimentStep({ exp: back.id, list: null, index: -1 });
    sel('ex-add-observation', 'expectations');
    await tick();
    check('an observation of the saved expectations offers what the model has: with none, it says so and the experiment can’t run (no requirement is invented)', /no saved expectations/.test(q('#ws-exp-right')!.textContent || '') && (q('#ex-run') as HTMLButtonElement).disabled);
    // Exit: the editing panels again
    const undoNow = app.mdoc!.canUndo();
    const yNow = app.exportText();
    (q('#ws-exit-banner') as HTMLElement).click();
    await tick();
    check('Exit Experiments: the Objects list and the Inspector again; nothing of entering or exiting is an undo step', app.workspace() === 'edit' && !!q('#outline-body') && (q('#sim-dock') as HTMLElement).hidden && app.mdoc!.canUndo() === undoNow && app.exportText() === yNow);
    app.mdoc!.markSaved();
  }
}
