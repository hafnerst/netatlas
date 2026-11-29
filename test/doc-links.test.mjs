// Documentation links (doc: on devices, cables, networks, groups, relations
// and interconnects; doc_base at the top): validation of the URL (http:,
// https: and file: only), resolution against the base, the link icon in
// both views, and the round trip through the editor.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, yaml, validate, state, scene, example, model, errorsOf, byClass } from './helpers.mjs';

const L = load('model/doc-link.js');
const B = load('diagram/doc-badges.js');
const { ModelDoc } = load('editor/document.js');

const BASE = `netatlas: 1
title: Docs
doc_base: file:///srv/netdocs
groups:
  - {id: site, label: Site, doc: "https://wiki.example/site"}
devices:
  - id: r1
    type: router
    group: site
    doc: runbooks/r1 notes.pdf
    interfaces:
      - {id: ge0, ip: 10.0.0.1/24}
  - id: r2
    type: router
    group: site
    doc: "https://vendor.example/r2.pdf"
    interfaces:
      - {id: ge0, ip: 10.0.0.2/24}
  - id: r3
    type: router
    group: site
    interfaces:
      - {id: ge0, ip: 10.0.0.3/24}
links:
  - {id: l1, a: r1:ge0, b: r2:ge0, doc: "file:///srv/cables/l1.pdf"}
networks:
  - {id: n1, cidr: 10.0.0.0/24, doc: "http://ipam.example/n1"}
relations:
  - {id: rel1, protocol: bgp, endpoints: [r1, r2], doc: "https://wiki.example/bgp"}
`;

const docErrors = (text) => errorsOf(text).filter((e) => /doc/.test(e.path));

test('docUrlProblem: http:, https: and file: links, absolute or relative, are allowed', () => {
  for (const ok of ['https://wiki.example/x', 'http://10.0.0.1/doc', 'file:///srv/docs/a.pdf', 'file://fileserver/share/a.pdf', 'HTTPS://Example.org', 'runbooks/a.pdf', '../a b.pdf', '//host/x', 'a.pdf#page=3'])
    assert.equal(L.docUrlProblem(ok), null, ok);
});

test('docUrlProblem: every other scheme, control characters and Windows paths are refused', () => {
  const bad = ['mailto:noc@example.org', 'javascript:alert(1)', 'JaVaScRiPt:alert(1)', ' javascript:alert(1)', 'data:text/html,<b>x</b>', 'blob:https://x/1', 'ftp://x/y', 'vbscript:x', 'tel:123', 'java\tscript:alert(1)', 'java\nscript:alert(1)', 'https://x\u0000y', '', '   ', 'C:\\docs\\a.pdf', '\\\\server\\share\\a.pdf', 'https://' + 'x'.repeat(L.MAX_DOC_URL)];
  for (const b of bad) assert.notEqual(L.docUrlProblem(b), null, JSON.stringify(b.slice(0, 40)));
  // invisible characters that disguise a link: C1 controls, zero-width, bidirectional overrides and isolates, the BOM
  for (const c of ['\u0085', '\u200b', '\u200e', '\u202e', '\u2066', '\ufeff']) assert.match(L.docUrlProblem('https://a.example/' + c + 'fdp.exe') || '', /invisible formatting/, c.charCodeAt(0).toString(16));
  assert.match(L.docUrlProblem('mailto:noc@example.org'), /only http:, https: and file:/);
  assert.match(L.docUrlProblem('C:\\docs\\a.pdf'), /file:\/\/\/C:\/docs\/a\.pdf/);
});

test('docHref resolves a relative link against doc_base (a folder), keeps absolute ones, never returns a refused one', () => {
  assert.equal(L.docHref('runbooks/r1.pdf', 'file:///srv/netdocs'), 'file:///srv/netdocs/runbooks/r1.pdf');
  assert.equal(L.docHref('runbooks/r1.pdf', 'https://wiki.example/docs/'), 'https://wiki.example/docs/runbooks/r1.pdf');
  assert.equal(L.docHref('https://a.example/x', 'file:///srv/'), 'https://a.example/x');
  assert.equal(L.docHref('runbooks/r1.pdf'), 'runbooks/r1.pdf');
  assert.equal(L.docHref('javascript:alert(1)', 'file:///srv/'), null);
  assert.equal(L.docHref(undefined), null);
  assert.equal(L.docOpenUrl('runbooks/r1.pdf', 'file:///home/u/netatlas.html'), 'file:///home/u/runbooks/r1.pdf');
  assert.equal(L.docOpenUrl('javascript:alert(1)', 'file:///home/u/netatlas.html'), null);
  assert.equal(L.docOpenUrl('//evil.example/x', 'about:blank'), null);
});

