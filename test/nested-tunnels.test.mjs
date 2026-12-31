// A tunnel that goes through the tunnel of other devices (GRE between two routers, IPsec between the VPN gateways in front
// of them) is drawn inside it: from the router to its gateway, under the gateway's box, inside the tube to the other gateway,
// and on to the other router. In every arrangement, whatever the devices are called and however the file is ordered.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, model, validate } from './helpers.mjs';


const { Session } = load('diagram/session.js');
const { STRATEGIES, STRATEGY_ROUTING, strategyPositions } = load('layout/strategies.js');
const { buildBundles } = load('layout/bundles.js');
const { layoutInput } = load('layout/input.js');
const { drawioModelFile } = load('diagram/drawio.js');

const router = (id, gw, n, more = '') => `  - {id: ${id}, type: router, interfaces: [{id: lan, ip: 10.${n}.0.1/30}, {id: b, ip: 10.${n}.1.1/24}], logical_interfaces: [{id: lo0, type: loopback, ip: 10.255.${n}.1/32}, {id: t, type: tunnel, tunnel_mode: gre, ip: 172.31.0.${n}/30, source: lo0, destination: 10.255.${3 - n}.1}${more}], routes: [{prefix: 0.0.0.0/0, via: 10.${n}.0.2}]}\n`;
const gateway = (id, n) => `  - {id: ${id}, type: vpn_gateway, services: {vpn: {operation: site_to_site, technology: ipsec, tunnels: [st0], protected: [10.${n}.0.0/16]}}, interfaces: [{id: lan, ip: 10.${n}.0.2/30}, {id: wan, ip: 198.51.100.${n}/30}], logical_interfaces: [{id: st0, type: tunnel, ip: 169.254.0.${n}/30, source: wan, destination: 198.51.100.${3 - n}}], routes: [{prefix: 10.255.${n}.1/32, via: 10.${n}.0.1}, {prefix: 10.255.${3 - n}.1/32, via: 169.254.0.${3 - n}}]}\n`;
const net = ([r1, g1, r2, g2], { over = '[l1, sec, l3]', extra = '', more1 = '', more2 = '', secOver = '[wan]' } = {}) => `netatlas: 1
title: t
devices:
${router(r1, g1, 1, more1)}${gateway(g1, 1)}${router(r2, g2, 2, more2)}${gateway(g2, 2)}links:
  - {id: l1, a: "${r1}:lan", b: "${g1}:lan"}
  - {id: wan, a: "${g1}:wan", b: "${g2}:wan"}
  - {id: l3, a: "${g2}:lan", b: "${r2}:lan"}
relations:
  - {id: sec, protocol: ipsec, endpoints: ["${g1}:st0", "${g2}:st0"], over: ${secOver}}
  - {id: tun, protocol: gre, endpoints: ["${r1}:t", "${r2}:t"], over: ${over}}
  - {id: igp, protocol: ospf, endpoints: ["${r1}:t", "${r2}:t"], over: tun}
${extra}`;
/** The model of a file that only has warnings. */
const loose = (text) => { const r = validate.loadModel(text); assert.deepEqual(r.errors, []); return r.model; };
const NAMES = ['r1', 'g1', 'r2', 'g2'];

