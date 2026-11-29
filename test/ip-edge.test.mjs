// The address parser and formatter at their edges, pinned as one table: IPv6 "::" forms, what is refused, the canonical text
// of RFC 5952 (the longest run of zero groups, the first of equal ones, never a single group), and the sizes of the prefix
// lengths at both ends of both families. Behaviour as it is today; a line that looks odd (a leading zero in a prefix
// length) is pinned and said so, not judged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers.mjs';

const ip = load('model/ip.js');
const M = load('analysis/ipmath.js');

/** [input, address as written canonically, network of the prefix]; null: refused. */
const TABLE = [
  // "::" forms
  ['::', '::', '::/128'],
  ['::1', '::1', '::1/128'],
  ['1::', '1::', '1::/128'],
  ['0:0:0:0:0:0:0:0', '::', '::/128'],
  ['0:0:0:0:0:0:0:1', '::1', '::1/128'],
  ['1:2:3:4:5:6:7::', '1:2:3:4:5:6:7:0', '1:2:3:4:5:6:7:0/128'],
  ['::2:3:4:5:6:7:8', '0:2:3:4:5:6:7:8', '0:2:3:4:5:6:7:8/128'],
  ['1::2:3:4:5:6:7:8', null, null],
  ['1:2:3:4:5:6:7:8', '1:2:3:4:5:6:7:8', '1:2:3:4:5:6:7:8/128'],
  ['1:2:3:4:5:6:7:8:9', null, null],
  // refused: three colons, two "::", a lone colon at either end, a bad group, a group of five digits
  [':::', null, null],
  ['1:::2', null, null],
  ['1::2::3', null, null],
  [':1:2:3:4:5:6:7', null, null],
  ['1:2:3:4:5:6:7:', null, null],
  ['::g', null, null],
  ['12345::1', null, null],
  ['fe80::1%eth0', null, null],
  // RFC 5952: the longest run, the first of equal runs, a single zero group stays written
  ['1:0:0:2:0:0:0:3', '1:0:0:2::3', '1:0:0:2::3/128'],
  ['2001:db8:0:0:1:0:0:1', '2001:db8::1:0:0:1', '2001:db8::1:0:0:1/128'],
  ['1:0:0:1:0:0:1:0', '1::1:0:0:1:0', '1::1:0:0:1:0/128'],
  ['1:0:0:0:0:0:0:0', '1::', '1::/128'],
  ['0:0:1:0:0:0:0:0', '0:0:1::', '0:0:1::/128'],
  ['2001:DB8::1', '2001:db8::1', '2001:db8::1/128'],
  // IPv4 inside IPv6 (the dotted tail is read; the text is hexadecimal groups, the address an IPv6 one)
  ['::ffff:1.2.3.4', '::ffff:102:304', '::ffff:102:304/128'],
  ['::1.2.3.4', '::102:304', '::102:304/128'],
  ['1:2:3:4:5:6:1.2.3.4', '1:2:3:4:5:6:102:304', '1:2:3:4:5:6:102:304/128'],
  ['1.2.3.4::', null, null],
  ['::1.2.3.04', null, null],
  ['1:2:3:4:5:6:7:1.2.3.4', null, null],
  // IPv4
  ['10.1.2.3', '10.1.2.3', '10.1.2.3/32'],
  ['10.1.2.3/24', '10.1.2.3', '10.1.2.0/24'],
  ['0.0.0.0/0', '0.0.0.0', '0.0.0.0/0'],
  ['10.1.2.3/0', '10.1.2.3', '0.0.0.0/0'],
  ['10.1.2.3/31', '10.1.2.3', '10.1.2.2/31'],
  ['10.1.2.3/32', '10.1.2.3', '10.1.2.3/32'],
  ['10.0.0.0/33', null, null],
  ['10.0.0.0/', null, null],
  ['10.1.2.03', null, null],
  ['256.1.1.1', null, null],
  // (today a leading zero is accepted in the prefix length, though not in an octet: "/024" is /24, "/00" is /0)
  ['10.0.0.1/024', '10.0.0.1', '10.0.0.0/24'],
  ['10.0.0.1/00', '10.0.0.1', '0.0.0.0/0'],
  // prefix lengths of IPv6
  ['::/0', '::', '::/0'],
  ['2001:db8::1/127', '2001:db8::1', '2001:db8::/127'],
  ['2001:db8::1/128', '2001:db8::1', '2001:db8::1/128'],
  ['2001:db8::/129', null, null],
];

test('parsing and canonical text, as a table: the :: forms, what is refused, RFC 5952, IPv4 and the prefix lengths', () => {
  const wrong = [];
  for (const [input, addr, net] of TABLE) {
    const p = ip.parsePrefix(input, false);
    const got = p ? [M.formatAddr(p), M.prefixText(p)] : [null, null];
    if (got[0] !== addr || got[1] !== net) wrong.push(`${input}: got ${JSON.stringify(got)}, expected ${JSON.stringify([addr, net])}`);
  }
  assert.deepEqual(wrong, []);
});

test('sizes and host counts at the ends of both families: /0, /31, /32, /127, /128', () => {
  const P = (s) => ip.parsePrefix(s);
  const size = (s) => M.prefixSize(P(s));
  assert.equal(size('0.0.0.0/0'), 4294967296n);
  assert.equal(size('10.0.0.0/31'), 2n);
  assert.equal(size('10.0.0.0/32'), 1n);
  assert.equal(size('::/0'), 1n << 128n);
  assert.equal(size('::/127'), 2n);
  assert.equal(size('::/128'), 1n);
  // IPv4 hosts: the network and broadcast address are not hosts, except in a /31 (RFC 3021) and a /32; IPv6 has none reserved
  assert.deepEqual(['0.0.0.0/0', '10.0.0.0/30', '10.0.0.0/31', '10.0.0.0/32', '::/127', '::/128'].map((s) => M.hostCount(P(s))), [4294967294n, 2n, 2n, 1n, 2n, 1n]);
  assert.deepEqual(M.prefixRange(P('10.0.0.0/31')), { first: 167772160n, last: 167772161n });
  assert.deepEqual(M.prefixRange(P('::/0')), { first: 0n, last: (1n << 128n) - 1n });
  // a /32 and a /128 have one free address until it is used; a /31 two, both usable
  assert.equal(M.freeRanges(P('10.0.0.0/32'), []).length, 1);
  assert.equal(M.nextFree(P('10.0.0.0/31'), [167772160n]).bytes.join('.'), '10.0.0.1');
  assert.equal(M.nextFree(P('10.0.0.0/31'), [167772160n, 167772161n]), null);
  // containment at the ends
  assert.ok(M.prefixCovers(P('0.0.0.0/0'), P('10.0.0.0/8')) && !M.prefixCovers(P('::/0'), P('10.0.0.0/8')), 'a family never covers the other');
  assert.ok(M.inPrefix(P('10.0.0.0/31'), ip.parseAddress('10.0.0.1')) && !M.inPrefix(P('10.0.0.0/31'), ip.parseAddress('10.0.0.2')));
  assert.ok(M.inPrefix(P('2001:db8::/127'), ip.parseAddress('2001:db8::1')) && !M.inPrefix(P('2001:db8::/127'), ip.parseAddress('2001:db8::2')));
  assert.ok(M.inPrefix(P('::/0'), ip.parseAddress('::ffff:1.2.3.4')), '::/0 holds every IPv6 address, mapped ones too');
});
