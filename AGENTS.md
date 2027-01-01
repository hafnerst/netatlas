# Instructions for AI agents

This file orients AI coding agents (Claude Code, Codex and others) working
on NetAtlas. It adds to the human documentation without replacing it. When
this file and the documentation disagree, the documentation and the
maintainer's current request win: say where they conflict instead of picking
the convenient reading.

Read first, for any task: [CONTRIBUTING.md](CONTRIBUTING.md),
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and
[docs/TESTING.md](docs/TESTING.md). Depending on the task, also read
[docs/FORMAT.md](docs/FORMAT.md), [docs/LIMITATIONS.md](docs/LIMITATIONS.md)
and [docs/REPOSITORY-SETTINGS.md](docs/REPOSITORY-SETTINGS.md).

## The product

NetAtlas is an offline network-architecture workbench. It is one
self-contained HTML file, `dist/netatlas.html`, committed to the repository.
It reads and writes YAML models (`netatlas: 1`), draws a physical and a
logical view, analyzes them and runs a deterministic protocol simulation.
Keep it that way:

* No runtime or application-library dependencies. The only package is the
  TypeScript compiler. No cloud services, telemetry or external assets: the
  page may load nothing.
* Deterministic: results never depend on file order, time or machine. A
  check about a date compares with the model's `as_of`, never with the
  machine's clock, and a document prints only dates the model writes.
* The model format `netatlas: 1` is independent of the application version.
  Change the format only when the task authorizes it, and then update
  validation, the schema, the editor, the examples, the fixtures and
  FORMAT.md together. A removed key or value also goes into `FORMER`
  (`src/yaml/schema.ts`) and FORMAT.md's table of removed keys;
  `test/former.test.mjs` fails if either is missing.
* Describe behaviour at the level that is implemented: static feasibility is
  not runtime success, and unknown or unsupported is not success.

## Authority

The maintainer, **@hafnerst**, reviews, merges, chooses versions and
releases. Agents inspect, plan, implement, test and prepare pull requests.

* Branch from the latest `origin/dev` as `feature/`, `fix/`, `docs/` or
  `chore/<topic>`. Use one branch per task, and never push to `dev` or
  `main`.
* Open the PR into `dev`, fill in the template, request review from
  @hafnerst, then stop. An opened or approved PR is not a merged one.
* No agent approves, merges, enables auto-merge, changes repository settings
  or protections, creates tags, starts the Release workflow, approves the
  `release` environment or publishes a release.
* Ordinary work goes under `## [Unreleased]` in CHANGELOG.md. Never bump the
  version unless asked to prepare a release.
* Push to a branch under review only for requested or necessary changes. A
  push dismisses an existing approval.

## Code map

Layers, each importing only those below it (enforced by
`test/architecture.test.mjs`): `model` → `analysis` → `validation` /
`layout` → `diagram` / `editor` → `ui` → `app`, with `yaml` beside them.
All network logic is in `src/analysis/` (DOM-free). The diagram is rendered
only through `src/ui/dom.ts`, which keeps text as text nodes and filters
attribute names. Other UI code also creates elements directly: never feed
model text to anything but `textContent` or `setAttribute`. The UI never
builds YAML: it calls `ModelDoc` operations (`src/editor/document.ts`). The format's keys are in
`src/yaml/schema.ts`. Reuse the existing definitions (identity, routing,
policy, results, the support catalog) instead of writing parallel ones.

* **The simulation's facade.** The UI reaches the simulation only through
  `analysis/sim/simulation.ts` and the short allowlist `SIM_FACADE` in
  `test/architecture.test.mjs`. `Simulation`'s engine and sub-simulators
  are `private`: a new UI need gets a `Simulation` method, never a widened
  field or bracket access. A `sim/` module that drives the engine (the
  Experiments runner) uses `engineOf` from `sim/internals.ts`. Unit tests
  (.mjs) may still read the fields, because `private` binds only the
  compiler. Definitions that the static analysis shares with the simulation
  live in `analysis/` (`net.ts`, `ports.ts`, `listeners.ts`,
  `relation-profile.ts`), never in `analysis/sim/`.
* **Controllers.** `App` is split into controllers, each with a host
  interface: `SimController`, `AnalyzeController`, `ExperimentsController`
  and `ArrangeController`. New behaviour of the Analyze workspace
  (selection, Back, history, evidence actions) goes in
  `ui/analyze-controller.ts`. Analyze has two tasks, each a module
  registered with AnalyzeController: the one view (`ui/onoff-task.ts`, with
  its Addressing part from `addressing-task.ts`) and the path trace
  (`ui/comm-task.ts`). A task's own logic goes there, not in `app.ts`, and
  the two tasks reach each other only through the host.
* **Render paths stay cheap.** On a render or edit path, call
  `ModelDoc.arrangedWithKnown` / `layoutStatusKnown`, never `arrangedWith`
  / `layoutStatus`: the exact ones compute auto-arrangements.
* **Screen and export share display rules.** A rule that both the screen
  and an export need lives in `diagram/`, not in `App`: e.g.
  `diagram/saved-view.ts` serves `openSavedView` and the draw.io pages. A
  helper it needs from `validation/` moves down to `model/` (as `focusRef`
  did): `diagram` may not import `validation`.
* **Standalone documents are one tree, two writers.** The design report and
  the cable and port plan are built only with the builders of
  `model/doc-tree.ts`. `html-doc.ts` writes the tree as HTML and
  `pdf-doc.ts` as PDF, so the two formats never differ in content.
  `test/snapshots/documents.json` pins the HTML of every public example: a
  change to the tree or a writer keeps it unchanged. Rewrite it
  (`UPDATE_SNAPSHOTS=1`) only for a deliberate HTML change, and check which
  hashes moved; for a deliberate change, also compare the HTML with the
  base's, not only the list of moved hashes.
  An optional node goes in with a conditional spread: a `null` in a
  `body` array writes an empty line and moves every pinned hash. A new
  model key moves the fingerprint, so the report hashes of the examples
  that use it move even when their HTML shows nothing new.
* **Display-only model keys stay out of the fingerprint.** A key that only
  changes what is drawn (such as `show_attrs`) goes into `TOP_SKIP`
  (`model/fingerprint.ts`). Otherwise changing it marks every result
  outdated and moves every report's fingerprint in `documents.json`.
  A new built-in protocol goes into `LATER_PROTOCOLS` for the same reason.
