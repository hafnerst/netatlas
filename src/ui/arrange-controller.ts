/**
 * Auto-arrange in the toolbar (extracted from App, as the workspace
 * controllers were): the three options' state and the layout status of the
 * view on screen, derived from the positions themselves and settled once
 * for a large view (ui/layout-status.ts), why an option can't run, and
 * running one (the document's arrangement, or a filtered view's temporary
 * one in the session), with its confirmation before manual positions are
 * replaced.
 *
 * The host is App: the model and its document, the dialogs and toasts, the
 * edit cycle, and drawing the diagram again.
 */
import type { Session, View } from '../diagram/session';
import type { ModelDoc } from '../editor/document';
import { ArrangeStrategy, STRATEGIES, STRATEGY_LABEL, STRATEGY_ROUTING } from '../layout/strategies';
import type { DialogOpts } from './dialogs';
import { el } from './dom';
import { LayoutStatusTimer, ViewStatus, viewLayoutStatus } from './layout-status';

/** What the controller needs of the app. */
export interface ArrangeHost {
  doc: Document;
  session(): Session | null;
  mdoc(): ModelDoc | null;
  dialog(opts: DialogOpts): Promise<string>;
  toast(msg: string): void;
  /** after an edit of the model: the panels, the history, the note */
  afterEdit(note?: string): void;
  render(): void;
  fit(): void;
  updateChrome(): void;
}

export class ArrangeController {
  constructor(private host: ArrangeHost) {}

  private $(id: string): HTMLElement {
    const e = this.host.doc.getElementById(id);
    if (!e) throw new Error('missing element #' + id);
    return e;
  }

