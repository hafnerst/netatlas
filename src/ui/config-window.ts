/**
 * The device configuration window: one window with a sheet per task (Profiles, Coverage, and the sheets that follow), so
 * the commands that open it (Configuration profiles…, Configuration coverage…) land on the right sheet. A sheet draws itself
 * again after its own actions; switching sheets draws the one chosen from the model as it is now.
 */
import { CompareHost, renderCompare } from './compare-view';
import { CoverageHost, renderCoverage } from './coverage-view';
import { el } from './dom';
import { ProfilesHost, renderProfiles } from './profiles-view';
import { RolesHost, renderRoles } from './roles-view';

export type SheetId = 'profiles' | 'coverage' | 'compare' | 'roles';

export interface ConfigWindowHost extends ProfilesHost, CoverageHost, CompareHost, RolesHost {}

const SHEETS: ReadonlyArray<{ id: SheetId; label: string }> = [
  { id: 'profiles', label: 'Profiles' },
  { id: 'coverage', label: 'Coverage' },
  { id: 'compare', label: 'Compare' },
  { id: 'roles', label: 'Roles & users' },
];

export function renderConfigWindow(host: ConfigWindowHost, first: SheetId = 'profiles'): HTMLElement {
  const d = host.doc;
  const root = el(d, 'div', { class: 'cw', 'data-cw': '' });
  const tabs = el(d, 'div', { class: 'cfg-tabs cw-tabs', role: 'tablist', 'aria-label': 'Device configuration' });
  const body = el(d, 'div', { class: 'cw-body', role: 'tabpanel' });
  let cur: SheetId = first;
  const show = (id: SheetId): void => {
    cur = id;
    tabs.textContent = '';
    for (const s of SHEETS) {
      // one tab in the Tab order, the selected one (R2-12: a focus ring on another tab read as a second selection)
      const b = el(d, 'button', { type: 'button', role: 'tab', class: 'cfg-tab', 'aria-selected': s.id === cur ? 'true' : 'false', tabindex: s.id === cur ? '0' : '-1', 'data-cw-sheet': s.id }, [s.label]);
      b.addEventListener('click', () => show(s.id));
      tabs.appendChild(b);
    }
    body.textContent = '';
    body.setAttribute('data-cw-open', cur);
    body.appendChild(cur === 'profiles' ? renderProfiles(host) : cur === 'coverage' ? renderCoverage(host) : cur === 'compare' ? renderCompare(host) : renderRoles(host));
  };
  // ← → move between the sheets and keep the focus on the tab
  tabs.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const at = SHEETS.findIndex((s) => s.id === cur);
    show(SHEETS[(at + (e.key === 'ArrowRight' ? 1 : SHEETS.length - 1)) % SHEETS.length].id);
    const b = tabs.querySelector('[aria-selected="true"]') as HTMLElement | null;
    if (b) b.focus();
  });
  root.append(tabs, body);
  show(first);
  return root;
}