test('a model with documentation links is valid and keeps them on every kind of object', () => {
  const m = model(BASE);
  assert.equal(m.docBase, 'file:///srv/netdocs');
  assert.equal(m.index.devices.get('r1').doc, 'runbooks/r1 notes.pdf');
  assert.equal(m.index.devices.get('r3').doc, undefined);
  assert.equal(m.index.links.get('l1').doc, 'file:///srv/cables/l1.pdf');
  assert.equal(m.index.networks.get('n1').doc, 'http://ipam.example/n1');
  assert.equal(m.index.groups.get('site').doc, 'https://wiki.example/site');
  assert.equal(m.index.relations.get('rel1').doc, 'https://wiki.example/bgp');
  assert.equal(B.docOf(m, 'device:r1'), 'file:///srv/netdocs/runbooks/r1%20notes.pdf');
});

test('a refused link or base is an error at its place, and the object has no link', () => {
  let errs = docErrors(BASE.replace('"https://vendor.example/r2.pdf"', '"mailto:noc@example.org"'));
  assert.equal(errs.length, 1);
  assert.equal(errs[0].path, 'devices.r2.doc');
  assert.match(errs[0].message, /only http:, https: and file:/);
  errs = docErrors(BASE.replace('"https://vendor.example/r2.pdf"', '"javascript:alert(1)"'));
  assert.equal(errs.length, 1);
  const r = validate.loadModel(BASE.replace('"https://vendor.example/r2.pdf"', '"javascript:alert(1)"'));
  assert.equal(r.model.index.devices.get('r2').doc, undefined);
  // an overlong link or base: one error, and it is left out (never kept cut short)
  const long = 'https://wiki.example/' + 'a'.repeat(L.MAX_DOC_URL + 50);
  errs = docErrors(BASE.replace('"https://vendor.example/r2.pdf"', JSON.stringify(long)));
  assert.equal(errs.length, 1);
  assert.match(errs[0].message, /characters long; the limit is 2048/);
  assert.equal(validate.loadModel(BASE.replace('"https://vendor.example/r2.pdf"', JSON.stringify(long))).model.index.devices.get('r2').doc, undefined);
  const longBase = 'file:///' + 'b'.repeat(L.MAX_DOC_URL + 50);
  assert.equal(validate.loadModel(BASE.replace('file:///srv/netdocs', longBase)).model.docBase, undefined);
  // a list: one link per object
  errs = docErrors(BASE.replace('doc: "https://vendor.example/r2.pdf"', 'doc: [https://a.example, https://b.example]'));
  assert.equal(errs.length, 1);
  // the base: absolute, allowed, no query
  assert.match(docErrors(BASE.replace('file:///srv/netdocs', 'netdocs/')).map((e) => e.message).join(), /absolute URL/);
  assert.match(docErrors(BASE.replace('file:///srv/netdocs', 'ftp://x/')).map((e) => e.message).join(), /only http:, https: and file:/);
  assert.match(docErrors(BASE.replace('file:///srv/netdocs', 'https://x/?a=1')).map((e) => e.message).join(), /query/);
  // "docs" is not a key: it suggests "doc"
  assert.match(errorsOf(BASE.replace('doc: "https://vendor.example/r2.pdf"', 'docs: "https://vendor.example/r2.pdf"')).map((e) => e.message).join(), /unknown key "docs".*doc/);
});

const icons = (root) => byClass(root, 'doc-link');
const iconOf = (root, ref) => icons(root).filter((v) => v.attrs['data-doc-of'] === ref);

