// Export as draw.io (diagram/drawio.ts): the whole model as an uncompressed
// draw.io file, one page per view. Checked here with a strict XML reader of
// its own (no dependency): well-formed, the mxGraph structure draw.io needs,
// every object of the model in it, cables fixed to their ports, untrusted
// text escaped and never in a style, documentation links only as
// model/doc-link.ts allows them, and byte-identical output for the same model
// (also with its lists reversed), and cable parts and splits drawn as the screen draws
// them. Golden files pin two public examples; update
// them with UPDATE_SNAPSHOTS=1 only for a deliberate change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { load, root, example, publicExampleNames, sessionFromYaml, model, panels } from './helpers.mjs';

const D = load('diagram/drawio.js');
const S = load('diagram/session.js');

/** The file of a model, as App.drawioFile makes it. */
function fileOf(m, version = 'test') {
  return D.drawioModelFile(m, version, (ref) => panels.tooltipFor(m, ref));
}

const modelOf = (name) => sessionFromYaml(example(name)).session.model;

// ------------------------------------------------------------ a strict XML reader

/**
 * A character XML 1.0 forbids: another control character, U+FFFE/U+FFFF or a
 * lone surrogate. Written as a search for one bad character (no repetition),
 * so it stays linear on any input.
 */
const NOT_XML_CHAR = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
const XML_CHAR = { test: (s) => !NOT_XML_CHAR.test(s) };
const NAME = /^[A-Za-z_][A-Za-z0-9_.:-]*/;

function decode(s, where) {
  return s.replace(/&([^;]*);/g, (m, e) => {
    if (e === 'amp') return '&';
    if (e === 'lt') return '<';
    if (e === 'gt') return '>';
    if (e === 'quot') return '"';
    if (e === 'apos') return "'";
    const n = /^#x([0-9a-fA-F]+)$/.exec(e) ? parseInt(e.slice(2), 16) : /^#([0-9]+)$/.test(e) ? parseInt(e.slice(1), 10) : NaN;
    if (!isFinite(n)) throw new Error(`unknown entity &${e}; ${where}`);
    const c = String.fromCodePoint(n);
    if (!XML_CHAR.test(c)) throw new Error(`a reference to a character XML forbids ${where}`);
    return c;
  });
}

