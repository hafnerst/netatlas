// Documentation links (doc: on devices, cables, networks, groups, relations
// and interconnects; doc_base at the top): one link or a list of them,
// validation of each URL (http:, https: and file: only), resolution against
// the base, the link icon in both views (one or several), the suggestions
// for a new link, and the round trip through the editor (always a list).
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
  // a single value (as 0.1.7 writes it) is a list of one
  assert.deepEqual(m.index.devices.get('r1').doc, ['runbooks/r1 notes.pdf']);
  assert.equal(m.index.devices.get('r3').doc, undefined);
  assert.deepEqual(m.index.links.get('l1').doc, ['file:///srv/cables/l1.pdf']);
  assert.deepEqual(m.index.networks.get('n1').doc, ['http://ipam.example/n1']);
  assert.deepEqual(m.index.groups.get('site').doc, ['https://wiki.example/site']);
  assert.deepEqual(m.index.relations.get('rel1').doc, ['https://wiki.example/bgp']);
  assert.deepEqual(B.docsOf(m, 'device:r1'), ['file:///srv/netdocs/runbooks/r1%20notes.pdf']);
  assert.deepEqual(B.docsOf(m, 'device:r3'), []);
});

test('doc as a list: block or flow, each item kept in its order, resolved one by one', () => {
  const m = model(BASE.replace('doc: "https://vendor.example/r2.pdf"', 'doc:\n      - "https://vendor.example/r2.pdf"\n      - runbooks/r2.pdf\n      - "file:///srv/racks/r2.txt"').replace('doc: "http://ipam.example/n1"', 'doc: ["http://ipam.example/n1", "http://ipam.example/n1/hosts"]'));
  assert.deepEqual(m.index.devices.get('r2').doc, ['https://vendor.example/r2.pdf', 'runbooks/r2.pdf', 'file:///srv/racks/r2.txt']);
  assert.deepEqual(B.docsOf(m, 'device:r2'), ['https://vendor.example/r2.pdf', 'file:///srv/netdocs/runbooks/r2.pdf', 'file:///srv/racks/r2.txt']);
  assert.deepEqual(m.index.networks.get('n1').doc, ['http://ipam.example/n1', 'http://ipam.example/n1/hosts']);
  assert.deepEqual(docErrors(BASE.replace('doc: "http://ipam.example/n1"', 'doc: ["http://ipam.example/n1", "http://ipam.example/n1/hosts"]')), []);
  // an empty list is the same as no key
  const e = validate.loadModel(BASE.replace('doc: "http://ipam.example/n1"', 'doc: []'));
  assert.deepEqual(e.errors.concat(e.warnings).filter((x) => /doc/.test(x.path)), []);
  assert.equal(e.model.index.networks.get('n1').doc, undefined);
});

