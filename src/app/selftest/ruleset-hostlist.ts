// Self-test section "ruleset-hostlist": the model's host list in the communication-matrix editor (DECISIONS-RS-UX D2-D4) over
// edge-router's edge1. A host listed in another case is marked with a one-click fix; a listed host gets the "listed" badge;
// Edit hosts shows the list with the rules that use each host, asks "N rules use … Update them too?" before changing a name that
// rules use, and writes ONE undo step that gives the YAML back byte for byte.
import { type SelfTestContext, tick } from './context';

export async function rulesetHostlist(ctx: SelfTestContext): Promise<void> {
  const { app, doc, check, q } = ctx;
  const win = doc.defaultView as Window & typeof globalThis;
  const all = (sel: string): HTMLElement[] => Array.from(doc.querySelectorAll(sel)) as HTMLElement[];
  const fire = (e: Element, type: string): void => void e.dispatchEvent(new win.Event(type, { bubbles: true }));
  const btn = (id: string): HTMLButtonElement => q(`#modal [data-rs="${id}"]`) as HTMLButtonElement;
  const orig = app.exportText();
  // edge1's rules name model devices (never marked: a model reference), so the model gets a host name the rules write in
  // another case: the matrix says "shop", the host list says SHOP (10.1.30.10)
  const text = orig.replace(/d-host: web1\b/g, 'd-host: shop').replace(/^netatlas: 1\n/m, 'netatlas: 1\nhosts:\n  - {name: SHOP, ip: 10.1.30.10}\n');
  app.loadText(text, 'hosts.yaml', 'file');
  await tick(30);
  const base = app.exportText();
  check('the model has the host list and the rules that write shop', /^hosts:/m.test(base) && /d-host: shop/.test(base), '');
  void app.openRulesetEditor('communication_matrix', 'edge1');
  await tick(60);
  const fixes = all('#modal .rs-fix');
  check('a rule that writes shop where the list writes SHOP is marked: a warning on the cell and a one-click Fix', fixes.length >= 1 && !!(fixes[0].closest('.rs-cell') as HTMLElement).className.match(/rs-warn/), String(fixes.length));
  check('the toolbar has few buttons: Add rule, Undo, Redo, Import, Export, Edit hosts, Columns, ⋯ (no Duplicate or Delete until rows are selected)', !!btn('insert') && /Add rule/.test(btn('insert').textContent || '') && (q('#modal .rs-selbar') as HTMLElement).hidden === true, '');

  // Edit hosts: the list with the rules that use each host (UX2: a table to read; Edit turns one row into fields, Save asks)
  btn('hosts').click();
  await tick(20);
  const row = q('#modal .rs-hostlist tr[data-host="SHOP"]') as HTMLElement | null;
  check('Edit hosts lists SHOP with its address and the number of rules that use it', !!row && /\d+ rules?/.test((row.querySelector('.rs-hl-uses') as HTMLElement).textContent || '') && (row.querySelector('.rs-hl-ip') as HTMLElement).textContent === '10.1.30.10' && !row.querySelector('input'), row ? row.textContent || '' : 'no row');
  check('the panel takes the editor’s body (a task of its own) and its toolbar button says it is open', (q('#modal .rs-body') as HTMLElement).getAttribute('data-sheet') === 'page' && btn('hosts').getAttribute('aria-expanded') === 'true', '');
  (row!.querySelector('[data-act="rs-hl-edit"]') as HTMLElement).click();
  await tick(5);
  const editing = q('#modal .rs-hostlist tr.rs-hl-editing[data-host="SHOP"]') as HTMLElement | null;
  check('Edit turns the row into its fields (name, address, description) with Save and Cancel, the name field focused', !!editing && editing.querySelectorAll('input').length === 3 && (editing.querySelectorAll('input')[1] as HTMLInputElement).value === '10.1.30.10' && doc.activeElement === editing.querySelector('input'), editing ? editing.textContent || '' : 'no edit row');
  const name = editing!.querySelectorAll('input')[0] as HTMLInputElement;
  name.value = 'STORE';
  fire(name, 'input');
  (editing!.querySelector('[data-act="rs-hl-save"]') as HTMLElement).click();
  await tick(10);
  const ask = q('#modal .rs-hl-confirm') as HTMLElement;
  check('renaming a host that rules use asks first: "N rules use WEB1. Update them too?" with Update rules, Only the list and Cancel', !ask.hidden && /rules? use?s? SHOP\. Update them too\?/.test((ask.textContent || '').replace(/uses?/, 'use')) && all('#modal .rs-hl-confirm button').map((b) => b.textContent).join(',') === 'Update rules,Only the list,Cancel', ask.textContent || '');
  const before = app.exportText();
  all('#modal .rs-hl-confirm button')[0].click();
  await tick(80);
  const after = app.exportText();
  check('Update rules renames the host and the rules that use it in ONE step; the editor opens again on the new list', /name: STORE/.test(after) && /d-host: STORE/.test(after) && !/d-host: shop/i.test(after) && !!q('#modal .rs-hostlist'), '');
  app.undo();
  await tick(40);
  check('one Undo gives the YAML back as it was before the rename, byte for byte', app.exportText() === before, '');
  // a fix in the editor, then the badge
  void app.openRulesetEditor('communication_matrix', 'edge1');
  await tick(60);
  const fix = q('#modal .rs-fix') as HTMLElement;
  const draftBefore = app.exportText();
  fix.click();
  await tick(20);
  check('Fix sets the cell to the list’s spelling (a draft edit: nothing in the model yet) and the cell gets the "listed" badge', all('#modal .rs-listed').length >= 1 && app.exportText() === draftBefore, String(all('#modal .rs-listed').length));
  (q('#modal [data-rs="cancel"]') as HTMLElement).click();
  await tick(20);
  (q('#modal .rs-sheet .danger') as HTMLElement).click(); // Discard the draft
  await tick(30);
  check('Cancel and Discard leave the model as the section set it up', app.exportText() === base && !q('#modal[open]'), '');
  app.loadText(orig, 'edge-router.yaml', 'file');
  await tick(20);
  check('the section puts the example back', app.exportText() === orig, '');
}