* **The layout input stays stable.** `layoutSignature` is the JSON of
  `LayoutInput`: a key that changes the layout enters it as optional plain
  data, set only when the model writes it (an always-present field
  invalidates every stored layout; a Map serialises as `{}`). A port's edge
  is chosen only by `portSide` in `layout/physical.ts`, through
  `layoutPorts`: pass the same port-side map everywhere, or box sizes and
  drawn ports disagree.
* **One home per derived fact.** Power and signal facts of interconnects
  come from `model/power-signal.ts`; never walk `opaque_transit` again in
  the UI. Draw a device type with `typeGlyph`, never `deviceIcon(typeId)`:
  some glyph names equal type ids (`controller`, `sensor`).
* **What a new thing touches.** A device type: its picker `group`, a
  `tier` if it is equipment-like, `node scripts/capability-matrix.mjs
  --write`, and the type lists in `test/device-types.test.mjs`,
  `test/routes.test.mjs` (`ROUTE_DEVICE_TYPES`) and
  `test/type-filter.test.mjs`, `STARRED` in
  `test/equipment-icons.test.mjs` and the self-test section
  `edit-forms`. A pass-through type with electronics is
  `poweredPassThrough`, or the simulation shows it as passive and it can't be
  powered off. In `test/examples/device-types.yaml` the new device is cabled
  in: one without a cable moves the layout and breaks `ports`, `strategies`
  and the self-test. A changed device count of a public example also breaks
  `drawio-browser`, `report-browser` and the self-test sections `viewer`,
  `focus-mode` and `analyze-view`. A public example: a new last
  entry of `CATALOG_ENTRIES` in `scripts/gen-examples.mjs` with its
  category (the shown order comes from `exampleGroups()`), the list and `INTERNAL_EXAMPLES.length`
  in `test/menu.test.mjs`, the file counts in `test/interfaces.test.mjs`,
  both snapshots (default-arrange, documents), the tables and counts in
  `examples/README.md` and README; write its YAML as the writer does
  (`stringifyYaml(parseYaml(text)) === text`), comments indented like
  their neighbours. A change to a public example can also move the
  DEVICE-CONFIG.md examples and row counts pinned in self-test sections,
  and break a browser test that presses the first matching button: name the
  row it means. A key that names another object or an interface: a row in
  `RULES` (`src/editor/references.ts`), or a rename leaves it behind;
  `test/rename.test.mjs` notices only if an example uses the key. A menu
  entry that moves: the manual's "**Menu → Entry**" paths in `ui/help.ts`
  (`test/help-groups.test.mjs`). A kind of diagram node: its box and its
  name in `applyFar` (`ui/far-view.ts`), or it is an empty box when zoomed
  out. A File-menu entry: the ids, order and count in `test/menu.test.mjs` and
  `src/app/selftest/toolbar.ts`, and the labels in `test/save.test.mjs`;
  the page's ids are unique (`menu.test.mjs`). A consistency check: a case
  in `test/examples/consistency-checks.yaml`, a row in FORMAT.md and an
  entry in `src/analysis/findings.ts` (no test fails without the last); the
  public examples must stay finding-free (`menu.test.mjs`); no test
  notices a missing row in FORMAT.md's table of checks or of simulation
  attributes, so add it by hand; the case
  raises no validation warning (`validate.test`, `interfaces.test`), and a
  new device in it moves `default-arrange.json`. A removed key
  that is only ignored: `severity: 'warn'` in `FORMER`, a "warning,
  ignored" row in FORMAT.md, a case in `former.test.mjs`. A key in
  `SCHEMA.interface` can push an unknown-key message past `KNOWN_LISTED`
  (`validation/reader.ts`): raise it with its comment. A line pattern: CSS, the legend swatch,
  draw.io (`SWATCH_PAINT`, `icPattern`) and a self-test of the SVG's and the
  PDF's dashes.
* **A diagram reaches the PDF through `ui/vector-walk.ts`.** A new SVG
  element kind or effect in the diagram renderer must be added to the
  walker. Otherwise it is left out of the PDF and named in the export's
  "Not in the file" message.
  A part a PDF reader can hide is a `VECTOR_LAYERS` entry
  (`model/vector-picture.ts`), marked by the scene group's class.
* **Layers, in practice.** `analysis/` may not import `validation/`, and
  neither `analysis/` nor `ui/` imports `yaml/`: a helper both sides need
  goes into `model/` (a rule's context, `hostRefOf`); a writer of a
  standalone YAML file lives in `editor/`. A grammar shared by the editor,
  bulk edit, import and export is one pure function in `model/`.
* **More single homes.** A NAT row's inside and outside come only from
  `model/nat-ways.ts`; a server's clients only from
  `analysis/service-clients.ts`; what an unmanaged switch can't have only
  from `model/unmanaged.ts`; whether a port holds settings only from
  `portHoldsSettings` (a type's `settingsClass` alone is wrong, and giving
  a type one turns on every check that tests it for truth: grep
  `settingsClass(`). What a device's Edit form shows is decided in
  `model/form-parts.ts`; a type's own content goes in
  `ui/form-network|security|equipment.ts` through `FormKit`, never as a
  type check in `inspector.ts`. A form part asks `Editor.capsAt` /
  `likeAt`, never `capabilities({type})`. A service that is a type's
  main function but not built in gets its own category through
  `ownCategory` (`model/form-parts.ts`), which keeps it out of the
  Services cards; a service's simulation fields are added in
  `Inspector.serviceSimOwners`, never in its card (the self-test
  `edit-forms` fails on a simulation field elsewhere). A block that is an
  error when empty is removed with its last value (`ModelDoc.pruneGnss`),
  or clearing its fields leaves an error. A service's source interface
  and VRF come only from `model/service-sources.ts`; where a syslog
  message goes only from `syslogTarget` (the entry: a plain host is UDP
  514) and `syslogListener` (the collector), and an entry never follows
  the collector; NTS only from `usesNts` / `offersNts`. Fabric facts:
  VTEP, VNI, route distinguishers and targets in `model/fabric.ts` and
  `model/vrfs.ts`, MLAG in `analysis/mlag.ts`. A form hint that shows a
  derived value calls the export's own function (`vrfSettings`,
  `mlagOf`), never a formula of its own. Compare a relation's protocol
  with `protocolBase`, never by its written name (`ebgp` is `bgp`).
