/**
 * Roles & users: the role permission matrix (the six built-in roles and the model's custom ones against the twelve
 * vendor-neutral permissions), a custom role's editor (a base role, permissions added and removed), and a users table per
 * device or device profile (name, role, way in, password REFERENCE and its form, SSH keys). A secret is only ever a reference such as
 * `vault:path`: a literal is refused at its field before anything is written, and never shown again. Every model text
 * reaches the page as a text node.
 */
import { AUTH_METHODS, BUILTIN_ROLES, CustomRole, LocalUser, PERMISSIONS, SECRET_FORMS, SECRET_SCHEMES, SETTINGS_LIMITS, SecretForm, checkValue, effectiveUsers, isSecretRef, originText, roleOf, settingsClass } from '../model/settings-catalog';
import { publicSshKeyData, publicSshKeyProblem } from '../model/secret-ref';
import type { Model } from '../model/types';
import { deviceInterfaces } from '../model/types';
import { el } from './dom';
import { secretFormText } from './settings-table';

type UserTarget = { device: string } | { profile: 'config'; id: string };

export interface RolesHost {
  doc: Document;
  model(): Model | null;
  readOnly(): string;
  setRole(id: string, role: CustomRole | null): boolean;
  setUser(t: UserTarget, name: string, user: LocalUser | null): boolean;
  say(note: string): void;
}

const SECRET_HELP = `A secret is written as a reference, never the secret: ${SECRET_SCHEMES.map((s) => `${s}:<path>`).join(', ')}.`;

const AUTH_TEXT: { readonly [a in (typeof AUTH_METHODS)[number]]: string } = { password: 'Password', 'ssh-key': 'SSH key only', aaa: 'AAA server' };
/** A user's name as the format takes it (validation/settings.ts). */
const USER_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.@-]{0,63}$/;
const ids = { n: 0 };

/** What a user's row holds before it is saved. */
interface UserEdit {
  name: string;
  role: string;
  auth: string;
  /** a reference, or '' */
  secret: string;
  form: string;
  keys: string[];
  fullName: string;
  more: boolean;
  adding: boolean;
}

/** What makes two keys one: a public key's data, a reference's text. */
const keyData = (k: string): string => (isSecretRef(k) ? k : publicSshKeyData(k));

/** A key in a line: a reference as it is, a public key by its type, the end of its data and its comment. */
export function keyText(k: string): string {
  if (isSecretRef(k)) return k;
  const t = k.split(/[ \t]+/);
  const data = publicSshKeyData(k);
  return `${t.length > 1 ? t[0] : 'public key'} …${data.slice(-12)}${t.length > 2 ? ` ${t.slice(2).join(' ')}` : ''}`;
}

