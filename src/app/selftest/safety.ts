// Self-test section "safety" (src/app/selftest.ts runs it; "#selftest=safety" runs it alone).
import { ModelDoc } from '../../editor/document';
import type { SelfTestContext } from './context';

export async function safety(ctx: SelfTestContext): Promise<void> {
  const { app, doc, click, check, q, answerDialog } = ctx;
  // ------------------------------------------ safety / errors / offline
  const evil =
    'netatlas: 1\ntitle: "<img src=x onerror=alert(1)>"\ndevices:\n' +
    '  - id: a\n    label: "<script>alert(1)</script>"\n    interfaces: [e0]\n' +
    '  - id: b\n    label: "<svg onload=alert(1)>"\n    interfaces: [e0]\n' +
    'links:\n  - {id: l1, a: "a:e0", b: "b:e0"}\n';
  const res = app.loadText(evil, 'evil.yaml');
  click('[data-view-btn="physical"]');
  const texts = Array.prototype.map.call(doc.querySelectorAll('#viewport .dev-label'), (e: Element) => e.textContent).join('|');
  app.select('device:a');
  check('hostile labels load and are shown literally', res.ok && texts.indexOf('<script>alert(1)</script>') >= 0, texts);
  check('no injected elements (diagram, outline, inspector)', !doc.querySelector('#viewport img, #viewport script, #viewport foreignObject, #side-body img, #side-body script, #outline img, body > img'));

  const bad = app.loadText('netatlas: 1\ndevices:\n  - &a {id: r1}\n', 'bad.yaml');
  check('YAML syntax errors are rejected before editing, with line number', !bad.ok && bad.errors[0].line === 3 && /anchor/.test(bad.errors[0].message) && (app.mdoc as ModelDoc).fileName === 'evil.yaml');
  check('the rejection is explained in a dialog and the current model is kept', /anchor/.test(q('#modal')!.textContent || ''));
  await answerDialog('ok');
  const bad2 = app.loadText('netatlas: 1\ndevices:\n  - id: r1\nlinks:\n  - {id: l1, a: "r1:eth0", b: r2}\n', 'bad2.yaml');
  check('a file with broken references opens as a draft listing its errors', bad2.ok && bad2.errors.length === 2 && /Problems \(2\)/.test(q('[data-tab="problems"]')!.textContent || ''));

  {
    // after everything above (long forms, every tab, both views, dialogs): the page still fits its window
    const root = doc.documentElement;
    (doc.defaultView as Window).scrollTo(0, 100000);
    const scrolled = (doc.defaultView as Window).scrollY || root.scrollTop || doc.body.scrollTop;
    const st = (q('#status') as HTMLElement).getBoundingClientRect();
    const side = (q('#side') as HTMLElement).getBoundingClientRect();
    check(
      'the application fits the window: the document does not scroll, and the side panel ends at the status bar',
      root.scrollHeight <= root.clientHeight && root.scrollWidth <= root.clientWidth && !scrolled && Math.abs(st.bottom - root.clientHeight) <= 1 && side.bottom <= st.top + 0.5,
      `document ${root.scrollWidth}x${root.scrollHeight} in ${root.clientWidth}x${root.clientHeight}, scrolled ${scrolled}, side ends at ${side.bottom}, status ${st.top}–${st.bottom}`,
    );
  }
}
