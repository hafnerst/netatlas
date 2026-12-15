// Self-test section "equipment" (src/app/selftest.ts runs it; "#selftest=equipment" runs it alone).
import { DEVICE_TYPES, TYPE_GROUPS, isEquipmentType } from '../../model/device-types';
import { type SelfTestContext, tick } from './context';

export async function equipment(ctx: SelfTestContext): Promise<void> {
  const { app, doc, check, q, click, downloads } = ctx;
  const win = doc.defaultView as Window;
  // ------------------------------------------------ every equipment type and starred kind has its own icon
  {
    const lines = ['netatlas: 1', 'devices:'];
    const want: string[] = [];
    for (const t of DEVICE_TYPES) {
      if (!isEquipmentType(t.id)) continue;
      lines.push(`  - {id: ${t.id.replace(/_/g, '-')}, type: ${t.id}${t.kindRequired ? ', kind: other, kind_label: Thing' : ''}}`);
      want.push('eq_' + t.id);
      for (const k of t.kinds) {
        if (!k.icon) continue;
        lines.push(`  - {id: ${t.id.replace(/_/g, '-')}-${k.id.replace(/_/g, '-')}, type: ${t.id}, kind: ${k.id}}`);
        want.push(k.icon);
      }
    }
    app.loadText(lines.join('\n'), 'equipment-icons.yaml', 'file');
    app.setView('physical');
    await tick(30);
    const drawn = Array.from(doc.querySelectorAll('#viewport g.device g.icon')).map((g) => ((g.getAttribute('class') || '').match(/icon-(eq_\w+)/) || [])[1]);
    const missing = want.filter((id) => drawn.indexOf(id) < 0);
    check(`every equipment type and starred kind is drawn with its own icon (${want.length} of them, none generic)`, want.length > 40 && missing.length === 0 && !drawn.some((x) => !x), `missing: ${missing.join()}`);
    const geometry = Array.from(doc.querySelectorAll('#viewport g.device g.icon[class*="icon-eq_"]')).every((g) => g.querySelectorAll('path, rect, circle').length > 0);
    check('… each icon has shapes', geometry);
  }
  // ------------------------------------------------ the type picker is grouped
  {
    app.loadText('netatlas: 1\ndevices:\n  - {id: d1, type: drive}\n', 'picker.yaml', 'file');
    app.select('device:d1');
    app.showTab('edit');
    await tick(30);
    const sel = Array.from(doc.querySelectorAll('#side-body select[data-p]')).find((x) => x.getAttribute('data-p') === '["devices",0,"type"]') as HTMLSelectElement | undefined;
    const groups = sel ? Array.from(sel.querySelectorAll('optgroup')).map((g) => (g as HTMLOptGroupElement).label) : [];
    check('the Type field offers its types in groups: Network, Security, Compute, Equipment, General', !!sel && groups.join() === TYPE_GROUPS.map((g) => g.label).join() && sel.value === 'drive', groups.join());
  }
  // ------------------------------------------------ signal and power lines: pattern, legend, editor, details
  {
    app.loadText(
      [
        'netatlas: 1',
        'devices:',
        '  - {id: psu, type: power, kind: power_supply, interfaces: [{id: out, stack: opaque}]}',
        '  - {id: drv, type: drive, kind: stepper, interfaces: [{id: pwr, stack: opaque}, {id: step, stack: opaque}, {id: usb, stack: opaque}]}',
        '  - {id: mc, type: controller, kind: motion, interfaces: [{id: step, stack: opaque}, {id: usb, stack: opaque}]}',
        'interconnects:',
        '  - {id: p1, class: power, topology: point_to_point, technology: {name: 24 V DC}, endpoints: [{port: "psu:out", role: supply}, {port: "drv:pwr", role: load}]}',
        '  - {id: s1, class: signal, topology: point_to_point, technology: {name: Step/Dir}, endpoints: [{port: "mc:step", role: peer, data: send}, {port: "drv:step", role: peer, data: receive}]}',
        '  - {id: d1, topology: point_to_point, technology: {name: USB}, access: controller_target, endpoints: [{port: "mc:usb", role: controller}, {port: "drv:usb", role: target}]}',
      ].join('\n'),
      'equipment-lines.yaml',
      'file',
    );
    app.setView('physical');
    await tick(30);
    const lineOf = (id: string): Element | null => doc.querySelector(`#viewport g.interconnect[data-ref="interconnect:${id}"] .ic-line`);
    const patterns = (): string[] => ['d1', 's1', 'p1'].map((id) => { const l = lineOf(id); return l ? win.getComputedStyle(l).strokeDasharray + '/' + win.getComputedStyle(l).strokeWidth : '-'; });
    const theme = doc.documentElement.getAttribute('data-theme');
    const both: string[][] = [];
    for (const t of ['dark', 'light']) {
      doc.documentElement.setAttribute('data-theme', t);
      both.push(patterns());
    }
    if (theme) doc.documentElement.setAttribute('data-theme', theme);
    check('data, signal and power lines differ by dash and width, in both themes (never by colour alone)', both.every((p) => new Set(p).size === 3 && p.every((x) => x !== '-')), JSON.stringify(both));
    check('… a mark (wave, bolt) stands by the signal and power labels', doc.querySelectorAll('#viewport .ic-mark').length === 2);
    // the legend names both
    app.showTab('legend');
    await tick(30);
    const legendText = (q('#side-body') as HTMLElement).textContent || '';
    check('the Legend names the signal and power lines', /Signal: thin/.test(legendText) && /Power: thick/.test(legendText), legendText.slice(0, 120));
    // the SVG export carries the patterns as plain attributes (no stylesheet)
    click('#export-btn');
    const had = downloads.length;
    click('#btn-export-svg');
    for (let n = 0; n < 1500 && downloads.length === had; n++) await tick(10);
    const svgDownload = downloads.length > had ? downloads[downloads.length - 1] : undefined;
    if (svgDownload) await svgDownload.ready;
    const svgText = svgDownload ? svgDownload.text : '';
    check('the SVG export draws the power line thick dash-dot and the signal line thin dashed, as attributes', /stroke-dasharray="12px, 3px, 2px, 3px"/.test(svgText) && /stroke-dasharray="3px, 3px"/.test(svgText) && /stroke-width="3\.6px"/.test(svgText) && !/<style/.test(svgText), svgText.slice(0, 80));
    // the PDF's vectors carry them as dash arrays, and name nothing as left out for them
    const vec = app.reportDiagrams()[0].vectors;
    const dashes = vec ? vec.items.map((i) => (i.kind === 'shape' ? i.dash.join(' ') : '')) : [];
    check('the PDF drawing has the power (12 3 2 3) and signal (3 3) dash patterns, and leaves nothing out for them', dashes.indexOf('12 3 2 3') >= 0 && dashes.indexOf('3 3') >= 0 && !!vec && vec.omitted.length === 0, `${dashes.filter((x, k) => dashes.indexOf(x) === k).join(' | ')} omitted=${vec ? vec.omitted.join(';') : '-'}`);
    // the details
    app.select('device:drv');
    app.showTab('details');
    await tick(30);
    const det = (q('#side-body') as HTMLElement).textContent || '';
    check('Details of the drive: Powered by the supply, and its signal input', /Powered by/.test(det) && /psu/.test(det) && /Signal inputs/.test(det) && /mc/.test(det), det.slice(0, 200));
    // the editor: class, and the roles by class
    app.select('interconnect:p1');
    app.showTab('edit');
    await tick(30);
    const field = (path: string): HTMLSelectElement | undefined => Array.from(doc.querySelectorAll('#side-body select[data-p]')).find((x) => x.getAttribute('data-p') === path) as HTMLSelectElement | undefined;
    const cls = field('["interconnects",0,"class"]');
    const role = field('["interconnects",0,"endpoints",0,"role"]');
    const roles = role ? Array.from(role.options).map((o) => o.value).filter((v) => v) : [];
    check('the Edit form of a power line: Class is Power; the roles are Supply and Load; there is no Data or Access field', !!cls && cls.value === 'power' && roles.join() === 'supply,load' && !field('["interconnects",0,"endpoints",0,"data"]') && !field('["interconnects",0,"access"]'), `${cls ? cls.value : '-'} ${roles.join()}`);
    const sel = (): HTMLSelectElement => field('["interconnects",0,"class"]') as HTMLSelectElement;
    sel().value = '';
    sel().dispatchEvent(new Event('change', { bubbles: true }));
    await tick(30);
    const text = app.exportText();
    check('changing the class to Data removes the roles of power, in one undo step', !/id: p1[^}]*class:/.test(text) && !/role: (supply|load)/.test(text) && /interconnect\./.test(q('#toast')!.textContent || ''), q('#toast')!.textContent || '');
    app.undo();
    await tick(30);
    check('… Undo brings the power line back', /class: power/.test(app.exportText()) && /role: supply/.test(app.exportText()));
    app.select('device:drv');
    app.showTab('details');
    await tick(30);
    check('… and the drive is Powered by the supply again', /Powered by/.test((q('#side-body') as HTMLElement).textContent || ''));
  }
}
