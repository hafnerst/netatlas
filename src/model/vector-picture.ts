/**
 * A diagram as a plain vector list: what the PDF writer draws for a figure
 * (model/pdf-*.ts), made from the SVG that the app draws for a document
 * (the walker in ui/vector-walk.ts). DOM-free, no SVG left in it: every
 * shape is a path of absolute M, L, C and Z commands, every transform is
 * already applied, every colour is resolved, and what the walker could not
 * turn into vectors is named in `omitted`, never dropped silently.
 *
 * Coordinates are the picture's own units (CSS pixels of the SVG's
 * viewBox), with the origin at the top left and y growing downward, as in
 * SVG; the writer scales the picture to its box and flips y.
 */

/** A colour: red, green, blue, each 0–255. */
export type Rgb = readonly [number, number, number];

/** One command of a path, in absolute coordinates: move, line, cubic Bézier (two control points, then the end), close. */
export type PathOp = readonly ['M', number, number] | readonly ['L', number, number] | readonly ['C', number, number, number, number, number, number] | readonly ['Z'];

/** The parts of a picture a reader can hide on their own (a PDF layer each), with their names: fixed text, never the model's. */
export const VECTOR_LAYERS = { auto: 'Automatic connections' } as const;
export type VectorLayer = keyof typeof VECTOR_LAYERS;

/** How a shape or text is painted. An opacity is 0–1 and already includes the opacity of the element and its groups. */
export interface VectorPaint {
  /** fill colour, null for none */
  readonly fill: Rgb | null;
  readonly fillOpacity: number;
  /** stroke colour, null for none */
  readonly stroke: Rgb | null;
  readonly strokeOpacity: number;
  /** stroke width in picture units (scaled by the transform) */
  readonly strokeWidth: number;
  /** the layer it is on (absent: always shown) */
  readonly layer?: VectorLayer;
}

/** A filled and/or stroked path. */
export interface VectorShape extends VectorPaint {
  readonly kind: 'shape';
  readonly ops: ReadonlyArray<PathOp>;
  /** the even-odd fill rule (else nonzero) */
  readonly evenOdd: boolean;
  /** dash lengths in picture units, [] for a solid line */
  readonly dash: ReadonlyArray<number>;
  readonly cap: 'butt' | 'round' | 'square';
  readonly join: 'miter' | 'round' | 'bevel';
}

/** One line of text. */
export interface VectorText extends VectorPaint {
  readonly kind: 'text';
  /** the anchor point: the baseline at the start, middle or end of the text, as `anchor` says */
  readonly x: number;
  readonly y: number;
  /** untrusted text as written (the model's labels): a writer marks and escapes it as any text */
  readonly text: string;
  /** font size in picture units */
  readonly size: number;
  readonly bold: boolean;
  readonly italic: boolean;
  /** a monospaced font was asked for */
  readonly mono: boolean;
  readonly anchor: 'start' | 'middle' | 'end';
  /** the stroke is painted under the fill (paint-order: stroke), a halo behind a label */
  readonly strokeFirst: boolean;
  /** rotation in degrees, clockwise as in SVG (0 for most text) */
  readonly angle: number;
}

export type VectorItem = VectorShape | VectorText;

/** A whole picture, painted in order (later items on top). */
export interface VectorPicture {
  /** size in picture units */
  readonly width: number;
  readonly height: number;
  readonly items: ReadonlyArray<VectorItem>;
  /** what was left out, in words, sorted and each once (e.g. "a glow (filter)", "an image") */
  readonly omitted: ReadonlyArray<string>;
}
