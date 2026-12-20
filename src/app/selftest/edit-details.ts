// Self-test section "edit-details" (src/app/selftest.ts runs it; "#selftest=edit-details" runs it alone).
import { type SelfTestContext, tick } from './context';

export async function editDetails(ctx: SelfTestContext): Promise<void> {
  const { app, doc, click, textsOf, q, check } = ctx;
  // ------------------------------------------------ Edit and Details read alike
  {
    app.loadExample(0);
    app.select('device:hq-rtr1');
    click('[data-tab="edit"]');
    await tick();
    // (a folded section's title is in its summary row)
    // (the form's own sections, not those nested in an interface card)
    const editGroups = textsOf('#side-body .inspector > .fgroup > .fgroup-title, #side-body .inspector > .fgroup > summary > .fgroup-title').join('|');
    const editHead = !!q('#side-body .insp-head .badge') && !!q('#side-body .insp-head .ih-status');
    const buttons = textsOf('#side-body .insp-actions .ib-label').join('|');
    click('[data-tab="details"]');
    await tick();
    const detGroups = textsOf('#side-body .fgroup > .fgroup-title').join('|');
    const detHead = !!q('#side-body .insp-head .badge') && !!q('#side-body .insp-head .ih-status');
    const card = (sel: string): string => {
      const e = q(sel);
      if (!e) return '';
      const cs = doc.defaultView!.getComputedStyle(e);
      return `${cs.borderTopStyle} ${cs.borderTopLeftRadius}`;
    };
    check(
      'Edit and Details share the object header and present their content in the same titled cards (Edit, essentials first: Identity, Notes, Group / location, Port placement, Protocols, Services, Network policy, then Simulation with its count; Details: Overview and its sections); Duplicate and Delete keep their names',
      editHead && detHead && /^Identity\|Notes\|Group \/ location\|Port placement\|Protocols \(routing services\)\|Services\|Network policy\|Simulation \(\d+\)/.test(editGroups) && /^Overview\|Physical interfaces/.test(detGroups) && buttons === 'Duplicate|Delete' && card('#side-body .fgroup') === 'solid 9px' && doc.documentElement.scrollHeight <= doc.documentElement.clientHeight + 1,
      editGroups + ' // ' + detGroups,
    );
    click('[data-tab="legend"]');
  }
}
