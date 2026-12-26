/** Modal dialog and toast. Content is built from text nodes and elements only. */
import { el } from './dom';
import { openHelpOver } from './help-over';

export interface DialogOpts {
  title: string;
  body: Array<Node | string>;
  buttons: Array<{ label: string; value: string; kind?: 'primary' | 'danger' }>;
  /** called once the dialog is built and shown (e.g. to keep a button in step with what is typed) */
  ready?: (dialog: HTMLElement) => void;
  /** a class for the dialog element while it shows this content (e.g. its size) */
  className?: string;
  /** a × button in the title row that closes the dialog like Esc ("cancel") */
  closeButton?: boolean;
  /** the element (a selector inside the body) that gets the focus instead of the primary button */
  focus?: string;
  /** asked when Esc is pressed: false keeps the dialog open (a dialog with a draft asks first, or closes an inner panel) */
  confirmCancel?: () => boolean;
  /** the manual chapter (its id) of this dialog: a "Help" button in the title row opens it over the dialog */
  help?: string;
}

/** The event an element of a dialog's body dispatches to close the dialog with a value (see closeDialogWith). */
const DONE_EVENT = 'netatlas-dialog-done';

/** Close the open dialog from inside its body: showDialog resolves with `value`. */
export function closeDialogWith(from: Element, value: string): void {
  const Ev = (from.ownerDocument.defaultView as Window & typeof globalThis).CustomEvent;
  from.dispatchEvent(new Ev(DONE_EVENT, { bubbles: true, detail: value }));
}

/**
 * Which button of a dialog gets the focus when it opens, as the `data-value` of that button: the first
 * .primary one. A dialog whose only highlighted button is .danger never puts the focus on it (a stray
 * Enter or Space would confirm the deletion): Cancel has it instead; `null` when no button should (the
 * dialog itself then does).
 */
export function initialFocusValue(buttons: DialogOpts['buttons']): string | null {
  const primary = buttons.find((b) => b.kind === 'primary');
  if (primary) return primary.value;
  if (!buttons.some((b) => b.kind === 'danger')) return null;
  const cancel = buttons.find((b) => b.value === 'cancel');
  return cancel ? cancel.value : null;
}

/**
 * Show the page's <dialog id="modal"> and resolve with the value of the
 * clicked button ("cancel" on Esc), or the value its body closes it with
 * (closeDialogWith). The primary button, or the first input, gets the focus.
 */
