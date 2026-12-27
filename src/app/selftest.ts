/**
 * In-browser end-to-end self-test, run by opening the built file with
 * "#selftest" appended to the URL (see scripts/browser-selftest.mjs).
 * It drives the real UI and DOM: loads every embedded example through the
 * same code paths as the file picker, switches views, and uses the editor
 * exactly like a user would (outline buttons, form fields, dialogs), then
 * checks what was drawn and what gets exported. It also verifies label
 * safety, error reporting and that the page made no network requests.
 *
 * The checks are in named sections (src/app/selftest/<section>.ts), run in
 * the order of SECTIONS. "#selftest=<section>" runs one section alone.
 */
import { EXAMPLES } from '../generated/examples';
import { FIXTURES, INTERNAL_EXAMPLES } from '../generated/test-examples';
import { App } from '../ui/app';
import { Check, SelfTestContext, createContext, tick } from './selftest/context';
import { toolbar } from './selftest/toolbar';
import { examples } from './selftest/examples';
import { staticRoutes } from './selftest/static-routes';
import { consistencyChecks } from './selftest/consistency-checks';
import { addressing } from './selftest/addressing';
import { commandPalette } from './selftest/command-palette';
import { focusMode } from './selftest/focus-mode';
import { pathTracer } from './selftest/path-tracer';
import { routingServices } from './selftest/routing-services';
import { vlanPorts } from './selftest/vlan-ports';
import { virtualization } from './selftest/virtualization';
import { inputHelpers } from './selftest/input-helpers';
import { toolWindows } from './selftest/tool-windows';
import { deviceView } from './selftest/device-view';
import { protocolSimulation } from './selftest/protocol-simulation';
import { dhcpDns } from './selftest/dhcp-dns';
import { viewer } from './selftest/viewer';
import { deviceTypes } from './selftest/device-types';
import { longLabels } from './selftest/long-labels';
import { autoArrange } from './selftest/auto-arrange';
import { newModel } from './selftest/new-model';
import { importExport } from './selftest/import-export';
import { safety } from './selftest/safety';
import { exportPictures } from './selftest/export-pictures';
import { editHeader } from './selftest/edit-header';
import { dnsAndHelp } from './selftest/dns-and-help';
import { saveToFile } from './selftest/save-to-file';
import { arrangeOptions } from './selftest/arrange-options';
import { interfaces } from './selftest/interfaces';
import { helpManual } from './selftest/help-manual';
import { uxGeneral } from './selftest/ux-general';
import { quickActions } from './selftest/quick-actions';
import { editDetails } from './selftest/edit-details';
import { ports } from './selftest/ports';
import { deviceModel } from './selftest/device-model';
import { servicesWifi } from './selftest/services-wifi';
import { analyze } from './selftest/analyze';
import { analyzeView } from './selftest/analyze-view';
import { experiments } from './selftest/experiments';
import { experimentTiming } from './selftest/experiment-timing';
import { savedViews } from './selftest/saved-views';
import { cableActivity } from './selftest/cable-activity';
import { workspaceTransitions } from './selftest/workspace-transitions';
import { modelReplacement } from './selftest/model-replacement';
import { architectures } from './selftest/architectures';
import { bulkEdits } from './selftest/bulk-edits';
import { contextNavigation } from './selftest/context-navigation';
import { collapsedGroups } from './selftest/collapsed-groups';
import { executionScopes } from './selftest/execution-scopes';
import { routingPolicy } from './selftest/routing-policy';
import { docLinks } from './selftest/doc-links';
import { notesVisible } from './selftest/notes-visible';
import { cableParts } from './selftest/cable-parts';
import { cableSplit } from './selftest/cable-split';
import { bulkProfile, compareView, coverageView, profilesView, rolesView } from './selftest/profiles-view';
import { vpnCardSection } from './selftest/vpn-card';
import { bindingInput, configCard, configCardPort, configTypes } from './selftest/config-card';
import { rulesetEditor, rulesetEditorModel, rulesetEditorSwitch, rulesetEditorHosts } from './selftest/ruleset-editor';
import { rulesetHostlist } from './selftest/ruleset-hostlist';
import { equipment } from './selftest/equipment';
import { offline } from './selftest/offline';
import { autoConnections } from './selftest/auto-connections';
import { modelDiff } from './selftest/model-diff';
import { editCategories } from './selftest/edit-categories';
import { editForms } from './selftest/edit-forms';
import { formAccess } from './selftest/form-access';
import { formIssues } from './selftest/form-issues';

/** Every example the test build has: the public catalog, then the internal test examples. */
const ALL_EXAMPLES = EXAMPLES.concat(INTERNAL_EXAMPLES);

/** An example (public or internal) by its file name. */
function exampleNamed(name: string): { name: string; text: string } | undefined {
  return ALL_EXAMPLES.find((e) => e.name === name);
}

interface Section {
  /** its name in "#selftest=<name>" and in the result */
  name: string;
  /** the example the section starts with (its first steps load it), or null: no model, or one the section writes itself */
  model: string | null;
  run: (ctx: SelfTestContext) => Promise<void>;
}