* **The device export** (`analysis/device-config*.ts`, DEVICE-CONFIG.md):
  * A service with its own reader (`custom: true`, or a branch of its own
    in `validation/services.ts` such as `gnss`) is not in `appServices`:
    the export leaves it out silently unless it is written or reported
    by hand.
  * A new setting is `optional: true` unless every device must state it,
    or it enters every export's `not_stated`; its `requires` names a
    toggle. A service parameter that only the simulation reads is
    `simulationOnly` in the registry.
  * A derived fact is a value or a reason in `not_represented` /
    `not_stated`, never a best guess, not even with one candidate. Never
    derive an identifier that other devices compare (a route target) from
    a list position: it holds on one device only.
  * A value the loader refuses is not in the model, so a scope built from
    the model misses it: the export blocks on errors it can't place
    (`unplacedErrors`), and whatever it reads from outside `devices.<id>`
    needs its path in `deviceErrorScopes`.
  * A key whose meaning depends on another key (`integrity` beside a GCM
    cipher is the PRF) gets a rule in DEVICE-CONFIG.md, or a generator
    writes it wrongly. `management.allowed_networks` /
    `snmp.allowed_networks` and an input or control-plane group are both
    conditions: neither opens what the other refuses.
  * Giving meaning to an attribute that was free text changes the export
    of files that already wrote it: compare every example's export before
    and after. A new `ingress` place must not be readable as an interface
    or a zone (`ipsec:<peer>`).
* **Rulesets.** Which traffic a device's rows decide is
  `analysis/policy.ts` (the engine) or `model/ruleset.ts` (the contract),
  never `sim/transport.ts` or the trace. A new filter-group or traffic kind
  goes into `groupApplies` only. A row that can't be decided is
  `undecidedBy: 'not-evaluated'`: passed and marked in the simulation,
  indeterminate statically, never skipped. "No modeled policy on the path"
  (`analysis/communication.ts`) claims enforcement: a ruleset that nothing
  evaluates turns that layer indeterminate. A cell offers only the
  suggestions its column's reference check accepts (`cellSuggestions` in
  `model/rule-suggest.ts`, paired with `refProblems` in
  `test/ruleset-suggest.test.mjs`).
* **Derived results are sorted.** Every list a derived result holds
  (sources, ids) is sorted by value, or interface order leaks into reports
  and tooltips. A comparison treats lists that come from a mapping's key
  order as unordered.
* **Empty keys never match.** An address key (`addressKey`) is `''` for
  none, ANY and invalid alike: exclude `''` before comparing two keys. A
  message shown at every cell of a group bounds the names it lists, or its
  size grows with the square of the group.
* **`ModelDoc.change()` does not nest:** a bulk operation writes inside one
  `change()` with the low-level helpers (`replaceRows`). It is atomic: a
  throw inside it restores the model and records no undo step.

## The interface

* **Themes:** never show a state with `opacity` on an element that holds
  text. Draw the text in a token (`--dim-text`, `--disabled-text`,
  `--muted`) and put any opacity on shapes only. `test/theme.test.mjs`
  measures faded text in both themes.
* **Fit counts boxes.** A new kind of drawn node counts for Fit only when
  its box has a class in `drawnBoxes` (`ui/far-view.ts`). Labels that
  compete for room are placed in id order, never in the file's. A sentence
  that starts with an id goes through `asSentence` (`model/sentence.ts`),
  or the id is shown with a capital.
* **The header is moved, not rebuilt.** `ui/toolbar-fit.ts` moves menus and
  groups into the Arrange, Filters, "⋯" and "☰" overflows as the window
  narrows, so ids and commands stay. A check that clicks a header menu must
  open it through its overflow at small sizes (see `openTop` in
  `src/app/viewport-check.ts`). A new header button can cost a step:
  `test/viewport.test.mjs` pins the filters in the header at 1366 px.
* **A command that replaces the screen** (New, Open, Close) names where the
  focus goes with `App.keepFocus(ids)`, or it falls to `<body>`.
* **The far view** (`ui/far-view.ts`, below 60 % zoom) changes the texts of
  a drawn scene without a redraw. What is placed around texts is placed
  again when it changes (`SimController.placeAgain`, which calls
  `forgetPlaces`), and a check that measures texts keeps `.far-text` apart
  from the hidden ordinary ones.
  The names of one picture share one size (`farSize`): size a new kind of
  box from the same `nameRoom`, never by itself.
* **A field with suggestions** is a `comboBox` (`ui/combo.ts`), never a
  `<datalist>`: Chrome opens that only on a second click and filters it by
  the field's value (`test/suggest-one-click-browser.test.mjs`). Only the
  ruleset grid's cells (`ui/suggest.ts`) and an empty documentation link
  (`ui/doc-links.ts`) have their own list.
* **A press after an edit.** Leaving an edited field redraws the form, and
  the press on the next field is lost with the old one:
  `Inspector.pressAfterEdit` gives it to the new form. A new way to redraw
  on commit goes through it.
* **Hidden regions refuse the focus silently.** In a small window the Edit
  workspace shows one region at a time (`ui/region-tabs.ts`): a path that
  focuses inside the Objects list, the diagram or the Inspector calls
  `RegionTabs.reveal` first. Test such paths by asserting
  `document.activeElement`, not only what is visible.
* A button whose `data-command` changes at runtime must read the command's
  state again; `syncCommands` doesn't run on that change.
* **A menu entry with a submenu** (Export → Design report ▸) takes its
  availability from its items in `App.syncCommands`: give it a
  `data-title` and no `data-command`. A test that clicks a submenu item
  opens the parent first (`[aria-controls="<submenu id>"]`), scrolled into
  view in a short window.
