// Self-test section "new-model" (src/app/selftest.ts runs it; "#selftest=new-model" runs it alone).
import { ModelDoc } from '../../editor/document';
import { networkMembers, interfaceVlanText, interfaceAddresses } from '../../model/derive';
import { Device, Interface } from '../../model/types';
import { type SelfTestContext, tick } from './context';

export async function newModel(ctx: SelfTestContext): Promise<void> {
  const { app, doc, click, check, q, status, shown, AUTO_RE, count, setField, answerDialog, lastDownload } = ctx;
  // ---------------------------------------- editor: create a new model
  click('#btn-new');
  await tick();
  const d0 = app.mdoc as ModelDoc;
  check(
    'New creates an empty, valid model: nothing is chosen for the user',
    !!d0 && d0.origin === 'new' && d0.valid && !d0.dirty && d0.exportText() === 'netatlas: 1\ntitle: New network\n' && !!q('#side-body .hint-empty'),
    d0 ? d0.exportText() : '',
  );
  check('status of a new model: both views "Auto-arranged"', status('physical') === 'auto' && status('logical') === 'auto' && shown().st === 'auto' && AUTO_RE.test(shown().desc));
  // the first device: no type preselected, and nothing saved for it
  click('#outline [data-act="add-entity"][data-kind="device"]');
  await tick();
  const devType = '#side-body select[data-p=\'["devices",0,"type"]\']';
  {
    const sel = q(devType) as HTMLSelectElement | null;
    const dn = app.mdoc as ModelDoc;
    check(
      'a new device has no type: the field reads "Select device type" and no type is saved or drawn',
      !!sel && sel.value === '' && sel.options[sel.selectedIndex].textContent === 'Select device type' && sel.classList.contains('unset') &&
        !/type:/.test(dn.exportText()) && dn.valid && !!dn.result.model && dn.result.model.devices[0].type === 'generic' && count('g.device .icon-generic') === 1,
      dn.exportText(),
    );
  }
  await setField('#side-body [data-t="id"]', 'router1');
  await setField(devType, 'router');
  {
    const dn = app.mdoc as ModelDoc;
    const sel = q(devType) as HTMLSelectElement | null;
    check(
      'choosing a device type saves exactly that value',
      /- id: router1\n {4}type: router\n/.test(dn.exportText()) && dn.result.model!.devices[0].type === 'router' && !!sel && sel.value === 'router' && !sel.classList.contains('unset') && count('g.device .icon-router') === 1,
      dn.exportText(),
    );
  }
  click('#side-body [data-act="add-logical"][data-kind="loopback"]');
  await tick();
  await setField('#side-body [data-t="list-append"][data-p=\'["devices",0,"logical_interfaces",0,"ip"]\']', '10.255.0.1/32');
  click('[data-view-btn="logical"]');
  check(
    'new model: the loopback is a logical interface of type loopback and is drawn as a chip in the logical view',
    count('.loop-chip') === 1 && (app.mdoc as ModelDoc).valid && /logical_interfaces:\n {6}- \{id: lo0, type: loopback, ip: \[10\.255\.0\.1\/32\]\}/.test(app.exportText()) && !/\n {4}interfaces:|loopbacks:/.test(app.exportText()),
    app.exportText(),
  );
  check(
    'devices have no vendor, model or management-address field (their role is a field of its own); a router has a Protocols section; its router ID and AS number appear only with a protocol that uses them',
    !!q(`#side-body [data-p='["devices",0,"role"]']`) && ['vendor', 'model', 'mgmt'].every((k) => !q(`#side-body [data-p='["devices",0,"${k}"]']`)) && !/Router ID \(loopback\)|Vendor|Management address/.test(q('#side-body')!.textContent || '') &&
      !!q('#side-body [data-group="protocols"] [data-off-rows="protocols"] [role="switch"]') && !q(`#side-body [data-p='["devices",0,"router_id"]']`) && !q(`#side-body [data-p='["devices",0,"asn"]']`),
  );

  click('#outline [data-act="add-entity"][data-kind="device"]');
  await tick();
  check('Add device selects it in the inspector', (q('#side-body [data-t="id"]') as HTMLInputElement | null)?.value === 'device1');
  await setField('#side-body [data-t="id"]', 'edge2');
  // type a label without committing it, then press "+ Loopback" with the pointer
  const lbl = q('#side-body [data-p=\'["devices",1,"label"]\']') as HTMLInputElement;
  lbl.focus();
  lbl.value = 'Edge router 2';
  const addLoopBtn = q('#side-body [data-act="add-logical"][data-kind="loopback"]') as HTMLElement;
  addLoopBtn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 3 }));
  addLoopBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
  await tick(10);
  check(
    'typing, then clicking an editor button keeps the typed text and performs the action',
    (app.mdoc as ModelDoc).text(['devices', 1, 'label']) === 'Edge router 2' && (app.mdoc as ModelDoc).interfaceIds(1).length === 1,
    JSON.stringify([(app.mdoc as ModelDoc).text(['devices', 1, 'label']), (app.mdoc as ModelDoc).interfaceIds(1)]),
  );
  const appendSel = '#side-body [data-t="list-append"][data-p=\'["devices",1,"logical_interfaces",0,"ip"]\']';
  await setField(appendSel, '10.255.0.2/32');
  await setField(appendSel, '2001:db8:ffff::2/128');
  await setField(appendSel, '10.255.0.3');
  const errText = Array.prototype.map.call(doc.querySelectorAll('#side-body details.card .field-err'), (e: Element) => e.textContent).join(' | ');
  check('invalid loopback address is reported next to the field', /needs a prefix length/.test(errText) && !(app.mdoc as ModelDoc).valid, errText);
  await setField('#side-body [data-t="list-item"][data-p=\'["devices",1,"logical_interfaces",0,"ip",2]\']', '10.255.0.3/32');
  await setField('#side-body [data-p=\'["devices",1,"logical_interfaces",0,"label"]\']', 'Router ID');
  click('#side-body [data-act="add-logical"][data-kind="loopback"]');
  await tick();
  await setField('#side-body [data-t="list-append"][data-p=\'["devices",1,"logical_interfaces",1,"ip"]\']', 'fd00::77/128');
  const dA = app.mdoc as ModelDoc;
  const loops = dA.result.model ? dA.result.model.index.devices.get('edge2')!.logical.filter((x) => x.type === 'loopback') : [];
  check('two loopbacks with IPv4 + IPv6 addresses added and valid', dA.valid && loops.length === 2 && loops[0].addresses.length === 3 && loops[1].addresses[0] === 'fd00::77/128', JSON.stringify(dA.errors.map((e) => e.message)));
  check('loopbacks appear in the diagram right away', count('[data-ref="iface:edge2:lo0"]') === 1 && count('[data-ref="iface:edge2:lo1"]') === 1);

  // interfaces + cable + tunnel between the loopbacks
  click('#side-body [data-act="add-iface"]');
  await tick();
  click('#outline [data-act="select"][data-kind="device"][data-index="0"]');
  await tick();
  click('#side-body [data-act="add-iface"]');
  await tick();
  // + Add on Links opens the draft (as Connect does): nothing is in the model until both ends are chosen and it is created
  click('#outline [data-act="add-entity"][data-kind="link"]');
  await tick();
  {
    const create = q('#draft-create') as HTMLButtonElement | null;
    check(
      '+ Add on Links opens a draft with the ends to choose (End A’s device has the focus) and writes nothing: Create is disabled and says what to do',
      !!create && create.disabled && !/\nlinks:/.test(app.exportText()) && (doc.activeElement as HTMLElement | null)?.id === 'draft-end-0' && /^Choose the device of End A\.$/.test((q('#draft-err-ends') || { textContent: '' }).textContent || '') && (app.mdoc as ModelDoc).errors.length === 0,
      `${(q('#draft-err-ends') || { textContent: '' }).textContent} / focus ${(doc.activeElement as HTMLElement | null)?.id}`,
    );
  }
  await setField('#draft-end-0', 'router1');
  await setField('#draft-port-0', 'eth0');
  await setField('#draft-end-1', 'edge2');
  await setField('#draft-port-1', 'eth0');
  click('#draft-create');
  await tick();
  click('[data-view-btn="physical"]');
  check('link created in the editor is drawn as a cable', count('.cable') === 1 && (app.mdoc as ModelDoc).valid, JSON.stringify((app.mdoc as ModelDoc).errors.map((e) => e.message)));

  // ----------------- physical and logical interfaces, and what a logical interface is associated with
  {
    const selectDev = async (i: number): Promise<void> => {
      click(`#outline [data-act="select"][data-kind="device"][data-index="${i}"]`);
      await tick();
    };
    await selectDev(0);
    const dh = (): ModelDoc => app.mdoc as ModelDoc;
    const r1 = (): Device => dh().result.model!.index.devices.get('router1')!;
    const lg = (k: number): string => `["devices",0,"logical_interfaces",${k}]`;
    const card = (p: string): string => `#side-body details[data-card='${p}']`;
    const field = (k: number, key: string): string => `#side-body [data-p='["devices",0,"logical_interfaces",${k},"${key}"]']`;
    const labels = (p: string): string => (Array.prototype.map.call(doc.querySelectorAll(card(p) + ' > .field > label'), (e: Element) => (e.textContent || '').trim()) as string[]).join('|');
    const typeText = q(card('["devices",0,"interfaces",0]') + ' > [data-iface-type="physical"]');
    check(
      'a physical interface has no type to select: its type is read-only text "Physical"',
      !!typeText && /Physical/.test(typeText.textContent || '') && !typeText.querySelector('input, select, textarea') && !q(`#side-body [data-p='["devices",0,"interfaces",0,"type"]']`) && !/type: physical/.test(app.exportText()),
      typeText ? typeText.textContent || '' : 'no type text',
    );
    const loopSel = q(`#side-body select[data-t="logical-type"][data-p='["devices",0,"logical_interfaces",0,"type"]']`) as HTMLSelectElement | null;
    const typeOptions = loopSel ? (Array.prototype.map.call(loopSel.options, (o: HTMLOptionElement) => o.value + '=' + o.textContent) as string[]).join() : '';
    check(
      'interfaces are listed in two categories, Physical and Logical; a logical interface\'s type is Loopback, Virtual or Tunnel',
      !!q('#side-body [data-list="interfaces"] ' + `details[data-card='["devices",0,"interfaces",0]']`) && !!q('#side-body [data-list="logical"] ' + `details[data-card='${lg(0)}']`) && typeOptions === 'loopback=Loopback,virtual=Virtual,tunnel=Tunnel' && loopSel!.value === 'loopback' &&
        /Physical interfaces \(1\)/.test(q('#side-body [data-list="interfaces"] h4')!.textContent || '') && /Logical interfaces \(1\)/.test(q('#side-body [data-list="logical"] h4')!.textContent || '') &&
        !q('#side-body [data-act="add-child"]') && !/Child interfaces|Parent/.test(q('#side-body')!.textContent || ''),
      typeOptions,
    );
    check('a loopback has no parent, member or tunnel fields', !/Member ports|Bridge ports|Tunnel source|Tunnel destination/.test(labels(lg(0))) && /Addresses/.test(labels(lg(0))), labels(lg(0)));

    // an aggregate: a virtual interface that names several member ports
    click('#side-body [data-act="add-iface"]');
    await tick();
    click('#side-body [data-act="add-logical"][data-kind="virtual"]');
    await tick();
    const memberSel = `#side-body select[data-t="member-append"][data-p='["devices",0,"logical_interfaces",1,"members"]']`;
    const offered = (): string => (Array.prototype.map.call((q(memberSel) as HTMLSelectElement).options, (o: HTMLOptionElement) => o.value) as string[]).join();
    const before = offered();
    await setField(memberSel, 'eth1');
    await setField(memberSel, 'eth0');
    const chips = (): string => (Array.prototype.map.call(doc.querySelectorAll(card(lg(1)) + ' [data-member]'), (e: Element) => e.getAttribute('data-member')) as string[]).join();
    check(
      'a virtual interface can reference several member ports, picked from the device\'s physical interfaces (label "Member ports")',
      before === ',eth0,eth1' && offered() === '' && chips() === 'eth1,eth0' && r1().logical[1].members.join() === 'eth1,eth0' && r1().logical[1].type === 'virtual' && dh().valid &&
        /- \{id: virtual0, type: virtual, members: \[eth1, eth0\]\}/.test(app.exportText()) && /Member ports/.test(labels(lg(1))),
      `${before} / ${offered()} / ${chips()} / ${app.exportText()}`,
    );

    // a VLAN interface: it names its VLAN; the ports carrying its networks come from the link ends (checked below, once there are networks)
    click('#side-body [data-act="add-logical"][data-kind="virtual"]');
    await tick();
    const bridgePorts = card(lg(2)) + ' [data-derived="bridge-ports"]';
    // a virtual interface is not assumed to be a bond or a VLAN interface: until it is one, both are offered and no ports are shown
    const plain = labels(lg(2));
    const noPortsYet = !q(bridgePorts);
    await setField(field(2, 'vlan'), '30');
    check(
      'a VLAN interface names its VLAN; its Bridge ports are derived (read-only: no port of the device carries VLAN 30 yet); no port is entered on the interface',
      /Member ports/.test(plain) && /VLAN ID/.test(plain) && noPortsYet && !!q(bridgePorts) && /No port of this device has VLAN 30/.test((q(bridgePorts)!.textContent || '')) && !q(bridgePorts + ' input') && !/Member ports/.test(labels(lg(2))) &&
        !/VLAN ID|Bridge ports/.test(labels(lg(1))) && /- \{id: virtual1, type: virtual, vlan: 30\}/.test(app.exportText()) && r1().logical[2].members.length === 0 && dh().valid,
      `${plain} / ${labels(lg(2))} / ${labels(lg(1))} / ${q(bridgePorts) ? (q(bridgePorts)!.textContent || '') : 'no Bridge ports'}`,
    );

    // a tunnel: its source is any interface of the device (here a loopback) or an address
    click('#side-body [data-act="add-logical"][data-kind="tunnel"]');
    await tick();
    await setField(field(3, 'source'), 'lo0');
    await setField(field(3, 'destination'), 'edge2:lo0');
    const t = (): Interface => r1().logical[3];
    const viaLoopback = dh().valid && t().type === 'tunnel' && !!t().source && t().source!.iface === 'lo0' && !!t().destination && t().destination!.device === 'edge2' && t().destination!.iface === 'lo0';
    await setField(field(3, 'source'), 'eth7');
    const badSource = (Array.prototype.map.call(doc.querySelectorAll(card(lg(3)) + ' .field-err'), (e: Element) => e.textContent) as string[]).join(' | ');
    await setField(field(3, 'source'), '10.255.0.1');
    const viaAddress = dh().valid && t().source!.address === '10.255.0.1' && t().source!.iface === 'lo0';
    await setField(field(3, 'source'), 'eth0');
    check(
      'a tunnel names its source (a loopback, an address or a port: not only a physical parent) and its destination; an unknown source is an error',
      viaLoopback && viaAddress && /tunnel source "eth7" is neither an IP address nor an interface of "router1"/.test(badSource) && dh().valid && t().source!.iface === 'eth0' && /Tunnel source\|Tunnel destination/.test(labels(lg(3))) &&
        !/Member ports|Bridge ports/.test(labels(lg(3))) && /- \{id: tun0, type: tunnel, source: eth0, destination: edge2:lo0\}/.test(app.exportText()),
      `${viaLoopback} ${viaAddress} ${badSource} ${labels(lg(3))}`,
    );

    // display order is alphabetical; the file keeps the order things were added in
    const shown = (list: string): string => (Array.prototype.map.call(doc.querySelectorAll(`#side-body [data-list="${list}"] > details.card`), (e: Element) => e.getAttribute('data-iface')) as string[]).join();
    const yamlBefore = app.exportText();
    await selectDev(1);
    await selectDev(0);
    check(
      'interfaces are shown alphabetically in both categories while the file keeps its own order; viewing changes nothing',
      shown('logical') === 'lo0,tun0,virtual0,virtual1' && shown('interfaces') === 'eth0,eth1' && r1().logical.map((i) => i.id).join() === 'lo0,virtual0,virtual1,tun0' && app.exportText() === yamlBefore,
      shown('logical'),
    );
    // a cable ends on a physical interface; renaming a port updates the member list that names it
    click('#outline [data-act="select"][data-kind="link"][data-index="0"]');
    await tick();
    const endIfs = (Array.prototype.map.call((q('#side-body select[data-t="ep-if"][data-p=\'["links",0,"a"]\']') as HTMLSelectElement).options, (o: HTMLOptionElement) => o.value) as string[]).join();
    check('a link end offers physical interfaces only', endIfs === ',eth0,eth1', endIfs);
    await selectDev(0);
    await setField(`#side-body [data-t="ifid"][data-p='["devices",0,"interfaces",1,"id"]']`, 'eth9');
    check('renaming a port updates the aggregate that lists it', dh().valid && r1().logical[1].members.join() === 'eth9,eth0' && /members: \[eth9, eth0\]/.test(app.exportText()));
    // selection: a logical interface highlights the ports it uses and their cables
    click('[data-view-btn="physical"]');
    app.select('iface:router1:virtual0');
    const bond = !!q(card(lg(1)) + '[open]') && !!q('#viewport [data-ref="iface:router1:eth0"].hl') && !!q('#viewport [data-ref="link:link1"].hl');
    app.select('iface:router1:tun0');
    const tun = !!q(card(lg(3)) + '[open]') && !!q('#viewport [data-ref="iface:router1:eth0"].hl') && !!q('#viewport [data-ref="link:link1"].hl') && !!q('#viewport [data-ref="device:edge2"].hl');
    check('selecting an aggregate highlights its member ports and their cables; selecting a tunnel its source port, that cable and the destination device', bond && tun, `${bond} ${tun}`);
    app.select(null);
  }
  // + Add on Relations: the draft, with its endpoints and protocol to choose; nothing invalid is ever written
  click('#outline [data-act="add-entity"][data-kind="relation"]');
  await tick();
  {
    const inp = q('#draft-protocol') as HTMLInputElement | null;
    const msg = (k: string): string => (q('#draft-err-' + k) || { textContent: '' }).textContent || '';
    check(
      'a new relation (+ Add) has no protocol: an empty field with a prompt; what is missing (endpoints, protocol) is said as instructions, and nothing is in the model',
      !!inp && inp.value === '' && inp.placeholder === 'Select or type a protocol' && !/\nrelations:/.test(app.exportText()) && count('g.rel') === 0 &&
        msg('ends') === 'Choose the device of endpoint 1.' && msg('protocol') === 'Choose a protocol (or type its name).' && (q('#draft-create') as HTMLButtonElement).disabled,
      msg('ends') + ' // ' + msg('protocol'),
    );
    // (the export warning about an incomplete relation, checked here before, has nothing left to warn about)
    check('… so the model has no error from it: the draft is not in the model', (app.mdoc as ModelDoc).errors.length === 0, (app.mdoc as ModelDoc).errors.map((e) => e.message).join(' | '));
  }
  await setField('#draft-end-0', 'router1');
  await setField('#draft-port-0', 'lo0');
  await setField('#draft-end-1', 'edge2');
  await setField('#draft-port-1', 'lo0');
  {
    const p = q('#draft-protocol') as HTMLInputElement;
    p.value = 'gre';
    p.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
  }
  click('#draft-create');
  await tick();
  check('choosing a protocol saves exactly that value', /protocol: gre\n/.test((app.mdoc as ModelDoc).exportText()) && /- id: rel1\n/.test((app.mdoc as ModelDoc).exportText()), (app.mdoc as ModelDoc).exportText().slice(-300));
  await setField('#side-body select[data-t="over-append"]', 'link1');
  {
    // direction: a two-way switch, bidirectional by default and not written
    const dirBtns = (): HTMLElement[] => Array.prototype.slice.call(doc.querySelectorAll('#side-body .dir-switch [data-act="direction"]'));
    const state = (): string => dirBtns().map((b) => `${b.textContent}:${b.getAttribute('aria-checked')}`).join(',');
    const before = state();
    const ex0 = (app.mdoc as ModelDoc).exportText();
    click('#side-body .dir-switch [data-k="unidirectional"]');
    await tick();
    const one = state();
    const ex1 = (app.mdoc as ModelDoc).exportText();
    click('[data-view-btn="logical"]');
    const arrows = count('.arrow');
    click('[data-view-btn="physical"]');
    click('#outline [data-act="select"][data-kind="relation"][data-index="0"]');
    await tick();
    click('#side-body .dir-switch [data-k="bidirectional"]');
    await tick();
    check(
      'a relation\'s Direction is a switch: Bidirectional (default, nothing written) or Unidirectional (written, drawn with an arrow); back to Bidirectional removes the key',
      before === 'Bidirectional:true,Unidirectional:false' && !/direction|directed/.test(ex0) && one === 'Bidirectional:false,Unidirectional:true' && /\n {4}direction: unidirectional\n/.test(ex1) &&
        arrows === 1 && state() === before && !/direction/.test((app.mdoc as ModelDoc).exportText()) && !!q('#side-body .dir-switch[role="radiogroup"]'),
      `${before} / ${one} / ${arrows} / ${state()}`,
    );
  }
  // protocol-specific attributes, including a nested group
  await setField('#side-body [data-t="g-newkey"][data-p=\'["relations",0,"attrs"]\']', 'key');
  await setField('#side-body [data-t="auto"][data-p=\'["relations",0,"attrs","key"]\']', '42');
  const newTypeSel = q('#side-body [data-p=\'["relations",0,"attrs"]\'][data-t="g-newkey"]')!.parentElement!.querySelector('.g-newtype') as HTMLSelectElement;
  newTypeSel.value = 'map';
  await setField('#side-body [data-t="g-newkey"][data-p=\'["relations",0,"attrs"]\']', 'keepalive');
  await setField('#side-body [data-t="g-newkey"][data-p=\'["relations",0,"attrs","keepalive"]\']', 'interval');
  await setField('#side-body [data-t="auto"][data-p=\'["relations",0,"attrs","keepalive","interval"]\']', '10s');
  click('[data-view-btn="logical"]');
  const dB = app.mdoc as ModelDoc;
  check('GRE tunnel between loopbacks drawn as a tube', count('g.rel.cat-tunnel .tube-outer') === 1 && dB.valid, JSON.stringify(dB.errors.map((e) => e.message)));
  check('edits mark the document dirty', dB.dirty && doc.body.getAttribute('data-dirty') === 'true' && /unsaved/.test(q('#status')!.textContent || ''));

  // ------------------- derived, read-only values: members and interface VLANs
  // an IP network is only its prefixes (and a VLAN); who belongs to it is computed
  click('#outline [data-act="add-entity"][data-kind="network"]');
  await tick();
  const text = (sel: string): string => (q(sel) || { textContent: '' }).textContent || '';
  const readOnly = (sel: string): boolean => !!q(sel) && !q(sel)!.querySelector('input, select, textarea, [data-act]');
  const members = '#side-body [data-derived="members"]';
  const ifVlan = (dev: number, k: number, list = 'interfaces'): string => `#side-body [data-card='["devices",${dev},"${list}",${k}]'] > [data-derived="iface-vlan"]`;
  const selectDevice = async (i: number): Promise<void> => {
    click(`#outline [data-act="select"][data-kind="device"][data-index="${i}"]`);
    await tick();
  };
  const selectNetwork = async (i: number): Promise<void> => {
    click(`#outline [data-act="select"][data-kind="network"][data-index="${i}"]`);
    await tick();
  };
  {
    const dn = app.mdoc as ModelDoc;
    check(
      'a new network is an id only (its required prefix is reported, not invented): no kind, VRF or member fields; the member list is read-only',
      !q('#side-body [data-p=\'["networks",0,"kind"]\']') && !q('#side-body [data-p=\'["networks",0,"vrf"]\']') && !q('#side-body [data-p=\'["networks",0,"members"]\']') &&
        /- id: net1\n/.test(dn.exportText()) && !/kind:|vlan:|members:|cidr:/.test(dn.exportText().slice(dn.exportText().indexOf('networks:'))) && dn.errors.length === 1 && /needs its IP network/.test(dn.errors[0].message) && readOnly(members) && /Members \(0\)/.test(text(members)),
      dn.exportText() + ' // ' + text(members),
    );
    const cidrIn = q('#side-body input[data-t="text"][data-p=\'["networks",0,"cidr"]\']');
    const cidrLabel = cidrIn ? ((cidrIn.closest('.field') as HTMLElement).querySelector('label') as HTMLElement).textContent || '' : '';
    check('a network has one "IP network (CIDR)" text field, not a list', !!cidrIn && cidrLabel === 'IP network (CIDR)' && !q('#side-body [data-t="list-append"][data-p=\'["networks",0,"cidr"]\']') && (app.mdoc as ModelDoc).errors.some((e) => /needs its IP network/.test(e.message)), cidrLabel);
    await setField('#side-body input[data-t="text"][data-p=\'["networks",0,"cidr"]\']', '10.77.0.0/24');
    await setField('#side-body [data-t="int"][data-p=\'["networks",0,"vlan"]\']', '77');
    check('a prefix alone adds no member; it is stored as one value', /Members \(0\)/.test(text(members)) && count('.member') === 0 && /cidr: 10\.77\.0\.0\/24\n {4}vlan: 77\n/.test((app.mdoc as ModelDoc).exportText()), (app.mdoc as ModelDoc).exportText());
    // an address on router1:eth0 makes router1 a member and gives the port the network's VLAN, at once
    await selectDevice(0);
    check('an interface without an address shows no derived network or VLAN (read-only)', readOnly(ifVlan(0, 0)) && /No address/.test(text(ifVlan(0, 0))), text(ifVlan(0, 0)));
    check(
      'interfaces have no editable VLAN, speed or media field',
      !q('#side-body [data-p=\'["devices",0,"interfaces",0,"vlan"]\']') && !q('#side-body [data-p=\'["devices",0,"interfaces",0,"speed"]\']') && !q('#side-body [data-p=\'["devices",0,"interfaces",0,"media"]\']') &&
        !q('#side-body [data-p=\'["devices",0,"logical_interfaces",0,"speed"]\']') && !q('#side-body [data-p=\'["devices",0,"logical_interfaces",3,"speed"]\']'),
    );
    await setField('#side-body [data-t="list-append"][data-p=\'["devices",0,"interfaces",0,"ip"]\']', '10.77.0.1/24');
    check(
      'typing an address updates the interface\'s derived VLAN immediately (VLAN 77 from net1)',
      !!q(ifVlan(0, 0) + ' li[data-vlan="77"]') && /net1 · VLAN 77/.test(text(ifVlan(0, 0))) && readOnly(ifVlan(0, 0)),
      text(ifVlan(0, 0)),
    );
    check('a loopback outside every network derives nothing, and no VLAN is invented', !!q(ifVlan(0, 0, 'logical_interfaces') + ' li[data-vlan="none"]') && /no network contains it/.test(text(ifVlan(0, 0, 'logical_interfaces'))), text(ifVlan(0, 0, 'logical_interfaces')));
    click('[data-view-btn="logical"]');
    check('… and the logical view draws the membership line at once', count('.member') === 1 && count('g.network') === 1, String(count('.member')));
    // the network's prefix decides: a different prefix length on the interface still matches
    await selectDevice(1);
    await setField('#side-body [data-t="list-append"][data-p=\'["devices",1,"interfaces",0,"ip"]\']', '10.77.0.2/16');
    await selectNetwork(0);
    check(
      'the network lists both devices once, with interface and address (own prefix length /16 does not matter)',
      /Members \(2\)/.test(text(members)) && doc.querySelectorAll(members + ' li[data-member]').length === 2 && /eth0 10\.77\.0\.1\/24/.test(text(members)) && /eth0 10\.77\.0\.2\/16/.test(text(members)) && count('.member') === 2,
      text(members),
    );
    // changing the network changes every derived value
    await setField('#side-body [data-t="int"][data-p=\'["networks",0,"vlan"]\']', '78');
    await selectDevice(0);
    check('changing the network\'s VLAN updates the interface immediately (78)', !!q(ifVlan(0, 0) + ' li[data-vlan="78"]'), text(ifVlan(0, 0)));
    // an overlapping network with another VLAN: an explicit ambiguity, nothing chosen
    click('#outline [data-act="add-entity"][data-kind="network"]');
    await tick();
    await setField('#side-body input[data-t="text"][data-p=\'["networks",1,"cidr"]\']', '10.77.0.0/25');
    await setField('#side-body [data-t="int"][data-p=\'["networks",1,"vlan"]\']', '99');
    await selectDevice(0);
    {
      const da = app.mdoc as ModelDoc;
      check(
        'overlapping networks with different VLANs: the interface shows an explicit ambiguity and a warning, no VLAN is picked',
        !!q(ifVlan(0, 0) + ' li[data-vlan="ambiguous"]') && /VLAN 78 \(net1\) or VLAN 99 \(net2\)/.test(text(ifVlan(0, 0))) && da.valid && da.warnings.some((w) => /ambiguous/.test(w.message)),
        text(ifVlan(0, 0)),
      );
    }
    await selectNetwork(1);
    await setField('#side-body input[data-t="text"][data-p=\'["networks",1,"cidr"]\']', '10.99.0.0/24');
    await selectDevice(0);
    check('moving the second network away resolves it again (VLAN 78), and membership follows', !!q(ifVlan(0, 0) + ' li[data-vlan="78"]') && count('.member') === 2, text(ifVlan(0, 0)));
    const ex = (app.mdoc as ModelDoc).exportText();
    check('derived members and interface VLANs are never written to the YAML', !/\n {4}members:|kind:/.test(ex) && (ex.match(/vlan: /g) || []).length === 3 && !/eth0[^\n]*vlan/.test(ex), ex);
  }

  // (the ports' VLANs are tested on the VLAN example, in the section "VLANs on ports" above)

  // export the new model
  click('#btn-save-as');
  await tick(10);
  const dlgText = q('#modal')!.textContent || '';
  check('download dialog explains the export', /downloads location/.test(dlgText) && (q('#dl-name') as HTMLInputElement).value === 'new-network.yaml');
  await answerDialog('download');
  const created = await lastDownload();
  check('new model downloaded as YAML', !!created && created.name === 'new-network.yaml' && !(app.mdoc as ModelDoc).dirty);
  if (created) {
    const re = ModelDoc.fromText(created.text, 'new-network.yaml', 'file');
    const rd = re.doc;
    const rm = rd && rd.result.model;
    check('exported new model reloads identically (valid, same YAML; loopbacks, aggregate, VLAN interface, tunnel + attrs intact)',
      !!rd && rd.valid && rd.exportText() === created.text && !!rm && rm.index.devices.get('edge2')!.logical.map((l) => l.id + ':' + l.type).join() === 'lo0:loopback,lo1:loopback' &&
        rm.index.interfaces.get('edge2:lo0')!.addresses.join(',') === '10.255.0.2/32,2001:db8:ffff::2/128,10.255.0.3/32' && rm.index.interfaces.get('edge2:lo0')!.type === 'loopback' &&
        rm.index.devices.get('router1')!.interfaces.map((i) => `${i.id}:${i.type}`).join() === 'eth0:physical,eth9:physical' &&
        rm.index.devices.get('router1')!.logical.map((i) => `${i.id}:${i.type}:${i.members.join('+')}:${i.vlan || ''}:${i.source ? i.source.iface : ''}>${i.destination ? i.destination.text : ''}`).join() === 'lo0:loopback:::>,virtual0:virtual:eth9+eth0::>,virtual1:virtual::30:>,tun0:tunnel:::eth0>edge2:lo0' &&
        rm.relations[0].attrs.some(([k, v]) => k === 'keepalive.interval' && v === '10s') && /key: 42/.test(created.text),
      created.text);
    check(
      'export → reload: members and interface VLANs are derived again, not stored',
      !!rm && networkMembers(rm, 'net1').map((m) => m.device).join() === 'router1,edge2' && interfaceVlanText(interfaceAddresses(rm, 'router1', 'eth0')) === 'VLAN 78' && !/\n {4}members:|kind:/.test(created.text),
      created.text);
    if (rd) {
      app.loadText(created.text, 'reloaded.yaml', 'file');
      click('[data-view-btn="physical"]');
      const physOk = count('.cable') === 1 && count('.net-warn') === 0;
      click('[data-view-btn="logical"]');
      check('… and both views draw the reloaded file the same way (cable with matching ends; 2 membership lines)', physOk && count('.member') === 2 && count('g.network') === 2, `${count('.member')} member lines, ${count('g.network')} networks`);
    }
  }
}
