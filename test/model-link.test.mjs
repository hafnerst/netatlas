// A model inside a link (model/model-link.ts): "#model=m1.<base64url of deflate-raw of the UTF-8 YAML>".
// The input is untrusted: length cap, an inflate that stops at the output cap, clean errors, strict UTF-8.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { load, publicExampleNames, example } from './helpers.mjs';

const L = load('model/model-link.js');
const b64url = (b) => Buffer.from(b).toString('base64url');
const link = (bytes) => L.MODEL_LINK_PREFIX + b64url(deflateRawSync(bytes));

test('every public example survives a round trip, byte for byte', async () => {
  assert.ok(publicExampleNames.length > 5);
  for (const name of publicExampleNames) {
    const text = example(name);
    const enc = await L.encodeModelLink(text);
    assert.ok(enc.param, name);
    assert.match(enc.param, /^m1\.[A-Za-z0-9_-]+$/, 'URL-safe, no padding');
    assert.deepEqual(await L.decodeModelLink(enc.param), { text }, name);
  }
});

test('non-ASCII text, CRLF line ends and lone control characters round-trip unchanged', async () => {
  for (const text of ['netatlas: 1\r\ntitle: Büro — 日本語 😀\r\n', 'a\rb\nc\r\n', 'x y\u0085', '﻿with a BOM', 'é'.repeat(5000)]) {
    const enc = await L.encodeModelLink(text);
    assert.deepEqual(await L.decodeModelLink(enc.param), { text });
  }
});

test('the encoder is deterministic and refuses text over the cap', async () => {
  const a = await L.encodeModelLink('netatlas: 1\n');
  assert.equal(a.param, (await L.encodeModelLink('netatlas: 1\n')).param);
  const big = await L.encodeModelLink('a'.repeat(L.MODEL_LINK_MAX_TEXT + 1));
  assert.match(big.error, /at most 2 MiB/);
});

test('errors: empty, no prefix, newer version, bad base64url, bad deflate, cut link, bad UTF-8, nothing inside', async () => {
  const err = async (p) => {
    const r = await L.decodeModelLink(p);
    assert.equal(typeof r.error, 'string', String(p).slice(0, 40));
    assert.ok(!('text' in r));
    return r.error;
  };
  assert.match(await err(''), /no model/);
  assert.match(await err('m1.'), /no model/);
  assert.match(await err('abc'), /not a NetAtlas model link/);
  assert.match(await err('m2.abc'), /newer version/);
  for (const bad of ['m1.ab+/', 'm1.ab=', 'm1.a b', 'm1.ä', 'm1.a', 'm1.abcde', 'm1.AB']) assert.match(await err(bad), /damaged \(it is not valid base64url/, bad);
  assert.match(await err('m1.' + b64url(Buffer.from('this is not deflate data at all, just text'))), /cannot be decompressed/);
  const good = link(Buffer.from('netatlas: 1\ntitle: ' + 'x'.repeat(500) + '\n'));
  assert.match(await err(good.slice(0, good.length - 10)), /cannot be decompressed|not valid base64url/, 'cut');
  assert.match(await err(link(Buffer.from([0x61, 0xff, 0xfe, 0x62]))), /not valid UTF-8/);
  assert.match(await err(link(Buffer.alloc(0))), /no model/);
  assert.match(await err('m1.' + 'A'.repeat(L.MODEL_LINK_MAX_PARAM)), /too long/);
});

test('a decompression bomb stops at the output cap, long before its end', async () => {
  const bomb = deflateRawSync(Buffer.alloc(128 * 1024 * 1024, 0x61), { level: 9 });
  assert.ok(bomb.length < 1024 * 1024, `the bomb is small (${bomb.length} bytes)`);
  const before = process.memoryUsage().rss;
  const t = Date.now();
  const r = await L.decodeModelLink(L.MODEL_LINK_PREFIX + b64url(bomb));
  assert.match(r.error, /larger than 2 MiB/);
  assert.ok(Date.now() - t < 3000, 'stopped early');
  assert.ok(process.memoryUsage().rss - before < 200 * 1024 * 1024, 'memory stayed small');
  // exactly the cap is fine, one byte more is not
  const ok = await L.decodeModelLink(link(Buffer.alloc(L.MODEL_LINK_MAX_TEXT, 0x61)));
  assert.equal(ok.text.length, L.MODEL_LINK_MAX_TEXT);
  assert.match((await L.decodeModelLink(link(Buffer.alloc(L.MODEL_LINK_MAX_TEXT + 1, 0x61)))).error, /larger than 2 MiB/);
});

test('withoutFragment cuts at the #', async () => {
  const p = (await L.encodeModelLink('netatlas: 1\n')).param;
  assert.ok((await L.decodeModelLink(p)).text);
  assert.equal(L.withoutFragment('file:///a/netatlas.html#model=x&view=logical'), 'file:///a/netatlas.html');
  assert.equal(L.withoutFragment('https://h/p?q=1'), 'https://h/p?q=1');
  assert.equal(L.linkBase('https://h/p?token=1#model=x'), 'https://h/p');
  assert.equal(L.linkBase('file:///a/n.html#x'), 'file:///a/n.html');
  assert.equal(L.linkBase('https://h/p'), 'https://h/p');
});

test('the fragment parser: mode=view next to #model= and #example=, any other mode is ignored, order does not matter', () => {
  const view = (h) => L.wantsViewOnly(L.hashParams(h));
  assert.equal(view('#model=m1.abc&view=physical&mode=view'), true);
  assert.equal(view('#mode=view&model=m1.abc'), true);
  assert.equal(view('#example=private-house.yaml&mode=view'), true);
  assert.equal(view('#example=0&view=logical&mode=view&select=x'), true);
  for (const h of ['#model=m1.abc', '#model=m1.abc&mode=edit', '#model=m1.abc&mode=', '#model=m1.abc&mode=VIEW', '#model=m1.abc&mode=view2', '#model=m1.abc&xmode=view', '#mode', '#', '', '#example=a.yaml&mode=view%20']) assert.equal(view(h), false, h);
  // the last of a repeated key wins, as for every parameter
  assert.equal(view('#mode=view&mode=edit'), false);
  assert.equal(view('#mode=edit&mode=view'), true);
  const p = L.hashParams('#model=m1.a-b_c&view=logical&=x&junk&mode=view');
  assert.deepEqual([...p.keys()], ['model', 'view', 'mode']);
  assert.equal(p.get('model'), 'm1.a-b_c');
});
