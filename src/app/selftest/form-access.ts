// Self-test section "form-access" (src/app/selftest.ts runs it; "#selftest=form-access" runs it alone).
// The Edit tab's forms for the keyboard and assistive technology: every control has a name, the hint and the
// messages describe it, an error marks it invalid, Tab after an edit goes on to the next field, the Inspector's
// tabs are real tabs, and the hints belong to the ⓘ (and to a field used from the keyboard).
import { type SelfTestContext, tick } from './context';

export async function formAccess(ctx: SelfTestContext): Promise<void> {
  const { app, doc, q, check, setField, visibleNotes } = ctx;
  const side = q('#side-body') as HTMLElement;
  const shown = (e: Element | null): boolean => !!e && (e as HTMLElement).getClientRects().length > 0;
  /** the visible controls of the Edit tab that have no accessible name from the markup */
  const unnamed = (): string[] =>
    (Array.prototype.slice.call(side.querySelectorAll('input, select, textarea')) as HTMLInputElement[])
      .filter((c) => c.type !== 'hidden' && shown(c))
      .filter((c) => !((c.labels && c.labels.length) || (c.getAttribute('aria-label') || '').trim() || c.getAttribute('aria-labelledby')))
      .map((c) => `${c.tagName.toLowerCase()}[${c.getAttribute('data-t') || ''}] ${c.getAttribute('data-p') || ''}`);
  app.showTab('edit');
  // every visible field has a name: a device (its cards open), a link, a relation, a network, a group, the model settings
  const missing: string[] = [];
  let seen = 0;
  for (const ref of ['device:hq-rtr1', 'device:hq-fw', 'link:' + app.session!.model.links[0].id, 'relation:' + app.session!.model.relations[0].id, 'network:net-users', 'group:hq-edge']) {
    app.select(ref);
    await tick();
    Array.prototype.forEach.call(side.querySelectorAll('details'), (d: HTMLDetailsElement) => (d.open = true));
    seen += side.querySelectorAll('input, select, textarea').length;
    missing.push(...unnamed().map((x) => ref + ': ' + x));
  }
  check('every visible control of the Edit tab has an accessible name (a label, aria-label or aria-labelledby): devices with their cards open, a link, a relation, a network, a group', seen > 100 && !missing.length, `${missing.length} of ${seen}: ${missing.slice(0, 4).join(' | ')}`);

  // what a person sees as notes in a freshly opened device form: no field hint (a hint belongs to the ⓘ, to a field in
  // use or to an error), and the other notes (sentences of a section, "Used by", counts) stay within today's number:
  // this check only ever tightens, so a hint cannot come back unnoticed
  app.select('device:hq-rtr1');
  await tick();
  if (doc.activeElement && doc.activeElement !== doc.body) (doc.activeElement as HTMLElement).blur();
  const notes = visibleNotes();
  const fieldHints = notes.filter((h) => h.matches('.field > .help') && !(h.parentElement as HTMLElement).classList.contains('invalid'));
  check(
    'a freshly opened device form shows no field hint, and no more than 33 other notes (the number of today, it only goes down; the ⓘ and the field in use show hints)',
    fieldHints.length === 0 && notes.length - fieldHints.length <= 33,
    `${fieldHints.length} field hints: ${fieldHints.slice(0, 3).map((h) => (h.textContent || '').slice(0, 40)).join(' | ')}; ${notes.length - fieldHints.length} other notes`,
  );

  // a field's label names its control; its hint describes it, folded away until the field is in use
  app.select('device:hq-rtr1');
  await tick();
  const labelField = Array.prototype.find.call(side.querySelectorAll('.field'), (f: Element) => ((f.querySelector(':scope > label') || { textContent: '' }).textContent || '') === 'Label') as HTMLElement | undefined;
  const ta = labelField ? (labelField.querySelector('textarea') as HTMLTextAreaElement) : null;
  const hint = labelField ? (labelField.querySelector('.help') as HTMLElement) : null;
  const lab = labelField ? (labelField.querySelector(':scope > label') as HTMLLabelElement) : null;
  const tog = labelField ? (labelField.querySelector('.hint-tog') as HTMLElement | null) : null;
  check(
    'a field\'s label is its control\'s label (for = id); its hint is the control\'s description and is folded while the field is not in use; a toggle after the label shows it, outside the Tab order',
    !!ta && !!hint && !!lab && lab.htmlFor === ta.id && (ta.getAttribute('aria-describedby') || '').split(' ').indexOf(hint.id) >= 0 && !shown(hint) && !!tog && tog.tabIndex === -1 && tog.getAttribute('aria-controls') === hint.id,
    ta ? `${lab && lab.htmlFor}/${ta.id} described by ${ta.getAttribute('aria-describedby')}; hint shown ${shown(hint)}` : 'no Label field',
  );
  // a focus that follows a pointer shows nothing (the hint is for the ⓘ); a focus that follows a key shows it
  const key = (k: string, target: EventTarget = doc): void => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  };
  doc.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  if (ta) ta.focus();
  await tick();
  check('… focusing the field with the pointer shows no hint', !shown(hint));
  if (ta) ta.blur();
  key('Tab');
  if (ta) ta.focus();
  await tick();
  check('… focusing it from the keyboard shows its hint', shown(hint));
  if (ta) key('Escape', ta);
  await tick();
  check('… Esc folds it again, the focus stays', !shown(hint) && doc.activeElement === ta);
  if (ta) ta.blur();
  if (tog) tog.click();
  await tick();
  check('… the toggle pins the hint (aria-expanded)', shown(hint) && !!tog && tog.getAttribute('aria-expanded') === 'true');
  doc.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  q('#side-body .inspector')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  await tick();
  check('… another click folds it (aria-expanded false)', !shown(hint) && !!tog && tog.getAttribute('aria-expanded') === 'false');
  check('there is no "Show all field hints" switch any more (the hints belong to the ⓘ)', !q('#hints-all') && !q('#side-body .hint-pref'));

  // an invalid value: the control is invalid and described by its message
  const asnSel = '#side-body input[data-p$=\'"bgp","asn"]\']';
  await setField(asnSel, '99999999999');
  await tick();
  const asn = q(asnSel) as HTMLInputElement | null;
  const asnField = asn ? (asn.closest('.field') as HTMLElement) : null;
  const err = asnField ? (asnField.querySelector('.field-err') as HTMLElement | null) : null;
  check(
    'an invalid value: its control has aria-invalid="true", its error message is part of its description, and its hint is shown',
    !!asn && asn.getAttribute('aria-invalid') === 'true' && !!err && (asn.getAttribute('aria-describedby') || '').split(' ').indexOf(err.id) >= 0 && (!asnField!.querySelector('.help') || shown(asnField!.querySelector('.help'))),
    asn ? `${asn.getAttribute('aria-invalid')} / ${asn.getAttribute('aria-describedby')} / ${err ? err.id + ' ' + err.textContent : 'no message'}` : 'no ASN field',
  );
  app.undo();
  await tick();

  // Tab after an edit: the value is committed and the focus moves on to the next field, not to the page
  app.select('device:hq-rtr1');
  await tick();
  // (Identity: Type, Kind, ID, Role, then Label)
  const role = q('#side-body input[data-p$=\',"role"]\']') as HTMLInputElement | null;
  if (role) {
    role.focus();
    role.value = 'edge';
    role.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
  }
  await tick();
  const a = doc.activeElement as HTMLElement | null;
  // (as written in the file: the model reports a derived role while none is written)
  const written = (/id: hq-rtr1\n(?: {4}.*\n)*? {4}role: (\S+)/.exec(app.exportText()) || ['', ''])[1];
  check(
    'Tab after editing a field commits the value and moves the focus to the next field (Role → Label), not to the page',
    written === 'edge' && !!a && a.tagName === 'TEXTAREA' && /"label"\]$/.test(a.getAttribute('data-p') || ''),
    `role ${written}; focus ${a ? a.tagName + ' ' + (a.getAttribute('data-p') || a.id) : 'none'}`,
  );
  const plain = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true });
  if (a) a.dispatchEvent(plain);
  await tick();
  check('… a field without an edit leaves Tab to the browser (the key is not intercepted)', !!a && !plain.defaultPrevented && doc.activeElement === a);
  app.undo();
  await tick();

  // the Inspector's tabs: a tablist of tabs, one selected, the panel labelled by it; ← → move between them
  const tabs = Array.prototype.slice.call(doc.querySelectorAll('#side .tabs button[data-tab]')) as HTMLElement[];
  const sel = tabs.filter((t) => t.getAttribute('aria-selected') === 'true');
  check(
    'the Inspector tabs are tabs: role=tab, exactly one aria-selected (Edit), it alone in the Tab order, and the body is its tabpanel',
    tabs.length === 6 && tabs.every((t) => t.getAttribute('role') === 'tab' && t.getAttribute('aria-controls') === 'side-body') && sel.length === 1 && sel[0].getAttribute('data-tab') === 'edit' && tabs.filter((t) => t.tabIndex === 0).length === 1 && side.getAttribute('role') === 'tabpanel' && side.getAttribute('aria-labelledby') === sel[0].id,
    tabs.map((t) => `${t.getAttribute('data-tab')}:${t.getAttribute('aria-selected')}:${t.tabIndex}`).join(' '),
  );
  sel[0].focus();
  sel[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
  await tick();
  const now = doc.activeElement as HTMLElement | null;
  check('… ArrowRight shows and focuses the next tab (Details); Home goes back to the first', app.currentTab() === 'details' && !!now && now.getAttribute('data-tab') === 'details' && now.getAttribute('aria-selected') === 'true' && side.getAttribute('aria-labelledby') === now.id);
  if (now) now.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));
  await tick();
  check('… Home: the first tab (Edit)', app.currentTab() === 'edit' && (doc.activeElement as HTMLElement).getAttribute('data-tab') === 'edit');

  // the sections of a form are headings (screen-reader navigation by heading)
  const groups = Array.prototype.slice.call(side.querySelectorAll('.inspector [data-group]')) as HTMLElement[];
  const noHeading = groups.filter((g) => !g.querySelector(':scope > h4, :scope > h5, :scope > .fold-head > h4, :scope > .vpn-line > [role="heading"], :scope > summary [role="heading"]')).map((g) => g.getAttribute('data-group'));
  check('every section of the Edit tab has a heading as its title (h4; h5 inside an interface card)', groups.length > 3 && !noHeading.length, noHeading.join(', '));
}