test('doc as a list: a refused item is an error naming it and is left out; a repeated one is a warning and kept once; at most MAX_DOCS', () => {
  const t = BASE.replace('doc: "https://vendor.example/r2.pdf"', 'doc: ["https://vendor.example/r2.pdf", "javascript:alert(1)", "https://vendor.example/r2.pdf", ""]');
  const r = validate.loadModel(t);
  const errs = r.errors.filter((x) => /doc/.test(x.path));
  assert.deepEqual(errs.map((x) => x.path), ['devices.r2.doc[1]', 'devices.r2.doc[3]']);
  assert.match(errs[0].message, /^documentation link 2 uses "javascript:"/);
  assert.match(errs[1].message, /^documentation link 4 is empty/);
  const warns = r.warnings.filter((x) => /doc/.test(x.path));
  assert.deepEqual(warns.map((x) => x.path), ['devices.r2.doc[2]']);
  assert.match(warns[0].message, /documentation link 3 repeats link 1/);
  assert.deepEqual(r.model.index.devices.get('r2').doc, ['https://vendor.example/r2.pdf']);
  // a list inside the list, or a mapping instead of a link
  assert.match(docErrors(BASE.replace('doc: "https://vendor.example/r2.pdf"', 'doc: [[a.pdf]]')).map((x) => x.message).join(), /documentation link 1 is a list/);
  assert.match(docErrors(BASE.replace('doc: "https://vendor.example/r2.pdf"', 'doc: {url: a.pdf}')).map((x) => x.message).join(), /expected a link or a list of links/);
  // the bound
  const many = Array.from({ length: L.MAX_DOCS + 3 }, (_, i) => `"https://wiki.example/p${i}"`).join(', ');
  const big = validate.loadModel(BASE.replace('doc: "https://vendor.example/r2.pdf"', `doc: [${many}]`));
  const bigErrs = big.errors.filter((x) => /doc/.test(x.path));
  assert.equal(bigErrs.length, 1);
  assert.equal(bigErrs[0].path, `devices.r2.doc[${L.MAX_DOCS}]`);
  assert.match(bigErrs[0].message, /at most 20 documentation links/);
  assert.equal(big.model.index.devices.get('r2').doc.length, L.MAX_DOCS);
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
  // the single-value form keeps its message
  assert.match(errs[0].message, /^the documentation link uses "javascript:"/);
  // an overlong link or base: one error, and it is left out (never kept cut short)
  const long = 'https://wiki.example/' + 'a'.repeat(L.MAX_DOC_URL + 50);
  errs = docErrors(BASE.replace('"https://vendor.example/r2.pdf"', JSON.stringify(long)));
  assert.equal(errs.length, 1);
  assert.match(errs[0].message, /characters long; the limit is 2048/);
  assert.equal(validate.loadModel(BASE.replace('"https://vendor.example/r2.pdf"', JSON.stringify(long))).model.index.devices.get('r2').doc, undefined);
  const longBase = 'file:///' + 'b'.repeat(L.MAX_DOC_URL + 50);
  assert.equal(validate.loadModel(BASE.replace('file:///srv/netdocs', longBase)).model.docBase, undefined);
  // a list of links is valid now
  assert.deepEqual(docErrors(BASE.replace('doc: "https://vendor.example/r2.pdf"', 'doc: [https://a.example, https://b.example]')), []);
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
  assert.equal(iconOf(root, 'device:r1')[0].attrs['data-doc-count'], '1');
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
  for (let i = 0; i < m0.interconnects.length; i++) d.setDocLink(['interconnects', i, 'doc'], 0, 'https://wiki.example/ic' + i);
  assert.ok(d.valid, JSON.stringify(d.errors));
  const m = d.result.model;
  const root = new state.Session(m).render().root;
  for (const ic of m.interconnects) assert.equal(iconOf(root, 'interconnect:' + ic.id).length, 1, ic.id);
});

test('the editor writes doc as a block list in the schema\'s place, also for one link, and it survives export and reload', () => {
  const d = ModelDoc.fromText(BASE, 'x.yaml', 'file').doc;
  const i = d.findEntity('device', 'r3').index;
  d.setText(['devices', i, 'description'], 'Spare');
  d.setDocLink(['devices', i, 'doc'], 0, ' https://vendor.example/r3.pdf ');
  let out = d.exportText();
  assert.match(out, /description: Spare\n\s+doc:\n\s+- "?https:\/\/vendor\.example\/r3\.pdf"?\n/);
  d.setDocLink(['devices', i, 'doc'], 1, 'runbooks/r3.pdf');
  out = d.exportText();
  assert.match(out, /doc:\n\s+- "?https:\/\/vendor\.example\/r3\.pdf"?\n\s+- runbooks\/r3\.pdf\n/);
  const back = ModelDoc.fromText(out, 'x.yaml', 'file').doc;
  assert.ok(back.valid);
  assert.deepEqual(back.result.model.index.devices.get('r3').doc, ['https://vendor.example/r3.pdf', 'runbooks/r3.pdf']);
  assert.equal(back.exportText(), out);
  assert.deepEqual(back.docLinks(['devices', i, 'doc']), ['https://vendor.example/r3.pdf', 'runbooks/r3.pdf']);
  // editing a link keeps the others; removing them one by one: no key left
  back.setDocLink(['devices', i, 'doc'], 0, 'https://vendor.example/r3-v2.pdf');
  assert.deepEqual(back.result.model.index.devices.get('r3').doc, ['https://vendor.example/r3-v2.pdf', 'runbooks/r3.pdf']);
  back.setDocLink(['devices', i, 'doc'], 0, '');
  assert.deepEqual(back.result.model.index.devices.get('r3').doc, ['runbooks/r3.pdf']);
  back.setDocLink(['devices', i, 'doc'], 0, '');
  assert.doesNotMatch(back.exportText(), /r3(-v2)?\.pdf/);
  assert.equal(back.get(['devices', i, 'doc']), undefined);
  // one undo step each
  back.undo();
  assert.deepEqual(back.result.model.index.devices.get('r3').doc, ['runbooks/r3.pdf']);
});