function drawn(m, strategy = 'default', set = () => {}) {
  const s = new Session(m);
  s.state.view = 'logical';
  const pos = strategyPositions('logical', layoutInput(m), strategy);
  s.positionsFor = () => pos;
  s.routingFor = () => (STRATEGY_ROUTING[strategy] === 'orthogonal' ? 'orthogonal' : undefined);
  set(s.state);
  return s.render();
}
const walk = (n, f) => { if (n && typeof n === 'object') { f(n); (n.children || []).forEach((c) => walk(c, f)); } };
const has = (n, c) => ((n.attrs && n.attrs.class) || '').split(' ').includes(c);
function parts(root) {
  const lines = new Map();
  const boxes = new Map();
  const order = [];
  const labels = [];
  const ports = [];
  walk(root, (n) => {
    const ref = n.attrs && n.attrs['data-ref'];
    if (has(n, 'rel')) {
      const p = n.children.find((c) => has(c, 'tube-outer') || has(c, 'rel-line'));
      order.push(ref.slice(9));
      lines.set(ref.slice(9), { pts: p.attrs.d.slice(1).split('L').map((x) => x.trim().split(' ').map(Number)), width: Number(p.attrs['stroke-width']), from: n.attrs['data-from'] });
    }
    if (has(n, 'device')) walk(n, (c) => { if (has(c, 'dev-box')) boxes.set(ref.slice(7), Object.fromEntries(['x', 'y', 'width', 'height'].map((k) => [k, Number(c.attrs[k])]))); });
    if (has(n, 'lport')) ports.push(ref);
    if (has(n, 'pill')) { let t = ''; walk(n, (c) => { if (c.text) t += c.text + ' '; }); labels.push([ref, t.replace(/\s+/g, ' ').trim()]); }
  });
  return { lines, boxes, order, labels, ports };
}
/** Distance of a point from a polyline. */
function away([x, y], pts) {
  let best = Infinity;
  for (let k = 0; k + 1 < pts.length; k++) {
    const [[ax, ay], [bx, by]] = [pts[k], pts[k + 1]];
    const l = (bx - ax) ** 2 + (by - ay) ** 2;
    const t = l ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / l)) : 0;
    best = Math.min(best, Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay)));
  }
  return best;
}
const inBox = ([x, y], b, d = 0) => x > b.x - d && x < b.x + b.width + d && y > b.y - d && y < b.y + b.height + d;
/** The points along a polyline, a few pixels apart. */
const along = (pts) => pts.slice(1).flatMap((q, k) => { const p = pts[k]; const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 4)); return Array.from({ length: n + 1 }, (_, i) => [p[0] + ((q[0] - p[0]) * i) / n, p[1] + ((q[1] - p[1]) * i) / n]); });

/** Is `inner` led from its first device by gateway ga, inside `outer`'s tube, by gateway gb to its other device? */
function through(root, inner, outer, [a, ga, gb, b], tag) {
  const { lines, boxes, order } = parts(root);
  const i = lines.get(inner);
  const o = lines.get(outer);
  assert.ok(i && o, `${tag}: both drawn`);
  assert.ok(order.indexOf(outer) < order.indexOf(inner), `${tag}: the tube is drawn first, or it would cover what is inside`);
  const way = along(i.from === a ? i.pts : i.pts.slice().reverse());
  // the order of the boxes it passes under, and what is outside of them
  const seen = [];
  const outside = [];
  for (const p of way) {
    const d = [a, ga, gb, b].concat(Array.from(boxes.keys()).filter((x) => ![a, ga, gb, b].includes(x))).find((x) => inBox(p, boxes.get(x), -1));
    if (d && seen[seen.length - 1] !== d) seen.push(d);
    if (!d) outside.push([seen.length, p]);
  }
  assert.deepEqual(seen, [ga, gb], `${tag}: the way passes under the two gateways, and under nothing else`);
  const between = outside.filter(([n]) => n === 1).map(([, p]) => p);
  assert.ok(between.length > 5, `${tag}: a way between the gateways`);
  const room = o.width / 2 - 3 - i.width / 2;
  assert.ok(room >= 0, `${tag}: the tube is wide enough: ${o.width} for ${i.width}`);
  for (const p of between) assert.ok(away(p, o.pts) <= room + 0.6, `${tag}: inside the tube at ${p}: ${away(p, o.pts).toFixed(1)} of ${room}`);
  // it starts and ends at its own devices' ports
  const edge = (p, d) => Math.min(Math.abs(p[0] - boxes.get(d).x), Math.abs(p[0] - boxes.get(d).x - boxes.get(d).width));
  assert.ok(edge(way[0], a) < 0.6 && edge(way[way.length - 1], b) < 0.6, `${tag}: from port to port`);
}

test('GRE between two routers is drawn inside the IPsec of the gateways before them, in every arrangement and whatever they are called', () => {
  let n = 0;
  // (the names decide which end comes first in each pair: all four ways)
  for (const names of [NAMES, ['r1', 'g2', 'r2', 'g1'], ['z1', 'a1', 'b2', 'y2'], ['z1', 'y1', 'b2', 'a2']]) {
    const [r1, g1, r2, g2] = names;
    const m = model(net(names));
    for (const st of STRATEGIES) {
      const { root } = drawn(m, st);
      const tag = `${names} ${st}`;
      through(root, 'tun', 'sec', [r1, g1, g2, r2], tag);
      through(root, 'igp', 'tun', [r1, g1, g2, r2], tag + ' (OSPF)');
      const p = parts(root);
      assert.deepEqual(p.ports.filter((x) => x.startsWith('iface:')).sort(), names.map((d) => `iface:${d}:${d === g1 || d === g2 ? 'st0' : 't'}`).sort(), `${tag}: a port only where a tunnel ends`);
      const own = p.labels.filter(([ref]) => /relation:(sec|tun|igp)$/.test(ref));
      assert.equal(own.length, 1, `${tag}: one label`);
      assert.match(own[0][1], /IPsec.*›.*GRE.*› OSPF/, tag);
      n++;
    }
  }
  assert.equal(n, 12);
});