  /**
   * The Auto-arrange buttons (Default, Compact, Structured) and the layout
   * status of the shown view. The strategy whose result the view shows is
   * marked as selected (aria-pressed) and disabled: there is nothing to do.
   * A strategy that gives exactly the same positions for this model is
   * disabled too and says so, instead of pretending to differ. When no
   * strategy matches (positions moved by hand, or edits since arranging),
   * all three are available. Always derived from the positions themselves
   * (document, or the session for a filtered view), never from the last
   * button pressed, so it is right after undo, reload and manual moves.
   *
   * It never computes an auto-arrangement of a large view on the way: a view
   * of at most SYNC_STATUS_NODES nodes is settled at once; a larger one
   * shows what is already known (the strategies' results are kept per
   * layout signature), and while that is not enough, a neutral pending
   * state: aria-busy on the group, every option available and none pressed,
   * data-strategy-<view> empty, and data-status-<view> "pending" unless the
   * status itself is known (a view without stored positions is "auto"),
   * until the view on screen is settled shortly afterwards (statusTimer:
   * ui/layout-status.ts). That settling shows the view on screen `exact`:
   * computed, never pending, so it never asks for another one — every
   * pending state ends after one settling. Running an option still decides
   * exactly (run, blocked).
   */
  updateStatus(exact = false): void {
    const d = this.host.mdoc();
    const s = this.host.session();
    const group = this.$('arrange-group');
    const desc = this.$('arrange-status');
    const buttons = STRATEGIES.map((st) => this.$('btn-arrange-' + st) as HTMLButtonElement);
    let pendingShown = false;
    let known: ViewStatus | null = null;
    for (const v of ['physical', 'logical'] as View[]) {
      // a filtered view has its own, temporary layout status
      if (d && s) {
        const k = viewLayoutStatus(d, s, v, exact && v === s.state.view);
        if (v === s.state.view) known = k;
        group.setAttribute('data-status-' + v, k.status);
        group.setAttribute('data-strategy-' + v, !k.pending && k.matches.length ? k.matches[0] : '');
        if (k.pending && v === s.state.view) pendingShown = true;
      } else {
        group.removeAttribute('data-status-' + v);
        group.removeAttribute('data-strategy-' + v);
      }
    }
    if (!d || !s) {
      group.removeAttribute('data-status');
      group.removeAttribute('data-view');
      group.removeAttribute('data-filtered');
      group.removeAttribute('aria-busy');
      this.statusTimer.cancel();
      for (const b of buttons) {
        b.disabled = true;
        b.removeAttribute('aria-disabled');
        b.setAttribute('aria-pressed', 'false');
        b.classList.remove('current', 'same');
        b.title = 'Open or create a model first';
      }
      desc.textContent = '';
      return;
    }
    const view = s.state.view;
    const filtered = s.isFiltered();
    known = known || viewLayoutStatus(d, s, view, exact);
    const status = known.status;
    group.setAttribute('data-status', status);
    group.setAttribute('data-view', view);
    if (filtered) group.setAttribute('data-filtered', 'true');
    else group.removeAttribute('data-filtered');
    if (pendingShown) {
      // not known yet: neutral (nothing pressed, every option available; running one decides exactly), never a guess
      group.setAttribute('aria-busy', 'true');
      STRATEGIES.forEach((st, i) => {
        const b = buttons[i];
        b.disabled = false;
        b.removeAttribute('aria-disabled');
        b.setAttribute('aria-pressed', 'false');
        b.classList.remove('current', 'same');
        b.title = `${STRATEGY_LABEL[st]}: ${STRATEGY_HELP[st]} (Checking whether the ${view} view already looks like this…)`;
      });
      const msg = `Checking how the ${filtered ? 'filtered ' : ''}${view} view is arranged…`;
      if (desc.textContent !== msg) desc.textContent = msg;
      group.title = msg;
      this.statusTimer.request();
      return;
    }
    group.removeAttribute('aria-busy');
    const matches = known.matches;
    const current = matches.length ? matches[0] : null;
    STRATEGIES.forEach((st, i) => {
      const b = buttons[i];
      const isCurrent = st === current;
      const same = !isCurrent && matches.indexOf(st) >= 0;
      // the option that is current is aria-disabled, not disabled: it stays reachable by keyboard, is announced as pressed, and does nothing
      b.disabled = same;
      if (isCurrent) b.setAttribute('aria-disabled', 'true');
      else b.removeAttribute('aria-disabled');
      b.setAttribute('aria-pressed', isCurrent ? 'true' : 'false');
      b.classList.toggle('current', isCurrent);
      b.classList.toggle('same', same);
      const what = STRATEGY_HELP[st];
      b.title = isCurrent
        ? `${STRATEGY_LABEL[st]}: the ${view} view is arranged this way.`
        : same
          ? `${STRATEGY_LABEL[st]}: gives exactly the same positions as ${STRATEGY_LABEL[current as ArrangeStrategy]} for this ${filtered ? 'filtered view' : 'model'}, so there is nothing to change.`
          : `${STRATEGY_LABEL[st]}: ${what} ${filtered ? 'Arranges the devices shown, temporarily; the saved layout is not changed.' : `Arranges the ${view} view; the other view is not changed.${st === 'default' ? ' (A)' : ''}`}`;
    });
    // after moves or edits, a view arranged with Structured keeps its right-angle lines: said, so it is no surprise
    const routed = s.routingFor(view) === 'orthogonal' ? ' Its lines keep the right angles of Structured.' : '';
    const msg = current
      ? `The ${filtered ? 'filtered ' : ''}${view} view is arranged with ${STRATEGY_LABEL[current]}${matches.length > 1 ? ` (${matches.slice(1).map((x) => STRATEGY_LABEL[x]).join(', ')} ${matches.length > 2 ? 'give' : 'gives'} the same positions)` : ''}.`
      : (filtered ? FILTERED_STATUS_MESSAGE.manual : LAYOUT_STATUS_MESSAGE[status as 'manual' | 'edited']) + routed;
    if (desc.textContent !== msg) desc.textContent = msg;
    group.title = msg;
  }

  /** Settles the view on screen once, shortly after it became pending (ui/layout-status.ts: never re-armed by its own run). */
  private statusTimer = new LayoutStatusTimer(() => this.updateStatus(true));

  /** Has the layout status of the view on screen been decided (no settling pending)? The self-test waits for it. */
  settled(): boolean {
    return !this.statusTimer.armed && this.$('arrange-group').getAttribute('aria-busy') !== 'true';
  }

  /** Why an Auto-arrange option can't run now ('' = it can). */
  blocked(strategy: ArrangeStrategy): string {
    const s = this.host.session();
    const d = this.host.mdoc();
    if (!s || !d) return 'Open or create a model first';
    const view = s.state.view;
    const matches = s.isFiltered() ? s.filteredArrangedWith(view) : d.arrangedWith(view);
    if (matches[0] === strategy) return `The ${view} view is arranged this way`;
    if (matches.indexOf(strategy) >= 0) return `The ${view} view already looks like ${STRATEGY_LABEL[strategy]}`;
    return '';
  }

