/**
 * The layout status of the Auto-arrange group (which option a view shows),
 * as the UI decides it without blocking on a large view: DOM-free, so its
 * termination can be tested in node (test/layout-status-cost.test.mjs).
 *
 *   viewLayoutStatus  one view's status: a view of at most SYNC_STATUS_NODES
 *                     nodes settled at once, a larger one as far as it is
 *                     known ('pending' while a strategy's result is
 *                     missing); `exact` computes what is missing, so the
 *                     answer is never pending.
 *   LayoutStatusTimer settles the view on screen LAYOUT_STATUS_DELAY ms
 *                     after it was asked to, once: a request made while its
 *                     own run is in progress (the update it shows) is not
 *                     taken, so it can never re-arm itself — every run ends
 *                     the pending state for good.
 */
import type { ModelDoc } from '../editor/document';
import type { Session, View } from '../diagram/session';
import type { ArrangeStrategy } from '../layout/strategies';

/** A view of at most this many nodes has its layout status computed at once. */
export const SYNC_STATUS_NODES = 40;
/** How long after a large view became pending its status is computed. */
export const LAYOUT_STATUS_DELAY = 400;

export interface ViewStatus {
  status: 'auto' | 'manual' | 'edited' | 'pending';
  matches: ArrangeStrategy[];
  /** the strategies shown are not decided yet */
  pending: boolean;
}

/**
 * A view's layout status (document, or the session for a filtered view —
 * each view by its own filter). `exact`: compute whatever is missing first,
 * so the result is never pending.
 */
export function viewLayoutStatus(d: ModelDoc, s: Session, v: View, exact: boolean): ViewStatus {
  if (s.isFiltered(v)) {
    if (exact || s.filteredViewSize(v) <= SYNC_STATUS_NODES) s.settleFiltered(v);
    const k = s.filteredArrangedWithKnown(v);
    if (!exact || !k.unknown.length) return { status: s.filteredStatusKnown(v), matches: k.matches, pending: k.unknown.length > 0 };
    // (still unknown after settling: decided from what is known — a strategy not computed is no match)
    return { status: k.matches.length ? 'auto' : 'manual', matches: k.matches, pending: false };
  }
  if (exact || d.viewSize(v) <= SYNC_STATUS_NODES) d.settleLayoutStatus(v);
  const k = d.arrangedWithKnown(v);
  const status = d.layoutStatusKnown(v);
  if (!exact || !k.unknown.length) return { status, matches: k.matches, pending: k.unknown.length > 0 };
  return { status: k.matches.length ? 'auto' : status === 'pending' ? 'manual' : status, matches: k.matches, pending: false };
}

/** The timers a LayoutStatusTimer uses (the window's; tests pass their own). */
export interface Timers {
  set: (fn: () => void, ms: number) => unknown;
  clear: (t: unknown) => void;
}

/** One settling of the view on screen, LAYOUT_STATUS_DELAY ms after it was requested; never re-armed by its own run. */
export class LayoutStatusTimer {
  private timer: unknown = null;
  private running = false;
  /** how many runs it has made (the tests read it) */
  runs = 0;

  constructor(
    private run: () => void,
    private timers: Timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) },
    private delay = LAYOUT_STATUS_DELAY,
  ) {}

  /** Ask for a settling (one is armed at most; none from inside its own run). */
  request(): void {
    if (this.timer !== null || this.running) return;
    this.timer = this.timers.set(() => {
      this.timer = null;
      this.running = true;
      this.runs++;
      try {
        this.run();
      } finally {
        this.running = false;
      }
    }, this.delay);
  }

  /** Is a settling armed? */
  get armed(): boolean {
    return this.timer !== null;
  }

  /** Drop an armed settling (a model closed: nothing to settle). */
  cancel(): void {
    if (this.timer !== null) this.timers.clear(this.timer);
    this.timer = null;
  }
}
