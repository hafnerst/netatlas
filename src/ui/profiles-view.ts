/**
 * The Profiles window: the model's device profiles and port profiles. Each shows what it sets, who uses it, and offers
 * Duplicate, Rename, Delete (naming who loses it), Edit settings (the same card as a device's, over the profile's own
 * values) and Apply… (the devices or ports to give it to, with the settings that would change before anything does; one
 * undo step). "Add profile" copies a starter profile or starts an empty one. The view redraws itself after every action;
 * every model text reaches the page as a text node.
 */
import type { ApplyChange } from '../editor/settings-doc';
import { STARTER_PROFILES } from '../model/starter-profiles';
import { SettingDef, SettingsProfile, SettingValue, SettingsClass, catalogSetting, portHoldsSettings, settingOf, settingsClass, valueText } from '../model/settings-catalog';
import type { Model } from '../model/types';
import { el } from './dom';
import { renderConfigCard } from './settings-card';
import { CardFolds, newFolds } from './settings-table';

type Kind = 'config' | 'port';

export interface ProfilesHost {
  doc: Document;
  model(): Model | null;
  /** why nothing can be changed now ('' when it can) */
  readOnly(): string;
  /** add an empty profile, or a starter (by its id); returns the new id */
  add(kind: Kind, label: string, starter?: string): string;
  duplicate(kind: Kind, id: string): string;
  rename(kind: Kind, id: string, to: string): boolean;
  remove(kind: Kind, id: string): string[];
  setSetting(kind: Kind, id: string, setting: string, value: SettingValue | undefined): boolean;
  preview(kind: Kind, id: string, targets: string[]): ApplyChange[];
  apply(kind: Kind, id: string, targets: string[]): number;
  users(kind: Kind, id: string): string[];
  /** a short note for the status line (and the toast) */
  say(note: string): void;
}

interface ViewState {
  kind: Kind;
  /** the profile whose Apply… panel or settings card is open */
  panel: { id: string; what: 'apply' | 'edit' | 'delete' | 'rename' } | null;
  targets: Set<string>;
  /** the profile card's open groups and features turned on with a value still to choose (CardState) */
  open: string[];
  pending: string[];
  search: string;
  /** the folds and drafts of the profile card that is open (another profile's card starts anew) */
  folds: CardFolds;
  foldsOf?: string;
}

const KIND_WORD: { [k in Kind]: string } = { config: 'Device profiles', port: 'Port profiles' };

/** Every target a profile can be applied to: devices that hold settings, or their ports that may (an IDS/IPS's management interfaces only) as "device:port". */
export function applyTargets(model: Model, kind: Kind): Array<{ group: string; id: string; label: string }> {
  const out: Array<{ group: string; id: string; label: string }> = [];
  for (const d of model.devices) {
    if (!settingsClass(d)) continue;
    if (kind === 'config') out.push({ group: '', id: d.id, label: d.label ? `${d.id} (${d.label})` : d.id });
    else for (const i of d.interfaces) if (portHoldsSettings(d, i.id)) out.push({ group: d.id, id: `${d.id}:${i.id}`, label: i.id });
  }
  return out;
}

