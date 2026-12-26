// The Hosts… panel's rows (src/ui/ruleset-hosts.ts shownRows): what each filter and the search show, and in which order.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers.mjs';

const { shownRows, isProblem } = load('ui/ruleset-hosts.js');

const row = (name, over = {}) => ({ name, ip: '10.0.0.1', source: 'list', shared: [], aliases: [], fresh: false, rules: 1, here: 1, ...over });
const rows = [
  row('beta'),
  row('zed', { shared: ['Able'], ip: '10.0.0.9' }),
  row('Alpha', { source: 'model', fresh: true }),
  row('noaddr', { source: 'rules', ip: '', needs: 'no address', fresh: true }),
  row('Able', { source: 'rules', shared: ['zed'], ip: '10.0.0.9', fresh: true }),
  row('two', { source: 'rules', ip: '', needs: 'two addresses', choices: ['10.7.7.7', '10.8.8.8'], fresh: true }),
];
const groups = [{ key: 'k', ip: '10.0.0.9', names: [{ name: 'zed', rules: 1, source: 'list' }, { name: 'Able', rules: 1, source: 'rules' }] }];
const names = (filter, search = '') => shownRows(rows, groups, filter, search).map((r) => r.name);

test('the names of a shared address stand together and first, then what needs an address, then the rest by name', () => {
  assert.deepEqual(names('all'), ['Able', 'zed', 'noaddr', 'two', 'Alpha', 'beta']);
});

test('the filters: problems, new (never a model object) and model objects', () => {
  assert.deepEqual(names('problems'), ['Able', 'zed', 'noaddr', 'two']);
  assert.deepEqual(names('new'), ['Able', 'noaddr', 'two']);
  assert.deepEqual(names('model'), ['Alpha']);
  assert.equal(rows.filter(isProblem).length, 4);
});

test('the search reads names, addresses and the addresses to choose from, ignoring case, and works inside a filter', () => {
  assert.deepEqual(names('all', 'ALPHA'), ['Alpha']);
  assert.deepEqual(names('all', '10.8.8'), ['two']);
  assert.deepEqual(names('problems', '10.0.0.9'), ['Able', 'zed']);
  assert.deepEqual(names('model', 'beta'), []);
});

test('two shared addresses keep their groups apart, whatever the names', () => {
  const rs = [row('a1', { shared: ['z1'] }), row('b2', { shared: ['c2'] }), row('z1', { shared: ['a1'] }), row('c2', { shared: ['b2'] })];
  const gs = [{ key: '1', ip: '1.1.1.1', names: [{ name: 'a1' }, { name: 'z1' }] }, { key: '2', ip: '2.2.2.2', names: [{ name: 'b2' }, { name: 'c2' }] }];
  assert.deepEqual(shownRows(rs, gs, 'all', '').map((r) => r.name), ['a1', 'z1', 'b2', 'c2']);
});