test('the drawing does not depend on the order of the file or of "over"', () => {
  const text = net(NAMES);
  const a = JSON.stringify(drawn(model(text)).root);
  const lines = text.split('\n');
  const rel = lines.findIndex((l) => l.startsWith('relations:'));
  const turned = lines.slice(0, rel + 1).concat(lines.slice(rel + 1).filter(Boolean).reverse(), '').join('\n').replace('over: [l1, sec, l3]', 'over: [l3, l1, sec]');
  assert.notEqual(turned, text);
  const b = parts(drawn(model(turned)).root);
  const w = parts(JSON.parse(a));
  for (const id of ['sec', 'tun', 'igp']) assert.deepEqual(b.lines.get(id).pts, w.lines.get(id).pts, id);
});

test('two GRE tunnels in one IPsec run side by side, never on or across each other', () => {
  const second = (n) => `, {id: u, type: tunnel, tunnel_mode: gre, ip: 172.31.1.${n}/30, source: lo0, destination: 10.255.${3 - n}.1}`;
  const two = model(net(NAMES, { more1: second(1), more2: second(2), extra: '  - {id: tun2, protocol: gre, endpoints: ["r1:u", "r2:u"], over: [l1, sec, l3]}\n' }));
  for (const st of STRATEGIES) {
    const { root } = drawn(two, st);
    through(root, 'tun', 'sec', ['r1', 'g1', 'g2', 'r2'], st);
    through(root, 'tun2', 'sec', ['r1', 'g1', 'g2', 'r2'], st + ' second');
    const p = parts(root);
    // (outside every box, where they are seen: neither on each other nor across each other)
    const open = (id) => along(p.lines.get(id).pts).filter((q) => Array.from(p.boxes.values()).every((b) => !inBox(q, b, 2)));
    const room = (p.lines.get('tun').width + p.lines.get('tun2').width) / 2;
    const gap = Math.min(...open('tun').map((q) => away(q, p.lines.get('tun2').pts)));
    assert.ok(open('tun').length > 20 && gap >= room, `${st}: ${gap.toFixed(1)} apart, ${room} needed`);
    assert.match(p.labels.find(([r]) => r === 'relation:sec')[1], /› \(.*GRE.*OSPF.*, .*GRE.*\)/, st);
  }
});

test('IPsec through another pair of gateways: GRE in IPsec in IPsec', () => {
  const deep = model(net(NAMES, { secOver: '[c1, out, c2]', extra: '  - {id: out, protocol: ipsec, endpoints: ["x1:st0", "x2:st0"], over: [c3]}\n' })
    .replace('links:\n', [1, 2].map((n) => `  - {id: x${n}, type: vpn_gateway, services: {vpn: {operation: site_to_site, technology: ipsec, tunnels: [st0], protected: [198.51.100.0/24]}}, interfaces: [{id: lan, ip: 198.18.${n}.1/30}, {id: wan, ip: 203.0.113.${n}/30}], logical_interfaces: [{id: st0, type: tunnel, ip: 169.254.9.${n}/30, source: wan, destination: 203.0.113.${3 - n}}]}\n`).join('') + 'links:\n')
    .replace('  - {id: wan, a: "g1:wan", b: "g2:wan"}', '  - {id: c1, a: "g1:wan", b: "x1:lan"}\n  - {id: c2, a: "g2:wan", b: "x2:lan"}\n  - {id: c3, a: "x1:wan", b: "x2:wan"}'));
  for (const st of STRATEGIES) {
    const { root } = drawn(deep, st);
    through(root, 'sec', 'out', ['g1', 'x1', 'x2', 'g2'], st);
    const p = parts(root);
    assert.deepEqual(p.order.filter((x) => x !== 'igp'), ['out', 'sec', 'tun'], st);
    assert.ok(p.lines.get('out').width > p.lines.get('sec').width && p.lines.get('sec').width > p.lines.get('tun').width, st);
    const way = along(p.lines.get('tun').pts).filter((q) => Array.from(p.boxes.values()).every((b) => !inBox(q, b, 1)));
    const within = way.filter((q) => away(q, p.lines.get('out').pts) <= p.lines.get('out').width / 2);
    assert.ok(within.length > 5 && within.every((q) => away(q, p.lines.get('sec').pts) <= p.lines.get('sec').width / 2), `${st}: inside both`);
    assert.equal(p.labels.filter(([r]) => r.startsWith('relation:')).length, 1, st);
    assert.match(p.labels.find(([r]) => r === 'relation:out')[1], /IPsec.*› IPsec.*› GRE.*› OSPF/, st);
  }
});

