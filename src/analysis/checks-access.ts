/**
 * Consistency checks of identity and access (`users`, `settings.management`, `settings.snmp`, HSRP and GLBP groups):
 * where a device protects less than it looks like. Values from a profile count; a feature that is off is quiet, and so
 * is what nobody stated. No message quotes a reference or a key.
 *
 *   ssh-password-no-lockout    SSH takes passwords, and no lockout after failed logins is stated (or it is 0);
 *   snmpv3-write-unencrypted   an SNMPv3 user that may write, without privacy;
 *   user-secret-plain          a user's or the enable secret whose reference resolves to the plain password (a hint);
 *   ssh-key-private            a reference named like a private key where a public SSH key belongs;
 *   fhrp-auth-partial          an HSRP or GLBP group without authentication on a device that authenticates another group.
 *
 * (A private key pasted as text is an error of the format: publicSshKeyProblem, model/secret-ref.ts.)
 */
import { SettingDef, SettingRow, SettingsDevice, SettingsModel, Lookup, catalogSetting, effectiveUsers, lookupFor, settingsClass, toggleState } from '../model/settings-catalog';
import { parseSecretRef } from '../model/secret-ref';
import { Device, Model, deviceInterfaces } from '../model/types';
import type { CheckDef } from './checks';
import { virtualGateways } from './identity';

/** The names a message lists; the rest is a count, so its size stays bounded. */
const some = (l: readonly string[]): string => (l.length > 5 ? `${l.slice(0, 5).join(', ')} and ${l.length - 5} more` : l.join(', '));

const settingsDevice = (d: Device): SettingsDevice => ({ ...(d as unknown as SettingsDevice), interfaces: deviceInterfaces(d) as unknown as SettingsDevice['interfaces'] });
const usersOf = (model: Model, d: Device): ReturnType<typeof effectiveUsers> => effectiveUsers(model as unknown as SettingsModel, settingsDevice(d));

type Emit = Parameters<CheckDef['run']>[1];

/** Every device that holds settings, with its effective values and a way to report at one of its fields. */
function eachDevice(model: Model, emit: Emit, f: (d: Device, look: Lookup, say: (field: string, text: string) => void) => void): void {
  for (const d of model.devices) {
    if (!settingsClass(d)) continue;
    const ref = `device:${d.id}`;
    f(d, lookupFor(model as unknown as SettingsModel, settingsDevice(d)), (field, text) => emit({ message: `${d.id}: ${text}`, refs: [ref], at: { ref, field } }));
  }
}

const isOn = (id: string, look: Lookup): boolean => toggleState(catalogSetting(id) as SettingDef, look).state === 'on';

/** Does a reference's name say it is a private key (`vault:net/alice#private_key`, `env:ALICE_PRIVATE_KEY`)? */
function namedPrivate(ref: string): boolean {
  const p = parseSecretRef(ref);
  if (!p.ok) return false;
  // (only the last name: a folder called "private" holds public keys too)
  const last = p.field !== undefined ? p.field : p.path.slice(p.path.lastIndexOf('/') + 1);
  const words = last.toLowerCase().split(/[-_.]/);
  return words.some((w) => w === 'private' || w === 'priv' || w === 'privkey' || w === 'privatekey');
}