export function showDialog(doc: Document, opts: DialogOpts): Promise<string> {
  const dlg = doc.getElementById('modal') as HTMLDialogElement;
  while (dlg.firstChild) dlg.removeChild(dlg.firstChild);
  dlg.className = opts.className || '';
  dlg.setAttribute('aria-labelledby', 'modal-title');
  const form = el(doc, 'div', { class: 'modal-inner' });
  const title = el(doc, 'h2', { id: 'modal-title', tabindex: '-1' }, [opts.title]);
  const closeX = opts.closeButton ? el(doc, 'button', { type: 'button', class: 'modal-x', 'aria-label': 'Close', title: 'Close (Esc)' }, ['×']) : null;
  const helpBtn = opts.help ? el(doc, 'button', { type: 'button', class: 'modal-help mini', 'aria-haspopup': 'dialog', title: 'Open the manual at this dialog’s chapter; the dialog stays as it is' }, ['Help']) : null;
  if (helpBtn) helpBtn.addEventListener('click', () => void openHelpOver(doc, opts.help as string));
  form.appendChild(closeX || helpBtn ? el(doc, 'div', { class: 'modal-head' }, [title].concat(helpBtn ? [helpBtn] : [], closeX ? [closeX] : [])) : title);
  const bodyEl = el(doc, 'div', { class: 'modal-body' });
  for (const b of opts.body) bodyEl.appendChild(typeof b === 'string' ? doc.createTextNode(b) : b);
  form.appendChild(bodyEl);
  const btns = el(doc, 'div', { class: 'modal-btns' });
  form.appendChild(btns);
  dlg.appendChild(form);
  return new Promise((resolve) => {
    const done = (v: string): void => {
      dlg.removeEventListener('cancel', onCancel);
      dlg.removeEventListener(DONE_EVENT, onDone);
      if (dlg.open) dlg.close();
      resolve(v);
    };
    const onCancel = (e: Event): void => {
      e.preventDefault();
      if (opts.confirmCancel && !opts.confirmCancel()) return;
      done('cancel');
    };
    const onDone = (e: Event): void => done(String((e as CustomEvent).detail));
    dlg.addEventListener('cancel', onCancel);
    dlg.addEventListener(DONE_EVENT, onDone);
    if (closeX) closeX.addEventListener('click', () => done('cancel'));
    for (const b of opts.buttons) {
      const btn = el(doc, 'button', { type: 'button', class: b.kind || '', 'data-value': b.value }, [b.label]);
      btn.addEventListener('click', () => done(b.value));
      btns.appendChild(btn);
    }
    if (typeof dlg.showModal === 'function') dlg.showModal();
    else dlg.setAttribute('open', '');
    if (opts.ready) opts.ready(dlg);
    const want = initialFocusValue(opts.buttons);
    const marked = opts.buttons.some((b) => b.kind === 'primary' || b.kind === 'danger');
    const primary = want === null ? null : (Array.prototype.find.call(btns.children, (c: Element) => c.getAttribute('data-value') === want) as HTMLElement | undefined) || null;
    const target = opts.focus ? (bodyEl.querySelector(opts.focus) as HTMLElement | null) : null;
    if (target) target.focus();
    else if (marked && !bodyEl.querySelector('input')) (primary || title).focus();
    else {
      const inp = bodyEl.querySelector('input') as HTMLInputElement | null;
      if (inp) {
        inp.focus();
        inp.select();
      }
    }
  });
}

let toastTimer = 0;

/** How long a toast stays, in ms: 3.5 s for a few words, longer for a sentence (60 ms a character, at most 15 s). */
export function toastDuration(msg: string): number {
  return Math.min(15000, Math.max(3500, 1500 + 60 * msg.length));
}

/** How long a toast stays after the pointer or the focus leaves it, in ms. */
const TOAST_GRACE = 2500;

/** Elements whose hover and focus keep their toast: the pointer or the focus is in them. */
const toastHeld = new WeakMap<HTMLElement, { pointer: boolean; focus: boolean }>();

/**
 * Show a short message in the page's #toast element. It stays for toastDuration(msg), and as long as the
 * pointer is over it or the focus is in it (then TOAST_GRACE more).
 */
export function showToast(doc: Document, msg: string): void {
  const t = doc.getElementById('toast') as HTMLElement;
  t.textContent = msg;
  t.hidden = false;
  const win = doc.defaultView;
  if (!win) return;
  let held = toastHeld.get(t);
  const start = (ms: number): void => {
    win.clearTimeout(toastTimer);
    toastTimer = win.setTimeout(() => {
      t.hidden = true;
    }, ms);
  };
  if (!held) {
    const h = { pointer: false, focus: false };
    held = h;
    toastHeld.set(t, h);
    const hold = (kind: 'pointer' | 'focus', on: boolean): void => {
      h[kind] = on;
      if (h.pointer || h.focus) win.clearTimeout(toastTimer);
      else if (!t.hidden) start(TOAST_GRACE);
    };
    t.addEventListener('mouseenter', () => hold('pointer', true));
    t.addEventListener('mouseleave', () => hold('pointer', false));
    t.addEventListener('focusin', () => hold('focus', true));
    t.addEventListener('focusout', () => hold('focus', false));
  }
  // a new message while the pointer is on the toast: it stays until the pointer leaves
  if (!held.pointer && !held.focus) start(toastDuration(msg));
}
