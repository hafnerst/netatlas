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
* Deterministic: results never depend on file order, time or machine.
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
  `ui/analyze-controller.ts`. Each Analyze task is a module
  (`ui/*-task.ts`) registered with AnalyzeController: a task's own logic
  goes there, not in `app.ts`, and calls between tasks go through the host,
  never through imports between task modules.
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
  hashes moved.
* **A diagram reaches the PDF through `ui/vector-walk.ts`.** A new SVG
  element kind or effect in the diagram renderer must be added to the
  walker. Otherwise it is left out of the PDF and named in the export's
  "Not in the file" message.

## The interface

* **Themes:** never show a state with `opacity` on an element that holds
  text. Draw the text in a token (`--dim-text`, `--disabled-text`,
  `--muted`) and put any opacity on shapes only. `test/theme.test.mjs`
  measures faded text in both themes.
* **The header is moved, not rebuilt.** `ui/toolbar-fit.ts` moves menus and
  groups into the Arrange, Filters, "⋯" and "☰" overflows as the window
  narrows, so ids and commands stay. A check that clicks a header menu must
  open it through its overflow at small sizes (see `openTop` in
  `src/app/viewport-check.ts`).
* **Hidden regions refuse the focus silently.** In a small window the Edit
  workspace shows one region at a time (`ui/region-tabs.ts`): a path that
  focuses inside the Objects list, the diagram or the Inspector calls
  `RegionTabs.reveal` first. Test such paths by asserting
  `document.activeElement`, not only what is visible.
* A button whose `data-command` changes at runtime must read the command's
  state again; `syncCommands` doesn't run on that change.
* **Form problems** are rendered only through `Editor.issueMsg`
  (`src/ui/inspector.ts`); `placeIssues` shows each one once, at its field,
  counted on a folded section, or in the box under the header. The
  self-test section `form-issues` checks this.

## Static analysis and simulation agree

Analyze, Trace path and Communication must decide a protocol fact exactly as
the simulation does. Write each rule once and import it on both sides:

* **Routing:** the rules live in `analysis/routing.ts` (`adjacencyRefusal`,
  `defaultCost`, `DEFAULT_MAX_PATHS` …), and `sim/` imports them. Tables
  from `ribOf` are rebuilt on each read, so compare entries with `entryKey`,
  never by identity.
* **FHRP:** the election exists twice, as `vipHolder` (`trace.ts`) and
  `installFhrp` (`sim/proto-other.ts`), and both read virtual addresses
  through `VIRTUAL_KEYS` (`analysis/identity.ts`). Change them together;
  `test/sim-fhrp.test.mjs` checks that they agree.
* **Service relations** that the simulation makes up
  (`sim/service-relations.ts`) are not in `model.relations`. A fact about one,
  such as its port or transport, must travel on the relation itself
  (`service-proto`), or the simulation and `listeners.ts` disagree.
* **Tests:** when adding either side of a decision, add a test that pairs
  the static verdict with the simulated one.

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
* **Changing an example or fixture** in `examples/` or `test/examples/` can
  move its Default layout. Run `test/default-arrange.test.mjs`. Update the
  snapshot (`UPDATE_SNAPSHOTS=1`) only after checking that just the edited
  example's entries changed.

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
  theme, no remembered simulation settings, then the section's example). A
  section sets up everything else its checks need at its start, and never
  relies on the section before it: a model load (`App.openDoc`) keeps the
  view, the workspace and the Objects list's folding and filter.
  `node scripts/browser-selftest.mjs --section=<name>` reruns one section.
* The self-test runs with Chrome's virtual time. A UI timer that re-arms
  itself from its own run spends the whole budget in real CPU, so the run
  hits its real-time timeout even after the checks have finished. Never let a
  timer re-arm itself.
* Some unit tests read source files and pin exact lines, e.g.
  `test/menu.test.mjs` reads `src/ui/app.ts` and `src/styles.css`. Before refactoring UI code,
  grep `test/` for `readFileSync(` on the files you change. When code moves
  to another module, point such a test at both files instead of loosening
  it. Browser tests and the self-test also reach App members at runtime
  (`netatlas.<name>`), which TypeScript does not see: grep `test/`,
  `scripts/` and `src/app/` before moving or renaming a member.
* A test of a list at the end of a run can pass on an empty list. Collect
  the items while they exist, and assert that the collection is not empty.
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
  first `await`.
* **draw.io output:** containers (group frames) go on the bottom layer, or
  their fill hides the lines of the layers below. An image in a style is
  `image=data:image/svg+xml,<base64>` without `;base64` (whose `;` would
  end the style value). To look at a file without uploading it, open a
  local page holding `<div class="mxgraph" data-mxgraph='{"xml": …}'>` and
  draw.io's `viewer-static.min.js` in headless Chrome and take a
  screenshot; use public examples only.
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
  differently from browsers, so the raw text can open another host.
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
