/**
 * In-browser check that the application shell fits the browser viewport,
 * run by opening the built file with "#viewportcheck" appended to the URL
 * (scripts/browser-selftest.mjs does that at several window sizes and zoom
 * factors). It drives the real UI into its content-heavy states and
 * measures the page: the document itself must never scroll, the toolbar,
 * diagram controls and status bar must stay inside the window, and long
 * content must scroll inside its own panel.
 */
import { EXAMPLES } from '../generated/examples';
import { App } from '../ui/app';
import { ONE_REGION_QUERY, Region } from '../ui/region-tabs';
import { outlineStability } from './outline-check';
import { HostDraft } from '../model/host-draft';
import { openRulesetEditor } from '../ui/ruleset-editor';
import { MATRIX_SPEC } from '../model/grid-columns';

interface Check {
  name: string;
  ok: boolean;
  detail?: string;
}

const tick = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** The parts of each region of the one-region layout that must be whole when it is in front (the first: the region). */
const REGION_PARTS: { [r in Region]: string[] } = { diagram: ['#canvas-wrap'], objects: ['#outline'], inspector: ['#side', '#side .tabs', '#side-body'] };

export async function runViewportCheck(app: App, doc: Document): Promise<Check[]> {
  const win = doc.defaultView as Window;
  const root = doc.documentElement;
  const checks: Check[] = [];
  const q = (sel: string): HTMLElement | null => doc.querySelector(sel) as HTMLElement | null;
  const click = (sel: string): void => {
    const b = q(sel);
    if (b) b.click();
  };
  const vw = (): number => root.clientWidth;
  const vh = (): number => root.clientHeight;
  /** Open a header menu by its button; one that the header collapsed is reached through the overflow menu ("⋯" / "☰"), as a person would. */
  const openTop = async (btnSel: string): Promise<void> => {
    const b = q(btnSel);
    if (b && !b.offsetWidth) {
      click('#overflow-btn');
      await tick();
    }
    click(btnSel);
  };
  const level = (): number => Number((q('header.topbar') as HTMLElement).getAttribute('data-tb') || '0');

  /**
   * The one-region layout (a small window, region-tabs.ts): the region in front fills the space under the
   * tab strip, edge to edge; the other two are not shown (the diagram keeps its size behind, invisible).
   */
  const regionFills = (r: Region): string[] => {
    const why: string[] = [];
    const main = (q('main') as HTMLElement).getBoundingClientRect();
    const bar = (q('#region-bar') as HTMLElement).getBoundingClientRect();
    const box = (q(REGION_PARTS[r][0]) as HTMLElement).getBoundingClientRect();
    if (bar.height < 1 || Math.abs(bar.top - main.top) > 1) why.push(`the region tabs are not at the top of the space (${Math.round(bar.top)}, ${Math.round(bar.height)}px high)`);
    if (Math.abs(box.left - main.left) > 1 || Math.abs(box.right - main.right) > 1 || Math.abs(box.top - bar.bottom) > 1 || Math.abs(box.bottom - main.bottom) > 1) why.push(`the ${r} does not fill the space under the tabs (${Math.round(box.left)},${Math.round(box.top)} – ${Math.round(box.right)},${Math.round(box.bottom)}; space ${Math.round(main.left)},${Math.round(bar.bottom)} – ${Math.round(main.right)},${Math.round(main.bottom)})`);
    for (const o of ['diagram', 'objects', 'inspector'] as Region[]) {
      if (o === r) continue;
      const e = q(REGION_PARTS[o][0]) as HTMLElement;
      const cs = win.getComputedStyle(e);
      if (cs.display !== 'none' && cs.visibility !== 'hidden') why.push(`the ${o} is shown behind the ${r}`);
    }
    const tab = q('#rt-' + r) as HTMLElement;
    if (tab.getAttribute('aria-selected') !== 'true' || tab.tabIndex !== 0) why.push(`the ${r} tab is not the selected one`);
    return why;
  };

  /** Everything that must hold in every state of the page. Returns the problems found. */
  const problems = (): string[] => {
    const why: string[] = [];
    // the document has nothing to scroll, and cannot be scrolled
    if (root.scrollHeight > vh()) why.push(`document is ${root.scrollHeight}px high in a ${vh()}px window`);
    if (root.scrollWidth > vw()) why.push(`document is ${root.scrollWidth}px wide in a ${vw()}px window`);
    if (doc.body.scrollHeight > vh() + 0.5) why.push(`body content is ${doc.body.scrollHeight}px high`);
    win.scrollTo(0, 100000);
    root.scrollTop = 100000;
    doc.body.scrollTop = 100000;
    const scrolled = win.scrollY || root.scrollTop || doc.body.scrollTop;
    if (scrolled) why.push(`the document scrolled by ${scrolled}px`);
    win.scrollTo(100000, 0);
    const sideways = win.scrollX || root.scrollLeft || doc.body.scrollLeft;
    if (sideways) why.push(`the document scrolled sideways by ${sideways}px`);
    win.scrollTo(0, 0);
    root.scrollTop = 0;
    doc.body.scrollTop = 0;
    // every part of the shell lies inside the window
    // (the start screen has no panels: they appear with the first model)
    const started = doc.body.getAttribute('data-state') !== 'empty';
    // (a small window shows one region at a time: its tabs and the region in front, which fills the space under them)
    const one = app.region();
    const panels = !started ? [] : one ? ['#region-bar'].concat(REGION_PARTS[one]) : ['#outline', '#side', '#side .tabs', '#side-body'];
    if (one) why.push(...regionFills(one));
    for (const sel of ['header.topbar', 'main', '#canvas-wrap', '#status'].concat(panels)) {
      const e = q(sel);
      if (!e) {
        why.push('missing ' + sel);
        continue;
      }
      const r = e.getBoundingClientRect();
      if (r.top < -0.5 || r.left < -0.5 || r.bottom > vh() + 0.5 || r.right > vw() + 0.5) why.push(`${sel} leaves the window (${Math.round(r.left)},${Math.round(r.top)} – ${Math.round(r.right)},${Math.round(r.bottom)} of ${vw()}x${vh()})`);
      if (r.width < 1 || r.height < 1) why.push(`${sel} has no room (${Math.round(r.width)}x${Math.round(r.height)})`);
    }
    // the panels end where the status bar begins: nothing extends below the application's bottom edge
    const status = (q('#status') as HTMLElement).getBoundingClientRect();
    for (const sel of !started ? ['#canvas-wrap'] : one ? [REGION_PARTS[one][0]] : ['#side', '#outline', '#canvas-wrap']) {
      const r = (q(sel) as HTMLElement).getBoundingClientRect();
      if (r.bottom > status.top + 0.5) why.push(`${sel} extends below the status bar (${Math.round(r.bottom)} > ${Math.round(status.top)})`);
    }
    if (Math.abs(status.bottom - vh()) > 1) why.push(`the status bar is not at the bottom edge (${Math.round(status.bottom)} of ${vh()})`);
    // toolbar controls: all inside the window, none clipped by the toolbar
    const bar = (q('header.topbar') as HTMLElement).getBoundingClientRect();
    const controls = doc.querySelectorAll('header.topbar button, header.topbar select, header.topbar input#search, header.topbar label.opt');
    for (let i = 0; i < controls.length; i++) {
      const c = controls[i] as HTMLElement;
      if (c.closest('.dropdown')) continue; // entries of an open drop-down lie below the toolbar by design (checked separately)
      const r = c.getBoundingClientRect();
      if (!r.width && !r.height) continue; // not shown in this view (e.g. logical-only options)
      if (r.left < -0.5 || r.right > vw() + 0.5 || r.top < bar.top - 0.5 || r.bottom > bar.bottom + 0.5) why.push(`toolbar control "${(c.textContent || c.id || '').trim().slice(0, 20)}" is clipped`);
    }
    return why;
  };
  const state = (name: string, extra: string[] = []): void => {
    const why = problems().concat(extra);
    checks.push({ name, ok: !why.length, detail: why.join('; ') });
  };
  /**
   * A panel whose content is longer than the panel scrolls inside itself,
   * down to its last element. `must`: the content is known to be longer
   * than any window (otherwise a panel that shows everything is fine too).
   */
  const scrollsInside = (sel: string, must = false): string[] => {
    const e = q(sel) as HTMLElement;
    const why: string[] = [];
    if (e.scrollHeight <= e.clientHeight + 1) return must ? [`${sel} was expected to have more content than fits (${e.scrollHeight} <= ${e.clientHeight})`] : [];
    const style = win.getComputedStyle(e).overflowY;
    if (style !== 'auto' && style !== 'scroll') why.push(`${sel} does not scroll (overflow-y: ${style})`);
    e.scrollTop = e.scrollHeight;
    if (e.scrollTop < 1) why.push(`${sel} could not be scrolled`);
    if (Math.abs(e.scrollTop + e.clientHeight - e.scrollHeight) > 1.5) why.push(`${sel} does not reach its end`);
    const last = e.lastElementChild ? e.lastElementChild.getBoundingClientRect() : null;
    const box = e.getBoundingClientRect();
    // the visible part of the panel ends above its own horizontal scrollbar, if it has one
    const visibleBottom = box.top + e.clientTop + e.clientHeight;
    if (last && last.bottom > visibleBottom + 1) why.push(`the end of ${sel} stays hidden (content ends at ${Math.round(last.bottom)}, panel at ${Math.round(visibleBottom)}; ${e.scrollWidth}x${e.scrollHeight} in ${e.clientWidth}x${e.clientHeight})`);
    if (box.bottom > vh() + 0.5) why.push(`${sel} ends below the window`);
    return why.concat(problems());
  };

  try {
    state('empty start page');
    {
      // every way to begin can be brought into view inside the start screen (it scrolls by itself in a small window), never the page
      const why: string[] = [];
      const area = (q('#canvas-wrap') as HTMLElement).getBoundingClientRect();
      for (const sel of ['#empty h1', '#new-empty', '#open-empty', '#start-example', '#start-load', '#empty .start-note']) {
        const e = q(sel);
        if (!e) {
          why.push('missing ' + sel);
          continue;
        }
        e.scrollIntoView({ block: 'nearest' });
        const r = e.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) why.push(`${sel} is not shown`);
        else if (r.top < area.top - 0.5 || r.bottom > area.bottom + 0.5 || r.left < area.left - 0.5 || r.right > area.right + 0.5 || r.bottom > vh() + 0.5) why.push(`${sel} cannot be brought into view (${Math.round(r.top)}–${Math.round(r.bottom)} of ${Math.round(area.top)}–${Math.round(area.bottom)})`);
        else {
          const hit = doc.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          if (!hit || !(e.contains(hit) || hit.contains(e))) why.push(`${sel} is covered`);
        }
      }
      state('start screen: name, the three ways to begin and the note are reachable', why);
      (q('#empty') as HTMLElement).scrollTop = 0;
    }

    // a long device form: every interface card open
    app.loadExampleNamed('enterprise-wan.yaml');
    await tick();
    {
      // a small window: one region at a time, each filling the space under the tabs, which the arrow keys move along;
      // selecting keeps the region, and Edit (naming the selection) goes to the Inspector. A larger window: all three side by side
      const why: string[] = [];
      const bar = q('#region-bar') as HTMLElement;
      if (win.matchMedia(ONE_REGION_QUERY).matches) {
        if (!app.region()) why.push('a small window does not show one region at a time');
        for (const r of ['diagram', 'objects', 'inspector'] as Region[]) {
          app.showRegion(r);
          await tick();
          why.push(...regionFills(r).map((w) => `${r}: ${w}`));
        }
        app.showRegion('diagram');
        (q('#rt-diagram') as HTMLElement).focus();
        (q('#region-tabs') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
        await tick();
        if (app.region() !== 'objects' || doc.activeElement !== q('#rt-objects')) why.push(`→ on the Diagram tab: ${app.region()} in front, the focus on ${(doc.activeElement as HTMLElement).id}`);
        app.select('device:hq-core1');
        await tick();
        const edit = q('#region-edit') as HTMLButtonElement;
        if (app.region() !== 'objects') why.push(`selecting moved the region to ${app.region()}`);
        if (edit.hidden || edit.getBoundingClientRect().width < 1 || (edit.textContent || '').indexOf('hq-core1') < 0) why.push(`no Edit button for the selection ("${edit.textContent}")`);
        edit.click();
        await tick();
        if (app.region() !== 'inspector' || !(q('#side-body .inspector') as HTMLElement | null)) why.push(`Edit shows ${app.region()}, not the selection's form`);
        if (!edit.hidden) why.push('Edit stays shown in the Inspector');
        // + Add in the Objects list: the new device's form, or the draft of a link (nothing written yet), comes to the
        // front with the cursor in its first field
        for (const kind of ['link', 'device']) {
          app.showRegion('objects');
          await tick();
          const add = q(`#outline-body [data-act="add-entity"][data-kind="${kind}"]`);
          if (!add) {
            why.push(`no + Add for the ${kind}s`);
            continue;
          }
          add.click();
          await tick();
          const a = doc.activeElement as HTMLElement | null;
          const field = !!a && (q('#side-body') as HTMLElement).contains(a) && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName) && a.getClientRects().length > 0;
          if (app.region() !== 'inspector' || !field) why.push(`+ Add (${kind}) from the Objects list: ${app.region()} in front, the focus on ${a ? a.id || a.tagName : 'nothing'}`);
          app.mdoc && app.mdoc.markSaved();
          app.loadExampleNamed('enterprise-wan.yaml');
          await tick();
        }
        // the right-click menu of a device: on screen at this size; Edit… brings the Inspector to the front with
        // "Port placement" open and focused
        app.showRegion('diagram');
        app.setView('physical');
        await tick();
        const dev = q('#viewport [data-endpoint][data-ref="device:hq-core1"]');
        if (!dev) why.push('no device to right-click for the menu');
        else {
          const r = dev.getBoundingClientRect();
          dev.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 2 }));
          const menu = q('#dev-menu') as HTMLElement | null;
          const mr = menu ? menu.getBoundingClientRect() : null;
          if (!menu || !mr) why.push('a right-click on a device opens no menu');
          else {
            if (mr.left < 0 || mr.top < 0 || mr.right > win.innerWidth + 1 || mr.bottom > win.innerHeight + 1) why.push(`the device menu leaves the window (${Math.round(mr.left)},${Math.round(mr.top)} to ${Math.round(mr.right)},${Math.round(mr.bottom)} in ${win.innerWidth}x${win.innerHeight})`);
            const edit2 = Array.from(menu.querySelectorAll('[role="menuitem"]')).find((x) => (x.textContent || '') === 'Edit…') as HTMLElement | undefined;
            if (edit2) edit2.click();
            await tick();
            const sum = q('#side-body details[data-group="placement"] > summary') as HTMLElement | null;
            if (app.region() !== 'inspector' || !sum || doc.activeElement !== sum || !(sum.parentElement as HTMLDetailsElement).open) why.push(`Edit… of the device menu: ${app.region()} in front, "Port placement" ${sum ? 'found' : 'missing'}, focus on ${doc.activeElement ? (doc.activeElement as HTMLElement).tagName : 'nothing'}`);
          }
        }
        app.mdoc && app.mdoc.markSaved();
        app.select(null);
        app.showRegion('diagram');
        await tick();
        state('one region at a time: Diagram, Objects and Inspector each fill the space under their tabs; → moves; selecting keeps the region; Edit goes to the Inspector', why.concat(problems()));
      } else {
        if (app.region() || bar.getBoundingClientRect().height > 0) why.push('the region tabs are shown in a large window');
        for (const id of ['outline', 'canvas-wrap', 'side']) if ((q('#' + id) as HTMLElement).getBoundingClientRect().width < 1) why.push(`#${id} is not shown`);
        state('a large window: Objects, diagram and Inspector side by side, no region tabs', why);
      }
    }
    app.showRegion('inspector');
    app.select('device:hq-core1');
    await tick();
    const cards = doc.querySelectorAll('#side-body details');
    for (let i = 0; i < cards.length; i++) (cards[i] as HTMLDetailsElement).open = true;
    await tick();
    state('long device form (all cards open)', scrollsInside('#side-body', true));
    // focusing and revealing the last field must scroll the panel, not the page
    const inputs = doc.querySelectorAll('#side-body input, #side-body textarea');
    const lastInput = inputs[inputs.length - 1] as HTMLElement;
    (q('#side-body') as HTMLElement).scrollTop = 0;
    lastInput.focus();
    lastInput.scrollIntoView();
    await tick();
    const r = lastInput.getBoundingClientRect();
    state('focusing the last field of the form', r.bottom > vh() || r.top < 0 ? ['the focused field is outside the window'] : []);
    app.showRegion('objects');
    await tick();
    state('the model outline is longer than its panel', scrollsInside('#outline', true));
    app.showRegion('inspector');
    {
      // the routing services of a device (its Protocols section) and the suggestions to enable one: inside the panel, nothing cut off sideways
      app.loadExampleNamed('consistency-checks.yaml');
      app.select('device:r3');
      app.showTab('edit');
      await tick();
      const why: string[] = [];
      const side = (q('#side-body') as HTMLElement).getBoundingClientRect();
      const els = doc.querySelectorAll('#side-body .svc-card, #side-body button.chip, #side-body [data-off-rows="protocols"] [role="switch"], #side-body [data-group="protocols"] input');
      if (els.length < 4) why.push(`the Protocols section shows ${els.length} parts`);
      for (let i = 0; i < els.length; i++) {
        const r = els[i].getBoundingClientRect();
        if (r.width < 1) continue;
        if (r.left < side.left - 0.5 || r.right > side.right + 0.5) why.push(`"${(els[i].textContent || els[i].getAttribute('aria-label') || '').trim().slice(0, 24)}" leaves the panel sideways (${Math.round(r.left)}–${Math.round(r.right)} of ${Math.round(side.left)}–${Math.round(side.right)})`);
      }
      const sb = q('#side-body') as HTMLElement;
      if (sb.scrollWidth > sb.clientWidth + 1) {
        // name the widest parts that stick out, so a failure says where
        const out: string[] = [];
        sb.querySelectorAll('*').forEach((e) => {
          const r = (e as HTMLElement).getBoundingClientRect();
          if (r.width > 0 && r.right > side.right + 1 && out.length < 4) out.push(`${e.tagName.toLowerCase()}${(e as HTMLElement).className ? '.' + String((e as HTMLElement).className).split(' ')[0] : ''}${(e as HTMLElement).getAttribute('data-act') ? '[' + (e as HTMLElement).getAttribute('data-act') + ']' : ''} in ${e.parentElement ? e.parentElement.className : ''} → ${Math.round(r.right - side.right)}px`);
        });
        why.push(`the Edit tab scrolls sideways (${sb.scrollWidth} > ${sb.clientWidth}): ${out.join(', ')}`);
      }
      state('a device’s Protocols section and its suggestions fit the panel', why.concat(problems()));
      // an interface with its input helpers and the VRF combobox, open
      app.loadExampleNamed('addressing.yaml');
      app.select('iface:core:ge-0/0/3');
      app.showTab('edit');
      await tick();
      const vrf = q('#side-body input[role="combobox"]') as HTMLInputElement | null;
      const hw: string[] = [];
      if (vrf) {
        vrf.focus();
        vrf.value = '';
        vrf.dispatchEvent(new Event('input', { bubbles: true }));
        await tick();
      } else hw.push('no VRF combobox');
      const side2 = (q('#side-body') as HTMLElement).getBoundingClientRect();
      const parts = doc.querySelectorAll('#side-body .helpers button, #side-body ul.combo-list, #side-body input[role="combobox"]');
      if (parts.length < 3) hw.push(`the helpers show ${parts.length} parts`);
      for (let i = 0; i < parts.length; i++) {
        const r = parts[i].getBoundingClientRect();
        if (r.width < 1) continue;
        if (r.left < side2.left - 0.5 || r.right > side2.right + 0.5) hw.push(`"${(parts[i].textContent || parts[i].getAttribute('aria-label') || '').trim().slice(0, 24)}" leaves the panel sideways`);
      }
      const sb2 = q('#side-body') as HTMLElement;
      if (sb2.scrollWidth > sb2.clientWidth + 1) hw.push(`the Edit tab scrolls sideways (${sb2.scrollWidth} > ${sb2.clientWidth})`);
      state('an interface’s input helpers and the open VRF combobox fit the panel', hw.concat(problems()));
      if (vrf) vrf.blur();
      // a trunk port's VLANs: the chips, the open VLAN combobox, the Native VLAN picker, the suggestions and the mode badge; the Objects list's VLAN tags
      app.loadExampleNamed('vlan-ports.yaml');
      app.select('iface:acc3:Gi0/1');
      app.showTab('edit');
      await tick();
      const vc = q('#side-body input[data-t="vlan-combo"]') as HTMLInputElement | null;
      const vw: string[] = [];
      if (vc) {
        vc.focus();
        vc.value = '';
        vc.dispatchEvent(new Event('input', { bubbles: true }));
        await tick();
      } else vw.push('no VLAN combobox');
      const side3 = (q('#side-body') as HTMLElement).getBoundingClientRect();
      const vparts = doc.querySelectorAll('#side-body .vlan-chip, #side-body ul.combo-list, #side-body input[data-t="vlan-combo"], #side-body select[data-t="vlan-native"], #side-body button[data-act="vlan-copy"], #side-body .mode-badge');
      if (vparts.length < 6) vw.push(`the port's VLANs show ${vparts.length} parts`);
      for (let i = 0; i < vparts.length; i++) {
        const r = vparts[i].getBoundingClientRect();
        if (r.width < 1) continue;
        if (r.left < side3.left - 0.5 || r.right > side3.right + 0.5) vw.push(`"${(vparts[i].textContent || vparts[i].getAttribute('aria-label') || '').trim().slice(0, 24)}" leaves the panel sideways`);
      }
      const sb3 = q('#side-body') as HTMLElement;
      if (sb3.scrollWidth > sb3.clientWidth + 1) vw.push(`the Edit tab scrolls sideways (${sb3.scrollWidth} > ${sb3.clientWidth})`);
      // a cable's row in the Objects list keeps its name readable beside the VLAN tag
      const olRow = q('#outline-body .ol-item[data-ref="link:wrong-native"]');
      const olLabel = olRow ? (olRow.querySelector('.ol-label') as HTMLElement | null) : null;
      if (olRow && !olRow.querySelector('.ol-vlan')) vw.push('the Objects list shows no VLAN tag for the cable');
      if (olLabel && olLabel.getBoundingClientRect().width > 0 && olLabel.getBoundingClientRect().width < 40) vw.push(`a cable's name in the Objects list is squeezed to ${Math.round(olLabel.getBoundingClientRect().width)}px by its VLAN tag`);
      state('a trunk port’s VLANs (chips, the open combobox, native VLAN, suggestions) and the Objects list’s VLAN tags fit', vw.concat(problems()));
      if (vc) vc.blur();
      // a hypervisor: the Services card with its Hypervisor configuration and a virtual switch open, its guests with + VM
      app.loadExampleNamed('virtualization.yaml');
      app.select('device:hv1');
      app.showTab('edit');
      await tick();
      const hw2: string[] = [];
      const hcard = q('#side-body details[data-svc-card="hypervisor"]') as HTMLDetailsElement | null;
      if (hcard) hcard.open = true;
      else hw2.push('no Hypervisor card');
      const vsc = q('#side-body details[data-vswitch="vSwitch0"]') as HTMLDetailsElement | null;
      if (vsc) vsc.open = true;
      else hw2.push('no virtual switch card');
      await tick();
      const side4 = (q('#side-body') as HTMLElement).getBoundingClientRect();
      const hparts = doc.querySelectorAll('#side-body [data-off-rows="services"] [role="switch"], #side-body [data-act="netsvc-off"], #side-body details[data-svc-card] summary, #side-body details[data-vswitch] input, #side-body details[data-vswitch] select, #side-body button[data-act="add-guest"], #side-body [data-derived^="guests-"] button');
      if (hparts.length < 8) hw2.push(`the Hypervisor's configuration shows ${hparts.length} parts`);
      for (let i = 0; i < hparts.length; i++) {
        const r = hparts[i].getBoundingClientRect();
        if (r.width < 1) continue;
        if (r.left < side4.left - 0.5 || r.right > side4.right + 0.5) hw2.push(`"${(hparts[i].textContent || hparts[i].getAttribute('aria-label') || '').trim().slice(0, 24)}" leaves the panel sideways`);
      }
      const sb4 = q('#side-body') as HTMLElement;
      if (sb4.scrollWidth > sb4.clientWidth + 1) hw2.push(`the Edit tab scrolls sideways (${sb4.scrollWidth} > ${sb4.clientWidth})`);
      state('a hypervisor’s Services card (its configuration and a virtual switch open, its guests with + VM) fits the panel', hw2.concat(problems()));
      app.loadExampleNamed('enterprise-wan.yaml');
      await tick();
      // the Analyze and Experiments workspaces: their panels in the browser window (tabs under the diagram when it is
      // narrow), Exit shown, nothing in a panel cut off sideways (a table scrolls in its own box); the page never scrolls
      const tws: string[] = [];
      const view = { w: doc.documentElement.clientWidth, h: doc.documentElement.clientHeight };
      const checkPanels = (name: string): void => {
        // (a short window: Exit is in the header's pill, and the banner's own is not shown)
        const pill = q('#ws-pill') as HTMLElement | null;
        const exit = (pill && !pill.hidden ? q('#ws-pill-exit') : q('#ws-exit-banner')) as HTMLElement | null;
        const xr = exit ? exit.getBoundingClientRect() : null;
        if (!xr || xr.width < 1 || xr.right > view.w + 0.5) tws.push(`${name}: Exit is not shown whole`);
        for (const id of ['ws-an-left', 'ws-an-right', 'ws-an-dock', 'ws-exp-left', 'ws-exp-right', 'ws-exp-dock']) {
          const box = q('#' + id) as HTMLElement | null;
          if (!box || box.hidden) continue;
          const panel = box.closest('#outline, #side, #sim-dock') as HTMLElement;
          const pr = panel.getBoundingClientRect();
          // (a panel behind its tab in a narrow window is not shown: nothing to see there)
          if (pr.width < 1 || pr.height < 1 || getComputedStyle(panel).display === 'none') continue;
          if (pr.left < -0.5 || pr.right > view.w + 0.5 || pr.bottom > view.h + 0.5) tws.push(`${name}: #${panel.id} leaves the browser window`);
          const els = box.querySelectorAll('button, input, select, label, h3, p');
          for (let i = 0; i < els.length; i++) {
            const e = els[i] as HTMLElement;
            if (e.closest('.table-wrap, .addr-scroll, .sim-scroll, .spof-tables, .addr-tables, table, details:not([open])')) continue;
            const er = e.getBoundingClientRect();
            if (er.width < 1) continue;
            if (er.left < pr.left - 0.5 || er.right > pr.right + 0.5) tws.push(`${name}: "${(e.textContent || e.getAttribute('aria-label') || '').trim().slice(0, 24)}" leaves #${panel.id} sideways`);
          }
        }
        if (doc.documentElement.scrollHeight > view.h + 1 || doc.documentElement.scrollWidth > view.w + 1) tws.push(`${name}: the page scrolls`);
      };
      void app.openAddressing();
      await tick();
      checkPanels('Addressing');
      app.select('device:hq-fw');
      app.openFocusWindow(true);
      await tick();
      checkPanels('Focus');
      app.exitFocus();
      app.select(null);
      app.setTraceForm({ from: 'muc-rtr:lan0', to: 'hq-log', back: true });
      app.openTrace();
      app.runTrace();
      await tick();
      // every evidence row and the detail open: the widest it gets
      for (const b of Array.from(doc.querySelectorAll('[data-an-root] [data-why]')) as HTMLElement[]) b.click();
      for (const d of Array.from(doc.querySelectorAll('[data-an-root] details')) as HTMLDetailsElement[]) d.open = true;
      await tick();
      checkPanels('Trace path');
      // the one view with things off: the banner, What breaks and the Weak spots at their longest, an opened network
      app.openAnalyze();
      app.turnOff('device:hq-core1');
      app.turnOff('link:' + (app.session as { model: { links: Array<{ id: string }> } }).model.links[0].id);
      for (const b of Array.from(doc.querySelectorAll('#an-addressing [data-addr-toggle]')) as HTMLElement[]) b.click();
      await tick();
      checkPanels('Analyze');
      {
        // the one view's layout by window: tabs (On / off, Diagram, What breaks, Addressing) at 1000 px wide or less or 560 px high or less, else
        // the three panes around the diagram; either way the diagram keeps room and every pane is reachable
        const small = (doc.defaultView as Window).matchMedia('(max-width: 1000px), (max-height: 560px)').matches;
        const tabsBar = q('#sim-paneltabs') as HTMLElement;
        const shownTabs = Array.from(tabsBar.querySelectorAll('[role="tab"]')).filter((t) => (t as HTMLElement).getClientRects().length > 0).map((t) => (t.textContent || '').trim()).sort();
        const wrapBox = (): DOMRect => (q('#canvas-wrap') as HTMLElement).getBoundingClientRect();
        const visible = (id: string): boolean => {
          const e = q('#' + id) as HTMLElement;
          return e.getClientRects().length > 0 && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden' && e.getBoundingClientRect().height > 8;
        };
        if (small) {
          if (shownTabs.join('|') !== 'Addressing|Diagram|On / off|What breaks') tws.push(`Analyze: the tabs are "${shownTabs.join('|')}" in a ${view.w}x${view.h} window`);
          const panes: Array<[string, string]> = [['spt-setup', 'outline'], ['spt-diagram', 'canvas-wrap'], ['spt-actions', 'side'], ['spt-results', 'sim-dock']];
          for (const [tab, pane] of panes) {
            (q('#' + tab) as HTMLElement).click();
            await tick();
            for (const [, other] of panes) if (visible(other) !== (other === pane)) tws.push(`Analyze, ${tab}: #${other} is ${visible(other) ? 'shown' : 'hidden'}`);
            const pr = (q('#' + pane) as HTMLElement).getBoundingClientRect();
            if (pr.height < Math.min(100, view.h * 0.2)) tws.push(`Analyze, ${tab}: #${pane} is only ${Math.round(pr.height)}px high`);
            checkPanels('Analyze, ' + tab);
          }
        } else {
          if (shownTabs.length) tws.push(`Analyze: tabs shown in a ${view.w}x${view.h} window that fits the panes`);
          for (const id of ['outline', 'canvas-wrap', 'side', 'sim-dock']) if (!visible(id)) tws.push(`Analyze: #${id} is not shown in a ${view.w}x${view.h} window`);
          if (wrapBox().width < 300 || wrapBox().height < 160) tws.push(`Analyze: the diagram is ${Math.round(wrapBox().width)}x${Math.round(wrapBox().height)}`);
        }
        (q('#spt-setup') as HTMLElement).click();
        await tick();
      }
      await app.exitWorkspace();
      app.loadExampleNamed('ot-network.yaml');
      await tick();
      await app.enterExperiments();
      app.selectExperimentStep({ exp: 'cabinet-outage', list: 'observe', index: 4 });
      app.runExperimentNow('cabinet-outage');
      await tick();
      checkPanels('Experiments');
      {
        // under 700 px high the workspace banner folds into the header as a pill (name and Exit): one header row, nothing clipped
        const pill = q('#ws-pill') as HTMLElement | null;
        const bar = q('header.topbar') as HTMLElement;
        const why: string[] = [];
        const shown = !!pill && !pill.hidden && pill.getBoundingClientRect().width > 0;
        if (shown !== vh() < 700) why.push(`${vh()}px high: the pill is ${shown ? 'shown' : 'not shown'}`);
        if (shown && pill) {
          const pr = pill.getBoundingClientRect();
          if (bar.getBoundingClientRect().height >= 60) why.push(`the header is ${Math.round(bar.getBoundingClientRect().height)}px high with the pill`);
          if (bar.scrollWidth > bar.clientWidth + 1) why.push('the header content is wider than the header with the pill');
          if (pr.left < -0.5 || pr.right > root.clientWidth + 0.5) why.push('the pill leaves the window');
          const ex = q('#ws-pill-exit') as HTMLElement;
          if (!pill.title || !/Experiments/.test(pill.getAttribute('aria-label') || '') || (ex.getAttribute('data-command') || '') !== 'ws.exit' || (ex as HTMLButtonElement).disabled) why.push('the pill lacks its title, accessible name or Exit command');
          if (!/\S/.test((q('#ws-text') as HTMLElement).textContent || '') || (q('#ws-exit-banner') as HTMLElement).getBoundingClientRect().width > 0) why.push('the banner row keeps its text for screen readers but no second Exit');
          const banner = q('#mode-banner') as HTMLElement;
          if (banner.getBoundingClientRect().height > 2) why.push(`the banner still takes ${Math.round(banner.getBoundingClientRect().height)}px beside the pill`);
        }
        checks.push({ name: 'a short window folds the workspace banner into the header’s pill; a tall one keeps the banner', ok: !why.length, detail: why.join('; ') });
      }
      // a run playing: its controls (Pause, the speed, Skip to result), its progress and what it waits for; a step with durations
      app.selectExperimentStep({ exp: 'dashboard', list: 'actions', index: 1 });
      app.runExperiment('dashboard');
      await tick();
      const pb = app.experimentPlayback();
      if (pb) for (let k = 0; k < 20; k++) pb.advance(200);
      app.selectExperimentStep({ exp: 'dashboard', list: 'actions', index: 1 });
      await tick();
      checkPanels('Experiments, a run playing');
      app.stopExperiment();
      await tick();
      await app.exitWorkspace();
      // (the run's toast is not part of the layout under test)
      (q('#toast') as HTMLElement).hidden = true;
      app.loadExampleNamed('enterprise-wan.yaml');
      await tick();
      state('the Analyze tools (addressing, focus, trace path with its evidence, single points of failure with a what-if, design checks) and the Experiments workspace fit the browser window: their panels in it (tabs when it is narrow), Exit shown, nothing cut off sideways; the page does not scroll', tws.concat(problems()));
      // Start simulation…: its dialog with every layer's section open fits the window; nothing in it is wider than the dialog
      {
        const why: string[] = [];
        void app.openStartDialog();
        await tick();
        for (const b of Array.from(doc.querySelectorAll('#modal .snd-toggle, #modal .psec-toggle')) as HTMLElement[]) b.click();
        await tick();
        const dlg = q('#modal') as HTMLElement;
        const dr = dlg.getBoundingClientRect();
        if (dr.left < -0.5 || dr.top < -0.5 || dr.right > view.w + 0.5 || dr.bottom > view.h + 0.5) why.push('the start dialog leaves the browser window');
        for (const e of Array.from(dlg.querySelectorAll('input, select, button, label, .phelp')) as HTMLElement[]) {
          const r = e.getBoundingClientRect();
          if (r.width && (r.right > dr.right + 0.5 || r.left < dr.left - 0.5)) why.push(`start dialog: ${e.tagName.toLowerCase()} ${e.id || e.textContent} is wider than the dialog`);
        }
        const start = q('#modal [data-value="start"]') as HTMLElement;
        const sr = start.getBoundingClientRect();
        if (sr.bottom > view.h + 0.5 || sr.width < 1) why.push('the Start button is not in view');
        if (doc.documentElement.scrollHeight > view.h + 1 || doc.documentElement.scrollWidth > view.w + 1) why.push('with the start dialog: the page scrolls');
        (q('#modal [data-value="cancel"]') as HTMLElement).click();
        await tick();
        state('the start dialog with all its sections open fits the browser window; its fields wrap, the page does not scroll', why.slice(0, 6).concat(problems()));
      }
      // the protocol simulation: its layout at this size (Simulation setup, the diagram, Actions, the simulation panel under
      // them; below 860 px Setup and Actions as tabs above the panel), each region whole and inside the window, none on
      // another, nothing in them wider than they are; the packet inspector inside the window; the page never scrolls
      {
        const why: string[] = [];
        app.startProtocolSimulation();
        const ctl = app.simController()!;
        ctl.setPlaying(false);
        ctl.runTo(15000);
        app.select('device:hq-rtr1');
        ctl.showTable('arp', 'hq-rtr1');
        await tick();
        const fl = ctl.sim.allFlights.filter((f) => !!f.hdr).slice(-1)[0];
        if (fl) ctl.inspectFlight(fl.id);
        // a layer of parameters open, Send test's options open, an event in effect
        (q('#sim-pw-l1-btn') as HTMLElement).click();
        (q('#sim-setup-senders-toggle') as HTMLElement).click();
        (q('#sim-t-more-toggle') as HTMLElement).click();
        // Send test filled in (its longest form: a source with several interfaces, a destination with several, a series)
        const tset = (id: string, v: string, ev = 'change'): void => {
          const e = q('#' + id) as HTMLInputElement | HTMLSelectElement;
          e.value = v;
          e.dispatchEvent(new Event(ev));
        };
        tset('sim-t-type', 'unicast');
        tset('sim-t-from', 'hq-rtr1');
        tset('sim-t-to', 'hq-core1');
        tset('sim-t-kind', 'tcp');
        tset('sim-t-port', '443', 'input');
        tset('sim-t-count', '100', 'input');
        // every action of Network events open, the send sent: an event in Active events with its details open
        for (const id of ['sim-ne-join-toggle', 'sim-ne-stream-toggle', 'sim-ne-iface-toggle']) (q('#' + id) as HTMLElement).click();
        tset('sim-i-dev', 'hq-rtr1');
        (q('#sim-t-send') as HTMLElement).click();
        await tick();
        const evd = q('#sim-events li[data-kind="send"] details') as HTMLDetailsElement | null;
        if (evd) evd.open = true;
        ctl.sim.powerOff('hq-rtr2');
        ctl.refresh(true);
        await tick();
        const narrowSim = (doc.defaultView as Window).innerWidth <= 860;
        // narrow and short: Diagram, Setup and Actions take turns above the panel
        const shortSim = narrowSim && (q('#spt-diagram') as HTMLElement).getClientRects().length > 0;
        const tabRegion = (): string => ({ diagram: 'canvas-wrap', setup: 'outline', actions: 'side' } as { [k: string]: string })[doc.body.getAttribute('data-panel-tab') || 'actions'];
        const rect = (id: string): DOMRect => (q('#' + id) as HTMLElement).getBoundingClientRect();
        const inside = (name: string, r: DOMRect): void => {
          if (r.width < 1 || r.height < 1) why.push(`${name}: not shown`);
          else if (r.left < -0.5 || r.top < -0.5 || r.right > view.w + 0.5 || r.bottom > view.h + 0.5) why.push(`${name}: leaves the browser window (${[r.left, r.top, r.right, r.bottom].map(Math.round).join(',')})`);
        };
        const apart = (ids: string[]): void => {
          for (let i = 0; i < ids.length; i++)
            for (let j = i + 1; j < ids.length; j++) {
              const a = rect(ids[i]);
              const b = rect(ids[j]);
              const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
              const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
              if (w > 1 && h > 1) why.push(`#${ids[i]} and #${ids[j]} overlap`);
            }
        };
        const sideways = (id: string): void => {
          const e = q('#' + id) as HTMLElement;
          if (e.scrollWidth > e.clientWidth + 1) why.push(`#${id} scrolls sideways (${e.scrollWidth} > ${e.clientWidth})`);
        };
        const regions = (): string[] => (shortSim ? [tabRegion(), 'sim-paneltabs', 'sim-dock'] : narrowSim ? ['canvas-wrap', 'sim-paneltabs', tabRegion() === 'outline' ? 'outline' : 'side', 'sim-dock'] : ['outline', 'canvas-wrap', 'side', 'sim-dock']);
        // a window with almost no room under the toolbar (300 % zoom): the clock and Exit stay reachable, nothing more is asked
        // (with the one-row header, 300 % zoom leaves the main area about 150 px: the same "tiny" case as the three-row header's 80 px)
        const tiny = (q('main') as HTMLElement).clientHeight < 160;
        const layoutOk = (): void => {
          if (tiny) {
            for (const id of ['sim-play', 'sim-exit']) inside('#' + id, rect(id));
            if (rect('sim-exit').top < (q('main') as HTMLElement).getBoundingClientRect().top - 0.5) why.push('#sim-exit is under the toolbar');
            return;
          }
          for (const id of regions()) inside('#' + id, rect(id));
          apart(regions());
          for (const id of ['sim-play', 'sim-step', 'sim-speed', 'sim-time', 'sim-exit']) inside('#' + id, rect(id));
          if (regions().indexOf('canvas-wrap') >= 0 && rect('canvas-wrap').height < 80) why.push(`the diagram keeps only ${Math.round(rect('canvas-wrap').height)} px`);
          sideways('sim-dock-body');
          sideways('sim-actions');
          sideways('outline');
        };
        layoutOk();
        if (narrowSim) {
          if ((q('#sim-paneltabs') as HTMLElement).getBoundingClientRect().height < 1) why.push('narrow: no tabs above the panel');
          for (const t of shortSim ? ['diagram', 'setup', 'actions'] : ['setup', 'actions']) {
            (q('#spt-' + t) as HTMLElement).click();
            await tick();
            if (!tiny && rect(tabRegion()).height < 1) why.push(`narrow: the ${t} tab shows nothing`);
            if (t === 'setup' && rect('side').height > 0) why.push('narrow: the Setup tab does not show the setup in place of the actions');
            layoutOk();
          }
        } else if (!(q('#sim-paneltabs') as HTMLElement).hidden && rect('sim-paneltabs').height > 0) why.push('wide: the Setup / Actions tabs are shown');
        const pi = q('.sim-table-panel[data-table="packet"]') as HTMLElement | null;
        if (fl && !pi) why.push('the packet inspector did not open');
        if (pi) inside('the packet inspector', pi.getBoundingClientRect());
        if (doc.documentElement.scrollHeight > view.h + 1 || doc.documentElement.scrollWidth > view.w + 1) why.push('in the simulation layout: the page scrolls');
        app.exitSimulation();
        await tick();
        if (doc.querySelector('.sim-table-panel')) why.push('the packet inspector stays open after Exit simulation');
        // (a small window: the Objects list is back behind its tab)
        if (!(q('#sim-dock') as HTMLElement).hidden || (app.region() ? (q('#rt-objects') as HTMLElement) : (q('#outline-body') as HTMLElement)).getBoundingClientRect().width < 1) why.push('Exit simulation does not bring back the Objects list and close the panel');
        state(`the simulation layout${shortSim ? ' (narrow and short: Diagram, Setup and Actions as tabs above the simulation panel)' : narrowSim ? ' (narrow: Setup and Actions as tabs above the simulation panel)' : ''} fits the browser window: setup, diagram, actions and the panel each whole, none over another; a table, the packet inspector, Senders, a parameter layer and Send test’s options open; the page does not scroll`, why.slice(0, 8).concat(problems()));
      }
      app.select(null);
      await tick();
    }
    app.showRegion('diagram');
    await tick();
    const zoom = (q('.zoombar') as HTMLElement).getBoundingClientRect();
    const canvas = (q('#canvas-wrap') as HTMLElement).getBoundingClientRect();
    state('diagram controls stay inside the diagram area', zoom.top < canvas.top || zoom.bottom > canvas.bottom || zoom.left < canvas.left || zoom.right > canvas.right || zoom.bottom > vh() ? ['the zoom bar leaves the diagram area'] : []);
    // drop-downs of the toolbar open over the page: fully visible, not clipped by the toolbar, inside the window
    const popup = (sel: string): string[] => {
      const e = q(sel);
      if (!e || e.hidden) return [`${sel} is not shown`];
      // a menu inside the overflow menu is an accordion group of it: the overflow menu is what lies over the page (and scrolls),
      // and the group's last entry must be reachable by scrolling it
      const host = sel === '#overflow-menu' ? null : e.closest('#overflow-menu');
      if (host) {
        const why = popup('#overflow-menu');
        const hostEl = host as HTMLElement;
        const entries = e.querySelectorAll('button');
        if (entries.length) entries[entries.length - 1].scrollIntoView({ block: 'nearest' });
        const last = entries.length ? entries[entries.length - 1].getBoundingClientRect() : null;
        if (last && (last.bottom > vh() + 0.5 || last.top < -0.5)) why.push(`${sel}: the last entry cannot be reached by scrolling the overflow menu`);
        hostEl.scrollTop = 0;
        return why;
      }
      const r = e.getBoundingClientRect();
      const why: string[] = [];
      if (r.width < 40 || r.height < 20) why.push(`${sel} has no room (${Math.round(r.width)}x${Math.round(r.height)})`);
      if (r.left < -0.5 || r.top < -0.5 || r.right > vw() + 0.5 || r.bottom > vh() + 0.5) why.push(`${sel} leaves the window (${Math.round(r.left)},${Math.round(r.top)} – ${Math.round(r.right)},${Math.round(r.bottom)} of ${vw()}x${vh()})`);
      // what is actually on top at three points of it is the drop-down itself
      for (const [fx, fy] of [[0.5, 0.1], [0.5, 0.5], [0.5, 0.9]]) {
        const hit = doc.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
        if (!hit || !e.contains(hit)) why.push(`${sel} is covered or clipped at ${Math.round(fy * 100)}% of its height`);
      }
      return why;
    };
    {
      // the header is ONE row at every size (it never wraps), and every control it collapsed is still reachable
      const bar = q('header.topbar') as HTMLElement;
      const lv = level();
      const why: string[] = [];
      if (bar.getBoundingClientRect().height >= 60) why.push(`the header is ${Math.round(bar.getBoundingClientRect().height)}px high: more than one row at level ${lv}`);
      if (bar.scrollWidth > bar.clientWidth + 1) why.push(`the header content (${bar.scrollWidth}px) is wider than the header (${bar.clientWidth}px) at level ${lv}`);
      const wide = vw() >= 1500;
      if (wide !== (lv === 0) && vw() >= 1700 && lv !== 0) why.push(`level ${lv} in a ${vw()}px window: nothing should be collapsed this wide`);
      // reachability: each collapsed part is behind exactly one visible button that opens it inside the window
      const collapsed: Array<[string, string]> = [];
      if (lv >= 3) collapsed.push(['#arrange-menu-btn', '#arrange-pop']);
      if (lv >= 4) collapsed.push(['#filters-pop-btn', '#filters-pop']);
      if (lv >= 5) collapsed.push(['#overflow-btn', '#overflow-menu']);
      for (const [btn, panel] of collapsed) {
        const b = q(btn) as HTMLButtonElement;
        const r = b.getBoundingClientRect();
        if (r.width < 10 || r.left < -0.5 || r.right > vw() + 0.5) why.push(`${btn} is not inside the window`);
        if (!b.getAttribute('aria-expanded') || !b.getAttribute('aria-controls') || !b.getAttribute('aria-haspopup')) why.push(`${btn} lacks aria-expanded, aria-controls or aria-haspopup`);
        if (!(b.getAttribute('aria-label') || (b.textContent || '').trim())) why.push(`${btn} has no name`);
        b.click();
        await tick();
        why.push(...popup(panel).map((x) => `(${btn}) ${x}`));
        if (b.getAttribute('aria-expanded') !== 'true') why.push(`${btn} does not say that it is open`);
        b.click();
        await tick();
        if (!(q(panel) as HTMLElement).hidden) why.push(`${panel} does not close with its button`);
      }
      if (lv >= 5) {
        // the menus that moved are all in the overflow menu, each one opens inside the window
        click('#overflow-btn');
        await tick();
        for (const id of lv >= 6 ? ['#menu-btn', '#export-btn', '#find-btn', '#analyze-btn', '#simulate-btn', '#help-btn', '#edit-btn'] : ['#export-btn', '#find-btn', '#help-btn', '#edit-btn']) {
          const mb = q(id) as HTMLElement;
          if (!mb || !(q('#overflow-menu') as HTMLElement).contains(mb) || mb.getBoundingClientRect().width < 10) why.push(`${id} is not reachable in the overflow menu`);
        }
        app.openMenu(null);
        await tick();
      }
      state(`the header is one row at level ${lv} (${vw()}px): everything it collapsed is reachable`, why);
    }
    {
      // the View, Auto-arrange and Filters groups are told apart by a thin divider, not a dashed frame; their labels are for wide windows
      const win = doc.defaultView as Window;
      const why: string[] = [];
      const lv = level();
      const bar = q('header.topbar') as HTMLElement;
      const wide = bar.clientWidth > 1600;
      for (const [id, controls] of [['view-group', '.seg button'], ['arrange-group', lv >= 3 ? '#arrange-menu-btn' : '.arrange-btn'], ['filters-group', '#view-filters > *']] as Array<[string, string]>) {
        if (id === 'filters-group' && lv >= 4) continue; // inside its popover (checked above)
        const g = q('#' + id) as HTMLElement;
        const gr = g.getBoundingClientRect();
        const title = g.querySelector('.tool-group-title') as HTMLElement;
        const tr = title.getBoundingClientRect();
        const cs = win.getComputedStyle(g);
        if (cs.borderTopStyle === 'dashed' || cs.borderLeftStyle !== 'solid') why.push(`${id} should be told apart by a solid divider, not a dashed frame`);
        if (!(title.textContent || '').trim()) why.push(`the ${id} label was removed (it is the group's name)`);
        if (wide ? tr.width < 1 || tr.height < 1 : tr.width > 1) why.push(wide ? `the ${id} label is not shown in a wide window` : `the ${id} label should be hidden (kept for screen readers) below 1600px`);
        const shown = (Array.prototype.slice.call(g.querySelectorAll(controls)) as HTMLElement[]).filter((e) => e.offsetWidth > 0);
        if (!shown.length) why.push(`${id} shows no controls`);
        for (const e of shown) {
          const r = e.getBoundingClientRect();
          if (wide && r.top < tr.bottom - 0.5) why.push(`the ${id} label is not above "${(e.textContent || '').trim().slice(0, 16)}"`);
          if (r.left < gr.left - 0.5 || r.right > gr.right + 0.5 || r.bottom > gr.bottom + 0.5) why.push(`"${(e.textContent || '').trim().slice(0, 16)}" leaves the ${id}`);
        }
        if (gr.left < -0.5 || gr.right > vw() + 0.5 || gr.top < -0.5) why.push(`${id} leaves the window`);
      }
      if (lv < 3) {
        // the three arrange options: one row, side by side
        const bs = ['default', 'compact', 'structured'].map((x) => (q('#btn-arrange-' + x) as HTMLElement).getBoundingClientRect());
        if (bs.some((b) => Math.abs(b.top - bs[0].top) > 0.5 || Math.abs(b.height - bs[0].height) > 0.5)) why.push('the arrange buttons are not on one row');
        if (bs[1].left < bs[0].right - 1.5 || bs[2].left < bs[1].right - 1.5 || bs[1].left > bs[0].right + 0.5 || bs[2].left > bs[1].right + 0.5) why.push('the arrange buttons are not side by side');
      } else {
        const lab = (q('#arrange-menu-btn') as HTMLElement).textContent || '';
        if (!/^Arrange: \S/.test(lab.trim())) why.push(`the Arrange button does not name the strategy ("${lab.trim()}")`);
      }
      state('the View, Auto-arrange and Filters groups: divider instead of frame; labels only in a wide window; Arrange names its strategy when collapsed', why);
    }

    await openTop('#find-btn');
    await tick();
    state('Find menu open', popup('#find-menu'));
    click('#btn-find');
    await tick();
    const search = q('#search') as HTMLInputElement;
    search.value = 'hq';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    state('Find bar with its results drop-down', popup('#find-bar').concat(popup('#search-results')));
    app.closeFind();

    // Help: the menu, and both dialogs inside the window with their close buttons reachable; their text scrolls inside them
    await openTop('#help-btn');
    await tick();
    state('Help menu open', popup('#help-menu'));
    const helpDialog = (scroller: string): string[] => {
      const why: string[] = [];
      const d = q('#modal[open]');
      if (!d) return ['no dialog'];
      const r = d.getBoundingClientRect();
      if (r.left < -0.5 || r.top < -0.5 || r.right > vw() + 0.5 || r.bottom > vh() + 0.5) why.push(`the dialog leaves the window (${Math.round(r.left)},${Math.round(r.top)} – ${Math.round(r.right)},${Math.round(r.bottom)})`);
      for (const sel of ['#modal .modal-x', '#modal [data-value="close"]']) {
        const b = q(sel);
        const br = b ? b.getBoundingClientRect() : null;
        const hit = br ? doc.elementFromPoint(br.left + br.width / 2, br.top + br.height / 2) : null;
        if (!b || !br || br.width < 1 || br.top < -0.5 || br.bottom > vh() + 0.5 || br.right > vw() + 0.5 || !hit || !b.contains(hit)) why.push(`${sel} cannot be reached`);
      }
      const s = q('#modal ' + scroller) as HTMLElement;
      if (s && s.scrollHeight > s.clientHeight + 1) {
        s.scrollTop = s.scrollHeight;
        if (Math.abs(s.scrollTop + s.clientHeight - s.scrollHeight) > 1.5) why.push(`${scroller} does not scroll to its end`);
        s.scrollTop = 0;
      }
      if (s && s.scrollWidth > s.clientWidth + 1) why.push(`${scroller} is wider than the dialog (${s.scrollWidth} > ${s.clientWidth})`);
      return why;
    };
    click('#btn-manual');
    await tick(20);
    state('Help → User Manual open', helpDialog('.manual'));
    (q('#modal') as HTMLElement).dispatchEvent(new Event('cancel', { cancelable: true }));
    await tick();
    await openTop('#help-btn');
    click('#btn-license');
    await tick(20);
    (q('#modal .license-full') as HTMLDetailsElement).open = true;
    await tick();
    state('Help → License open with the full text', helpDialog('.license-text'));
    click('#modal .modal-x');
    await tick();

    // the Device view of the busiest device: inside the window, ×, Show in diagram and Close reachable; its drawing
    // scrolls inside it and is never wider than it (the cards stack in one column in a narrow window)
    if (app.session) {
      const m = app.session.model;
      const busiest = m.devices.map((d) => ({ id: d.id, n: m.links.filter((l) => l.a.device === d.id || l.b.device === d.id).length })).sort((a, b) => b.n - a.n || (a.id < b.id ? -1 : 1))[0];
      if (busiest) {
        app.openDeviceView(busiest.id);
        await tick(20);
        const why: string[] = [];
        const d = q('#modal[open].dv-dialog');
        if (!d) why.push('no Device view');
        else {
          const r = d.getBoundingClientRect();
          if (r.left < -0.5 || r.top < -0.5 || r.right > vw() + 0.5 || r.bottom > vh() + 0.5) why.push(`the dialog leaves the window (${Math.round(r.left)},${Math.round(r.top)} – ${Math.round(r.right)},${Math.round(r.bottom)})`);
          for (const sel of ['#modal .modal-x', '#modal [data-value="show"]', '#modal [data-value="cancel"]', '#modal .dv-mode[data-mode="logical"]']) {
            const b = q(sel);
            const br = b ? b.getBoundingClientRect() : null;
            const hit = br ? doc.elementFromPoint(br.left + br.width / 2, br.top + br.height / 2) : null;
            if (!b || !br || br.width < 1 || br.top < -0.5 || br.bottom > vh() + 0.5 || br.right > vw() + 0.5 || !hit || !b.contains(hit)) why.push(`${sel} cannot be reached`);
          }
          const pane = q('#dv-pane') as HTMLElement;
          if (pane.scrollWidth > pane.clientWidth + 1) why.push(`the drawing is wider than the dialog (${pane.scrollWidth} > ${pane.clientWidth})`);
          if (pane.clientHeight < 60) why.push(`the drawing has no room (${pane.clientHeight} px high)`);
          // the pop-up fits its drawing: no empty space under it (it scrolls only when the window is shorter)
          const drawn = pane.querySelector('svg');
          const dh = drawn ? drawn.getBoundingClientRect().height : 0;
          if (drawn && pane.clientHeight > dh + 4) why.push(`empty space under the drawing (${pane.clientHeight} px for ${Math.round(dh)})`);
          if (!pane.querySelector('.dv-card')) why.push('no neighbour card');
        }
        state(`Device view of ${busiest.id} open`, why);
        (q('#modal') as HTMLElement).dispatchEvent(new Event('cancel', { cancelable: true }));
        await tick();
      }
    }

    // the ruleset editor (ui/ruleset-editor.ts, here over a stub host): a full-window dialog; its buttons are reachable, the grid
    // has room and scrolls inside it, and the page behind never scrolls sideways
    {
      const rows = Array.from({ length: 60 }, (_, i) => ({ id: 'cm-' + (i + 1), cells: { 's-host': 'h' + i, 's-ip': '10.0.0.0/24', 'd-port': String(1000 + i), 'p-type': 'TCP', dir: 'UNI', action: 'ACCEPT' } as { [c: string]: string } }));
      const opened = openRulesetEditor({
        doc,
        spec: MATRIX_SPEC,
        device: 'fw1',
        stateText: 'enabled',
        rows,
        elsewhere: [],
        ctx: null,
        readOnly: '',
        version: 1,
        currentVersion: () => 1,
        suggest: () => [],
        hostDraft: (r) => new HostDraft(r, [], [], { isReference: () => false, refAddresses: () => [], objects: () => [] }),
        modelAddresses: () => ({ devices: [], networks: [], deviceIds: [], networkIds: [] }),
        applyAll: () => null,
        dialog: (o) => app.dialog(o),
      });
      await tick(30);
      const why: string[] = [];
      const d = q('#modal[open].ruleset-dialog');
      if (!d) why.push('no ruleset editor');
      else {
        const r = d.getBoundingClientRect();
        if (r.left < -0.5 || r.top < -0.5 || r.right > vw() + 0.5 || r.bottom > vh() + 0.5) why.push(`the dialog leaves the window (${Math.round(r.left)},${Math.round(r.top)} – ${Math.round(r.right)},${Math.round(r.bottom)})`);
        for (const sel of ['#modal .rs-search', '#modal [data-rs="columns"]', '#modal [data-rs="cancel"]', '#modal [data-rs="apply"]']) {
          const b = q(sel);
          const br = b ? b.getBoundingClientRect() : null;
          const hit = br ? doc.elementFromPoint(br.left + br.width / 2, br.top + br.height / 2) : null;
          if (!b || !br || br.width < 1 || br.top < -0.5 || br.bottom > vh() + 0.5 || br.right > vw() + 0.5 || !hit || !b.contains(hit)) why.push(`${sel} cannot be reached`);
        }
        const g = q('#modal .rs-grid') as HTMLElement;
        if (g.clientHeight < 80) why.push(`the grid has no room (${g.clientHeight} px high)`);
        if (!doc.activeElement || !(doc.activeElement as HTMLElement).classList.contains('rs-cell')) why.push('the focus is not on a grid cell');
        if (doc.documentElement.scrollWidth > vw() + 1) why.push('the page scrolls sideways behind it');
      }
      state('Ruleset editor open', why);
      (q('#modal') as HTMLElement).dispatchEvent(new Event('cancel', { cancelable: true }));
      await opened;
      await tick();
    }

    // the diagram filters stay on one row; what does not fit is in the Filters drop-down, which says what is off
    for (const view of ['logical', 'physical']) {
      click(`[data-view-btn="${view}"]`);
      await tick();
      const group = q('#view-filters') as HTMLElement;
      const parts = (Array.prototype.slice.call(group.children) as HTMLElement[]).filter((e) => e.offsetWidth > 0 && e.offsetHeight > 0);
      const tops = parts.map((e) => Math.round(e.getBoundingClientRect().top + e.getBoundingClientRect().height / 2));
      const why: string[] = [];
      if (tops.some((t) => Math.abs(t - tops[0]) > 2)) why.push(`the filters are on more than one row (${tops.join(', ')})`);
      const gr = group.getBoundingClientRect();
      if (gr.right > vw() + 0.5 || gr.left < -0.5) why.push('the filters leave the window');
      for (const e of parts) if (e.getBoundingClientRect().right > gr.right + 0.5) why.push(`${(e.textContent || '').trim()} sticks out of the filter group`);
      const more = q('#more-filters-btn') as HTMLButtonElement;
      if (level() >= 4) {
        // the Filters popover: its button says what is off
        const pb = q('#filters-pop-btn') as HTMLButtonElement;
        pb.click();
        await tick();
        why.push(...popup('#filters-pop'));
        const box = (Array.prototype.slice.call(doc.querySelectorAll('#filters-pop input[type="checkbox"]:not(:disabled)')) as HTMLInputElement[]).find((x) => x.offsetParent !== null) || null;
        if (!box) why.push('the Filters popover shows no switch');
        else {
          box.click();
          await tick();
          if (!/ off/.test(pb.textContent || '') || !pb.classList.contains('filtered')) why.push('the Filters button does not say that a filter inside it is off');
          box.click();
          await tick();
        }
        pb.click();
        await tick();
      } else if (!more.hidden) {
        click('#more-filters-btn');
        await tick();
        why.push(...popup('#more-filters'));
        // a switch that this view shows (Networks is there in the logical view only)
        const box = (Array.prototype.slice.call(doc.querySelectorAll('#more-filters input:not(:disabled)')) as HTMLInputElement[]).find((x) => x.offsetParent !== null) || null;
        if (box && (q('#more-filters') as HTMLElement).contains(box)) {
          box.click();
          await tick();
          if (!/off/.test(more.textContent || '') || more.getAttribute('data-off') !== '1') why.push('the Filters button does not say that a filter inside it is off');
          box.click();
          await tick();
        }
        click('#more-filters-btn');
        await tick();
      }
      state(`${view} view: diagram filters on one row (${more.hidden ? 'all shown' : 'some in Filters'})`, why);
    }

    // a long file name: a badge at the start of the status bar, shortened, never wider than the bar
    {
      app.mdoc && app.mdoc.markSaved();
      const long = 'a-very-long-file-name-of-a-network-model-that-does-not-fit-anywhere-' + 'x'.repeat(80) + '.yaml';
      app.loadText(EXAMPLES[0].text, long, 'file');
      await tick();
      const bar = (q('#status') as HTMLElement).getBoundingClientRect();
      const badge = q('#status .fname') as HTMLElement;
      const br = badge.getBoundingClientRect();
      const why: string[] = [];
      if (badge.title.indexOf(long + ':') !== 0) why.push('the full name is not its tooltip');
      if (br.left < bar.left || br.right > bar.right + 0.5 || br.width > bar.width * 0.5 + 1) why.push(`the badge takes ${Math.round(br.width)} of ${Math.round(bar.width)}px`);
      if ((q('#status') as HTMLElement).scrollHeight > (q('#status') as HTMLElement).clientHeight + 1) why.push('the status bar wraps');
      state('a long file name in the status bar', why);
      app.mdoc && app.mdoc.markSaved();
      app.loadExample(0);
      await tick();
    }
    await openTop('#menu-btn');
    await tick();
    // the examples are a submenu of the File menu: open it, so that the last example is the last entry
    click('#btn-examples');
    await tick();
    const lastEntry = doc.querySelectorAll('#main-menu button');
    const menu = q('#main-menu') as HTMLElement;
    const scroller = (menu.closest('#overflow-menu') as HTMLElement | null) || menu;
    if (scroller === menu) menu.scrollTop = menu.scrollHeight;
    else lastEntry[lastEntry.length - 1].scrollIntoView({ block: 'nearest' });
    const le = lastEntry[lastEntry.length - 1].getBoundingClientRect();
    state('File menu open', popup('#main-menu').concat(le.bottom > vh() + 0.5 ? ['the last example of the menu cannot be reached'] : []));
    scroller.scrollTop = 0;
    app.openMenu(null);
    await tick();
    state('File menu closed again', q('#main-menu') && !(q('#main-menu') as HTMLElement).hidden ? ['the menu did not close'] : []);
    await openTop('#export-btn');
    await tick();
    state('Export menu open', popup('#export-menu'));
    // the design report and the cable and port plan are submenus (HTML…, PDF…): open both, here or in the overflow menu, then every entry must be shown
    for (const entry of ['#btn-export-report-formats', '#btn-export-cableplan-formats']) click(entry);
    await tick();
    state('Export menu entries (PNG, SVG, draw.io, both submenus) reachable', Array.prototype.filter.call(doc.querySelectorAll('#export-menu button'), (b: HTMLElement) => b.getClientRects().length === 0).map((b: HTMLElement) => `${b.id} is not shown`).concat(
      ['#menu-export-report', '#menu-export-cableplan'].filter((m) => (q(m) as HTMLElement).hidden).map((m) => `${m} did not open`)));
    app.openMenu(null);
    await tick();

    // switching views and tabs
    app.showRegion('inspector');
    for (const view of ['logical', 'physical']) {
      click(`[data-view-btn="${view}"]`);
      await tick();
      state(`${view} view with the form open`);
    }
    for (const tab of ['details', 'legend', 'relations', 'problems', 'yaml', 'edit']) {
      click(`[data-tab="${tab}"]`);
      await tick();
      state(`side panel tab "${tab}"`);
    }
    click('[data-view-btn="logical"]');
    click('[data-tab="relations"]');
    await tick();
    state('relations list in the logical view', scrollsInside('#side-body'));
    click('[data-tab="yaml"]');
    await tick();
    state('YAML tab (the whole file as text)');

    // a draft with many problems, and a dialog on top
    app.mdoc && app.mdoc.markSaved();
    app.loadText('netatlas: 1\ndevices:\n' + Array.from({ length: 60 }, (_, i) => `  - {id: d${i}, vendor: x, interfaces: [{id: e0, type: x}]}\n`).join(''), 'many-errors.yaml', 'file');
    click('[data-tab="problems"]');
    await tick();
    state('problems list with 120 entries', scrollsInside('#side-body', true));
    // the largest dialog of saving: the download of a copy (a browser without a save picker), with the model's errors
    app.fileAccess = { saveFile: null, openFile: null };
    click('#menu-btn');
    click('#btn-save-as');
    await tick(10);
    const dlg = q('#modal[open] .modal-inner');
    const dr = dlg ? dlg.getBoundingClientRect() : null;
    state('a dialog is open', !dr ? ['no dialog'] : dr.top < 0 || dr.bottom > vh() + 0.5 || dr.left < 0 || dr.right > vw() + 0.5 ? [`the dialog leaves the window (${Math.round(dr.top)} – ${Math.round(dr.bottom)} of ${vh()})`] : []);
    const cancel = q('#modal[open] [data-value="cancel"]');
    const cr = cancel ? cancel.getBoundingClientRect() : null;
    state('the dialog buttons can be reached', !cr || cr.bottom > vh() + 0.5 || cr.top < 0 ? ['the dialog buttons are outside the window'] : []);
    if (cancel) cancel.click();
    await tick(10);

    app.showRegion('diagram');
    // the ports of the stress example, at this window size (and so at this zoom of the browser): every lane ends at a
    // port mark, every port is drawn, and no end label covers other text, measured with the browser's fonts
    for (const view of ['logical', 'physical']) {
      app.mdoc && app.mdoc.markSaved();
      app.loadExampleNamed('port-bindings.yaml');
      click(`[data-view-btn="${view}"]`);
      await tick(20);
      const why: string[] = [];
      const vp = q('#viewport') as unknown as SVGGElement;
      const marks = view === 'logical' ? 'rect.lport' : 'rect.port';
      const rects = (Array.prototype.slice.call(vp.querySelectorAll(marks)) as SVGRectElement[]).map((r) => r.getBBox());
      if (rects.length < (view === 'logical' ? 20 : 14)) why.push(`only ${rects.length} port marks`);
      const lines = Array.prototype.slice.call(vp.querySelectorAll(view === 'logical' ? 'g.rel:not(.hub-rel) .hit' : 'g.cable .cable-line')) as SVGPathElement[];
      for (const l of lines) {
        const p = (l.getAttribute('d') || '').slice(1).split('L').map((s) => s.trim().split(' ').map(Number));
        for (const [x, y] of [p[0], p[p.length - 1]]) {
          if (!rects.some((b) => x >= b.x - 0.6 && x <= b.x + b.width + 0.6 && y >= b.y - 0.6 && y <= b.y + b.height + 0.6)) why.push(`a line ends at ${x},${y}, at no port`);
        }
      }
      // text measured at the diagram's own size (100 %): at the tiny zoom "Fit" gives in a small window the browser's
      // text boxes grow by a pixel or two (font hinting), which says nothing about what a reader sees
      const z = app as unknown as { zoom: { k: number; tx: number; ty: number }; applyZoom(): void };
      const was = z.zoom;
      z.zoom = { k: 1, tx: was.tx, ty: was.ty };
      z.applyZoom();
      await tick();
      const texts = Array.prototype.slice.call(vp.querySelectorAll('text')) as SVGTextElement[];
      const boxes = texts.map((t) => t.getBBox());
      z.zoom = was;
      z.applyZoom();
      texts.forEach((t, i) => {
        if (!t.classList.contains('end-label') && !t.classList.contains('lag-label')) return;
        const a = boxes[i];
        boxes.forEach((b, j) => {
          if (j !== i && a.x + 1 < b.x + b.width && b.x + 1 < a.x + a.width && a.y + 1 < b.y + b.height && b.y + 1 < a.y + a.height) why.push(`"${t.textContent}" covers "${texts[j].textContent}"`);
        });
      });
      const c = (q('#canvas-wrap') as HTMLElement).getBoundingClientRect();
      if (c.width < 40 || c.height < 40) why.push('the diagram has no room');
      state(`${view} view of port-bindings.yaml: every line at a port, end labels over no other text`, why.slice(0, 6));
    }
    app.mdoc && app.mdoc.markSaved();
    // the Objects list at this window size (both themes): folding moves no section heading, the focus stays and takes no room
    {
      const html = doc.documentElement;
      const before = html.getAttribute('data-theme');
      app.showRegion('objects');
      for (const theme of ['light', 'dark']) {
        html.setAttribute('data-theme', theme);
        state(`${theme}: Objects list: folding and unfolding moves no section heading`, (await outlineStability(app, doc)).slice(0, 6));
        app.mdoc && app.mdoc.markSaved();
      }
      if (before === null) html.removeAttribute('data-theme');
      else html.setAttribute('data-theme', before);
    }
  } catch (e) {
    checks.push({ name: 'viewport check crashed', ok: false, detail: String((e as Error).stack || e) });
  }

  const pass = checks.every((c) => c.ok);
  const out = doc.getElementById('selftest') as HTMLElement;
  out.hidden = false;
  out.textContent = JSON.stringify({ pass, total: checks.length, window: `${vw()}x${vh()}`, failed: checks.filter((c) => !c.ok), checks }, null, 1);
  doc.body.setAttribute('data-selftest', pass ? 'pass' : 'fail');
  return checks;
}
