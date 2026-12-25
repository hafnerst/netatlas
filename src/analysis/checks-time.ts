/**
 * Consistency checks of time and logging (`settings.logging`, model/settings-catalog.ts): what a device's NTP and
 * syslog rows say about authentication, and where it protects less than it looks like. Values from a profile count;
 * a feature that is off is quiet. No message quotes a key reference.
 *
 *   ntp-key-weak           an NTP key with an algorithm that no longer protects (MD5, RFC 8573);
 *   ntp-auth-incomplete    a server with neither a key nor NTS on a device that has NTP keys;
 *   ntp-nts-with-key       NTS and a symmetric key on one server: they exclude each other;
 *   syslog-tls-incomplete  TLS without a CA (nobody checks who the server is), or a CA or name without TLS.
 */
import { Lookup, SettingDef, SettingRow, SettingsDevice, SettingsModel, catalogSetting, hostRows, lookupFor, settingsClass, toggleState } from '../model/settings-catalog';
import { Device, Model, deviceInterfaces } from '../model/types';
import type { CheckDef } from './checks';
import { mergedNtpServers } from './service-clients';

/** The names a message lists; the rest is a count, so its size stays bounded. */
const some = (l: readonly string[]): string => (l.length > 5 ? `${l.slice(0, 5).join(', ')} and ${l.length - 5} more` : l.join(', '));
const hostOf = (r: SettingRow): string => String(r.get('host'));

/** Every device whose settings list servers of a feature that is not off, with its effective values. */
function withFeature(model: Model, feature: string, f: (d: Device, look: Lookup, say: (setting: string, text: string) => void) => void, emit: Parameters<CheckDef['run']>[1]): void {
  const def = catalogSetting(feature) as SettingDef;
  for (const d of model.devices) {
    if (!settingsClass(d)) continue;
    const dev: SettingsDevice = { ...(d as unknown as SettingsDevice), interfaces: deviceInterfaces(d) as unknown as SettingsDevice['interfaces'] };
    const look = lookupFor(model as unknown as SettingsModel, dev);
    if (toggleState(def, look).state === 'off') continue;
    f(d, look, (setting, text) => emit({ message: `${d.id}: ${text}`, refs: [`device:${d.id}`], at: { ref: `device:${d.id}`, field: `settings.${setting}` } }));
  }
}

const rowsOf = (v: unknown): SettingRow[] => (Array.isArray(v) ? (v as unknown[]).filter((r): r is SettingRow => r instanceof Map) : []);

/** The algorithms that are read and exported but not offered for a new key (the catalog's `discouraged`): the weak ones. */
function weakAlgorithms(): readonly string[] {
  const t = (catalogSetting('logging.ntp_keys') as SettingDef).type;
  const c = t.kind === 'table' ? t.columns.find((x) => x.id === 'algorithm') : undefined;
  return (c && c.discouraged) || [];
}

export const TIME_CHECKS: CheckDef[] = [
  {
    id: 'ntp-key-weak',
    severity: 'warning',
    title: 'An NTP key with a weak algorithm',
    reads: 'settings: logging.ntp_keys (algorithm)',
    run(model, emit) {
      withFeature(model, 'logging.ntp', (_d, look, say) => {
        const bad = weakAlgorithms();
        const weak = rowsOf(look('logging.ntp_keys')).filter((k) => bad.indexOf(String(k.get('algorithm'))) >= 0);
        if (weak.length) say('logging.ntp_keys', `weak NTP key ${some(weak.map((k) => `${String(k.get('id'))} (${String(k.get('algorithm'))})`))}: use AES-CMAC or SHA-2, or NTS`);
      }, emit);
    },
  },
  {
    id: 'ntp-auth-incomplete',
    severity: 'warning',
    title: 'An NTP server that is not authenticated, on a device with NTP keys',
    reads: 'settings: logging.ntp_servers (key, nts), logging.ntp_keys, logging.ntp_key; services.ntp: upstreams',
    run(model, emit) {
      withFeature(model, 'logging.ntp', (d, look, say) => {
        const servers = hostRows(mergedNtpServers(model, d.id) || look('logging.ntp_servers'));
        // (a key that is not defined is an error of the format: validation/settings.ts)
        if (look('logging.ntp_keys') === undefined || look('logging.ntp_key') !== undefined) return;
        const open = servers.filter((r) => !r.has('key') && r.get('nts') !== true);
        if (open.length) say('logging.ntp_servers', `it has NTP keys, but ${some(open.map(hostOf))} ${open.length === 1 ? 'names' : 'name'} none: that time is taken without authentication`);
      }, emit);
    },
  },
  {
    id: 'ntp-nts-with-key',
    severity: 'warning',
    title: 'NTS and a symmetric key on one NTP server',
    reads: 'settings: logging.ntp_servers (nts, key)',
    run(model, emit) {
      withFeature(model, 'logging.ntp', (_d, look, say) => {
        const both = hostRows(look('logging.ntp_servers')).filter((r) => r.get('nts') === true && r.has('key'));
        if (both.length) say('logging.ntp_servers', `${some(both.map(hostOf))} ${both.length === 1 ? 'has' : 'have'} both NTS and an NTP key: a server is authenticated by one of them`);
      }, emit);
    },
  },
  {
    id: 'syslog-tls-incomplete',
    severity: 'warning',
    title: 'Syslog over TLS without a CA, or a CA without TLS',
    reads: 'settings: logging.syslog_servers (transport, ca, peer_name)',
    run(model, emit) {
      withFeature(model, 'logging.syslog', (_d, look, say) => {
        const rows = hostRows(look('logging.syslog_servers'));
        const noCa = rows.filter((r) => r.get('transport') === 'tls' && !r.has('ca'));
        if (noCa.length) say('logging.syslog_servers', `it sends logs to ${some(noCa.map(hostOf))} by TLS, but names no CA: nothing says how the server’s certificate is checked`);
        const noTls = rows.filter((r) => r.get('transport') !== 'tls' && (r.has('ca') || r.has('peer_name')));
        if (noTls.length) say('logging.syslog_servers', `${some(noTls.map(hostOf))} ${noTls.length === 1 ? 'has' : 'have'} a CA or a certificate name, but not transport tls: its logs are sent in clear text`);
      }, emit);
    },
  },
];
