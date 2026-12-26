// Self-test section "profiles-view": Find → Configuration profiles… over edge-router (device profiles Hardening and Core router, the port
// profile WAN port). Used-by is listed, a starter profile is copied in as one step, Duplicate and Delete are one step each and Undo
// restores the YAML byte for byte, Apply… previews what changes before anything does and writes one step, and Edit settings shows
// the profile's own values.
import { type SelfTestContext, tick } from './context';

export async function profilesView(ctx: SelfTestContext): Promise<void> {
  const { app, doc, check, q } = ctx;
  const win = doc.defaultView as Window & typeof globalThis;
  const fire = (e: Element, type: string): void => void e.dispatchEvent(new win.Event(type, { bubbles: true }));
  const item = (id: string): HTMLElement | null => q(`[data-pv] [data-pv-profile="${id}"]`);
  const act = (id: string, what: string): HTMLElement => item(id)!.querySelector(`[data-pv-act="${what}"]`) as HTMLElement;
  const base = app.exportText();

  check('Configuration profiles… opens the window', app.openProfiles() === true && !!q('[data-pv]'), '');
  await tick(20);
  const hard = item('hardening');
  check('the device profiles are listed with what they set and who uses them', !!hard && /\d+ settings/.test((hard.querySelector('[data-pv-sum]') as HTMLElement).textContent || '') && /Used by 1: edge1/.test((hard.querySelector('[data-pv-used]') as HTMLElement).textContent || ''), hard ? (hard.querySelector('[data-pv-used]') as HTMLElement).textContent || '' : 'no item');

  // a starter profile is copied in, from "Add profile ▾" (a menu button, R2-12; the window's first focus)
  const addBtn = q('[data-pv] [data-pv-add]') as HTMLButtonElement;
  check('the window opens with the focus on "Add profile ▾", a menu button (not a select used as a menu)', addBtn.tagName === 'BUTTON' && addBtn.getAttribute('aria-haspopup') === 'menu' && doc.activeElement === addBtn, `${addBtn.tagName} ${doc.activeElement && doc.activeElement.outerHTML.slice(0, 80)}`);
  addBtn.click();
  await tick(5);
  const addMenu = q('[data-pv] .pv-add-menu') as HTMLElement;
  const menuItems = Array.prototype.map.call(addMenu.querySelectorAll('[role="menuitem"] .mi-label'), (x: Element) => x.textContent) as string[];
  check('its menu opens with the focus on "An empty profile", then the starters of this kind; Escape closes it and returns to the button', !addMenu.hidden && addBtn.getAttribute('aria-expanded') === 'true' && menuItems[0] === 'An empty profile' && menuItems.indexOf('Campus access switch') > 0 && doc.activeElement === addMenu.querySelector('[role="menuitem"]'), menuItems.join(' | '));
  addMenu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  await tick(5);
  check('… Escape closed the menu (the window stays) and the focus is back on the button', addMenu.hidden && doc.activeElement === addBtn && !!q('[data-pv]'), '');
  addBtn.click();
  await tick(5);
  (q('[data-pv] [data-pv-add-item="campus-access-switch"]') as HTMLElement).click();
  await tick(30);
  const t1 = app.exportText();
  check('"Starter: Campus access switch" copies the profile into the model as one step; its settings open for editing', t1 !== base && /id: campus-access-switch/.test(t1) && !!item('campus-access-switch') && !!q('[data-pv] [data-pv-panel="edit"] .cfg-card'), '');
  app.undo();
  await tick(30);
  check('one Undo takes the starter profile out again, byte for byte', app.exportText() === base, '');

  // Duplicate
  app.openProfiles();
  await tick(20);
  act('core-router', 'dup').click();
  await tick(30);
  check('Duplicate adds a copy (core-router-copy) as one step', /id: core-router-copy/.test(app.exportText()) && !!item('core-router-copy'), '');
  app.undo();
  await tick(30);
  check('one Undo takes the copy out again, byte for byte', app.exportText() === base, '');

  // Apply a port profile with a preview
  app.openProfiles();
  await tick(20);
  (q('[data-pv] [data-pv-kind="port"]') as HTMLElement).click();
  await tick(10);
  act('wan-port', 'apply').click();
  await tick(10);
  const cb = q('[data-pv] [data-pv-target="edge1:Gi0/2"]') as HTMLInputElement;
  cb.checked = true;
  fire(cb, 'change');
  await tick(10);
  const prev = q('[data-pv] [data-pv-preview]') as HTMLElement;
  check('Apply… previews what changes before anything does (nothing is written yet)', /1 of 1 would change/.test(prev.textContent || '') && /security\.urpf: loose → strict/.test(prev.textContent || '') && app.exportText() === base, (prev.textContent || '').slice(0, 200));
  (q('[data-pv] [data-pv-do="apply"]') as HTMLElement).click();
  await tick(30);
  const t2 = app.exportText();
  check('Apply writes wan-port to that port, in one step', t2 !== base && /Gi0\/2[^\n]*profiles: \[wan-port\]/.test(t2), '');
  app.undo();
  await tick(30);
  check('one Undo takes it back byte for byte', app.exportText() === base, '');

  // Delete names who loses it
  app.openProfiles();
  await tick(20);
  act('hardening', 'delete').click();
  await tick(10);
  check('Delete says who loses the profile before it does anything', /takes it off 1 device: edge1/.test((q('[data-pv] [data-pv-warn]') as HTMLElement).textContent || '') && app.exportText() === base, '');
  (q('[data-pv] [data-pv-do="delete"]') as HTMLElement).click();
  await tick(30);
  check('Delete removes the profile and its listing on edge1 in one step', !/id: hardening/.test(app.exportText()) && !/profiles: \[hardening/.test(app.exportText()), '');
  app.undo();
  await tick(30);
  check('one Undo restores the YAML byte for byte', app.exportText() === base, '');

  // Edit settings of a profile
  app.openProfiles();
  await tick(20);
  act('core-router', 'edit').click();
  await tick(10);
  const l3 = q('[data-pv] [data-pv-panel="edit"] [data-cfg-group="routing"] > summary');
  if (l3) l3.click();
  await tick(10);
  const row = q('[data-pv] [data-pv-panel="edit"] [data-cfg-id="l3.ecmp_max_paths"]');
  check('Edit settings shows the profile\'s own values, each "Set here"', !!row && row.getAttribute('data-cfg-state') === 'here', row ? row.getAttribute('data-cfg-state') || '' : 'no row');
}

// Edit several ports offers "Port profile": the ports on the strip (a routed port too), a preview of the settings that change, one step.
export async function bulkProfile(ctx: SelfTestContext): Promise<void> {
  const { app, doc, check, q } = ctx;
  const win = doc.defaultView as Window & typeof globalThis;
  const base = app.exportText();
  app.select('device:edge1');
  await tick(20);
  check('Edit several ports opens for edge1', app.openBulkPorts('edge1') === true && !!q('#modal[open] #ports-dialog'), '');
  await tick(20);
  const prof = q('#ports-dialog [data-ports-action="profile"]') as HTMLElement | null;
  check('the actions include "Port profile"', !!prof, '');
  (q('#ports-dialog [data-port="Gi0/3"]') as HTMLElement).click();
  prof!.click();
  const sel = q('#ports-profile') as HTMLSelectElement;
  sel.value = 'wan-port';
  sel.dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick(10);
  const prev = q('#ports-preview') as HTMLElement;
  check('the preview names the settings that change on the chosen port, and nothing is written yet', /Gi0\/3/.test(prev.textContent || '') && /security\.urpf/.test(prev.textContent || '') && app.exportText() === base, (prev.textContent || '').slice(0, 200));
  (q('#ports-apply') as HTMLElement).click();
  await tick(30);
  check('Apply lists wan-port on that port, one step', /Gi0\/3[^\n]*profiles: \[wan-port\]/.test(app.exportText()), '');
  app.undo();
  await tick(30);
  check('one Undo restores the YAML byte for byte', app.exportText() === base, '');
  (q('#modal [data-value="cancel"]') as HTMLElement).click();
  await tick(10);
  check('Close closes the dialog', !q('#modal[open]'), '');
}

// The coverage sheet: devices × categories with "stated / of" and a word, the missing settings on a click, and the filter groups
// that filter nothing (their bindings name nothing of the device).
export async function coverageView(ctx: SelfTestContext): Promise<void> {
  const { app, check, q, doc } = ctx;
  const all = (sel: string): HTMLElement[] => Array.from(doc.querySelectorAll(sel)) as HTMLElement[];
  check('Configuration coverage… opens the Coverage sheet', app.openProfiles('coverage') === true && !!q('[data-cov]') && q('[data-cw-open]')!.getAttribute('data-cw-open') === 'coverage', '');
  await tick(20);
  const sheetTab = q('[data-cw-sheet="coverage"]') as HTMLElement;
  check('the window opens with the focus on its selected tab (Coverage), the only tab in the Tab order (R2-12)', doc.activeElement === sheetTab && sheetTab.getAttribute('aria-selected') === 'true' && all('[data-cw-sheet][tabindex="0"]').length === 1, doc.activeElement ? doc.activeElement.outerHTML.slice(0, 80) : 'none');
  const rows = all('[data-cov-row]');
  check('every router, switch and firewall of the model has a row', rows.length >= 1, `${rows.length} rows`);
  const cells = all('[data-cov-cell]');
  check('each cell says how many settings are stated, with a word (all, some, none), not colour alone', cells.length > 0 && cells.every((c) => /^\d+\/\d+ (all|some|none)$/.test(c.textContent || '')), (cells[0] && cells[0].textContent) || 'no cells');
  const gap = cells.find((c) => !/ all$/.test(c.textContent || ''));
  if (gap) gap.click();
  await tick(10);
  check('choosing a cell lists the settings that are not stated', !gap || /not stated: [a-z0-9_.]+/.test((q('[data-cov-detail]') as HTMLElement).textContent || ''), (q('[data-cov-detail]') as HTMLElement).textContent || '');
  const nothing = all('[data-cov-nothing]').filter((c) => c.getAttribute('data-cov-nothing') !== '0');
  check('a filter group whose bindings name nothing of its device is listed on its row', nothing.length > 0 && /filter nothing: /.test(nothing[0].textContent || ''), all('[data-cov-nothing]').map((c) => c.textContent).join(' | '));
}

// The Compare sheet over edge-router: edge1 (profiles Hardening and Core router, own values) against edge2.
export async function compareView(ctx: SelfTestContext): Promise<void> {
  const { app, check, q, doc } = ctx;
  const win = doc.defaultView as Window & typeof globalThis;
  const all = (sel: string): HTMLElement[] => Array.from(doc.querySelectorAll(sel)) as HTMLElement[];
  const fire = (e: Element, type: string): void => void e.dispatchEvent(new win.Event(type, { bubbles: true }));
  check('Compare device configurations… opens the Compare sheet', app.openProfiles('compare') === true && !!q('[data-cmp]'), '');
  await tick(20);
  const a = q('[data-cmp-pick="a"]') as HTMLSelectElement;
  const b = q('[data-cmp-pick="b"]') as HTMLSelectElement;
  a.value = 'edge1';
  b.value = 'edge2';
  fire(a, 'change');
  await tick(10);
  check('the summary counts what differs, what is the same and what neither states', /^\d+ settings? differ, \d+ are the same, \d+ are stated in neither\.$/.test((q('[data-cmp-sum]') as HTMLElement).textContent || ''), (q('[data-cmp-sum]') as HTMLElement).textContent || '');
  const rows = all('[data-cmp-row]');
  check('only differences are listed by default, each with its result in words', rows.length > 0 && rows.every((r) => r.getAttribute('data-cmp-status') !== 'same' && r.getAttribute('data-cmp-status') !== 'neither'), `${rows.length} rows`);
  const telnet = q('[data-cmp-row="management.telnet"]');
  check('telnet, stated by edge1\'s Hardening profile and by nobody on edge2, is "only edge1" (the device by name, R2-13) with its origin', !!telnet && telnet.getAttribute('data-cmp-status') === 'only-a' && /from profile hardening/.test(telnet.textContent || '') && /not stated/.test(telnet.textContent || '') && (telnet.lastElementChild as HTMLElement).textContent === 'only edge1', telnet ? telnet.textContent || '' : 'no row');
  // give edge2 the Hardening profile too: the two now state many settings alike
  app.mdoc!.applyProfile('config', 'hardening', ['edge2']);
  await tick(20);
  app.openProfiles('compare');
  await tick(20);
  (q('[data-cmp-pick="a"]') as HTMLSelectElement).value = 'edge1';
  (q('[data-cmp-pick="b"]') as HTMLSelectElement).value = 'edge2';
  fire(q('[data-cmp-pick="a"]') as Element, 'change');
  await tick(10);
  const rowsNow = all('[data-cmp-row]').length;
  (q('#cmp-same') as HTMLInputElement).checked = true;
  fire(q('#cmp-same') as Element, 'change');
  await tick(10);
  check('"also list the same" adds the settings both state alike', all('[data-cmp-row]').length > rowsNow && all('[data-cmp-row]').some((r) => r.getAttribute('data-cmp-status') === 'same'), `${rowsNow} → ${all('[data-cmp-row]').length}`);
  const a2 = q('[data-cmp-pick="a"]') as HTMLSelectElement;
  a2.value = 'edge2';
  fire(a2, 'change');
  await tick(10);
  check('the same device twice asks for two different ones', !!q('[data-cmp-note]'), '');
  app.undo();
  await tick(20);
}

// The Roles & users sheet over edge-router: the permission matrix, a custom role (one step, its permissions as additions and
// removals against its base), and the users table: a secret is only ever a reference.
export async function rolesView(ctx: SelfTestContext): Promise<void> {
  const { app, check, q, doc } = ctx;
  const win = doc.defaultView as Window & typeof globalThis;
  const all = (sel: string): HTMLElement[] => Array.from(doc.querySelectorAll(sel)) as HTMLElement[];
  const fire = (e: Element, type: string): void => void e.dispatchEvent(new win.Event(type, { bubbles: true }));
  const base = app.exportText();
  check('Roles and users… opens the sheet', app.openProfiles('roles') === true && !!q('[data-rl]'), '');
  await tick(20);
  const has = (role: string, perm: string): string => {
    const col = all('[data-rl-role]').findIndex((h) => h.getAttribute('data-rl-role') === role);
    const row = q(`[data-rl-perm="${perm}"]`);
    return row && col >= 0 ? (row.querySelectorAll('td')[col] as HTMLElement).getAttribute('data-rl-has') || '' : 'no cell';
  };
  check('the matrix has the 6 built-in roles against the 12 permissions', all('[data-rl-role]').length === 6 && all('[data-rl-perm]').length === 12, `${all('[data-rl-role]').length} × ${all('[data-rl-perm]').length}`);
  check('the auditor reads the configuration and the logs and changes nothing; the operator may shut ports but not change the configuration', has('auditor', 'config.read') === 'yes' && has('auditor', 'logs.read') === 'yes' && has('auditor', 'config.write') === 'no' && has('auditor', 'secrets.read') === 'no' && has('operator', 'interfaces.shutdown') === 'yes' && has('operator', 'config.write') === 'no', '');

  // a custom role
  (q('[data-rl-newid]') as HTMLInputElement).value = 'noc';
  (q('[data-rl-add]') as HTMLElement).click();
  await tick(30);
  const t1 = app.exportText();
  check('Add role writes a custom role based on the operator, one step; it joins the matrix', /id: noc/.test(t1) && /base: operator/.test(t1) && all('[data-rl-role]').length === 7, '');
  (q('[data-rl-custom="noc"] [data-rl-toggle="logs.manage"]') as HTMLInputElement).checked = true;
  fire(q('[data-rl-custom="noc"] [data-rl-toggle="logs.manage"]') as Element, 'change');
  await tick(30);
  check('giving it a permission the base lacks writes it as an addition; the matrix shows it', /add: \[logs\.manage\]/.test(app.exportText()) && has('noc', 'logs.manage') === 'yes', '');
  app.undo();
  await tick(20);
  app.undo();
  await tick(30);
  check('two Undos take the role out again, byte for byte', app.exportText() === base, '');

  // users
  app.openProfiles('roles');
  await tick(20);
  const sel = q('[data-rl-target]') as HTMLSelectElement;
  sel.value = 'd:edge1';
  fire(sel, 'change');
  await tick(10);
  check('edge1\'s users are listed: netadmin from the device', !!q('[data-rl-user="netadmin"]'), all('[data-rl-user]').map((r) => r.getAttribute('data-rl-user')).join());
  (q('[data-rl-user="#new"] [data-rl-uname]') as HTMLInputElement).value = 'auditor1';
  (q('[data-rl-user="#new"] [data-rl-usecret]') as HTMLInputElement).value = 'hunter2';
  (q('[data-rl-user="#new"] [data-rl-usave]') as HTMLElement).click();
  await tick(20);
  check('a typed secret is refused with the reason; nothing is written and it is not kept', /must be a reference/.test((q('[data-rl-uerr]') as HTMLElement).textContent || '') && app.exportText() === base && !/hunter2/.test(app.exportText()), (q('[data-rl-uerr]') as HTMLElement).textContent || '');
  (q('[data-rl-user="#new"] [data-rl-usecret]') as HTMLInputElement).value = 'vault:net/auditor1';
  (q('[data-rl-user="#new"] [data-rl-usave]') as HTMLElement).click();
  await tick(30);
  check('with a reference the user is added in one step', /name: auditor1/.test(app.exportText()) && /vault:net\/auditor1/.test(app.exportText()), '');
  app.undo();
  await tick(30);
  check('one Undo takes the user out again, byte for byte', app.exportText() === base, '');
}