/**
 * The sections, in the order of a full run. Each one starts from a reset
 * (resetFor: model closed, Dark theme, Addressing folded) and sets up the state
 * its checks need itself: its model, its view,
 * its theme, its Objects list. So a section run alone ("#selftest=<name>")
 * behaves as it does in a full run.
 */
export const SECTIONS: Section[] = [
  { name: 'toolbar', model: null, run: toolbar },
  { name: 'examples', model: null, run: examples },
  { name: 'static-routes', model: 'branch-routing.yaml', run: staticRoutes },
  { name: 'consistency-checks', model: 'consistency-checks.yaml', run: consistencyChecks },
  { name: 'addressing', model: 'addressing.yaml', run: addressing },
  { name: 'command-palette', model: 'enterprise-wan.yaml', run: commandPalette },
  { name: 'focus-mode', model: 'enterprise-wan.yaml', run: focusMode },
  { name: 'path-tracer', model: 'enterprise-wan.yaml', run: pathTracer },
  { name: 'routing-services', model: 'consistency-checks.yaml', run: routingServices },
  { name: 'vlan-ports', model: 'vlan-ports.yaml', run: vlanPorts },
  { name: 'virtualization', model: 'virtualization.yaml', run: virtualization },
  { name: 'input-helpers', model: 'addressing.yaml', run: inputHelpers },
  { name: 'tool-windows', model: 'enterprise-wan.yaml', run: toolWindows },
  { name: 'protocol-simulation', model: 'protocol-simulation.yaml', run: protocolSimulation },
  { name: 'dhcp-dns', model: 'campus-services.yaml', run: dhcpDns },
  { name: 'viewer', model: 'enterprise-wan.yaml', run: viewer },
  { name: 'device-types', model: 'device-types.yaml', run: deviceTypes },
  { name: 'long-labels', model: 'long-labels.yaml', run: longLabels },
  { name: 'auto-arrange', model: 'enterprise-wan.yaml', run: autoArrange },
  { name: 'new-model', model: null, run: newModel },
  { name: 'import-export', model: null, run: importExport },
  { name: 'safety', model: null, run: safety },
  { name: 'export-pictures', model: 'enterprise-wan.yaml', run: exportPictures },
  { name: 'edit-header', model: null, run: editHeader },
  { name: 'dns-and-help', model: 'enterprise-wan.yaml', run: dnsAndHelp },
  { name: 'save-to-file', model: 'datacenter-evpn.yaml', run: saveToFile },
  { name: 'arrange-options', model: 'metro-ring.yaml', run: arrangeOptions },
  { name: 'interfaces', model: 'device-types.yaml', run: interfaces },
  { name: 'help-manual', model: 'enterprise-wan.yaml', run: helpManual },
  { name: 'quick-actions', model: 'enterprise-wan.yaml', run: quickActions },
  { name: 'edit-details', model: 'enterprise-wan.yaml', run: editDetails },
  { name: 'edit-categories', model: 'edge-router.yaml', run: editCategories },
  { name: 'edit-forms', model: null, run: editForms },
  { name: 'form-access', model: 'enterprise-wan.yaml', run: formAccess },
  { name: 'form-issues', model: null, run: formIssues },
  { name: 'ports', model: 'long-labels.yaml', run: ports },
  { name: 'device-model', model: 'cross-domain.yaml', run: deviceModel },
  { name: 'services-wifi', model: 'enterprise-campus.yaml', run: servicesWifi },
  { name: 'analyze', model: 'ot-network.yaml', run: analyze },
  { name: 'analyze-view', model: 'enterprise-wan.yaml', run: analyzeView },
  { name: 'experiments', model: null, run: experiments },
  { name: 'experiment-timing', model: 'private-house.yaml', run: experimentTiming },
  { name: 'saved-views', model: null, run: savedViews },
  { name: 'cable-activity', model: 'timing-ptp.yaml', run: cableActivity },
  { name: 'workspace-transitions', model: 'enterprise-wan.yaml', run: workspaceTransitions },
  { name: 'model-replacement', model: 'ot-network.yaml', run: modelReplacement },
  { name: 'architectures', model: 'private-house.yaml', run: architectures },
  { name: 'bulk-edits', model: null, run: bulkEdits },
  { name: 'context-navigation', model: null, run: contextNavigation },
  { name: 'collapsed-groups', model: null, run: collapsedGroups },
  { name: 'execution-scopes', model: null, run: executionScopes },
  { name: 'routing-policy', model: 'enterprise-wan.yaml', run: routingPolicy },
  { name: 'doc-links', model: null, run: docLinks },
  { name: 'notes-visible', model: null, run: notesVisible },
  { name: 'device-view', model: null, run: deviceView },
  { name: 'cable-parts', model: null, run: cableParts },
  { name: 'cable-split', model: null, run: cableSplit },
  { name: 'ruleset-editor', model: 'enterprise-wan.yaml', run: rulesetEditor },
  { name: 'ruleset-editor-model', model: 'edge-router.yaml', run: rulesetEditorModel },
  { name: 'ruleset-editor-switch', model: 'edge-router.yaml', run: rulesetEditorSwitch },
  { name: 'ruleset-editor-hosts', model: 'edge-router.yaml', run: rulesetEditorHosts },
  { name: 'ruleset-hostlist', model: 'edge-router.yaml', run: rulesetHostlist },
  { name: 'config-card', model: 'edge-router.yaml', run: configCard },
  { name: 'vpn-card', model: 'edge-router.yaml', run: vpnCardSection },
  { name: 'config-card-port', model: 'edge-router.yaml', run: configCardPort },
  { name: 'binding-input', model: null, run: bindingInput },
  { name: 'config-types', model: null, run: configTypes },
  { name: 'profiles-view', model: 'edge-router.yaml', run: profilesView },
  { name: 'bulk-profile', model: 'edge-router.yaml', run: bulkProfile },
  { name: 'coverage-view', model: 'consistency-checks.yaml', run: coverageView },
  { name: 'compare-view', model: 'edge-router.yaml', run: compareView },
  { name: 'roles-view', model: 'edge-router.yaml', run: rolesView },
  { name: 'equipment', model: null, run: equipment },
  { name: 'ux-general', model: null, run: uxGeneral },
  { name: 'auto-connections', model: null, run: autoConnections },
  { name: 'model-diff', model: null, run: modelDiff },
  { name: 'offline', model: 'enterprise-wan.yaml', run: offline },
];