export function renderProfiles(host: ProfilesHost, state?: Partial<ViewState>): HTMLElement {
  const d = host.doc;
  const st: ViewState = { kind: 'config', panel: null, targets: new Set(), open: [], pending: [], search: '', folds: newFolds(), ...state };
  const root = el(d, 'div', { class: 'pv', 'data-pv': '' });
  const ro = (): string => host.readOnly();

  const draw = (): void => {
    root.textContent = '';
    const model = host.model();
    if (!model) { root.appendChild(el(d, 'p', { class: 'help' }, ['Open or create a model first.'])); return; }
    if (ro()) root.appendChild(el(d, 'p', { class: 'help' }, [`Read only: ${ro()}`]));
    const tabs = el(d, 'div', { class: 'cfg-tabs', role: 'tablist', 'aria-label': 'Kind of profile' });
    (['config', 'port'] as Kind[]).forEach((k) => {
      const n = (k === 'config' ? model.configProfiles : model.portProfiles).length;
      const b = el(d, 'button', { type: 'button', role: 'tab', class: 'cfg-tab', 'aria-selected': st.kind === k ? 'true' : 'false', 'data-pv-kind': k }, [`${KIND_WORD[k]} (${n})`]);
      b.addEventListener('click', () => { st.kind = k; st.panel = null; st.targets = new Set(); draw(); });
      tabs.appendChild(b);
    });
    root.appendChild(tabs);
    root.appendChild(el(d, 'p', { class: 'help' }, [st.kind === 'config'
      ? 'A device profile is a named set of settings. A device lists its profiles in order (a later one wins); its own values win over all of them.'
      : 'A port profile holds interface settings only. A port lists its port profiles in order; its own values win.']));
    root.appendChild(addBar(model));
    const profiles = st.kind === 'config' ? model.configProfiles : model.portProfiles;
    if (!profiles.length) root.appendChild(el(d, 'p', { class: 'help', 'data-pv-empty': '' }, ['No profile yet: add one above (a starter profile is a good start; it is copied into the model).']));
    const list = el(d, 'ul', { class: 'pv-list' });
    for (const p of profiles) list.appendChild(profileItem(model, p));
    root.appendChild(list);
  };

  /**
   * "Add profile ▾" (R2-12): a menu button in the header's dropdown pattern, not a select used as an action menu. Its menu
   * holds an empty profile and the starters of this kind; ↑ ↓ Home End move, Enter picks, Esc and Tab close (Esc returns to
   * the button), a press outside closes it.
   */
  const addBar = (_model: Model): HTMLElement => {
    const starters = STARTER_PROFILES.filter((s) => s.kind === st.kind);
    const menuId = `pv-add-menu-${st.kind}`;
    const btn = el(d, 'button', { type: 'button', class: 'menu-btn pv-add-btn', 'data-pv-add': '', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-controls': menuId }, ['Add profile', el(d, 'span', { class: 'caret', 'aria-hidden': 'true' }, [' ▾'])]) as HTMLButtonElement;
    btn.disabled = !!ro();
    const pick = (starter: string): void => {
      const s = starters.find((x) => x.id === starter);
      const label = s ? s.label : st.kind === 'config' ? 'New profile' : 'New port profile';
      const id = host.add(st.kind, label, s ? s.id : undefined);
      if (id) { host.say(`${s ? `Starter profile ${s.label}` : 'An empty profile'} added as ${id}.`); st.panel = { id, what: 'edit' }; }
      draw();
    };
    const entry = (value: string, label: string, hint?: string, title?: string): HTMLElement => {
      const b = el(d, 'button', { type: 'button', role: 'menuitem', tabindex: '-1', 'data-pv-add-item': value, title: title || '' }, [el(d, 'span', { class: 'mi-label' }, [label]), hint ? el(d, 'span', { class: 'mi-hint' }, [hint]) : null]);
      b.addEventListener('click', () => { close(false); pick(value); });
      return b;
    };
    const menu = el(d, 'div', { id: menuId, class: 'dropdown menu pv-add-menu', role: 'menu', 'aria-label': 'Add profile', hidden: '' }, [
      entry('#empty', 'An empty profile'),
      ...(starters.length ? [el(d, 'div', { class: 'menu-title', role: 'presentation' }, ['Starter profiles'])] : []),
      ...starters.map((s) => entry(s.id, s.label, 'starter', s.purpose)),
    ]);
    const items = (): HTMLElement[] => Array.prototype.slice.call(menu.querySelectorAll('[role="menuitem"]')) as HTMLElement[];
    const outside = (e: Event): void => { if (!wrap.contains(e.target as Node)) close(false); };
    const close = (back: boolean): void => {
      if (menu.hidden) return;
      menu.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
      d.removeEventListener('pointerdown', outside, true);
      if (back) btn.focus();
    };
    const open = (first: boolean): void => {
      menu.hidden = false;
      btn.setAttribute('aria-expanded', 'true');
      d.addEventListener('pointerdown', outside, true);
      const all = items();
      const to = first ? all[0] : all[all.length - 1];
      if (to) to.focus();
    };
    btn.addEventListener('click', () => (menu.hidden ? open(true) : close(true)));
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); open(e.key === 'ArrowDown'); }
    });
    menu.addEventListener('keydown', (e) => {
      const all = items();
      const at = all.indexOf(d.activeElement as HTMLElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
        e.preventDefault();
        const to = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : (at + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length;
        all[to].focus();
      } else if (e.key === 'Escape') {
        // the menu closes; the window stays open
        e.preventDefault();
        e.stopPropagation();
        close(true);
      } else if (e.key === 'Tab') close(false);
    });
    const hint = el(d, 'span', { class: 'help small' }, ['A starter profile states only common guidance, no addresses or names; review it before use.']);
    const wrap = el(d, 'div', { class: 'pv-add-wrap' }, [btn, menu]);
    return el(d, 'div', { class: 'pv-add' }, [wrap, hint]);
  };

  const profileItem = (model: Model, p: SettingsProfile): HTMLElement => {
    const kind = st.kind;
    const users = host.users(kind, p.id);
    const li = el(d, 'li', { class: 'pv-item', 'data-pv-profile': p.id });
    const cats = new Map<string, number>();
    for (const id of p.settings.keys()) { const c = id.slice(0, id.indexOf('.')); cats.set(c, (cats.get(c) || 0) + 1); }
    const sum = `${p.settings.size} setting${p.settings.size === 1 ? '' : 's'}${cats.size ? ' · ' + Array.from(cats, ([c, n]) => `${c} ${n}`).join(', ') : ''}${kind === 'config' && p.users && p.users.length ? ` · ${p.users.length} user${p.users.length === 1 ? '' : 's'}` : ''}`;
    const usedBy = users.length ? `Used by ${users.length}: ${users.slice(0, 6).join(', ')}${users.length > 6 ? ` and ${users.length - 6} more` : ''}` : 'Not used by any ' + (kind === 'config' ? 'device' : 'port');
    li.appendChild(el(d, 'div', { class: 'pv-head' }, [el(d, 'strong', {}, [p.label || p.id]), p.label && p.label !== p.id ? el(d, 'code', {}, [p.id]) : null]));
    if (p.description) li.appendChild(el(d, 'div', { class: 'help' }, [p.description]));
    li.appendChild(el(d, 'div', { class: 'help', 'data-pv-sum': '' }, [sum]));
    li.appendChild(el(d, 'div', { class: 'help', 'data-pv-used': '' }, [usedBy]));
    const act = (text: string, what: NonNullable<ViewState['panel']>['what'] | 'dup', aria: string): HTMLButtonElement => {
      const b = el(d, 'button', { type: 'button', class: what === 'delete' ? 'mini danger' : 'mini', 'data-pv-act': what, 'aria-label': `${aria} ${p.id}` }, [text]) as HTMLButtonElement;
      b.disabled = !!ro();
      b.addEventListener('click', () => {
        if (what === 'dup') { const id = host.duplicate(kind, p.id); if (id) host.say(`${p.id} duplicated as ${id}.`); st.panel = id ? { id, what: 'edit' } : null; }
        else { st.panel = st.panel && st.panel.id === p.id && st.panel.what === what ? null : { id: p.id, what }; if (what === 'apply') st.targets = new Set(); }
        draw();
      });
      return b;
    };
    li.appendChild(el(d, 'div', { class: 'pv-actions' }, [act('Edit settings', 'edit', 'Edit the settings of'), act('Apply…', 'apply', 'Apply'), act('Duplicate', 'dup', 'Duplicate'), act('Rename', 'rename', 'Rename'), act('Delete', 'delete', 'Delete')]));
    if (st.panel && st.panel.id === p.id) li.appendChild(panel(model, p, st.panel.what));
    return li;
  };

  const panel = (model: Model, p: SettingsProfile, what: 'apply' | 'edit' | 'delete' | 'rename'): HTMLElement => {
    const kind = st.kind;
    const box = el(d, 'div', { class: 'pv-panel', 'data-pv-panel': what });
    if (what === 'edit') {
      const stub = { id: p.id, type: 'router', interfaces: [] } as never;
      if (st.foldsOf !== `${kind} ${p.id}`) { st.folds = newFolds(); st.foldsOf = `${kind} ${p.id}`; }
      const cardState = { open: st.open, pending: st.pending, search: st.search, folds: st.folds };
      box.appendChild(renderConfigCard({
        doc: d, model, dev: stub, cls: 'router' as SettingsClass, state: cardState, readOnly: ro(),
        own: { kind, values: p.settings },
        set: (sid, value) => { st.search = cardState.search; if (host.setSetting(kind, p.id, sid, value)) { const def: SettingDef | undefined = catalogSetting(sid) || settingOf(sid, model.customSettings); host.say(`${def ? def.label : sid} ${value === undefined ? 'taken out of' : 'set in'} profile ${p.id}.`); } draw(); },
      }));
      return box;
    }
    if (what === 'rename') {
      const input = el(d, 'input', { type: 'text', 'aria-label': `New name of ${p.id}`, value: p.label || p.id }) as HTMLInputElement;
      const go = el(d, 'button', { type: 'button', class: 'mini', 'data-pv-do': 'rename' }, ['Rename']) as HTMLButtonElement;
      go.addEventListener('click', () => { const t = input.value.trim(); if (t && host.rename(kind, p.id, t)) { host.say(`${p.id} renamed ${t}.`); st.panel = null; draw(); } });
      box.append(el(d, 'div', { class: 'help' }, ['The id is kept; its label changes.']), input, go);
      return box;
    }
    if (what === 'delete') {
      const users = host.users(kind, p.id);
      box.appendChild(el(d, 'p', { 'data-pv-warn': '' }, [users.length ? `Deleting ${p.id} also takes it off ${users.length} ${kind === 'config' ? 'device' : 'port'}${users.length === 1 ? '' : 's'}: ${users.slice(0, 10).join(', ')}${users.length > 10 ? '…' : ''}. One Undo brings it all back.` : `${p.id} is used nowhere. One Undo brings it back.`]));
      const go = el(d, 'button', { type: 'button', class: 'mini danger', 'data-pv-do': 'delete' }, [`Delete ${p.id}`]) as HTMLButtonElement;
      go.addEventListener('click', () => { host.remove(kind, p.id); host.say(`${p.id} deleted.`); st.panel = null; draw(); });
      box.appendChild(go);
      return box;
    }
    // apply
    const all = applyTargets(model, kind);
    box.appendChild(el(d, 'p', { class: 'help' }, [`Choose the ${kind === 'config' ? 'devices' : 'ports'} that get ${p.id}. It is added at the end of their list (it wins over the ones before it, never over their own values).`]));
    const prev = el(d, 'div', { class: 'pv-preview', 'data-pv-preview': '', role: 'status' });
    const boxes = el(d, 'div', { class: 'pv-targets' });
    const renderPrev = (): void => {
      prev.textContent = '';
      const ids = Array.from(st.targets);
      if (!ids.length) { prev.appendChild(el(d, 'p', { class: 'help' }, ['Nothing chosen yet.'])); go.disabled = true; return; }
      const ch = host.preview(kind, p.id, ids);
      const todo = ch.filter((c) => !c.already);
      prev.appendChild(el(d, 'p', {}, [`${todo.length} of ${ids.length} would change${ch.length - todo.length ? `, ${ch.length - todo.length} already list it` : ''}.`]));
      const ul = el(d, 'ul', { class: 'pv-changes' });
      let lines = 0;
      for (const c of ch) {
        if (c.already) { ul.appendChild(el(d, 'li', {}, [`${c.target}: already lists ${p.id}`])); continue; }
        ul.appendChild(el(d, 'li', {}, [`${c.target}: ${c.changes.length ? `${c.changes.length} setting${c.changes.length === 1 ? '' : 's'} change` : 'no effective value changes'}`]));
        for (const x of c.changes) {
          if (lines++ >= 60) break;
          ul.appendChild(el(d, 'li', { class: 'pv-change' }, [`${x.id}: ${x.from ? valueText(x.from.value) : 'not stated'} → ${x.to ? valueText(x.to.value) : 'not stated'}`]));
        }
      }
      if (lines > 60) ul.appendChild(el(d, 'li', { class: 'help' }, ['(the list is cut; the change is complete)']));
      prev.appendChild(ul);
      go.disabled = !!ro() || !todo.length;
    };
    const go = el(d, 'button', { type: 'button', class: 'mini', 'data-pv-do': 'apply' }, [`Apply ${p.id}`]) as HTMLButtonElement;
    let group = '';
    for (const t of all) {
      if (t.group !== group) { group = t.group; boxes.appendChild(el(d, 'div', { class: 'cfg-label' }, [group])); }
      const cb = el(d, 'input', { type: 'checkbox', 'data-pv-target': t.id }) as HTMLInputElement;
      cb.checked = st.targets.has(t.id);
      cb.addEventListener('change', () => { if (cb.checked) st.targets.add(t.id); else st.targets.delete(t.id); renderPrev(); });
      boxes.appendChild(el(d, 'label', { class: 'check' }, [cb, ' ' + t.label]));
    }
    if (!all.length) boxes.appendChild(el(d, 'p', { class: 'help' }, [`No ${kind === 'config' ? 'device' : 'port'} here can hold settings.`]));
    go.addEventListener('click', () => {
      const ids = Array.from(st.targets);
      const n = host.apply(kind, p.id, ids);
      host.say(`${p.id} applied to ${n} ${kind === 'config' ? 'device' : 'port'}${n === 1 ? '' : 's'} (Ctrl+Z undoes all of it).`);
      st.panel = null; st.targets = new Set(); draw();
    });
    box.append(boxes, prev, go);
    renderPrev();
    return box;
  };

  draw();
  return root;
}
