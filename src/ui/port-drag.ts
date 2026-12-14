/**
 * Dragging a port to another edge of its device (the Physical view: four
 * edges) or to the other side of its box (the Logical view: left or right).
 * This module holds the geometry and the highlight drawn while dragging;
 * the pointer handling and the write to the model are in app.ts.
 */
import { LogicalSide, SIDES, Side } from '../model/port-sides';

export interface BoxRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** What is being dragged: the port's interface (null: a cable end without one) on a device. */
export interface PortGrab {
  device: string;
  iface: string | null;
  view: 'physical' | 'logical';
  box: BoxRect;
  /** the port's centre when it was pressed, in world coordinates */
  from: { x: number; y: number };
  /** the edge of the box the port was drawn on */
  start: Side;
}

/** The edge of a box nearest a point; a tie goes right, left, bottom, top (as the layout's). */
export function nearestEdge(box: BoxRect, p: { x: number; y: number }): Side {
  const d: Array<[Side, number]> = [
    ['right', Math.abs(p.x - (box.x + box.w))],
    ['left', Math.abs(p.x - box.x)],
    ['bottom', Math.abs(p.y - (box.y + box.h))],
    ['top', Math.abs(p.y - box.y)],
  ];
  let best = d[0];
  for (const x of d) if (x[1] < best[1] - 1e-9) best = x;
  return best[0];
}

/** The half of a box a point is in. */
export function logicalSideAt(box: BoxRect, p: { x: number; y: number }): LogicalSide {
  return p.x < box.x + box.w / 2 ? 'left' : 'right';
}

const NS = 'http://www.w3.org/2000/svg';
const EDGE = 8;

/** The strips along the edges that a port may be dropped on; the nearest is marked. Lives in the viewport while dragging. */
export class PortDropMarks {
  private g: SVGGElement | null = null;
  private strips = new Map<string, SVGRectElement>();

  constructor(private readonly viewport: Element) {}

  show(g: PortGrab, at: { x: number; y: number }): void {
    const b = g.box;
    const sides: string[] = g.view === 'physical' ? SIDES.slice() : ['left', 'right'];
    if (!this.g) {
      const grp = this.viewport.ownerDocument.createElementNS(NS, 'g');
      grp.setAttribute('class', 'port-drop');
      grp.setAttribute('aria-hidden', 'true');
      grp.setAttribute('id', 'port-drop');
      for (const s of sides) {
        const r = this.viewport.ownerDocument.createElementNS(NS, 'rect');
        r.setAttribute('data-side', s);
        r.setAttribute('rx', '3');
        const horizontal = s === 'top' || s === 'bottom';
        r.setAttribute('x', String(s === 'left' ? b.x - EDGE / 2 : s === 'right' ? b.x + b.w - EDGE / 2 : b.x));
        r.setAttribute('y', String(s === 'top' ? b.y - EDGE / 2 : s === 'bottom' ? b.y + b.h - EDGE / 2 : b.y));
        r.setAttribute('width', String(horizontal ? b.w : EDGE));
        r.setAttribute('height', String(horizontal ? EDGE : b.h));
        grp.appendChild(r);
        this.strips.set(s, r);
      }
      this.viewport.appendChild(grp);
      this.g = grp;
    }
    const near = g.view === 'physical' ? nearestEdge(b, at) : logicalSideAt(b, at);
    this.strips.forEach((r, s) => r.setAttribute('class', s === near ? 'near' : ''));
  }

  hide(): void {
    if (this.g) this.g.remove();
    this.g = null;
    this.strips.clear();
  }

  get active(): boolean {
    return this.g !== null;
  }
}
