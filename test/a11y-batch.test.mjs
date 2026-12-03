// Accessibility batch: the dialog's first focus, the toast's duration and pause, the simulation clock kept
// out of live regions, and the on-page shortcut card. The logic runs here in node; how it looks and behaves
// in a page is checked in the browser self-test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { root, load } from './helpers.mjs';

const D = load('ui/dialogs.js');
const html = readFileSync(join(root, 'src', 'index.html'), 'utf8');
const help = readFileSync(join(root, 'src', 'ui', 'help.ts'), 'utf8');

test('a dialog opens with the focus on its primary button, but never on a dangerous one: Cancel (or the dialog) has it', () => {
  const b = (label, value, kind) => ({ label, value, kind });
  assert.equal(D.initialFocusValue([b('Cancel', 'cancel'), b('Save', 'save', 'primary')]), 'save');
  assert.equal(D.initialFocusValue([b('Cancel', 'cancel'), b('Delete', 'go', 'danger')]), 'cancel');
  assert.equal(D.initialFocusValue([b('Keep', 'cancel'), b('Remove', 'x', 'danger'), b('Other', 'y')]), 'cancel');
  assert.equal(D.initialFocusValue([b('Delete', 'go', 'danger')]), null, 'no Cancel: the dialog itself');
  assert.equal(D.initialFocusValue([b('Close', 'close')]), null, 'nothing highlighted');
  assert.equal(D.initialFocusValue([b('Go', 'go', 'primary'), b('Delete', 'del', 'danger')]), 'go');
  assert.equal(D.initialFocusValue([b('Delete', 'del', 'danger'), b('Go', 'go', 'primary')]), 'go', 'a primary button anywhere keeps it');
});

test('the toast stays 3.5 s for a few words and longer for a sentence, at most 15 s', () => {
  assert.equal(D.toastDuration('Saved.'), 3500);
  const sentence = 'That evidence belongs to an earlier simulation (a later one numbers its records anew): it is not available.';
  assert.ok(D.toastDuration(sentence) >= 7000, String(D.toastDuration(sentence)));
  assert.ok(D.toastDuration(sentence) > D.toastDuration('Saved as “a.yaml”.'));
  assert.equal(D.toastDuration('x'.repeat(5000)), 15000);
});

/** A document with just a #toast, a clock that fires its timers when told, and events. */
function fakeDoc() {
  const timers = new Map();
  let next = 1;
  const listeners = {};
  const toast = {
    hidden: true,
    textContent: '',
    addEventListener: (t, f) => ((listeners[t] = listeners[t] || []).push(f)),
  };
  const win = {
    setTimeout: (f, ms) => { timers.set(next, { f, ms }); return next++; },
    clearTimeout: (id) => timers.delete(id),
  };
  const doc = { getElementById: () => toast, defaultView: win };
  const fire = (t) => (listeners[t] || []).forEach((f) => f());
  const pending = () => [...timers.values()];
  const expire = () => { const all = pending(); timers.clear(); all.forEach((t) => t.f()); };
  return { doc, toast, fire, pending, expire };
}

test('the toast hides after its time, and waits while the pointer is over it or the focus is in it', () => {
  const t = fakeDoc();
  const msg = 'The browser did not allow copying to the clipboard here; use Save CSV instead.';
  D.showToast(t.doc, msg);
  assert.equal(t.toast.hidden, false);
  assert.equal(t.pending().length, 1);
  assert.equal(t.pending()[0].ms, D.toastDuration(msg));
  t.fire('mouseenter');
  assert.equal(t.pending().length, 0, 'the pointer keeps it');
  t.fire('focusin');
  t.fire('mouseleave');
  assert.equal(t.pending().length, 0, 'the focus still keeps it');
  t.fire('focusout');
  assert.equal(t.pending().length, 1, 'both gone: a short grace time');
  assert.ok(t.pending()[0].ms >= 2000);
  t.expire();
  assert.equal(t.toast.hidden, true);
  // a new message under the pointer waits too
  t.fire('mouseenter');
  D.showToast(t.doc, 'Next.');
  assert.equal(t.toast.hidden, false);
  assert.equal(t.pending().length, 0);
});

test('the simulation clock is in no live region: the banner text is plain, the status bar marker is hidden from assistive technology, the end is said once', () => {
  assert.match(html, /<span id="sim-text" class="mb-text"><\/span>/);
  assert.match(html, /<span id="sim-ended-live" class="sr-only" role="status"><\/span>/);
  const app = readFileSync(join(root, 'src', 'ui', 'app.ts'), 'utf8');
  assert.match(app, /class: 'sim-marker-text', 'aria-hidden': 'true'/);
  assert.match(app, /'Simulation stopped\.'/);
});

test('the status bar is no live region (it is rebuilt on every change); what really changes is said once, in its own status element', () => {
  assert.match(html, /<footer id="status"><\/footer>/);
  assert.doesNotMatch(/<footer[^>]*>/.exec(html)[0], /aria-live|role=/);
  assert.match(html, /<span id="status-live" class="sr-only" role="status"><\/span>/);
  const app = readFileSync(join(root, 'src', 'ui', 'app.ts'), 'utf8');
  // said: a model opened or closed, a new error count; set only when the text differs
  assert.match(app, /private announceStatus\(\): void \{/);
  assert.match(app, /if \(say && live\.textContent !== say\) live\.textContent = say;/);
});

test('the on-page Mouse & keyboard card lists Ctrl+K, / and F6, as the Help shortcut table does', () => {
  const card = /<h4 id="keys-keyboard">Keyboard<\/h4>([\s\S]*?)<\/dl>/.exec(html)[1];
  for (const k of ['/', 'Ctrl+K', 'F6']) {
    assert.ok(card.includes(`<kbd>${k}</kbd>`), `the card lists ${k}`);
    assert.ok(help.includes(`['${k}`), `Help lists ${k}`);
  }
});
