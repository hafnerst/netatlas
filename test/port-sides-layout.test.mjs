// The edges ports sit on, in the Physical view (layout/physical.ts portSide, layoutPorts): a pinned
// `side` first, else the edge facing the peer when the device's port_sides allows it, else the allowed
// edge that faces the peer best; a model without the keys is drawn exactly as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load, root, sessionFromYaml, publicExampleNames, example } from './helpers.mjs';
import { geometry, problems, physicalBindingProblems, segHits, logicalScene, logicalBindingProblems } from './scene-geometry.mjs';

const L = load('layout/physical.js');
const I = load('layout/input.js');
const PS = load('model/port-sides.js');
const D = load('diagram/physical.js');

const SIDES = ['top', 'bottom', 'left', 'right'];
const TEXT = readFileSync(join(root, 'test', 'examples', 'port-sides.yaml'), 'utf8');

const sessionOf = (text) => {
  const { session, result } = sessionFromYaml(text);
  assert.ok(session, result.errors.map((e) => e.message).join(' | '));
  return session;
};
/** every cable end's port: "device iface" -> {side, auto} (the drawn boxes, as the diagram places them) */
const portsOf = (session) => {
  const m = session.viewModel('physical');
  const boxes = D.physicalBoxes(session.physicalLayout(), new Map());
  const out = new Map();
  for (const p of L.assignPorts(I.portLinks(m).concat(I.opaquePortLinks(m)), boxes, PS.portSideMap(m))) out.set(`${p.device} ${p.iface}`, { side: p.side, auto: p.auto, x: Math.round(p.x), y: Math.round(p.y) });
  return out;
};
const scene = (session, orthogonal) => D.renderPhysical(session.viewModel('physical'), session.physicalLayout(), { showLabels: true, showGroups: true, positions: new Map(), orthogonal });

test('portSide: a pinned side wins; the facing edge is kept when allowed; otherwise the allowed edge with the best dot product', () => {
  const facingOf = (dx, dy) => (Math.abs(dy) >= 0.35 * Math.abs(dx) && Math.abs(dy) > 20 ? (dy > 0 ? 'bottom' : 'top') : dx > 0 ? 'right' : 'left');
  const dot = (s, dx, dy) => (s === 'right' ? dx : s === 'left' ? -dx : s === 'bottom' ? dy : -dy);
  const dirs = [];
  for (let a = 0; a < 360; a += 15) dirs.push([Math.round(200 * Math.cos((a * Math.PI) / 180)), Math.round(200 * Math.sin((a * Math.PI) / 180))]);
  // every set of allowed edges (1 to 4), every direction
  for (let mask = 1; mask < 16; mask++) {
    const allowed = SIDES.filter((_, i) => mask & (1 << i));
    for (const [dx, dy] of dirs) {
      const facing = facingOf(dx, dy);
      const got = L.portSide(facing, dx, dy, undefined, allowed);
      assert.ok(allowed.includes(got), `${allowed} ${dx},${dy}: ${got}`);
      if (allowed.includes(facing)) assert.equal(got, facing, `${allowed} ${dx},${dy}: the facing edge stays`);
      else for (const s of allowed) assert.ok(dot(got, dx, dy) >= dot(s, dx, dy), `${allowed} ${dx},${dy}: ${got} faces the peer at least as well as ${s}`);
      // a pinned side wins over everything, inside port_sides or not
      for (const pin of SIDES) assert.equal(L.portSide(facing, dx, dy, pin, allowed), pin);
    }
  }
  // no port_sides: the facing edge, always
  assert.equal(L.portSide('top', 5, -100, undefined, undefined), 'top');
  // ties: equal dot products go by right, left, bottom, top
  assert.equal(L.portSide('top', 0, -100, undefined, ['left', 'right']), 'right', 'peer straight above, left/right only');
  assert.equal(L.portSide('top', 0, -100, undefined, ['right', 'left']), 'right', 'the written order does not matter');
  assert.equal(L.portSide('right', 100, 0, undefined, ['top', 'bottom']), 'bottom', 'peer straight beside, top/bottom only');
  assert.equal(L.portSide('bottom', 100, 100, undefined, ['left', 'top']), 'left', 'peer down right, left/top only: both face away equally');
  assert.equal(L.portSide('bottom', 100, 100, undefined, ['top', 'left']), 'left');
  // and a strictly better edge wins over the tie order
  assert.equal(L.portSide('top', -10, -100, undefined, ['left', 'right']), 'left', 'peer above and a little left');
});

