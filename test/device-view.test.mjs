// The Device view (a pop-up of one device and its neighbours): the facts of analysis/device-neighbours.ts
// (the centre's facts, each neighbour's address on its connection, L2 only, aggregates and parallel cables as
// one line with ×n, relations with the peer's session address, interconnects, a stable order) and the drawing
// of diagram/device-view.ts (two columns or one, the cards as buttons, text kept inside its boxes).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model, example, publicExampleNames } from './helpers.mjs';

const N = load('analysis/device-neighbours.js');
const V = load('diagram/device-view.js');
const S = load('diagram/scene.js');
const T = load('layout/text.js');

const BASE = `netatlas: 1
groups:
  - {id: r1, label: Room 1, kind: room}
devices:
  - id: core
    label: Core switch
    type: router
    role: core
    group: r1
    tier: 1
    description: The campus core
    doc: [https://wiki.example/core]
    router_id: lo0
    attrs: {vendor: Arista, model: 7050X3, serial: JPE1234, rack: {row: B}}
    interfaces:
      - {id: e1}
      - {id: e2}
      - {id: e3}
      - {id: e4}
      - {id: e5, side: left}
      - {id: e6}
      - {id: e7}
      - {id: mgmt0, ip: 192.0.2.1/24}
    logical_interfaces:
      - {id: lo0, type: loopback, ip: 10.255.0.1/32}
      - {id: po1, type: virtual, members: [e1, e2]}
  - id: dist
    type: router
    interfaces:
      - {id: u1}
      - {id: u2}
    logical_interfaces:
      - {id: po1, type: virtual, members: [u1, u2], ip: 10.0.0.2/30}
  - id: acc
    type: switch
    interfaces: [{id: up, vlans: 10}, {id: up2, vlans: 10}]
  - id: pc
    type: endpoint
    interfaces: [{id: eth0, ipv4: dhcp}]
  - id: v6
    type: server
    interfaces: [{id: eth0, ip: "2001:db8::5/64"}]
  - id: dual
    type: server
    interfaces: [{id: eth0, ip: ["2001:db8::6/64", 10.0.9.6/24]}]
links:
  - {id: l1, a: core:e1, b: dist:u1}
  - {id: l2, a: core:e2, b: dist:u2}
  - {id: l3, a: core:e3, b: acc:up}
  - {id: l4, a: core:e4, b: acc:up2}
  - {id: l5, a: core:e5, b: pc:eth0}
  - {id: l6, a: core:e6, b: v6:eth0}
  - {id: l7, a: core:e7, b: dual:eth0}
`;

const byName = (ns, id) => ns.find((n) => n.device === id);

test('the centre: every fact the device has, empty ones left out, then every attrs entry in its order', () => {
  const m = model(BASE);
  const f = N.deviceFacts(m, m.index.devices.get('core'));
  const get = (field) => f.filter((x) => x.field === field).map((x) => x.value);
  assert.deepEqual(get('label'), ['Core switch']);
  assert.deepEqual(get('id'), ['core']);
  assert.deepEqual(get('type'), ['Router']);
  assert.deepEqual(get('role'), ['Core']);
  assert.deepEqual(get('group'), ['Room 1 (r1)']);
  assert.deepEqual(get('tier'), ['1']);
  assert.match(get('router_id')[0], /^lo0 \(10\.255\.0\.1\)$/);
  assert.deepEqual(get('description'), ['The campus core']);
  assert.deepEqual(get('doc'), ['https://wiki.example/core']);
  assert.deepEqual(f.filter((x) => x.field.startsWith('attrs.')).map((x) => `${x.label}=${x.value}`), ['vendor=Arista', 'model=7050X3', 'serial=JPE1234', 'rack.row=B']);
  // management interfaces, with their addresses (a Security gateway's)
  const cd = model(example('cross-domain.yaml'));
  const gw = cd.devices.find((d) => d.management.length);
  assert.ok(N.deviceFacts(cd, gw).some((x) => x.field === 'management' && /^mgmt0 10\.99\.0\.1\/24$/.test(x.value)));
  // a bare device: no empty lines
  const bare = N.deviceFacts(m, m.index.devices.get('acc'));
  assert.deepEqual(bare.map((x) => x.field), ['id', 'type']);
});

