/**
 * The dialog of "Export device configuration…": what the file will not carry
 * (reported), and what blocks it (no file is made while anything does). Text
 * only: every value is a text node.
 */
import type { DcFinding, DeviceConfigResult } from '../analysis/device-config';
import type { DialogOpts } from './dialogs';
import { el } from './dom';

function list(doc: Document, id: string, items: DcFinding[]): HTMLElement {
  return el(doc, 'ul', { id, class: 'dc-list' }, items.map((f) => el(doc, 'li', {}, [el(doc, 'code', {}, [f.what]), ': ' + f.why])));
}

/** The dialog for one result: a Download button only when nothing blocks. */
export function deviceConfigDialog(doc: Document, res: DeviceConfigResult, fileName: string): DialogOpts {
  const body: Array<Node | string> = [];
  if (res.blockers.length) {
    body.push(el(doc, 'p', { id: 'dc-blocked', role: 'alert' }, [`${res.device} cannot be exported yet: leaving out what follows could change what the device allows. Fix it in the model, then export again.`]));
    body.push(el(doc, 'h3', {}, [`Blocking (${res.blockers.length})`]), list(doc, 'dc-blockers', res.blockers));
  } else body.push(el(doc, 'p', { id: 'dc-ready' }, [`The configuration of ${res.device} is ready: only what the model states, no defaults, no secrets, no labels or free-form attributes. File: ${fileName}`]));
  if (res.notRepresented.length) {
    body.push(el(doc, 'h3', {}, [`Not in the file (${res.notRepresented.length})`]), list(doc, 'dc-not', res.notRepresented));
    body.push(el(doc, 'p', { class: 'help small' }, ['The same list is written into the file under not_represented.']));
  }
  const buttons: DialogOpts['buttons'] = [{ label: 'Close', value: 'cancel' }];
  if (!res.blockers.length) buttons.push({ label: 'Download', value: 'download', kind: 'primary' });
  return { title: `Export device configuration: ${res.device}`, body, buttons, className: 'dc-dialog' };
}