test('physical view: one link icon per drawn object with a link, carrying the URL as data only', () => {
  const s = new state.Session(model(BASE));
  const root = s.render().root;
  for (const ref of ['device:r1', 'device:r2', 'link:l1', 'group:site']) assert.equal(iconOf(root, ref).length, 1, ref);
  assert.equal(iconOf(root, 'device:r3').length, 0);
  assert.equal(iconOf(root, 'device:r1')[0].attrs['data-doc'], 'file:///srv/netdocs/runbooks/r1%20notes.pdf');
  // the icons are the scene's top layer; no element of the scene has an href
  const layers = root.children.map((c) => c.attrs.class);
  assert.equal(layers[layers.length - 1], 'layer-docs');
  scene.walk(root, (v) => assert.ok(!('href' in v.attrs) && !('xlink:href' in v.attrs)));
});

test('physical view: the icon sits at the device box\'s top right corner, and beside a cable\'s label', () => {
  const s = new state.Session(model(BASE));
  const L1 = s.physicalLayout();
  const root = s.render().root;
  const b = L1.boxes.get('r2');
  const ic = iconOf(root, 'device:r2')[0].children[0].attrs;
  const cx = +ic.x + +ic.width / 2;
  const cy = +ic.y + +ic.height / 2;
  assert.ok(Math.abs(cx - (b.cx + b.w / 2)) < 6 && Math.abs(cy - (b.cy - b.h / 2)) < 6, `${cx},${cy} vs box ${JSON.stringify(b)}`);
  // without labels the cable's icon is still drawn (on the line)
  s.state.showLabels = false;
  assert.equal(iconOf(s.render().root, 'link:l1').length, 1);
});

test('logical view: devices, the network, the relation and the group each get their icon', () => {
  const s = new state.Session(model(BASE));
  s.setView('logical');
  const root = s.render().root;
  for (const ref of ['device:r1', 'device:r2', 'network:n1', 'relation:rel1', 'group:site']) assert.equal(iconOf(root, ref).length, 1, ref);
  assert.equal(iconOf(root, 'link:l1').length, 0, 'a cable is not drawn in the logical view');
});

test('an interconnect\'s link is drawn beside its label', () => {
  const src = example('vme-rack.yaml').replace(/\r\n/g, '\n');
  const d = ModelDoc.fromText(src, 'vme-rack.yaml', 'file').doc;
  const m0 = d.result.model;
  assert.ok(m0.interconnects.length > 0);
  for (let i = 0; i < m0.interconnects.length; i++) d.setText(['interconnects', i, 'doc'], 'https://wiki.example/ic' + i);
  assert.ok(d.valid, JSON.stringify(d.errors));
  const m = d.result.model;
  const root = new state.Session(m).render().root;
  for (const ic of m.interconnects) assert.equal(iconOf(root, 'interconnect:' + ic.id).length, 1, ic.id);
});

test('the editor writes doc in the schema\'s place, and it survives export and reload', () => {
  const d = ModelDoc.fromText(BASE, 'x.yaml', 'file').doc;
  const i = d.findEntity('device', 'r3').index;
  d.setText(['devices', i, 'description'], 'Spare');
  d.setText(['devices', i, 'doc'], 'https://vendor.example/r3.pdf');
  const out = d.exportText();
  assert.match(out, /description: Spare\n\s+doc: "?https:\/\/vendor\.example\/r3\.pdf"?\n/);
  const back = ModelDoc.fromText(out, 'x.yaml', 'file').doc;
  assert.ok(back.valid);
  assert.equal(back.result.model.index.devices.get('r3').doc, 'https://vendor.example/r3.pdf');
  assert.equal(back.exportText(), out);
  // removing it: no key left
  back.setText(['devices', i, 'doc'], '');
  assert.doesNotMatch(back.exportText(), /r3\.pdf/);
});

test('polylineMiddle: halfway along the length of a path of straight segments', () => {
  assert.deepEqual(B.polylineMiddle('M0 0L10 0L10 10'), { x: 10, y: 0 });
  assert.deepEqual(B.polylineMiddle('M0 0L0 20'), { x: 0, y: 10 });
  assert.equal(B.polylineMiddle('M0 0C1 1 2 2 3 3'), null);
  assert.equal(yaml !== undefined, true);
});