test('physical neighbours: the far address on that connection, L2 only, DHCP, IPv4 first, IPv6 when it is all', () => {
  const m = model(BASE);
  const ns = N.physicalNeighbours(m, m.index.devices.get('core'));
  assert.equal(N.addressText(byName(ns, 'dist').address), '10.0.0.2/30', 'an aggregate member’s address is its aggregate’s');
  assert.equal(N.addressText(byName(ns, 'acc').address), 'L2 only');
  assert.equal(N.addressText(byName(ns, 'pc').address), 'DHCP');
  assert.equal(N.addressText(byName(ns, 'v6').address), '2001:db8::5/64');
  const dual = byName(ns, 'dual').address;
  assert.deepEqual(dual.shown, ['10.0.9.6/24'], 'IPv4 first; IPv6 not shown beside it');
  assert.deepEqual(dual.addresses, ['10.0.9.6/24', '2001:db8::6/64']);
  assert.equal(N.addressText(dual), '10.0.9.6/24 +1');
});

test('physical neighbours: an aggregate and parallel cables to one neighbour are one line with ×n', () => {
  const m = model(BASE);
  const ns = N.physicalNeighbours(m, m.index.devices.get('core'));
  const dist = byName(ns, 'dist');
  assert.equal(dist.count, 2);
  assert.equal(N.portsText(dist), 'po1 → po1 ×2', 'a LAG is named by its aggregates');
  assert.deepEqual(dist.refs, ['link:l1', 'link:l2']);
  const acc = byName(ns, 'acc');
  assert.equal(N.portsText(acc), 'e3 → up ×2', 'parallel cables: the first pair, ×2');
  assert.deepEqual(acc.pairs, [{ near: 'e3', far: 'up' }, { near: 'e4', far: 'up2' }]);
  assert.equal(ns.length, 5, 'one neighbour per device');
  assert.equal(byName(ns, 'pc').side, 'left', 'a port with side: left asks for the left column');
  // what the line carries: a known medium and the speed, never "unspecified"
  assert.deepEqual(acc.carries, [], 'no medium and no speed written: nothing');
  const typed = model(BASE.replace('{id: l3, a: core:e3, b: acc:up}', '{id: l3, a: core:e3, b: acc:up, medium: fiber, speed: 10G}').replace('{id: l5, a: core:e5, b: pc:eth0}', '{id: l5, a: core:e5, b: pc:eth0, speed: 1G}'));
  const tn = N.physicalNeighbours(typed, typed.index.devices.get('core'));
  assert.deepEqual(byName(tn, 'acc').carries, ['fiber 10G']);
  assert.deepEqual(byName(tn, 'pc').carries, ['1G']);
  for (const n of tn) assert.ok(!n.carries.some((c) => /unspecified/.test(c)), n.device);
});

test('logical neighbours: the relations, the protocol on the line, the peer’s session address', () => {
  const text = BASE + `relations:
  - {id: b1, protocol: bgp, endpoints: [core:lo0, dist]}
  - {id: o1, protocol: ospf, endpoints: [core, dist]}
  - {id: b2, protocol: bgp, endpoints: [core, dual:eth0]}
  - {id: v1, protocol: vrrp, endpoints: [core, v6]}
`;
  const m = model(text);
  const ns = N.logicalNeighbours(m, m.index.devices.get('core'));
  const dist = byName(ns, 'dist');
  assert.deepEqual(dist.carries, ['BGP', 'OSPF']);
  assert.equal(dist.count, 2);
  assert.equal(N.addressText(dist.address), 'no address', 'the peer shares no subnet with the device and has no router ID');
  assert.equal(N.addressText(byName(ns, 'dual').address), '10.0.9.6/24 +1', 'an interface endpoint: that interface’s addresses');
  assert.equal(byName(ns, 'dual').far, 'eth0');
  assert.deepEqual(byName(ns, 'v6').carries, ['VRRP']);
  // a device endpoint: the peer's address on a subnet the device has an address in
  const shared = model(text.replace('{id: e6}', '{id: e6, ip: "2001:db8::1/64"}'));
  assert.equal(N.addressText(byName(N.logicalNeighbours(shared, shared.index.devices.get('core')), 'v6').address), '2001:db8::5/64');
  // nothing in the Logical view without relations
  assert.deepEqual(N.logicalNeighbours(model(BASE), model(BASE).index.devices.get('core')), []);
});