/** Parse a document: elements with attributes and children; throws on anything not well-formed. */
export function parseXml(text) {
  assert.ok(XML_CHAR.test(text), 'only characters XML 1.0 allows');
  let i = 0;
  const fail = (m) => {
    throw new Error(`${m} at ${i}: ${JSON.stringify(text.slice(Math.max(0, i - 40), i + 40))}`);
  };
  if (text.startsWith('<?xml')) {
    const e = text.indexOf('?>');
    if (e < 0) fail('unterminated declaration');
    i = e + 2;
  }
  const ws = () => {
    while (i < text.length && /\s/.test(text[i])) i++;
  };
  const element = () => {
    if (text[i] !== '<') fail('expected <');
    i++;
    const n = NAME.exec(text.slice(i));
    if (!n) fail('bad element name');
    const el = { name: n[0], attrs: {}, children: [] };
    i += n[0].length;
    for (;;) {
      const before = i;
      ws();
      if (text.startsWith('/>', i)) {
        i += 2;
        return el;
      }
      if (text[i] === '>') {
        i++;
        break;
      }
      if (i === before) fail('expected white space before an attribute');
      const a = NAME.exec(text.slice(i));
      if (!a) fail('bad attribute name');
      i += a[0].length;
      if (text[i] !== '=') fail('expected =');
      i++;
      const q = text[i];
      if (q !== '"' && q !== "'") fail('unquoted attribute');
      const end = text.indexOf(q, i + 1);
      if (end < 0) fail('unterminated attribute');
      const raw = text.slice(i + 1, end);
      if (raw.includes('<')) fail('< in an attribute');
      if (/&(?![A-Za-z]+;|#[0-9]+;|#x[0-9A-Fa-f]+;)/.test(raw)) fail('a bare & in an attribute');
      if (Object.prototype.hasOwnProperty.call(el.attrs, a[0])) fail('a repeated attribute ' + a[0]);
      el.attrs[a[0]] = decode(raw, 'in ' + a[0]);
      i = end + 1;
    }
    for (;;) {
      const lt = text.indexOf('<', i);
      if (lt < 0) fail('unterminated element ' + el.name);
      const between = text.slice(i, lt);
      if (/&(?![A-Za-z]+;|#[0-9]+;|#x[0-9A-Fa-f]+;)/.test(between) || between.includes(']]>')) fail('bad text');
      if (between.trim()) el.children.push({ text: decode(between, 'in text') });
      i = lt;
      if (text.startsWith('</', i)) {
        i += 2;
        if (!text.startsWith(el.name, i)) fail('mismatched end tag for ' + el.name);
        i += el.name.length;
        ws();
        if (text[i] !== '>') fail('bad end tag');
        i++;
        return el;
      }
      if (text.startsWith('<!--', i) || text.startsWith('<![CDATA[', i) || text.startsWith('<!', i) || text.startsWith('<?', i)) fail('no comments, CDATA, declarations or instructions expected');
      el.children.push(element());
    }
  };
  ws();
  const doc = element();
  ws();
  if (i !== text.length) fail('content after the root element');
  return doc;
}

const kids = (el, name) => el.children.filter((c) => c.name === name);

/** The pages of a file: per diagram its cells, by id, with the cell's own attributes and its wrapper's. */
function pagesOf(text) {
  const doc = parseXml(text);
  assert.equal(doc.name, 'mxfile');
  return kids(doc, 'diagram').map((d) => {
    const models = kids(d, 'mxGraphModel');
    assert.equal(models.length, 1, 'one mxGraphModel per page (uncompressed)');
    const rootEl = kids(models[0], 'root');
    assert.equal(rootEl.length, 1);
    const cells = [];
    for (const c of rootEl[0].children) {
      if (c.name === 'mxCell') cells.push({ id: c.attrs.id, cell: c, data: null });
      else if (c.name === 'UserObject' || c.name === 'object') {
        const inner = kids(c, 'mxCell');
        assert.equal(inner.length, 1, 'a UserObject wraps one mxCell');
        assert.equal(inner[0].attrs.id, undefined, 'the id is on the wrapper');
        cells.push({ id: c.attrs.id, cell: inner[0], data: c.attrs });
      } else assert.fail('unexpected element in root: ' + c.name);
    }
    return { name: d.attrs.name, id: d.attrs.id, cells };
  });
}

function checkStructure(text) {
  const pages = pagesOf(text);
  for (const p of pages) {
    const ids = new Set();
    for (const c of p.cells) {
      assert.ok(c.id, 'every cell has an id');
      assert.ok(!ids.has(c.id), `${p.name}: id ${c.id} once`);
      ids.add(c.id);
    }
    assert.equal(p.cells[0].id, '0', 'cell 0 first');
    assert.equal(p.cells[0].cell.attrs.parent, undefined, 'cell 0 is the root');
    const one = p.cells.find((c) => c.id === '1');
    assert.ok(one && one.cell.attrs.parent === '0', 'cell 1 is a layer');
    // every reference resolves, and to a cell written before it
    const seen = new Set();
    for (const c of p.cells) {
      for (const k of ['parent', 'source', 'target']) {
        const v = c.cell.attrs[k];
        if (v !== undefined) assert.ok(seen.has(v), `${p.name}: ${c.id}.${k} = ${v} is written before it`);
      }
      seen.add(c.id);
      const vertex = c.cell.attrs.vertex === '1';
      const edge = c.cell.attrs.edge === '1';
      if (c.cell.attrs.parent && c.cell.attrs.parent !== '0') assert.ok(vertex !== edge, `${c.id}: a vertex or an edge`);
      if (vertex || edge) assert.equal(kids(c.cell, 'mxGeometry').length, 1, `${c.id}: a geometry`);
    }
  }
  return pages;
}

const refsIn = (pages) => new Set(pages.flatMap((p) => p.cells.filter((c) => c.data && c.data.netatlas_ref).map((c) => c.data.netatlas_ref)));

// --------------------------------------------------------------------- the tests

test('every public example: well-formed, the mxGraph structure (cells 0 and 1, references resolve, ids unique per page), Physical, Logical and a page per saved view', () => {
  let views = 0;
  for (const name of publicExampleNames) {
    const m = modelOf(name);
    const res = fileOf(m);
    const pages = checkStructure(res.text);
    const want = [['physical', 'Physical'], ['logical', 'Logical']].concat(m.views.map((v) => ['view-' + v.id, D.viewPageName(v)]));
    assert.deepEqual(pages.map((p) => [p.id, p.name]), want, name);
    assert.deepEqual(res.pages, want.map((w) => w[1]), name);
    assert.equal(res.views, m.views.length, name);
    views += m.views.length;
    assert.deepEqual(res.skipped, [], `${name}: every saved view has a page`);
    assert.deepEqual(res.lost, [], `${name}: nothing it draws is left out`);
    assert.match(res.text, new RegExp(`^<\\?xml version="1\\.0" encoding="UTF-8"\\?>\\n<mxfile host="NetAtlas" agent="NetAtlas test" pages="${want.length}">`));
    assert.doesNotMatch(res.text, /compressed="true"|modified=|<diagram[^>]*>[^<]|<mxfile[^>]* version=/, 'uncompressed, no time stamp, no version of draw.io claimed');
    // a saved view's cells are its own: their ids carry the view's
    for (const p of pages.slice(2)) for (const c of p.cells) assert.ok(c.id === '0' || c.id === '1' || c.id.startsWith('v:' + p.id.slice(5) + ':'), `${name} ${p.name}: ${c.id}`);
  }
  assert.ok(views >= 4, 'the examples have saved views');
});

test('every device, cable, group, network, relation and interconnect of an example is in the file', () => {
  for (const name of publicExampleNames) {
    const m = modelOf(name);
    const pages = pagesOf(fileOf(m).text);
    const phys = refsIn([pages[0]]);
    const logi = refsIn([pages[1]]);
    for (const d of m.devices) assert.ok(phys.has('device:' + d.id), `${name}: device ${d.id}`);
    for (const l of m.links) assert.ok(phys.has('link:' + l.id), `${name}: cable ${l.id}`);
    for (const g of m.groups) assert.ok(phys.has('group:' + g.id) || logi.has('group:' + g.id), `${name}: group ${g.id}`);
    for (const n of m.networks) assert.ok(logi.has('network:' + n.id), `${name}: network ${n.id}`);
    for (const r of m.relations) assert.ok(logi.has('relation:' + r.id) || logi.has('hub:' + r.id), `${name}: relation ${r.id}`);
    for (const ic of m.interconnects) assert.ok(phys.has('interconnect:' + ic.id), `${name}: interconnect ${ic.id}`);
  }
});

test('a cable ends at its ports (port-accurate), with the drawn route as its waypoints; a wireless one is dashed', () => {
  const m = modelOf('enterprise-campus.yaml');
  const [phys] = pagesOf(fileOf(m).text);
  const byId = new Map(phys.cells.map((c) => [c.id, c]));
  let checked = 0;
  for (const l of m.links) {
    const e = phys.cells.find((c) => c.data && c.data.netatlas_ref === 'link:' + l.id && c.cell.attrs.edge === '1');
    assert.ok(e, l.id);
    const src = byId.get(e.cell.attrs.source);
    const dst = byId.get(e.cell.attrs.target);
    assert.ok(src && dst, `${l.id}: both ends connected`);
    assert.deepEqual([src.data.netatlas_ref, dst.data.netatlas_ref].sort(), [`iface:${l.a.device}:${l.a.iface}`, `iface:${l.b.device}:${l.b.iface}`].sort(), l.id);
    // the port is a child of its device's box
    assert.equal(byId.get(src.cell.attrs.parent).data.netatlas_ref, 'device:' + src.data.netatlas_ref.split(':')[1]);
    assert.match(e.cell.attrs.style, /endArrow=none;/);
    assert.match(e.cell.attrs.style, /exitPerimeter=0;[\s\S]*entryPerimeter=0;/);
    if (l.medium === 'wireless') assert.match(e.cell.attrs.style, /dashed=1;/);
    checked++;
  }
  assert.ok(checked > 5);
  // a cable that bends: its corners are waypoints
  const bent = phys.cells.find((c) => c.data && c.data.netatlas_ref === 'link:l-core-srv2');
  assert.ok(kids(kids(bent.cell, 'mxGeometry')[0], 'Array').length === 1);
  // its label ("10G") rides on it
  assert.ok(phys.cells.some((c) => c.cell.attrs.parent === bent.id && c.cell.attrs.value === '10G'));
});

test('nesting: devices in their groups, groups in their parents, guests in their hosts, rows and ports in their devices', () => {
  for (const name of ['enterprise-campus.yaml', 'virtualization.yaml']) {
    const m = modelOf(name);
    const [phys] = pagesOf(fileOf(m).text);
    const refOf = new Map(phys.cells.map((c) => [c.id, c.data && c.data.netatlas_ref]));
    const parentRef = (ref) => {
      const c = phys.cells.find((x) => x.data && x.data.netatlas_ref === ref && x.cell.attrs.vertex === '1' && !/:(port|row):/.test(x.id));
      return c ? refOf.get(c.cell.attrs.parent) : undefined;
    };
    for (const g of m.groups) if (g.parent) assert.equal(parentRef('group:' + g.id), 'group:' + g.parent, `${name}: group ${g.id}`);
    for (const d of m.devices) {
      if (d.host) assert.equal(parentRef('device:' + d.id), 'device:' + d.host, `${name}: guest ${d.id}`);
      else if (d.group) assert.equal(parentRef('device:' + d.id), 'group:' + d.group, `${name}: device ${d.id}`);
    }
    for (const c of phys.cells.filter((x) => /^p:(row|port):iface:/.test(x.id))) assert.equal(refOf.get(c.cell.attrs.parent), 'device:' + c.id.split(':')[3], c.id);
  }
});

test('the logical page: one layer per protocol, named as the protocol filter names it; each relation on its layer; hubs for three or more', () => {
  const m = modelOf('enterprise-wan.yaml');
  const [, logi] = pagesOf(fileOf(m).text);
  const layers = new Map(logi.cells.filter((c) => c.cell.attrs.parent === '0').map((c) => [c.id, c.cell.attrs.value]));
  const L = load('diagram/legend.js');
  const filter = L.legendOf(m, 'logical').sections.flatMap((s) => s.items).filter((i) => i.protocol !== undefined);
  assert.ok(filter.length >= 8);
  for (const i of filter) assert.equal(layers.get('l:layer:proto:' + i.protocol), i.label, i.protocol);
  for (const r of m.relations) {
    const e = logi.cells.find((c) => c.data && c.data.netatlas_ref === 'relation:' + r.id);
    const hub = logi.cells.find((c) => c.data && c.data.netatlas_ref === 'hub:' + r.id);
    const cell = e || hub;
    assert.ok(cell, r.id);
    assert.equal(cell.cell.attrs.parent, 'l:layer:proto:' + r.protocol, `${r.id} on its protocol's layer`);
    if (r.endpoints.length >= 3) assert.ok(hub && /^ellipse;/.test(hub.cell.attrs.style), `${r.id}: a hub`);
    if (e) assert.match(e.data.tags, new RegExp(`\\b${r.category}\\b`));
  }
  // the data draw.io's Edit Data shows
  const ospf = logi.cells.find((c) => c.data && c.data.netatlas_ref === 'relation:ospf-ham');
  assert.equal(ospf.data.protocol, 'ospf');
  assert.match(ospf.data.tooltip, /^OSPF/);
  const net = logi.cells.find((c) => c.data && c.data.netatlas_ref === 'network:net-servers');
  assert.equal(net.data.cidr, '10.10.20.0/24');
  assert.match(net.data.tags, /\bvlan20\b/);
});

const HOSTILE = 'a<b>&c"d\'e;f=g]]>h\u2028i\u0001j\u000bk\ud800l;image=data:x;';

test('untrusted text: escaped in attributes, kept exact as data, forbidden characters replaced, never in a style', () => {
  const m = model(`netatlas: 1
title: Hostile
groups:
  - {id: g1, label: G}
devices:
  - {id: r1, type: router, group: g1, interfaces: [{id: ge0, ip: 10.0.0.1/24}]}
  - {id: r2, type: router, group: g1, interfaces: [{id: ge0, ip: 10.0.0.2/24}]}
links:
  - {id: l1, a: r1:ge0, b: r2:ge0, label: x}
networks:
  - {id: n1, cidr: 10.0.0.0/24}
relations:
  - {id: o1, protocol: ospf, endpoints: [r1, r2], attrs: {auth_key: RELKEY333, area: 0.0.0.1}}
`);
  m.devices[0].label = HOSTILE;
  m.groups[0].label = HOSTILE;
  m.networks[0].label = HOSTILE;
  m.links[0].label = HOSTILE;
  m.relations[0].label = HOSTILE;
  const text = fileOf(m).text;
  const pages = checkStructure(text);
  const cells = pages.flatMap((p) => p.cells);
  // the label is the text as the diagram draws it (white space collapsed, wrapped), decoded exactly; forbidden characters replaced
  const dev = cells.find((c) => c.data && c.data.netatlas_ref === 'device:r1');
  assert.ok(dev.data.label.startsWith('a<b>&c"d\'e;f=g]]>h'), dev.data.label);
  assert.ok(dev.data.label.includes('\ufffd') && !/[\u0001\u000b]|\ud800(?![\udc00-\udfff])/.test(dev.data.label), dev.data.label);
  const grp = cells.find((c) => c.data && c.data.netatlas_ref === 'group:g1');
  assert.ok(grp.data.label.startsWith('a<b>&c"d\'e;f=g]]>h'), grp.data.label);
  // draw.io renders a tooltip as HTML: its text is escaped for HTML, so it reads as written and makes no markup
  assert.ok(dev.data.tooltip.startsWith('a&lt;b&gt;&amp;c"d\'e;f=g]]&gt;h'), dev.data.tooltip);
  for (const c of cells) if (c.data && c.data.tooltip !== undefined) assert.ok(!/<|&(?!amp;|lt;|gt;)/.test(c.data.tooltip), `${c.id}: tooltip as HTML text: ${c.data.tooltip}`);
  const rel = cells.find((c) => c.data && c.data.netatlas_ref === 'relation:o1');
  assert.ok(rel && /^OSPF/.test(rel.data.tooltip), 'the relation keeps its tooltip');
  // a relation's free attributes are not in the file (they are in no picture either)
  // (an attribute the diagram itself draws, such as OSPF's area in the relation's label, stays as drawn)
  assert.ok(!text.includes('RELKEY333') && !text.includes('auth_key') && !/area: /.test(rel.data.tooltip), 'no relation attribute in the file beyond what the diagram draws');
  // labels are plain text, and no style holds model text
  for (const c of cells) {
    const style = c.cell.attrs.style || '';
    assert.doesNotMatch(style, /html=1/, c.id);
    assert.doesNotMatch(style, /[<>"']|\]\]>|f=g|\u2028/, `${c.id}: no model text in a style`);
    for (const part of style.split(';').filter((x) => x)) assert.match(part, /^[A-Za-z]+(=[^;=]*|=data:image\/svg\+xml,[A-Za-z0-9+/=]+)?$/, `${c.id}: ${part.slice(0, 60)}`);
  }
  // in the raw file: no unescaped markup from the model
  assert.ok(!text.includes(']]>') && !text.includes('\u2028') && !text.includes('a<b'));
  // the tooltip: escaped for HTML, then for XML
  assert.ok(text.includes('a&amp;lt;b&amp;gt;&amp;amp;c&quot;d&apos;e;f=g]]&amp;gt;h&#x2028;i\ufffdj\ufffdk\ufffdl'));
});

test('cable parts and a split: the fork as a box, each leg an edge to its end, every mark a child of its cable, as the screen draws them', () => {
  const m = modelOf('lab-setup.yaml');
  const pages = checkStructure(fileOf(m).text);
  const phys = pages[0].cells;
  const byId = new Map(phys.map((c) => [c.id, c]));
  const kids = (id) => phys.filter((c) => c.cell.attrs.parent === id);
  // the fork: a box of the interconnect, its split in its tooltip; the trunk and the legs: edges, one per end
  const fork = phys.find((c) => c.id === 'p:interconnect:console-y:box');
  assert.ok(fork && fork.data.label === 'y1' && /\nSplit: Y, RJ45 \/ 2 x RS-232 · y1$/.test(fork.data.tooltip), fork && JSON.stringify(fork.data));
  const taps = phys.filter((c) => c.cell.attrs.edge === '1' && /^p:interconnect:console-y:tap:/.test(c.id));
  assert.deepEqual(taps.map((c) => c.id).sort(), ['p:interconnect:console-y:tap:mc:console', 'p:interconnect:console-y:tap:pc:com1', 'p:interconnect:console-y:tap:pc:usb3']);
  assert.equal(byId.get('p:interconnect:console-y:tap:pc:usb3').data.tooltip, 'leg to pc:usb3 · to USB');
  // the marks: on the edge that carries them (they move with it), each with its part's tooltip
  const marks = (edge) => kids(edge).filter((c) => /:part:/.test(c.id)).map((c) => [c.data.label, c.data.tooltip]);
  assert.deepEqual(marks('p:interconnect:console-y:tap:pc:usb3'), [['⇄ FTDI', 'Adapter: RS-232 / USB · label FTDI'], ['\u2503', 'Connector: USB-A']]);
  assert.deepEqual(marks('p:interconnect:console-y:tap:pc:com1'), [['\u2503', 'Connector: DB9']]);
  // (a labelled connector: its tick and, beside it, its label as a text of its own)
  assert.deepEqual(marks('p:interconnect:console-y:tap:mc:console'), [['\u2503', 'Connector: RJ45 · label J1'], ['J1', 'Connector: RJ45 · label J1']]);
  // the link's converters (glyphs on a short cable, as on screen) and its fibre stretch in the fibre colour and dashes
  const link = phys.find((c) => c.data && c.data.netatlas_ref === 'link:l-mc' && c.cell.attrs.edge === '1' && !/:part:/.test(c.id));
  assert.deepEqual(marks(link.id).map((x) => x.join(' = ')), [
    '\u2501 = Connector: RJ45 · label J2',
    'J2 = Connector: RJ45 · label J2',
    '⇄ = Media converter: RJ45 / FO MM · label mc-a · 1G',
    'mc-a = Media converter: RJ45 / FO MM · label mc-a · 1G',
    'patch-1 · 80m = Cable segment: fiber-mm · label patch-1 · 80m',
    '⇄ = Media converter: FO MM / RJ45 · label mc-b',
    'mc-b = Media converter: FO MM / RJ45 · label mc-b',
  ]);
  const stretch = phys.find((c) => c.id === 'p:link:l-mc:part:2');
  assert.equal(stretch.cell.attrs.edge, '1');
  assert.equal(stretch.cell.attrs.parent, link.cell.attrs.parent, 'on the cable’s layer');
  // (fibre's colour in its light form, as every line of the file; its dashes)
  assert.match(stretch.cell.attrs.style, /strokeColor=#dc7200;.*dashPattern=12 4;/);
  assert.equal(stretch.data.tooltip, 'Cable segment: fiber-mm · label patch-1 · 80m');
  // nothing of it left out
  assert.deepEqual(fileOf(m).lost, []);
});

test('cable parts: a part’s text is untrusted — plain text in its label, escaped for HTML in its tooltip, never in a style', () => {
  const m = modelOf('lab-setup.yaml');
  const ic = m.interconnects.find((x) => x.id === 'console-y');
  ic.split.legs[1].parts[0].label = HOSTILE;
  ic.split.legs[1].parts[0].text = HOSTILE;
  const text = fileOf(m).text;
  const cells = checkStructure(text).flatMap((p) => p.cells);
  const mark = cells.find((c) => c.id === 'p:interconnect:console-y:tap:pc:usb3:part:2.legs.1.parts.0');
  assert.ok(mark.data.label.startsWith('⇄ a<b>&c'), mark.data.label);
  assert.ok(mark.data.tooltip.startsWith('Adapter: a&lt;b&gt;&amp;c'), mark.data.tooltip);
  assert.doesNotMatch(mark.cell.attrs.style, /[<>"']|f=g/);
  assert.ok(!text.includes('a<b'));
});

test('documentation links: only through doc-link.ts; one is the object’s link, several are one link cell each; a javascript: or data: link never', () => {
  const m = modelOf('enterprise-campus.yaml');
  const pages = pagesOf(fileOf(m).text);
  const cells = pages.flatMap((p) => p.cells);
  // core1 has three: three icons, each with its own link (in a new window), and the list in the device's tooltip
  const icons = cells.filter((c) => /^p:doc:device:core1:\d$/.test(c.id));
  assert.deepEqual(icons.map((c) => c.data.link), ['file:///srv/netdocs/campus/runbooks/core1.pdf', 'file:///srv/netdocs/campus/racks/server-room.pdf', 'file:///srv/netdocs/campus/vendor/core-switch-datasheet.pdf']);
  for (const c of icons) assert.equal(c.data.linkTarget, '_blank');
  const core1 = cells.find((c) => c.id === 'p:device:core1');
  assert.equal(core1.data.link, undefined);
  assert.match(core1.data.tooltip, /3 documentation links:\n• file:\/\/\/srv\/netdocs\/campus\/runbooks\/core1\.pdf/);
  // srv has one: the device is the link
  const srv = cells.find((c) => c.id === 'p:device:srv');
  assert.equal(srv.data.link, 'file:///srv/netdocs/campus/runbooks/srv.pdf');
  // a model whose links were tampered with after validation: only the allowed one is written, nothing else is a link
  const t = modelOf('enterprise-campus.yaml');
  t.devices.find((d) => d.id === 'srv').doc = ['javascript:alert(1)', 'data:action/json,{"actions":[]}', 'data:page/id,x', ' JavaScript:alert(2)', 'vbscript:x', 'https://ok.example/a.pdf'];
  const text = fileOf(t).text;
  const links = pagesOf(text).flatMap((p) => p.cells).filter((c) => c.data && c.data.link).map((c) => c.data.link);
  assert.ok(links.includes('https://ok.example/a.pdf'));
  for (const l of links) assert.match(l, /^(https?:|file:)/i, l);
  assert.doesNotMatch(text, /javascript:|vbscript:|data:action|data:page/i);
  // without doc_base a link stays relative: draw.io would resolve it against its own address ("#U…" opens a diagram there), so it is text only
  const rel = model(`netatlas: 1
devices:
  - {id: a, type: router, doc: runbooks/a.pdf, interfaces: [{id: e0, ip: 10.0.0.1/24}]}
  - {id: b, type: router, doc: ["#Uhttps://attacker.example/x.drawio", "runbooks/b <1>.pdf", "https://ok.example/b.pdf"], interfaces: [{id: e0, ip: 10.0.0.2/24}]}
links:
  - {id: l1, a: "a:e0", b: "b:e0"}
`);
  const rtext = fileOf(rel).text;
  const rcells = pagesOf(rtext).flatMap((p) => p.cells);
  const rlinks = rcells.filter((c) => c.data && c.data.link !== undefined).map((c) => c.data.link);
  assert.ok(rlinks.length > 0 && rlinks.every((l) => l === 'https://ok.example/b.pdf'), rlinks.join());
  assert.doesNotMatch(rtext, /link="(?!https:\/\/ok\.example)/);
  const a = rcells.find((c) => c.id === 'p:device:a');
  assert.equal(a.data.link, undefined);
  assert.match(a.data.tooltip, /Documentation link: runbooks\/a\.pdf \(relative to the model’s file; not opened from draw\.io\)/);
  const b = rcells.find((c) => c.id === 'p:device:b');
  assert.match(b.data.tooltip, /3 documentation links:\n• #Uhttps:\/\/attacker\.example\/x\.drawio \(relative[^\n]*\n• runbooks\/b &lt;1&gt;\.pdf \(relative[^\n]*\n• https:\/\/ok\.example\/b\.pdf$/m);
  assert.deepEqual(rcells.filter((c) => /^p:doc:device:b:/.test(c.id)).map((c) => c.data.link || ''), ['', '', 'https://ok.example/b.pdf']);
});

test('deterministic: the same model gives the same bytes, also with its lists in reverse order', () => {
  for (const name of publicExampleNames) {
    const a = fileOf(modelOf(name)).text;
    assert.equal(fileOf(modelOf(name)).text, a, name);
    const r = modelOf(name);
    for (const k of ['devices', 'links', 'networks', 'groups', 'relations', 'interconnects', 'protocols']) if (Array.isArray(r[k])) r[k].reverse();
    assert.equal(fileOf(r).text, a, `${name} reversed`);
    // with the saved views reversed too, their pages come in the new order, each byte-identical
    if (r.views.length > 1) {
      r.views.reverse();
      const b = fileOf(r).text;
      const byId = (t) => new Map(Array.from(t.matchAll(/<diagram id="([^"]*)"[\s\S]*?<\/diagram>/g), (x) => [x[1], x[0]]));
      const pa = byId(a);
      const pb = byId(b);
      assert.deepEqual(Array.from(pb.keys()), ['physical', 'logical'].concat(r.views.map((v) => 'view-' + v.id)), name);
      for (const [id, page] of pa) assert.equal(pb.get(id), page, `${name}: page ${id} with the views reversed`);
    }
  }
});

test('deterministic: where labels compete for the same room, the order of the networks and relations in the file does not decide which gets it', () => {
  const text = `netatlas: 1
title: Labels
devices:
  - {id: r1, type: router, interfaces: [{id: a, ip: 10.0.1.1/24}, {id: b, ip: 10.0.2.1/24}]}
  - {id: r2, type: router, interfaces: [{id: a, ip: 10.0.1.2/24}, {id: b, ip: 10.0.2.2/24}]}
  - {id: r3, type: router, interfaces: [{id: a, ip: 10.0.1.3/24}, {id: b, ip: 10.0.2.3/24}]}
networks:
  - {id: n1, cidr: 10.0.1.0/24}
  - {id: n2, cidr: 10.0.2.0/24}
relations:
  - {id: o1, protocol: ospf, label: first, endpoints: ["r1:a", "r2:a", "r3:a"]}
  - {id: o2, protocol: ospf, label: second, endpoints: ["r1:b", "r2:b", "r3:b"]}
layout:
  logical: {r1: [0, 0], r2: [1200, 0], r3: [600, 900], n1: [600, -30], n2: [600, 30], o1: [600, 450], o2: [640, 450]}
`;
  const of = (...reversed) => {
    const m = sessionFromYaml(text).session.model;
    for (const k of reversed) m[k].reverse();
    return fileOf(m).text;
  };
  const a = of();
  assert.equal((a.match(/member-label/g) || []).length, 6);
  assert.equal(of('networks'), a, 'networks reversed');
  assert.equal(of('relations'), a, 'relations reversed');
});

const VIEWS = `netatlas: 1
title: Views
groups:
  - {id: g1, label: G}
devices:
  - {id: r1, type: router, group: g1, interfaces: [{id: ge0, ip: 10.0.0.1/24}]}
  - {id: r2, type: router, group: g1, interfaces: [{id: ge0, ip: 10.0.0.2/24}]}
  - {id: s1, type: server, interfaces: [{id: eth0, ip: 10.0.0.9/24}]}
links:
  - {id: l1, a: r1:ge0, b: r2:ge0}
networks:
  - {id: n1, cidr: 10.0.0.0/24}
relations:
  - {id: o1, protocol: ospf, endpoints: [r1:ge0, r2:ge0]}
  - {id: b1, protocol: bgp, endpoints: [r1:ge0, r2:ge0]}
views:
  - {id: va, name: Same, view: physical}
  - {id: vb, name: Same, view: physical, devices: [r1, r2]}
  - {id: vc, name: Same, view: logical, hide_protocols: [bgp]}
  - {id: none, name: Nothing, view: physical, hide_types: [router, server]}
  - {id: badfocus, name: Bad focus, view: logical, focus: {target: r1, context: vlan, vlan: 999}}
  - {id: hostile, name: "<b>&x</b> \\"q\\" ]]> <img src=x onerror=alert(1)>", view: physical, devices: [s1]}
`;

test('saved views: a page each in the model’s order, duplicate names told apart by the view’s id, a view that shows nothing named not drawn, a refused focus drawn without it', () => {
  const m = model(VIEWS);
  const res = fileOf(m);
  const pages = checkStructure(res.text);
  const hostile = '<b>&x</b> "q" ]]> <img src=x onerror=alert(1)>';
  assert.deepEqual(
    pages.map((p) => [p.id, p.name]),
    [
      ['physical', 'Physical'],
      ['logical', 'Logical'],
      ['view-va', 'Physical · Same (va)'],
      ['view-vb', 'Physical · Same (vb)'],
      ['view-vc', 'Logical · Same'],
      ['view-badfocus', 'Logical · Bad focus'],
      ['view-hostile', 'Physical · ' + hostile],
    ],
  );
  assert.equal(res.views, 5);
  assert.deepEqual(res.skipped, ['the view “Nothing” (it shows no device)']);
  assert.deepEqual(res.lost, ['the focus of the view “Bad focus” on r1 (drawn without it)']);
  // the page name is plain text in draw.io (its tabs and menus write it as text): XML-escaped only, never as markup
  assert.ok(res.text.includes('name="Physical · &lt;b&gt;&amp;x&lt;/b&gt; &quot;q&quot; ]]&gt; &lt;img src=x onerror=alert(1)&gt;"'));
  assert.doesNotMatch(res.text, /<b>|<img|&amp;lt;/);
  // each page shows what opening its view shows
  const devs = (p) => Array.from(refsIn([p])).filter((r) => r.startsWith('device:')).sort();
  const by = new Map(pages.map((p) => [p.id, p]));
  assert.deepEqual(devs(by.get('view-va')), ['device:r1', 'device:r2', 'device:s1']);
  assert.deepEqual(devs(by.get('view-vb')), ['device:r1', 'device:r2']);
  assert.deepEqual(devs(by.get('view-hostile')), ['device:s1']);
  // a hidden protocol: neither its relation nor its (empty) layer
  const vc = by.get('view-vc');
  assert.ok(refsIn([vc]).has('relation:o1'));
  assert.ok(!refsIn([vc]).has('relation:b1'));
  assert.ok(!vc.cells.some((c) => c.id === 'v:vc:layer:proto:bgp'));
  assert.ok(vc.cells.some((c) => c.id === 'v:vc:layer:proto:ospf'));
  // stable: the same bytes again
  assert.equal(fileOf(model(VIEWS)).text, res.text);
});

test('a saved view’s page is drawn as App.openSavedView shows it (diagram/saved-view.ts on a fresh session): its devices and collapsed groups', () => {
  const SV = load('diagram/saved-view.js');
  const m = modelOf('private-house.yaml');
  const pages = pagesOf(fileOf(m).text);
  for (const v of m.views) {
    const s = new S.Session(m);
    SV.applyViewState(s, v);
    const f = SV.viewFocus(m, v);
    if (f) assert.ok(s.setFocus(f.ref, f.hops, f.context), v.id);
    const want = Array.from(new Set(s.viewModel().devices.filter((d) => s.shownDevices(v.view).has(d.id) || d.id.startsWith('⊞')).map((d) => 'device:' + d.id))).sort();
    const p = pages.find((x) => x.id === 'view-' + v.id);
    const got = Array.from(refsIn([p])).filter((r) => r.startsWith('device:')).sort();
    assert.ok(got.length > 0 && got.length < m.devices.length + 5, v.id);
    for (const d of got) assert.ok(want.includes(d) || d.startsWith('device:⊞'), `${v.id}: ${d}`);
  }
  const iot = pages.find((x) => x.id === 'view-iot-vlan');
  const phys = pages[0];
  assert.ok(refsIn([iot]).size < refsIn([phys]).size, 'the VLAN focus shows less than the whole model');
  const basement = pages.find((x) => x.id === 'view-basement');
  assert.ok(Array.from(refsIn([basement])).some((r) => r.startsWith('device:⊞')), 'the collapsed floors are one box each');
});

test('a legend on each page: a group beside the diagram on the top layer "Legend", plain text, protocols in their colours; the networks overview with it', () => {
  const L = load('diagram/legend.js');
  const P = load('diagram/palette.js');
  for (const name of ['enterprise-wan.yaml', 'private-house.yaml']) {
    const m = modelOf(name);
    for (const p of pagesOf(fileOf(m).text)) {
      const layers = p.cells.filter((c) => c.cell.attrs.parent === '0');
      const top = layers[layers.length - 1];
      assert.equal(top.cell.attrs.value, 'Legend', `${name} ${p.name}: the top layer`);
      const boxes = p.cells.filter((c) => c.cell.attrs.parent === top.id);
      assert.equal(boxes.length, 2, `${name} ${p.name}: the legend and the networks overview`);
      const inside = (b) => p.cells.filter((c) => c.cell.attrs.parent === b.id);
      for (const b of boxes) {
        assert.match(b.cell.attrs.style, /container=1;/);
        for (const c of inside(b)) {
          assert.equal(c.data, null, 'no data, no tooltip, no link');
          assert.match(c.cell.attrs.style, /html=0;/);
        }
      }
      const texts = boxes.flatMap(inside).map((c) => c.cell.attrs.value).filter((v) => v);
      const view = p.id === 'logical' || (p.name.startsWith('Logical') && p.id !== 'physical') ? 'logical' : 'physical';
      assert.ok(texts.includes(`Legend — ${view} view`), `${name} ${p.name}: ${texts[0]}`);
      assert.ok(texts.includes(`Networks — ${view} view`), `${name} ${p.name}`);
      // beside the diagram: right of every box of the main layer
      const geo = (c) => kids(c.cell, 'mxGeometry')[0].attrs;
      const right = Math.max(...p.cells.filter((c) => c.cell.attrs.parent === '1' && c.cell.attrs.vertex === '1').map((c) => Number(geo(c).x) + Number(geo(c).width)));
      for (const b of boxes) assert.ok(Number(geo(b).x) >= right, `${name} ${p.name}: the legend covers nothing`);
      if (p.id === 'logical' && name === 'enterprise-wan.yaml') {
        const svgs = boxes.flatMap(inside).map((c) => /image=data:image\/svg\+xml,([A-Za-z0-9+/=]+);/.exec(c.cell.attrs.style)).filter((x) => x).map((x) => Buffer.from(x[1], 'base64').toString('utf8'));
        const items = L.exportLegendSections(m, 'logical', { hiddenProtocols: new Set(), showNetworks: true, byName: true }).flatMap((s) => s.items).filter((i) => i.protocol);
        assert.ok(items.length >= 8);
        for (const i of items) {
          assert.ok(texts.includes(i.label), i.label);
          const c = P.themedColor(i.swatch[0].attrs.stroke, 'light').toLowerCase();
          assert.ok(svgs.some((t) => t.includes(`stroke="${c}"`)), `${i.protocol} in its colour ${c}`);
        }
        for (const t of svgs) assert.doesNotMatch(t, /class=|style=|<script|href/, 'paint written out, nothing else');
      }
    }
  }
});

test('golden files: enterprise-campus and enterprise-wan (UPDATE_SNAPSHOTS=1 rewrites them)', () => {
  const dir = join(root, 'test', 'snapshots', 'drawio');
  for (const name of ['enterprise-campus.yaml', 'enterprise-wan.yaml']) {
    const file = join(dir, name.replace('.yaml', '.drawio'));
    const now = fileOf(modelOf(name)).text;
    if (process.env.UPDATE_SNAPSHOTS) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, now);
    }
    assert.equal(now, readFileSync(file, 'utf8'), `${name}: the file differs from ${file}`);
  }
});

test('escaping and base64 helpers', () => {
  const { xmlAttr, base64, pathPoints } = D._internal;
  assert.equal(xmlAttr('<&>"\'\n\r\t'), '&lt;&amp;&gt;&quot;&apos;&#xa;&#xd;&#x9;');
  assert.equal(xmlAttr('a\u0000b\ufffe\uffff'), 'a\ufffdb\ufffd\ufffd');
  assert.equal(xmlAttr('😀'), '😀', 'a surrogate pair is kept');
  assert.equal(xmlAttr('x\udc00'), 'x\ufffd');
  // two lone low surrogates, and one after a forbidden control character: each replaced
  assert.equal(xmlAttr('\udc00\udc00'), '\ufffd\ufffd');
  assert.equal(xmlAttr('\u0001\udc00'), '\ufffd\ufffd');
  assert.equal(xmlAttr('\ud800\ud800\udc00'), '\ufffd\ud800\udc00', 'a lone high surrogate before a pair');
  assert.equal(D.htmlText('<a href="x">&</a>'), '&lt;a href="x"&gt;&amp;&lt;/a&gt;');
  for (const s of ['', 'a', 'ab', 'abc', 'abcd', '<svg xmlns="x"/>', '⚠ · —', '😀']) assert.equal(base64(s), Buffer.from(s, 'utf8').toString('base64'));
  assert.deepEqual(pathPoints('M1 2L3 4H5V6Z'), [{ x: 1, y: 2 }, { x: 3, y: 4 }, { x: 5, y: 4 }, { x: 5, y: 6 }]);
});