test('the test model: port_sides keeps the router\'s ports left and right; side beats it; an aggregate\'s side places its members; an opaque port pinned away from its peer', () => {
  const s = sessionOf(TEXT);
  const p = portsOf(s);
  const side = (k) => (p.get(k) || {}).side;
  // core: port_sides [left, right]; its uplinks go up and its server down, yet they sit on left/right
  for (const k of ['core up1', 'core up2', 'core down1', 'core loopa', 'core loopb']) assert.ok(['left', 'right'].includes(side(k)), `${k}: ${side(k)}`);
  assert.equal(side('core up1'), 'right', 'wan1 is straight above: the tie goes right');
  // the self-loop keeps today's edge (left), which port_sides allows
  assert.equal(side('core loopa'), 'left');
  assert.equal(side('core loopb'), 'left');
  // pin1: side top, outside port_sides: it wins; its automatic edge is an allowed one
  assert.equal(side('core pin1'), 'top');
  assert.ok(['left', 'right'].includes(p.get('core pin1').auto), p.get('core pin1').auto);
  // bond0 (side: bottom) places its members lag1 and lag2; their automatic edge is an allowed one
  assert.equal(side('core lag1'), 'bottom');
  assert.equal(side('core lag2'), 'bottom');
  assert.ok(['left', 'right'].includes(p.get('core lag1').auto));
  // dist: port_sides [top] only
  assert.equal(side('dist a1'), 'top');
  assert.equal(side('dist a2'), 'top');
  // an interconnect's opaque port: pinned left, its peer (gps) to its right
  assert.equal(side('ctl com1'), 'left');
  assert.equal(p.get('ctl com1').auto, 'right');
  assert.equal(side('gps com1'), 'left', 'the peer is unpinned: it faces ctl');
  // ports nobody pins are automatic: side and auto agree
  for (const [k, v] of p) if (!['core pin1', 'core lag1', 'core lag2', 'ctl com1'].includes(k)) assert.equal(v.side, v.auto, k);
});

test('the test model draws cleanly in both routings: ports on their edges, no cable through a box (its own ones too), the LAG bracket on the members\' edge', () => {
  const s = sessionOf(TEXT);
  const m = s.viewModel('physical');
  for (const orthogonal of [undefined, true]) {
    const res = scene(s, orthogonal);
    const what = orthogonal ? 'Structured' : 'standard';
    assert.deepEqual(problems(res.root), [], what);
    assert.deepEqual(physicalBindingProblems(m, res.root), [], what);
    const g = geometry(res.root);
    assert.ok(g.cables.length >= 7, what);
    // a port on an edge that faces away from its peer: the cable leaves outward and goes around its own box
    const shrunk = (b) => ({ x: b.x + 2, y: b.y + 2, w: b.w - 4, h: b.h - 4 });
    const own = [];
    for (const c of g.cables) {
      const l = m.index.links.get(c.ref.slice(5));
      for (const d of g.devices.filter((x) => x.ref === 'device:' + l.a.device || x.ref === 'device:' + l.b.device)) for (let k = 0; k + 1 < c.pts.length; k++) if (segHits(c.pts[k], c.pts[k + 1], shrunk(d.box))) own.push(`${c.ref} through ${d.ref}`);
    }
    assert.deepEqual(own, [], what);
    // the serial line from ctl's left edge to gps on its right goes around ctl
    const ic = [];
    const walk = (n) => {
      if (n && n.attrs && /\bic-line\b/.test(n.attrs.class || '') && n.attrs.d) ic.push(n.attrs.d);
      for (const c of (n && n.children) || []) if (c && typeof c === 'object') walk(c);
    };
    walk(res.root);
    assert.equal(ic.length, 1, what);
    const pts = ic[0].slice(1).split('L').map((t) => t.trim().split(/[ ,]+/).map(Number)).map(([x, y]) => ({ x, y }));
    const ctl = g.devices.find((d) => d.ref === 'device:ctl').box;
    for (let k = 0; k + 1 < pts.length; k++) assert.ok(!segHits(pts[k], pts[k + 1], shrunk(ctl)), `${what}: the serial line runs through ctl: ${ic[0]}`);
    // the aggregate's bracket follows its members to the bottom edge
    const marks = [];
    const walk2 = (n) => {
      if (n && n.attrs && /\blag-mark\b/.test(n.attrs.class || '') && n.attrs['data-ref'] === 'iface:core:bond0') marks.push(n.attrs['data-side']);
      for (const c of (n && n.children) || []) if (c && typeof c === 'object') walk2(c);
    };
    walk2(res.root);
    assert.deepEqual(marks, ['bottom'], what);
  }
});

