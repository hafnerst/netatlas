// Self-test section "model-diff": File → Compare with model… — the window with its two columns, its focus and keys, the
// marks in both themes, a line selecting its object, outdated after an edit, and nothing written to the open model.
import { type SelfTestContext, tick } from './context';

const model = (mgmt: boolean, title = 'Lab', rows = 'cm-1,cm-2') => `netatlas: 1
title: ${title}
devices:
  - id: fw
    type: firewall
    policy: {enabled: true, default_action: deny, stateful: true}
    interfaces:
      - {id: e0, ip: 10.1.0.1/24}
${mgmt ? '      - {id: mgmt0, ip: 10.9.0.1/24}\n' : ''}    communication_matrix:
${rows.split(',').map((r) => `      - {id: ${r}, action: DENY, p-type: TCP, d-port: ${r === 'cm-1' ? 22 : 23}}`).join('\n')}
  - {id: log, type: server, services: {syslog: {}}, interfaces: [{id: e0, ip: 10.9.0.9/24}]}
${mgmt ? 'links:\n  - {id: lm, medium: copper, a: "fw:mgmt0", b: "log:e0"}\n' : ''}`;

export async function modelDiff(ctx: SelfTestContext): Promise<void> {
  const { app, doc, check, q } = ctx;
  const count = (sel: string): number => doc.querySelectorAll(sel).length;
  const text = (sel: string): string => (q(sel) as HTMLElement | null)?.textContent || '';

  app.loadText(model(true), 'model-diff.yaml', 'file');
  await tick(30);
  check('a file that is no model is refused, and no window opens', !app.compare.compareText('a: [\n', 'broken.yaml') && !q('.cmp-win') && /was not compared/.test(text('#modal')), text('#modal').slice(0, 120));
  (q('dialog[open]') as HTMLDialogElement | null)?.close();

  check('the comparison opens in a tool window', app.compare.compareText(model(false, 'Lab B', 'cm-2,cm-1'), 'other.yaml') && !!q('#toolwin:not([hidden]) .cmp-win'), '');
  check('the weak spots are being counted, and the rest is there', /counting those of both models/.test(text('[data-cmp-part="weak"]')), text('[data-cmp-part="weak"]'));
  await tick(20);
  check('its focus starts on Save comparison', doc.activeElement === q('#cmp-save'), (doc.activeElement as HTMLElement | null)?.id);
  check('two columns, the functional one in four parts', count('.cmp-col') === 2 && count('#cmp-functional h4') === 4, `${count('.cmp-col')} ${count('#cmp-functional h4')}`);
  await app.compare.counted();
  check('then they are compared, in the same place', /weak spot/.test(text('[data-cmp-part="weak"] .cmp-list')) && !/counting/.test(text('#cmp-functional')) && doc.activeElement === q('#cmp-save'), text('[data-cmp-part="weak"]'));
  check('the header counts both halves', /model changes? · \d+ functional changes?/.test(text('#cmp-counts')), text('#cmp-counts'));
  check('the removed interface and cable, and the moved rows, are listed', /interface mgmt0/.test(text('#cmp-model')) && /cable lm/.test(text('#cmp-model')) && /rule cm-2/.test(text('#cmp-model')) && count('#cmp-model .cmp-moved') === 2, text('#cmp-model').slice(0, 200));
  check('each change is said in a word, not by colour alone', Array.from(doc.querySelectorAll('.cmp-chip')).every((c) => /added|removed|changed|moved/.test(c.textContent || '')), '');

  const win = doc.defaultView as Window;
  const paint = (): string => ['.cmp-removed', '.cmp-moved'].map((s) => win.getComputedStyle(q('.cmp-win ' + s) as HTMLElement).color).join(' ');
  const dark = paint();
  app.theme.set('light');
  await tick(10);
  const light = paint();
  app.theme.set('dark');
  check('the marks take each theme’s colours', dark !== light, `${dark} | ${light}`);

  const line = q('.cmp-win button[data-cmp-ref="link:lm"]') as HTMLButtonElement | null;
  check('a removed object the open model has is a button', !!line, '');
  app.setView('logical');
  line?.click();
  await tick(30);
  check('it selects the cable, in the view that draws it', app.session!.state.selected === 'link:lm' && app.session!.state.view === 'physical', `${app.session!.state.selected} ${app.session!.state.view}`);
  check('the window stays and nothing is written', !!q('.cmp-win') && !app.mdoc!.canUndo(), '');

  app.showTab('yaml');
  await tick(20);
  const src = q('#yaml-src') as HTMLTextAreaElement;
  src.value = src.value.replace('title: Lab', 'title: Edited');
  src.dispatchEvent(new Event('input', { bubbles: true }));
  (q('[data-yaml="apply"]') as HTMLButtonElement).click();
  await tick(30);
  check('after an edit the window says it is outdated', /Outdated/.test(text('#cmp-outdated')), '');
  (q('#cmp-again') as HTMLButtonElement | null)?.click();
  await tick(20);
  check('Compare again computes it anew', !q('#cmp-outdated') && !!q('.cmp-win'), '');

  (q('#cmp-save') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await tick(20);
  check('Esc closes the window', !q('#toolwin:not([hidden]) .cmp-win') && app.compare.current() === null, '');
}
