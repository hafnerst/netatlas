/**
 * The examples the application can load. The public ones (generated/examples)
 * are the File menu's catalog and part of every build. The internal ones are
 * test scenarios: only the test build registers them (src/app/main-test.ts,
 * from generated/test-examples), so dist/netatlas.html never contains them.
 * They are loaded by name and never listed in the File menu.
 */
import { EXAMPLES, EXAMPLE_CATEGORIES, Example } from '../generated/examples';

/** The example the start screen marks as the one to begin with: a home network, which everybody knows from daily use. */
export const FIRST_EXAMPLE = 'private-house.yaml';

const internal: Example[] = [];

/** Make internal examples loadable by name (the test build only). */
export function registerInternalExamples(list: Example[]): void {
  for (const x of list) if (!internal.some((y) => y.name === x.name)) internal.push(x);
}

/** The internal examples registered (none in dist/netatlas.html). */
export function internalExamples(): readonly Example[] {
  return internal;
}

/** A category of the public examples with its examples; `index` is the example's number in the catalog (`#example=N`). */
export interface ExampleGroup {
  id: string;
  label: string;
  items: { example: Example; index: number }[];
}

/**
 * The public examples as they are shown everywhere (the File menu, the pickers, the command palette): by category, in
 * the order of EXAMPLE_CATEGORIES, and in catalog order inside each. The index stays the catalog's.
 */
export function exampleGroups(): ExampleGroup[] {
  const all = EXAMPLES.map((example, index) => ({ example, index }));
  return EXAMPLE_CATEGORIES.map((c) => ({ id: c.id, label: c.label, items: all.filter((x) => x.example.category === c.id) }));
}

/** An example by its file name: a public one with its index in the catalog, else an internal one (index -1). */
export function findExample(name: string): { example: Example; index: number } | null {
  const i = EXAMPLES.findIndex((e) => e.name === name);
  if (i >= 0) return { example: EXAMPLES[i], index: i };
  const x = internal.find((e) => e.name === name);
  return x ? { example: x, index: -1 } : null;
}

/**
 * How the File menu shows an example: its human title and a one-line subtitle, taken from the model's own
 * `title:` ("Enterprise campus — three tiers and controller-managed Wi-Fi": the part before the dash is the
 * title, the rest the subtitle; a "(…)" at the end is the subtitle too; without either, the first sentence
 * of its `description:`). The file name when the text has no title.
 */
export function exampleInfo(ex: Example): { title: string; subtitle: string } {
  const unquote = (v: string): string => v.trim().replace(/^["']|["']$/g, '').trim();
  const t = /^title:[ \t]*(.*)$/m.exec(ex.text);
  const full = t ? unquote(t[1]) : '';
  if (!full) return { title: ex.name, subtitle: '' };
  const dash = full.indexOf(' — ');
  if (dash > 0) return { title: full.slice(0, dash).trim(), subtitle: capital(full.slice(dash + 3).trim()) };
  const par = /^(.*\S)\s*\(([^()]+)\)$/.exec(full);
  if (par) return { title: par[1], subtitle: capital(par[2]) };
  const d = /^description:[ \t]*(.*)$/m.exec(ex.text);
  let sub = d ? unquote(d[1]) : '';
  const stop = sub.search(/[.:;](\s|$)/);
  if (stop > 0) sub = sub.slice(0, stop);
  return { title: full, subtitle: sub.length > 90 ? sub.slice(0, 89).trimEnd() + '…' : sub };
}

function capital(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}