  /**
   * Auto-arrange the view on screen with a strategy; the other view is never
   * touched. Positions that were set by hand are only replaced after a
   * confirmation that says what will change. A view that already shows this
   * strategy's layout is left alone (its button is disabled then).
   */
  async run(strategy: ArrangeStrategy = 'default'): Promise<void> {
    const d = this.host.mdoc();
    const s = this.host.session();
    if (!d || !s) return;
    const view = s.state.view;
    const how = strategy === 'default' ? '' : ` (${STRATEGY_LABEL[strategy]})`;
    // nothing to arrange: the button is disabled, and the A key does nothing either
    if ((s.isFiltered() ? s.filteredArrangedWith(view) : d.arrangedWith(view)).indexOf(strategy) >= 0) return;
    if (s.isFiltered()) {
      // only the devices shown, in this session only: the saved layout of the complete view is not changed
      const moved = s.arrangeFiltered(strategy);
      this.host.render();
      if (moved) this.host.fit();
      this.host.updateChrome();
      this.host.toast(moved ? `Auto-arranged the filtered ${view} view${how}: ${moved} object${moved > 1 ? 's' : ''} moved. Temporary; the saved layout is unchanged.` : `Arranged the filtered ${view} view${how}: nothing moved, ${STRATEGY_ROUTING[strategy] ? 'the lines now run at right angles' : 'the lines are routed as standard again'}. Temporary; the saved layout is unchanged.`);
      return;
    }
    const other: View = view === 'physical' ? 'logical' : 'physical';
    const impact = d.arrangeImpact(view, strategy);
    if (impact.manual.length) {
      const m = s.model;
      const name = (id: string): string => (m.index.devices.get(id) || m.index.networks.get(id) || { label: id }).label;
      const shown = impact.manual.slice(0, 6).map(name);
      const rest = impact.moved.length - impact.manual.length;
      const n = impact.manual.length;
      const a = await this.host.dialog({
        help: 'arrange', title: `Replace manual positions in the ${view} view?`,
        body: [
          el(this.host.doc, 'p', {}, [
            `${n} object${n > 1 ? 's were' : ' was'} positioned by hand in the ${view} view: ${shown.join(', ')}${n > shown.length ? ` and ${n - shown.length} more` : ''}. ` +
              `Auto-arrange moves ${n > 1 ? 'them' : 'it'} back to the calculated layout` +
              (rest > 0 ? `, together with ${rest} other object${rest > 1 ? 's' : ''} that no longer match${rest > 1 ? '' : 'es'} it.` : '.'),
          ]),
          el(this.host.doc, 'p', { class: 'muted' }, [`The ${other} view is not changed. You can undo this with Ctrl+Z.`]),
        ],
        buttons: [
          { label: 'Cancel', value: 'cancel' },
          { label: `Arrange ${view} view${how}`, value: 'arrange', kind: 'primary' },
        ],
      });
      if (a !== 'arrange') return;
      // the model or the view may have changed while the dialog was open
      if (this.host.mdoc() !== d || this.host.session() !== s || s.state.view !== view) return;
    }
    const routingBefore = d.routing(view);
    const res = d.arrange([view], strategy);
    const note = !res.changed
      ? 'Already arranged — nothing moved.'
      : res.moved === 0
        ? routingBefore !== STRATEGY_ROUTING[strategy]
          ? `Arranged the ${view} view${how}: nothing moved, ${STRATEGY_ROUTING[strategy] ? 'the lines now run at right angles' : 'the lines are routed as standard again'}. Undo with Ctrl+Z.`
          : 'Positions saved in the model; nothing moved.'
        : `Auto-arranged the ${view} view${how}: ${res.moved} object${res.moved > 1 ? 's' : ''} moved. Undo with Ctrl+Z.`;
    this.host.afterEdit(note);
    if (res.moved) this.host.fit();
  }
}

/** What the Auto-arrange group says about a filtered view that matches no strategy (its positions are temporary). */
const FILTERED_STATUS_MESSAGE: { [k in 'manual']: string } = {
  manual: 'This filtered view has temporarily moved positions. Each Auto-arrange option re-arranges the devices shown.',
};

/** What the Auto-arrange group says when the view on screen matches no strategy (text, never colour alone). */
const LAYOUT_STATUS_MESSAGE = {
  manual: 'This view has manually adjusted positions. Each Auto-arrange option replaces them after a confirmation.',
  edited: 'This view no longer matches an Auto-arrange option: the model was edited after it was arranged.',
};

/** What each strategy is for (hover text of its button; the trade-offs are in the README). */
const STRATEGY_HELP: { [s in ArrangeStrategy]: string } = {
  default: 'the balanced standard layout: tiers and groups by cabling (physical), evenly spaced relations (logical); lines run straight or bend around boxes.',
  compact: 'packed tight: rows of leaf devices folded, groups and parts packed side by side, less empty space; the smallest picture without overlaps.',
  structured: 'rows and columns: devices in tiers on a grid, aligned with what they connect to; lines only horizontal and vertical with right-angle bends.',
};
