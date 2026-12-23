// Self-test section "notes-visible" (src/app/selftest.ts runs it; "#selftest=notes-visible" runs it alone).
import { type SelfTestContext, tick } from './context';

export async function notesVisible(ctx: SelfTestContext): Promise<void> {
  const { app, doc, check, q, click } = ctx;
  // ------------------------------------------------ notes (description) and attributes made visible
  const res = app.loadText(
    [
      'netatlas: 1',
      'devices:',
      '  - id: a',
      '    type: router',
      '    description: "Core router of the east wing.\\nSecond line, not in the hover text."',
      '    attrs: {serial: SN-99817, rack_unit: U12}',
      '    interfaces: [{id: e0, ip: 10.0.0.1/24}, {id: e1, description: Uplink to the ISP}]',
      '  - {id: b, type: router, interfaces: [{id: e0, ip: 10.0.0.2/24}]}',
      'links:',
      '  - {id: l1, a: "a:e0", b: "b:e0", description: "Patch panel 3, port 12"}',
      '',
    ].join('\n'),
    'notes-visible.yaml',
    'file',
  );
  const out = app.session ? 'loaded' : 'not loaded';
  check('the model of the test opens', !!app.session && app.session.model.devices.length === 2, out + ' ' + res.errors.map((e) => e.message).join('; '));
  app.setView('physical');
  await tick(30);
  const marks = (): string[] => Array.from(doc.querySelectorAll('#viewport .note-mark')).map((e) => e.getAttribute('data-note-of') || '');
  check('an object with a note has a pencil mark in the diagram: the device and the cable that have one, not the device without', marks().indexOf('device:a') >= 0 && marks().indexOf('link:l1') >= 0 && marks().indexOf('device:b') < 0, marks().join());
  // hover: the mark shows the whole note, the object the first line
  const box = q('#viewport .note-mark[data-note-of="device:a"] .note-box') as Element;
  const r = box.getBoundingClientRect();
  box.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, pointerId: 31, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
  const tip = q('#tooltip') as HTMLElement;
  check('hovering the mark shows the note in full', !tip.hidden && /Core router of the east wing\./.test(tip.textContent || '') && /Second line/.test(tip.textContent || ''), tip.textContent || '');
  const devBox = q('#viewport [data-ref="device:a"] .dev-box') as Element;
  const dr = devBox.getBoundingClientRect();
  devBox.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, pointerId: 31, clientX: dr.left + dr.width / 2, clientY: dr.top + dr.height / 2 }));
  check('hovering the device shows the first line of its note, not the second', /Core router of the east wing\./.test(tip.textContent || '') && !/Second line/.test(tip.textContent || ''), tip.textContent || '');
  // the pencil is screen only
  const svgText = app.exportSvg();
  check('no export has the mark: the SVG picture has no note mark and nothing of its element', !/note-mark|note-marks/.test(svgText) && /id="viewport"/.test(svgText));
  // a click selects the object and shows Details
  box.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 32, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
  box.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, button: 0, pointerId: 32, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
  await tick();
  check('a click on the pencil selects the object and opens its Details tab', app.session!.state.selected === 'device:a' && !!q('#tab-details') && !(q('#tab-details') as HTMLElement).hidden);
  // the Objects list
  app.showTab('edit');
  await tick();
  const rowOf = (ref: string): Element | null => q(`#outline .ol-item[data-ref="${ref}"]`);
  check('the Objects list marks the entry that has a note with a ✎ (and says so to a screen reader), the other has none', !!rowOf('device:a')!.querySelector('.ol-note') && /has a note/.test(rowOf('device:a')!.textContent || '') && !rowOf('device:b')!.querySelector('.ol-note'));
  // filters and Find: by the note and by an attribute value
  click('#find-btn');
  click('#btn-outline-filter');
  await tick();
  const f = q('#outline [data-t="outline-filter"]') as HTMLInputElement;
  const listed = (): string[] => Array.from(doc.querySelectorAll('#outline .ol-item[data-ref^="device:"]')).map((e) => e.getAttribute('data-ref') || '');
  f.value = 'east wing';
  f.dispatchEvent(new Event('input', { bubbles: true }));
  await tick();
  const byNote = listed();
  f.value = 'sn-99817';
  f.dispatchEvent(new Event('input', { bubbles: true }));
  await tick();
  const byAttr = listed();
  check('the Objects filter finds a device by a word of its note and by an attribute value', byNote.join() === 'device:a' && byAttr.join() === 'device:a', `${byNote.join()} / ${byAttr.join()}`);
  f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  await tick();
  const find = q('#search') as HTMLInputElement;
  app.openFind();
  find.value = 'rack_unit';
  find.dispatchEvent(new Event('input', { bubbles: true }));
  await tick();
  const hits = Array.from(doc.querySelectorAll('#search-results [data-goto]')).map((e) => e.getAttribute('data-goto'));
  check('Find searches attribute names and values and the notes of ports', hits.indexOf('device:a') >= 0, hits.join());
  find.value = 'uplink to the';
  find.dispatchEvent(new Event('input', { bubbles: true }));
  await tick();
  check('… and a port’s description', Array.from(doc.querySelectorAll('#search-results [data-goto]')).some((e) => e.getAttribute('data-goto') === 'iface:a:e1'));
  app.closeFind();
  // the device form: Notes right after Identity, open when there is a note; the attributes group is named Attributes, with its hint
  app.select('device:a');
  app.showTab('edit');
  await tick();
  const fold = q('#side-body [data-group="identity"] details[data-group="id-more"]') as HTMLDetailsElement | null;
  const note = (app.mdoc && app.mdoc.text(['devices', 0, 'description'])) || '';
  check('in the device form Notes belong to Identity (its “Hostname, group, notes, link” line), whose summary shows the note (the device has one)', !!fold && !!fold.querySelector('[data-group="notes"] textarea') && !!note && (fold.querySelector(':scope > summary')!.textContent || '').indexOf(note.split('\n')[0].slice(0, 20)) >= 0, fold ? fold.querySelector(':scope > summary')!.textContent || '' : 'no line');
  app.select('device:b');
  await tick();
  const foldB = q('#side-body [data-group="identity"] details[data-group="id-more"]') as HTMLDetailsElement | null;
  check('… and without one the line is folded and says no note', !!foldB && !foldB.open && !(foldB.querySelector('[data-group="notes"] textarea') as HTMLTextAreaElement).value);
  const more = q('#side-body [data-group="more"]');
  check('the form group is called Attributes and its hint says that an address is drawn on the diagram', !!more && /^Attributes/.test((more.querySelector('h4') as Element).textContent || '') && /drawn on the diagram/.test(more.textContent || ''), more ? (more.querySelector('h4') as Element).textContent || '' : 'none');
  // Kind name only with the kind Other
  app.loadText('netatlas: 1\ndevices:\n  - {id: c, type: server, kind: other, kind_label: Console server}\n  - {id: d, type: server, kind_label: Old name}\n', 'kind.yaml', 'file');
  await tick(10);
  app.select('device:c');
  app.showTab('edit');
  await tick();
  const withOther = !!q('#side-body [data-p$=\'"kind_label"]\']');
  app.select('device:d');
  await tick();
  check('Kind name is offered only for the kind Other', withOther && !q('#side-body [data-p$=\'"kind_label"]\']'));
  // Details: the guest fields of a virtual machine
  app.loadExampleNamed('virtualization.yaml');
  await tick(10);
  const vm = app.session!.model.devices.find((d) => d.guestOs);
  check('the example has a virtual machine with an operating system', !!vm);
  if (vm) {
    app.select('device:' + vm.id);
    app.showTab('details');
    await tick();
    const det = (q('#side-body') as HTMLElement).textContent || '';
    check('Details of a virtual machine lists its operating system, virtual CPUs and memory', det.indexOf(vm.guestOs as string) >= 0 && (vm.vcpu === undefined || new RegExp('virtual CPUs\\s*' + vm.vcpu).test(det)) && (!vm.ram || det.indexOf(vm.ram) >= 0), det.slice(0, 240));
  }
}
