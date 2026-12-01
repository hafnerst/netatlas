// Self-test section "long-labels" (src/app/selftest.ts runs it; "#selftest=long-labels" runs it alone).
import { ModelDoc } from '../../editor/document';
import { type SelfTestContext, tick } from './context';

export async function longLabels(ctx: SelfTestContext): Promise<void> {
  const { app, doc, click, q, check, count, drawnProblems, status, answerDialog, arrangeLook, setField } = ctx;
  // ------------------------ sizing and readability: long and multi-line labels
  {
    app.loadExampleNamed('long-labels.yaml');
    const m = app.session!.model;
    click('[data-view-btn="physical"]');
    const lines = (ref: string, cls: string): string[] => {
      const t = q(`#viewport g[data-ref="${ref}"] text.${cls}`);
      if (!t) return [];
      const spans = t.querySelectorAll('tspan');
      return spans.length ? (Array.prototype.map.call(spans, (x: Element) => x.textContent) as string[]) : [t.textContent || ''];
    };
    const boxH = (ref: string): number => (q(`#viewport g[data-ref="${ref}"] .dev-box`) as unknown as SVGGraphicsElement).getBBox().height;
    check(
      'a device label with line breaks is drawn as those lines; a long label wraps; a long word is broken; nothing is cut',
      lines('device:core-a', 'dev-label').join('|') === 'core-a|Core switch A|(rack 12, U30-U34)' &&
        lines('device:fw', 'dev-label').length >= 3 && lines('device:fw', 'dev-label').join(' ') === m.index.devices.get('fw')!.label &&
        lines('device:storage', 'dev-label').length >= 2 && lines('device:storage', 'dev-label').join('') === m.index.devices.get('storage')!.label &&
        lines('group:dc', 'group-title').join(' ') === m.index.groups.get('dc')!.label,
      JSON.stringify([lines('device:core-a', 'dev-label'), lines('device:fw', 'dev-label'), lines('device:storage', 'dev-label'), lines('group:dc', 'group-title')]),
    );
    // the label part of a box grows with its lines; the entries with the interfaces' addresses come on top of that
    const labelH = (ref: string): number => (q(`#viewport g[data-ref="${ref}"] .dev-label`) as unknown as SVGGraphicsElement).getBBox().height;
    check(
      'boxes differ in size with their text (one-letter label < three lines < long wrapped label), each grown around its label',
      labelH('device:srv') < labelH('device:core-a') && labelH('device:core-a') < labelH('device:fw') && ['device:srv', 'device:core-a', 'device:fw'].every((r) => boxH(r) > labelH(r) + 12),
      [labelH('device:srv'), labelH('device:core-a'), labelH('device:fw')].map(Math.round).join(' '),
    );
    const straight = count('.cable.straight');
    const peerD = ['peer-1', 'peer-2', 'peer-3'].map((id) => (q(`#viewport g.cable[data-ref="link:${id}"] .cable-line`) as Element).getAttribute('d') || '');
    check(
      'three cables between the same two devices are parallel straight lines, each with its own label on it',
      peerD.every((d) => /^M[-0-9.]+ ([-0-9.]+)L[-0-9.]+ \1$/.test(d)) && new Set(peerD).size === 3 && straight >= 5 &&
        ['100G · peer link 1', '100G · peer link 2', '100G · keepalive'].every((t) => Array.prototype.some.call(doc.querySelectorAll('#viewport text.link-label'), (e: Element) => e.textContent === t)),
      peerD.join(' | ') + ' straight: ' + straight,
    );
    const physSvg = app.exportSvg();
    click('[data-view-btn="logical"]');
    const pillText = (id: string): string => {
      const t = q(`#viewport g.pill[data-ref="relation:${id}"] text`);
      if (!t) return '';
      const spans = t.querySelectorAll('tspan');
      return spans.length ? (Array.prototype.map.call(spans, (x: Element) => x.textContent) as string[]).join(' ') : t.textContent || '';
    };
    const pillRect = (id: string): DOMRect => (q(`#viewport g.pill[data-ref="relation:${id}"] .pill-box`) as Element).getBoundingClientRect();
    const four = ['ipsec-br', 'gre-br', 'bgp-br', 'bfd-br', 'syslog-br'];
    const apart = four.every((a, i) => four.slice(i + 1).every((b) => {
      const ra = pillRect(a);
      const rb = pillRect(b);
      return ra.right <= rb.left || rb.right <= ra.left || ra.bottom <= rb.top || rb.bottom <= ra.top;
    }));
    check(
      'five labelled lanes between the same two devices: five labels, each complete, at its own place; a nested relation is named in its carrier\'s label, a carrier on other ports in the label of what it carries',
      apart && pillText('ipsec-br') === 'IPsec · IKEv2 site-to-site with certificate authentication' && pillText('gre-br') === 'GRE · primary › OSPF · area 0.0.0.10 (over IPsec)' &&
        pillText('bgp-br') === 'eBGP · AS 65010 ↔ AS 65020' && pillText('bfd-br') === 'BFD · 300 ms × 3' && pillText('syslog-br') === 'Syslog · audit log' && !q('#viewport g.pill[data-ref="relation:ospf-br"]'),
      four.map(pillText).join(' | '),
    );
    const netLines = lines('network:servers', 'net-sub').join(' ');
    check('a network shows its one prefix and its VLAN', netLines === 'VLAN 10 · 10.10.0.0/24' && lines('network:servers-v6', 'net-sub').join(' ').indexOf('2001:db8:10::/64') >= 0, netLines);
    // the standalone SVG files: same full text, measured on their own
    const logSvg = app.exportSvg();
    const exported = (text: string): { full: boolean; problems: string[] } => {
      const parsed = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement;
      const holder = doc.createElement('div');
      // off screen at its natural size (scaled down to nothing, text metrics become meaningless)
      holder.setAttribute('style', 'position:absolute;left:-30000px;top:0;width:6000px;height:6000px;visibility:hidden');
      parsed.setAttribute('id', 'export-canvas');
      holder.id = 'export-probe';
      holder.appendChild(doc.importNode(parsed, true));
      doc.body.appendChild(holder);
      const all = (holder.textContent || '').replace(/\s+/g, '');
      const full = m.devices.every((d) => all.indexOf(d.label.replace(/\s+/g, '')) >= 0);
      const problems = drawnProblems('#export-probe #viewport');
      doc.body.removeChild(holder);
      return { full, problems };
    };
    const ep = exported(physSvg);
    const el2 = exported(logSvg);
    check('SVG exports of both views contain every label in full, inside its box, without overlapping labels', ep.full && el2.full && !ep.problems.length && !el2.problems.length && /peer link 2/.test(physSvg) && /certificate/.test(logSvg) && !/…</.test(physSvg + logSvg), ep.problems.concat(el2.problems).slice(0, 5).join('; '));
    // Auto-arrange is a function of the model: drag, select, arrange -> the picture before the drag
    const snapshot = (): string => new XMLSerializer().serializeToString(q('#viewport') as Element);
    const before = snapshot();
    const d = app.mdoc as ModelDoc;
    d.movePositions('logical', new Map([['fw', { x: 2222, y: -1111 }]]), 'Move fw');
    (app as unknown as { afterEdit(n?: string): void }).afterEdit();
    app.select('device:br-rtr');
    const dragged = snapshot() !== before && status('logical') === 'manual';
    app.select(null);
    click('#btn-arrange-default');
    await answerDialog('arrange');
    const again = snapshot() === before && status('logical') === 'auto';
    const undoAfter = d.canUndo();
    click('#btn-arrange-default');
    doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    await tick(10);
    check('after dragging and selecting, Auto-arrange gives exactly the same picture (positions, routes, label places); then the button is disabled and A moves nothing and asks nothing', dragged && again && arrangeLook() === 'done' && !q('#modal[open]') && snapshot() === before && d.canUndo() === undoAfter, `${dragged} ${again} ${arrangeLook()}`);
    // a label typed with a line break in the editor
    app.select('device:srv');
    await setField('#side-body textarea[data-p=\'["devices",3,"label"]\']', 'srv-01\nhypervisor');
    check('typing a line break into a device label gives two lines in the diagram and a block scalar in the YAML', lines('device:srv', 'dev-label').join('|') === 'srv-01|hypervisor' && /label: \|-\n {6}srv-01\n {6}hypervisor\n/.test(app.exportText()) && !drawnProblems().length, lines('device:srv', 'dev-label').join('|'));
    (app.mdoc as ModelDoc).markSaved();
  }
}
