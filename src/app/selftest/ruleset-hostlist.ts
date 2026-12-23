// Self-test section "ruleset-hostlist": the model's host list in the communication-matrix editor (DECISIONS-RS-UX D2-D4) over
// edge-router's edge1. A host listed in another case is marked with a one-click fix; a listed host gets the "listed" badge;
// Hosts… shows the list beside the table with the rules that use each host; a rename is a draft step that says which rules it
// changes, and Apply writes it as ONE undo step that gives the YAML back byte for byte.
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

  // Hosts…: the list beside the table; SHOP is a list entry with the rules that use it; an edit is a draft step
  btn('hosts').click();
  await tick(20);
  const row = (name: string): HTMLElement | null => q(`#modal .rs-hostlist tr[data-host="${name}"]`) as HTMLElement | null;
  const shop = row('SHOP');
  check('Hosts… lists SHOP as a list entry with its address and the number of rules that use it', !!shop && shop.getAttribute('data-source') === 'list' && /\d+ rules?/.test((shop.querySelector('.rs-hl-uses') as HTMLElement).textContent || '') && (shop.querySelector('.rs-hl-ip') as HTMLElement).textContent === '10.1.30.10' && !shop.querySelector('input'), shop ? shop.textContent || '' : 'no row');
  check('the panel stands beside the table (not instead of it) and its toolbar button says it is open', (q('#modal .rs-body') as HTMLElement).getAttribute('data-sheet') === 'side' && btn('hosts').getAttribute('aria-expanded') === 'true' && all('#modal .rs-grid .rs-row').length > 0, (q('#modal .rs-body') as HTMLElement).getAttribute('data-sheet') || '');
  check('a host that rules name cannot be deleted: the button says so', (shop!.querySelector('[data-act="rs-hl-delete"]') as HTMLElement).getAttribute('aria-disabled') === 'true', '');
  (shop!.querySelector('[data-act="rs-hl-edit"]') as HTMLElement).click();
  await tick(5);
  const editing = q('#modal .rs-hostlist tr.rs-hl-editing[data-host="SHOP"]') as HTMLElement | null;
  check('Edit turns the row into its fields (name, address, description) with Save and Cancel, the name field focused', !!editing && editing.querySelectorAll('input').length === 3 && (editing.querySelectorAll('input')[1] as HTMLInputElement).value === '10.1.30.10' && doc.activeElement === editing.querySelector('input'), editing ? editing.textContent || '' : 'no edit row');
  const name = editing!.querySelectorAll('input')[0] as HTMLInputElement;
  name.value = 'STORE';
  fire(name, 'input');
  const effect = (editing!.querySelector('.rs-hp-effect') as HTMLElement).textContent || '';
  check('the edit row says which rules the new name changes, before Save', /^Also changes \d+ rules? here/.test(effect), effect);
  (editing!.querySelector('[data-act="rs-hl-save"]') as HTMLElement).click();
  await tick(20);
  check('Save is a draft step: the model is unchanged, the panel shows STORE, the rules in the table write it', app.exportText() === base && !!row('STORE') && !row('SHOP') && !/\bshop\b/i.test((q('#modal .rs-grid') as HTMLElement).textContent || ''), '');
  btn('review').click();
  await tick(10);
  const rv = (q('#modal [data-rs-hostdiff]') as HTMLElement | null)?.textContent || '';
  check('Review changes has a Host list part with the changed host', /Host list: 1 changed/.test(rv), rv.slice(0, 120));
  btn('apply').click();
  await tick(80);
  const after = app.exportText();
  check('Apply renames the host and the rules that use it in ONE step', /name: STORE/.test(after) && /d-host: STORE/.test(after) && !/d-host: shop/i.test(after) && !q('#modal[open]'), '');
  app.undo();
  await tick(40);
  check('one Undo gives the YAML back as it was before the rename, byte for byte', app.exportText() === base, '');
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
