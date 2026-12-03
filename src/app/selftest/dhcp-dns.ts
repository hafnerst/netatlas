// Self-test section "dhcp-dns" (src/app/selftest.ts runs it; "#selftest=dhcp-dns" runs it alone).
import { protocolEntriesOf } from '../../analysis/sim/simulation';
import { legendOf } from '../../diagram/legend';
import { ModelDoc } from '../../editor/document';
import { type SelfTestContext, tick } from './context';

export async function dhcpDns(ctx: SelfTestContext): Promise<void> {
  const { app, doc, q, check, click } = ctx;
  // ------------------------------------------------ DHCP and DNS (campus-services.yaml), in both themes
  for (const theme of ['light', 'dark'] as const) {
    app.theme.set(theme);
    app.loadExampleNamed('campus-services.yaml');
    app.setView('physical');
    await tick();
    const errs = app.mdoc ? (app.mdoc as ModelDoc).result.errors.length + (app.mdoc as ModelDoc).result.warnings.length : -1;
    // (a device's services: a line of badges under its type, every service in its tooltip)
    const srvNode = q('#canvas [data-ref="device:srv"]');
    const badges = srvNode ? [Array.from(srvNode.querySelectorAll('.dev-sub tspan, .dev-sub')).map((t) => t.textContent || '').join('\n'), (srvNode.querySelector(':scope > title') || { textContent: '' }).textContent || ''] : [];
    const holes = Array.from(doc.querySelectorAll('#canvas [data-field="lease"]')).map((t) => t.textContent);
    check(
      `${theme}: campus-services: no problem; srv has its DHCP and DNS badges (a line under its type, every service in its tooltip), the DHCP clients a reserved lease line; the legend lists both servers`,
      errs === 0 && /DHCP · DNS/.test(badges[0] || '') && /DHCP server \(DHCP\), DNS server \(DNS\)/.test(badges[1] || '') && holes.length === 3 && holes.every((t) => t === 'lease: assigned in a simulation') &&
        legendOf(app.session!.model, 'physical').sections.some((x) => x.items.some((i) => /^DHCP server/.test(i.label)) && x.items.some((i) => /^DNS server/.test(i.label))),
      `${errs} ${badges.join('|')} ${holes.join('|')}`,
    );
    // the Services card on srv: both boxes ticked, a scope with its fields, the zone with its derived records
    app.select('device:srv');
    await tick();
    click('[data-tab="edit"]');
    await tick();
    // (each service it runs is a card with its Remove: no standing checkboxes)
    const dhcpCard = q('#side-body details[data-svc-card="dhcp"]');
    const dnsCard = q('#side-body details[data-svc-card="dns"]');
    const card = (dhcpCard && dhcpCard.closest('[data-group="netservices"]')) as HTMLElement | null;
    check(
      `${theme}: srv’s Edit tab has the Services card: a DHCP server card (“2 scopes”) and a DNS server card, each with its Remove; two scopes and the zone campus.example, whose records from the model’s DNS names are listed read-only`,
      !!dhcpCard && /^DHCP server · 2 scopes/.test((dhcpCard.querySelector('summary') || { textContent: '' }).textContent || '') && !!dhcpCard.querySelector('summary [data-act="netsvc-off"]') && !!dnsCard && !!dnsCard.querySelector('summary [data-act="netsvc-off"]') && !q('#side-body input[data-act="netsvc"]') &&
        !!card && card.querySelectorAll('[data-card*="scopes"]').length === 2 && /Zone campus\.example/.test(card.textContent || '') && /web\.campus\.example/.test(card.textContent || ''),
    );
    // the simulation (every protocol and sender, the default parameters: earlier choices are not carried over here): leases in the reserved lines, marked; the tables; the indicator
    // pause before the first await: under Chrome's virtual time Date.now stands still inside a frame, so the pacer's 25 ms work budget never ends
    // and a frame that gets in before the pause runs the whole simulation to its 600 s cap (70–80 s of CPU here on a loaded machine; the CI timeout)
    app.startProtocolSimulation({ protocols: protocolEntriesOf(app.session!.model).map((e) => e.id), params: {}, senders: app.session!.model.devices.map((d) => d.id) });
    const ctl = app.simController()!;
    ctl.setPlaying(false);
    await tick();
    ctl.runTo(8000);
    ctl.refresh(true);
    await tick(80);
    const leases = Array.from(doc.querySelectorAll('#canvas [data-field="lease"]')).map((t) => t.textContent || '').sort();
    check(
      `${theme}: in the simulation the clients’ leases are written into their reserved lines with “(DHCP lease)” (lap1 its reserved address; pc2 through the relay)`,
      leases.join() === '10.10.10.100/24 (DHCP lease),10.10.10.21/24 (DHCP lease),10.10.20.100/24 (DHCP lease)' && doc.querySelectorAll('#canvas .lease-on').length === 3,
      leases.join(' | '),
    );
    const ev = ctl.sim.events();
    check(
      `${theme}: DORA in parallel (the DISCOVERs within a few ms), pc2’s through the relay; DNS by name before the connection`,
      (() => {
        const disc = ev.filter((e) => e.kind === 'message' && e.what === 'DHCPDISCOVER' && /^DHCPDISCOVER from/.test(e.detail)).map((e) => e.t);
        return disc.length >= 3 && Math.max(...disc) - Math.min(...disc) < 5 && ev.some((e) => /^core relays DHCPDISCOVER from pc2/.test(e.detail)) && ev.some((e) => /^DHCPOFFER from srv .* 10\.10\.20\.100\/24, lease 4 h/.test(e.detail)) &&
          ev.some((e) => e.kind === 'message' && e.protocol === 'dns' && /web\.campus\.example/.test(e.detail));
      })(),
      ev.filter((e) => e.kind === 'message' && /^DHCP|^DNS/.test(e.what)).slice(0, 8).map((e) => e.detail.slice(0, 60)).join(' | '),
    );
    const shown = async (kind: string, dev: string, re: RegExp): Promise<boolean> => {
      const ok = ctl.showTable(kind as never, dev);
      await tick(60);
      const panel = q('#sd-status');
      return ok && !!panel && re.test(panel.textContent || '');
    };
    const tables = [await shown('dhcp', 'srv', /DHCP leases of srv[\s\S]*10\.10\.10\.21/), await shown('dnszone', 'srv', /DNS zone of srv[\s\S]*www/), await shown('dnscache', 'pc1', /DNS cache of pc1[\s\S]*web\.campus\.example/)];
    ctl.showStatus();
    check(`${theme}: Show DHCP leases (srv), Show DNS zone (srv) and Show DNS cache (pc1) show their tables in the panel’s status side`, tables.every((x) => x), tables.join());
    const wrap = q('#canvas-wrap') as HTMLElement;
    const after = doc.defaultView!.getComputedStyle(wrap, '::after');
    const badge = q('.sim-badge') as HTMLElement;
    check(
      `${theme}: the indicator: a solid 2 px inset border that catches no click, and the “Simulation running” label`,
      /inset/.test(after.boxShadow) && /2px/.test(after.boxShadow) && after.pointerEvents === 'none' && !!badge && /Simulation running/.test(badge.textContent || '') && doc.defaultView!.getComputedStyle(badge).borderTopStyle === 'solid',
      after.boxShadow,
    );
    const liveOf = (e: Element | null): Element | null => (e ? e.closest('[aria-live]:not([aria-live="off"]), [role="status"], [role="alert"], [role="log"]') : null);
    check(
      `${theme}: the ticking simulation clock is in no live region (the banner text, the status bar marker); a screen reader hears Playing / Paused and the end only`,
      !!q('#sim-text') && !liveOf(q('#sim-text')) && !!q('#status .sim-marker-text') && q('#status .sim-marker-text')!.closest('[aria-hidden="true"]') !== null && !q('#sim-state-live')!.textContent!.match(/t = /) && q('#sim-ended-live')!.textContent === '',
      `${liveOf(q('#sim-text'))} / ${q('#sim-state-live')!.textContent}`,
    );
    (q('#btn-sim-exit') as HTMLButtonElement).click();
    await tick();
    check(`${theme}: Exit simulation: the end is said once, in the polite live region`, q('#sim-ended-live')!.textContent === 'Simulation stopped.' && q('#sim-ended-live')!.getAttribute('role') === 'status');
    check(
      `${theme}: Exit simulation from srv’s Edit tab: no “Editing is paused” notice or disabled Exit simulation is left, the form takes input, the Objects list can add again; the Edit tab as before, with the last selection (pc1, from Show DNS cache)`,
      !q('.lock-note') && !q('#side-body [data-command="sim.exit"]') && !q('#side-body fieldset[disabled]') && !!q('#side-body input:not([disabled])') &&
        Array.from(doc.querySelectorAll('#outline [data-act="add-entity"]')).every((b) => !(b as HTMLButtonElement).disabled) &&
        q('#side .tabs .active')!.getAttribute('data-tab') === 'edit' && app.session!.state.selected === 'device:pc1',
    );
    check(`${theme}: after the simulation the reserved lines say again that the lease is assigned in a simulation`, Array.from(doc.querySelectorAll('#canvas [data-field="lease"]')).every((t) => t.textContent === 'lease: assigned in a simulation'));
  }
  app.theme.set('dark');
}