test('Session.autoPortSide: a port\'s automatic edge (its own side left out, port_sides applied); null without a cable', () => {
  const s = sessionOf(TEXT);
  const p = portsOf(s);
  assert.equal(s.autoPortSide('core', 'pin1'), p.get('core pin1').auto);
  assert.ok(['left', 'right'].includes(s.autoPortSide('core', 'pin1')));
  assert.equal(s.autoPortSide('core', 'up1'), 'right');
  assert.equal(s.autoPortSide('ctl', 'com1'), 'right');
  assert.equal(s.autoPortSide('srv', 'eth0'), 'top');
  assert.equal(s.autoPortSide('core', 'bond0'), null, 'an aggregate has no cable of its own: its members do');
  assert.equal(s.autoPortSide('nope', 'eth0'), null);
});

test('port_sides with all four edges, and a side equal to the automatic one, change nothing', () => {
  const plain = TEXT.replace('    port_sides: [left, right]\n', '').replace(', side: top, logical_side: right}', ', logical_side: right}').replace(', side: bottom}', '}').replace('      - {id: com1, stack: opaque, side: left}', '      - {id: com1, stack: opaque}').replace('    port_sides: [top]\n', '');
  assert.doesNotMatch(plain, /^ +port_sides:/m, 'no port_sides left');
  assert.doesNotMatch(plain, /[{ ,]side: (?:top|bottom|left|right)/, 'no physical side left');
  const base = scene(sessionOf(plain)).root;
  const all4 = sessionOf(plain.replace('    label: Core router\n', '    label: Core router\n    port_sides: [top, bottom, left, right]\n'));
  assert.deepEqual(scene(all4).root, base, 'all four edges: drawn as without the key');
  const auto = portsOf(sessionOf(plain)).get('core up1').side;
  const same = sessionOf(plain.replace('{id: up1, ip: 10.0.1.1/30}', `{id: up1, ip: 10.0.1.1/30, side: ${auto}}`));
  assert.deepEqual(scene(same).root, base, 'a side pinned where it would be anyway');
});

test('without the keys, the layout input of every public example has no portSides (its signature, layout and scenes are as before: test/default-arrange.test.mjs pins them)', () => {
  // the public examples that write one of the keys: only they may have it in their layout input, and they must
  const WRITES = ['remote-sensor-site.yaml'];
  let without = 0;
  for (const name of publicExampleNames) {
    const text = example(name);
    const s = sessionOf(text);
    const m = s.viewModel('physical');
    const writes = WRITES.includes(name);
    const keys = /^\s+(- )?port_sides:/m.test(text) || /[{,] ?side: ?(left|right|top|bottom)\b/.test(text);
    assert.equal(keys, writes, `${name}: writes a port's side`);
    assert.equal(PS.portSideMap(m).size > 0, writes, name);
    assert.equal('portSides' in I.layoutInput(m), writes, name);
    if (!writes) without++;
  }
  assert.equal(without, publicExampleNames.length - WRITES.length);
});

test('deterministic: the devices, interfaces and links in reverse order give the same ports', () => {
  // the test model with each of its lists reversed (devices, a device's interfaces, links)
  const reverseBlock = (text, header, itemIndent) => {
    const i = text.indexOf(header);
    const start = i + header.length;
    let end = text.indexOf('\n\n', start);
    if (end < 0) end = text.length;
    const lines = text.slice(start, end).split('\n');
    const items = [];
    for (const l of lines) if (l.startsWith(itemIndent + '- ') || !items.length) items.push([l]);
    else items[items.length - 1].push(l);
    return text.slice(0, start) + items.reverse().map((x) => x.join('\n')).join('\n') + text.slice(end);
  };
  let rev = reverseBlock(TEXT, 'devices:\n', '  ');
  rev = reverseBlock(rev, 'links:\n', '  ');
  rev = rev.replace(/(    interfaces:\n)((?:      - .*\n)+)/, (_, h, body) => h + body.trimEnd().split('\n').reverse().join('\n') + '\n');
  assert.notEqual(rev, TEXT);
  const a = portsOf(sessionOf(TEXT));
  const b = portsOf(sessionOf(rev));
  assert.deepEqual([...b.entries()].sort(), [...a.entries()].sort());
  assert.equal(I.layoutSignature(I.layoutInput(sessionOf(rev).viewModel('physical'))), I.layoutSignature(I.layoutInput(sessionOf(TEXT).viewModel('physical'))));
});

test('Logical view: logical_side fixes a row\'s port (and the device\'s own) on the far side; the routes stay clean in both routings', () => {
  const G = load('diagram/logical.js');
  const sidesOf = (text, orthogonal) => {
    const s = sessionOf(text);
    const m = s.viewModel('logical');
    const res = G.renderLogical(m, s.logicalLayout(), { showLabels: true, showNetworks: true, showRoutes: false, showGroups: true, hiddenProtocols: new Set(), positions: new Map(), orthogonal });
    assert.deepEqual(problems(res.root), [], 'scene');
    assert.deepEqual(logicalBindingProblems(m, res.root), [], 'bindings');
    return new Map(logicalScene(res.root).ports.map((p) => [p.ref, p.side]));
  };
  const plain = TEXT.replace(/ *logical_side: (left|right)\n|, logical_side: (left|right)/g, '');
  assert.doesNotMatch(plain, /logical_side: /);
  for (const orthogonal of [undefined, true]) {
    const auto = sidesOf(plain, orthogonal);
    const pinned = sidesOf(TEXT, orthogonal);
    // without the keys both face their peers: pin1 toward edge (left), core's own port toward srv (right)
    assert.equal(auto.get('iface:core:pin1'), 'left');
    assert.equal(auto.get('device:core'), 'right');
    // fixed on the far side
    assert.equal(pinned.get('iface:core:pin1'), 'right');
    assert.equal(pinned.get('device:core'), 'left');
    // the peers are not fixed: chosen as before
    assert.equal(pinned.get('iface:edge:eth0'), auto.get('iface:edge:eth0'));
  }
});

test('a left/right side keeps label room only for what is drawn: unnamed cable ends stack compactly, named ones keep the room for their names (issue #164)', () => {
  const PEERS = ['device2', 'device3', 'device4', 'device5'];
  const yaml = (named) => {
    let y = 'netatlas: 1\ndevices:\n';
    y += `  - id: device1\n    type: server\n    port_sides: [right]\n${named ? '    interfaces:\n' + PEERS.map((_, i) => `      - {id: eth${i + 1}}\n`).join('') : ''}`;
    for (const d of PEERS) y += `  - id: ${d}\n    type: server\n${named ? '    interfaces:\n      - {id: eth0}\n' : ''}`;
    y += 'links:\n';
    PEERS.forEach((d, i) => (y += named ? `  - {id: c${i}, a: device1:eth${i + 1}, b: ${d}:eth0}\n` : `  - {id: c${i}, a: device1, b: ${d}}\n`));
    return y;
  };
  // the peers spread from above to below device1, as in the report
  const at = new Map([['device1', { x: 60, y: 380 }], ['device5', { x: 350, y: 40 }], ['device3', { x: 350, y: 140 }], ['device2', { x: 370, y: 240 }], ['device4', { x: 350, y: 340 }]]);
  const box = (named) => D.physicalBoxes(sessionOf(yaml(named)).physicalLayout(), at);
  const bare = box(false);
  const named = box(true);
  const base = bare.get('device2').h;
  const h = bare.get('device1').h;
  // four 9-px ports, 14 apart, plus the margin at the ends: no room for labels that are not there
  assert.equal(h, 4 * 14 + 16, `unnamed: ${h}`);
  assert.ok(h < 1.5 * base, `unnamed: ${h} against a plain box of ${base}`);
  // a named port's label sits above its cable: that room stays
  assert.equal(named.get('device1').h, 4 * 22 + 16, `named: ${named.get('device1').h}`);
  // the ports themselves: every one on the right edge, inside the box, apart
  const ports = L.assignPorts(I.portLinks(sessionOf(yaml(false)).viewModel('physical')), bare, PS.portSideMap(sessionOf(yaml(false)).viewModel('physical'))).filter((p) => p.device === 'device1');
  assert.equal(ports.length, 4);
  const b = bare.get('device1');
  const ys = ports.map((p) => p.y).sort((u, v) => u - v);
  for (const p of ports) assert.equal(p.side, 'right');
  assert.ok(ys[0] >= b.cy - b.h / 2 && ys[3] <= b.cy + b.h / 2, JSON.stringify({ ys, b }));
  for (let i = 1; i < 4; i++) assert.ok(ys[i] - ys[i - 1] >= 13.99, JSON.stringify(ys));
});

// issue #164 (round 3): a device box is as tall as its normal size or the compact stack of its side ports' slots
// (+ a margin), never taller so that a port can sit opposite a peer outside the box's span
const FAN = (ifaces, extra = '') => `netatlas: 1
devices:
  - {id: device1, type: server, port_sides: [right]${ifaces ? ', interfaces: [a, b, c, d]' : ''}}
  - {id: device2, type: server${ifaces ? ', interfaces: [a]' : ''}}
  - {id: device3, type: server${ifaces ? ', interfaces: [a]' : ''}}
  - {id: device4, type: server${ifaces ? ', interfaces: [a]' : ''}}
  - {id: device5, type: server${ifaces ? ', interfaces: [a]' : ''}}
links:
  - {id: l1, a: ${ifaces ? '"device1:a"' : 'device1'}, b: ${ifaces ? '"device5:a"' : 'device5'}}
  - {id: l2, a: ${ifaces ? '"device1:b"' : 'device1'}, b: ${ifaces ? '"device3:a"' : 'device3'}}
  - {id: l3, a: ${ifaces ? '"device1:c"' : 'device1'}, b: ${ifaces ? '"device2:a"' : 'device2'}}
  - {id: l4, a: ${ifaces ? '"device1:d"' : 'device1'}, b: ${ifaces ? '"device4:a"' : 'device4'}}
${extra}`;
const UP_RIGHT = new Map([['device1', { x: 0, y: 300 }], ['device5', { x: 300, y: 0 }], ['device3', { x: 300, y: 100 }], ['device2', { x: 320, y: 200 }], ['device4', { x: 300, y: 280 }]]);
const fanBoxes = (text, positions) => {
  const s = sessionOf(text);
  const boxes = D.physicalBoxes(s.physicalLayout(), positions);
  const m = s.viewModel('physical');
  const ports = L.assignPorts(I.portLinks(m).concat(I.opaquePortLinks(m)), boxes, PS.portSideMap(m)).filter((p) => p.device === 'device1');
  return { boxes, ports };
};

test('side ports: four unnamed cables to peers up and to the right give a box of the compact stack, not 2.5 times a normal box', () => {
  const { boxes, ports } = fanBoxes(FAN(false), UP_RIGHT);
  const normal = boxes.get('device2').h;
  const b = boxes.get('device1');
  // four bare slots (8 above + 6 below) + the margin of 16, and no more
  assert.equal(b.h, Math.max(normal, 4 * 14 + 16));
  assert.ok(b.h < 1.5 * normal, `${b.h} against a normal ${normal}`);
  // the ports sit on the right edge, stacked inside the box, at the end nearest their peers (the top), in the peers' order
  assert.deepEqual(ports.map((p) => p.side), ['right', 'right', 'right', 'right']);
  const ys = ports.slice().sort((p, q) => p.y - q.y);
  assert.ok(ys.every((p) => p.y >= b.cy - b.h / 2 && p.y <= b.cy + b.h / 2), 'inside the box');
  assert.deepEqual(ys.map((p) => p.linkId), ['l1', 'l2', 'l3', 'l4']);
  for (let i = 1; i < ys.length; i++) assert.ok(ys[i].y - ys[i - 1].y >= 14 - 0.01, 'a slot apart');
});

test('side ports: named ports keep the room their labels need; peers inside the box\'s span need no growth', () => {
  const { boxes, ports } = fanBoxes(FAN(true), UP_RIGHT);
  const b = boxes.get('device1');
  // a name above (16) and 6 below per slot
  assert.equal(b.h, 4 * 22 + 16);
  const ys = ports.map((p) => p.y).sort((p, q) => p - q);
  for (let i = 1; i < ys.length; i++) assert.ok(ys[i] - ys[i - 1] >= 22 - 0.01, `slots ${ys.join()}`);
  // two ports whose peers are right beside the box: a normal box
  const two = fanBoxes(FAN(false).replace(/  - \{id: l[34].*\n/g, ''), new Map([['device1', { x: 0, y: 0 }], ['device5', { x: 300, y: -10 }], ['device3', { x: 300, y: 10 }], ['device2', { x: 0, y: 200 }], ['device4', { x: 0, y: 300 }]]));
  assert.equal(two.boxes.get('device1').h, two.boxes.get('device2').h);
});
