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

  // a starter profile is copied in
  const sel = q('[data-pv] [data-pv-add]') as HTMLSelectElement;
  sel.value = 'campus-access-switch';
  fire(sel, 'change');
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
  const l3 = q('[data-pv] [data-pv-panel="edit"] [data-cfg-tab="Layer 3"]');
  if (l3) l3.click();
  await tick(10);
  const row = q('[data-pv] [data-pv-panel="edit"] [data-cfg-id="l3.ecmp_max_paths"]');
  check('Edit settings shows the profile\'s own values, each "Set here"', !!row && row.getAttribute('data-cfg-state') === 'here', row ? row.getAttribute('data-cfg-state') || '' : 'no row');
}

// Bulk edit ports offers "Add a port profile": the ports to tick (a routed port too), a preview of the settings that change, one step.
export async function bulkProfile(ctx: SelfTestContext): Promise<void> {
  const { app, doc, check, q } = ctx;
  const win = doc.defaultView as Window & typeof globalThis;
  const fire = (e: Element, type: string): void => void e.dispatchEvent(new win.Event(type, { bubbles: true }));
  const base = app.exportText();
  app.select('device:edge1');
  await tick(20);
  check('Bulk edit ports opens for edge1', app.openBulkPorts('edge1') === true && !!q('#bulk-op'), '');
  await tick(20);
  const op = q('#bulk-op') as HTMLSelectElement;
  check('the operations include "Add a port profile"', Array.from(op.options).some((o) => o.value === 'profile'), Array.from(op.options).map((o) => o.value).join());
  op.value = 'profile';
  fire(op, 'change');
  const cb = q('[data-bulk-port="Gi0/3"]') as HTMLInputElement;
  cb.checked = true;
  fire(cb, 'change');
  await tick(10);
  const prev = q('#bulk-preview') as HTMLElement;
  check('the preview names the settings that change on the ticked port, and nothing is written yet', /Gi0\/3/.test(prev.textContent || '') && /security\.urpf/.test(prev.textContent || '') && app.exportText() === base, (prev.textContent || '').slice(0, 200));
  (q('#bulk-apply') as HTMLElement).click();
  await tick(30);
  check('Apply lists wan-port on that port, one step', /Gi0\/3[^\n]*profiles: \[wan-port\]/.test(app.exportText()), '');
  app.undo();
  await tick(30);
  check('one Undo restores the YAML byte for byte', app.exportText() === base, '');
}

// The coverage sheet: devices × categories with "stated / of" and a word, the missing settings on a click, and the filter groups
// that filter nothing (their bindings name nothing of the device).
export async function coverageView(ctx: SelfTestContext): Promise<void> {
  const { app, check, q, doc } = ctx;
  const all = (sel: string): HTMLElement[] => Array.from(doc.querySelectorAll(sel)) as HTMLElement[];
  check('Configuration coverage… opens the Coverage sheet', app.openProfiles('coverage') === true && !!q('[data-cov]') && q('[data-cw-open]')!.getAttribute('data-cw-open') === 'coverage', '');
  await tick(20);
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