test('interconnects: every other device on one is a neighbour, without an IP address', () => {
  const m = model(example('vme-rack.yaml'));
  const cpu = m.devices.find((d) => m.interconnects.some((ic) => ic.id === 'vmebus' && ic.endpoints[0].device === d.id));
  const ns = N.physicalNeighbours(m, cpu);
  const bus = ns.filter((n) => n.refs.indexOf('interconnect:vmebus') >= 0);
  assert.equal(bus.length, 5, 'the five other boards on the VME bus');
  for (const n of bus) {
    assert.ok(n.carries.indexOf('VME') >= 0);
    // a board reached only over the bus has no IP address on that connection; one also cabled keeps its cable's
    if (n.refs.every((r) => r.startsWith('interconnect:'))) assert.match(N.addressText(n.address), /VME \(no IP\)/);
  }
  assert.ok(bus.some((n) => n.refs.every((r) => r.startsWith('interconnect:'))));
});

// a Y cable (cable-split.test.mjs): the trunk from srv to the fork, a leg to plc and one to pc; and a cable with converters
const SPLIT = `netatlas: 1
devices:
  - {id: srv, type: endpoint, interfaces: [{id: console, stack: opaque}, {id: eth0}]}
  - {id: plc, type: endpoint, interfaces: [{id: com1, stack: opaque}]}
  - {id: pc, type: endpoint, interfaces: [{id: usb0, stack: opaque}, {id: eth0}]}
links:
  - id: l-fibre
    a: "pc:eth0"
    b: "srv:eth0"
    parts:
      - {connector: RJ45}
      - {converter: "RJ45 / FO MM", label: mc-a}
      - {segment: fiber-mm, length: 80m}
      - {converter: "FO MM / RJ45", label: mc-b}
interconnects:
  - id: console-y
    topology: point_to_point
    technology: {name: RS-232}
    endpoints:
      - {port: "srv:console"}
      - {port: "plc:com1"}
      - {port: "pc:usb0"}
    parts:
      - {connector: RJ45}
      - {segment: "flat cable", length: 2m}
      - split: "Y, RJ45 / 2 x RS-232"
        label: y1
        legs:
          - end: "plc:com1"
            parts: [{connector: DB9}]
          - end: "pc:usb0"
            label: to the PC
            parts:
              - {adapter: "RS-232 / USB", label: FTDI}
              - {connector: USB-A}
`;

test('a split cable: from the trunk end one line per leg with its label and parts; from a leg end the trunk end only', () => {
  const m = model(SPLIT);
  const line = (n) => [n.device, N.portsText(n), n.leg || '', n.via, n.partsText.join(' | ')];
  const ic = (dev) => N.physicalNeighbours(m, m.index.devices.get(dev)).filter((n) => n.refs.indexOf('interconnect:console-y') >= 0).map(line);
  // (two lines from one port: by name)
  assert.deepEqual(ic('srv'), [
    ['pc', 'console → usb0', 'to the PC', 'via y1, FTDI', 'RJ45 · flat cable 2m · split y1 · adapter FTDI · USB-A'],
    ['plc', 'console → com1', 'leg to plc:com1', 'via y1', 'RJ45 · flat cable 2m · split y1 · DB9'],
  ]);
  // a leg's end reaches the trunk end over its own leg (its parts from its end), never the other leg's end
  assert.deepEqual(ic('plc'), [['srv', 'com1 → console', 'leg to plc:com1', 'via y1', 'DB9 · split y1 · flat cable 2m · RJ45']]);
  assert.deepEqual(ic('pc'), [['srv', 'usb0 → console', 'to the PC', 'via FTDI, y1', 'USB-A · adapter FTDI · split y1 · flat cable 2m · RJ45']]);
  assert.ok(!N.physicalNeighbours(m, m.index.devices.get('plc')).some((n) => n.device === 'pc'), 'leg to leg is not joined');
  // a leg is a line of its own: it is not folded into the card of a device also reached by a cable
  const fromSrv = N.physicalNeighbours(m, m.index.devices.get('srv')).filter((n) => n.device === 'pc');
  assert.deepEqual(fromSrv.map((n) => n.refs), [['link:l-fibre'], ['interconnect:console-y']]);
});