test('a long chain of tunnels inside each other is drawn nested to a limit, the rest between their own devices: it stays fast', () => {
  const chain = (n) => {
    let d = '';
    let l = '';
    let r = '';
    for (let k = 0; k < n; k++) {
      for (const s of ['a', 'b']) d += `  - {id: ${s}${k}, type: router, interfaces: [e, f], logical_interfaces: [{id: t, type: tunnel}]}\n`;
      if (k + 1 < n) for (const s of ['a', 'b']) l += `  - {id: l${s}${k}, a: "${s}${k}:e", b: "${s}${k + 1}:f"}\n`;
      r += `  - {id: t${k}, protocol: ipsec, endpoints: ["a${k}:t", "b${k}:t"]${k + 1 < n ? `, over: [la${k}, t${k + 1}, lb${k}]` : ''}}\n`;
    }
    return model(`netatlas: 1\ntitle: t\ndevices:\n${d}links:\n${l}relations:\n${r}`);
  };
  const nested = (m) => buildBundles(m, m.relations).flatMap((b) => b.strands.filter((s) => s.through).map((s) => s.lanes[0].rel.id)).sort();
  assert.deepEqual(nested(chain(7)), ['t0', 't1', 't2', 't3', 't4', 't5'], 'six around the innermost');
  assert.deepEqual(nested(chain(9)), ['t2', 't3', 't4', 't5', 't6', 't7'], 'deeper ones are drawn on their own');
  // (the cost grows with the file, not with the depth: 85 s without the limit)
  const m = chain(100);
  const t = Date.now();
  const p = parts(drawn(m).root);
  assert.equal(p.lines.size, 100, 'every tunnel is drawn');
  assert.ok(Date.now() - t < 10000, `${Date.now() - t} ms`);
});

test('without the tunnel around it, it is drawn between its own devices, and its label says what it is carried over', () => {
  const m = model(net(NAMES));
  // IPsec switched off in the legend
  const off = parts(drawn(m, 'default', (s) => s.hiddenProtocols.add('ipsec')).root);
  assert.deepEqual(off.order.slice().sort(), ['igp', 'tun']);
  assert.ok(off.labels.some(([r, t]) => r === 'relation:tun' && /GRE.*› OSPF/.test(t)));
  // "over" doesn't say which gateway is on which side; tunnels that would be inside each other: nothing is guessed
  const open = parts(drawn(loose(net(NAMES, { over: '[sec]' }))).root);
  assert.ok(open.labels.some(([r, t]) => r === 'relation:tun' && /\(over IPsec/.test(t)), JSON.stringify(open.labels));
  assert.ok(open.labels.some(([r, t]) => r === 'relation:sec' && !/GRE/.test(t)));
});

test('draw.io gets it in the stretches that are seen: its line layers lie above the boxes, so nothing runs across a gateway', () => {
  for (const more of ['', ', direction: unidirectional']) {
    const m = model(net(NAMES).replace('over: tun}', 'over: tun' + more + '}'));
    const { text, lost } = drawioModelFile(m, 'test', () => [], false);
    assert.deepEqual(lost, []);
    const page = text.slice(text.indexOf('name="Logical"'));
    const cells = (id) => page.split('<UserObject ').slice(1).map((c) => c.split('</UserObject>')[0]).filter((c) => c.includes(`netatlas_ref="relation:${id}"`) && c.includes('edge="1"'));
    const of = (c, a) => (new RegExp(` ${a}="([^"]*)"`).exec(c) || [])[1] || '';
    const dev = (c) => ['source', 'target'].map((a) => (/(?:^|:)([rg][12])(?::|$)/.exec(of(c, a)) || [])[1]);
    assert.deepEqual(cells('sec').map(dev), [['g1', 'g2']], 'the tunnel around it: one line');
    for (const id of ['tun', 'igp']) {
      assert.deepEqual(cells(id).map(dev), [['r1', 'g1'], ['g1', 'g2'], ['g2', 'r2']], `${id}: router, gateway, gateway, router`);
      const arrows = cells(id).map((c) => /(end|start)Arrow=block/.test(of(c, 'style')));
      assert.deepEqual(arrows, [false, false, id === 'igp' && !!more], `${id}: an arrow only at its real end`);
    }
  }
});
