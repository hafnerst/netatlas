// Self-test section "offline" (src/app/selftest.ts runs it; "#selftest=offline" runs it alone).
import type { SelfTestContext } from './context';

export async function offline(ctx: SelfTestContext): Promise<void> {
  const { app, doc, check, violations } = ctx;
  const perf = (doc.defaultView as Window).performance;
  const resources = perf && perf.getEntriesByType ? perf.getEntriesByType('resource').length : 0;
  check('no network resources requested', resources === 0, String(resources));
  check('no CSP violations', violations === 0, String(violations));

  app.mdoc!.markSaved();
  app.loadExample(0);
}
