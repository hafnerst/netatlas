/**
 * The manual opened over another dialog (the "Help" button in a dialog's title row). It is a second modal
 * <dialog id="help-over"> stacked above #modal: the dialog underneath is never closed, rebuilt or touched,
 * so what was typed in it, its scroll position and its pending answer stay as they were. Esc, × and Close
 * close only the manual, and the focus goes back to the Help button that opened it.
 */
import { el } from './dom';
import { manualBody } from './help';

/** Show the manual at `topic` over the open dialog; resolves when it is closed. */
export function openHelpOver(doc: Document, topic: string): Promise<void> {
  let dlg = doc.getElementById('help-over') as HTMLDialogElement | null;
  if (!dlg) {
    dlg = el(doc, 'dialog', { id: 'help-over', class: 'help-dialog help-manual', 'aria-labelledby': 'help-over-title' }) as HTMLDialogElement;
    doc.body.appendChild(dlg);
  }
  const d = dlg;
  while (d.firstChild) d.removeChild(d.firstChild);
  const from = doc.activeElement as HTMLElement | null;
  const title = el(doc, 'h2', { id: 'help-over-title', tabindex: '-1' }, ['NetAtlas User Manual']);
  const x = el(doc, 'button', { type: 'button', class: 'modal-x', 'aria-label': 'Close the manual', title: 'Close the manual (Esc)' }, ['×']);
  const close = el(doc, 'button', { type: 'button', class: 'primary', 'data-value': 'close' }, ['Close']);
  const body = el(doc, 'div', { class: 'modal-body' }, [manualBody(doc)]);
  d.appendChild(el(doc, 'div', { class: 'modal-inner' }, [el(doc, 'div', { class: 'modal-head' }, [title, x]), body, el(doc, 'div', { class: 'modal-btns' }, [close])]));
  return new Promise((resolve) => {
    const finish = (): void => {
      d.removeEventListener('close', finish);
      while (d.firstChild) d.removeChild(d.firstChild);
      if (from && doc.contains(from)) from.focus();
      resolve();
    };
    d.addEventListener('close', finish);
    x.addEventListener('click', () => d.close());
    close.addEventListener('click', () => d.close());
    if (typeof d.showModal === 'function') d.showModal();
    else d.setAttribute('open', '');
    const target = doc.getElementById('man-' + topic);
    const h = target ? (target.querySelector('h3') as HTMLElement | null) : null;
    if (target && h) {
      target.scrollIntoView({ block: 'start' });
      h.focus({ preventScroll: true });
    } else (body.querySelector('.manual') as HTMLElement).focus();
  });
}