export function renderRoles(host: RolesHost, state?: { target?: string }): HTMLElement {
  const d = host.doc;
  const root = el(d, 'div', { class: 'rl', 'data-rl': '' });
  const st = { target: (state && state.target) || '', edits: new Map<string, UserEdit>() };
  const draw = (): void => {
    root.textContent = '';
    const model = host.model();
    if (!model) { root.appendChild(el(d, 'p', { class: 'help' }, ['Open or create a model first.'])); return; }
    if (host.readOnly()) root.appendChild(el(d, 'p', { class: 'help' }, [`Read only: ${host.readOnly()}`]));
    root.appendChild(matrix(model));
    root.appendChild(roleEditor(model));
    root.appendChild(users(model));
  };

  const allRoles = (model: Model) => BUILTIN_ROLES.map((r) => r.id).concat(model.roles.map((r) => r.id)).map((id) => roleOf(id, model.roles)).filter((r): r is NonNullable<typeof r> => !!r);

  const matrix = (model: Model): HTMLElement => {
    const roles = allRoles(model);
    const sec = el(d, 'section', { class: 'rl-sec', 'aria-label': 'Role permissions' }, [el(d, 'h4', {}, ['Roles and what they may do'])]);
    sec.appendChild(el(d, 'p', { class: 'help' }, ['The permissions are vendor-neutral; a device configuration generator maps each role to the vendor’s own levels (the hints).']));
    const head = el(d, 'tr', {}, [el(d, 'th', { scope: 'col' }, ['Permission']), ...roles.map((r) => el(d, 'th', { scope: 'col', title: r.meaning, 'data-rl-role': r.id }, [r.label, r.builtin ? null : el(d, 'span', { class: 'help small' }, [' (custom)'])]))]);
    const body = el(d, 'tbody', {});
    for (const p of PERMISSIONS) {
      body.appendChild(el(d, 'tr', { 'data-rl-perm': p.id }, [el(d, 'th', { scope: 'row' }, [p.label]), ...roles.map((r) => { const on = r.permissions.indexOf(p.id) >= 0; return el(d, 'td', { 'data-rl-has': on ? 'yes' : 'no', 'aria-label': `${r.label}: ${on ? 'allowed' : 'not allowed'}` }, [on ? 'yes' : '–']); })]));
    }
    sec.appendChild(el(d, 'div', { class: 'cov-scroll' }, [el(d, 'table', { class: 'data-table rl-matrix' }, [el(d, 'thead', {}, [head]), body])]));
    return sec;
  };

  const roleEditor = (model: Model): HTMLElement => {
    const sec = el(d, 'section', { class: 'rl-sec', 'aria-label': 'Custom roles' }, [el(d, 'h4', {}, ['Custom roles'])]);
    const ro = !!host.readOnly();
    const idIn = el(d, 'input', { type: 'text', 'aria-label': 'Id of the new role', placeholder: 'role id (e.g. noc)', 'data-rl-newid': '' }) as HTMLInputElement;
    const baseIn = el(d, 'select', { 'aria-label': 'Base of the new role', 'data-rl-newbase': '' }, [el(d, 'option', { value: '' }, ['no base (no permissions)']), ...BUILTIN_ROLES.map((r) => el(d, 'option', { value: r.id }, [`based on ${r.label}`]))]) as HTMLSelectElement;
    baseIn.value = 'operator';
    const err = el(d, 'p', { class: 'field-err', role: 'status', 'data-rl-err': '' });
    const add = el(d, 'button', { type: 'button', class: 'mini', 'data-rl-add': '' }, ['Add role']) as HTMLButtonElement;
    for (const x of [idIn, baseIn, add]) (x as HTMLInputElement).disabled = ro;
    add.addEventListener('click', () => {
      const id = idIn.value.trim();
      if (!/^[a-z][a-z0-9-]{0,31}$/.test(id)) { err.textContent = 'A role id is lower case letters, digits and "-", starting with a letter (up to 32).'; return; }
      if (allRoles(model).some((r) => r.id === id)) { err.textContent = `A role "${id}" exists already.`; return; }
      if (host.setRole(id, { id, base: baseIn.value || undefined, add: [], remove: [], hints: new Map() })) { host.say(`Role ${id} added.`); draw(); }
    });
    sec.appendChild(el(d, 'div', { class: 'rl-add' }, [idIn, baseIn, add]));
    sec.appendChild(err);
    for (const c of model.roles) sec.appendChild(roleCard(model, c));
    if (!model.roles.length) sec.appendChild(el(d, 'p', { class: 'help', 'data-rl-none': '' }, ['No custom role yet. A custom role starts from a built-in one and adds or removes permissions.']));
    return sec;
  };

  const roleCard = (model: Model, c: CustomRole): HTMLElement => {
    const eff = roleOf(c.id, model.roles)!;
    const ro = !!host.readOnly();
    const base = c.base ? BUILTIN_ROLES.find((r) => r.id === c.base) : undefined;
    const box = el(d, 'details', { class: 'rl-role card', 'data-rl-custom': c.id, open: '' }, [el(d, 'summary', {}, [`${c.label || c.id} (${c.id})${base ? `, based on ${base.label}` : ''}`])]);
    const save = (next: CustomRole, note: string): void => { if (host.setRole(c.id, next)) { host.say(note); draw(); } };
    const grid = el(d, 'div', { class: 'rl-perms' });
    for (const p of PERMISSIONS) {
      const cb = el(d, 'input', { type: 'checkbox', 'data-rl-toggle': p.id }) as HTMLInputElement;
      cb.checked = eff.permissions.indexOf(p.id) >= 0;
      cb.disabled = ro;
      cb.addEventListener('change', () => {
        const inBase = !!base && base.permissions.indexOf(p.id) >= 0;
        const add = c.add.filter((x) => x !== p.id);
        const remove = c.remove.filter((x) => x !== p.id);
        if (cb.checked && !inBase) add.push(p.id);
        if (!cb.checked && inBase) remove.push(p.id);
        save({ ...c, add, remove }, `${p.id} ${cb.checked ? 'given to' : 'taken from'} role ${c.id}.`);
      });
      grid.appendChild(el(d, 'label', { class: 'check' }, [cb, ' ' + p.label]));
    }
    box.appendChild(grid);
    const hints = el(d, 'div', { class: 'rl-hints' }, [el(d, 'div', { class: 'cfg-label' }, ['Vendor hints (as the generator writes them)'])]);
    for (const [v, h] of eff.hints) hints.appendChild(el(d, 'div', { class: 'help', 'data-rl-hint': v }, [`${v}: ${h}${c.hints.has(v) ? '' : ' (from the base)'}`]));
    box.appendChild(hints);
    const del = el(d, 'button', { type: 'button', class: 'mini danger', 'data-rl-del': c.id }, [`Delete role ${c.id}`]) as HTMLButtonElement;
    del.disabled = ro;
    del.addEventListener('click', () => { if (host.setRole(c.id, null)) { host.say(`Role ${c.id} deleted.`); draw(); } });
    const using = model.devices.filter((x) => (x.users || []).some((u) => u.role === c.id)).map((x) => x.id);
    box.appendChild(el(d, 'div', { class: 'help' }, [using.length ? `Used by users of ${using.join(', ')}: deleting it leaves them without a role (the model then reports an error).` : 'No user has this role.']));
    box.appendChild(del);
    return box;
  };

  /**
   * One user: name, role and way in, the password (a reference, and once there is one what it resolves to), the SSH keys
   * (a public key as it is, or a reference) and, behind Options, the full name. Written by its button, as one step; what
   * is changed and not saved yet survives a redraw (`st.edits`), except a refused text, which is kept nowhere.
   */
  const userRow = (u: LocalUser | null, own: boolean, from: string, cur: { key: string; t: UserTarget }, err: HTMLElement, roleOpts: (sel: HTMLSelectElement, value: string) => void): HTMLElement => {
    const who = u ? u.name : 'the new user';
    const slot = `${cur.key} ${u ? u.name : '#new'}`;
    const off = !!host.readOnly() || !own;
    // an older file writes a key user's one key as `secret`: it is a key of the list here, and stays `secret` when saved
    const old = u && u.auth === 'ssh-key' ? u.secret : undefined;
    const kept = st.edits.get(slot);
    const e: UserEdit = kept || {
      name: '', role: u ? u.role : 'operator', auth: u ? u.auth : 'password', secret: u && u.auth !== 'ssh-key' ? u.secret || '' : '', form: (u && u.secretForm) || '',
      keys: (old ? [old] : []).concat((u && u.sshKeys) || []), fullName: (u && u.fullName) || '', more: false, adding: false,
    };
    const id = `rl-u${ids.n++}`;
    const col = (label: string, ctl: HTMLElement, cls = ''): HTMLElement => {
      ctl.id = `${id}-${label.replace(/\W/g, '')}`;
      return el(d, 'div', { class: `cfg-col ${cls}` }, [el(d, 'label', { class: 'cfg-collabel', for: ctl.id }, [label]), ctl]);
    };
    const input = (value: string, attrs: { [k: string]: string }): HTMLInputElement => {
      const i = el(d, 'input', { type: 'text', autocomplete: 'off', spellcheck: 'false', ...attrs }) as HTMLInputElement;
      i.value = value;
      return i;
    };
    const name = u ? null : input(e.name, { 'aria-label': 'New user name', placeholder: 'name', 'data-rl-uname': '' });
    const role = el(d, 'select', { 'aria-label': `Role of ${who}`, 'data-rl-urole': '' }) as HTMLSelectElement;
    roleOpts(role, e.role);
    const auth = el(d, 'select', { 'aria-label': `Authentication of ${who}`, 'data-rl-uauth': '' }, AUTH_METHODS.map((a) => el(d, 'option', { value: a }, [AUTH_TEXT[a]]))) as HTMLSelectElement;
    auth.value = e.auth;
    const secret = input(e.secret, { class: 'mono', placeholder: 'vault:path', 'aria-label': `Password reference of ${who}`, 'data-rl-usecret': '' });
    const form = el(d, 'select', { 'aria-label': `What the password reference of ${who} holds`, 'data-rl-uform': '' }, [el(d, 'option', { value: '' }, ['(not stated)']), ...SECRET_FORMS.map((f) => el(d, 'option', { value: f }, [secretFormText(f)]))]) as HTMLSelectElement;
    form.value = e.form;
    const full = input(e.fullName, { 'aria-label': `Full name of ${who}`, maxlength: '255', 'data-rl-ufull': '' });
    const secretCol = col('Password (reference)', secret, 'rl-usecret');
    const formCol = col('It holds', form);
    const keyBox = el(d, 'div', { class: 'rl-keys', 'data-rl-keys': '' });

    const go = el(d, 'button', { type: 'button', class: 'mini', 'data-rl-usave': u ? u.name : '#new' }, [u ? 'Save' : 'Add user']) as HTMLButtonElement;
    const note = el(d, 'span', { class: 'help small', 'data-rl-unsaved': '' }, ['Not saved yet']);
    note.hidden = !kept || !u;
    /** What the controls say now, kept for a redraw; a text that is no reference is not. */
    const touch = (): void => {
      Object.assign(e, { name: name ? name.value.trim() : '', role: role.value, auth: auth.value, secret: isSecretRef(secret.value.trim()) ? secret.value.trim() : '', form: form.value, fullName: full.value });
      st.edits.set(slot, e);
      note.hidden = !u;
    };
    const sync = (): void => {
      secretCol.hidden = auth.value !== 'password';
      formCol.hidden = auth.value !== 'password' || (!secret.value.trim() && !form.value);
      keyBox.hidden = auth.value === 'aaa';
    };

    /** A key typed or pasted: kept when it is a public key or a reference, else refused without being shown again. */
    const addKey = (box: HTMLInputElement): boolean => {
      const k = box.value.trim();
      if (!k) return true;
      const no = (why: string): boolean => {
        box.value = '';
        err.textContent = `SSH key of ${who}: ${why}.`;
        return false;
      };
      if (!isSecretRef(k)) {
        const p = publicSshKeyProblem(k);
        if (p) return no(p);
      }
      if (e.keys.some((x) => keyData(x) === keyData(k))) return no('this key is in the list already');
      if (e.keys.length >= SETTINGS_LIMITS.sshKeys) return no(`at most ${SETTINGS_LIMITS.sshKeys} keys`);
      e.keys = e.keys.concat(k);
      e.adding = false;
      err.textContent = '';
      touch();
      return true;
    };
    const drawKeys = (focus = ''): void => {
      keyBox.textContent = '';
      if (e.keys.length) {
        keyBox.appendChild(el(d, 'ul', { class: 'rl-keylist', 'aria-label': `SSH keys of ${who}` }, e.keys.map((k, i) => {
          const del = el(d, 'button', { type: 'button', class: 'mini danger', 'aria-label': `Remove SSH key ${i + 1} of ${who}`, 'data-rl-keydel': String(i) }, ['×']) as HTMLButtonElement;
          del.disabled = off;
          del.addEventListener('click', () => { e.keys = e.keys.filter((_x, j) => j !== i); touch(); drawKeys('[data-rl-keyadd]'); });
          return el(d, 'li', { 'data-rl-key': String(i) }, [el(d, 'span', { class: 'mono', title: k }, [keyText(k)]), del]);
        })));
      }
      if (e.adding && !off) {
        const box = input('', { class: 'mono', placeholder: 'ssh-ed25519 AAAA… comment', 'data-rl-newkey': '' });
        box.addEventListener('change', () => { if (addKey(box)) drawKeys('[data-rl-keyadd]'); });
        const f = col('SSH key (public key, or a reference)', box);
        keyBox.appendChild(f);
      } else {
        const add = el(d, 'button', { type: 'button', class: 'mini', 'aria-label': `Add an SSH key to ${who}`, 'data-rl-keyadd': '' }, ['+ SSH key']) as HTMLButtonElement;
        add.disabled = off || e.keys.length >= SETTINGS_LIMITS.sshKeys;
        add.addEventListener('click', () => { e.adding = true; drawKeys('[data-rl-newkey]'); });
        keyBox.appendChild(add);
      }
      const to = focus ? (keyBox.querySelector(focus) as HTMLElement | null) : null;
      if (to) to.focus();
    };

    const commit = (): void => {
      const n = u ? u.name : (name as HTMLInputElement).value.trim();
      const s = secret.value.trim();
      const say = (m: string): void => { err.textContent = m; };
      if (!USER_NAME.test(n)) return say('A user name starts with a letter, a digit or "_" and holds letters, digits, "_", ".", "@" and "-" (up to 64).');
      if (!u && rowNames(cur.t).indexOf(n) >= 0) return say(`A user "${n}" exists already.`);
      if (auth.value === 'password' && !isSecretRef(s)) { secret.value = ''; sync(); return say(`The password of ${n} must be a reference, never the password itself. ${SECRET_HELP}`); }
      // a key still in its box is taken along
      const open = keyBox.querySelector('[data-rl-newkey]') as HTMLInputElement | null;
      if (open && !keyBox.hidden && open.value.trim()) { if (!addKey(open)) return; drawKeys(); }
      if (auth.value === 'ssh-key' && !e.keys.length) return say(`${n} signs in with an SSH key only: add one.`);
      const f = full.value.trim();
      const bad = checkValue({ type: { kind: 'text', text: 'line', max: 255 } }, f).problems.find((p) => p.severity === 'error');
      if (f && bad) return say(`The full name of ${n} ${bad.message}.`);
      say('');
      const next: LocalUser = { name: n, role: role.value, auth: auth.value as LocalUser['auth'] };
      if (auth.value === 'password') {
        next.secret = s;
        if (form.value) next.secretForm = form.value as SecretForm;
      }
      if (auth.value !== 'aaa' && e.keys.length) {
        const inSecret = auth.value === 'ssh-key' && old !== undefined && e.keys.indexOf(old) >= 0;
        if (inSecret) next.secret = old;
        const rest = e.keys.filter((k) => !inSecret || k !== old);
        if (rest.length) next.sshKeys = rest;
      }
      if (f) next.fullName = f;
      if (!host.setUser(cur.t, n, next)) return say(`${n} was not written.`);
      st.edits.delete(slot);
      host.say(`User ${n} ${u ? 'saved' : 'added'}.`);
      draw();
      const again = Array.prototype.find.call(root.querySelectorAll('[data-rl-usave]'), (x: Element) => x.getAttribute('data-rl-usave') === (u ? u.name : '#new')) as HTMLElement | undefined;
      if (again) again.focus();
    };
    const del = u ? (el(d, 'button', { type: 'button', class: 'mini danger', 'aria-label': `Delete user ${u.name}`, 'data-rl-udel': u.name }, ['×']) as HTMLButtonElement) : null;
    if (u && del) del.addEventListener('click', () => { if (host.setUser(cur.t, u.name, null)) { st.edits.delete(slot); host.say(`User ${u.name} deleted.`); draw(); } });

    for (const x of [name, role, auth, secret, form, full, go, del]) {
      if (!x) continue;
      x.disabled = off;
      if (x === go || x === del) continue;
      x.addEventListener('change', () => { touch(); sync(); });
      if (x === secret) x.addEventListener('input', sync);
    }
    go.addEventListener('click', commit);
    const said = e.fullName ? `full name ${e.fullName}` : '';
    const opts = el(d, 'details', { class: 'cfg-ropts', 'data-rl-uopts': '' }, [
      el(d, 'summary', { 'aria-label': `Options of ${who}${said ? `: ${said}` : ''}` }, ['Options', said ? el(d, 'span', { class: 'cfg-ropts-sum' }, [` · ${said}`]) : null]),
      el(d, 'div', { class: 'cfg-ropts-body' }, [col('Full name', full)]),
    ]) as HTMLDetailsElement;
    opts.open = e.more;
    opts.addEventListener('toggle', () => { e.more = opts.open; });
    drawKeys();
    sync();
    return el(d, 'li', { class: 'cfg-trow', 'data-rl-user': u ? u.name : '#new' }, [
      el(d, 'div', { class: 'rl-uhead' }, [u ? el(d, 'code', {}, [u.name]) : el(d, 'strong', {}, ['New user']), from ? el(d, 'span', { class: 'help small' }, [from]) : null]),
      el(d, 'div', { class: 'cfg-tmain' }, [name ? col('Name', name) : null, col('Role', role), col('Signs in with', auth), secretCol, formCol]),
      keyBox, opts,
      el(d, 'div', { class: 'rl-uacts' }, [go, del, note]),
    ]);
  };

  /** The names a device or profile writes itself: a new user takes none of them. */
  const rowNames = (t: UserTarget): string[] => {
    const m = host.model();
    const o = !m ? undefined : 'device' in t ? m.index.devices.get(t.device) : m.configProfiles.find((p) => p.id === t.id);
    return ((o && o.users) || []).map((x) => x.name);
  };

  const users = (model: Model): HTMLElement => {
    const sec = el(d, 'section', { class: 'rl-sec', 'aria-label': 'Local users' }, [el(d, 'h4', {}, ['Local users'])]);
    const targets: Array<{ key: string; label: string; t: UserTarget }> = [
      ...model.devices.filter((x) => settingsClass(x)).map((x) => ({ key: `d:${x.id}`, label: `device ${x.id}`, t: { device: x.id } as UserTarget })),
      ...model.configProfiles.map((p) => ({ key: `p:${p.id}`, label: `device profile ${p.id}`, t: { profile: 'config', id: p.id } as UserTarget })),
    ];
    if (!targets.length) { sec.appendChild(el(d, 'p', { class: 'help' }, ['No device or device profile here can hold users.'])); return sec; }
    if (!targets.some((x) => x.key === st.target)) st.target = targets[0].key;
    const sel = el(d, 'select', { 'aria-label': 'Users of', 'data-rl-target': '' }, targets.map((x) => el(d, 'option', { value: x.key }, [x.label]))) as HTMLSelectElement;
    sel.value = st.target;
    sel.addEventListener('change', () => { st.target = sel.value; draw(); });
    sec.appendChild(el(d, 'label', {}, ['Users of ', sel]));
    sec.appendChild(el(d, 'p', { class: 'help' }, [SECRET_HELP + ' Users from a profile are edited in that profile.']));
    const cur = targets.find((x) => x.key === st.target) as (typeof targets)[number];
    let list: Array<{ user: LocalUser; own: boolean; from: string }>;
    if ('device' in cur.t) {
      const dv = model.index.devices.get(cur.t.device);
      list = dv ? effectiveUsers(model, { ...dv, interfaces: deviceInterfaces(dv) } as never).map((x) => ({ user: x.user, own: x.origin.kind === 'device', from: originText(x.origin) })) : [];
    } else {
      const pid = cur.t.id;
      const pr = model.configProfiles.find((x) => x.id === pid);
      list = ((pr && pr.users) || []).map((u) => ({ user: u, own: true, from: `in profile ${pid}` }));
    }
    const roleOpts = (sel0: HTMLSelectElement, value: string): void => {
      for (const r of allRoles(model)) sel0.appendChild(el(d, 'option', { value: r.id }, [r.label]));
      if (value && !allRoles(model).some((r) => r.id === value)) sel0.appendChild(el(d, 'option', { value }, [`${value} (no such role)`]));
      sel0.value = value;
    };
    const err = el(d, 'p', { class: 'field-err', role: 'status', 'data-rl-uerr': '' });
    const rows = el(d, 'ul', { class: 'cfg-trows rl-users' });
    for (const x of list) rows.appendChild(userRow(x.user, x.own, x.from, cur, err, roleOpts));
    rows.appendChild(userRow(null, true, '', cur, err, roleOpts));
    sec.appendChild(rows);
    sec.appendChild(err);
    return sec;
  };

  draw();
  return root;
}
