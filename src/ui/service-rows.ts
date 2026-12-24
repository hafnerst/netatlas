/**
 * The Off lines of a device's services and routing protocols (EDIT-UX2, decisions 3 and 4): what the device could run and
 * does not is one line each, its name, what it does and a switch at Off; pressing it writes the block and opens its card.
 * More than `ROWS_SHOWN` lines are folded into one ("More services (12)"). What the device can't run is not in the list:
 * the caller passes only what may be turned on. DOM only: the actions are the Editor's (`data-act`).
 */
import { el } from './dom';

/** One service or protocol that is off. */
export interface OffRow {
  id: string;
  /** its name: "Syslog collector" */
  label: string;
  /** one line of what it does */
  line: string;
}

export interface OffRowsOptions {
  rows: readonly OffRow[];
  /** 'services' or 'protocols': the fold's words, and `data-off-rows` */
  what: 'services' | 'protocols';
  /** the Editor action that turns one on (`data-act`, with `data-svc` and `data-index`) */
  act: string;
  devIndex: number;
  device: string;
  /** is the fold with this `data-card` key open (remembered by the Editor)? */
  isOpen: (key: string) => boolean;
}

/** So many Off lines stand in the open; more are folded into one line. */
export const ROWS_SHOWN = 6;

/** What a built-in routing protocol does, in one line (a protocol the model defines has its own description). */
const PROTOCOL_LINE: { readonly [id: string]: string } = {
  bgp: 'Exchanges routes with its peers, inside or between autonomous systems',
  ospf: 'Link-state routing inside one network, by areas',
  isis: 'Link-state routing inside one network, by levels',
  eigrp: 'Distance-vector routing inside one autonomous system',
  rip: 'Distance-vector routing by hop count',
  ldp: 'Distributes MPLS labels to its neighbours',
  pim: 'Routes multicast between networks',
  bfd: 'Detects a lost neighbour quickly, for the other protocols',
  vrrp: 'Shares a gateway address in a group',
  hsrp: 'Shares a gateway address in a group (Cisco)',
  glbp: 'Shares a gateway address and its load in a group (Cisco)',
  carp: 'Shares a gateway address in a group (BSD)',
};

/** The one line of a protocol. */
export function protocolLine(id: string, description?: string): string {
  return PROTOCOL_LINE[id] || (description || '').split('\n')[0] || 'Defined in this model';
}

/** The key of the fold of a device's Off lines, as the Editor remembers it. */
export const offRowsKey = (what: 'services' | 'protocols'): string => `more|${what}`;

/** The Off lines, in the order given; null when there is none. */
export function offRows(d: Document, o: OffRowsOptions): HTMLElement | null {
  if (!o.rows.length) return null;
  const list = el(d, 'ul', { class: 'off-rows', 'data-off-rows': o.what }, o.rows.map((r) => {
    const line = r.line.replace(/\.$/, '');
    return el(d, 'li', { class: 'off-row', 'data-off': r.id }, [
      el(d, 'span', { class: 'off-name' }, [r.label]),
      el(d, 'span', { class: 'off-line', title: line }, [line]),
      el(
        d,
        'button',
        { type: 'button', class: 'feat-tog small', role: 'switch', 'aria-checked': 'false', 'aria-label': `${r.label} on ${o.device}: off`, 'data-act': o.act, 'data-index': String(o.devIndex), 'data-svc': r.id, title: `Turn ${r.label} on: what it needs is then asked for` },
        [el(d, 'span', { class: 'feat-knob', 'aria-hidden': 'true' }), 'Off'],
      ),
    ]);
  }));
  if (o.rows.length <= ROWS_SHOWN) return list;
  const key = offRowsKey(o.what);
  const fold = el(d, 'details', { class: 'off-fold', 'data-card': key }, [el(d, 'summary', {}, [`More ${o.what} (${o.rows.length})`]), list]);
  if (o.isOpen(key)) fold.setAttribute('open', '');
  return fold;
}
