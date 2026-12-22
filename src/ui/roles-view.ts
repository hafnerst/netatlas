/**
 * Roles & users: the role permission matrix (the six built-in roles and the model's custom ones against the twelve
 * vendor-neutral permissions), a custom role's editor (a base role, permissions added and removed), and a users table per
 * device or device profile (name, role, authentication, secret REFERENCE). A secret is only ever a reference such as
 * `vault:path`: a literal is refused at its field before anything is written, and never shown again. Every model text
 * reaches the page as a text node.
 */
import { AUTH_METHODS, BUILTIN_ROLES, CustomRole, LocalUser, PERMISSIONS, SECRET_SCHEMES, effectiveUsers, isSecretRef, originText, roleOf, settingsClass } from '../model/settings-catalog';
import type { Model } from '../model/types';
import { deviceInterfaces } from '../model/types';
import { el } from './dom';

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

export function renderRoles(host: RolesHost, state?: { target?: string }): HTMLElement {
  const d = host.doc;
  const root = el(d, 'div', { class: 'rl', 'data-rl': '' });
  const st = { target: (state && state.target) || '' };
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
    const ro = !!host.readOnly();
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
    const tb = el(d, 'tbody', {});
    const err = el(d, 'p', { class: 'field-err', role: 'status', 'data-rl-uerr': '' });
    const rowEditor = (u: LocalUser | null, own: boolean, from: string): HTMLElement => {
      const name = u ? el(d, 'code', {}, [u.name]) : el(d, 'input', { type: 'text', 'aria-label': 'New user name', placeholder: 'name', size: '12', 'data-rl-uname': '' }) as HTMLInputElement;
      const role = el(d, 'select', { 'aria-label': `Role of ${u ? u.name : 'the new user'}`, 'data-rl-urole': '' }) as HTMLSelectElement;
      roleOpts(role, u ? u.role : 'operator');
      const auth = el(d, 'select', { 'aria-label': `Authentication of ${u ? u.name : 'the new user'}`, 'data-rl-uauth': '' }, AUTH_METHODS.map((a) => el(d, 'option', { value: a }, [a]))) as HTMLSelectElement;
      auth.value = u ? u.auth : 'password';
      const secret = el(d, 'input', { type: 'text', class: 'mono', size: '22', placeholder: 'vault:path', 'aria-label': `Secret reference of ${u ? u.name : 'the new user'}`, autocomplete: 'off', spellcheck: 'false', 'data-rl-usecret': '' }) as HTMLInputElement;
      secret.value = u && u.secret ? u.secret : '';
      const sync = (): void => { secret.hidden = auth.value === 'aaa'; };
      sync();
      const go = el(d, 'button', { type: 'button', class: 'mini', 'data-rl-usave': u ? u.name : '#new' }, [u ? 'Save' : 'Add user']) as HTMLButtonElement;
      for (const x of [role, auth, secret, go]) (x as HTMLInputElement).disabled = ro || !own;
      if (!u) (name as HTMLInputElement).disabled = ro;
      const commit = (): void => {
        const n = u ? u.name : (name as HTMLInputElement).value.trim();
        if (!/^[A-Za-z_][A-Za-z0-9_.-]{0,31}$/.test(n)) { err.textContent = 'A user name starts with a letter or "_" and holds letters, digits, ".", "_" and "-" (up to 32).'; return; }
        const s = secret.value.trim();
        if (auth.value !== 'aaa' && !isSecretRef(s)) { err.textContent = `The secret of ${n} must be a reference, never the secret itself. ${SECRET_HELP}`; return; }
        err.textContent = '';
        const next: LocalUser = { name: n, role: role.value, auth: auth.value as LocalUser['auth'], ...(auth.value === 'aaa' ? {} : { secret: s }) };
        if (host.setUser(cur.t, n, next)) { host.say(`User ${n} ${u ? 'saved' : 'added'}.`); draw(); }
      };
      auth.addEventListener('change', sync);
      go.addEventListener('click', commit);
      const del = u ? el(d, 'button', { type: 'button', class: 'mini danger', 'aria-label': `Delete user ${u.name}`, 'data-rl-udel': u.name }, ['×']) as HTMLButtonElement : null;
      if (del) { del.disabled = ro || !own; del.addEventListener('click', () => { if (host.setUser(cur.t, u!.name, null)) { host.say(`User ${u!.name} deleted.`); draw(); } }); }
      return el(d, 'tr', { 'data-rl-user': u ? u.name : '#new' }, [el(d, 'td', {}, [name]), el(d, 'td', {}, [role]), el(d, 'td', {}, [auth]), el(d, 'td', {}, [secret]), el(d, 'td', {}, [from ? el(d, 'span', { class: 'help small' }, [from]) : null]), el(d, 'td', {}, [go, del])]);
    };
    for (const x of list) tb.appendChild(rowEditor(x.user, x.own, x.from));
    tb.appendChild(rowEditor(null, true, ''));
    sec.appendChild(el(d, 'div', { class: 'cov-scroll' }, [el(d, 'table', { class: 'data-table rl-users' }, [el(d, 'thead', {}, [el(d, 'tr', {}, ['User', 'Role', 'Authentication', 'Secret (reference)', 'From', ''].map((h) => el(d, 'th', { scope: 'col' }, [h])))]), tb])]));
    sec.appendChild(err);
    return sec;
  };

  draw();
  return root;
}
