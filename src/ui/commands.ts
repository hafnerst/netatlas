/**
 * The command registry: every action of the menus, the toolbar and the
 * keyboard, with its label, group, shortcut, availability (with the reason
 * when it is not available) and what it does. The menus take their labels,
 * shortcut hints, availability and tooltips from it (App.syncCommands, for
 * every element with data-command), the keyboard shortcuts are dispatched
 * through it (App's keydown handler), and the command palette lists it, so
 * the three can't drift apart.
 */
import type { App } from './app';
import { exampleGroups } from './examples';
import { STRATEGIES, STRATEGY_HINT, STRATEGY_KEYWORDS, STRATEGY_LABEL } from '../layout/strategies';
import { FOCUS_MAX_HOPS, FOCUS_MIN_HOPS } from '../analysis/focus';
import { docsOf } from '../diagram/doc-badges';

export type CommandGroup = 'File' | 'Example' | 'Export' | 'Find' | 'Analyze' | 'Simulate' | 'Window' | 'Help' | 'Edit' | 'View' | 'Auto-arrange' | 'Filters' | 'Zoom' | 'Panel' | 'Theme';

export interface CommandState {
  enabled: boolean;
  /** why it is not available (shown instead of the title) */
  reason?: string;
  /** the tooltip while available */
  title?: string;
  /** a switch: is it on? */
  checked?: boolean;
}

/** One key combination: `key` as KeyboardEvent.key; `mod` = Ctrl, or Cmd on macOS. */
export interface KeyCombo {
  key: string;
  mod?: boolean;
  shift?: boolean;
}

export interface KeySpec {
  combos: KeyCombo[];
  /** also while typing in a field (Save, the palette) */
  whileTyping?: boolean;
}

export interface Command {
  id: string;
  label: string;
  group: CommandGroup;
  keys?: KeySpec;
  /** more words the palette finds it by */
  keywords?: string;
  /** an analysis mode or view (listed as such in the palette) */
  mode?: boolean;
  /** it edits the model: unavailable while editing is paused (a simulation is on), saying why */
  edits?: boolean;
  /** the label in a menu, where the menu says the rest ("PNG" under "Export view as…"); default: label */
  menuLabel?: string;
  /** what its shortcut does while the command itself is unavailable (Ctrl+S: Save as); returns whether it acted */
  keyFallback?: (app: App) => boolean;
  state(app: App): CommandState;
  run(app: App): void;
}

const NO_MODEL = 'Open or create a model first';
const NO_DEVICES = 'Add at least one device first';

/** Is this a Mac (Cmd instead of Ctrl)? */
export function isMac(win: Window | null): boolean {
  const nav = win ? win.navigator : null;
  return !!nav && /Mac|iPhone|iPad/.test(nav.platform || nav.userAgent || '');
}

/** How a shortcut is written: "Ctrl+S" ("Cmd+S" on a Mac), "Shift+F", "/", "P"; alternatives with " or ". */
export function keyLabel(k: KeySpec | undefined, mac = false): string {
  if (!k) return '';
  const one = (c: KeyCombo): string => {
    const key = c.key === ' ' ? 'Space' : c.key.length === 1 ? c.key.toUpperCase() : c.key;
    return (c.mod ? (mac ? 'Cmd+' : 'Ctrl+') : '') + (c.shift ? 'Shift+' : '') + key;
  };
  return one(k.combos[0]);
}

/** Does a key press match a shortcut? (Alt never does; letters with Ctrl/Cmd match either case, Shift is checked when the combination says.) */
export function matchesKey(k: KeySpec, e: { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }): boolean {
  if (e.altKey) return false;
  const mod = e.ctrlKey || e.metaKey;
  return k.combos.some((c) => {
    if (!!c.mod !== mod) return false;
    if (c.shift !== undefined && c.shift !== e.shiftKey) return false;
    return c.mod ? e.key.toLowerCase() === c.key.toLowerCase() : e.key === c.key;
  });
}

const on = (title?: string): CommandState => ({ enabled: true, title });
const off = (reason: string): CommandState => ({ enabled: false, reason });

