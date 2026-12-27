// Self-test section "protocol-simulation" (src/app/selftest.ts runs it; "#selftest=protocol-simulation" runs it alone).
import { ModelDoc } from '../../editor/document';
import { type SelfTestContext, tick } from './context';

export async function protocolSimulation(ctx: SelfTestContext): Promise<void> {
  const { app, doc, click, q, check } = ctx;
  // ------------------------------------------------ the protocol simulation (protocol-simulation.yaml), in both themes
  for (const theme of ['dark', 'light']) {
    app.theme.set(theme as 'light' | 'dark');
    try {
      doc.defaultView!.sessionStorage.removeItem('netatlas.sim.hidden');
      doc.defaultView!.sessionStorage.removeItem('netatlas.sim.params');
    } catch (e) {
      /* no storage */
    }
    app.loadExampleNamed('protocol-simulation.yaml');
    click('[data-view-btn="physical"]');
    await tick();
    const yamlBefore = app.exportText();
    const undoBefore = (app.mdoc as ModelDoc).canUndo();
    const startBtn = q('#btn-sim-start') as HTMLButtonElement;
    const exitBtn = q('#btn-sim-exit') as HTMLButtonElement;
    const cmd = (id: string): { enabled: boolean; reason?: string } => app.commands.find((c) => c.id === id)!.state(app);
    check(`${theme}: with a model and no simulation, Start simulation… is available and Exit simulation is not (menu and palette agree)`, !startBtn.disabled && exitBtn.disabled && cmd('sim.start').enabled && !cmd('sim.exit').enabled);
    // the previous tab and selection, to come back to after Exit
    app.select('device:core2');
    click('[data-tab="details"]');
    await tick();
    click('#simulate-btn');
    startBtn.click();
    await tick();
    // the start dialog: protocols, senders and parameters, one line each that says what is set; Start and Cancel
    const groups = Array.from(doc.querySelectorAll('#modal .pp-group .pp-gname')).map((g) => g.textContent || '');
    const heads = Array.from(doc.querySelectorAll('#modal .psec-toggle')).map((b) => `${(b.textContent || '').replace('▸', '')}|${b.getAttribute('aria-expanded')}`);
    const lines = ['protos-toggle', 'senders-toggle', 'toggle'].map((id) => q('#sim-pd-' + id)!).map((b) => `${(b.textContent || '').replace('▸', '')}|${b.getAttribute('aria-expanded')}`);
    const onStart = !!doc.activeElement && doc.activeElement.getAttribute('data-value') === 'start' && (q('#sim-pd-protos-list') as HTMLElement).getClientRects().length === 0;
    for (const id of ['protos-toggle', 'toggle']) click('#sim-pd-' + id);
    const bodyKids = Array.from((q('#modal .modal-body') as HTMLElement).children).map((c) => c.className.split(' ')[0]);
    check(
      `${theme}: Start simulation… opens its dialog: protocols, senders and parameters folded to one line each with what is set, the keyboard on Start; opened, the protocols grouped by layer with their counts, every one checked; below, Layer 1 – Physical (8) … Layer 4 – Transport (8), collapsed; Cancel and Start`,
      bodyKids.indexOf('pp') >= 0 && bodyKids.indexOf('pp') < bodyKids.indexOf('psecs') && groups[0] === 'Layer 2 (4 of 4)' && groups.indexOf('Multicast (3 of 3)') > 0 && Array.from(doc.querySelectorAll('#modal input[data-sim-proto]')).every((b) => (b as HTMLInputElement).checked) &&
        lines.join(' ; ') === 'Protocol traffic shown (18 of 18)|false ; Senders (1 of 22): core2|false ; Layer 1–4 parameters (defaults)|false' && onStart && /^ARP\d+ devices$/.test(((q('#sim-pd-protos-p-arp') as HTMLElement).closest('label') as HTMLElement).textContent || '') &&
        heads.join(' ') === 'Layer 1 – Physical (8)|false Layer 2 – Data link (7)|false Layer 3 – Network (8)|false Layer 4 – Transport (8)|false' && (q('#sim-pd-l1') as HTMLElement).hidden && !!q('#modal [data-value="start"].primary') && !!q('#modal [data-value="cancel"]'),
      `${lines.join(' ; ')} ${onStart} | ${groups.join(',')} | ${heads.join(' ')} | ${bodyKids.join(',')}`,
    );
    check(`${theme}: the dialog has the theme’s colours and fits the window; with the parameters collapsed nothing in it scrolls but the protocol list`, (() => {
      const body = q('#modal .modal-body') as HTMLElement;
      return doc.defaultView!.getComputedStyle(q('#modal')!).backgroundColor !== 'rgba(0, 0, 0, 0)' && (q('#modal') as HTMLElement).getBoundingClientRect().right <= doc.documentElement.clientWidth + 1 && body.scrollHeight <= body.clientHeight + 1;
    })());
    // Select all and Clear, for the list and for a group
    click('#sim-pd-protos-none');
    const none = Array.from(doc.querySelectorAll('#modal input[data-sim-proto]')).every((b) => !(b as HTMLInputElement).checked) && q('#modal .pp-count')!.textContent === '(0 of 18)';
    click('#sim-pd-protos-all');
    click('#modal [data-group-none="Traffic"]');
    check(`${theme}: Clear unticks every protocol, Select all ticks them again; a group’s Clear only its own, its count follows`, none && q('#modal .pp-group[data-group="Traffic"] .pp-gcount')!.textContent === '(0 of 4)' && q('#modal .pp-count')!.textContent === '(14 of 18)');
    // Senders: after the protocols, open, with core2 (selected in the diagram) preselected; the parameters below
    {
      const kids = Array.from((q('#modal .modal-body') as HTMLElement).children).map((c) => c.className.split(' ')[0]);
      const tg = q('#sim-pd-senders-toggle') as HTMLElement;
      check(
        `${theme}: Senders between the protocols and the parameters, its summary as its name; core2, selected in the diagram, preselected; grouped by type with counts, icons and L2 / L3 badges`,
        kids.indexOf('pp') < kids.indexOf('snd') && kids.indexOf('snd') < kids.indexOf('psecs') && tg.getAttribute('aria-expanded') === 'false' && (tg.click(), tg.getAttribute('aria-expanded') === 'true') && (tg.textContent || '').replace('▸', '') === 'Senders (1 of 22): core2' &&
          Array.from(doc.querySelectorAll('#sim-pd-senders .snd-fold')).some((b) => /^▸Switches \(1 of \d+\)$/.test(b.textContent || '')) && !!q('#sim-pd-senders .snd-item svg.snd-icon') && !!q('#sim-pd-senders .snd-badge'),
        (tg.textContent || '') + ' ' + kids.join(','),
      );
      click('#sim-pd-senders-all');
    }
    (doc.querySelector('#modal [data-value="start"]') as HTMLElement).click();
    await tick();
    const ctl = app.simController()!;
    ctl.setPlaying(false);
    // (the clock ran for a moment before the pause: the start is read from the log)
    const fresh = ctl.sim.events().some((e) => e.t === 0 && /fresh start: empty ARP, neighbour and MAC tables, every adjacency down/.test(e.detail)) && !ctl.sim.events().some((e) => e.t === 0 && (e.kind === 'table' || (e.kind === 'state' && e.protocol === 'ospf')));
    await tick(50);
    check(
      `${theme}: Start starts it in the simulation layout; now Start is unavailable (“A simulation is already running”) and Exit is available`,
      app.simulationOn() && doc.body.getAttribute('data-sim') === 'on' && startBtn.disabled && /A simulation is already running/.test(startBtn.title) && !exitBtn.disabled && !cmd('sim.start').enabled && cmd('sim.start').reason === 'A simulation is already running' && cmd('sim.exit').enabled,
      startBtn.title,
    );
    const vis = (sel: string): boolean => {
      const e = q(sel) as HTMLElement | null;
      return !!e && e.getClientRects().length > 0 && e.getBoundingClientRect().width > 0;
    };
    check(
      `${theme}: the layout: Simulation setup in place of the Objects list, Actions in place of the Inspector’s tabs, the simulation panel under the diagram (no floating window); each region named by its heading`,
      vis('#sim-setup') && !vis('#outline-body') && vis('#sim-actions') && !vis('#side .tabs') && !vis('#side-body') && vis('#sim-dock') && !app.toolWindowOpen() &&
        q('#outline')!.getAttribute('aria-labelledby') === 'sim-setup-title' && q('#side')!.getAttribute('aria-labelledby') === 'sim-actions-title' && q('#sim-dock')!.getAttribute('aria-labelledby') === 'sim-dock-title' &&
        (q('#sim-dock') as HTMLElement).getBoundingClientRect().top >= (q('#canvas-wrap') as HTMLElement).getBoundingClientRect().bottom - 1 && doc.documentElement.scrollHeight <= doc.documentElement.clientHeight + 1,
    );
    check(
      `${theme}: the setup carries the dialog’s choice: the protocols open at the top (Traffic cleared), the parameters below with every layer collapsed`,
      q('#sim-setup .pp-count')!.textContent === '(14 of 18)' && !ctl.shown.has('icmp') && ctl.shown.has('arp') && Array.from(doc.querySelectorAll('#sim-setup .psec-toggle')).every((b) => b.getAttribute('aria-expanded') === 'false') &&
        (q('#sim-setup .pp') as HTMLElement).compareDocumentPosition(q('#sim-setup .psecs') as HTMLElement) === Node.DOCUMENT_POSITION_FOLLOWING,
    );
    click('#sim-setup-protos-all');
    const sim = ctl.sim;
    check(`${theme}: a fresh start at t = 0: every ARP and MAC table empty, no adjacency up`, fresh);
    check(`${theme}: the setup has Senders after the protocols, collapsed, with its summary; every device a sender: no badges`, q('#sim-setup-senders-toggle')!.getAttribute('aria-expanded') === 'false' && /^▸Senders \(all 22\)$/.test(q('#sim-setup-senders-toggle')!.textContent || '') && !q('#canvas .sim-sender'));
    {
      // each part by name, so a failure says which; read once the panel has settled: its texts are written on a refresh and the
      // status and the log sit side by side only once the dock has its width (a container query), later on a loaded machine
      const panelParts = (): string[] => {
        const bad: string[] = [];
        if (!q('#sim-play')?.classList.contains('primary')) bad.push('Pause not primary');
        if (!q('#sim-step')) bad.push('no Step');
        const speeds = Array.from((q('#sim-speed') as HTMLSelectElement | null)?.options || []).map((o) => o.value).join(' ');
        if (speeds !== '0.1 0.25 0.5 1 2 4') bad.push(`speeds “${speeds}”`);
        if ((q('#sim-pace') as HTMLSelectElement | null)?.value !== 'readable') bad.push(`pacing ${(q('#sim-pace') as HTMLSelectElement | null)?.value}`);
        if (!(q('#sim-skip') as HTMLInputElement | null)?.checked) bad.push('skipping idle time off');
        if (q('#sim-pace-text')?.textContent !== 'Readable · 3–5 s/hop · 1×') bad.push(`pacing text “${q('#sim-pace-text')?.textContent}”`);
        if (!/^t = /.test(q('#sim-time')?.textContent || '')) bad.push(`time “${q('#sim-time')?.textContent}”`);
        if (!q('#sim-exit')) bad.push('no Exit');
        if (!vis('#sd-status') || !vis('#sd-log') || vis('.sd-tabs')) bad.push(`status ${vis('#sd-status')}, log ${vis('#sd-log')}, tabs ${vis('.sd-tabs')}, dock ${Math.round((q('#sim-dock') as HTMLElement).getBoundingClientRect().width)} px`);
        return bad;
      };
      ctl.refresh(true);
      // up to 5 s: CI runs browser suites side by side
      for (let n = 0; n < 500 && panelParts().length; n++) await tick(10);
      const bad = panelParts();
      check(
        `${theme}: the simulation panel: Pause (primary), Step, the state, the speed 0.1×–4×, the pacing (Readable, Proportional), skipping idle time (on), what the pacing is, the time and Exit simulation; the status and the event log side by side`,
        bad.length === 0,
        bad.join('; '),
      );
    }
    // watch ARP resolve and OSPF reach Full
    ctl.runTo(20000);
    // (the panel takes its measured height on the next frames, as the rows are drawn)
    ctl.refresh(true);
    await tick(80);
    {
      // the panel: its header and three rows of each table by default, which is also its minimum
      const b = app.dockBounds();
      const dockH = (q('#sim-dock') as HTMLElement).getBoundingClientRect().height;
      check(`${theme}: the simulation panel is by default its header and three rows of the status and the log (its minimum), lower than the diagram`, b.dflt === b.min && Math.abs(dockH - b.min) < 1.5 && dockH < (q('#canvas-wrap') as HTMLElement).getBoundingClientRect().height, `${dockH} ${JSON.stringify(b)}`);
      // parallel: once the links are up, ARP, OSPF and PIM start together (within a few ms), and what waits says why
      const ev = ctl.sim.events();
      const firstOf = (f: (e: (typeof ev)[number]) => boolean): number => (ev.find(f) || { t: Infinity }).t;
      const starts = [firstOf((e) => e.kind === 'message' && e.what === 'ARP Request'), firstOf((e) => e.kind === 'message' && e.protocol === 'ospf' && e.what === 'Hello'), firstOf((e) => e.kind === 'message' && e.protocol === 'pim' && e.what === 'Hello')];
      check(`${theme}: independent exchanges run in parallel: ARP, OSPF and PIM Hellos start together once the links are up; waits are logged with their reason`, Math.max(...starts) - Math.min(...starts) < 5 && Math.min(...starts) >= 2000 && ev.some((e) => e.kind === 'wait' && / waiting for ARP /.test(e.detail)), starts.join(' '));
    }
    await tick();
    check(`${theme}: ARP resolves before the first unicast packets (requests and replies in the log; entries in the tables)`, sim.events().some((e) => e.protocol === 'arp' && /ARP Reply/.test(e.detail)) && sim.arpTable('core1').length > 0 && sim.arpTable('r1').length > 0);
    check(`${theme}: OSPF reaches Full on the ring`, sim.status().some((s) => s.protocol === 'ospf' && s.name.indexOf('ospf-r1-r3: r1 → r3') === 0 && s.state === 'Full'));
    // the pacing on screen: a little real time, every hop on its way, the clock never past one
    ctl.advance(400);
    ctl.refresh(true);
    const onWay = ctl.pacer.items.filter((it) => it.drawn && !it.f.hidden && it.f.view === 'physical' && ctl.pacer.state(it).phase === 'moving');
    check(`${theme}: labelled dots in the diagram, never more than the limit; no hop on screen has been passed by the simulated clock`, doc.querySelectorAll('#canvas .layer-sim .sim-dot').length <= 48 && onWay.every((it) => sim.now < (it.f.dropped !== undefined ? it.f.dropped : it.f.t0 + it.lat)), String(onWay.length));
    // the device menu and the Actions panel offer the same
    const r = (q('#canvas .node[data-ref="device:core1"]') as Element).getBoundingClientRect();
    app.select('device:core1');
    ctl.diagramClick('device:core1', r.left + 5, r.top + 5);
    await tick();
    const menuItems = Array.from(doc.querySelectorAll('.sim-menu [role="menuitem"]')).map((b) => b.textContent || '');
    check(`${theme}: clicking a Layer 3 switch in the simulation opens a menu there: its tables (ARP, MAC, connections, IGMP / MLD groups, querier election, multicast routes and snooping table), Send network packets…, Stop as sender, Highlight broadcast domain…, Power off, Shut an interface…`, menuItems.join('|') === 'Show ARP table|Show MAC table|Show connections|Send network packets…|Show IGMP / MLD groups|Show querier election|Show multicast routes|Show snooping table|Stop as sender|Highlight broadcast domain…|Power off|Shut an interface…', menuItems.join('|'));
    const acts = Array.from(doc.querySelectorAll('#sim-act-net .sim-ne-h button > span:last-child')).map((b) => b.textContent || '');
    const net = q('#sim-act-net') as HTMLElement;
    check(`${theme}: the Actions panel's Network events: six actions in order (Send network packets, Join multicast group, Leave multicast group, Start multicast stream, Interface actions, Start application), no object list and no table viewer; Active events below them`, acts.join('|') === 'Send network packets|Join multicast group|Leave multicast group|Start multicast stream|Interface actions|Start application' && !q('#sim-obj') && !/Show (ARP|MAC)/.test(net.textContent || '') && !!(net.compareDocumentPosition(q('#sim-act-events') as Node) & Node.DOCUMENT_POSITION_FOLLOWING), acts.join('|'));
    (doc.querySelector('.sim-menu [role="menuitem"]') as HTMLElement).click();
    ctl.runTo(21000);
    await tick();
    const stTab = (): string => (q('#sd-sttabs [aria-pressed="true"]') || { textContent: '' }).textContent || '';
    const st = q('#sim-status-table') as HTMLElement;
    check(`${theme}: Show ARP table: the simulation panel’s status side shows core1’s ARP table (its tab pressed), with column headers, the timers in effect and the timer scale; no floating table`,
      stTab() === 'ARP' && Array.from(st.querySelectorAll('thead th')).slice(0, 8).map((h) => h.textContent).join('|') === 'IP address|MAC address|Interface|VLAN|Type|State|Age|Expires in' && /ARP timeout5 min \(device\)/.test(st.textContent || '') && /Timer scalereal time/.test(st.textContent || '') && st.querySelectorAll('tbody tr[data-ip]').length > 0 && /\(simulated\)/.test(st.textContent || '') && !doc.querySelector('.sim-table-panel'));
    ctl.showTable('mac', 'acc-sw');
    await tick();
    check(`${theme}: Show MAC table of acc-sw: acc-sw is selected, its MAC table shown: MAC, VLAN, port, type, age, expires in; the aging time with its default`, app.session!.state.selected === 'device:acc-sw' && stTab() === 'MAC' && Array.from(st.querySelectorAll('thead th')).map((h) => h.textContent).join('|') === 'MAC address|VLAN|Port|Type|Age|Expires in' && /MAC aging time2 min \(device\)/.test(st.textContent || '') && st.querySelectorAll('tbody tr[data-mac]').length > 0);
    // the protocols shown change during the simulation without a restart
    const tBefore = sim.now;
    const arpBox = q('#sim-setup input[data-sim-proto="arp"]') as HTMLInputElement;
    arpBox.click();
    await tick();
    check(`${theme}: hiding ARP during the simulation: no restart, the same time, the table stays and keeps its entries; the log says hidden events still happen`, sim.now === tBefore && stTab() === 'MAC' && sim.arpTable('core1').length > 0 && /of hidden protocols not listed \(they still run\)/.test(q('#sim-log-note')!.textContent || '') && !ctl.shown.has('arp'));
    click('#sim-setup-protos-all');
    await tick();
    check(`${theme}: Select all shows every protocol again`, ctl.protocolEntries().every((e) => ctl.shown.has(e.id)) && arpBox.checked);
    ctl.showStatus();
    // fail the ring link from the diagram's menu: r3 notices at once, r1 when the dead interval expires; the traffic moves via r2
    const cab = (q('#canvas g.cable[data-ref="link:l-carrier-r3"]') as Element).getBoundingClientRect();
    ctl.diagramClick('link:l-carrier-r3', cab.left + cab.width / 2, cab.top + cab.height / 2);
    await tick();
    check(`${theme}: clicking a cable in the simulation offers Fail link and Highlight broadcast domain (no flapping: an interface's action)`, Array.from(doc.querySelectorAll('.sim-menu [role="menuitem"]')).map((b) => b.textContent).join('|') === 'Fail link|Highlight broadcast domain');
    (doc.querySelector('.sim-menu [role="menuitem"]') as HTMLElement).click();
    await tick();
    const tf = sim.now;
    ctl.runTo(tf + 45000);
    await tick();
    const dead = sim.events().find((e) => e.t > tf && e.device === 'r1' && /dead interval expired/.test(e.detail));
    const rerouted = sim.events().some((e) => e.t > tf && e.kind === 'route' && e.device === 'r2' && /10\.10\.10\.21 → 10\.30\.0\.10/.test(e.detail));
    check(`${theme}: failed: the dead interval expires at r1, and the users’ traffic is rerouted via r2; the Actions panel lists it with Restore`, !!dead && rerouted && (q('#sim-events li[data-ref="link:l-carrier-r3"] button') || { textContent: '' }).textContent === 'Restore', `dead ${!!dead} rerouted ${rerouted} down ${sim.downRefs().join(',')} t ${tf}→${sim.now}: ${q('#sim-failed')!.textContent}`);
    check(`${theme}: the diagram marks the failed cable (down); the banner says so`, !!q('#canvas [data-ref="link:l-carrier-r3"].sim-down') && /1 network event/.test(q('#sim-text')!.textContent || ''), q('#sim-text')!.textContent || '');
    // the table timers faster: entries age; the MAC entries are relearned on the new path after another failure
    (q('#sim-scale') as HTMLSelectElement).value = '60';
    (q('#sim-scale') as HTMLSelectElement).dispatchEvent(new Event('change', { bubbles: true }));
    ctl.showTable('mac', 'acc-sw');
    ctl.runTo(sim.now + 30000);
    await tick();
    check(`${theme}: at a timer scale of 1:60 entries age out or are refreshed (core1’s 300 s timeout is 5 s here), and the tables say so`, sim.events().some((e) => e.device === 'core1' && e.kind === 'table' && /refreshing|expired/.test(e.detail)) && /1:60/.test(st.textContent || ''));
    const coreMac = sim.ifaceMac('core1', 'Vlan10')!;
    const before = sim.macTable('acc-sw').find((x) => x.mac === coreMac);
    ctl.failLink('link:l-acc-core1');
    ctl.runTo(sim.now + 15000);
    await tick();
    const after = sim.macTable('acc-sw').find((x) => x.mac === coreMac);
    check(`${theme}: several events at once (a second failed cable); acc-sw learns core1’s MAC on the new path`, sim.netEvents().filter((e) => e.kind === 'fail').length === 2 && !!after && after.port === 'up2' && /up2/.test(st.textContent || ''), `${before && before.port} → ${after && after.port}`);
    ctl.restoreLink('link:l-acc-core1');
    ctl.restoreLink('link:l-carrier-r3');
    ctl.runTo(sim.now + 60000);
    const notFull = sim.status().filter((s) => s.protocol === 'ospf' && s.state !== 'Full' && !/ospf-cores/.test(s.name)).map((s) => s.name + ' ' + s.state);
    check(`${theme}: Restore link: the adjacencies form again with their full handshake`, !notFull.length, notFull.join('; '));
    // Interface actions: the device and interface chosen in the form (no selection needed), Start flapping there; Power off from the diagram
    const rxEnd = app.session!.model.index.links.get('l-rx')!.a;
    click('#sim-ne-iface-toggle');
    const setv = (id: string, v: string): void => {
      const e = q('#' + id) as HTMLSelectElement;
      e.value = v;
      e.dispatchEvent(new Event('change', { bubbles: true }));
    };
    setv('sim-i-dev', rxEnd.device);
    setv('sim-i-if', rxEnd.iface as string);
    click('#sim-i-flap');
    ctl.powerOff('br');
    await tick();
    const flapRow = q('#sim-events li[data-kind="flap"]') as HTMLElement | null;
    const evRows = Array.from(doc.querySelectorAll('#sim-events li[data-ref]')).map((li) => li.getAttribute('data-ref') + '|' + ((li.querySelector('button') || { textContent: '' }).textContent || ''));
    check(`${theme}: Interface actions: Start flapping for the interface chosen in the form: an event in progress with Stop flapping; Power off from the diagram: listed with Power on; the device is marked down`, !!flapRow && flapRow.getAttribute('data-status') === 'running' && !!flapRow.querySelector('button[data-op="stop"]') && evRows.indexOf('device:br|Power on') >= 0 && !!q('#canvas [data-ref="device:br"].sim-down') && /Active events \(\d\)/.test(q('#sim-act-events-h')!.textContent || ''), evRows.join(', '));
    (q('#sim-events li[data-ref="device:br"] button') as HTMLElement).click();
    ctl.stopFlap(`iface:${rxEnd.device}:${rxEnd.iface}`);
    ctl.runTo(sim.now + 70000);
    await tick();
    check(`${theme}: Power on: br boots for its boot time and its sessions start afresh; the flapping stopped is listed as stopped`, sim.events().some((e) => e.device === 'br' && /br has booted/.test(e.detail)) && !sim.netEvents().length && sim.actions().some((v) => v.kind === 'flap' && v.status === 'stopped'));
    // the setup's parameters: a change applies at once, is logged, and its collapsed layer says so
    (q('#sim-pw-l3-btn') as HTMLElement).click();
    const ttl = q('#sim-pw-ttl') as HTMLInputElement;
    ttl.value = '32';
    ttl.dispatchEvent(new Event('input', { bubbles: true }));
    ttl.dispatchEvent(new Event('change', { bubbles: true }));
    (q('#sim-pw-l3-btn') as HTMLElement).click();
    await tick();
    check(`${theme}: a parameter changed in the setup applies at once, is written to the event log, and its layer says “· 1 modified” while collapsed`, sim.params.simValue('ttl') === 32 && sim.events().some((e) => e.detail === 'Parameter changed: Default TTL / hop limit 64 → 32 (simulation)') && !!q('[data-param-row~="ttl"].modified') && q('#sim-pw-l3-btn')!.textContent === '▸Layer 3 – Network (8) · 1 modified' && q('#sim-pw-l3-btn')!.getAttribute('aria-expanded') === 'false');
    (q('#sim-pw-reset-all') as HTMLElement).click();
    await tick();
    // a device's Simulation section stays editable during the simulation (in the Actions panel); the change applies there; Undo takes it back
    app.select('device:core1');
    await tick();
    const simSec = q('#sim-act-attrs #fg-simulation') as HTMLElement | null;
    check(`${theme}: the selected device’s Simulation section is in the Actions panel, once (collapsed, its count in its name)`, !!simSec && /^Simulation \(\d+\)$/.test(simSec.textContent || '') && simSec.getAttribute('aria-expanded') === 'false' && doc.querySelectorAll('#fg-simulation').length === 1, simSec ? `${simSec.textContent} ${simSec.getAttribute('aria-expanded')}` : 'none');
    if (simSec) {
      simSec.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
      simSec.click();
      await tick();
      const f = q('#sim-attr-mac_aging') as HTMLInputElement;
      f.value = '90';
      f.dispatchEvent(new Event('change', { bubbles: true }));
      await tick();
      const changed = /mac_aging: 90/.test(app.exportText()) && sim.events().some((e) => e.detail === 'Parameter changed: MAC aging time on core1 5 min → 90 s (device)');
      app.undo();
      await tick();
      check(`${theme}: an override there is written to the model, applies at once (logged as device), and Undo takes it back during the simulation`, changed && !/mac_aging: 90/.test(app.exportText()) && sim.events().some((e) => e.detail === 'Parameter changed: MAC aging time on core1 90 s → 5 min (default)'));
    }
    // Layers 3 and 4: the storm of the lab's loop warned of; the dots' shapes; the packet inspector and Follow message; Send test; a broadcast domain; connections and sessions
    const storm = q('#sim-storm') as HTMLElement;
    const sc = doc.defaultView!.getComputedStyle(storm);
    check(`${theme}: the lab’s loop without spanning tree storms: the banner and the simulation panel warn (an alert, in the error colour)`, /⚠ broadcast storm in VLAN 1/.test(q('#sim-text')!.textContent || '') && !storm.hidden && storm.getAttribute('role') === 'alert' && sc.color !== sc.backgroundColor && /l-lab-/.test(storm.textContent || ''), storm.textContent || '');
    check(`${theme}: the dots’ shapes are explained: a circle unicast, a square broadcast, a diamond multicast`, doc.querySelectorAll('#sim-shapes svg').length === 3 && /unicast.*broadcast.*multicast/.test(q('#sim-shapes')!.textContent || ''));
    ctl.advance(300);
    const fi = ctl.pacer.items.find((it) => !!it.f.hdr && it.f.view === 'physical' && it.drawn);
    const fl = fi ? fi.f : sim.allFlights.filter((f) => !!f.hdr && f.view === 'physical').slice(-1)[0];
    ctl.setPlaying(true);
    if (fl) ctl.inspectFlight(fl.id);
    await tick();
    const pi = q('.sim-table-panel[data-table="packet"]') as HTMLElement | null;
    const piHeads = pi ? Array.from(pi.querySelectorAll('.pi-layer h4')).map((h) => h.textContent || '') : [];
    check(`${theme}: a dot opens the packet inspector (its frame layer by layer, then its timing and its fidelity, inside the window) and pauses the simulation`, !!fl && !!pi && piHeads[0] === 'Layer 2 – Ethernet' && piHeads.slice(-3).join() === 'Payload,Timing,Fidelity' && /Waited for/.test(pi.textContent || '') && /Destination MAC/.test(pi.textContent || '') && pi.getBoundingClientRect().right <= doc.documentElement.clientWidth + 1 && !ctl.playing && q('#sim-play')!.textContent === 'Play', piHeads.join(', '));
    if (pi && fi) {
      (pi.querySelector('#pi-follow') as HTMLElement).click();
      await tick();
      check(`${theme}: Follow message: its conversation alone sets the pace; the simulation panel says so, with Stop following`, !!ctl.pacer.follow && ctl.pacer.follow.key === fi.key && !(q('#sim-follow') as HTMLElement).hidden && /^Following /.test(q('#sim-follow-text')!.textContent || '') && q('#pi-follow')!.textContent === 'Stop following');
      click('#sim-follow-stop');
    }
    if (q('.sim-table-panel[data-table="packet"] .st-close')) (q('.sim-table-panel[data-table="packet"] .st-close') as HTMLElement).click();
    ctl.sendTestFrom('pc1');
    await tick();
    const tSent = ctl.sendTest({ from: 'pc1', to: 'srv', kind: 'tcp', port: 22 });
    ctl.runTo(sim.now + 3000);
    await tick();
    check(`${theme}: Send network packets… from pc1 (its menu): the Actions panel’s form with pc1; a TCP connection to a closed port of srv is refused (RST), listed in Active events`, (q('#sim-t-from') as HTMLSelectElement).value === 'pc1' && /^Test sent/.test(tSent) && /connection refused: RST from 10\.30\.0\.10 \(srv\)/.test((q('#sim-events li[data-kind="send"]') || { textContent: '' }).textContent || ''), (q('#sim-events li[data-kind="send"]') || { textContent: '' }).textContent || '');
    {
      // a Send test's messages are marked Test (the SYN, the RST), in the log too; paused, Send sends now and waits for Play; Send and play plays
      const t = sim.tests()[0];
      const marked = sim.events().filter((e) => e.test === t.id && e.kind === 'message').map((e) => e.what);
      // (the log lists its newest events: filtered to the test's two ends, so the test's rows are among them whatever else ran)
      const lf = q('#sim-log-filter') as HTMLInputElement;
      lf.value = 'pc1 srv';
      lf.dispatchEvent(new Event('input'));
      ctl.refresh(true);
      await tick();
      const tags = doc.querySelectorAll('#sd-log .sim-test-tag').length;
      lf.value = '';
      lf.dispatchEvent(new Event('input'));
      const was = ctl.playing;
      ctl.setPlaying(false);
      const at = ctl.t;
      const m1 = ctl.sendTest({ from: 'pc1', to: 'srv', kind: 'icmp' });
      await tick();
      const sp = q('#sim-t-sendplay') as HTMLElement;
      const pausedOk = /^Sent at t = .* It starts when the simulation plays\.$/.test(m1) && ctl.t === at && sim.tests()[0].started === at && !sp.hidden && ctl.drawItems().some((d) => d.test);
      const m2 = ctl.sendTest({ from: 'pc1', to: 'srv', kind: 'icmp' }, true);
      await tick();
      const playOk = ctl.playing && sp.hidden && /^Test sent at t = /.test(m2);
      ctl.setPlaying(was);
      check(
        `${theme}: a Send test’s messages are marked Test (the SYN and the RST, in the log too); paused, Send sends at the current time and says it starts on Play; Send and play sends and plays`,
        marked.indexOf('TCP SYN') >= 0 && marked.indexOf('TCP RST') >= 0 && tags > 0 && pausedOk && playOk,
        `${marked.join(',')} · ${tags} tags · ${m1} · ${m2}`,
      );
    }
    ctl.highlightDomain({ dev: 'lab-h', iface: 'eth0' });
    await tick();
    const on = Array.from(doc.querySelectorAll('#canvas .node.bc-on')).map((n) => n.getAttribute('data-ref')).sort().join(',');
    check(`${theme}: Highlight broadcast domain of the lab host: its two switches and itself, the rest dimmed`, !!q('svg.has-bcdomain') && on === 'device:lab-h,device:lab-sw1,device:lab-sw2' && !!q('#canvas .node.bc-off'), on);
    ctl.clearDomain();
    await tick();
    ctl.showTable('conn', 'srv');
    await tick();
    const conn = !!q('#sim-status-table tr[data-state="LISTEN"]');
    ctl.showTable('fw', 'fw1');
    await tick();
    check(`${theme}: srv’s connections (its open port) and fw1’s session table, with its policy at the top`, conn && /Reject/.test((q('#sim-status-table .st-timers') || { textContent: '' }).textContent || ''));
    // multicast: the receivers get their streams; the tables; a join from a host's menu
    ctl.showTable('mroute', 'r1');
    await tick();
    const mrt = st.textContent || '';
    ctl.showTable('snoop', 'acc-sw');
    await tick();
    const snt = st.textContent || '';
    check(`${theme}: multicast: r1’s multicast routes (the RP, (*, G) and (S, G)), acc-sw’s snooping table, the members receiving`, /RP for 239\.1\.1\.1: 10\.255\.0\.1 \(r1\)/.test(mrt) && /\(\*, 239\.1\.1\.1\)/.test(mrt) && /239\.1\.1\.1/.test(snt) && sim.status().some((x) => x.name === 'pc1 member of 239.1.1.1' && x.state === 'Receiving'), sim.status().filter((x) => x.protocol === 'igmp').map((x) => x.name + ' ' + x.state).join('; '));
    ctl.multicastFrom('pc2', 'join');
    await tick();
    const jmsg = ctl.joinGroup('pc2', 'eth0', '239.4.4.4', []);
    await tick();
    check(`${theme}: Join multicast group… from a host's menu: that form opens with the host; the join listed, with Leave group`, (q('#sim-j-dev') as HTMLSelectElement).value === 'pc2' && q('#sim-ne-join-toggle')!.getAttribute('aria-expanded') === 'true' && /^pc2:eth0 → 239\.4\.4\.4: joining at t = /.test(jmsg) && !!q('#sim-events li[data-kind="join"] button[data-op="leave"]'), jmsg);
    (q('#sim-events li[data-kind="join"] button[data-op="leave"]') as HTMLElement).click();
    await tick();
    // the packet inspector pauses while in use: from a log message, then closed: playing again
    {
      ctl.setPlaying(true);
      const msg = q('#sim-log-table .sim-msg-btn') as HTMLElement | null;
      if (msg) msg.click();
      await tick();
      const paused = !ctl.playing && ctl.pausedBy === 'inspector' && q('#sim-state')!.textContent === 'Paused: inspecting packet';
      const pi = q('.sim-table-panel[data-table="packet"] .st-close') as HTMLElement | null;
      if (pi) pi.click();
      await tick();
      check(`${theme}: a log message opens the packet inspector and pauses (“Paused: inspecting packet”); closing it plays again`, !!msg && paused && ctl.playing && q('#sim-state')!.textContent === 'Playing');
      ctl.setPlaying(false);
    }
    // Senders during the simulation: pc1 alone; its badge; the others' messages counted, not listed
    {
      ctl.setSenders(['pc1']);
      ctl.runTo(sim.now + 6000);
      await tick();
      const { list, bySender } = ctl.logEvents();
      check(
        `${theme}: pc1 as the only sender: its badge, only its exchanges in the log (and those of Network events, always listed; the others counted), the change logged; every device again: no badge`,
        Array.from(doc.querySelectorAll('#canvas .sim-sender')).map((x) => x.getAttribute('data-sender')).join() === 'pc1' && list.filter((e) => e.kind === 'message' && e.t > sim.now - 6000).every((e) => e.sender === 'pc1' || e.origin === 'pc1' || e.test !== undefined) && bySender > 0 &&
          /messages from non-senders hidden/.test(q('#sim-log-note')!.textContent || '') && sim.events().some((e) => e.detail === 'Senders changed: pc1') && (q('#sim-setup-senders-toggle')!.textContent || '').indexOf('Senders (1 of 22): User PC') >= 0,
      );
      ctl.setSenders(app.session!.model.devices.map((x) => x.id));
      await tick();
    }
    // an export: a still picture with labelled arrows and the note; no sender or receiver marks
    ctl.advance(200);
    ctl.refresh(true);
    const svg = app.exportSvg();
    check(`${theme}: an export during the simulation: “Protocol simulation, t = …”, a still picture (arrows with labels, no moving dots, no marks of the moment)`, /Protocol simulation, t = /.test(svg) && !/class="sim-dot"/.test(svg) && !/sim-tx|sim-rx|sim-pulse|sim-trail/.test(svg));
    // Exit: the layout as before (the Details tab, core1 still selected: the last selection), the model unchanged, nothing to undo
    exitBtn.click();
    await tick();
    check(
      `${theme}: Exit simulation: the Objects list and the Inspector’s tabs again (the Details tab as before), the panel gone, Start available again; the model is as before (the Simulation edit was undone) and has no new undo step`,
      !app.simulationOn() && !doc.body.hasAttribute('data-sim') && vis('#outline-body') && vis('#side .tabs') && !vis('#sim-dock') && !vis('#sim-setup') && q('#side .tabs .active')!.getAttribute('data-tab') === 'details' && q('#side')!.getAttribute('aria-label') === 'Inspector' &&
        !doc.querySelector('.sim-table-panel') && !startBtn.disabled && app.exportText() === yamlBefore && (app.mdoc as ModelDoc).canUndo() === undoBefore,
    );
  }
}
