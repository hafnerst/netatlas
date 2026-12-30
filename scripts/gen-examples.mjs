// Embeds the example models into generated modules, so the single HTML file
// can offer them without reading any other file at runtime.
//
//   examples/*.yaml       the PUBLIC examples: the File menu's catalog,
//                         each with its category. src/generated/examples.ts (EXAMPLES)
//                         is part of dist/netatlas.html.
//   test/examples/*.yaml  the INTERNAL examples: test scenarios for features,
//                         edge cases, validation, layout and the simulation.
//   test/fixtures/*.yaml  generated test data (scripts/make-fixtures.mjs).
//                         Both go to src/generated/test-examples.ts
//                         (INTERNAL_EXAMPLES, FIXTURES), which only the test
//                         build (build/netatlas-test.html, entry app/main-test)
//                         imports: they are never shipped.
//
//   node scripts/gen-examples.mjs           write the modules
//   node scripts/gen-examples.mjs --check   verify that the committed modules are current
//
// Every file in examples/ must be in CATALOG and every entry of CATALOG must
// exist: a public example is a deliberate choice (docs: examples/README.md).
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
/** The categories of the public catalog, in the order the menu, the pickers and the READMEs show them. */
const CATEGORIES = [
  { id: 'campus', label: 'Home and campus' },
  { id: 'wan', label: 'WAN and remote sites' },
  { id: 'datacenter', label: 'Data center and cloud' },
  { id: 'security', label: 'Security boundaries' },
  { id: 'industrial', label: 'Industrial and timing' },
  { id: 'embedded', label: 'Embedded and lab systems' },
];
/**
 * The public catalog: each file with its category. A file's position is its number in a "#example=0" link, so add
 * new ones at the end and never reorder; what is shown is grouped by category, in this order inside each.
 */
const CATALOG_ENTRIES = [
  ['enterprise-wan.yaml', 'wan'],
  ['enterprise-campus.yaml', 'campus'],
  ['datacenter-evpn.yaml', 'datacenter'],
  ['virtualization.yaml', 'datacenter'],
  ['private-house.yaml', 'campus'],
  ['dmz-services.yaml', 'security'],
  ['hybrid-cloud.yaml', 'datacenter'],
  ['ot-network.yaml', 'industrial'],
  ['timing-ptp.yaml', 'industrial'],
  ['gnss-timing-position.yaml', 'industrial'],
  ['cross-domain.yaml', 'security'],
  ['vme-rack.yaml', 'embedded'],
  ['lab-setup.yaml', 'embedded'],
  ['edge-router.yaml', 'wan'],
  ['segmented-plant.yaml', 'industrial'],