test('the editor: a single-value link becomes a list when it is edited, keeping its comment; an untouched file keeps its text', () => {
  const t = BASE.replace('doc: "https://vendor.example/r2.pdf"', 'doc: "https://vendor.example/r2.pdf"  # datasheet');
  const d = ModelDoc.fromText(t, 'x.yaml', 'file').doc;
  assert.equal(d.exportText(), t);
  const i = d.findEntity('device', 'r2').index;
  assert.deepEqual(d.docLinks(['devices', i, 'doc']), ['https://vendor.example/r2.pdf']);
  d.setDocLink(['devices', i, 'doc'], 1, 'https://vendor.example/r2-install.pdf');
  assert.match(d.exportText(), /doc:\n\s+- "https:\/\/vendor\.example\/r2\.pdf" +# datasheet\n\s+- "?https:\/\/vendor\.example\/r2-install\.pdf"?\n/);
  // inside a one-line object the list is a [ … ] list (YAML has no block list there)
  const g = d.findEntity('group', 'site').index;
  d.setDocLink(['groups', g, 'doc'], 1, 'https://wiki.example/site/racks');
  assert.match(d.exportText(), /doc: \["https:\/\/wiki\.example\/site", "?https:\/\/wiki\.example\/site\/racks"?\]/);
  assert.ok(d.valid, JSON.stringify(d.errors));
});

test('docLabel: a short name for a menu or a suggestion', () => {
  assert.equal(L.docLabel('runbooks/r1%20notes.pdf'), 'r1 notes.pdf');
  assert.equal(L.docLabel('file:///srv/racks/r2.txt'), 'r2.txt');
  assert.equal(L.docLabel('../racks/'), 'racks');
  assert.equal(L.docLabel('https://wiki.example/net/bgp'), 'wiki.example › bgp');
  assert.equal(L.docLabel('https://wiki.example/'), 'wiki.example');
  assert.equal(L.docLabel('https://wiki.example/a.pdf#page=3'), 'wiki.example › a.pdf');
  assert.ok(L.docLabel('https://wiki.example/' + 'x'.repeat(200)).length <= 48);
  // a decoded name never brings back an invisible character
  assert.equal(L.docLabel('https://a.example/%E2%80%AEfdp.exe'), 'a.example › %E2%80%AEfdp.exe');
});

test('docLabel: a link that names a host always shows it (the title is not seen from the keyboard)', () => {
  // the same file name from four places reads four ways; only the relative one has no host
  assert.equal(L.docLabel('runbooks/core1.pdf'), 'core1.pdf');
  assert.equal(L.docLabel('https://attacker.example/core1.pdf'), 'attacker.example › core1.pdf');
  assert.equal(L.docLabel('file://evil.host/share/core1.pdf'), 'evil.host › core1.pdf');
  assert.equal(L.docLabel('//evil.example/core1.pdf'), 'evil.example › core1.pdf');
  assert.equal(L.docLabel('file:///share/core1.pdf'), 'core1.pdf');
  // the host as the browser reads it: user info, a backslash, a scheme without "//", a port, IDN
  assert.equal(L.docLabel('https://wiki.example@attacker.example/core1.pdf'), 'attacker.example › core1.pdf');
  assert.equal(L.docLabel('/\\evil.example/core1.pdf'), 'evil.example › core1.pdf');
  assert.equal(L.docLabel('https:evil.example/core1.pdf'), 'evil.example › core1.pdf');
  assert.equal(L.docLabel('http://10.0.0.5:8080/core1.pdf'), '10.0.0.5:8080 › core1.pdf');
  assert.equal(L.docLabel('https://bücher.example/a.pdf'), 'xn--bcher-kva.example › a.pdf');
  // a long host keeps its end, the registrable name, in whole labels
  assert.equal(L.docLabel('https://eu-west-1.files.cdn.docs.vendor.example/net/a.pdf'), '…cdn.docs.vendor.example › a.pdf');
  assert.equal(L.docLabel('https://wiki.example.attacker-controlled-host.example/a.pdf'), '…attacker-controlled-host.example › a.pdf');
  const long = L.docLabel('https://' + 'a'.repeat(60) + '.example/' + 'n'.repeat(80) + '.pdf');
  assert.ok(long.length <= 48 && /^…a+\.example › n+…$/.test(long), long);
  const name = L.docLabel('https://wiki.example/' + 'n'.repeat(80) + '.pdf');
  assert.ok(name.length <= 48 && name.indexOf('wiki.example › n') === 0, name);
  // the suggestions use the same names
  assert.deepEqual(L.docSuggestions([['https://attacker.example/core1.pdf', 'runbooks/core1.pdf']]).map((x) => x.label), ['attacker.example › core1.pdf', 'core1.pdf']);
});

test('docSuggestions: each link once, most used first, then alphabetical; filtered; bounded; only valid links', () => {
  const lists = [['https://b.example/x', 'runbooks/a.pdf'], ['https://b.example/x'], undefined, ['https://a.example/y', 'runbooks/a.pdf', 'javascript:alert(1)'], ['https://b.example/x']];
  const all = L.docSuggestions(lists);
  assert.deepEqual(all.map((x) => [x.raw, x.uses]), [['https://b.example/x', 3], ['runbooks/a.pdf', 2], ['https://a.example/y', 1]]);
  assert.equal(all[1].label, 'a.pdf');
  assert.deepEqual(L.docSuggestions(lists, 'A.PDF').map((x) => x.raw), ['runbooks/a.pdf']);
  assert.deepEqual(L.docSuggestions(lists, 'example').map((x) => x.raw), ['https://b.example/x', 'https://a.example/y']);
  assert.deepEqual(L.docSuggestions(lists, '', 2).map((x) => x.raw), ['https://b.example/x', 'runbooks/a.pdf']);
  assert.deepEqual(L.docSuggestions(lists, '', 12, ['https://b.example/x']).map((x) => x.raw), ['runbooks/a.pdf', 'https://a.example/y']);
  // from a model: every kind of object counts
  const m = model(BASE.replace('doc: "http://ipam.example/n1"', 'doc: ["http://ipam.example/n1", "https://wiki.example/bgp"]'));
  assert.deepEqual(L.docSuggestions(L.docListsOf(m))[0], { raw: 'https://wiki.example/bgp', label: 'wiki.example › bgp', uses: 2 });
});

test('several links: a stacked icon (shape, not colour) that carries the count; one icon per object', () => {
  const t = BASE.replace('doc: "https://vendor.example/r2.pdf"', 'doc: ["https://vendor.example/r2.pdf", runbooks/r2.pdf]').replace('doc: "file:///srv/cables/l1.pdf"', 'doc: ["file:///srv/cables/l1.pdf", "file:///srv/cables/l1-test.pdf"]');
  const s = new state.Session(model(t));
  const root = s.render().root;
  const r2 = iconOf(root, 'device:r2');
  assert.equal(r2.length, 1);
  assert.match(r2[0].attrs.class, /\bdoc-multi\b/);
  assert.equal(r2[0].attrs['data-doc-count'], '2');
  assert.equal(r2[0].children.filter((c) => c.tag === 'rect').length, 2, 'a second box behind the first');
  assert.match(r2[0].attrs['aria-label'], /^2 documentation links: /);
  const r1 = iconOf(root, 'device:r1')[0];
  assert.doesNotMatch(r1.attrs.class, /doc-multi/);
  assert.equal(r1.children.filter((c) => c.tag === 'rect').length, 1);
  assert.equal(iconOf(root, 'link:l1')[0].attrs['data-doc-count'], '2');
});

test('the tooltip of an icon: one link as before; several listed', () => {
  const D = load('ui/doc-links.js');
  const m = model(BASE.replace('doc: "https://vendor.example/r2.pdf"', 'doc: ["https://vendor.example/r2.pdf", runbooks/r2.pdf]'));
  assert.deepEqual(D.docTipLines(m, 'device:r2', 'file:///x/'), ['2 documentation links:', '• https://vendor.example/r2.pdf', '• runbooks/r2.pdf', 'Click to choose one to open in a new tab']);
  assert.deepEqual(D.docTipLines(m, 'link:l1', 'file:///x/'), ['file:///srv/cables/l1.pdf', 'Click to open in a new tab']);
  assert.deepEqual(D.docEntriesOf(m, 'device:r2'), [{ raw: 'https://vendor.example/r2.pdf', href: 'https://vendor.example/r2.pdf' }, { raw: 'runbooks/r2.pdf', href: 'file:///srv/netdocs/runbooks/r2.pdf' }]);
});

test('polylineMiddle: halfway along the length of a path of straight segments', () => {
  assert.deepEqual(B.polylineMiddle('M0 0L10 0L10 10'), { x: 10, y: 0 });
  assert.deepEqual(B.polylineMiddle('M0 0L0 20'), { x: 0, y: 10 });
  assert.equal(B.polylineMiddle('M0 0C1 1 2 2 3 3'), null);
  assert.equal(yaml !== undefined, true);
});