export const ACCESS_CHECKS: CheckDef[] = [
  {
    id: 'ssh-password-no-lockout',
    severity: 'warning',
    title: 'SSH takes passwords, and no lockout after failed logins is stated',
    reads: 'settings: management.ssh, management.ssh_password_login, users.lockout_attempts, aaa.enabled, aaa.authentication_order',
    run(model, emit) {
      eachDevice(model, emit, (_d, look, say) => {
        if (!isOn('management.ssh', look) || look('management.ssh_password_login') !== true) return;
        // (logins that only AAA servers check are locked out there)
        const order = look('aaa.authentication_order');
        if (isOn('aaa.enabled', look) && Array.isArray(order) && (order as unknown[]).indexOf('local') < 0) return;
        const attempts = look('users.lockout_attempts');
        if (attempts !== undefined && attempts !== 0) return;
        say('settings.users.lockout_attempts', `SSH accepts passwords, but ${attempts === 0 ? 'the lockout after failed logins is off' : 'no lockout after failed logins is stated'}: passwords can be tried without end`);
      });
    },
  },
  {
    id: 'snmpv3-write-unencrypted',
    severity: 'warning',
    title: 'An SNMPv3 user that may write, without privacy',
    reads: 'settings: snmp.enabled, snmp.version, snmp.v3_users (access, priv)',
    run(model, emit) {
      eachDevice(model, emit, (_d, look, say) => {
        if (toggleState(catalogSetting('snmp.enabled') as SettingDef, look).state === 'off' || look('snmp.version') === 'v2c') return;
        const rows = look('snmp.v3_users');
        if (!Array.isArray(rows)) return;
        const open = (rows as unknown[]).filter((r): r is SettingRow => r instanceof Map && r.get('access') === 'read-write' && !r.has('priv'));
        if (open.length) say('settings.snmp.v3_users', `the SNMPv3 ${open.length === 1 ? 'user' : 'users'} ${some(open.map((r) => String(r.get('name'))))} may change settings without privacy: what they write is sent in clear text`);
      });
    },
  },
  {
    id: 'user-secret-plain',
    severity: 'info',
    title: 'A secret whose reference resolves to the plain password',
    reads: 'users: secret, secret_form; settings: management.enable_secret, management.enable_secret_form',
    run(model, emit) {
      eachDevice(model, emit, (d, look, say) => {
        const plain = usersOf(model, d).filter(({ user }) => user.secret !== undefined && user.secretForm === 'plain').map(({ user }) => user.name);
        if (plain.length) say('users', `the secret of ${some(plain)} is a plain password: the generated configuration holds it in clear text`);
        if (look('management.enable_secret') !== undefined && look('management.enable_secret_form') === 'plain') say('settings.management.enable_secret_form', 'the enable secret is a plain password: the generated configuration holds it in clear text');
      });
    },
  },
  {
    id: 'ssh-key-private',
    severity: 'warning',
    title: 'A reference named like a private key where a public SSH key belongs',
    reads: 'users: auth, secret, ssh_keys',
    run(model, emit) {
      eachDevice(model, emit, (d, _look, say) => {
        const bad = usersOf(model, d).filter(({ user }) => user.auth !== 'aaa' && (user.sshKeys || []).concat(user.auth === 'ssh-key' && user.secret !== undefined ? [user.secret] : []).some(namedPrivate));
        if (bad.length) say('users', `the SSH key of ${some(bad.map(({ user }) => user.name))} is a reference named like a private key: a device gets the public key only`);
      });
    },
  },
  {
    id: 'fhrp-auth-partial',
    severity: 'warning',
    title: 'An HSRP or GLBP group without authentication beside a group with it',
    reads: 'interfaces: protocols (vrrp, hsrp, glbp: group, auth)',
    run(model, emit) {
      const by = new Map<string, { open: Set<string>; keyed: Set<string>; iface: string }>();
      for (const g of virtualGateways(model)) {
        if (['vrrp', 'hsrp', 'glbp'].indexOf(g.service) < 0) continue;
        const e = by.get(g.device) || { open: new Set<string>(), keyed: new Set<string>(), iface: '' };
        const name = `${g.service.toUpperCase()} ${g.group === undefined ? '' : `group ${g.group} `}on ${g.iface}`;
        if (g.auth) e.keyed.add(name);
        // (a VRRP group may be version 3, which has no authentication)
        else if (g.service !== 'vrrp') {
          if (!e.open.size) e.iface = g.iface;
          e.open.add(name);
        }
        by.set(g.device, e);
      }
      for (const [d, e] of by) {
        if (!e.open.size || !e.keyed.size) continue;
        emit({ message: `${d}: ${some(Array.from(e.open))} ${e.open.size === 1 ? 'has' : 'have'} no authentication, but ${some(Array.from(e.keyed))} ${e.keyed.size === 1 ? 'has' : 'have'}: any host in that network can become the active router`, refs: [`device:${d}`], at: { ref: `device:${d}`, field: `interfaces.${e.iface}` } });
      }
    },
  },
];
