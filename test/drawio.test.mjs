// Export as draw.io (diagram/drawio.ts): the whole model as an uncompressed
// draw.io file, one page per view. Checked here with a strict XML reader of
// its own (no dependency): well-formed, the mxGraph structure draw.io needs,
// every object of the model in it, cables fixed to their ports, untrusted
// text escaped and never in a style, documentation links only as
// model/doc-link.ts allows them, and byte-identical output for the same model
// (also with its lists reversed). Golden files pin two public examples; update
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
  const pages = D.DRAWIO_PAGES.map((p) => {
    const s = new S.Session(m);
    s.setView(p.view);
    const r = s.render();
    return { ...p, root: r.root, routes: r.routes };
  });
  return D.drawioFile({ model: m, pages, version, tooltip: (ref) => panels.tooltipFor(m, ref) });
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

test('every public example: well-formed, the mxGraph structure (cells 0 and 1, references resolve, ids unique per page), two pages', () => {
  for (const name of publicExampleNames) {
    const res = fileOf(modelOf(name));
    const pages = checkStructure(res.text);
    assert.deepEqual(pages.map((p) => [p.id, p.name]), [['physical', 'Physical'], ['logical', 'Logical']], name);
    assert.deepEqual(res.lost, [], `${name}: nothing it draws is left out`);
    assert.match(res.text, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<mxfile host="NetAtlas" agent="NetAtlas test" pages="2">/);
    assert.doesNotMatch(res.text, /compressed="true"|modified=|<diagram[^>]*>[^<]|<mxfile[^>]* version=/, 'uncompressed, no time stamp, no version of draw.io claimed');
  }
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
  const bent = phys.cells.find((c) => c.data && c.data.netatlas_ref === 'link:l-core-srv');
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
  for (const s of ['', 'a', 'ab', 'abc', 'abcd', '<svg xmlns="x"/>']) assert.equal(base64(s), Buffer.from(s, 'latin1').toString('base64'));
  assert.deepEqual(pathPoints('M1 2L3 4H5V6Z'), [{ x: 1, y: 2 }, { x: 3, y: 4 }, { x: 5, y: 4 }, { x: 5, y: 6 }]);
});
