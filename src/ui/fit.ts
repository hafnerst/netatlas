/**
 * Fit to screen: the largest zoom at which the whole picture is in view, and
 * where it goes. The zoom bar lies over the diagram's bottom left corner: a
 * box that would come to lie under it is moved out from below it, into the
 * room the picture leaves free, and only when that is not enough the picture
 * gets a little smaller. Pure.
 */
export interface FitRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface FitView {
  k: number;
  tx: number;
  ty: number;
}

/** The picture fills this much of the window's tighter side. */
const FILL = 0.96;
/** The zoom bar never costs more of the size than this: in a very small window it covers something rather than everything getting tiny. */
const LEAST = 0.85;
/** Kept free around the zoom bar (px). */
const AROUND = 6;

/**
 * The view that shows `b` (the picture's bounds, in its own units) in a window `w` × `h` px whose upper `top` px are
 * covered. `bar`: the zoom bar, in the window's pixels; `boxes`: what must not lie under it, in the picture's units.
 */
export function fitView(b: FitRect, w: number, h: number, top = 0, bar: FitRect | null = null, boxes: readonly FitRect[] = []): FitView {
  const high = Math.max(40, h - top);
  const largest = Math.max(0.05, Math.min(1.5, Math.min(w / Math.max(1, b.w), high / Math.max(1, b.h)) * FILL));
  const at = (k: number, right: number, up: number): FitView => ({ k, tx: w / 2 - (b.x + b.w / 2) * k + right, ty: top + high / 2 - (b.y + b.h / 2) * k - up });
  const centred = at(largest, 0, 0);
  if (!bar || !boxes.length) return centred;
  const clear = (v: FitView): boolean =>
    boxes.every((o) => {
      const x = o.x * v.k + v.tx;
      const y = o.y * v.k + v.ty;
      return x >= bar.x + bar.w + AROUND || x + o.w * v.k <= bar.x - AROUND || y >= bar.y + bar.h + AROUND || y + o.h * v.k <= bar.y - AROUND;
    });
  if (clear(centred)) return centred;
  for (let k = largest; k >= largest * LEAST && k >= 0.05; k *= 0.99) {
    // (the picture's bounds stay in the window: it moves by half of what is free at most)
    const right = Math.max(0, (w - b.w * k) / 2);
    const up = Math.max(0, (high - b.h * k) / 2);
    for (const part of [0, 0.25, 0.5, 0.75, 1]) {
      for (const v of [at(k, 0, up * part), at(k, right * part, 0), at(k, right * part, up * part)]) if (clear(v)) return v;
    }
  }
  return centred;
}