const plain_ = (y) => y.replace(/      - \{converter[^\n]*\n/g, '').replace('{connector: RJ45}', '{connector: RJ45, label: J1}').replace('{segment: fiber-mm, length: 80m}', '{segment: fiber-mm, length: 80m, label: patch-1}');

test('a cable with parts: named from the device outward, in short (converters by name) and in full', () => {
  const m = model(SPLIT);
  const link = (from) => N.physicalNeighbours(m, m.index.devices.get(from)).find((n) => n.refs[0] === 'link:l-fibre');
  // written from end a (pc) to end b (srv)
  assert.equal(link('pc').via, 'via mc-a, mc-b');
  assert.deepEqual(link('pc').partsText, ['RJ45 · converter mc-a · fiber-mm 80m · converter mc-b']);
  assert.equal(link('srv').via, 'via mc-b, mc-a');
  assert.deepEqual(link('srv').partsText, ['converter mc-b · fiber-mm 80m · converter mc-a · RJ45']);
  // only connectors and segments: the parts themselves; none: nothing
  const plain = model(SPLIT.replace(/      - \{converter[^\n]*\n/g, ''));
  assert.equal(N.physicalNeighbours(plain, plain.index.devices.get('pc')).find((n) => n.refs[0] === 'link:l-fibre').via, 'via RJ45, fiber-mm 80m');
  // a labelled connector or segment is named by its label, an unlabelled one as before
  const named = model(plain_(SPLIT));
  assert.equal(N.physicalNeighbours(named, named.index.devices.get('pc')).find((n) => n.refs[0] === 'link:l-fibre').via, 'via J1, patch-1');
  const none = model(BASE);
  for (const n of N.physicalNeighbours(none, none.index.devices.get('core'))) assert.deepEqual([n.via, n.partsText, n.leg], ['', [], undefined]);
  for (const n of N.logicalNeighbours(none, none.index.devices.get('core'))) assert.deepEqual([n.via, n.partsText], ['', []]);
});

test('the drawing: a line names its leg and parts in short under it, the full parts as its hover; narrow, in the card', () => {
  const m = model(SPLIT);
  for (const width of [1100, 600]) {
    const f = N.deviceViewFacts(m, 'srv', 'physical');
    const { root } = V.deviceViewScene(f, 'physical', width);
    // (wrapped to the room it has)
    const text = S.textOf(root).replace(/\s+/g, ' ');
    assert.match(text, /to the PC · via y1, FTDI/, `${width}`);
    assert.match(text, /leg to plc:com1 · via y1/, `${width}`);
    const titles = [];
    const walk = (n) => {
      if (n && n.tag === 'title') titles.push(S.textOf(n).trim());
      for (const c of (n && n.children) || []) walk(c);
    };
    walk(root);
    assert.ok(titles.indexOf('RJ45 · flat cable 2m · split y1 · adapter FTDI · USB-A') >= 0, titles.join(' | '));
    assert.ok(titles.indexOf('converter mc-b · fiber-mm 80m · converter mc-a · RJ45') >= 0, titles.join(' | '));
    // two cards for pc (the cable and the leg), each a button
    assert.equal(cls(root, 'dv-card').filter((c) => c.attrs['data-device'] === 'pc').length, 2);
  }
});

test('deterministic: the same order whatever the order of the file', () => {
  const m1 = model(BASE);
  const lines = BASE.split('\n');
  const at = lines.indexOf('links:');
  const shuffled = lines.slice(0, at + 1).concat(lines.slice(at + 1).filter((l) => l).reverse(), ['']).join('\n');
  const m2 = model(shuffled);
  const key = (m) => N.physicalNeighbours(m, m.index.devices.get('core')).map((n) => `${n.device} ${N.portsText(n)} ${N.addressText(n.address)}`);
  assert.deepEqual(key(m2), key(m1));
  assert.deepEqual(key(m1).map((x) => x.split(' ')[0]), ['dist', 'acc', 'pc', 'v6', 'dual'], 'by the near port’s place');
});

test('every public example: the facts of every device in both views, without throwing', () => {
  for (const name of publicExampleNames) {
    const m = model(example(name));
    for (const d of m.devices)
      for (const view of ['physical', 'logical']) {
        const f = N.deviceViewFacts(m, d.id, view);
        assert.ok(f && f.facts.some((x) => x.field === 'id'), `${name} ${d.id}`);
        for (const n of f.neighbours) assert.ok(N.addressText(n.address).length > 0, `${name} ${d.id} → ${n.device}: an address or a note`);
      }
  }
  assert.equal(N.deviceViewFacts(model(BASE), 'nosuch', 'physical'), null);
});

// ---------------------------------------------------------------- the drawing

const cls = (v, c) => S.findAll(v, (n) => S.hasClass(n, c));
const rectOf = (g) => g.children.find((c) => c.tag === 'rect');

test('the drawing: two columns when wide, every card a button naming its device, its address and type', () => {
  const m = model(BASE);
  const f = N.deviceViewFacts(m, 'core', 'physical');
  const { root, narrow, width } = V.deviceViewScene(f, 'physical', 1100);
  assert.equal(narrow, false);
  const cards = cls(root, 'dv-card');
  assert.equal(cards.length, 5);
  for (const c of cards) {
    assert.equal(c.attrs.role, 'button');
    assert.equal(c.attrs.tabindex, '0');
    assert.ok(c.attrs['data-device']);
    assert.match(c.attrs['aria-label'], /: show its device view$/);
  }
  const pc = cards.find((c) => c.attrs['data-device'] === 'pc');
  assert.match(S.textOf(pc), /DHCP/);
  assert.match(S.textOf(pc), /Endpoint/);
  const centre = cls(root, 'dv-centre')[0];
  const cx = Number(rectOf(centre).attrs.x);
  const xs = cards.map((c) => Number(rectOf(c).attrs.x));
  assert.ok(xs.some((x) => x < cx) && xs.some((x) => x > cx), 'cards on both sides');
  assert.ok(Number(rectOf(pc).attrs.x) < cx, 'side: left puts the card on the left');
  assert.ok(width <= 1100, `${width} px`);
  assert.ok(V.NARROW < 1000 && V.deviceViewScene(f, 'physical', V.NARROW).width <= V.NARROW, 'the two columns fit from NARROW on');
  assert.match(S.textOf(root), /po1 → po1 ×2/);
  assert.match(S.textOf(root), /vendor\nArista/);
});

test('the drawing: narrow, one column under the device; none, a sentence', () => {
  const m = model(BASE);
  const f = N.deviceViewFacts(m, 'core', 'physical');
  const s = V.deviceViewScene(f, 'physical', 420);
  assert.equal(s.narrow, true);
  assert.ok(s.width <= 420, `fits ${s.width}`);
  const cards = cls(s.root, 'dv-card');
  assert.equal(new Set(cards.map((c) => rectOf(c).attrs.x)).size, 1, 'one column');
  assert.match(S.textOf(cards[0]), /→/, 'the line’s label is in the card');
  const lone = V.deviceViewScene(N.deviceViewFacts(m, 'core', 'logical'), 'logical', 1100);
  assert.match(S.textOf(lone.root), /No relations with other devices/);
});

test('the drawing: long values wrap inside the boxes, a cut one keeps its whole text as a hover', () => {
  const long = 'word '.repeat(200).trim();
  const m = model(BASE.replace('description: The campus core', `description: ${long}`).replace('label: Core switch', 'label: A very long device label that goes on and on and on'));
  const f = N.deviceViewFacts(m, 'core', 'physical');
  for (const w of [1100, 420]) {
    const { root } = V.deviceViewScene(f, 'physical', w);
    const centre = cls(root, 'dv-centre')[0];
    const box = rectOf(centre).attrs;
    const right = Number(box.x) + Number(box.width);
    for (const t of S.findAll(centre, (n) => n.tag === 'text')) {
      const x = Number(t.attrs.x);
      const size = /dv-title/.test(t.attrs.class) ? 15 : /dv-value/.test(t.attrs.class) ? 12 : 11;
      const lines = t.text !== undefined ? [t.text] : t.children.filter((c) => c.tag === 'tspan').map((c) => c.text);
      for (const l of lines) assert.ok(x + T.textWidth(l, size) <= right + 0.5, `${w}: "${l}" stays in the box`);
    }
    const desc = S.findAll(centre, (n) => n.attrs['data-field'] === 'description')[0];
    const title = S.findAll(desc, (n) => n.tag === 'title')[0];
    assert.equal(title && title.text, long, 'the whole text in a hover');
  }
});

test('the drawing: model text only as text, no link or handler attributes', () => {
  const m = model(BASE.replace('label: Core switch', 'label: "<img src=x onerror=alert(1)>"'));
  const { root } = V.deviceViewScene(N.deviceViewFacts(m, 'core', 'physical'), 'physical', 1100);
  S.walk(root, (n) => {
    for (const a of Object.keys(n.attrs)) assert.ok(!/^on/i.test(a) && a !== 'href' && a !== 'src' && a !== 'style', a);
  });
  assert.ok(S.textOf(root).includes('<img src=x onerror=alert(1)>'));
});
