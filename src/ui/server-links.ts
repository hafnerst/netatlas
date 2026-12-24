/**
 * Beside each server a device's settings name (syslog, NTP, AAA, trap receivers, DNS): where it leads, "→ log1" (a
 * link to the device), "not in the model" with + Add server, or "two devices have this address"
 * (analysis/implied.ts serverStatus: the same answer the drawn connection gives). + Add server writes one step through ModelDoc.addServerFor; it asks only when the model
 * doesn't say where the server goes. Model text reaches the page as text nodes only.
 */
import { serverStatus } from '../analysis/implied';
import { ADDED_WORD, SERVER_FIELDS, ServerPlace, serverPlace } from '../analysis/server-place';
import type { AddServer } from '../editor/connections-doc';
import { parseAddress } from '../model/ip';
import { Model } from '../model/types';
import type { DialogOpts } from './dialogs';
import { el } from './dom';

/** One entry of a server field: the host as written, and an AAA entry's protocol. */
export interface ServerEntry {
  host: string;
  protocol?: string;
}

export interface ServerLinksHost {
  doc: Document;
  model: Model;
  /** the device whose field it is */
  device: string;
  /** why nothing can be changed now ('' when it can) */
  readOnly: string;
  /** + Add server was pressed */
  add(s: AddServer): void;
}

/** The entries of a setting's value that name servers (a list of hosts, or a table with a `host` column). */
export function serverEntries(value: unknown): ServerEntry[] {
  if (!Array.isArray(value)) return [];
  const out: ServerEntry[] = [];
  for (const x of value as unknown[]) {
    const row = x instanceof Map ? (x as Map<string, unknown>) : null;
    const host = String(row ? row.get('host') || '' : x).trim();
    if (!host || out.some((e) => e.host === host)) continue;
    const p = row ? row.get('protocol') : undefined;
    out.push(p === undefined ? { host } : { host, protocol: String(p) });
  }
  return out;
}

/** The list under a server field, or null when there is nothing to say (no server, or its feature is off). */
export function serverLinks(h: ServerLinksHost, field: string, entries: readonly ServerEntry[]): HTMLElement | null {
  const of = SERVER_FIELDS.get(field);
  if (!of) return null;
  const d = h.doc;
  const items: HTMLElement[] = [];
  for (const e of entries) {
    const s = serverStatus(h.model, h.device, of.kind, e.host);
    if (!s) continue;
    const li = el(d, 'li', { 'data-server-state': 'connection' in s ? 'device' : s.unresolved.why }, [el(d, 'span', { class: 'mono' }, [e.host]), ' ']);
    items.push(li);
    if ('connection' in s) {
      const id = s.connection.server;
      const dev = h.model.index.devices.get(id);
      li.appendChild(el(d, 'button', { type: 'button', class: 'ref', 'data-goto': 'device:' + id, title: dev && dev.label !== id ? `Select ${dev.label}` : 'Select the device' }, [`→ ${id}`]));
      continue;
    }
    const u = s.unresolved;
    // (its text starts with the host, which stands before it here)
    li.appendChild(el(d, 'span', { class: 'srv-note' }, [u.text.indexOf(`${e.host}: `) === 0 ? u.text.slice(e.host.length + 2) : u.text]));
    if (u.why !== 'not-in-model' || !parseAddress(e.host)) continue;
    const b = el(d, 'button', { type: 'button', class: 'chip helper', 'data-add-server': e.host, 'aria-label': `Add server ${e.host}: ${ADDED_WORD[of.service]} with this address`, title: `Adds a server with this address to the model: ${ADDED_WORD[of.service]}` }, ['+ Add server']) as HTMLButtonElement;
    b.disabled = !!h.readOnly;
    b.addEventListener('click', () => h.add({ address: e.host, service: of.service, client: h.device, ...(e.protocol !== undefined ? { protocol: e.protocol } : {}) }));
    li.append(' ', b);
  }
  return items.length ? el(d, 'ul', { class: 'srv-links', 'data-servers': field, 'aria-label': 'Where these servers are in the model' }, items) : null;
}

/**
 * Where the new server goes, asked only when the model doesn't say: several networks hold the address, or none does
 * (a new network, its prefix proposed). Null: cancelled, or the address can't be given to a new server (said).
 */
export async function askServerPlace(d: Document, model: Model, s: AddServer, host: { dialog(o: DialogOpts): Promise<string>; toast(m: string): void }): Promise<AddServer | null> {
  const place = serverPlace(model, s.address);
  if ('problem' in place) {
    host.toast(place.problem);
    return null;
  }
  if (place.network !== undefined) return s;
  const control = place.networks.length ? networkChoice(d, place) : (el(d, 'input', { id: 'srv-where', type: 'text', class: 'mono', autocomplete: 'off', spellcheck: 'false' }) as HTMLInputElement);
  if (!place.networks.length) control.value = place.proposed || '';
  const answer = await host.dialog({
    title: `Add ${ADDED_WORD[s.service]} ${place.address}`,
    body: [
      el(d, 'p', {}, [place.networks.length ? 'Several networks hold this address. Which one does the server go in?' : 'No network of the model holds this address. A new one is added for it.']),
      el(d, 'div', { class: 'field' }, [el(d, 'label', { for: 'srv-where' }, [place.networks.length ? 'Network' : 'Prefix of the new network']), control]),
    ],
    buttons: [{ label: 'Cancel', value: 'cancel' }, { label: 'Add server', value: 'ok', kind: 'primary' }],
    focus: '#srv-where',
  });
  if (answer !== 'ok') return null;
  return place.networks.length ? { ...s, network: control.value } : { ...s, prefix: control.value };
}

function networkChoice(d: Document, place: ServerPlace): HTMLSelectElement {
  return el(d, 'select', { id: 'srv-where' }, place.networks.map((n) => el(d, 'option', { value: n.id }, [`${n.label === n.id ? n.id : `${n.label} (${n.id})`} · ${n.cidr}`]))) as HTMLSelectElement;
}
