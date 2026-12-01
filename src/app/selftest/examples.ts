// Self-test section "examples" (src/app/selftest.ts runs it; "#selftest=examples" runs it alone).
import type { SelfTestContext } from './context';

export async function examples(ctx: SelfTestContext): Promise<void> {
  const { app, doc, check, expandOutline, click, count, drawnProblems, missingAddresses, q, ALL_EXAMPLES } = ctx;
  // ------------------------------------------------ viewer: every example (public and internal)
  for (let i = 0; i < ALL_EXAMPLES.length; i++) {
    const ex = ALL_EXAMPLES[i];
    const file = new File([ex.text], ex.name, { type: 'application/yaml' });
    const res = await app.loadFile(file);
    check(`${ex.name}: loads via File API without errors`, res.ok && !res.errors.length, res.errors.map((e) => `line ${e.line}: ${e.message}`).join('; '));
    if (!res.ok || !app.session) continue;
    expandOutline();
    const m = app.session.model;

    click('[data-view-btn="physical"]');
    check(`${ex.name}: physical view draws every device and cable, no relations`,
      doc.body.getAttribute('data-view') === 'physical' && count('.device') === m.devices.length && count('.cable') === m.links.length && count('.rel') === 0 && count('.port:not(.opaque-port)') === m.links.length * 2,
      `${count('.device')}/${m.devices.length} devices, ${count('.cable')}/${m.links.length} cables`);
    check(`${ex.name}: loopbacks are not drawn as ports in the physical view`, count('.loop-chip') === 0);
    // stored layouts (the "…-arranged"/edited examples are arranged too) and auto layouts alike
    const physProblems = drawnProblems();
    check(`${ex.name}: physical view, measured in the browser: full text inside its boxes, no overlapping boxes, labels or text`, !physProblems.length, physProblems.slice(0, 5).join('; '));
    const physMissing = missingAddresses(m, 'physical');
    check(`${ex.name}: physical view shows every physical identifier and every address of a physical interface as text`, !physMissing.length, physMissing.slice(0, 5).join('; '));

    click('[data-view-btn="logical"]');
    const drawable = m.relations.filter((r) => new Set(r.endpoints.map((e) => e.device)).size >= 2).length;
    check(`${ex.name}: logical view draws relations, no cables`, doc.body.getAttribute('data-view') === 'logical' && count('g.rel') === drawable && count('.cable') === 0, `${count('g.rel')} / ${drawable}`);
    const tunnels = m.relations.filter((r) => r.category === 'tunnel').length;
    check(`${ex.name}: tunnels drawn as tubes`, count('g.rel.cat-tunnel .tube-outer') >= tunnels && count('g.rel.cat-tunnel .cable-line') === 0);
    const loops = m.devices.reduce((s, d) => s + Math.min(3, d.logical.filter((x) => x.type === 'loopback').length), 0);
    check(`${ex.name}: loopbacks shown as chips in the logical view`, count('.loop-chip') === loops, `${count('.loop-chip')} / ${loops}`);
    const logProblems = drawnProblems();
    check(`${ex.name}: logical view, measured in the browser: full text inside its boxes, no overlapping boxes, labels or text`, !logProblems.length, logProblems.slice(0, 5).join('; '));
    const logMissing = missingAddresses(m, 'logical');
    check(`${ex.name}: logical view shows every address, prefix, VLAN, VRF and tunnel endpoint as text`, !logMissing.length, logMissing.slice(0, 5).join('; '));

    const firstRel = m.relations[0];
    if (firstRel) {
      app.select('relation:' + firstRel.id);
      const keep = app.session.highlight() as Set<string>;
      const refs = Array.prototype.map.call(doc.querySelectorAll('#viewport [data-ref]'), (e: Element) => e.getAttribute('data-ref')) as string[];
      check(`${ex.name}: selecting a relation highlights it and dims exactly the unrelated items`,
        count('.selected') > 0 && count('.dim') === refs.filter((r) => !keep.has(r)).length);
      const insp = q('#side-body .inspector h3');
      check(`${ex.name}: selecting opens the object in the Edit inspector`, !!insp && (insp.textContent || '').length > 0 && !!q('#side-body .inspector [data-t="id"]'));
      click('[data-view-btn="physical"]');
      check(`${ex.name}: selection survives view switch`, app.session.state.selected === 'relation:' + firstRel.id);
      app.select(null);
    }
  }
}
