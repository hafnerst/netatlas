// The manual's contents list is in groups: every topic of the manual is in exactly one group.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(root, 'src', 'ui', 'help.ts'), 'utf8');

test('every topic of the manual is in exactly one group, and every group id is a topic', () => {
  const topics = [...src.matchAll(/^ {4}id: '([^']+)',\n {4}title: /gm)].map((m) => m[1]);
  const block = /MANUAL_GROUPS[^=]*= \[([\s\S]*?)\n\];/.exec(src)[1];
  const grouped = [...block.matchAll(/'([^']+)'/g)].map((m) => m[1]).filter((id) => topics.includes(id) || !/^[A-Z]/.test(id));
  const ids = [...block.matchAll(/ids: \[([^\]]*)\]/g)].flatMap((m) => [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]));
  assert.ok(topics.length >= 40, 'the topics were found');
  assert.deepEqual([...ids].sort(), [...topics].sort());
  assert.equal(new Set(ids).size, ids.length, 'no topic in two groups');
  assert.ok(grouped.length > 0);
});

test('every "**Menu → Entry**" of the manual is an entry of the page\'s menus', () => {
  const html = readFileSync(join(root, 'src', 'index.html'), 'utf8');
  const manual = src.slice(src.indexOf('const MANUAL: Section[]'), src.indexOf('export const MANUAL_GROUPS'));
  const plain = (t) => t.replaceAll('&amp;', '&').trim();
  // a menu: its button's name, and the entries (those of its submenus and the groups' titles too) up to the next menu
  const menus = new Map();
  for (const part of html.split('<div class="menu-wrap').slice(1)) {
    const name = /<button id="[^"]+" type="button" class="menu-btn"[^>]*>([^<]+)</.exec(part);
    if (name) menus.set(plain(name[1]), new Set([...part.matchAll(/<(?:span class="mi-label"|div class="menu-title"[^>]*)>([^<]+)</g)].map((m) => plain(m[1]))));
  }
  assert.ok(menus.size >= 6 && [...menus.values()].filter((m) => m.size).length >= 6, [...menus.keys()].join());
  // (between two "**" inside one string; an arrow that is no menu path starts with another word: "Remote access → More…")
  const paths = [...manual.matchAll(/\*\*([^*\n']+?→[^*\n']+?)\*\*/g)].map((m) => m[1].split('→').map((x) => x.trim()));
  const ofMenus = paths.filter((p) => menus.has(p[0]) || /^(File|Edit|View|Find|Export|Analyze|Simulate|Help|Tools)$/.test(p[0]));
  assert.ok(ofMenus.length >= 30, `${ofMenus.length} paths found`);
  const wrong = ofMenus.filter(([menu, ...rest]) => !menus.has(menu) || rest.some((e) => !menus.get(menu).has(e)));
  assert.deepEqual(wrong.map((p) => p.join(' → ')), []);
});
