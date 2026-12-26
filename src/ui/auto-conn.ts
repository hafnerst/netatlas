/**
 * The cards of the automatic connections (what settings and services imply, drawn dashed in the Logical view):
 *   - one line selected: what it joins, the port, where it comes from, Keep as relation, Go to setting;
 *   - a bundle ("syslog · 24 senders") or several lines selected: a list to choose from, Keep n as relations;
 *   - a device's Connections category: what it asks and what asks it, automatic and drawn, and the servers its
 *     settings name that the model does not have (+ Add server).
 * An automatic connection is never written to the file by itself and can't be deleted here: its setting is its one
 * place. Everything is text nodes; the host does the edits (one undo step each).
 */
import { plural } from './plural';
import { el } from './dom';
import type { DialogOpts } from './dialogs';

/** One automatic connection, in the words the cards use. */
export interface ConnView {
  ref: string;
  /** "syslog", "NTP", "TACACS+" */
  name: string;
  client: string;
  server: string;
  /** "UDP 514" */
  port: string;
  /** "core1 › Logging › Syslog servers" */
  source: string;
  /** what there is to say about it besides ("Drawn only: the simulation does not run it"), '' nothing */
  note: string;
}

/** A server a device names and no line goes to: an address of no device, or of several. */
export interface MissingView {
  name: string;
  /** as written */
  host: string;
  /** "not in the model", "two devices have this address" */
  why: string;
  source: string;
  /** adds the server (one undo step); without it nothing can be added */
  add?: () => void;
}

/** A relation of the model at the device. */
export interface DrawnView {
  ref: string;
  text: string;
  /** a connection its settings imply is this relation */
  matches: boolean;
}

export interface AutoConnHost {
  doc: Document;
  /** the label of a device */
  label(device: string): string;
  /** why nothing can be edited now ('' when it can) */
  readOnly(): string;
  /** write these automatic connections as relations: one undo step */
  keep(refs: string[]): void;
  goToSetting(ref: string): void;
  dialog(opts: DialogOpts): Promise<string>;
}

const PREVIEW_MAX = 200;

/** "syslog: core1 → log1 · UDP 514" */
const line = (h: AutoConnHost, c: ConnView): string => `${c.name}: ${h.label(c.client)} → ${h.label(c.server)}${c.port ? ' · ' + c.port : ''}`;

/** Ask with a list of what will be written, then keep them (one connection alone needs no question). */
export async function keepWithPreview(h: AutoConnHost, list: readonly ConnView[]): Promise<boolean> {
  if (!list.length || h.readOnly()) return false;
  if (list.length > 1) {
    const d = h.doc;
    const answer = await h.dialog({
      title: `Keep ${list.length} automatic connections as relations`,
      body: [
        el(d, 'p', {}, ['Each becomes an ordinary relation in the file, which you can label and describe. It no longer follows the setting. One undo step.']),
        el(d, 'ul', { class: 'auto-preview' }, list.slice(0, PREVIEW_MAX).map((c) => el(d, 'li', {}, [line(h, c)]))),
        list.length > PREVIEW_MAX ? el(d, 'p', { class: 'muted' }, [`and ${list.length - PREVIEW_MAX} more`]) : '',
      ],
      buttons: [{ label: 'Cancel', value: 'cancel' }, { label: `Keep ${list.length} as relations`, value: 'ok', kind: 'primary' }],
    });
    if (answer !== 'ok' || h.readOnly()) return false;
  }
  h.keep(list.map((c) => c.ref));
  return true;
}

function button(h: AutoConnHost, label: string, act: string, run: () => void, primary = false, edits = false): HTMLButtonElement {
  const ro = edits ? h.readOnly() : '';
  const b = el(h.doc, 'button', { type: 'button', class: primary ? 'primary' : '', 'data-auto-act': act, title: ro || null }, [label]) as HTMLButtonElement;
  b.disabled = !!ro;
  b.addEventListener('click', run);
  return b;
}

const goto = (h: AutoConnHost, ref: string, text: string): HTMLElement => el(h.doc, 'button', { type: 'button', class: 'ref', 'data-goto': ref, title: 'Select ' + text }, [text]);

function head(d: Document, title: string): HTMLElement {
  return el(d, 'div', { class: 'insp-head', 'data-kind': 'auto' }, [el(d, 'div', { class: 'ih-row' }, [el(d, 'span', { class: 'badge', 'data-kind': 'auto' }, ['automatic'])]), el(d, 'h3', { id: 'auto-title' }, [el(d, 'span', { class: 'ih-name' }, [title])])]);
}