/** The commands of the application (examples included), in menu order. */
export function buildCommands(): Command[] {
  const needModel = (app: App, title?: string): CommandState => (app.mdoc ? on(title) : off(NO_MODEL));
  const noDevices = (app: App): boolean => !!app.session && !!app.session.model && !app.session.model.devices.length;
  const needDiagram = (app: App, title?: string): CommandState => (app.session ? on(title) : off(NO_MODEL));
  /** A workspace that works on devices: a model with none has nothing to analyze or simulate. */
  const needDevices = (app: App, title?: string): CommandState => (noDevices(app) ? off(NO_DEVICES) : needDiagram(app, title));
  // several objects selected together (Shift/Ctrl+click, a selection rectangle): a command for "the selection" needs one
  const several = (app: App): CommandState | null => {
    const n = app.session ? app.session.state.multi.length : 0;
    return n ? off(`Select one object: ${n} are selected`) : null;
  };
  const list: Command[] = [
    // ---------------------------------------------------------------- File
    { id: 'file.new', label: 'New model', group: 'File', keywords: 'create empty', state: () => on('Start a new, empty model'), run: (app) => void app.requestNew() },
    { id: 'file.open', label: 'Open model…', group: 'File', keywords: 'load yaml file', state: () => on('Open a model from a YAML file on this computer (nothing is uploaded)'), run: (app) => void app.requestOpen() },
    {
      id: 'file.save',
      label: 'Save model',
      group: 'File',
      keys: { combos: [{ key: 's', mod: true, shift: false }], whileTyping: true },
      keywords: 'write',
      state: (app) => {
        const d = app.mdoc;
        if (!d) return off(NO_MODEL);
        if (app.isViewOnly()) return off(app.editLock());
        const name = app.linkedFileName;
        return name ? on(`Save the model to “${name}” (Ctrl+S)${d.dirty ? '; it has unsaved changes' : ''}`) : off('Not available: this model is not linked to a file. Use Save model as… to write it.');
      },
      run: (app) => void app.save(),
      // Ctrl+S on a model that isn't linked to a file: Save model as…
      keyFallback: (app) => {
        if (!app.mdoc) return false;
        void app.save();
        return true;
      },
    },
    {
      id: 'file.saveAs',
      label: 'Save model as…',
      group: 'File',
      keys: { combos: [{ key: 's', mod: true, shift: true }], whileTyping: true },
      keywords: 'download copy',
      state: (app) =>
        app.isViewOnly() ? off(app.editLock()) : needModel(
          app,
          app.fileAccess.saveFile
            ? 'Choose a file name and location, and save the model there as a YAML file; Save model then updates that file (Ctrl+Shift+S)'
            : 'Download a copy of the model as a YAML file: this browser can’t save to a file you choose (Ctrl+Shift+S)',
        ),
      run: (app) => void app.saveModelAs(),
    },
    {
      id: 'file.copylink',
      label: 'Copy link to this model',
      group: 'File',
      keywords: 'share url address open by link bookmark',
      state: (app) => needModel(app, 'Copy a link that opens this model, as it is now, in NetAtlas: the whole model is inside the link'),
      run: (app) => void app.copyModelLink(),
    },
    {
      id: 'file.copyviewlink',
      label: 'Copy view-only link',
      group: 'File',
      keywords: 'share url address read only viewer present',
      state: (app) => needModel(app, 'Copy a link that opens this model, as it is now, for viewing only (a convenience: anyone can remove “mode=view” from the address); the whole model is inside the link'),
      run: (app) => void app.copyModelLink(true),
    },
    {
      id: 'file.allowedit',
      label: 'Allow editing',
      group: 'File',
      keywords: 'view only read only unlock edit',
      state: (app) => (app.isViewOnly() ? on('Leave view-only mode: this model can be edited again') : off('Only while the model is view only (opened from a view-only link)')),
      run: (app) => app.setViewOnly(false),
    },
    {
      id: 'file.compare',
      label: 'Compare with model…',
      group: 'File',
      keywords: 'diff difference changes review versions before after yaml',
      state: (app) => needDiagram(app, 'Choose another model file on this computer and list how it differs from the open model, and what that changes; the file is only read'),
      run: (app) => app.compareWithModel(),
    },
    { id: 'file.close', label: 'Close model', group: 'File', state: (app) => needModel(app, 'Close the current model and return to the start screen'), run: (app) => void app.closeModelDialog() },
    // -------------------------------------------------------------- Export
    { id: 'export.png', label: 'Export view as PNG', menuLabel: 'Export view as PNG…', group: 'Export', keywords: 'picture image save', state: (app) => needDiagram(app, app.session ? `Save the ${app.session.state.view} view as a PNG image` : ''), run: (app) => void app.exportView('png') },
    { id: 'export.svg', label: 'Export view as SVG', menuLabel: 'Export view as SVG…', group: 'Export', keywords: 'picture vector drawing save', state: (app) => needDiagram(app, app.session ? `Save the ${app.session.state.view} view as an SVG file` : ''), run: (app) => void app.exportView('svg') },
    { id: 'export.drawio', label: 'Export as draw.io', menuLabel: 'Export as draw.io…', group: 'Export', keywords: 'diagrams.net drawio mxgraph confluence jira editable drawing save', state: (app) => needDiagram(app, 'Save the whole model as a draw.io file (diagrams.net): a Physical and a Logical page you can edit there'), run: (app) => void app.exportDrawio() },
    { id: 'export.report', label: 'Export design report (HTML)', menuLabel: 'HTML…', group: 'Export', keywords: 'document review html print architecture summary inventory addressing', state: (app) => needDiagram(app, 'Save a design report: one HTML file to read or print, with the diagrams, devices, addressing, routing, services, security, resilience and findings'), run: (app) => void app.exportDocument('report') },
    { id: 'export.report.pdf', label: 'Export design report (PDF)', menuLabel: 'PDF…', group: 'Export', keywords: 'document review pdf a4 print architecture summary inventory addressing', state: (app) => needDiagram(app, 'Save the design report as one PDF file (A4), with the same content as the HTML report'), run: (app) => void app.exportDocument('report.pdf') },
    { id: 'export.cableplan', label: 'Export cable and port plan (HTML)', menuLabel: 'HTML…', group: 'Export', keywords: 'cabling patch ports installation build sheet rack bill of materials test plan html print', state: (app) => needDiagram(app, 'Save the cable and port plan: one HTML file with every cable and port, build sheets, a bill of materials and a test plan'), run: (app) => void app.exportDocument('cableplan') },
    { id: 'export.cableplan.pdf', label: 'Export cable and port plan (PDF)', menuLabel: 'PDF…', group: 'Export', keywords: 'cabling patch ports installation build sheet rack bill of materials test plan pdf a4 print', state: (app) => needDiagram(app, 'Save the cable and port plan as one PDF file (A4), with the same content as the HTML plan'), run: (app) => void app.exportDocument('cableplan.pdf') },
    { id: 'export.cables.csv', label: 'Export cable list (CSV)', menuLabel: 'Cable list (CSV)…', group: 'Export', keywords: 'cabling spreadsheet labels csv', state: (app) => needDiagram(app, 'Save every cable with both ends as a CSV table (one row per cable)'), run: (app) => void app.exportDocument('cables') },
    { id: 'export.ports.csv', label: 'Export port list (CSV)', menuLabel: 'Port list (CSV)…', group: 'Export', keywords: 'interfaces spreadsheet free ports csv', state: (app) => needDiagram(app, 'Save every port, cabled or free, as a CSV table (one row per port)'), run: (app) => void app.exportDocument('ports') },
    {
      id: 'export.device-config',
      label: 'Export device configuration (YAML)',
      menuLabel: 'Device configuration (YAML)…',
      group: 'Export',
      keywords: 'device configuration settings yaml config file export selected device',
      state: (app) => {
        if (!app.session) return off(NO_MODEL);
        const d = app.configTarget();
        const no = app.configRefusal(d);
        if (no) return off(no);
        return d ? on(`Save ${d}’s configuration as a standalone YAML file (what it leaves out is listed first)`) : off('Select a device first');
      },
      run: (app) => { const d = app.configTarget(); if (d) void app.exportDeviceConfig(d); },
    },
    // ---------------------------------------------------------------- Find
    {
      id: 'find.diagram',
      label: 'Find in diagram…',
      group: 'Find',
      keys: { combos: [{ key: '/' }] },
      keywords: 'search',
      state: (app) => needDiagram(app, 'Find a device, interface, network, relation … in the diagram by id, label, address or protocol, and select it (/)'),
      run: (app) => void app.openFind(),
    },
    {
      id: 'find.outline',
      label: 'Filter object list…',
      group: 'Find',
      keywords: 'outline search',
      state: (app) => needModel(app, 'Filter the object list (model outline) at the left: show only the entries whose name or id contains a text. The diagram is not changed.'),
      run: (app) => void app.openOutlineFilter(),
    },
    {
      id: 'palette.open',
      label: 'Command palette…',
      group: 'Find',
      keys: { combos: [{ key: 'k', mod: true }], whileTyping: true },
      keywords: 'commands actions run go to',
      state: () => on('Search every action and every object of the model, and run or select it (Ctrl+K)'),
      run: (app) => void app.openPalette(),
    },
    // ------------------------------------------------------------- Analyze
    {
      id: 'analyze.open',
      label: 'Open Analyze',
      group: 'Analyze',
      mode: true,
      keys: { combos: [{ key: 'A', shift: true }] },
      keywords: 'analyze on off what if turn off outage impact failure weak spots single points of failure what breaks addressing overview',
      state: (app) => needDevices(app, 'Turn devices and cables off and see what breaks; the weak spots; the addressing (Shift+A)'),
      run: (app) => app.openAnalyze(),
    },
    {
      id: 'analyze.toggle',
      label: 'Turn selection off or on',
      menuLabel: 'Turn selection off',
      group: 'Analyze',
      keys: { combos: [{ key: ' ', shift: false }] },
      keyFallback: () => true,
      keywords: 'switch what if off on outage fail device cable interconnect power line signal bus space',
      state: (app) => {
        if (!app.session) return off(NO_MODEL);
        if (app.workspace() !== 'analyze' || app.analyzeTask() !== 'analyze') return off('Open Analyze first (Shift+A), then select a device, a cable or an interconnect');
        return several(app) || (app.selectionSwitchable() ? on('Turn the selected device, cable or interconnect off, or back on: a what-if only, the model is not changed (Space)') : off('Select a device, a cable or an interconnect'));
      },
      run: (app) => void app.toggleSelectionOff(),
    },
    {
      id: 'analyze.all-on',
      label: 'Turn all back on',
      group: 'Analyze',
      keys: { combos: [{ key: ' ', shift: true }] },
      keyFallback: () => true,
      keywords: 'reset what if off on restore everything',
      state: (app) => (app.workspace() === 'analyze' && app.offRefs().length ? on('Turn everything that is off back on (Shift+Space)') : off(app.session ? 'Nothing is off' : NO_MODEL)),
      run: (app) => void app.turnAllOn(),
    },
    {
      id: 'analyze.weak',
      label: 'Weak spots',
      group: 'Analyze',
      mode: true,
      keywords: 'spof single points of failure redundancy partition resilience n-1',
      state: (app) => needDevices(app, 'The devices, cables and other lines whose loss alone cuts something off, most first, each with a Turn off'),
      run: (app) => app.openWeakSpots(),
    },
    {
      id: 'trace.open',
      label: 'Trace path',
      menuLabel: 'Trace path…',
      group: 'Analyze',
      mode: true,
      keys: { combos: [{ key: 't' }] },
      keywords: 'trace path route forwarding hops traceroute reachability ecmp return diagnose communicate application service policy listener mtu',
      state: (app) => needDiagram(app, 'Can a source communicate with a destination and use its application or service: the answer, what is established, what blocks it, its paths and evidence (T)'),
      run: (app) => app.openTrace(),
    },
    {
      id: 'analyze.diagnose',
      label: 'Diagnose selected communication',
      group: 'Analyze',
      mode: true,
      keys: { combos: [{ key: 'D', shift: true }] },
      keywords: 'diagnosis why blocked explain evidence troubleshoot reachability cause selection trace path',
      state: (app) => several(app) || needDevices(app, 'The communication of the selection, checked at once in the path trace: a device (its one client application to its peer), an interface, or a relation between its ends (Shift+D)'),
      run: (app) => app.diagnoseSelection(),
    },
    {
      id: 'trace.copy',
      label: 'Copy communication result as text',
      group: 'Analyze',
      mode: true,
      keywords: 'path trace hop list clipboard diagnosis',
      state: (app) => (app.currentTrace() ? on('Copy the communication result (the answer, its evidence and the hops) as plain text') : off('No communication is checked')),
      run: (app) => void app.copyTrace(),
    },
    {
      id: 'trace.exit',
      label: 'Clear path trace',
      group: 'Analyze',
      mode: true,
      keywords: 'leave end clear remove path exit trace',
      state: (app) => (app.currentTrace() ? on('Remove the communication result and its path from the diagram (Esc in the diagram)') : off('No path is traced')),
      run: (app) => app.exitTrace(),
    },
    {
      id: 'analyze.addressing',
      label: 'Addressing',
      group: 'Analyze',
      mode: true,
      keys: { combos: [{ key: 'i' }] },
      keywords: 'ip addresses networks prefixes subnets ipam free vrf conflicts duplicates overlaps allocation overview',
      state: (app) => needDevices(app, 'The networks of each VRF and their allocation; conflicts, legitimate reuse, overlaps and addresses outside the declared networks (I)'),
      run: (app) => void app.openAddressing(),
    },
    {
      id: 'focus.window',
      label: 'Focus…',
      group: 'Analyze',
      mode: true,
      keys: { combos: [{ key: 'F', shift: true }] },
      keywords: 'focus on selection neighbourhood neighborhood hops isolate window',
      state: (app) => {
        const s = app.session;
        if (!s) return off(NO_MODEL);
        const sel = s.state.multi.length ? null : s.state.selected;
        return on(sel && app.canFocus(sel) ? `A view aid of the diagram, in every workspace: show only ${app.refName(sel)} and what is within 1–3 hops of it, or what it takes part in; with a selection it focuses at once (Shift+F)` : 'A view aid of the diagram, in every workspace: show only an object and its neighbourhood, or what it takes part in — select one, then Focus (Shift+F)');
      },
      run: (app) => app.openFocusWindow(!(app.session && app.session.state.multi.length)),
    },
    {
      id: 'focus.enter',
      label: 'Focus on selection',
      group: 'Analyze',
      mode: true,
      keywords: 'neighbourhood neighborhood hops isolate',
      state: (app) => {
        const s = app.session;
        if (!s) return off(NO_MODEL);
        const sel = s.state.selected;
        if (several(app)) return several(app) as CommandState;
        if (!sel) return off('Select an object first: its neighbourhood is shown');
        if (!app.canFocus(sel)) return off('The selection has no device to start from');
        const f = s.state.focus;
        if (f && f.ref === sel) return off('Focus mode already shows the selection');
        return on(`Show only ${app.refName(sel)} and what is within ${f ? f.hops : 1} hop${f && f.hops > 1 ? 's' : ''} of it`);
      },
      run: (app) => app.enterFocus(),
    },
    {
      id: 'doc.open',
      label: 'Open documentation link of selection',
      group: 'View',
      keywords: 'doc documentation hyperlink url link open datasheet runbook wiki manual',
      state: (app) => {
        const s = app.session;
        if (!s) return off(NO_MODEL);
        const sel = s.state.selected;
        if (several(app)) return several(app) as CommandState;
        if (!sel) return off('Select an object with a documentation link first');
        const hrefs = docsOf(s.model, sel);
        if (hrefs.length > 1) return on(`Choose one of the ${hrefs.length} documentation links of ${app.refName(sel)}`);
        return hrefs.length ? on(`Open ${hrefs[0]} in a new tab`) : off(`${app.refName(sel)} has no documentation link`);
      },
      run: (app) => {
        const s = app.session;
        if (s && s.state.selected) app.openDocsOf(s.state.selected);
      },
    },
    {
      id: 'view.device',
      label: 'Device view…',
      group: 'View',
      keys: { combos: [{ key: 'v' }] },
      keywords: 'device details neighbours neighbors connections cables relations ports addresses popup pop-up single one device centre center',
      state: (app) => {
        const s = app.session;
        if (!s) return off(NO_MODEL);
        if (several(app)) return several(app) as CommandState;
        const id = app.deviceViewTarget();
        if (!id) return off('Select a device first: the Device view shows it with its connections');
        return on(`Show ${app.refName('device:' + id)} with its connections and their addresses, in a pop-up (V)`);
      },
      run: (app) => app.openDeviceView(),
    },
    {
      id: 'focus.more',
      label: 'Focus: one hop more',
      group: 'Analyze',
      mode: true,
      keywords: 'neighbourhood neighborhood hops wider',
      state: (app) => {
        const f = app.session ? app.session.state.focus : null;
        if (!f) return off('Focus mode is off');
        if (f.context) return off('A contextual focus shows what the object takes part in: it has no hops');
        return f.hops >= FOCUS_MAX_HOPS ? off(`Focus mode shows ${FOCUS_MAX_HOPS} hops at most`) : on(`Show ${f.hops + 1} hops around the focused object`);
      },
      run: (app) => app.changeFocusHops(1),
    },
    {
      id: 'focus.fewer',
      label: 'Focus: one hop fewer',
      group: 'Analyze',
      mode: true,
      keywords: 'neighbourhood neighborhood hops narrower',
      state: (app) => {
        const f = app.session ? app.session.state.focus : null;
        if (!f) return off('Focus mode is off');
        if (f.context) return off('A contextual focus shows what the object takes part in: it has no hops');
        return f.hops <= FOCUS_MIN_HOPS ? off(`Focus mode shows ${FOCUS_MIN_HOPS} hop at least`) : on(`Show ${f.hops - 1} hop${f.hops - 1 > 1 ? 's' : ''} around the focused object`);
      },
      run: (app) => app.changeFocusHops(-1),
    },
    {
      id: 'focus.exit',
      label: 'Exit focus',
      group: 'Analyze',
      mode: true,
      keywords: 'leave end complete diagram',
      state: (app) => (app.session && app.session.state.focus ? on('Show the complete diagram again (Esc)') : off('Focus mode is off')),
      run: (app) => app.exitFocus(),
    },
    // ---------------------------------------------------------- tool windows
    {
      id: 'window.focus',
      label: 'Move the focus to the next region',
      group: 'Window',
      keys: { combos: [{ key: 'F6', shift: false }], whileTyping: true },
      keywords: 'region panel switch focus keyboard f6 left right bottom diagram tool window',
      state: () => on('Move the keyboard focus to the next region: the left panel, the diagram, the right panel, the simulation panel, a tool window (F6; Shift+F6 back)'),
      run: (app) => app.focusRegion(1),
    },
    {
      id: 'window.focusBack',
      label: 'Move the focus to the previous region',
      group: 'Window',
      keys: { combos: [{ key: 'F6', shift: true }], whileTyping: true },
      keywords: 'region panel switch focus keyboard shift f6 back',
      state: () => on('Move the keyboard focus to the previous region (Shift+F6)'),
      run: (app) => app.focusRegion(-1),
    },
    {
      id: 'window.close',
      label: 'Close the tool window',
      group: 'Window',
      keywords: 'tool window close dismiss',
      state: (app) => (app.toolWindowOpen() ? on('Close the open tool window (Esc inside it)') : off('No tool window is open')),
      run: (app) => app.closeToolWindow(),
    },
    // ------------------------------------------------------------ Simulate
    {
      id: 'sim.start',
      label: 'Start simulation…',
      group: 'Simulate',
      mode: true,
      keywords: 'start protocol simulation ospf bgp arp hello packets messages simulate window layer 2',
      // the same three states in the menu and the palette: no model; a model, nothing running; a simulation running
      state: (app) => (!app.hasModel() ? off('Open or create a model first') : noDevices(app) ? off(NO_DEVICES) : app.experimentRunning() ? off('An experiment is running: stop it first (Experiments → Stop)') : app.simulationOn() ? off('A simulation is already running') : on('Choose the protocols and start the protocol simulation: a freshly booted network, its messages as labelled dots')),
      run: (app) => void app.openStartDialog(),
    },
    {
      id: 'edit.keep-auto',
      label: 'Keep all automatic connections as relations…',
      menuLabel: 'Keep all automatic connections…',
      group: 'Edit',
      edits: true,
      keywords: 'automatic implied connections settings services syslog ntp radius snmp dns relation write materialize',
      state: (app) => {
        if (!app.session) return off(NO_MODEL);
        const n = app.auto.count();
        return n ? on(`Writes ${n === 1 ? 'the connection' : `the ${n} connections`} that settings and services imply into the file as relations, after a preview (one undo step)`) : off('No automatic connections: settings and services imply none, or relations cover them');
      },
      run: (app) => void app.auto.keepAll(),
    },
    {
      id: 'edit.bulk-ports',
      label: 'Edit several ports…',
      group: 'Edit',
      keywords: 'bulk edit ports interfaces vlan many several access trunk native add remove batch enable disable shutdown profile',
      state: (app) => {
        if (!app.session) return off('Open or create a model first');
        if (app.editLock()) return off(app.editLock());
        return app.bulkTarget() ? on('Choose ports of the selected device and change their VLANs, state or profile at once: previewed, one undo step') : off('Select a device with ports');
      },
      run: (app) => void app.openBulkPorts(),
    },
    {
      id: 'edit.profiles',
      label: 'Configuration profiles…',
      menuLabel: 'Profiles…',
      group: 'Edit',
      keywords: 'configuration profiles device port profile settings hardening starter template apply duplicate used by',
      state: (app) => {
        if (!app.session) return off('Open or create a model first');
        return on('The model’s device profiles and port profiles: add, edit, duplicate, apply to devices or ports with a preview');
      },
      run: (app) => void app.openProfiles(),
    },
    {
      id: 'edit.coverage',
      label: 'Configuration coverage…',
      menuLabel: 'Coverage…',
      group: 'Edit',
      keywords: 'configuration coverage not stated gaps devices categories settings missing filter groups nothing',
      state: (app) => (app.session ? on('Devices × categories: how much of each device’s configuration the model states') : off('Open or create a model first')),
      run: (app) => void app.openProfiles('coverage'),
    },
    {
      id: 'edit.compare',
      label: 'Compare device configurations…',
      menuLabel: 'Compare devices…',
      group: 'Edit',
      keywords: 'compare configuration two devices differences settings side by side diff',
      state: (app) => (app.session ? on('Two devices’ effective settings side by side, with where each value comes from') : off('Open or create a model first')),
      run: (app) => void app.openProfiles('compare'),
    },
    {
      id: 'edit.roles',
      label: 'Roles and users…',
      menuLabel: 'Roles and users…',
      group: 'Edit',
      keywords: 'roles users permissions local users admin operator auditor read-only secret reference password matrix custom role',
      state: (app) => (app.session ? on('The role permission matrix, custom roles and each device’s local users (secrets only as references)') : off('Open or create a model first')),
      run: (app) => void app.openProfiles('roles'),
    },
    {
      id: 'find.browse',
      label: 'Applications, VLANs and VRFs…',
      group: 'Find',
      keywords: 'browse navigate application app vlan vrf list focus context large model',
      state: (app) => needDiagram(app, 'A window listing every application, VLAN and VRF, each with Focus on the devices it involves'),
      run: (app) => app.openBrowse(),
    },
    {
      id: 'view.collapse',
      label: 'Collapse group',
      group: 'Find',
      keywords: 'collapse group site room rack box fold hide members summarize large model',
      state: (app) => {
        const g = app.collapseTarget();
        if (!app.session) return off('Open or create a model first');
        if (g === null) return off('Select a group, or a device in one');
        return app.session.state.collapsed.has(g) ? off('This group is drawn as one box already') : on('Draw the group as one box; its connections out of it go to the box (display only)');
      },
      run: (app) => app.setGroupCollapsed(app.collapseTarget(), true),
    },
    {
      id: 'view.expand',
      label: 'Expand group',
      group: 'Find',
      keywords: 'expand group uncollapse unfold show members',
      state: (app) => {
        const g = app.collapseTarget();
        if (!app.session) return off('Open or create a model first');
        return g !== null && app.session.state.collapsed.has(g) ? on('Draw the group’s devices again') : off('Select a collapsed group');
      },
      run: (app) => app.setGroupCollapsed(app.collapseTarget(), false),
    },
    {
      id: 'view.expand-all',
      label: 'Expand all groups',
      group: 'Find',
      keywords: 'expand all groups uncollapse unfold',
      state: (app) => (app.session && app.session.state.collapsed.size ? on('Draw every collapsed group’s devices again') : off('No group is collapsed')),
      run: (app) => app.expandAllGroups(),
    },
    {
      id: 'view.saved',
      label: 'Saved views…',
      group: 'Find',
      keywords: 'view saved save named viewport focus filters bookmark layout display',
      state: (app) => needDiagram(app, 'A window with the model’s saved views: open one, or save the diagram, focus, filters and zoom on screen as one'),
      run: (app) => app.openSavedViews(),
    },
    {
      id: 'sim.experiments',
      label: 'Experiments…',
      group: 'Simulate',
      mode: true,
      keywords: 'experiment repeatable scenario run actions observations compare baseline failure test sequence',
      state: (app) => (app.workspace() === 'experiments' ? off('Experiments is open') : needDevices(app, 'The Experiments workspace: build an experiment’s actions and observations, run it from its defined start, inspect and compare the results (nothing runs until Run)')),
      run: (app) => void app.enterExperiments(),
    },
    {
      id: 'ws.exit',
      label: 'Exit workspace',
      menuLabel: 'Exit workspace',
      group: 'Simulate',
      mode: true,
      keywords: 'exit leave close experiments analyze workspace back to editing',
      state: (app) => (app.workspace() === 'experiments' || app.workspace() === 'analyze' ? on(app.workspace() === 'experiments' ? 'Back to editing: Exit Experiments' : 'Back from Analyze') : off('No Experiments or Analyze workspace is open')),
      run: (app) => void app.exitWorkspace(),
    },
    {
      id: 'sim.exit',
      label: 'Exit simulation',
      group: 'Simulate',
      mode: true,
      keywords: 'simulation leave end normal edit',
      state: (app) => (app.simulationOn() ? on('End the simulation: the model’s own state, and editing again (Esc)') : off('No simulation is on')),
      run: (app) => app.exitSimulation(),
    },
    {
      id: 'protocol.enable',
      edits: true,
      label: 'Enable a protocol on the selected device…',
      group: 'Edit',
      keywords: 'routing service bgp ospf isis vrrp hsrp bfd static router id as number',
      state: (app) => {
        const why = app.protocolTargetBlocked();
        return why ? off(why) : on('Open the selected device’s Protocols section, at the list of protocols to enable');
      },
      run: (app) => app.openEnableProtocol(),
    },
    {
      id: 'helper.mac',
      edits: true,
      label: 'Generate a MAC address for the selected interface',
      group: 'Edit',
      keywords: 'mac address random locally administered',
      state: (app) => {
        const why = app.interfaceHelperBlocked('mac');
        return why ? off(why) : on('A random, locally administered unicast MAC address that no interface has, in the model’s style (one undo step)');
      },
      run: (app) => app.applyInterfaceHelper('mac'),
    },
    {
      id: 'helper.mtu',
      edits: true,
      label: 'Set the MTU of the selected interface to 1500',
      group: 'Edit',
      keywords: 'mtu ethernet standard 1500',
      state: (app) => {
        const why = app.interfaceHelperBlocked('mtu');
        return why ? off(why) : on('The standard Ethernet MTU (one undo step)');
      },
      run: (app) => app.applyInterfaceHelper('mtu'),
    },
    // ---------------------------------------------------------------- Help
    { id: 'help.start', label: 'Getting started', group: 'Help', keywords: 'first steps begin introduction tutorial', state: () => on('The first chapter of the manual: your first network, step by step'), run: (app) => void app.openHelp('manual', 'first-network') },
    { id: 'help.keys', label: 'Keyboard shortcuts', group: 'Help', keywords: 'keys hotkeys mouse pointer cheat sheet', state: () => on('Every key and mouse action, in the manual'), run: (app) => void app.openHelp('manual', 'keys') },
    {
      id: 'help.workspace',
      label: 'Help for this workspace',
      group: 'Help',
      keywords: 'manual chapter analyze experiments simulation context',
      state: (app) => (app.workspaceHelpTopic() ? on('Open the manual at the chapter of the workspace you are in') : off('Open Analyze, Experiments or a simulation first')),
      run: (app) => {
        const t = app.workspaceHelpTopic();
        if (t) void app.openHelp('manual', t);
      },
    },
    { id: 'help.manual', label: 'User Manual', group: 'Help', keywords: 'guide documentation', state: () => on('A short guide to NetAtlas’s basic tasks, with pictures'), run: (app) => void app.openHelp('manual') },
    { id: 'help.about', label: 'About NetAtlas', group: 'Help', keywords: 'version format offline privacy', state: () => on('The version, the model format and what stays on this computer'), run: (app) => void app.openHelp('about') },
    { id: 'help.license', label: 'License', group: 'Help', keywords: 'apache', state: () => on('The license NetAtlas is distributed under (Apache License, Version 2.0)'), run: (app) => void app.openHelp('license') },
    // ---------------------------------------------------------------- Edit
    {
      id: 'edit.undo',
      label: 'Undo',
      group: 'Edit',
      keys: { combos: [{ key: 'z', mod: true, shift: false }] },
      state: (app) => {
        const v = app.onOffSteps().undo;
        if (v) return on(`Undo: ${v} (Ctrl+Z)`);
        const u = app.mdoc ? app.mdoc.canUndo() : '';
        if (u && app.mdoc && app.mdoc.undoLocked()) return off(`Editing is paused during the simulation: “${u}” can be undone after it`);
        return u ? on(`Undo: ${u} (Ctrl+Z)`) : off(app.mdoc ? 'Nothing to undo' : NO_MODEL);
      },
      run: (app) => app.undo(),
    },
    {
      id: 'edit.redo',
      label: 'Redo',
      group: 'Edit',
      keys: { combos: [{ key: 'y', mod: true }, { key: 'z', mod: true, shift: true }] },
      state: (app) => {
        const v = app.onOffSteps().redo;
        if (v) return on(`Redo: ${v} (Ctrl+Y)`);
        const r = app.mdoc ? app.mdoc.canRedo() : '';
        if (r && app.mdoc && app.mdoc.undoLocked(true)) return off(`Editing is paused during the simulation: “${r}” can be redone after it`);
        return r ? on(`Redo: ${r} (Ctrl+Y)`) : off(app.mdoc ? 'Nothing to redo' : NO_MODEL);
      },
      run: (app) => app.redo(),
    },
    {
      id: 'edit.connect',
      edits: true,
      label: 'Connect the selected object',
      group: 'Edit',
      keys: { combos: [{ key: 'c' }] },
      keywords: 'link relation cable new',
      state: (app) => {
        const s = app.session;
        if (!s) return off(NO_MODEL);
        if (app.workspace() !== 'edit') return off('The model is edited in the Edit workspace: exit this one first');
        const sel = s.state.selected;
        if (several(app)) return several(app) as CommandState;
        return sel && /^(device|iface):/.test(sel) ? on('Start a new link or relation from the selected device or interface (C)') : off('Select a device or an interface first');
      },
      run: (app) => app.connectFromSelection(),
    },
    // ---------------------------------------------------------------- View
    ...(['physical', 'logical'] as const).map(
      (v): Command => ({
        id: 'view.' + v,
        label: v === 'physical' ? 'Physical view' : 'Logical view',
        group: 'View',
        keys: { combos: [{ key: v === 'physical' ? 'p' : 'l' }, { key: v === 'physical' ? '1' : '2' }] },
        keywords: v === 'physical' ? 'cables ports layer 1 2' : 'relations protocols tunnels networks layer 3',
        state: (app) => (!app.session ? off(NO_MODEL) : app.session.state.view === v ? off(`The ${v} view is shown`) : on(`Show the ${v} view (${v === 'physical' ? 'P' : 'L'})`)),
        run: (app) => app.setView(v),
      }),
    ),
    ...STRATEGIES.map(
      (st): Command => ({
        id: 'arrange.' + st,
        edits: true,
        label: 'Auto-arrange: ' + STRATEGY_LABEL[st],
        group: 'Auto-arrange',
        keys: st === 'default' ? { combos: [{ key: 'a' }] } : undefined,
        keywords: STRATEGY_KEYWORDS[st],
        state: (app) => {
          const why = app.arrangeBlocked(st);
          return why ? off(why) : on(`Arrange the view on screen: ${STRATEGY_LABEL[st]} — ${STRATEGY_HINT[st]}`);
        },
        run: (app) => void app.arrangeCurrentView(st),
      }),
    ),
    // ------------------------------------------------------------- Filters
    ...(
      [
        ['opt-labels', 'Labels', 'Cable, relation and address labels', false],
        ['opt-groups', 'Groups / Locations', 'The frames of groups and locations', false],
        ['opt-networks', 'Networks', 'Network nodes and their membership lines', true],
        ['opt-routes', 'Routes', 'Route tables and next-hop lines', true],
        ['opt-auto', 'Automatic connections', 'Connections from settings and services', true],

      ] as Array<[string, string, string, boolean]>
    ).map(
      ([el, name, what, logical]): Command => ({
        id: 'filter.' + el.replace(/^opt-/, ''),
        label: `Show ${name}`,
        group: 'Filters',
        keywords: 'filter hide toggle ' + what.toLowerCase(),
        state: (app) => {
          if (!app.session) return off(NO_MODEL);
          if (logical && app.session.state.view !== 'logical') return off(`${name} is a filter of the logical view`);
          const checked = app.optionChecked(el);
          return { enabled: true, checked, title: `${what}: ${checked ? 'shown — switch off' : 'hidden — switch on'}` };
        },
        run: (app) => app.toggleOption(el),
      }),
    ),
    {
      id: 'filter.devices',
      label: 'Choose devices…',
      group: 'Filters',
      keywords: 'filter subset devices select',
      state: (app) => needDiagram(app, 'Choose the devices the diagram shows'),
      run: (app) => app.openDevicesFilter(),
    },
    {
      id: 'filter.types',
      label: 'Choose device types…',
      group: 'Filters',
      keywords: 'filter device types endpoints servers switches routers hide',
      state: (app) => needDiagram(app, 'Choose the device types the diagram shows'),
      run: (app) => app.openTypesFilter(),
    },
    // ---------------------------------------------------------------- Zoom
    { id: 'zoom.in', label: 'Zoom in', group: 'Zoom', keys: { combos: [{ key: '+' }, { key: '=' }] }, state: (app) => needDiagram(app, 'Zoom in (+)'), run: (app) => app.zoomBy(1.25) },
    { id: 'zoom.out', label: 'Zoom out', group: 'Zoom', keys: { combos: [{ key: '-' }] }, state: (app) => needDiagram(app, 'Zoom out (−)'), run: (app) => app.zoomBy(0.8) },
    { id: 'zoom.fit', label: 'Fit to screen', group: 'Zoom', keys: { combos: [{ key: '0' }, { key: 'f' }] }, keywords: 'zoom whole all', state: (app) => needDiagram(app, 'Fit to screen (0)'), run: (app) => app.fit() },
    // --------------------------------------------------------------- Panel
    ...(
      [
        ['edit', 'Edit', 'e'],
        ['details', 'Details', ''],
        ['legend', 'Legend', ''],
        ['relations', 'Relations', ''],
        ['problems', 'Problems', ''],
        ['yaml', 'YAML', ''],
      ] as Array<['edit' | 'details' | 'legend' | 'relations' | 'problems' | 'yaml', string, string]>
    ).map(
      ([tab, name, key]): Command => ({
        id: 'panel.' + tab,
        label: `${name} tab`,
        group: 'Panel',
        keys: key ? { combos: [{ key }] } : undefined,
        keywords: tab === 'problems' ? 'errors warnings checks findings' : tab === 'yaml' ? 'source text' : '',
        state: () => on(`Open the ${name} tab of the side panel`),
        run: (app) => app.showTab(tab),
      }),
    ),
    // --------------------------------------------------------------- Theme
    {
      id: 'theme.toggle',
      label: 'Switch theme (light / dark)',
      group: 'Theme',
      keywords: 'dark light colour color mode',
      state: (app) => on(`The theme is ${app.theme.theme === 'dark' ? 'Dark' : 'Light'}: switch to the ${app.theme.theme === 'dark' ? 'light' : 'dark'} theme`),
      run: (app) => app.theme.toggle(),
    },
    // ------------------------------------------------------------- Examples
    // in the order the File menu shows them; the category finds its examples too
    ...exampleGroups().flatMap((g) =>
      g.items.map(
        ({ example: ex, index: n }): Command => ({
          id: 'example.' + n,
          label: 'Open example: ' + ex.name,
          group: 'Example',
          keywords: `${(/^title:\s*(.+)$/m.exec(ex.text) || ['', ''])[1]} ${g.label} sample demo`,
          state: () => on(`Open the example ${ex.name}`),
          run: (app) => void app.requestExample(n),
        }),
      ),
    ),
  ];
  // a command that edits the model is unavailable while editing is paused, and says why
  for (const c of list) {
    if (!c.edits) continue;
    const inner = c.state;
    c.state = (app) => (app.editLock() ? off(app.isViewOnly() ? app.editLock() : 'Editing is paused during the simulation: exit it first (Esc)') : inner(app));
  }
  return list;
}
