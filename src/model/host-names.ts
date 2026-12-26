/**
 * The names of the model's host list (`hosts:`, model/host-list.ts): which text may be a host's name or one of its
 * `aliases`, and the names hosts picked from the model get ("Add from the model"). DOM-free and pure; validation, the
 * editor's fields and the import use the same rules.
 *
 *  - A name is untrusted text that ends up in rule cells, CSV and XLSX files and a device's configuration, where two
 *    names that look alike must not be two hosts: no control, invisible or direction characters, and no space but the
 *    plain one (a no-break space pasted from a web page looks the same). A message never quotes such a name.
 *  - Aliases follow the same rule, and names and aliases together are unique ignoring (ASCII) case.
 *  - Every check is linear: the length comes first, and lists are compared through one Map.
 */
import { INVISIBLE } from './doc-tree';
import { asciiLower } from './ruleset';

/** The longest host name or alias. */
export const HOST_NAME_MAX = 64;
/** The most aliases one host has. */
export const HOST_ALIASES_MAX = 32;

/** What is wrong with a text as a host's name or alias (`what`: how the message calls it), or null. */
export function hostNameProblem(name: string, what: 'host name' | 'alias' = 'host name'): string | null {
  const a = what === 'alias' ? 'an alias' : 'a host name';
  if (!name) return what === 'alias' ? 'an alias is empty' : 'a host needs a name';
  if (name.length > HOST_NAME_MAX) return `${a} has at most ${HOST_NAME_MAX} characters`;
  // (INVISIBLE is a global regex: search() ignores and keeps its lastIndex)
  if (/[\t\r\n]/.test(name) || name.search(INVISIBLE) >= 0) return `${a} holds no control, invisible or direction characters`;
  if (name !== name.trim()) return `${a} has no leading or trailing spaces`;
  if (/[^\S ]/.test(name)) return `${a} holds no space but the plain one: type its spaces again`;
  if (asciiLower(name) === 'any') return `ANY is no ${what}: it is the wildcard of an address cell`;
  return null;
}

/** A host as far as its names go. */
export interface NamedHost {
  name: string;
  aliases?: readonly string[];
}

export interface HostNameIssue {
  index: number;
  /** the alias's place in `aliases`, or null: the name (or the number of aliases) */
  alias: number | null;
  field: 'name' | 'aliases';
  message: string;
}

/**
 * What is wrong with the names and aliases of a host list. Names are claimed first, in list order, then aliases: a
 * name that is also another host's alias is reported at the alias, wherever the two stand in the file.
 */
export function hostNamesProblems(hosts: readonly NamedHost[]): HostNameIssue[] {
  const out: HostNameIssue[] = [];
  const seen = new Map<string, { index: number; text: string }>();
  hosts.forEach((h, index) => {
    const bad = hostNameProblem(h.name);
    if (bad) return void out.push({ index, alias: null, field: 'name', message: bad });
    const f = asciiLower(h.name);
    const prev = seen.get(f);
    if (!prev) seen.set(f, { index, text: h.name });
    else out.push({ index, alias: null, field: 'name', message: prev.text === h.name ? `host "${h.name}" is listed twice` : `host "${h.name}" is listed as "${prev.text}" already: names are unique ignoring case` });
  });
  const names = new Set(seen.keys());
  hosts.forEach((h, index) => {
    const list = h.aliases || [];
    if (list.length > HOST_ALIASES_MAX) out.push({ index, alias: null, field: 'aliases', message: `a host has at most ${HOST_ALIASES_MAX} aliases` });
    list.slice(0, HOST_ALIASES_MAX).forEach((text, alias) => {
      const issue = (message: string): void => void out.push({ index, alias, field: 'aliases', message });
      const bad = hostNameProblem(text, 'alias');
      if (bad) return issue(bad);
      const f = asciiLower(text);
      const prev = seen.get(f);
      if (!prev) return void seen.set(f, { index, text });
      if (names.has(f)) return issue(prev.index === index ? `alias "${text}" is the host's own name` : `alias "${text}" is the name of another host: names and aliases are unique ignoring case`);
      issue(prev.index === index ? `alias "${text}" is written twice` : `alias "${text}" is an alias of host "${hosts[prev.index].name.slice(0, HOST_NAME_MAX)}" already`);
    });
  });
  return out;
}

/** Something of the model to put in the host list: an address of a device, or a network. */
export type HostPick = { device: string; iface?: string } | { network: string };

export interface TakenNames {
  /** names that can't be given again: the list's names and aliases, and names the rules use for another address */
  names?: Iterable<string>;
  /** the model's device and network ids: a rule's cell with one of them names that object, never a list entry */
  devices?: Iterable<string>;
  networks?: Iterable<string>;
}

/** One part of a name: letters, digits and "._-" kept, any other character made "-"; no leading "-" (a formula in a sheet). */
function part(text: string): string {
  const t = text.slice(0, 4 * HOST_NAME_MAX).replace(/[^A-Za-z0-9._-]/g, '-');
  let a = 0;
  while (a < t.length && t[a] === '-') a++;
  return t.slice(a);
}

/** device + "-" + interface + suffix in HOST_NAME_MAX characters: the device's part is cut first, as the interface tells a device's hosts apart. */
function fitted(head: string, tail: string, suffix: string): string {
  const room = HOST_NAME_MAX - suffix.length;
  if (!tail) return head.slice(0, room) + suffix;
  const keep = Math.min(head.length, Math.max(16, room - 1 - tail.length));
  return `${head.slice(0, keep)}-${tail}`.slice(0, room) + suffix;
}

/**
 * The names of hosts picked from the model, one per pick in the same order: `<device>-<interface>` (`edge1-Gi0-1.10`),
 * `<device>-addr` for an address of no named interface, a network's own id; a taken name gets "-2", "-3" …
 * Pass every pick that is offered, not only the ticked ones, and a name does not change when another tick does.
 * Each name passes `hostNameProblem`, and none is ANY.
 */
export function pickedHostNames(picks: readonly HostPick[], taken: TakenNames = {}): string[] {
  const used = new Set<string>(['any']);
  for (const n of taken.names || []) used.add(asciiLower(n));
  const devices = new Set<string>();
  for (const n of taken.devices || []) devices.add(asciiLower(n));
  const networks = new Set<string>();
  for (const n of taken.networks || []) networks.add(asciiLower(n));
  // where the numbers of a base go on: many addresses of one interface don't count from 2 each time
  const next = new Map<string, number>();
  return picks.map((p) => {
    const net = 'network' in p;
    const head = part(net ? p.network : p.device) || 'host';
    const tail = net ? '' : part(p.iface || '') || 'addr';
    const base = asciiLower(fitted(head, tail, ''));
    // (a network keeps its id, which is a model id by nature; a numbered one must be free of them)
    const free = (n: string, own: boolean): boolean => !used.has(n) && !devices.has(n) && (own || !networks.has(n));
    let k = next.get(base) || 1;
    let name = fitted(head, tail, k === 1 ? '' : `-${k}`);
    while (!free(asciiLower(name), net && k === 1)) name = fitted(head, tail, `-${++k}`);
    next.set(base, k + 1);
    used.add(asciiLower(name));
    return name;
  });
}