/** The card of the selected automatic connection(s). */
export function autoCard(h: AutoConnHost, title: string, list: readonly ConnView[]): HTMLElement {
  const d = h.doc;
  const box = el(d, 'div', { class: 'inspector auto-card' });
  if (list.length === 1) {
    const c = list[0];
    box.appendChild(head(d, `${c.name}: ${h.label(c.client)} → ${h.label(c.server)}`));
    const row = (k: string, v: Node | string): HTMLElement[] => [el(d, 'dt', {}, [k]), el(d, 'dd', {}, [v])];
    box.appendChild(
      el(d, 'dl', { class: 'auto-kv' }, [
        ...row('Client', goto(h, 'device:' + c.client, h.label(c.client))),
        ...row('Server', goto(h, 'device:' + c.server, h.label(c.server))),
        ...(c.port ? row('Port', c.port) : []),
        ...row('From', c.source),
      ]),
    );
    if (c.note) box.appendChild(el(d, 'p', { class: 'auto-note' }, [c.note]));
    box.appendChild(el(d, 'div', { class: 'row-btns' }, [button(h, 'Keep as relation', 'keep', () => void keepWithPreview(h, list), true, true), button(h, 'Go to setting', 'setting', () => h.goToSetting(c.ref))]));
    box.appendChild(el(d, 'p', { class: 'muted small' }, [`Not in the file: it follows the setting. To remove it, remove it at ${c.source}. Keep as relation writes it as a relation of its own.`]));
    return box;
  }
  box.appendChild(head(d, title));
  const notes = Array.from(new Set(list.map((c) => c.note).filter((n) => !!n)));
  for (const n of notes) box.appendChild(el(d, 'p', { class: 'auto-note' }, [n]));
  box.appendChild(pickList(h, list, true));
  box.appendChild(el(d, 'p', { class: 'muted small' }, ['Not in the file: they follow the settings that name them.']));
  return box;
}

/** A list of automatic connections to choose from, and the button that keeps the chosen ones. */
function pickList(h: AutoConnHost, list: readonly ConnView[], chosen: boolean, device?: string): HTMLElement {
  const d = h.doc;
  const boxes: HTMLInputElement[] = [];
  const keep = button(h, '', 'keep', () => void keepWithPreview(h, list.filter((_c, i) => boxes[i].checked)), chosen, true);
  const all = el(d, 'input', { type: 'checkbox' }) as HTMLInputElement;
  const sync = (): void => {
    const n = boxes.filter((b) => b.checked).length;
    keep.textContent = n === 0 ? 'Keep as relations' : n === 1 ? 'Keep 1 as relation' : `Keep ${n} as relations`;
    keep.disabled = n === 0 || !!h.readOnly();
    all.checked = n > 0 && n === boxes.length;
    all.indeterminate = n > 0 && n < boxes.length;
  };
  const items = list.map((c) => {
    const cb = el(d, 'input', { type: 'checkbox', 'aria-label': line(h, c) }) as HTMLInputElement;
    cb.checked = chosen;
    cb.addEventListener('change', sync);
    boxes.push(cb);
    // seen from a device: what it asks reads "→ log1", what asks it "← core1"
    const text = device === undefined ? `${h.label(c.client)} → ${h.label(c.server)}` : device === c.client ? `→ ${h.label(c.server)}` : `← ${h.label(c.client)}`;
    return el(d, 'li', { 'data-auto': c.ref }, [
      cb,
      el(d, 'div', {}, [
        el(d, 'div', {}, [c.name + ' ', goto(h, c.ref, text), c.port ? el(d, 'span', { class: 'muted' }, [' · ' + c.port]) : '']),
        el(d, 'div', { class: 'muted small' }, [`auto, from ${c.source}${c.note && device !== undefined ? '. ' + c.note : ''}`]),
      ]),
    ]);
  });
  all.addEventListener('change', () => {
    for (const b of boxes) b.checked = all.checked;
    sync();
  });
  sync();
  return el(d, 'div', { class: 'auto-pick', role: 'group', 'aria-label': 'Automatic connections' }, [
    el(d, 'div', { class: 'auto-bar' }, [list.length > 1 ? el(d, 'label', { class: 'auto-all' }, [all, ' All']) : '', keep]),
    el(d, 'ul', { class: 'auto-list' }, items),
  ]);
}

/** What a device's Connections category says in its one line. */
export function connectionsSummary(auto: readonly ConnView[], drawn: readonly DrawnView[], missing: readonly MissingView[]): string {
  return [auto.length ? `${auto.length} automatic` : '', drawn.length ? `${drawn.length} drawn` : '', missing.length ? `${plural(missing.length, 'server')} without a line` : ''].filter((x) => !!x).join(' · ') || 'none';
}

/** The content of a device's Connections category. */
export function connectionsKids(h: AutoConnHost, device: string, auto: readonly ConnView[], drawn: readonly DrawnView[], missing: readonly MissingView[]): HTMLElement[] {
  const d = h.doc;
  const out: HTMLElement[] = [];
  if (missing.length) {
    out.push(
      el(d, 'ul', { class: 'auto-list auto-missing', 'aria-label': 'Servers without a line' }, missing.map((m) => {
        const add = m.add ? button(h, '+ Add server', 'add-server', m.add, false, true) : null;
        if (add) add.setAttribute('aria-label', `Add server ${m.host}`);
        return el(d, 'li', {}, [
          el(d, 'div', {}, [el(d, 'div', {}, [`${m.name} → `, el(d, 'span', { class: 'mono' }, [m.host])]), el(d, 'div', { class: 'small auto-why' }, [`${m.why}: no line drawn`]), el(d, 'div', { class: 'muted small' }, [`from ${m.source}`])]),
          add || '',
        ]);
      })),
    );
  }
  if (auto.length) out.push(pickList(h, auto, false, device));
  if (drawn.length) {
    out.push(el(d, 'ul', { class: 'auto-list auto-drawn', 'aria-label': 'Drawn relations' }, drawn.map((r) => el(d, 'li', {}, [el(d, 'div', {}, [goto(h, r.ref, r.text), el(d, 'div', { class: 'muted small' }, [r.matches ? 'drawn relation, matches the settings' : 'drawn relation'])])]))));
  }
  return out;
}
