// Self-test section "form-issues" (src/app/selftest.ts runs it; "#selftest=form-issues" runs it alone).
// The Edit tab shows each problem of an object once (FORM-4): at its field, counted in the summary of the folded
// section or card it is in, or (no field shows it) in the list under the header. The header counts them all.
import type { ModelDoc } from '../../editor/document';
import { ENTITY_KINDS, type EntityKind } from '../../editor/document';
import { type SelfTestContext, tick } from './context';

/** Invalid edits, each applied to the first place of an example that has it (an edit that finds nothing is skipped). */
const EDITS: Array<[RegExp, string]> = [
  [/(\d+\.\d+\.\d+\.\d+)\/24\b/, '$1/33'],
  [/\bvlan: \d+/, 'vlan: 5000'],
  [/\btype: router\b/, 'type: routr'],
  [/\btype: switch\b/, 'type: swich'],
  [/(\n    b: )[\w-]+:/, '$1no-such-device:'],
  [/(\ndevices:\n  - )id:/, '$1bogus_key: 1\n    id:'],
];

export async function formIssues(ctx: SelfTestContext): Promise<void> {
  const { app, doc, q, check, exampleNamed } = ctx;
  const side = q('#side-body') as HTMLElement;
  app.showTab('edit');
  /** the outermost folded section or card an element is in */
  const outerFold = (el: Element): HTMLDetailsElement | null => {
    let out: HTMLDetailsElement | null = null;
    for (let d = el.parentElement && el.parentElement.closest('details'); d; d = d.parentElement && d.parentElement.closest('details')) if (!(d as HTMLDetailsElement).open) out = d as HTMLDetailsElement;
    return out;
  };
  const badgeOf = (d: HTMLDetailsElement): HTMLElement | null => {
    const s = d.firstElementChild;
    return s && s.tagName === 'SUMMARY' ? (s.querySelector(':scope > .ol-badge') as HTMLElement | null) : null;
  };
  /** select an object as its entry in the Objects list does */
  const select = (kind: EntityKind, index: number): void => {
    app.editor.setFolded([]);
    const b = q(`#outline [data-act="select"][data-kind="${kind}"][data-index="${index}"]`);
    if (b) b.click();
    else bad.push(`no entry for ${kind} #${index} in the Objects list`);
  };
  const bad: string[] = [];
  const seen: string[] = [];
  let folded = 0;
  let boxed = 0;
  let atField = 0;
  /** an object whose form has a folded card or section with a problem (for the jump below) */
  let foldRef = '';
  let foldModel: [string, string] = ['', ''];
  /** the form of the selected object: is each of its issues shown exactly once? */
  const inspect = (what: string, expected: string[]): void => {
    const shown: string[] = [];
    for (const m of Array.prototype.slice.call(side.querySelectorAll('[data-shown-issue]')) as HTMLElement[]) {
      const d = outerFold(m);
      if (!d) {
        atField++;
        shown.push(m.textContent || '');
      } else if (badgeOf(d)) {
        folded++;
        shown.push(m.textContent || '');
      } else bad.push(`${what}: "${m.textContent}" is in a folded section without a count`);
    }
    for (const li of Array.prototype.slice.call(side.querySelectorAll('.issue-list li .msg')) as HTMLElement[]) {
      boxed++;
      shown.push(li.textContent || '');
    }
    const a = expected.slice().sort().join('\n');
    const b = shown.slice().sort().join('\n');
    if (a !== b) bad.push(`${what}: expected [${expected.join(' | ')}], shown [${shown.join(' | ')}]`);
    const st = side.querySelector('.insp-head .ih-status');
    const total = ((st && st.textContent) || '').match(/\d+/g);
    const n = total ? total.map(Number).reduce((x, y) => x + y, 0) : 0;
    if (n !== expected.length) bad.push(`${what}: the header counts ${n}, the object has ${expected.length}`);
    seen.push(...expected);
  };
  const models = ['enterprise-wan.yaml', 'virtualization.yaml', 'campus-services.yaml', 'vlan-ports.yaml', 'consistency-checks.yaml'];
  for (const name of models) {
    const ex = exampleNamed(name);
    if (!ex) {
      bad.push('no example ' + name);
      continue;
    }
    let text = ex.text;
    for (const [re, to] of EDITS) text = text.replace(re, to);
    // a model-level problem too: a key the format does not have
    app.loadText(text + '\nbogus_top: 1\n', name, 'file');
    await tick();
    const md = app.mdoc as ModelDoc;
    // the model settings: the issues that belong to no object
    app.editor.sel = { kind: 'document', index: 0 };
    app.showTab('edit');
    await tick();
    inspect(name + ' model settings', md.errors.concat(md.warnings).filter((i) => !md.issueEntity(i)).map((i) => i.message));
    for (const kind of ENTITY_KINDS) {
      for (const ent of md.entities(kind)) {
        const iss = md.issuesAt(md.entityPath(kind, ent.index));
        if (!iss.length || !ent.id) continue;
        // (as from the Objects list: an object with a broken reference may not be in the diagram)
        select(kind, ent.index);
        await tick();
        inspect(`${name} ${kind}:${ent.id}`, iss.map((i) => i.message));
        if (!foldRef && side.querySelector('details:not([open]) > summary > .ol-badge[data-act="issue-jump"]')) {
          foldRef = kind + '#' + ent.index;
          foldModel = [text + '\nbogus_top: 1\n', name];
        }
      }
    }
  }
  check(
    'the Edit tab shows each problem of an object once: at its field, counted in a folded section, or in the list under the header (which lists only those no field shows); the header counts them all',
    seen.length > 20 && atField > 0 && folded > 0 && boxed > 0 && bad.length === 0,
    `${seen.length} issues (${atField} at a field, ${folded} folded, ${boxed} listed); ${bad.slice(0, 4).join(' || ')}`,
  );

  // a folded card's count leads to its first issue: the card opens and the field's control has the focus
  if (foldRef) {
    const [k, i] = foldRef.split('#');
    app.loadText(foldModel[0], foldModel[1], 'file');
    await tick();
    select(k as EntityKind, Number(i));
    await tick();
  }
  const badge = (Array.prototype.slice.call(side.querySelectorAll('details:not([open]) > summary > .ol-badge[data-act="issue-jump"]')) as HTMLElement[])[0];
  let jumped = false;
  let detail = 'no folded count found';
  if (badge) {
    const det = badge.closest('details') as HTMLDetailsElement;
    const msg = det.querySelector('[data-shown-issue]') as HTMLElement;
    badge.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
    await tick();
    const a = doc.activeElement as HTMLElement | null;
    const field = msg.closest('.field, .card, .fgroup');
    jumped = det.open && !outerFold(msg) && !!a && !!field && field.contains(a) && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName);
    detail = `${foldRef}: ${det.open} ${a ? a.tagName + '[' + (a.getAttribute('data-p') || '') + ']' : 'nothing'} focused for "${msg.textContent}"`;
  }
  check('a click on a folded section\'s problem count opens it and focuses the field of its first problem', jumped, detail);
}
