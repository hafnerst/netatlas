/**
 * VNode -> DOM. The only place that creates elements from scene data.
 * Text is always assigned via text nodes; attribute names are restricted so
 * that no event handler or script URL can ever be produced from input data.
 */
import { VNode, h } from '../diagram/scene';

export const SVG_NS = 'http://www.w3.org/2000/svg';

const SAFE_ATTR = /^(?:[a-z][a-z0-9-]*|viewBox|preserveAspectRatio)$/;

/** Attributes that hold a colour a scene element is painted with. */
const PAINT_ATTR = /^(?:fill|stroke|stop-color|color)$/;
let paint: ((color: string) => string) | null = null;

/**
 * The colour mapping of the theme in effect (diagram/palette.ts): applied to
 * the fill and stroke colours of every element created from scene data, so
 * the diagram, the legends and the exports are drawn in the theme's colours.
 */
export function setPaint(fn: ((color: string) => string) | null): void {
  paint = fn;
}

export function materialize(v: VNode, doc: Document, inSvg = false): Element {
  const svg = inSvg || v.tag === 'svg';
  const el = svg ? doc.createElementNS(SVG_NS, v.tag) : doc.createElement(v.tag);
  for (const name of Object.keys(v.attrs)) {
    if (!SAFE_ATTR.test(name) || /^on/i.test(name) || name === 'href' || name === 'src' || name === 'style') continue;
    el.setAttribute(name, paint && PAINT_ATTR.test(name) ? paint(v.attrs[name]) : v.attrs[name]);
  }
  if (v.text !== undefined) el.appendChild(doc.createTextNode(v.text));
  for (const c of v.children) el.appendChild(materialize(c, doc, svg && v.tag !== 'foreignObject'));
  return el;
}

/** Replace all children of `parent` with the rendered VNode(s). */
export function mount(parent: Element, nodes: VNode | VNode[], inSvg = false): void {
  while (parent.firstChild) parent.removeChild(parent.firstChild);
  const doc = parent.ownerDocument as Document;
  for (const n of Array.isArray(nodes) ? nodes : [nodes]) parent.appendChild(materialize(n, doc, inSvg));
}

/** Tiny HTML element helper for UI chrome (text only, never markup). */
export function el(
  doc: Document,
  tag: string,
  attrs: { [k: string]: string | null } = {},
  children: Array<Node | string | null> = [],
): HTMLElement {
  const e = doc.createElement(tag);
  for (const k of Object.keys(attrs)) if (attrs[k] !== null) e.setAttribute(k, attrs[k] as string);
  for (const c of children) {
    if (c === null) continue;
    e.appendChild(typeof c === 'string' ? doc.createTextNode(c) : c);
  }
  return e;
}

/** Line icons of the UI chrome (fixed path data, drawn in the current text colour). */
const ICONS: { [name: string]: string } = {
  duplicate: 'M9 9h11v11H9z M5 15H4V4h11v1',
  delete: 'M4 7h16 M9.5 7V4.5h5V7 M6.5 7l1 13h9l1-13 M10.5 11v5.5 M13.5 11v5.5',
  // a row with a plus above it / below it (the ruleset grid's Insert above / below)
  'insert-above': 'M4 14h16v6H4z M12 3v8 M8 7h8',
  'insert-below': 'M4 4h16v6H4z M12 13v8 M8 17h8',
  ok: 'M5 12.5l4.5 4.5L19 7.5',
  warning: 'M12 3.5l9.5 17h-19z M12 10v4.5 M12 17.5v.5',
  error: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z M12 7.5v6 M12 16.5v.5',
  // marks that were font glyphs (they show as empty boxes where the font lacks them)
  info: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z M12 10.5v6 M12 7.5v.5',
  simulation: 'M12 3l9 9-9 9-9-9z M12 8l4 4-4 4-4-4z',
  experiments: 'M9.5 3.5h5 M10.5 3.5v6l-5.5 9.5a1 1 0 0 0 .9 1.5h12.2a1 1 0 0 0 .9-1.5l-5.5-9.5v-6 M8 14.5h8',
  analyze: 'M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13z M15.5 15.5l5 5',
  trace: 'M4 12h13 M13 7l5 5-5 5',
  filter: 'M3.5 5h17l-6.5 8v6l-4-2v-4z',
  external: 'M14 4h6v6 M20 4l-9 9 M18 13.5V19a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5.5',
  // one device in the middle with its neighbours on both sides (the Device view)
  'device-view': 'M9 8h6v8H9z M2.5 4.5h4v4h-4z M2.5 15.5h4v4h-4z M17.5 4.5h4v4h-4z M17.5 15.5h4v4h-4z M6.5 6.5L9 10 M6.5 17.5L9 14 M17.5 6.5L15 10 M17.5 17.5L15 14',
  // a cable that divides: one line in, two out (a split's fork; '⑂' is missing from common fonts)
  split: 'M3 12h7 M10 12l10-7 M10 12l10 7 M10 10.5v3',
};

/** A small decorative icon as a VNode; the control it sits in carries the accessible name. */
export function iconNode(name: string): VNode {
  return h('svg', { class: 'icon-svg', viewBox: '0 0 24 24', width: 15, height: 15, 'aria-hidden': 'true', focusable: 'false' }, [h('path', { d: ICONS[name] || '' })]);
}

/** The icon names of ICONS, for callers that keep one in data (the workspaces). */
export type IconName = 'duplicate' | 'delete' | 'insert-above' | 'insert-below' | 'ok' | 'warning' | 'error' | 'info' | 'simulation' | 'experiments' | 'analyze' | 'trace' | 'filter' | 'external' | 'device-view' | 'split';

/** A small decorative icon; the control it sits in carries the accessible name. */
export function icon(doc: Document, name: string): Element {
  return materialize(iconNode(name), doc, true);
}