* **Keys belong to the focused control.** A global `Space` or `Enter`
  shortcut (Analyze's toggle) skips a focused button, link, field or switch.
* **The diagram's keyboard ring** (`ui/diagram-keys.ts`): a new kind of box
  or line goes into `REACH` / `BOX`, or the keys can't reach it. What a click
  does goes into `App.clickObject`, never into the pointer handler alone. A
  focus that only passes through (`F6`) doesn't change what the next `Esc`
  does.
* **Live regions sit outside redrawn panes.** A live region inside a pane
  that is rebuilt is announced again on every redraw: keep it outside (as
  `#onoff-live`) and write it only when its text changes.
* **A `<details>` opened from code** fires `toggle`, which
  `Editor.onToggle` remembers as the person's choice: mark such opens
  with `data-auto-open`.
* **`afterEdit` re-selects from the editor.** Diagram selection the editor
  does not hold (several objects) is kept explicitly, or every edit resets
  it. A gesture on a group frame needs a grip (`frameGrip`: title or
  edge): frames are filled, so a press inside a location lands on its frame.
* **Screen-only overlays** in `#viewport` (a connection being drawn, the
  link-icon ghost, the notes' marks) are removed in `App.buildExport`.
* **A model-wide read-only reason** belongs on `ModelDoc` (`readOnly`), not
  in a UI check; `App.syncLock` composes it with the simulation's lock.
* **Form problems** are rendered only through `Editor.issueMsg`
  (`src/ui/inspector.ts`); `placeIssues` shows each one once, at its field,
  counted on a folded section, or in the box under the header. The
  self-test section `form-issues` checks this. A check about a missing
  list entry points `at.field` at the list: the form shows it above the
  list's add button (`add-svc-item`); a list other than
  `policy.filter_groups` needs its own `issueMsg` line.
* **Settings tables** are built from their columns (`ui/settings-table.ts`):
  mark a rare column `advanced` and give it `help`. A column that names
  something else of the device gets its choices in `namedBy`, and its
  empty choice says what holds without it (`emptyText`). Two written hosts
  are compared with `hostKey`, never as text; a `plain` table holds
  strings and Maps, so read it with `hostRows`.
* **The Configuration card** draws details only under a switch's row: a
  setting whose `requires` is no switch hangs under the switch above it
  (`parentOf` in `settings-card.ts`). After adding a `requires`, check in
  the browser that the row is there; no unit test notices.
  `[data-cfg-group]` exists in the device's card and in every port's card,
  ports first: a query scopes to `[data-group="config"]`. A setting whose
  `requires` names a feature of another card (a port's `qos.trust` under
  the device's `qos.enabled`) has no row, and its group is left out,
  while that feature is off: look at the card with it off and on.
* **Folds.** A form part that must open from a diagram click, a problem
  badge or a new entry is (or sits inside) a `<details>`. Code that
  focuses a field from outside goes through `App.focusInForm`, which opens
  the folds. A `<details>` opened from code fires `toggle` later, not at
  once. Its closed content still has client rects in Chrome: decide
  visibility with `checkVisibility()`.
* **A key a type can't have** needs a way out in the form (a field, or
  Remove under "Not used by this device"); an error alone leaves the person
  with the YAML. An issue about a missing block is keyed to the nearest
  written parent (`services`, not `services.vpn`).
* **A setting that is not stated is not "off".** The device's default
  decides, and the export writes neither the enable nor the disable. Draw
  it as off only with a caption that says it is not in the configuration.
  A service field with no effect in the simulation gets `unsimulated:
  true` in the registry, so its label says so.
* An Inspector control with its own listener edits through
  `EditorHost.guarded`, or an edit during a simulation throws `EditLocked`
  unseen. `.field > .help` is folded behind an ⓘ: text that must stay
  readable takes another class. A port is drawn as `rect.port` when cabled
  and as `g.port-chip` when not: code that marks ports handles both.
* **CSS.** A component class with `display: flex` or `grid` overrides the
  `hidden` attribute: add `.x[hidden] { display: none }`. A base style for
  a class of controls goes in `:where()`, so scoped rules keep their say.
* **Grids.** A windowed grid never calls `ensureVisible` / `focus()` from
  its scroll handler and sets `overflow-anchor: none`. Controls shown on one
  row are built for that row only (`fillStrip` in `ui/ruleset-grid.ts`):
  `visibility: hidden` still costs style and paint in every row. A grid
  that rebuilds its cells on click never gets `dblclick` in Chrome: start
  edits from `click` with `detail >= 2`. An editor's field order is not the
  model's key order: write in the contract's order (`columnIds`). An
  edit saved on blur must not redraw rows that did not change: the redraw
  falls between the mousedown and the click and loses the click. Test
  cell-to-cell clicks after a typed change, with real input events.
* **Automatic connections** (`auto:` refs) are handled in
  `diagram/session.ts` and `ui/auto-controller.ts`, never in
  `model/queries.ts`. They are never written and
  never in `LayoutInput`; what is drawn comes only from `drawnImplied`.

* **The name is NetAtlas** in prose, the page and messages. Identifiers
  keep `netatlas` (file names, `netatlas: 1`, the page API, `NETATLAS_*`,
  storage keys). `test/name.test.mjs` guards the page, the docs and the
  examples' comments.
* **Glyphs:** Chrome's bundled fonts have no ＋ (U+FF0B) or ⑂ (U+2442); they
  draw as empty boxes. Use ASCII or a line icon from `ICONS` in
  `ui/dom.ts`. A flex item drops a trailing space: keep the space in the
  text (the accessible name) and add the visible gap with a CSS margin.
* **Opening part of a form from the diagram:** give the element `data-ref`
  of the object plus `data-field`; `setDetail` / `detailElement` select it,
  no new ref kind needed.
* **Dialogs:** a `showDialog` `ready` callback attaches listeners to the
  dialog's content, never to the shared `#modal` element, which outlives
  every dialog. The page has one `<dialog>`: UI opened from inside a
  dialog is a panel of that dialog, never another `showDialog`, whose
  promise would never resolve. A dialog that asks before closing handles
  Esc on `keydown` in its body: Chrome lets a page refuse `cancel` only
  once per user activation, so `confirmCancel` alone does not hold. A `<details>` opened from code fires `toggle`, which the
  Inspector remembers as the person's choice: mark it `data-auto-open`.
  What explains a disabled button or reports a result stays outside the
  scrolling `.modal-body` (before `.modal-btns`); test it with
  `elementFromPoint`. After a dialog closes, `document.activeElement` can
  still be inside it: code that restores the focus checks
  `closest('dialog')`, not only `body`.

## Static analysis and simulation agree

Analyze and Trace path must decide a protocol fact exactly as the simulation
does. Write each rule once and import it on both sides:

* **Whether a path works** is decided only in `analysis/pair-way.ts`: there
  and back, between the addresses a sender really uses. What breaks, Weak
  spots and Failover time read it. `test/static-vs-ping.test.mjs` compares
  the static verdict with a ping for every public example: fix a new
  difference, or name it in `KNOWN` with its reason.
* **A stop reason of the trace** needs its remedy in `analysis/remedy.ts`
  (the text, and the object and field to open).
* **A cable end without a port** is bridged at a device with `l2Transit`
  and dead at a router or an endpoint: no text says in general that such a
  cable carries nothing.
* **Routing:** the rules live in `analysis/routing.ts` (`adjacencyRefusal`,
  `defaultCost`, `DEFAULT_MAX_PATHS` …), and `sim/` imports them. Tables
  from `ribOf` are rebuilt on each read, so compare entries with `entryKey`,
  never by identity.
* **FHRP:** the election exists twice, as `vipHolder` (`trace.ts`) and
  `installFhrp` (`sim/proto-other.ts`), and both read virtual addresses
  through `VIRTUAL_KEYS` (`analysis/identity.ts`). Change them together;
  `test/sim-fhrp.test.mjs` checks that they agree.
* **Implied connections.** What device settings and services imply
  (syslog, NTP, AAA, SNMP, CAPWAP, DNS, DHCP relay) comes only from
  `analysis/implied.ts`, which the diagram, the simulation, the checks and
  the matrix read. They are not in `model.relations`. A new source goes
  there with its `run` (relation, traffic or none) and a paired test, never
  into the UI or `sim/`. A fact about one, such as its port or transport,
  travels on the relation itself (`service-proto`), or the simulation and
  `listeners.ts` disagree.
* **Settings reach the simulation** only as configured values through
  `analysis/settings-params.ts` (`SimParams.setConfigured`); the export
  reads the same effective values. Never read `settings` in the engine.
  Simulation attributes belong to a device, a VLAN, a relation or a
  service (`ParamLevel` in `sim/params.ts`), never to an interface: what
  one port has is a device setting, and it wins over the attribute. A
  setting that changes the spanning tree goes into both the engine's
  `stpConfig` and `settingsStpConfig`; `test/settings-sim.test.mjs`
  compares the two trees.
* **Clock references and positions** are decided only in
  `analysis/reference.ts` (`referenceState`, `positionState`); the
  simulation adds time (`sim/gnss.ts`). A new way to break a chain goes
  into `ReferenceLoss`; pass a new one per state, since results are kept
  by its identity. Things that can feed each other in a ring are decided
  together as a fixed point, never by recursion along the path, which is
  exponential on a crafted model. A scope that follows a chain over
  non-IP interconnects keeps every end of a point-to-point one, or the
  cut-down model disagrees with the full one.
* **Proxies** are decided only in `analysis/proxy.ts`: who a client's proxy
  is, what a proxy refuses, what a reverse proxy publishes. The check
  (`proxiedCheck` in `communication.ts`) and `sim/transport.ts` read it.
* **A port forward is part of the walk** (`forwardOf` in `trace.ts`): it comes
  before the device's input rules, and the forwarding rules decide the rest.
  The end the traffic really reaches is `trace.inside`, not `trace.dest`: a
  listener, an answer or a proxy behind it reads `inside` first. A hop's
  earlier notes are kept when the walk goes on from it.
* **What a device depends on** (DNS, DHCP, a proxy …) is listed only in
  `analysis/dependencies.ts`. What breaks and the execution scope read it: a
  dependency that is missing there is left out of a cut-down simulation.
* **Management-only requests:** what a Security gateway or an IDS/IPS asks
  the servers its settings name is decided by `managementRefusal` /
  `managementEnds` (`analysis/service-clients.ts`) on both sides.
* **A port that is not VLAN-aware** passes a frame as it came:
  `endPortVlans`, `ingressVlan` and `carries` (`analysis/net.ts`) are the
  one rule for Trace path and the simulation.
* **Static routes** are decided as their router knows them
  (`analysis/static-route.ts`): withdrawn only when the resolving interface
  goes down, blackholed when the next hop is silent behind a switch
  (`nextHopAnswer` in `trace.ts`). The failure analysis, the what-if, the
  failover time and the simulation (`staticRouteVerdicts`) use it; never
  decide route failover from end-to-end reachability.
* **`simulate()` in `failure.ts` runs once per weak-spot candidate.** Put a
  per-result extra behind an on-demand function cached per result
  (`blackholedUnder`), and time `singlePointsOfFailure` over the examples
  before and after. The page counts in slices (`WeakSpotsJob`), never all
  at once. Its constructor works out every structural loss: pass
  `structuralFirst` false where nothing is shown before the end. The words of
  a weak spot come only from `analysis/weak-text.ts`.
* **Reading the simulation's log** for "the network changed", count only
  control protocols, cables and route recomputations (`isChange` in
  `sim/failover-time.ts`): application and test traffic log state and route
  lines all the time. A ping probe needs the way back too and several pings
  in flight: one timed-out ping hides a restoration behind its timeout.
* **Tunnels.** Which end opens an IPsec tunnel comes only from `ikeOpener`
  (`analysis/tunnel-opener.ts`); what opens any tunnel is decided in
  `openingOf` (`trace.ts`). A tunnel's demonstration data (`demonstrates`,
  `model/sim-profiles.ts`) opens nothing: no session, no translation, no
  port forward's reply entry. A relation can have several ends at one
  device: look a session up by its interface and a learned peer by the
  configured destination, never by device and relation alone. In the
  trace's walk the source after a NAT is the translated one. A tunnel in
  `over` that none of the relation's devices ends is on the way, not a
  layer: `isForeignTunnel` (`model/underlay.ts`) is the one rule for the
  trace, the simulation, validation and the drawing.
* **NAT and tunnels.** Whether IPsec goes on in UDP 4500 is decided only by
  `natFound` (`analysis/nat-traversal.ts`). Ask `sentFlow` (`trace.ts`) or
  `outerL4` (`sim/protocols.ts`) for a tunnel's transport, never
  `tunnelOuter` alone, which doesn't know the NAT. A NAT translates the
  outermost layer only: an inner tunnel's destination must be an address
  the far end itself has (`strayLayer`).
* **Management access** (SSH, Telnet, HTTP(S), SNMP at a device) is decided
  only in `analysis/management-access.ts`, for Trace path and the
  simulation. Not stated is neither on nor off. What counts as use of a
  service includes the implied relations (`serviceRelations`). Compare a
  change to what listens before and after in the simulation's sessions of
  every example too, not only in Trace path.
* **Power.** A new kind of supply goes into `powerNetOf` and `lineCut`
  (`analysis/reference.ts`) only, as Power over Ethernet does
  (`poeLines`, `model/poe.ts`). An engine change that can cut power calls
  `onPower` once the state is whole.
* **What a data or signal line takes along** comes only from `wireLosses`
  (`analysis/wire-loss.ts`), and what can be switched in On / off only from
  `switchable` (`analysis/onoff.ts`): the click, `Space`, the list and the
  right-click menus ask it.
* **One address at two places.** Whether two devices are in separate
  architectures is `separateParts`, which servers a relay's address stands for
  is `relayResolver` (both in `analysis/scope.ts`). Never match an address
  across the whole model: two sites may use the same plan. `netOf(model)`,
  and so `segmentOf`, is cached per model: call it in validation only when
  the model is complete, or later analysis reads a stale network.
* **A demand's packets** come only from `analysis/demand-service.ts`;
  `ruledDemand` says whether rules decide them. A routed stream is decided
  per exit in `copyPasses` (`sim/multicast.ts`): a new way for a stream to
  leave a router must ask it.
* **Unknown is not permitted.** A guard of the form `if (x && rule)` lets
  everything through when `x` is unknown: test that case too.
* **Tests:** when adding either side of a decision, add a test that pairs
  the static verdict with the simulated one. Run a test of a fix against the
  base too: a delivery can come by the wrong path. A rule row without all
  its columns is "not evaluated" and passes, so a test of a permit writes
  `s-host`, `s-port`, `ingress`, `egress` and `filter-group`, or it proves
  nothing. A test of two peers sends both pings in the same moment: one
  after the other, each finds the state its own packet just set. A device
  is switched off with `powerOff`, not
  `fail('device:<id>')`, which returns `false`. A simulated network boots
  first, so a ping in its first seconds times out: run it on before
  sending. `Simulation.fail()` takes `link:<id>`; a bare id returns `false`
  and nothing fails, so assert its result.
* **A cable's data channels are decided once:** `splitRefusal`
  (`model/cable-parts.ts`) is read by `hopRule`, so the route search, the
  simulation and validation agree that a split joins trunk and leg, never
  leg and leg. A new rule about which ends of an interconnect are joined
  goes there, not into `sim/opaque.ts`.

## Generated files

`npm run build` regenerates `dist/netatlas.html`, `src/generated/`,
`docs/SUPPORT.md` and the uncommitted test build `build/netatlas-test.html`.
Never edit generated files by hand. Commit them together with their sources.
In a conflict, resolve the sources, rebuild and run `npm run check:dist`.
Never pick one side of the bundle.

* **Every code PR commits the bundle, so two open code PRs always
  conflict.** Open the next one only after the previous one has merged,
  then merge `dev` into it, rebuild and verify (maintainer's rule).
* **`scripts/build.mjs` never rewrites JavaScript text with a regex** that
  can reach inside literals. Use its TypeScript-based helpers (`literals()`,
  `stripIndentation()`) and keep the literal-equality check.
* **Writing an example.** No interface, relation or rule text equals the id
  of something else (`rename.test`). A `vpn_gateway` forwards only to and
  from its VPN. An input filter group with `default_action: deny` needs rows
  for DHCP, DNS and, with IPv6, neighbor discovery. An `https` relation
  always uses TCP 443, a `sip` one sends both ways, and one of a protocol
  under `protocols:` carries no port: behind a filter or a NAT use
  applications. One that crosses OSPF starts after the routes are up (about
  40 s). `enforce: boundary` needs a denial by a rule, not a missing route.
* **Changing an example or fixture** in `examples/` or `test/examples/` can
  move its Default layout. Run `test/default-arrange.test.mjs`. Update the
  snapshot (`UPDATE_SNAPSHOTS=1`) only after checking that just the edited
  example's entries changed. What an example promises (who reaches
  whom, and what is blocked) is, for 15 of the public ones, in `test/example-communications.json`: a
  changed verdict there is a changed promise, not a number to update.

## Verifying

* `npm ci`, then during development `npm run typecheck`, `npm run build`
  and `npm run test:unit`.
* Run `npm run verify` on a **committed, clean tree**. `check:repro` fails
  on uncommitted generated files, so commit locally first.
* The browser, public and viewport suites need Chrome, Edge or Chromium.
  Without one they are reported as *skipped*: never claim them as passed.
  CI runs them with `--strict`.
* The browser self-test (`src/app/selftest.ts`) encodes UI rules that unit
  tests do not. Examples: the interface never calls the model a "document",
  and editor hints in a device form stay under 90 characters. Read the checks
  near the UI you change. It is split into sections,
  `src/app/selftest/<section>.ts`, run in the order of `SECTIONS` in
  `src/app/selftest.ts`. Add a check to the section of the UI it tests.
  The runner resets before every section (`resetFor`: model closed, Dark
  theme, no remembered simulation settings, Addressing folded, then the
  section's example). Interface state that outlives a model, such as a
  fold, is reset there too: a section that passes alone can fail in the
  full run. A
  section sets up everything else its checks need at its start, and never
  relies on the section before it: a model load (`App.openDoc`) keeps the
  view, the workspace and the Objects list's folding and filter.
  `node scripts/browser-selftest.mjs --section=<name>` reruns one section.
* The self-test runs with Chrome's virtual time. A UI timer that re-arms
  itself from its own run spends the whole budget in real CPU, so the run
  hits its real-time timeout even after the checks have finished. Never let a
  timer re-arm itself without an end: a job done in slices stops when it is
  finished or its view is gone.
* Some unit tests read source files and pin exact lines, e.g.
  `test/menu.test.mjs` reads `src/ui/app.ts` and `src/styles.css`. Before refactoring UI code,
  grep `test/` for `readFileSync(` on the files you change. When code moves
  to another module, point such a test at both files instead of loosening
  it. Browser tests and the self-test also reach App members at runtime
  (`netatlas.<name>`), which TypeScript does not see: grep `test/`,
  `scripts/` and `src/app/` before moving, renaming or removing a member,
  an id or a screen. Delete a check only with its feature, and when a
  right-click or a key changes meaning, change the self-test checks that
  dispatch it.
* A test of a list at the end of a run can pass on an empty list. Collect
  the items while they exist, and assert that the collection is not empty.
  A loop over the examples gets a count assertion too: a case that no
  example has makes it pass on nothing.
* Counts in docs/TESTING.md written as "(N)" or "(N tests: …)" are not
  guarded by `testing-doc.test.mjs`: recount them at a release. Count the
  file's tests, not the runner's total, which includes subtests. The text
  of a cable `split` is drawn in a small box: over about 11 characters it
  is cut, and `addresses.test` and `readability.test` fail.
* A browser test that clicks inside the Edit form opens every fold around
  the target first, and a geometry check in a small window asserts that the
  Inspector is shown (`regionTabs.reveal('inspector')`). A self-test query
  for rows of a device form scopes to its section (`[data-group=…]`): port
  cards reuse the card classes. Test mouse gestures with real input events
  (`Input.dispatchMouseEvent`), not a dispatched `dblclick`.
* Measure a scroll or render cost with a CDP trace of the main thread and
  compare medians of alternating runs (before, after, before …): run-to-run
  noise on a shared machine hides a few percent.
* A string in `src/` that reads like code to the bundle guard (`import x`,
  `interface X {`, also prose such as "the import is") fails
  `build.test.mjs`: avoid those words in messages and in the manual
  (`ui/help.ts`). A new model key or
  device capability moves pins that only the full unit run shows
  (`derive.test`'s schema lists, FORMAT.md's capability matrix).
  `INVISIBLE` (`model/doc-tree.ts`) is a `/g` regex: use `search()` or
  `replace()`, never `test()`, which keeps state between calls.
* A test that says "this makes no difference" on random input counts how many
  cases really differ and asserts that there are some: a weak generator makes
  it pass on nothing.
* A timer in the simulation that waits for "what is left" compares with a
  tolerance: a rounding rest re-arms it without end.
* A browser test puts a value into page code with `jsLiteral`
  (`test/helpers.mjs`), never with a bare `JSON.stringify`: that leaves
  `</script>`, U+2028 and U+2029 unescaped (CodeQL
  `js/bad-code-sanitization`).
* `netatlas.loadExampleNamed()` takes a file name; anything else loads
  nothing, silently. Assert in a browser test that the model opened.
* The Edit form's folded sections (`<details>`) keep their fields in the
  DOM: a self-test may set them, but a geometry or visibility check must
  open the section first.
* The headless viewport check's page is smaller than `--window-size` (the
  browser's own chrome). Classify a size by the measured page
  (`res.window`), not by the requested window.
* A test that asserts what the simulation's pacer got done in a frame
  gives it a fixed `Pacer.workClock` (its per-frame work budget is wall
  time). Browser tests wait for the state they assert, never for a fixed
  delay before an assertion.
* Under the self-test's virtual time `Date.now` stands still inside a
  task, so the pacer's work budget never ends: a frame that runs before
  the pause can simulate to the 600 s cap (minutes of CPU on a loaded
  runner). A self-test that starts a simulation pauses it before its
  first `await`. A slice of a background job is bounded by a count as well
  as by time, or it does the whole job at once there
  (`WeakSpotsJob.step`).
* A self-test that waits for real work (a file or Blob read) waits for its
  promise with `inRealTime` (`selftest/context.ts`): a number of ticks can
  pass before the read ends, and a bare `await` with no timer running lets
  Chrome skip to the end of the virtual-time budget and end the page.
* A browser test that needs a passing moment of the simulation steps the
  frames (`c.advance`) and acts in one `page.eval`: between two calls the
  page moves on. In the first frame of the startup burst a host's port can
  still be down, so wait for its route too.
* **A drawing that nests objects by reference** needs a depth limit and a
  test with a long chain.
* **draw.io output:** its line layers lie above the boxes, so a line that
  passes under a box is written in its visible stretches (`lane` in
  `diagram/drawio.ts`). Containers (group frames) go on the bottom layer, or
  their fill hides the lines of the layers below. An image in a style is
  `image=data:image/svg+xml,<base64>` without `;base64` (whose `;` would
  end the style value). To look at a file without uploading it, open a
  local page holding `<div class="mxgraph" data-mxgraph='{"xml": …}'>` and
  draw.io's `viewer-static.min.js` in headless Chrome and take a
  screenshot; use public examples only.
  An edge's child label ignores `rotation`, and the viewer draws no lone
  `|`: use `┃` or `━` by the line's direction. Anything drawn inside a
  line's group must be known to `cableParts` or `LINE_PARTS`
  (`diagram/drawio.ts`), or the export reports it as lost.
* **A cable that leaves one port in several lines** is laid out as a fork
  node, like a bus (`opaqueInput` in `layout/input.ts`), never as several
  layout links on one interface: `assignPorts` gives each link end its own
  slot.
* **Self-test clicks:** a `<g tabindex="0" role="button">` has no
  `.click()`; dispatch `new MouseEvent('click', {bubbles: true})`.
* **Manual pictures** are embedded in the build (help assets): retake them
  after a build, then build again before committing, or `check:dist`
  fails. A shot of an element below the window throws (empty clip):
  scroll it into view first. A shot waits for a result that is still being
  counted, and one that explains labels is taken at 60 % zoom or more (below
  it the far view hides them). Look at every retaken picture.
* A self-test check that reads a downloaded text awaits the download's
  `ready`, never a number of ticks.
* A browser test with a local HTTP server opens its page with
  `openPage(url, { loopback: true })` (`scripts/cdp.mjs`); no other host
  resolves.
* A load race that parallel runs don't reproduce often shows under Chrome's
  `Emulation.setCPUThrottlingRate`; don't load the machine with busy loops.
* "A view switch changed nothing" in the simulation compares only gated
  flights: `Pacer.reshow` drops delivered ungated dots by design.
* A static file outside `src/` that copies a format
  (`tools/netatlas-open.html`) has a test that runs its marked `<script>`
  as it is, against the source's codec, and pins its CSP script hash.
* Some unit tests have time budgets (e.g. `layout.test.mjs`,
  `arrange-crossings.test.mjs`) and fail on an overloaded machine. Re-run
  them alone on a quiet machine, and report the first failure honestly.
* Never weaken an assertion, skip a test, or raise a budget or timeout to
  get a green result. The runner never retries a failed file.

## Security

A model file is untrusted input. Values from it reach the page only as text
or through validated definitions. Examples: documentation links are allowed
only as `http:`, `https:` or `file:` (`src/model/doc-link.ts`), and
`src/ui/dom.ts` drops `href`, `src`, `style` and `on*` attributes from the
scene. Take anything that is opened or exported from the model, never read
it back from the page. CodeQL runs on every PR: fix its findings, don't
dismiss them. An unresolved review thread, CodeQL's too, blocks the merge:
fix the code, reply in the thread, then resolve it.

* **Parsers of untrusted input stay linear.** No regex with an unanchored
  quantifier before `$` (such as `/[ \t]+$/`) on unbounded text, because
  V8 retries it from every position. Trim with a loop or apply the length
  limit first, and add a test with a limit-sized input
  (`test/yaml.test.mjs` has one).
* **A check that runs on every load never compares pairs.** Time it with an
  input at the limits in which all objects share the compared value (one
  address, one route target): that is where pairs freeze the page. Group by
  the value and keep the members once per value, since a list per object of
  all the others is a square in memory; a message reads only the first names.
  What a search along supplies or links visits per arrival doesn't grow with
  the device's ports.
* **Tests are scanned too.** CodeQL flags regex HTML stripping
  (`/<script…/`, `/<[^>]*>/g`) even in a test: read markup with a small
  scanner (`splitMarkup` in `test/name.test.mjs`) instead.
* **CSV exports** use `csvText` / `csvNumber` from `src/model/csv.ts`,
  which neutralize formula cells. Never join model text into a CSV by hand,
  and choose number or text by the value's type, not by how it looks.
* **draw.io files** (`diagram/drawio.ts`): a `label` with `html=0` is
  plain text, and so are layer and page names, but draw.io renders the
  `tooltip` attribute as (sanitized) HTML: escape tooltips for HTML before
  XML. A relative `link` resolves against draw.io's own address: write
  only absolute `http:`/`https:`/`file:` links.
* **PDF files** (`model/pdf-*.ts`): model text reaches an object only
  through `pdfString`, `pdfName` or `pdfTextString`. Object bodies must be
  ASCII (`PdfFile` throws otherwise). Never build an object with model text
  outside those.
* **Printed documents show what can't be seen.** A writer prints an
  invisible, bidi or unsupported character as a visible mark in its own
  style, never as plain text that a model could type: the HTML's `.ctl`,
  the PDF's red Courier. A look-alike map (typography stand-ins) never maps
  a character to one that an id could hold.
* **An exported link is the parsed URL** (`new URL(...).href`), not the
  model's text. Viewers parse `\`, user info and non-ASCII hosts
  differently from browsers, so the raw text can open another host. An
  error message that quotes an address parameter also shows the parsed URL,
  and never echoes an enum value: raw text with line breaks lets a crafted
  link write its own text on our page.
* **A path guard checks the text and the resolved URL**
  (`inFolder` in `tools/netatlas-open.html`): refuse dot segments in every
  spelling (`%2e`, `\`, `..;`, a tab inside, Unicode look-alikes after
  NFKC), encoded separators and NUL (also double-encoded), then
  prefix-test the parsed path. Servers decode and normalise differently.
* **Untrusted compressed input** is inflated as a stream that stops at an
  output cap (`model/model-link.ts`), never inflated first and checked
  after.
* Write invisible, bidi and control characters in source as `\u` escapes,
  never literally: a reviewer can't see them.
* **Spreadsheets.** An id column is not bound to its row: a sort or paste
  that leaves it out moves ids onto other rows, so an import cross-checks
  each id against the row's content. An importer that searches for its
  header row accepts only NetAtlas's own texts above it and refuses merged
  cells outside it. An import message never quotes a cell; the problem's
  `value` carries it. A rule across cells is a conditional format, not a
  data validation (Excel caps those at 255 characters), and every rule a
  formula can express is in the conditional formats; `check:office`
  computes them in LibreOffice on the shared vectors. A warning formula
  repeats a rule of `rowProblems` with its exceptions: test it against the
  contract for every protocol, not only on samples. The workbooks NetAtlas
  writes hold no macros; an import reads an `.xlsm`'s cells and never
  unpacks its code parts (`codePart` in `model/xlsx-read.ts`): a part of an
  untrusted archive that must not be read is removed from the directory
  before any relationship is followed. An import key that leaves out host
  names must still tell apart rows whose hosts are their only difference
  (masquerade, NO_NAT): test the import without the id column for each
  kind of row.
* **Caps.** A cap on input is also a cap on what is kept per input: undo
  snapshots need a memory budget measured at the caps. An export that the
  app imports again is tested at the model's limits, not on samples.
* **Validation issues that leave the app** (the comparison, its HTML and
  CSV, `npm run diff`) go through `shownIssue`: paths and messages quote
  passthrough keys that can hold secrets. The comparison reads the parsed
  tree, which still holds secrets the loader refuses: show a value from it
  only through `shownText` / `show`, and add a new list of objects to
  `LISTS` (`analysis/model-diff.ts`). Consistency checks run only on a file
  without format errors: empty findings beside errors are "not run".
* **A field beside a secret gets the secret pasted into it**: a choice
  next to one (`secret_form`), a key id, a column named "key" that holds a
  number. Its error message and the comparison never quote refused text.
  A new block that holds a secret needs a rule in `secretUnder`
  (`analysis/model-diff.ts`) that shows only the values its fields take.
* **Model text the device export writes** passes `textProblems` (no line
  breaks, control, invisible or bidi characters) and `literalSecretIn`;
  otherwise it is left out and listed in `not_represented`. A rule's free
  text follows it through `freeTextProblem` (`model/ruleset.ts`), which also
  warns at the cell. Two exceptions, which LIMITATIONS.md states: a
  banner that looks like it holds a secret only gets a warning, and the names
  of zones and filter groups are not checked. A name a
  generator pastes into a quoted string also refuses quotes and
  backslashes when it is loaded (`model/vpn-params.ts`), and the message
  does not quote it.
* **Derived values don't contradict silently.** When two derived lists
  overlap or a derivation has several answers, it is a warning and a
  not-represented entry (`bothSides`, `interfaceHolding`). A name NetAtlas
  makes up (the host list) avoids every device and network id.
* **A job that runs after an approval re-checks** what an earlier job
  verified, such as the release tag's commit, instead of trusting the name.

## Several agents at once

* Each agent works in its own git worktree, started from the agreed `dev`
  commit. Never switch branches, stage or clean in another agent's tree.
* Each shared file (`src/ui/app.ts`, `package.json`, `package-lock.json`,
  `CHANGELOG.md`) has one owner per task. One integration owner regenerates
  the generated files after the work is combined.
* A handover states what changed and why, the files, the commits, the tests
  and their results (skipped ones too), the assumptions, the limitations,
  the unfinished criteria and the integration risks. "Done" is not a
  handover.

## Keeping this file current

This file records lessons that hold for anyone working on NetAtlas. When a
task teaches you one, verified against the current code or a real run, note
it as an "AGENTS.md candidate" in your handover. The coordinating agent
collects the candidates into a `docs/` PR for the maintainer's review.
Remove what has become wrong. Machine-specific or team-specific notes don't
belong here.
