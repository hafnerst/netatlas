// Self-test section "analyze-view" (src/app/selftest.ts runs it; "#selftest=analyze-view" runs it alone).
import { deviceTypeLine } from '../../model/device-types';
import { type SelfTestContext, tick } from './context';

export async function analyzeView(ctx: SelfTestContext): Promise<void> {
  const { app, doc, click, q, check } = ctx;
  // ------------------------------------------------ the one Analyze view: on / off, what breaks, weak spots, addressing
  {
    app.loadExampleNamed('enterprise-wan.yaml');
    click('[data-view-btn="physical"]');
    await tick();
    const yamlBefore = app.exportText();
    const undoBefore = app.mdoc!.canUndo();
    const m = app.session!.model;
    click('#analyze-btn');
    click('#btn-analyze');
    await tick();
    const sw = (ref: string): HTMLElement => q(`#onoff-list [data-onoff="${ref}"]`) as HTMLElement;
    const switches = (): HTMLElement[] => Array.from(doc.querySelectorAll('#onoff-list [role="switch"]')) as HTMLElement[];
    check(
      'Analyze opens one view at once, no overview page and no option list: On / off on the left, What breaks and Weak spots on the right, Addressing at the bottom; every device and cable has a switch (role switch, aria-checked) and all are on',
      app.analyzeTask() === 'analyze' && switches().length === m.failureDomains.length + m.devices.length + m.links.length && switches().every((s) => s.getAttribute('aria-checked') === 'true') && !!q('#ws-an-right #onoff-breaks-h') && !!q('#ws-an-right #onoff-weak-h') && !!q('#ws-an-dock #an-addressing') && !q('[data-an-task]'),
      `${switches().length} switches / ${m.failureDomains.length + m.devices.length + m.links.length}`,
    );
    check('nothing is off: the empty state says so, there is no banner, the chips count All, Domains, Devices, Cables and Off 0', /Everything is on\. Turn something off to see what breaks\./.test(q('#ws-an-right')!.textContent || '') && !q('#onoff-banner .onoff-banner') && (q('[data-onoff-chip="off"]')!.textContent || '') === 'Off 0' && (q('[data-onoff-chip="all"]')!.textContent || '') === `All ${m.failureDomains.length + m.devices.length + m.links.length}` && (q('[data-onoff-chip="domains"]')!.textContent || '') === `Domains ${m.failureDomains.length}` && (q('[data-onoff-chip="devices"]')!.textContent || '') === `Devices ${m.devices.length}`);
    // a failure domain: one switch for all its members, partly off when a member is back on, and the lines about services
    const dom = 'domain:hq-core-room';
    sw(dom).focus();
    sw(dom).click();
    await tick();
    const whole = [app.offRefs().join(), sw(dom).getAttribute('aria-checked'), sw('device:hq-core1').getAttribute('aria-checked'), doc.activeElement === sw(dom)].join(' ');
    check('a failure domain has one switch at the top of the list: it turns its members off together and keeps the focus', switches()[0].getAttribute('data-onoff') === dom && whole === 'device:hq-core1,device:hq-core2 false false true', whole);
    check('What breaks says that no service is lost for a device that is still up, when that is so', /No service of the model is lost/.test((q('[data-onoff-served]') || { textContent: '' }).textContent || ''), (q('[data-onoff-served]') || { textContent: 'nothing' }).textContent || '');
    for (let n = 0; n < 400 && q('#ws-an-right [data-weak-counting]'); n++) await tick();
    const room = q('#ws-an-right [data-weak-row="domain:hq-core-room"]');
    check('the failure domain is a weak spot of its own, by its name, and its button turns all of it back on', !!room && /^Failure domain /.test(room.textContent || '') && /Turn on/.test((q('#ws-an-right [data-weak="domain:hq-core-room"]') || { textContent: '' }).textContent || ''), room ? room.textContent || '' : 'not listed');
    sw('device:hq-core1').click();
    await tick();
    check('with a part of the domain back on, its switch is on and says how much is off', sw(dom).getAttribute('aria-checked') === 'true' && /1 of 2 off/.test(sw(dom).textContent || ''), sw(dom).textContent || '');
    app.turnAllOn();
    await tick();
    check('the Domains chip lists only the failure domains', (click('[data-onoff-chip="domains"]'), switches().length === m.failureDomains.length && switches().every((s) => /^domain:/.test(s.getAttribute('data-onoff') || ''))));
    click('[data-onoff-chip="all"]');
    await tick();
    // a switch
    const dev = m.devices[0].id;
    sw('device:' + dev).click();
    await tick();
    check(
      'turning a device off: its switch is off (aria-checked false), the banner names it and says it is a what-if (the model is not changed) with Turn all back on, the diagram marks it, the focus stays on the switch',
      sw('device:' + dev).getAttribute('aria-checked') === 'false' && /1 thing off: /.test(q('#onoff-banner')!.textContent || '') && new RegExp(dev).test(q('#onoff-banner')!.textContent || '') && /What-if only: the model is not changed\./.test(q('#onoff-banner')!.textContent || '') && !!q('#onoff-reset') && !!q(`#viewport [data-ref="device:${dev}"].an-off`) && doc.activeElement === sw('device:' + dev),
    );
    check('What breaks: Lost, Rerouted and Kept as counts and one sentence, from the what-if; (Off 1) in the chips', ['lost', 'rerouted', 'kept'].every((k) => !!q(`[data-onoff-count="${k}"]`)) && /^With .* off: /.test(q('#onoff-sentence')!.textContent || '') && (q('[data-onoff-chip="off"]')!.textContent || '') === 'Off 1', q('#onoff-sentence')?.textContent || '');
    check('it is a view state: the model is unchanged, no undo step was added, the file is not marked changed', app.exportText() === yamlBefore && app.mdoc!.canUndo() === undoBefore);
    // a second thing, several off at once
    const link = m.links[0].id;
    app.turnOff('link:' + link);
    await tick();
    check('several things can be off: the banner counts them and names the cable as a cable', /2 things off: /.test(q('#onoff-banner')!.textContent || '') && new RegExp('cable ' + link).test(q('#onoff-banner')!.textContent || '') && !!q(`#viewport [data-ref="link:${link}"].an-off`));
    // Ctrl+Z: the last step, a view state
    doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }));
    await tick();
    check('Ctrl+Z puts the cable back (the step of the view, not of the model); Ctrl+Y turns it off again', app.offRefs().join() === 'device:' + dev && app.mdoc!.canUndo() === undoBefore && (doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'y', ctrlKey: true, bubbles: true, cancelable: true })), app.offRefs().length === 2));
    await tick();
    // the filter and the chips
    const search = q('#onoff-search') as HTMLInputElement;
    search.value = dev;
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    const narrowed = switches().length;
    search.value = '';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    click('[data-onoff-chip="off"]');
    await tick();
    check('the search narrows the list; the Off chip lists only what is off', narrowed >= 1 && narrowed < m.devices.length + m.links.length && switches().length === 2 && switches().every((s) => s.getAttribute('aria-checked') === 'false') && q('[data-onoff-chip="off"]')!.getAttribute('aria-pressed') === 'true');
    click('[data-onoff-chip="all"]');
    // the diagram toggles too: a click on a device box
    const other = m.devices[1].id;
    const box = q(`#viewport g[data-ref="device:${other}"]`) as unknown as Element;
    const r = box.getBoundingClientRect();
    const at = { bubbles: true, cancelable: true, button: 0, pointerId: 41, isPrimary: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    box.dispatchEvent(new PointerEvent('pointerdown', at));
    box.dispatchEvent(new PointerEvent('pointerup', at));
    await tick();
    check('a click on a device in the diagram turns it off (and selects it); a second click turns it on again', app.offRefs().indexOf('device:' + other) >= 0 && app.session!.state.selected === 'device:' + other && (box.dispatchEvent(new PointerEvent('pointerdown', at)), box.dispatchEvent(new PointerEvent('pointerup', at)), app.offRefs().indexOf('device:' + other) < 0));
    // Space on the selection
    app.select('device:' + other);
    (q('#canvas') as unknown as HTMLElement).focus();
    doc.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
    await tick();
    const spaced = app.offRefs().indexOf('device:' + other) >= 0;
    // Shift+Space: everything back on
    doc.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', shiftKey: true, bubbles: true, cancelable: true }));
    await tick();
    check('Space turns the selection off, Shift+Space turns all back on (the banner goes, the empty state is back)', spaced && app.offRefs().length === 0 && !q('#onoff-banner .onoff-banner') && /Everything is on/.test(q('#ws-an-right')!.textContent || ''));
    app.turnOff('device:' + dev);
    await tick();
    (q('#onoff-reset') as HTMLElement).click();
    await tick();
    check('Turn all back on in the banner resets everything; the focus goes to the search', app.offRefs().length === 0 && !q('#onoff-banner .onoff-banner') && doc.activeElement === q('#onoff-search'));
    // the keyboard: one Tab stop in the list, arrows, Home / End, typing finds, Esc empties the search, the focus is kept
    {
      const key = (target: Element, k: string, init: KeyboardEventInit = {}): KeyboardEvent => {
        const ev = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init });
        target.dispatchEvent(ev);
        return ev;
      };
      const stops = (): HTMLElement[] => switches().filter((s) => s.tabIndex === 0);
      check('the switch list is one Tab stop (roving tabindex): exactly one switch (the one last used) has tabindex 0', stops().length === 1 && switches().filter((s) => s !== stops()[0]).every((s) => s.tabIndex === -1));
      switches()[0].focus();
      key(switches()[0], 'ArrowDown');
      check('ArrowDown moves the focus to the next switch and it becomes the Tab stop', doc.activeElement === switches()[1] && stops().length === 1 && stops()[0] === switches()[1]);
      key(switches()[1], 'End');
      check('End goes to the last switch, Home to the first', doc.activeElement === switches()[switches().length - 1] && (key(doc.activeElement!, 'Home'), doc.activeElement === switches()[0]));
      // Space on a focused switch is the switch’s own: the global Space shortcut (the selection) never fires
      app.select('device:' + dev);
      const before = app.offRefs().length;
      const sp = key(switches()[0], ' ');
      const inp = key(q('#onoff-search')!, ' ');
      check('Space on a focused switch or in the search never reaches the global shortcut (nothing is turned off, the key is not taken)', app.offRefs().length === before && !sp.defaultPrevented && !inp.defaultPrevented);
      app.select(null);
      // a letter goes to the search
      key(switches()[0], 'c');
      await tick();
      const search = q('#onoff-search') as HTMLInputElement;
      check('typing a letter in the list goes to the search, which has the focus, and filters the list', doc.activeElement === search && search.value === 'c' && switches().length > 0 && switches().length < m.devices.length + m.links.length);
      // Esc empties the search first and does not leave Analyze
      const esc = key(search, 'Escape');
      await tick();
      check('Esc in the search empties it (the whole list is back) and does not leave Analyze', search.value === '' && esc.defaultPrevented && switches().length === m.failureDomains.length + m.devices.length + m.links.length && app.workspace() === 'analyze' && doc.activeElement === search);
      // the focus is kept when the row is drawn again (a toggle with the keyboard, an undo)
      switches()[2].focus();
      const ref2 = switches()[2].getAttribute('data-onoff') as string;
      switches()[2].click();
      await tick();
      check('after a toggle the focus is on the same switch (the list was drawn again) and it is the Tab stop', doc.activeElement === sw(ref2) && sw(ref2).tabIndex === 0 && sw(ref2).getAttribute('aria-checked') === 'false');
      app.undo();
      await tick();
      check('Undo from the keyboard puts it back and the focus stays on that switch', app.offRefs().length === 0 && doc.activeElement === sw(ref2));
      // the switch’s name: name, kind, state
      const d0 = m.devices.slice().sort((a, b) => (a.id < b.id ? -1 : 1))[0];
      check('a switch reads “name, kind, state”; a cable “cable name, state”', sw('device:' + d0.id).getAttribute('aria-label') === `${d0.id}, ${deviceTypeLine(d0)}, on` && new RegExp('^cable [^,]+, on$').test(sw('link:' + m.links[0].id).getAttribute('aria-label') || ''), sw('device:' + d0.id).getAttribute('aria-label') || '');
      // the live region: said when it changes, not on a render that changes nothing
      const live = q('#onoff-live') as HTMLElement;
      check('a polite live region exists outside the panes and says nothing while everything was always on', live.getAttribute('aria-live') === 'polite' && !!live.getAttribute('role') && live.parentElement === doc.body);
      let writes = 0;
      const mo = new MutationObserver((l) => (writes += l.length));
      mo.observe(live, { childList: true, characterData: true, subtree: true });
      app.turnOff('device:' + dev);
      await tick();
      const first1 = writes;
      const heard = live.textContent || '';
      (q('[data-onoff-chip="devices"]') as HTMLElement).click();
      (q('[data-onoff-chip="all"]') as HTMLElement).click();
      await tick();
      const again = writes - first1;
      mo.disconnect();
      check('turning something off is announced once (the banner and the summary); a render that changes nothing is not announced again', first1 > 0 && new RegExp('1 thing off: ' + dev).test(heard) && /paths|path/.test(heard) && live.textContent === heard && again === 0, `${first1} writes, then ${again}; heard: ${heard}`);
      app.turnAllOn();
      await tick();
      check('turning all back on is announced', /Everything is on/.test(live.textContent || ''));
    }
    // weak spots
    const rows = Array.from(doc.querySelectorAll('#ws-an-right [data-weak-row]')) as HTMLElement[];
    const first = rows[0];
    const btn = first ? (first.querySelector('[data-weak]') as HTMLElement | null) : null;
    check('Weak spots lists the single points of failure, most impact first, each saying what it takes down, with a Turn off', rows.length > 0 && !!btn && /Turn off/.test(btn.textContent || '') && /cuts off|down|lost/.test(first.textContent || '') && rows.length <= 40, `${rows.length} rows`);
    if (btn) {
      btn.click();
      await tick();
      const again = q(`#ws-an-right [data-weak="${first.getAttribute('data-weak-row')}"]`) as HTMLElement;
      check('Turn off on a weak spot flips its switch in the list (and the answer appears at once); the button now says Turn on, and the focus stays on it', app.offRefs().length >= 1 && /Turn on/.test(again.textContent || '') && !!q('#onoff-banner .onoff-banner') && !!q('[data-onoff-count="lost"]') && doc.activeElement === again && app.exportText() === yamlBefore);
      again.click();
      await tick();
      check('… Turn on puts it back', app.offRefs().length === 0 && /Turn off/.test((q(`#ws-an-right [data-weak="${first.getAttribute('data-weak-row')}"]`) as HTMLElement).textContent || ''));
    }
    // a model without a weak spot: the green empty state
    app.loadText(
      'netatlas: 1\ntitle: Ring\ndevices:\n  - {id: r1, type: router, interfaces: [{id: a}, {id: b, ip: 10.0.0.1/30}]}\n  - {id: r2, type: router, interfaces: [{id: a, ip: 10.0.0.2/30}, {id: b}]}\n  - {id: r3, type: router, interfaces: [{id: a}, {id: b}]}\nlinks:\n  - {id: l1, a: "r1:b", b: "r2:a"}\n  - {id: l2, a: "r2:b", b: "r3:a"}\n  - {id: l3, a: "r3:b", b: "r1:a"}\n',
      'ring.yaml',
    );
    await tick();
    app.openAnalyze();
    await tick();
    for (let n = 0; n < 200 && q('#ws-an-right [data-weak-counting]'); n++) await tick();
    check('Weak spots: a ring has none, and the section says so with a mark (the empty state, not a blank)', !!q('#ws-an-right [data-onoff-none]') && /No single device or line takes anything down on its own\./.test(q('#ws-an-right [data-onoff-none]')!.textContent || '') && !q('#ws-an-right [data-weak-row]'));
    // nothing works even with everything on: no green mark, but why there is nothing to lose
    app.loadText('netatlas: 1\ntitle: Loose\ndevices:\n  - {id: a, type: router}\n  - {id: b, type: router}\n', 'loose.yaml');
    await tick();
    app.openAnalyze();
    await tick();
    check('Weak spots: with no working path the section says that, not “No single device or line takes anything down”', !!q('[data-onoff-nothing]') && !q('[data-onoff-none]') && !/No single device/.test(q('#ws-an-right')!.textContent || ''), q('.onoff-weak') ? q('.onoff-weak')!.textContent || '' : '');
    app.loadText('netatlas: 1\ntitle: Two\ndevices:\n  - {id: ber-rtr, label: Berlin router, type: router, interfaces: [{id: a}]}\n  - {id: net, label: Provider, type: cloud}\nlinks:\n  - {id: l1, a: "ber-rtr:a", b: net}\n', 'two.yaml');
    await tick();
    app.openAnalyze();
    await tick();
    check('a device is listed by its label with its id, its type in words; a cable by both its ends, one of them a whole device (no trailing colon)', /Berlin router \(ber-rtr\)/.test(q('#onoff-list')!.textContent || '') && /Router/.test(q('#onoff-list')!.textContent || '') && /ber-rtr:a ↔ net/.test(q('#onoff-list')!.textContent || '') && !/net:/.test(q('#onoff-list')!.textContent || ''), q('#onoff-list')!.textContent || '');
    const find = q('#onoff-search') as HTMLInputElement;
    const found = async (t: string): Promise<string> => {
      find.value = t;
      find.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
      return switches().map((s) => s.getAttribute('data-onoff')).join();
    };
    const byLabel = await found('berlin');
    const byId = await found('ber-rtr');
    const byType = await found('router');
    await found('');
    check('the search finds a device by its label, its id and its type', /device:ber-rtr/.test(byLabel) && /device:ber-rtr/.test(byId) && /device:ber-rtr/.test(byType), [byLabel, byId, byType].join(' | '));
    // Addressing: one line until it is opened
    const adr = q('#an-addressing') as HTMLElement;
    const wide = doc.defaultView!.innerWidth > 1000 && doc.defaultView!.innerHeight > 560;
    const shut = adr.classList.contains('is-folded') && (!wide || !(q('#addr-filter') || q('#an-addressing input'))!.checkVisibility()) && q('#an-addr-fold')!.getAttribute('aria-expanded') === 'false';
    click('#an-addr-fold');
    await tick();
    check('Addressing starts folded to its title and counts; its button opens it', shut && !q('#an-addressing')!.classList.contains('is-folded') && q('#an-addr-fold')!.getAttribute('aria-expanded') === 'true');
    // a model with errors: the banner says so, and its button lists them
    app.loadText('netatlas: 1\ntitle: Wrong\ndevices:\n  - {id: a, type: router, interfaces: [e0]}\nlinks:\n  - {id: l1, a: "a:e0", b: nowhere}\n', 'wrong.yaml');
    await tick();
    app.openAnalyze();
    await tick();
    const warn = q('#ws-errors') as HTMLElement;
    const warned = !warn.hidden && /^The model has \d+ errors?: results may be incomplete$/.test(warn.textContent || '');
    warn.click();
    await tick(60);
    check('Analyze on a model with errors: the banner says the results may be incomplete; its button leaves Analyze and lists them in Problems', warned && app.workspace() === 'edit' && q('[data-tab="problems"]')!.classList.contains('active'), warn.textContent || '');
    app.mdoc!.markSaved();
    // Trace path: a device's right-click menu and the key T; the one view is one click away
    app.loadExampleNamed('enterprise-wan.yaml');
    await tick();
    click('#analyze-btn');
    click('#btn-analyze');
    await tick();
    // in Analyze nothing starts a cable: the model isn't edited there, and the form of a new link isn't on screen
    const menuAt = (ref: string): string[] => {
      const n = q(`#viewport [data-endpoint][data-ref="${ref}"]`) as unknown as Element;
      const r = n.getBoundingClientRect();
      n.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 2 }));
      const got = Array.from(doc.querySelectorAll('#dev-menu [role^="menuitem"]')).map((x) => (x.textContent || '').trim());
      const m = q('#dev-menu');
      if (m) m.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      return got;
    };
    const devItems = menuAt('device:muc-rtr');
    const aPort = (q('#viewport rect.port[data-endpoint]') as unknown as Element).getAttribute('data-ref') as string;
    const portItems = menuAt(aPort);
    const byCall = app.startConnection('device:muc-rtr');
    check('in Analyze a right-click starts no connection: a device’s menu holds Turn off, Trace path to…, Device view… and Export device configuration… only, a port has none', devItems.join('|') === 'Turn off|Trace path to…|Device view…|Export device configuration…' && !portItems.length && !byCall && !app.connecting && /exit Analyze first/.test(q('#toast')!.textContent || ''), `${devItems.join('|')} ${portItems.join('|')} ${q('#toast')!.textContent}`);
    await app.exitWorkspace();
    const node = q('#viewport g[data-ref="device:muc-rtr"]') as unknown as Element;
    const nr = node.getBoundingClientRect();
    node.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: nr.left + nr.width / 2, clientY: nr.top + nr.height / 2, button: 2 }));
    await tick();
    const items = Array.from(doc.querySelectorAll('#dev-menu [role^="menuitem"]')).map((x) => (x.textContent || '').trim());
    check('a device’s right-click menu offers Trace path to… (with Connect from here, the ports’ edges and Edit…)', items.indexOf('Trace path to…') > 0 && items.indexOf('Connect from here') === 0, items.join(' | '));
    (Array.from(doc.querySelectorAll('#dev-menu [role="menuitem"]')).find((x) => /Trace path to/.test(x.textContent || '')) as HTMLElement).click();
    await tick();
    check('Trace path to… opens the path trace from that device, the destination still to give (its field has the focus), and a button back to the one view', app.analyzeTask() === 'communication' && (q('#trace-from') as HTMLInputElement).value === 'muc-rtr' && doc.activeElement === q('#trace-to') && !!q('#an-to-view'));
    (q('#an-to-view') as HTMLElement).click();
    await tick();
    check('← Analyze returns to the one view', app.analyzeTask() === 'analyze' && !!q('#onoff-list'));
    await app.exitWorkspace();
    (q('#canvas') as unknown as HTMLElement).focus();
    doc.dispatchEvent(new KeyboardEvent('keydown', { key: 't', bubbles: true, cancelable: true }));
    await tick();
    check('the key T opens the path trace', app.analyzeTask() === 'communication');
    await app.exitWorkspace();
    // both themes: switches, banner, counts in the theme's colours
    app.turnOff('device:muc-rtr');
    for (const theme of ['light', 'dark'] as const) {
      app.theme.set(theme);
      await tick();
      const cs = doc.defaultView!.getComputedStyle(q('#sim-dock') as Element);
      const on = doc.defaultView!.getComputedStyle(q('#onoff-list .onoff-name') as Element);
      const ban = doc.defaultView!.getComputedStyle(q('#onoff-banner .onoff-banner') as Element);
      const num = doc.defaultView!.getComputedStyle(q('[data-onoff-count="lost"]') as Element);
      check(`${theme} theme: the switches, the banner and the counts have the theme’s colours (text not faded by opacity)`, on.color !== cs.backgroundColor && ban.backgroundColor !== 'rgba(0, 0, 0, 0)' && ban.color !== ban.backgroundColor && num.color !== cs.backgroundColor && on.opacity === '1' && num.opacity === '1');
    }
    app.theme.set('dark');
    await app.exitWorkspace();
    app.mdoc!.markSaved();
  }
  // ------------------------------------------------ how long until it notices: the failover timeline, measured by the simulation as a job in slices
  {
    const ft = (): HTMLElement | null => q('#ws-an-right #onoff-failover') as HTMLElement | null;
    const state = (): string => (ft() ? ft()!.getAttribute('data-ft-state') || '' : '');
    /** the measurement runs in slices of the page's time: wait for its result (bounded) */
    const settled = async (): Promise<boolean> => {
      for (let i = 0; i < 600 && state() !== 'done'; i++) await tick(20);
      return state() === 'done';
    };
    app.loadExampleNamed('enterprise-wan.yaml');
    await tick();
    app.openAnalyze();
    await tick();
    check('How long until it notices: a section below What breaks (above Weak spots), with its empty state while nothing is off', !!ft() && state() === 'empty' && /^Nothing is off\. Turn something off to measure/.test(q('[data-ft-empty]')!.textContent || '') && !!ft()!.previousElementSibling && ft()!.previousElementSibling!.classList.contains('onoff-breaks') && !!ft()!.nextElementSibling && ft()!.nextElementSibling!.classList.contains('onoff-weak'));
    app.turnOff('link:l-isp1-inet');
    check('turning a cable off starts the measurement as a job: the section says so at once (a status line and a progress bar), the page is not blocked', state() === 'running' && ft()!.getAttribute('aria-busy') === 'true' && /^Measuring in the simulation/.test(q('#onoff-ft-progress')!.textContent || '') && !!q('#onoff-ft-bar'));
    // a new set cancels the running measurement: the result is the new set's
    app.turnOff('link:l-isp1-inet', false);
    app.turnOff('link:l-hq-isp1');
    const done = await settled();
    const times = Array.from(doc.querySelectorAll('#onoff-failover [data-ft-row] [data-ft-time]')).map((x) => x.textContent || '');
    check(
      'the result: the mechanisms that reacted, each with a detection time measured in the simulation, bars on a log scale with a legend, the paths, and how it was measured',
      done && times.length > 0 && times.some((t) => /^detected after \d/.test(t)) && !!q('#onoff-failover .onoff-ft-legend') && !!q('#onoff-failover .onoff-ft-track') && !!q('#onoff-failover [data-ft-paths]') && /^Measured in a simulation of the model/.test(q('#onoff-failover [data-ft-foot]')!.textContent || ''),
      times.slice(0, 3).join(' | '),
    );
    check('the result is for the set now off (the earlier set’s measurement was cancelled)', app.offRefs().join() === 'link:l-hq-isp1' && ft()!.getAttribute('data-ft-off') === 'link:l-hq-isp1', ft()!.getAttribute('data-ft-off') || '');
    // the static "never" case: the campus's access points route by a static default through a switch
    app.loadExampleNamed('enterprise-campus.yaml');
    await tick();
    app.openAnalyze();
    await tick();
    app.turnOff('link:l-core-dist');
    const done2 = await settled();
    const never = q('#onoff-failover [data-ft-row="Static route blackholed"]') as HTMLElement | null;
    check(
      'a static route behind a switch: "never" (the router keeps the route, traffic is lost until fixed), drawn hatched, with the tip to track the next hop',
      done2 && !!never && never.classList.contains('is-never') && /^never: /.test(never.querySelector('[data-ft-time]')!.textContent || '') && !!never.querySelector('.onoff-ft-never') && Array.from(doc.querySelectorAll('#onoff-failover [data-ft-tip]')).some((t) => /track the next hop or use a routing protocol/.test(t.textContent || '')),
    );
    for (const theme of ['light', 'dark'] as const) {
      app.theme.set(theme);
      await tick();
      const bg = doc.defaultView!.getComputedStyle(q('#sim-dock') as Element).backgroundColor;
      const t = doc.defaultView!.getComputedStyle(never!.querySelector('[data-ft-time]') as Element);
      const m = doc.defaultView!.getComputedStyle(never!.querySelector('.onoff-ft-mech') as Element);
      check(`${theme} theme: the failover rows’ text has the theme’s colours (never faded by opacity)`, t.color !== bg && m.color !== bg && t.opacity === '1' && m.opacity === '1');
    }
    app.theme.set('dark');
    await app.exitWorkspace();
    app.mdoc!.markSaved();
  }
}
