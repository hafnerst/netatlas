/**
 * The note mark (screen only): a small pencil beside the documentation-link
 * place of every box and cable whose model entry has a `description`, so a
 * note is seen without opening the Details tab. Like the ghost link icon it
 * is drawn into the live viewport after the scene, is never part of the
 * scene, and App.buildExport removes it: no export (SVG, PNG, PDF, draw.io)
 * and no layout ever sees it. Hovering it shows the note in full; a click
 * selects the object and shows its Details.
 */
import { DOC_BADGE } from '../diagram/doc-badges';
import type { Model } from '../model/types';
import { SVG_NS } from './dom';
import { anchorOf } from './doc-ghost';

export const NOTES_ID = 'note-marks';

/** The note of an object of the diagram, by its ref ('' none): the same kinds that carry a documentation link. */
export function noteOf(model: Model, ref: string): string {
  const i = ref.indexOf(':');
  if (i < 0) return '';
  const kind = ref.slice(0, i);
  const id = ref.slice(i + 1);
  const ix = model.index;
  const o =
    kind === 'device'
      ? ix.devices.get(id)
      : kind === 'link'
        ? ix.links.get(id)
        : kind === 'network'
          ? ix.networks.get(id)
          : kind === 'group'
            ? ix.groups.get(id)
            : kind === 'relation' || kind === 'hub'
              ? ix.relations.get(id)
              : kind === 'interconnect'
                ? ix.interconnects.get(id)
                : undefined;
  return o && o.description ? o.description : '';
}

/** What the marks were last drawn for (the model); a redraw of the scene forgets it, a change of the highlight does not. */
const drawnFor = new WeakMap<Element, { model: Model; drawn: boolean }>();

/** The scene was drawn again: the marks are drawn again at the next call. */
export function noteMarksStale(viewport: Element): void {
  drawnFor.delete(viewport);
}

/** Draw the marks of every noted object in the viewport (or remove them: `model` null). One pass over the drawn refs; nothing when they are still the right ones. */
export function drawNoteMarks(viewport: Element, doc: Document, model: Model | null): void {
  const old = doc.getElementById(NOTES_ID);
  const prev = drawnFor.get(viewport);
  if (model && prev && prev.model === model && !!old === prev.drawn) {
    // (the same model on the same scene: the marks are still where they belong; the highlight only changed classes)
    return;
  }
  if (old) old.remove();
  drawnFor.delete(viewport);
  if (!model) return;
  const byRef = new Map<string, Element[]>();
  const all = viewport.querySelectorAll('[data-ref]');
  for (let i = 0; i < all.length; i++) {
    const r = all[i].getAttribute('data-ref') as string;
    const ref = r.indexOf('hub:') === 0 ? 'relation:' + r.slice(4) : r;
    if (!noteOf(model, ref)) continue;
    const list = byRef.get(ref);
    if (list) list.push(all[i]);
    else byRef.set(ref, [all[i]]);
  }
  if (!byRef.size) {
    drawnFor.set(viewport, { model, drawn: false });
    return;
  }
  const mk = (tag: string, attrs: { [k: string]: string }): Element => {
    const e = doc.createElementNS(SVG_NS, tag);
    for (const k of Object.keys(attrs)) e.setAttribute(k, attrs[k]);
    return e;
  };
  const layer = mk('g', { id: NOTES_ID, class: 'note-marks' });
  byRef.forEach((els, ref) => {
    const at = anchorOf(els);
    if (!at) return;
    // (beside where the documentation link's icon stands: left of a box's corner, right of a cable's label)
    const s = DOC_BADGE;
    const cx = at.box ? at.x - s - 3 : at.x + s + 3;
    const x = cx - s / 2;
    const y = at.y - s / 2;
    const p = (dx: number, dy: number): string => Math.round((x + dx) * 10) / 10 + ' ' + Math.round((y + dy) * 10) / 10;
    const g = mk('g', { class: 'note-mark', 'data-note-of': ref, 'aria-hidden': 'true' });
    g.appendChild(mk('rect', { class: 'note-box', x: String(x), y: String(y), width: String(s), height: String(s), rx: '3.5' }));
    // a pencil: its body, and its tip
    g.appendChild(mk('path', { class: 'note-glyph', d: `M${p(3.5, 10.5)}L${p(4, 8)}L${p(9, 3)}L${p(11, 5)}L${p(6, 10)}Z M${p(8, 4)}L${p(10, 6)}` }));
    layer.appendChild(g);
  });
  if (layer.firstChild) viewport.appendChild(layer);
  drawnFor.set(viewport, { model, drawn: !!layer.firstChild });
}