/** What the simulation remembers for this browser session (src/ui/app.ts): its parameters, senders and hidden protocols. */
const SIM_SESSION_KEYS = ['netatlas.sim.params', 'netatlas.sim.senders', 'netatlas.sim.hidden'];

/**
 * The known state before every section, in a full run as in a focused one:
 * no open dialog, the model closed without asking (with it its view, workspace,
 * Objects list folding and filter, open cards; a model closed earlier left them
 * so already), the Dark theme, no simulation settings remembered, no file
 * access (a browser without a save picker); then the section's starting
 * example loaded.
 */
async function resetFor(app: App, doc: Document, s: Section): Promise<void> {
  const modal = doc.querySelector('dialog[open]') as HTMLDialogElement | null;
  if (modal) modal.close();
  if (app.mdoc) {
    app.mdoc.markSaved();
    app.closeModel();
  }
  if (app.theme.theme !== 'dark') app.theme.set('dark');
  try {
    for (const k of SIM_SESSION_KEYS) doc.defaultView!.sessionStorage.removeItem(k);
  } catch (e) {
    // no session storage (some file:// setups): nothing is remembered either
  }
  app.fileAccess = { saveFile: null, openFile: null };
  app.foldAddressing();
  if (s.model) app.loadExampleNamed(s.model);
  await tick();
}

/** The run's result for one section. */
interface SectionResult {
  name: string;
  /** the number of checks it reported */
  checks: number;
  /** each of its checks passed (a section that threw has a failed check saying so) */
  pass: boolean;
}

/**
 * Run every section (or only the one named `only`), each from a reset. An
 * exception fails the section it was thrown in, with its name and the last
 * check reached; the sections after it still run.
 */
export async function runSelfTest(app: App, doc: Document, only?: string): Promise<Check[]> {
  const { ctx, restore } = createContext(app, doc, { ALL_EXAMPLES, FIXTURES, exampleNamed });
  const { checks, check } = ctx;

  // The run is a browser without a save picker (like Firefox or Safari; resetFor sets it before each section): Save
  // model as… downloads a copy, which the run captures. The section save-to-file checks the picker path with a stand-in.
  const run = only === undefined ? SECTIONS : SECTIONS.filter((s) => s.name === only);
  if (!run.length) check(`#selftest=${only}: a section of that name exists`, false, SECTIONS.map((s) => s.name).join(', '));
  const sections: SectionResult[] = [];
  try {
    for (const s of run) {
      // (a hang names the section it was in, also before its first check: scripts/browser-selftest.mjs reads these)
      doc.body.setAttribute('data-selftest-section', s.name);
      console.info(`netatlas-selftest-section ${s.name}`);
      await resetFor(app, doc, s);
      const first = checks.length;
      try {
        await s.run(ctx);
      } catch (e) {
        const last = checks.length > first ? `after check ${checks.length}, "${checks[checks.length - 1].name}"` : 'before its first check';
        check(`self-test crashed in section "${s.name}", ${last}`, false, String((e as Error).stack || e));
      }
      sections.push({ name: s.name, checks: checks.length - first, pass: checks.slice(first).every((c) => c.ok) });
    }
  } finally {
    restore();
  }

  const pass = checks.every((c) => c.ok);
  const out = doc.getElementById('selftest') as HTMLElement;
  out.hidden = false;
  out.textContent = JSON.stringify({ pass, total: checks.length, section: only === undefined ? null : only, sections, failed: checks.filter((c) => !c.ok), checks, downloads: ctx.downloads }, null, 1);
  doc.body.setAttribute('data-selftest', pass ? 'pass' : 'fail');
  return checks;
}
