# NetAtlas architecture

NetAtlas is a TypeScript application built into one self-contained HTML
file (`dist/netatlas.html`). The source in `src/` is organised in layers.
Each layer has one responsibility and may only import the layers below it.
`test/architecture.test.mjs` enforces this.

## Layers

| Layer | Responsibility | Main modules |
|---|---|---|
| `model/` | The network model: types for devices, their physical and logical interfaces (loopback, virtual, tunnel) with the associations of each kind, links, networks, relations, protocols and groups; the display order of names (`order.ts`); the protocol registry; the **network services** (`netservices.ts`: the server types that run DHCP and DNS, the default lease, address ranges, the records a zone derives from the model's DNS names); the **simulation profiles** of the protocols (`sim-profiles.ts`: messages, transport — between peers `ports` (both from and to the protocol's port, or each from its own ephemeral port) and a fixed `ttl` —, timers with their defaults and sources, states, failure and restore, the ARP / NDP / MAC table defaults); the **routing services registry** (`services.ts`: each protocol a device can enable, its parameters with type, scope, validation and suggestions, its use of the router ID, and the readers of a device's enabled protocols); IP addresses; DNS-name syntax; the **device filter** (the part of a model relevant to some devices, as a self-consistent sub-model); **derived facts** (network members and interface VLANs from addresses and each network's one prefix, the VLANs and networks a cable carries at each end from the tagging of its ends and how the ends differ, which interfaces own an address); the **device types' routing roles** and a switch's layer (`deviceRoutingRole`: a Layer 2 switch is a host, a Layer 3 switch a router); pure queries (references, related objects, search); a model's **fingerprint** for the freshness of analysis results (`fingerprint.ts`: what an analysis reads, without positions and line numbers); the **rules for connecting two endpoints** in a diagram (which endpoints and pairs are compatible, when a relation repeats an existing one); **which addresses and identifiers the diagrams write out, for which object and in which view** (the entries of an interface, a device's route tables, address-like attrs, the inventory the tests compare with the drawing). No I/O, no YAML, no layout. The words and device facts of **satellite time and position** (`gnss.ts`), and how a device is named beside its diagram, label and id (`names.ts`). | `types.ts`, `device-types.ts`, `power-signal.ts` (Powered by, Supplies and a device's signals, from the signal and power interconnects), `cable-parts.ts` (a cable's passive parts: the stretches' media, the effective speed, the delay of segment lengths, the converter sides; the parts' words that the documents and the views share (`partText`, `partsLine`, `splitName`, `totalLengthM`); a split's channels, and the one rule that two legs are not joined (`splitRefusal`, read by `interconnect.ts hopRule` for the route search and the simulation); `validation/cable-parts.ts` reads them, `analysis/checks-parts.ts` checks them), `protocols.ts`, `sim-profiles.ts`, `services.ts`, `ip.ts`, `dns.ts`, `filter.ts`, `collapse.ts` (a group drawn as one box, its connections to the box), `derive.ts`, `queries.ts`, `order.ts`, `connect.ts`, `addresses.ts`, `routing-policy.ts`, `net-policy.ts`, `experiments.ts`, `views.ts`, `bulk-ports.ts` (a bulk port edit's plan: the preview), `support-catalog.ts` (what each analysis does and does not; docs/SUPPORT.md is generated from it), `doc-link.ts` (documentation links: the one definition of an allowed `doc` URL, `http:`, `https:` or `file:`, its resolution against `doc_base`, the most links per object, a link's short name and the suggestions for a new one), `port-spec.ts` (the one grammar of ports and port ranges), `csv.ts` (the CSV cells of every export, with formula-like text neutralized), `speed.ts`, `gnss.ts`, `names.ts` |
| `analysis/` | **All network logic**, pure and DOM-free, on the typed `Model`: address arithmetic for IPv4 and IPv6 (`ipmath.ts`: integers, canonical text, prefix ranges, sizes, free ranges); routing (`routing.ts`: connected networks, per-VRF tables, longest-prefix match, distance, metric, equal-cost multipath, recursive next hops, the routes learned over routing adjacencies, the hook for what is down); the **path tracer** (`trace.ts`: hop-by-hop forwarding with next-hop owners and VRRP, layer-2 ways through switches by VLAN, tunnels with their encapsulation stack and underlay (each equal-cost alternative of the outer packet a branch of the path, decided by the outer packet's own protocol and port), equal-cost branches, stop reasons, the return path, the text form); the **routing identity** (`identity.ts`: the virtual gateway addresses of the redundancy groups, protocol domains, the protocols a device should enable); the checks of the routing services (`checks-services.ts`); **failure impact** (`failure.ts`: propagation of failed devices, ports, cables and relations through interfaces, LAGs, `over` chains, redundancy groups, networks and static routes; the routing context the tracer reads; device pairs that lose reachability; single points of failure); **simulated traffic** (`traffic.ts`, for the protocol simulation: the flows a state implies, control traffic per protocol and demands traced with equal-cost splitting, each with its drawn lines in both views and the cables' direction; the changes between two states); the **consistency checks** (`checks.ts`: a registry of checks with stable ids, severities and the fields they read, the checks of routes and VLAN tagging, and the run that returns findings with a model's `checks:` settings applied; `checks-more.ts`: the checks of MTU, speed and duplex, aggregates, addressing, router IDs and MACs, OSPF, BGP, tunnels and VRFs). Focus mode's **neighbourhood** (`focus.ts`): the devices within N hops along cables or relations. The **addressing overview** (`addressing.ts`): networks per VRF as a supernet tree with members, gateways, use, free ranges and the next free address; duplicates, overlaps and addresses in no network. **Shared with the protocol simulation**, one definition each, outside `sim/` so that the static analysis and validation do not depend on the simulator: the network built from the model (`net.ts`: bridges and routers, bridge ports with their VLANs from the link ends' tagging, layer-3 interfaces with their MACs, the spanning tree per VLAN, the layer-2 domain `l2Domain` that the scope, routing and execution-scope checks read too), MAC addresses (`mac.ts`: canonical text, generated MACs from a fixed seed, multicast and virtual MACs, the seeded random), the port-rule grammar (`ports.ts`: `tcp/443, udp/53, icmp, any` and its match), a relation's simulated profile and a profile's transport (`relation-profile.ts`), and what a device listens on (`listeners.ts`). The **protocol simulation** (`sim/`): the parameters (`params.ts`: the registry of the Layer 1–4 parameters and the simulation attributes, each with its level (device, interface, VLAN, relation, service), defaults, ranges and sources, and the one resolver of the order of precedence, configured → object → device → simulation → default; `attrs.ts`: which attributes a device and each of its VLANs and relations has; an interface has none), the discrete-event engine (`engine.ts`: frames over cables with latency, serialization and loss, carrier detection and link-up delay (a fresh start brings every cable up after it), wireless association, the waits for preconditions (a tunnel up, a route there: held, logged with their reason, released together when the condition holds), the seeded jitter of starts and timers, network events (failures, flapping, shut, power), MAC learning and flooding, the spanning tree and broadcast storms where it is off, storm control, broadcast domains, ARP and neighbour discovery with their tables and timers, forwarding with MAC rewrite and TTL, MTU, fragmentation and reassembly, ICMP errors, broadcasts, tunnels, failures, the event log, the dots in flight and each frame's headers for the packet inspector), the sessions and their behaviours (`protocols.ts`, `proto-routing.ts`, `proto-other.ts`; each starts when its interface is up, scheduled by its dependencies only, never by protocol or device order), Layer 4 (`transport.ts`: ICMP echo and the errors a sender receives, path MTU, TCP and UDP, listening ports, tests and test traffic, load balancers, proxies, monitoring probes, firewall policy and sessions — the communication matrix also for the packets of relations and tunnels through it, IP protocols without ports by their number, tracked by address pair and IP protocol number; a protocol session's listener binds a connection at accept when its SYN came from that session (`Conn.synApp`); the retransmission timeout from the measured round trip, RFC 6298; work a device scheduled is dropped when it was power-cycled meanwhile, `Engine.powerEpoch`), multicast (`multicast.ts`: IGMP / MLD queriers and membership, snooping, PIM sparse, SSM and dense mode with the RPF check, streams, joins and their events, the multicast tables), the applications (`apps.ts`: Start application and the applications that start with the simulation — each once its device is operational —, the runs with a bounded history of finished ones, one outcome per original message, Stop; `mqtt.ts`: MQTT 5.0 clients and broker over the one TCP, one publication schedule per run across reconnections, packet identifiers per side, a bounded record of each publication and, for those that age out, their run's tally by topic — settled outcomes counted, unsettled ones unavailable), time (`ntp.ts`, `ptp.ts`), IPv6 host configuration (`ipv6.ts`), RIP's tables (`rip.ts`), the non-IP illustrative data (`opaque.ts`), PPPoE (`pppoe.ts`: both sides' sessions; the far end of a session is known to the engine without ARP), DHCP and DNS (`netsvc.ts`: the clients' DORA through relays, leases with renew, rebind and expiry applied to the routing context, retries and the link-local fallback; the resolver with its cache, the servers' zones and forwarders; the lease, zone and cache tables), every message's sender and origin (the engine: a reply, an error or a forwarded copy carries the origin of what it answers), the senders that generate the optional test traffic, the pacing of what is shown (`pacing.ts`: each hop's display time — in Readable from `travel.ts`, the one mapping of a hop's modelled traversal cost, its wire time or a relation lane's underlay estimate, onto 3–5 s on a log scale of the model's own cables, a line drawn in two halves one traversal, no cost 4 s; presentation only —, Readable or Proportional, the speed, skipping idle time, Follow message and Step, a Send test drawn first; **the barrier**: in Readable and Proportional pacing the pacer sets `Engine.hold`, and `runUntil` stops before a delivery whose dot is still on its way on screen — a queued delivery carries the flights that bring it (its cable's dot, the logical view's network line or relation lane, an opaque hop's last dot) — and leaves it and everything after it pending, event by event within a moment, so the engine is never ahead of a dot it is waited for and never reorders anything; each flight carries its delivery's lifecycle (`Flight.due`: deliveries still queued, `delivered`: one processed — set by `Engine.at` with gates and by the event's execution), so at the engine's own time a processed delivery is told from a pending one without comparing times; whether a hop is waited for is decided when it is taken in (shown: in the view on screen, of a protocol and sender shown, and drawn in the scene — the controller asks whether the scene has its track, so a filter, a collapsed group or IP / Non-IP takes the hold away; not the muted background, not a stream's flow but its example datagram, not the model's illustrative non-IP data, never in Real time); the steady state (a kind of scenario message drawn before, since the presentation's epoch last moved: `Simulation.presentationEpoch` counts the Network events and every successful change from outside — failures, restores, power, shut, flapping started from outside and its transitions, joins, streams — never packets) is cable activity and not waited for; a change of what is shown (and a scene whose tracks changed) goes through `reshow`; a frame's budget is asked within a moment too (`runUntil`'s `yieldNow`: the rest of a large moment stays queued in its order); `Engine.run` (tests, runTo, an experiment's result) never waits; nothing it does changes what happens; the browser's loop starts the clock with the first frame drawn and caps a frame at 100 ms), and the facade (`simulation.ts`: the one entry the UI uses, with the read methods the presentation needs and the names it re-exports; see "The simulation facade" below). The multicast consistency checks are in `checks-multicast.ts`, those of DHCP clients and relays in `checks-netservices.ts`, those of PPPoE clients and changing addresses in `checks-pppoe.ts`. Deterministic: results are sorted by values, never by the order of the file; the simulation's timeline depends only on the model and the actions. **Rulesets** (`model/ruleset.ts`: the field contract of the communication matrix and the NAT rules — columns, closed enums, cell grammar, legend, row ids, canonical text — one definition for validation, the engine, the editors, the spreadsheet exchange and the device export; `relation-rows.ts`: the rows a firewall without a policy would need for the relations through it, proposed for review) and **the policy engine** (`policy.ts`): a device's communication matrix compiled once (`model/net-policy.ts compileRule`: each matching field parsed, else its reason in `gaps`), evaluated alike by the path tracer, the communication checks and the simulation's transport and multicast forwarding — first row that decides, LOG_ONLY non-terminating, a row that might match but can't be evaluated leaves the decision `not-evaluated` (never skipped); a policy not stated (a firewall without one, `enabled` not written) is `not-evaluated` too: the simulation passes and marks (`Msg.unevaluated`), the static side is indeterminate. An undecided decision carries what it lacks (`undecidedBy`), recorded on the trace's hops (`HopWhy.policyUndecided`) and read by the communication check, never inferred from text. **NAT** (`nat.ts`): a device's NAT rows compiled once for the simulation and the tracer (SNAT, PAT by a network in `s-host`, DNAT). The **routing policy** subset (`model/routing-policy.ts` for its rules; `routing.ts computeDynamic`, one iterative propagation with routing domains, origins, AS paths and local preference, BGP's one best path per prefix, iBGP split horizon and route reflection) is the one routing computation for Analyze and Simulate. **Architecture validation** on top of these: the **result semantics** every Analyze tool shares (`result.ts`: the verdicts satisfied, violated, partial, beyond, indeterminate and unsupported, the analysis context (configured model or snapshot, scope), coverage, assumptions and limits, the export header); a **simulation snapshot** for analysis (`snapshot.ts`: a frozen routing context and the acquired addresses with their method and state, taken by `Engine.analysisSnapshot`); the **communication check** (`communication.ts`: application, client and service ends, the layers address, name, path, policy, listener and runtime, the MQTT subscriber legs, the reverse direction, the simulation handoff), with the static **name resolution** (`names.ts`: the DNS servers' zones and forwarders, a host's resolvers; the simulation's DNS server answers from the same `zoneRecords`) and the **listening ports** (`listeners.ts deviceListening`: one definition for the simulation and the static check; what a forward or reverse proxy does with a connection (`proxy.ts`), for both too; `listeners.ts namedServices`); the **scope** of addresses (`scope.ts`: switched segments, connected parts of the architecture); the **service dependencies** and their comparison under a failure (`dependencies.ts`), the **timing source paths** (`timing.ts`: PTP over segments and boundary clocks, NTP upstreams), the **what-if** of a failure condition (`whatif.ts`), failure domains, scoped device pairs and per-candidate structural impact (`failure.ts`); the **findings' presentation** (`findings.ts`: class, consequence, next step, groups by a shared field); contextual focus (`focus.ts`: VLAN, dependencies, multicast, timing, VRF; `navigationIndex` for Find → Applications, VLANs and VRFs). The **communication identity** (`comm-identity.ts`: the bindings a check chose — source interface, family, destination, port — the handoff to Send network packets with what is carried and what is not, which send carries a check (`runMatches`: its plan, and each message as sent — a host name's family included) and whether an application's run is a question's communication (`appRunProblem`), the comparison of a static result with a simulation run from recorded state only). **Path MTU** (`mtu.ts`: every evaluated path and branch, nested encapsulation). **Capacity** (`capacity.ts`: stated traffic against stated capacity, before and after a failure, without assuming how multipath spreads; per direction on a full-duplex cable, the answer sizes of the responding listener, one MQTT publication per topic; an application's transfer traced between its resolved ends — `communication.ts appAddress`, `applications.ts appFamily`, the client's own source `communication.ts egressSource` (the simulation's routed source choice, statically) — in the state traced). **Execution scopes** (`exec-scope.ts`: what a simulation runs — a communication's paths, a dependency slice, a group, a VLAN, a failure domain — closed over what it needs, its boundary, and the sub-model it runs). **Experiments** (`sim/experiment.ts`: a runner of a saved experiment from a clean start on scenario time, in slices, its observations and the comparison of two runs). **Failover time** (`sim/failover-time.ts`: how long until the network notices a set switched off, measured in a private simulation — it settles, the set goes off at t0, the log's detections (carrier lost, sessions and adjacencies down with the timer they name, redundancy takeovers, LACP members out) and route recomputations are read, static routes are judged by `static-route.ts`, and the affected paths are pinged after every change until they work again; bounded by a horizon, a quiet spell and an engine-step budget, deterministic; `FailoverJob` runs it in slices of the page's time — a generator that yields after a unit of work once the slice's time or unit count is up, so a slice never changes the result — and `cancel` ends it; Analyze's right pane (`ui/onoff-task.ts`) starts one per off set, waits for the On / off view's lost and rerouted pairs, and a new set or model cancels it). **Automatic connections** (`implied.ts`: what the devices' settings and services imply, with each connection's source, the relation that covers it and the servers that can't be resolved; the simulation runs its relations from this list, and the view, the checks and the exports read it; `address-owner.ts`: which device an address several devices have is, one walk for the simulation and the static analysis) and the state of a **communication-matrix row** (`row-connection.ts`: modelled, automatic, not modelled or no connection, and the relation Create relation writes). **Static route verdicts** (`static-route.ts`: ok, withdrawn or blackholed, one rule for the failure analysis, the what-if, the tracer and the simulation). **Whether a path works** (`pair-way.ts`: there and back, one rule for What breaks, Weak spots and the failover time; `any-path.ts`: whether any path works at all) and **what to do where a trace stops** (`remedy.ts`: the text, and the object and field to open). **Clock references and positions** (`reference.ts`: where a clock's time and a consumer's position come from and what a failure leaves of them, one rule for the static analysis and the simulation, where `sim/gnss.ts` adds the time). The checks of a first model's gaps (`checks-unfinished.ts`), of what the ends of a link refuse (`checks-reach.ts`) and of time and position (`checks-gnss.ts`). | `ipmath.ts`, `routing.ts`, `identity.ts`, `trace.ts`, `failure.ts`, `traffic.ts`, `checks-services.ts`, `checks.ts`, `checks-more.ts`, `checks-multicast.ts`, `checks-netservices.ts`, `checks-pppoe.ts`, `addressing.ts`, `focus.ts`, `result.ts`, `snapshot.ts`, `communication.ts`, `names.ts`, `scope.ts`, `dependencies.ts`, `timing.ts`, `whatif.ts`, `findings.ts`, `policy.ts`, `nat.ts`, `comm-identity.ts`, `mtu.ts`, `capacity.ts`, `exec-scope.ts`, `net.ts`, `mac.ts`, `ports.ts`, `relation-profile.ts`, `implied.ts`, `address-owner.ts`, `row-connection.ts`, `lacp.ts` (an aggregate's LACP mode, shared by the checks, the failure analysis and the simulation), `sim/*.ts`, `pair-way.ts`, `any-path.ts`, `remedy.ts`, `reference.ts`, `checks-unfinished.ts`, `checks-reach.ts`, `checks-gnss.ts` |
| `yaml/` | The YAML boundary: the supported YAML subset (parser with line/column positions, comments and styles), the serializer (the inverse), and the format **schema** (which keys exist, in canonical order). Knows nothing about networks beyond key names. | `parse.ts`, `write.ts`, `schema.ts` |
| `validation/` | Turns a parsed YAML tree into a `Model` plus errors and warnings. Every issue is attached to the YAML node it concerns. Structural and cross-reference checks, loopback/IP rules, static routes and link-end tagging, the presentation-only `layout` section, the simulation blocks of devices, VLANs, relations, scopes and zones at their levels (`simulation.ts`), a server's DHCP and DNS services, relays and DNS servers (`netservices.ts`), the analysis section `failure_domains` (`failure-domains.ts`), network policies (`policy.ts`), saved experiments (`experiments.ts`) and saved views (`views.ts`). Then it runs the consistency checks of `analysis/` on the model and attaches each finding to the entry and field it is about. Callable without any UI. Satellite time and position as written is read in `gnss.ts`. | `validate.ts` (the format's rules), `simulation.ts`, `netservices.ts`, `failure-domains.ts`, `policy.ts`, `experiments.ts`, `views.ts`, `reader.ts` (issue collector, typed reader, suggestions), `gnss.ts` |
| `layout/` | Deterministic positions for both views: a canonical, order-independent input built from the model; auto-arrange for the physical and the logical view, and the strategies built on it (Default, Compact, Structured, with the orthogonal routing of `orthogonal.ts`); placement of new nodes (next to placed neighbors; else at a hint, the middle of the visible diagram that `ModelDoc.placeNext` carries for the next change, with the nearest free spot; else a row below everything); the rule "stored positions else auto-arrange". Separates calculated positions from network semantics. | `input.ts`, `physical.ts`, `logical.ts`, `positions.ts`, `strategies.ts`, `text.ts` (width estimate, wrapping), `sizes.ts` (element sizes from their text, including the rows and end labels of ports), `bundles.ts` (the strands of a device pair, grouped by the interfaces they are bound to, with their lanes and labels; the room each port needs), `geometry.ts`, `order.ts` |
| `diagram/` | Presentation: turns model + positions into a virtual SVG tree (`VNode`) for each view, and holds the DOM-free view state (current view, selection, filters, temporary drag positions). Uses `analysis/` for what it shows of the network's behaviour (where a route's next hop is). No parsing, no editing rules, no DOM. | `session.ts`, `multi-select.ts` (several objects selected together: the set and its primary, the selection rectangle's hit test, what moves with a set or a group's frame, the undo label), `physical.ts`, `logical.ts`, `logical-ports.ts` (the ports of the logical view: rows, sides, stacking, stubs and routes), `cable-parts.ts` (a cable's passive parts on its line: each stretch in its medium, converter and adapter pills, connector ticks, part labels; one writer for the screen and every export of the diagram), `legend.ts` (the legend as data, and its SVG form for exports), `networks-box.ts` (the networks relevant to a rendered view, and their overview box for exports), `labels.ts` (multi-line text, collision-free label placement with leader lines), `palette.ts` (the colours of the model drawn per theme, WCAG contrast), `scene.ts`, `style.ts`, `icons.ts`, `doc-badges.ts` (the link icon of an object with documentation links, two stacked boxes for several; the URLs only as data), `drawio.ts` (Export as draw.io: the scenes of both views of the complete model as an uncompressed draw.io file, DOM-free and deterministic; see "draw.io export" below) |
| `editor/` | The editable document (`ModelDoc`): the YAML tree plus undo/redo, dirty state, validation after every change, and **explicit editing operations** (set a field, append to a list, point an endpoint at an interface, switch DHCP on or off for an interface, add or remove a DNS name, rename an id with all references, add a physical or logical interface, arrange one view, move a node, …). Also the layout section and the layout status, and where an object's entry is in a YAML text (`yaml-block.ts`, found through the parsed structure). Which keys of the format name another object is one table (`references.ts`), followed when an id is renamed and when a delete counts what it breaks. | `document.ts`, `tree.ts`, `layout-section.ts`, `yaml-block.ts`, `references.ts` |
| `ui/` | The browser: application shell, canvas interaction (selection, dragging, connecting endpoints), inspector forms and outline, side panels, dialogs, the **workspaces** (`workspace.ts`: Edit, Simulate, Experiments and Analyze share one frame, the left, right and bottom panels around the diagram, one body per workspace in each, one workspace at a time; `app.ts` owns the lifecycle: entering asks before ending running work, Analyze over a simulation pauses it and reads a snapshot, exit restores the editing panels and clears the overlays, loading another model clears every result and pending job through a model generation that late callbacks check), the Experiments workspace's panels (`experiments.ts`: the list, identity, start, scope and sequence; the selected step's configuration; run controls, the pre-run summary, progress, what the run waits for, verdicts and comparison; `duration-input.ts`: the number-and-unit control of every duration, its unit only shown, one canonical value written), an experiment played through the simulation controller (`sim-controller.ts` with the experiment's simulation and its relevance filter: only its traffic drawn, nothing muted, its clock stopping at the end and resting at its notable moments), the **tool windows** for what is not a workspace (`toolwindow.ts`: Saved views and the like; one non-modal window at a time, moved, resized, folded, docked at the bottom in narrow windows, its geometry in local storage; F6 moves between it and the page's regions), the Addressing overview's table and CSV (`addressing.ts`), Trace path's form and hop tables (`trace.ts`), the Focus controls (`focus-window.ts`), the single points of failure's rows (`spof.ts`), kept for the design report since their screen was removed, the Analyze workspace itself (`analyze-controller.ts`: the task in front, the item selected in each, Back, the panels' one layout (fixed left and right widths, a fixed share of the height for the bottom panel), the evidence panel and its diagram actions; it asks the registered tasks for their panels, marks and actions), the Analyze tasks, one module each behind `analyze-task.ts` (`comm-task.ts`: the path trace's question, check, evidence links and simulation handoff; `onoff-task.ts`: the one view with its switches, what breaks and weak spots; `addressing-task.ts`: its Addressing part), Auto-arrange in the toolbar (`arrange-controller.ts`: its options' state, the layout status of the view on screen, running an option), the Experiments workspace (`experiments-controller.ts`: the selected experiment and step, a run in progress headless or played in the diagram, the session's runs and comparisons, its panels, marks and banner line, and the panels' edits of the model's experiments), the parts every Analyze window shares (`analysis-ui.ts`: the context line with Outdated and Refresh, the configured model / snapshot choice, verdict lines and chips, assumptions and limits), the simulation mode's interface (`simulation-mode.ts`: banner text, marker, the failed state), the **protocol simulation** on screen (`sim-controller.ts`: the display clock, the simulation layout's three panels (setup, actions, the docked simulation panel), the in-diagram menus and the same events in the Actions panel; `sim-protocols-ui.ts`: the grouped protocol checkboxes of the Start dialog and the setup; `sim-senders-ui.ts`: the Senders section (summary, filter, quick actions, the checklist by type or group / site); `sim-params-ui.ts`: the parameter sections of the start dialog and the setup; `sim-anim.ts`: the labelled dots as the pacing places them, the arrival pulse, the trail, the sender and receiver marks, and the still picture for exports and reduced motion; `sim-labels.ts`: where labels go, pure; `sim-tables.ts`: the device tables in the simulation panel and the packet inspector), the side panel's splitter (`splitter.ts`), the **command registry** that drives the menus, the keyboard shortcuts and the command palette (`commands.ts`, `palette.ts`), the Help menu's manual and license (`help.ts`; `help-over.ts`: a dialog's **Help** button opens the manual over the dialog, which stays as it was), the one-line toolbar (`toolbar-fit.ts`: the collapse level whose parts fit — Arrange and Filters popovers, the ⋯ and ☰ menus — moving the existing DOM, never rebuilding it), one region at a time in a small window (`region-tabs.ts`: the Diagram · Objects · Inspector tabs of the Edit workspace at 640 px of height or 720 px of width and less), the side panel's tabs in a very short window (`tab-overflow.ts`), the documentation links' pointer text, the menu of an object's several links, the suggestions of an empty link field and the SVG hyperlinks (`doc-links.ts`, the URLs always taken from the model), the examples it can load (`examples.ts`: the public catalog, and the internal examples only the test build registers), local files (reading, writing through a file handle the user chose, download), and the DOM helpers (`dom.ts`: `el`, which most of the UI builds its elements with, and the only code that turns the diagram's `VNode` tree into DOM; the few modules that call `createElement` themselves give model text only to `textContent` or `setAttribute`). Uses the editor's operations and never builds YAML itself. A form field with suggestions is the combobox of `combo.ts`, never a `<datalist>`, which opens only on a second click (the ruleset grid's cells, `suggest.ts`, and an empty documentation link, `doc-links.ts`, have their own list); below 60 % zoom `far-view.ts` replaces the texts of the drawn boxes by names of one size, on screen only. | `app.ts`, `inspector.ts`, `panels.ts`, `dialogs.ts`, `help.ts`, `files.ts`, `dom.ts`, `theme.ts` (Light / Dark, Dark by default), `export-style.ts` (resolved colours for exports), `combo.ts`, `far-view.ts` |
| `app/` | The two entry points: `main.ts` for the released application (`dist/netatlas.html`: the public examples; `#selftest` runs its own self-test, `public-selftest.ts`) and `main-test.ts` for the test build (`build/netatlas-test.html`: it also registers the internal examples and runs the full in-browser self-test, `#selftest`, and the viewport check, `#viewportcheck`). The full self-test (`selftest.ts`) runs named sections in a fixed order, each from a reset, one module each in `selftest/`, which share the checks, the DOM helpers and the captured downloads through `selftest/context.ts`; an exception fails only its section, and `#selftest=<section>` runs one section. Both start the application through `boot.ts`, which also reads the start link's parameters: `#example=` (a built-in example) and `#model=` (a model inside the link, `App.openModelLink`), each with `&view=` and `&mode=view` (view-only mode; the parser, `hashParams` and `wantsViewOnly`, is in `model/model-link.ts`, DOM-free). Checks shared by the self-tests: what is wrong with a drawn diagram (`drawn-check.ts`) and whether the Objects list's headings stand still (`outline-check.ts`). | `main.ts`, `main-test.ts`, `boot.ts`, `public-selftest.ts`, `selftest.ts`, `selftest/*.ts`, `viewport-check.ts`, `drawn-check.ts`, `outline-check.ts` |
| `generated/` | Built from `examples/*.yaml` (the public catalog) and from `test/examples/*.yaml` and `test/fixtures/*.yaml` (the internal test examples and fixtures, imported by the test build only) by `scripts/gen-examples.mjs`, and from `LICENSE` and `docs/img/manual/*.webp` by `scripts/gen-help.mjs` (the license text and the manual's screenshots as `data:` URLs); do not edit. | `examples.ts`, `test-examples.ts`, `help-assets.ts` |

## Allowed dependencies

```
            app ──────────────────────────────────────────────┐
             │                                                  │
            ui ───────────┬──────────────┬─────────┐            │
             │            │              │         │            │
          editor ──┐   diagram ──┐       │         │            │
             │     │      │      │       │         │            │
             │     │      └──► layout ◄──┘         │            │
             │     │             │                 │            │
             │     └──────► validation             │            │
             │                 │    │              │            │
             └───────────► yaml ◄───┘              │            │
                                                   ▼            ▼
             analysis  (imported by validation, diagram, editor, ui, app)
                                                   │
                              model  (imported by every layer except yaml)
```

| Layer | May import |
|---|---|
| `model` | — |
| `yaml` | — |
| `analysis` | `model` |
| `validation` | `model`, `yaml`, `analysis` |
| `layout` | `model` |
| `diagram` | `model`, `layout`, `analysis` |
| `editor` | `model`, `yaml`, `validation`, `layout`, `analysis` |
| `ui` | `model`, `validation`, `layout`, `diagram`, `editor`, `analysis`, `generated` |
| `app` | everything |

`diagram/`, `layout/` and `ui/` never import `yaml/`. There are no
third-party modules at all; imports must be relative, and the build refuses
anything else.

### Rulesets, device settings and the device export

What a device is configured with spans every layer. Each fact has one module
that defines it; the rest read it:

| Part | Defined in | Read or edited by |
|---|---|---|
| **Rulesets** (the communication matrix and the NAT rules) | `model/ruleset.ts` (columns, cell grammar, `rowProblems`), `ruleset-ctx.ts` (what a row's names refer to), `ruleset-values.ts` (a line of meaning per value), `icmp-types.ts`, `nat-ways.ts` (a NAT row's inside and outside) | `validation/policy.ts`, `analysis/policy.ts` and `nat.ts` (the engine), `checks-rulesets.ts` |
| **The ruleset editor** | `model/grid-draft.ts` and `host-draft.ts` (the draft: nothing reaches the model before Apply), `grid-columns.ts`, `column-groups.ts`, `grid-paste.ts`, `rule-suggest.ts`, `rule-plan.ts` | `ui/ruleset-editor.ts` with `ruleset-grid.ts` (the windowed table), `ruleset-hosts.ts`, `ruleset-review.ts`, `ruleset-exchange.ts`, `plan-view.ts`, `propose-ui.ts` |
| **Spreadsheets of rules** (CSV, XLSX; untrusted on the way in) | `model/ruleset-sheets.ts` and `ruleset-import-plan.ts` (what an import would do), on the codecs `rules-csv.ts`, `xlsx-write.ts`, `xlsx-read.ts`, `zip.ts`, `xml-tokens.ts`; `sheet-ids.ts` with `sha256.ts`, `sheet-formulas.ts`, `sheet-look.ts` | `ui/ruleset-exchange.ts` |
| **The host list** (`hosts`) | `model/host-list.ts`, `host-names.ts`, `host-picks.ts` | `validation/hosts.ts`, `editor/hosts-doc.ts`, the ruleset editor |
| **Device settings** (settings, profiles, users, roles) | `model/settings-catalog.ts` (every setting once), `secret-ref.ts` (secrets are references), `starter-profiles.ts`, `service-sources.ts` (where a service leaves from) | `validation/settings.ts`, `editor/settings-doc.ts` and `starter-doc.ts`, `analysis/settings-params.ts` (the values the simulation uses), `checks-settings.ts`, `checks-access.ts`, `checks-time.ts`; `ui/settings-card.ts`, `settings-table.ts`, `profiles-view.ts`, `coverage-view.ts`, `compare-view.ts`, `roles-view.ts` in `config-window.ts` |
| **VPN, VRFs and fabric** | `model/vpn-params.ts`, `vrfs.ts`, `fabric.ts`, `analysis/mlag.ts` | `validation/vpn.ts`, `ports-vrfs.ts`, `routing-settings.ts` (with `nodes.ts`, which finds an entry in the YAML); `analysis/checks-vpn.ts`, `checks-fabric.ts`, `vpn-fill.ts`; `ui/vpn-card.ts`, `vrf-list.ts` |
| **Unmanaged switches** | `model/unmanaged.ts` (what one can't have) | `validation/validate.ts`, `editor/switch-doc.ts`, `analysis/checks-unmanaged.ts` |
| **The device export** | `analysis/device-config.ts` with `device-config-rulesets.ts`, `device-config-relations.ts`, `device-config-fabric.ts`, `device-config-settings.ts`, `device-config-gnss.ts`; [DEVICE-CONFIG.md](DEVICE-CONFIG.md) | `editor/device-config-yaml.ts` (the YAML), `ui/device-config-dialog.ts`, the comparison of two models |
| **A device's Edit form** | `model/form-parts.ts` (which categories, services and protocols, and what is *Not used by this device*), `analysis/device-summary.ts`, `field-suggest.ts` | `ui/inspector.ts` with `form-kit.ts`, `form-host.ts`, `form-network.ts`, `form-security.ts`, `form-equipment.ts`, `form-gnss.ts`, `service-rows.ts`, `suggest.ts`, `binding-note.ts`; `ports-dialog.ts` (*Edit several ports…*); `editor/form-doc.ts` |

### Automatic connections

What settings and services imply (syslog, NTP, AAA, SNMP, CAPWAP, DNS, DHCP
relay) is worked out once, in `analysis/implied.ts`, and never written to the
model or the layout. It reads the clients from `service-clients.ts` and, where
several devices have a server's address, the owner that routing leads to from
`address-owner.ts`. The simulation, the checks and the exports read the same
list; `diagram/auto-lines.ts` draws it, and `ui/auto-controller.ts` with
`auto-conn.ts` and `server-links.ts` shows it in the app.
`analysis/row-connection.ts` (with `row-connection-text.ts` for the
spreadsheet) says for each matrix row whether a relation or an automatic
connection carries it. *Keep as relation*, *Create relation* and *+ Add server*
(placed by `analysis/server-place.ts`) are edits in `editor/connections-doc.ts`.

### Comparing two models

*Compare with model…* and `npm run diff` read one core. `analysis/model-diff.ts` lists what was edited: it compares the
parsed trees that `loadModel` returns (the caller loads both files, since `analysis/` may not import `validation/`),
matches objects by id, reports a ruleset's moved rows and keeps `layout`, `views` and `show_attrs` apart. A new key of
the format is compared without a change there; a new list of objects gets an entry in `LISTS`, or it is compared as one
value. `analysis/diff-parts.ts` holds what the functional differences share with it: which rows moved, and how a value
is shown without its secrets. A file with errors is compared too, so a secret written as text can be in the tree: show
a value only through those functions. Whether a device's configuration is blocked is decided by `exportDevice`
(`analysis/device-config.ts`), for the export and the comparison alike.
`analysis/functional-diff.ts` runs the same analyses on both models (service dependencies, each device's export, the
consistency findings, the weak spots) and compares the results. The weak spots take seconds on a large model, so the
window counts them in slices (`WeakSpotsDiff`) and fills in their part (`completed`); the script waits for them. The words
of a weak spot are in `weak-text.ts`, for Analyze too. `functional-diff-text.ts` and `comparison.ts` hold the words, and the
HTML and CSV files, that `ui/compare-models.ts` and the script share.

### The simulation facade

The protocol simulation (`analysis/sim/`) is reached through its facade,
`simulation.ts`. The engine and its protocol modules are internal, and
`test/architecture.test.mjs` enforces who may import what from `sim/`:

| Importer | May import from `analysis/sim/` |
|---|---|
| `ui`, `app` | `simulation` (the facade; it re-exports the few names the presentation reads, such as `fmtSec`, `TestKind`, `travelScale`), `types` (the records it reports), `pacing`, `experiment` (the Experiments runner, a facade of its own), `failover-time` (Analyze's failover timeline, measured through `Simulation`'s public methods), `test-plan` (the Send test the form edits), `params` and `attrs` |
| `validation`, `editor` | `params` and `attrs`: the registry of the format's simulation attributes |
| `analysis` outside `sim/` | type-only imports: the diagnosis and the communication identity name the simulation's result types, `listeners.ts` its `ParamValue` |
| `diagram`, `layout`, `model`, `yaml` | nothing |

The UI reads the simulation's state through `Simulation` methods
(`stateVersion`, `simDevice`, `isOff`, `isCabled`, `portStatus`, `flapOf`,
`clock` for the pacing, `stateTables`, `querierRoles`, …). The engine and the
sub-simulators (`engine`, `protocols`, `transport`, `multicast`, `netsvc`,
`apps`, `mqtt`, `ipv6`, `ntp`, `opaque`, `ptp`) are `private` fields of
`Simulation`, so the compiler rejects any other way in; the architecture test
keeps them private and forbids bracket access around it. `sim/`'s own
modules that drive the engine (the Experiments runner) get it from
`sim/internals.ts`, which is not in the facade. Unit tests, plain
JavaScript, may still read the fields: `private` binds the compiler only. What the static
analysis shares with the simulation (the network and `l2Domain`, the port
grammar, a device's listening ports, a relation's profile) lives in
`analysis/` core modules that `sim/` imports, never the other way round.
The allowlists should shrink: `params` and `attrs` are a candidate to move
out of `sim/`.

## Design decisions and trade-offs

* **The YAML tree is the document.** Editing changes the parsed tree in
  place, and export serializes that tree. This is what preserves comments,
  key order, quoting, unknown keys and attributes that no view shows.
  The typed `Model` is *derived* from the tree after every change, by
  validation, and is used for drawing and checks.
  *Trade-off:* editing operations work on paths into the tree rather than on
  typed objects. The UI still never constructs YAML: it calls `ModelDoc`
  operations and only reads the tree through the `DocNode` alias.
* **One format schema.** `yaml/schema.ts` lists the keys of every mapping
  kind in canonical order. Validation (unknown keys), the editor (where new
  keys go) and the inspector ("other properties") all use it. Any other key
  is an "unknown key" error with the closest known key as a suggestion; it is
  never read or converted, and the file keeps it. There is no compatibility
  layer for earlier development versions of the format.
* **Configured versus derived.** A fact is stored in one place in the YAML
  tree. Whatever follows from it is computed by `model/derive.ts` from the
  typed `Model` (cached per model object, and a new model is built after
  every edit), and is only ever displayed: network members, the VLAN of an
  interface address, the difference between the networks of a link's two ends, the ports carrying a VLAN interface's networks. No
  editing operation writes a derived value, so it can't go stale or
  contradict its source. The typed `Network` has no member list and the
  typed `Interface` no VLAN, so nothing can read a stored copy by mistake.
  Membership (IP containment, derived), port VLANs (layer-2 carriage,
  configured per port or aggregate, by VLAN ID; the networks a cable
  carries and a VLAN interface's bridge ports are derived from them) and a
  relation's `over` (its underlay, configured) are separate facts; none is
  derived from another.
  *Trade-off:* membership is recomputed for the whole model after each edit
  (addresses × networks); that is well inside the time validation already
  takes.
* **Interfaces are flat, in two lists.** `Device.interfaces` holds the
  physical interfaces and `Device.logical` the loopback, virtual and tunnel
  interfaces; nothing is nested and there is no generic parent. Both lists
  share the per-device id namespace, so `index.interfaces` and
  `device:interface` references are flat too. An association is a field of
  the kind of interface it belongs to (`members`, `vlan`, `source`,
  `destination`) or is derived in `model/derive.ts` (`interfaceVlans`,
  `interfaceNetworkPorts`, `associatedInterfaces`): the ports of a VLAN
  interface come from the link ends and are never stored. The editor
  addresses an interface by its document path (`interfaceEntries()`).
* **Virtualization is derived, never stored twice.** A guest names its
  `host`; everything else follows from that and the host's services:
  `model/virtual.ts` answers what runs where (guests, port groups, a vnic's
  virtual switch, a veth's network, the derived bridge interfaces) and is
  read by validation (`validation/virtual.ts`), the checks
  (`analysis/checks-virtual.ts`), the related objects and Find. The
  physical view nests a host's interior (`layout/virtual.ts` for its
  geometry, `diagram/virtual.ts` to draw it) inside the host's box, so the
  layout positions hosts only; the logical view adds each bridge or overlay
  network as a network scoped to its host (`withVirtualNetworks`, a view
  of the model, never the model itself). The path tracer resolves where an
  interface meets the cables (`analysis/trace-virtual.ts`); the protocol
  simulation expands the virtual switches and container networks into
  bridges and virtual links (`analysis/net.ts expandVirtual`), so the
  engine forwards, fails over and restarts with the machinery it has.
* **Display order is not file order.** `model/order.ts` sorts names for
  display (editor cards, details, loopback chips, the networks box). The
  lists in the model and in the YAML tree keep the file's order, so viewing
  can't rewrite a file.
* **Themes are tokens; exports carry values.** Every colour of the
  application is a CSS custom property, defined once per theme (`:root`
  and `:root[data-theme="dark"]` hold the dark ones, the default;
  `:root[data-theme="light"]` the light ones). `ui/theme.ts` sets
  `data-theme` on `<html>`, so a switch repaints without re-laying out
  anything; the bundle runs in `<head>` and sets it before the body is
  parsed, so a stored Light theme is in effect at the first paint. Colours that come from the model (media,
  protocols) are attributes of the scene; `ui/dom.ts` passes them through
  `diagram/palette.ts` for the theme in effect when it creates the elements.
  An export clones the scene into the page, reads the styles the browser
  computed for it and writes them as plain attributes, then drops the
  stylesheet: the file shows the theme on screen in any viewer.
  *Trade-off:* the export needs the DOM (it can't be produced in Node), and
  its file carries every resolved value instead of shared rules.
* **draw.io export.** `diagram/drawio.ts` turns the scenes the views
  render (the `VNode` trees, read by their `data-ref`s and classes, and the
  cables' routes) into draw.io's XML, without the DOM: one page per view,
  drawn from a fresh `Session` of the complete model (its stored layout;
  never the window's filters, focus or simulation), then one page per
  saved view, drawn on a fresh `Session` with the view applied by
  `diagram/saved-view.ts`, the code that opens a view on screen
  (`App.openSavedView`). Each page gets the legend and the networks
  overview the SVG export draws (`exportBoxes`, with the legend's file-ordered
  parts sorted by name), as containers of plain text and swatch images on
  a top layer "Legend". A group and a device
  are containers; a device's rows and ports are its children; every line
  is an edge fixed to the exact point where the scene ends it (`exitX`,
  `entryX`), with the drawn corners as waypoints. Colours are the light
  theme's, written out; model text goes only into XML-escaped attributes,
  never into a `style`. Labels are plain text (`html=0`), but draw.io
  renders a `tooltip` as (sanitized) HTML, so tooltips are HTML-escaped
  first (`htmlText`); layer names are plain text in draw.io's viewer and
  editor, and so are page names (tabs, menus). Links only through `model/doc-link.ts`, and only absolute ones
  (draw.io resolves a relative `link` against its own address). A
  relation's `attrs` stay out of the file, as they stay out of the
  pictures. A cable's passive parts are read from the marks the screen
  draws (`diagram/cable-parts.ts`, the same scene): a stretch is an edge in
  its medium over the cable, a converter or adapter a boxed label and a
  connector a bar, both children of the cable's edge so they move with it;
  a split is its fork's box and one edge per leg. Ids come
  from the scene's references, and siblings are sorted, so the file does
  not depend on the order of the model's lists (`test/drawio.test.mjs`).
  *Trade-off:* the writer follows the scene's class names, so a new kind of
  drawn element must be added to it; until then it is named in the
  export's message (`lost`), never dropped silently. One way only: nothing
  is read back from a draw.io file.
* **Standalone documents: one tree, two writers.** `model/doc-tree.ts`
  is the document tree: frozen nodes (text, emphasis, spans, links,
  paragraphs, notes, headings, lists, pairs, tables, figures) made only by
  its builders, which check what a writer trusts (slugs for ids and
  classes, documentation links through `docHref` and absolute, row
  lengths). A string is always a text node; no node holds markup. Two
  DOM-free writers read it. `model/html-doc.ts` writes one HTML file: a CSP
  `<meta>` (inline styles and `data:` images only), inline screen and print
  CSS, a table of contents; text escaped, invisible and bidi characters
  shown as `⟨U+XXXX⟩` marks (the marks `markInvisible` gives a CSV cell).
  `model/pdf-doc.ts` (with `pdf-file.ts`, `pdf-pages.ts`, `pdf-text.ts`,
  `pdf-fonts.ts`, `pdf-vector.ts`, `pdf-deflate.ts`) lays the same tree out
  on A4 pages: the standard 14 fonts with their AFM widths, WinAnsi text
  with `<U+XXXX>` marks, contents with page numbers, an outline, repeated
  table headers, deflate, and a fixed object order, so the same model gives
  the same bytes. A figure's diagram reaches the PDF as a
  `model/vector-picture.ts` list (absolute M/L/C/Z paths and texts) that
  `ui/vector-walk.ts` makes from the SVG `App.documentPicture` draws; what
  it can't carry is named, never dropped. `test/snapshots/documents.json`
  pins the HTML of every public example. Two documents use them. The **design report** (`ui/design-report.ts`)
  calls the analyses that already exist (addressing overview, single points
  of failure, capacity, the findings' presentation) and sorts
  every list by a total order, so it never follows the file's order; it is
  DOM-free and takes its diagrams as SVG text. `App.documentPicture` draws
  each page (Physical, Logical, each saved view through
  `diagram/saved-view.ts`) on a fresh Session in the Light theme off screen,
  as the SVG export does, and the HTML report embeds it as an `<img>` with a
  `data:` URI: an SVG shown as an image runs no script and loads nothing,
  and its text never becomes part of the page. The **cable and port plan**
  (`analysis/cable-plan*.ts`) builds its rows DOM-free (a cable's parts and a
  split's legs through `model/cable-parts.ts`), writes CSV through
  `model/csv.ts` and the HTML and PDF on the same tree. *Trade-off:* a report of a
  large model is large (each diagram is base64 SVG), and the report states
  structural single points of failure only: their service impact
  is not evaluated.
* **One layer scale.** Every `z-index` of the stylesheet is a token of
  one scale in `:root` (diagram < overlays < panels < toolbar < menus /
  popovers < tooltips < dialogs < announcements); only small local orders
  inside a component are numbers. The page's regions (the top bar, the
  canvas, the simulation panel) are container-query containers, and
  `container-type` makes each a stacking context, so a z-index counts only
  inside its region: each region is therefore given its layer on the scale
  itself. `test/zorder.test.mjs` checks the scale and, with
  `elementFromPoint`, that every menu is on top during a simulation.
* **Exports describe the rendered scene.** The legend and the networks box
  of an SVG export are computed from the model *and* the scene that was
  rendered (`sceneRefs`), so they list what the picture shows, including the
  effect of filters.
* **A filtered view is a filtered model.** Showing some devices builds a
  sub-model (`model/filter.ts`) with its own index and no reference to
  anything left out, and the session draws that instead of the complete
  model. Renderers, legend, networks overview and export need no notion of a
  filter, and the relevance rules live in one place. Its positions are the
  auto-arranged layout of the sub-model plus the user's moves, kept per view
  in the session (`diagram/session.ts`) and never handed to the document,
  so the YAML file can only ever hold the complete diagrams' layout.
  *Trade-off:* the sub-model is rebuilt after every edit while a filter is
  active (cheap: it is a selection plus a new index).
* **The simulation is one causally connected stack.** What a higher layer
  shows rests on what the layers below did, at the moment it happened:
  - *Layers 1–2 per hop.* A frame's arrival at a device is an event of its
    own: the device decides then, with its state then (`engine.ts`).
  - *Routing is learned, per instance.* Each router keeps one database per
    routing instance — a protocol in a VRF — with one record per origin
    (that origin's adjacencies of the instance and its interfaces, with a
    sequence number; `protocols.ts`); a record travels only in that
    protocol's advertisements, over that instance's sessions, and is taken
    only when the protocol's state machine allows it (`Behaviour.learns`).
    RIP keeps its own distance-vector tables instead (`rip.ts`), which the
    route computation takes as they are (`RoutingCtx.dv`). A router
    computes its routes from what it has, after its route recomputation
    delay. `RoutingCtx.at` gives every router its own state, so a lookup at
    a router uses its installed routes — in the simulation and in an
    analysis snapshot. A router's own interfaces are read live in its own
    lookups.
  - *Knowledge comes by messages.* A device knows another's state only by
    what it received: a BFD peer's intervals, a PIM neighbour's DR
    priority, an RP candidate's Bootstrap (until its holdtime), an NTP
    server's stratum, an OSPF DR's record of its neighbours; an IKEv2 end
    deletes its own SAs by its own DPD, never the peer's.
  - *One TCP.* `sim/tcp.ts` is a connection end's byte stream (sequence
    and acknowledgment numbers, retransmission ranges, out-of-order
    segments, each message delivered once) and the one notation of its
    flags (`tcpFlagsText`: [S,A]); `transport.ts` sends its segments, every
    label and log line from the segment's own header, and draws a
    relation's segments along the relation in the logical view; BGP, LDP,
    HTTPS, SSL VPN and MQTT run over it (`proto-tcp.ts`, `mqtt.ts`) instead
    of imitating TCP, and no other module makes a TCP header.
  - *Each router's own context.* The PIM RP (`analysis/pim-rp.ts`, shared
    with the checks), the path MTU (per device, VRF and destination), the
    firewall sessions and NAT translations (per VRF), the source address
    (after the route, in its VRF).
  - *One clock.* Everything repeats on the simulated clock (streams and
    applications of Network events too): the pacing changes how fast it is
    shown, never what exists.
  - *Each object its own random stream.* Jitter, loss and the other draws
    come from a stream per device or cable, seeded by the model's title and
    its id; generated MACs from the title and the interface: adding an
    unrelated object changes no one else's timeline.
  *Trade-off:* a router's records are a per-router abstraction of the
  protocols' databases (not LSAs or BGP paths field by field): the
  prefixes an origin advertises are computed from its configuration given
  the adjacencies the records say are up.
* **A result says what it is, and stays as computed.** Every Analyze task returns its verdict in one vocabulary (`analysis/result.ts`) with the context it was computed on and its coverage. A path trace is computed when the user asks (Trace path), never behind their back: an edit marks it outdated (by the model's fingerprint, so moving a node does not), Refresh computes it again. The one view is the answer for the model on screen: a switch or an edit computes it again, and the failover time is restarted. A snapshot of a running simulation is frozen when it is taken; a tool that can't evaluate one correctly says so instead of blending the simulation's state with a what-if.
  *Trade-off:* the user presses Refresh after editing a traced model; in return a trace being read never changes under the reader.
* **Analyze: one view and a path trace.** The workspace has two tasks (`ui/workspace.ts`). The one view (`ui/onoff-task.ts`) shows at once what is on and off (the left panel: a switch for every device, cable and interconnect, a view state with its own undo and redo, never a model edit), what breaks (the right panel's top: paths lost, rerouted and kept, from `analysis/onoff.ts` over `failure.ts`'s simulate), the weak spots (below it: `singlePointsOfFailure`, each with a Turn off that flips its switch) and the addressing (the bottom panel: `addressing-task.ts` over `ui/addressing.ts`, each network collapsed until its row is opened). The path trace (`comm-task.ts`, with the builders of `trace.ts`) keeps the three panels — question, answer, evidence (`ui/evidence.ts`) — and opens from `T`, the Analyze menu or a device's right-click menu. `AnalyzeController.render` mounts a task's parts in the workspace's one layout (`render('sides')` redraws the left and right panes only, so a toggle keeps the addressing as it is). The diagram's marks of the one view are `an-off`, `an-lost` and `an-new` (`AnalyzeController.marks`, set in `App.applyHighlight`). Rendering and selecting compute nothing; only a switch, the question's action and Refresh do. The removed screens' model keys (`demands`, `failure_domains`, `experiments`) stay valid; `ui/spof.ts` keeps only the rows, text and CSV that the design report and its tests use. Focus is a view aid of the diagram in a tool window, not a task.
* **What-if: the same engine, exact refs.** The one view's switches hold exact refs (`device:core-a`, `link:uplink-b`) and `analysis/onoff.ts` runs `failure.ts`'s `simulate` on them, then traces the ordered device pairs (at most 600, the same pairs every time) before and after with `pair-way.ts`, the one definition of a working path that Weak spots (`WeakSpotsJob`) and the failover time share: there and back, between the addresses the simulation would use. A pair whose way touches nothing that is down is kept without tracing it again, one that takes the same way as before is kept too, one that works another way is rerouted, one that no longer works is lost. Nothing is changed, saved or timed; the failure analysis models the propagation as it always did. An interconnect is switched like a cable: a power line through `powerlessUnder`, a data or signal line through `wireLosses` (`wire-loss.ts`), which What breaks and the weak spots share; its data connections are the ways of `opaqueRoute`, the ones the simulation's illustrative data takes.
* **Device view: one device in a pop-up.** `analysis/device-neighbours.ts` (DOM-free) gives a device's facts and its neighbours: on a cable the far port's addresses (an aggregate member's from its aggregate; none is *L2 only*), parallel cables and aggregates as one connection with their count, the devices on its interconnects; in the Logical view the peers of its relations, with the peer endpoint's addresses (a tunnel's source; a device endpoint's address on a shared subnet, else its router ID). A point-to-point interconnect is followed through `channels` (`model/cable-parts.ts`): a split's trunk end reaches each leg's end, one line per leg, and a leg's end only the trunk end; a line names its cable's parts from the device outward (in short and, with `partsLine`'s words, in full). `diagram/device-view.ts` draws it as a scene (two columns of cards, or one below about 950 px) that `ui/dom.ts` renders, and `ui/device-view-dialog.ts` shows it in the page's modal dialog with its own history (re-centre, Back) and a Physical / Logical switch. It is read-only: nothing of the model, the diagram's view, selection or saved views changes. `App.openDeviceView` is the one entry: the `V` command, the device's right-click menu and the Edit form's header call it.
  *Trade-off:* the one view redraws its two side panes on every switch (not the addressing), and the what-if traces up to 600 pairs again each time; a typed search only redraws the list.
* **Evidence is recorded where it is decided; a diagnosis only reads it.**
  The boundary that decides an outcome records it as data on its own log
  line (`note`'s `ex`, never a pending slot another line could take): a
  drop's cause (`DropCause` in `analysis/sim/types.ts`: its kind, the
  packet id, the packets inside an outer one, its sender and session, the
  outer header, the interface, MTU, next hop, relation, cable, or the
  policy's device, rule and default) is set by the engine or the firewall
  filter that dropped it; a RST or ICMP error carries the decision it
  reports and its sender's reason; a test's outcome (`TestOutcome` in
  `analysis/sim/transport.ts`: its kind, the device that answered and why,
  every drop of its exchange marked when it was one of its attempts, how
  far back the log reached), its waits (met or not), retransmissions and
  DNS queries by the transport that ended or held it; an equal-cost choice
  by the forwarding that made it; a state change of an interface, cable or
  session as a `Transition`; an MQTT publication's fate in its record
  (`MqttPublication`, `analysis/sim/mqtt.ts`). What a packet released from
  a queue or a wait sends and notes belongs to its own exchange
  (`Engine.ownExchange`). `analysis/diagnosis.ts` builds the answer to a
  communication question from the communication check and these records
  (`Simulation.runEvidence`, `appEvidence` and `mqttEvidence` hand them
  over, scoped to the run asked about, without running anything): it
  never parses an event's text and never reconstructs the past from the
  current tables. It answers apart whether the run finished, what was
  observed and whether its cause is established; each link of its
  evidence chain says whether it is a recorded cause, contributing, a
  prerequisite (with the recorded transition behind it), a related
  observation or not established. Runtime references name their
  execution (`Simulation.exec`), so a later simulation's reused numbers
  never answer them.
  *Trade-off:* a cause the engine does not record (protocol-internal and
  TCP-sequence drops still say only text) stays *not established* in a
  diagnosis instead of being guessed from the words; the records are
  bounded by the log's, the packets', the publications' and the test
  list's retention, which a diagnosis says.
* **A tunnel layer has its own identity.** `trace.ts layerEnds` resolves
  each layer of a tunnel stack: the tunnel's ends for its first, a
  relation carried between other addresses (IPsec between WAN addresses
  under GRE between loopbacks) its own ends, family and VRF. The tunnel-MTU
  budget, the static path MTU, Trace path (the outer packet routed by the
  outermost layer's ends) and the simulation (each header between its
  ends, keepalives too) all read it; `endpoint-order.ts` is the one order
  in which a device's interfaces stand for it as an address (an ordinary
  interface, a loopback, a container bridge's), each consumer keeping its
  own adapter for usability.
  *Trade-off:* a layer's ends come from the model's static addresses (a
  lease is not known statically); a relation without interfaces rides the
  tunnel's own ends.
* **One rule for which end opens an IPsec tunnel.** `analysis/tunnel-opener.ts`
  reads `initiate` of both peers and the relation's order; the simulation's IKE
  and Trace path both ask it, so a stateful policy or a NAT on the way judges
  the same first packet on both sides.
* **One definition of what an encapsulation adds.** `analysis/encap.ts`
  states each tunnel format's bytes (outer header of the tunnel's family,
  outer UDP, header, padding, trailer, inner Ethernet) with the format it
  assumes; the static path MTU, the tunnel-MTU check, the MTU suggestions
  and the simulation's packet lengths, tunnel MTU, PMTUD relay and TCP MSS
  all read it, so the same packet has the same size statically and at run
  time. The outer protocol and ports stay `trace.ts tunnelOuter`'s.
  *Trade-off:* one format per protocol (ESP with AES-CBC and HMAC-SHA1-96,
  GRE without a key …): a device with other options differs by a few bytes,
  which the result's assumptions say.
* **What runs, what is drawn and what is evaluated are three things.**
  A simulation's execution scope (`analysis/exec-scope.ts`) decides what
  runs: a sub-model of the scope's devices, closed over what they need
  (the routing domain whose routes they use, the switches between, their
  DHCP and DNS servers, gateway-group members). The devices outside are not
  run — never frozen and shown as participants — and traffic towards them
  is logged where it leaves the scope. The diagram's filters, focus,
  collapsed groups and saved views decide only what is drawn; an analysis
  evaluates what it was asked for.
  *Trade-off:* a scoped run can differ from the entire model where the
  scope cuts a dependency it did not see; the scope lists what it added and
  its boundary so that this can be judged.
* **Experiments run on scenario time only.** A saved experiment
  (`analysis/sim/experiment.ts`) starts a new simulation of the model and
  advances it on the simulated clock, in slices of the page's time, so a
  run is repeatable and comparable with the previous one. Real-time
  streams are no experiment action.
  *Trade-off:* behaviour that depends on the browser's real time is out of
  an experiment's reach.
* **One place for network logic.** Everything that reasons about the
  network (route resolution, address arithmetic, the consistency checks)
  lives in `analysis/`, works on the typed `Model` and returns plain data.
  Validation, the diagram, the editor and the UI call it; none of them
  re-implements a part of it. Its results are sorted by values (prefix,
  distance, interface id, address), so they never depend on the order of
  the YAML file.
* **Checks are findings, not format errors.** The format's rules make a file
  valid or not; the consistency checks describe the network and never block
  anything. Validation runs them on a valid model and attaches each finding to
  the YAML entry and field it is about (`Issue.check`, `Issue.refs`), so the
  Problems tab, the Edit tab and "jump to" treat them like any other issue,
  in their own list (`LoadResult.findings`).
* **Positions are separate from semantics.** Positions live in the optional
  `layout:` section, are only warnings when broken, and never change the
  model. Auto-arrange is a pure function of a canonical input
  (`layout/input.ts`), so YAML order, comments and manual moves can't affect
  it. The layout status is derived by comparing stored positions with that
  result (see `docs/FORMAT.md`). The strategies (`layout/strategies.ts`) are
  functions of the Default result, so they inherit its determinism; which
  one a view "is arranged with" is found by comparing positions, never
  stored.
  *Cost:* arranging a large view takes seconds, so the status is never
  computed on the way of an edit. `ModelDoc` keeps each strategy's result
  per view and layout signature (the last four, so undo and redo find
  theirs; Compact and Structured from the Default kept,
  `strategyFromDefault`), and the layout input, the displayed positions and
  the view's nodes once per model. `arrangedWithKnown` /
  `layoutStatusKnown` (and the session's `filtered…Known` for a filtered
  view) only compare results already computed and say "pending" for what
  is missing; `settleLayoutStatus` computes it. The UI settles a view of at
  most 40 nodes at once (every example; the self-test's own 96-device model
  is larger); a larger one shows a neutral pending state (no option
  pressed, every option available, `aria-busy`) and is settled 400 ms later
  (`ArrangeController.updateStatus` in `ui/arrange-controller.ts`, `ui/layout-status.ts`). That one settling shows
  the view exactly, never pending again, and the timer never re-arms from
  its own run: every pending state ends. Running an option decides exactly
  (`arrangedWith`). *Trade-off:* a large view's status appears a moment
  after an edit, and computing it still takes the main thread then.
* **Modified is a comparison, not a flag.** `ModelDoc` keeps the text it was
  opened or last saved with; the model is modified when its export differs.
  Undo back to the saved state is therefore unmodified, and a save records
  the text that was actually written. Whether the model is linked to a file
  (a writable handle), its displayed name and its modified state are three
  separate pieces of state in `ui/app.ts`.
* **A connection is a draft until it is created.** Choosing two endpoints in
  the diagram only opens a form (`Editor.draft`); the model is changed once,
  by `ModelDoc.addConnection`, when the user creates it. The rules for which
  endpoints may be connected live in `model/connect.ts`, next to the
  validation they mirror, so the UI and the tests share them.
* **One definition of every size.** `layout/sizes.ts` turns text into
  wrapped lines and element sizes. Auto-arrange reserves exactly those sizes
  and the renderers draw exactly those lines, so text fits its box without
  either side measuring fonts. Widths are estimates from character classes;
  that is what keeps the layout identical across browsers.
  *Trade-off:* a little spare room in every box, and no pixel-exact fit.
* **A binding is drawn as a port.** An endpoint that names an interface
  binds its relation or link to it, and the renderers attach the line there
  and nowhere else: `diagram/logical-ports.ts` finds the row of the
  interface by its id (`deviceRows`), puts a port beside it, and routes the
  strand from port to port; the physical view puts the cable end on the port
  of that interface (`layout/physical.ts`). Nothing is matched by position
  or index. Relations are grouped into strands by their bindings
  (`layout/bundles.ts`), so a relation is nested in a tunnel's tube only when
  both run between the same ports. The room ports need (row heights for
  their lanes and end labels, the reach of stubs and labels beside a box) is
  part of the layout input, so Auto-arrange leaves it and stays a function
  of the model. *Trade-off:* rows with ports are taller and the logical
  diagrams larger; routes are computed at render time (sides, stubs, corners
  around boxes), like labels, so they follow dragged nodes.
* **A model travels in the link's fragment, through a DOM-free codec.**
  `model/model-link.ts` encodes the YAML text as `m1.` plus the base64url of
  its deflate-raw bytes (the platform's `CompressionStream`; no inflate of
  our own) and decodes it for `#model=`. The version prefix lets a later scheme
  change the format. The input is untrusted: the parameter has a length cap
  (1 MiB), the inflate is a stream that stops as soon as its output passes
  2 MiB (`MAX_INPUT_BYTES`, the size of a model file), so a decompression
  bomb of a few KB cannot fill memory, base64url is strict (one spelling per
  value) and the text is decoded as UTF-8 with `fatal`. `decodeModelLink`
  never throws: it returns `{text}` or `{error}`. A decoded text goes through
  `App.loadText`, the load of any file, so it is validated the same way;
  it is loaded with the `example` origin (no file handle, a plain name,
  Save model as… asks where). The fragment never reaches a server and the
  CSP's `connect-src 'none'` is untouched. *Trade-off:* a link is long
  (about 1.3 characters per compressed byte), so a large model is better
  a file.
* **A YAML file on a web server opens through a separate redirecter, never
  through `netatlas.html`.** `tools/netatlas-open.html` is a static page
  kept in the repository (not built from `src/`, not a release asset). With
  a usable `?model=` it redirects at once (`location.replace`); without one,
  or with a value it can't use, it shows a landing card (the model from a
  same-server list file, `models.json` or `&list=`, parsed by `parseList`:
  256 KiB, 500 entries, texts cleaned and capped, entries off the server
  left out; the view; the mode; preselected from the address), whose
  button forwards with `location.assign` so Back returns to it. Both paths
  build the link with the same `modelLink`: the file from the loader's
  folder or below only (`inFolder`, for `model`, `list`, the list's entries
  and the typed path: the given text refused on any dot segment in any
  spelling, a leading `/` or `\`, an encoded `/`, `\` or NUL, then the
  resolved URL checked again with `sameServer` and a prefix test on its
  path; `app` keeps the same-origin rule, `sameServer`, and its query and
  fragment are dropped as in `linkBase`), at most 2 MiB read as a stream, UTF-8
  checked, then `app#model=m1.…&view=…&mode=view`. Its encoder is a copy of
  `encodeModelLink`; `test/open-loader.test.mjs` pins it against
  `decodeModelLink` and pins its CSP's script hash. Its CSP allows
  `connect-src 'self'` and that one script; the CSP covers fetches only,
  so the forwarding rule is the loader's own origin check. An address with
  a user name or password is refused, no `Referer` is sent
  (`no-referrer`), and messages never repeat a parameter as written (an
  address only as its parsed `href`, controls replaced), so a link cannot
  put its own text on the server's page. *Trade-off:* a second copy of
  the link format to keep in step (the test fails when they differ), in
  exchange for `netatlas.html` keeping `connect-src 'none'`.
* **View-only mode is the edit lock plus a read-only reason.** `App.viewOnly`
  is a flag of the application, not of the model. `App.syncLock` builds the
  combined state from it and the simulation: `ModelDoc.lock` carries the
  reason (view only wins over the simulation's) and `ModelDoc.readOnly`
  refuses every edit in `change()`, also those a simulation allows (a device's
  Simulation settings), and holds undo and redo. A simulation's start and end
  therefore never lift it; opening, closing or replacing the model clears
  the flag (`openDoc`, `closeModel`), and the link's own load sets it
  afterwards. Drags (device and port) are not started, Save and Save as
  refuse with the reason, and the UI places that paired the lock with the
  simulation (the Edit tab, the YAML tab, the Objects list's buttons, undo's
  label) name view only. *Trade-off:* a flag in the page, so it is a
  convenience (anyone can drop `mode=view` or choose Allow editing).
* **The model may pin a port's edge; the layout still chooses the rest.**
  `model/port-sides.ts` holds the format's `port_sides`, `side` and
  `logical_side` (presentation only: no analysis reads them) and
  `portSideMap`, the pins by device. The Physical view picks a port's edge
  in one function, `portSide` (`layout/physical.ts`), called from
  `layoutPorts`, which every caller shares (the default layout, the box
  sizes, the strategies' label room, the diagram with its interconnect
  ports): the port's own `side` first (an aggregate's for its members),
  else the edge facing its peer when `port_sides` allows it, else the
  allowed edge with the largest dot product of its outward normal and the
  direction to the peer (ties: right, left, bottom, top). Spreading, box
  growth, lining up and routing run unchanged after the choice; the routes
  already leave a port outward and go around its own box, so a port that
  faces away needs nothing new. The pins enter the layout input
  (`LayoutInput.portSides`) only when a model writes some, so a model
  without them has the same signature, layout and scenes as before (the
  Default-layout snapshot pins it). Each placed port records its automatic
  edge (`PortPos.auto`, `Session.autoPortSide`), which the drag needs to
  tell "back to automatic" from a pin. The Logical view keeps its own key,
  `logical_side`, so pinning in one view never moves a port in the other:
  `diagram/logical-ports.ts` narrows a strand's or spoke's candidate sides
  to it and takes the cheapest route among what is left.
  *Trade-off:* a pinned port can face away from its peer, which makes its
  cable longer; that is the user's choice, and the routing handles it.
* **Non-IP interconnects are a separate graph.** Opaque ports
  (`stack: opaque`) live in `Device.opaquePorts`, never in its interfaces,
  and interconnects in `Model.interconnects`; `model/interconnect.ts` holds
  their rules (roles, data directions, the hop rule, explicit transit).
  Everything IP — addressing, routing, paths, checks, the logical view, the
  simulation's network — iterates interfaces and links, so it cannot see an
  opaque port by construction; validation refuses one as a link or relation
  end. Only the physical layout (`layout/input.ts` merges them as extra
  nodes and edges), the diagram (`diagram/interconnects.ts`), the editor and
  `analysis/sim/opaque.ts` read them. That simulation moves abstract data
  over the interconnect graph and the Systems' `opaque_transit` groups (the
  only transit; nothing is joined because two connections share a
  technology), as flights with no headers on tracks
  `interconnect:<id>`: the search (`model/interconnect.ts opaqueRoute`, also the execution scope's) admits only hops the access rule allows,
  each hop is checked when it is due, and a failure cuts the hops on their
  way it blocks. A series keeps its last transfers and counts; the
  inspector's rows go with the flight (`Flight.illustrative`). An
  interconnect's `traffic:` runs with the simulation as the scenario's
  (drawn as a flow, never waited for).
  *Trade-off:* no protocol of an interconnect is simulated — only where
  data can go and why it can't; and a device that is both (a USB adapter
  with a network stack) is modelled as two ports, one of each kind.
* **Signal and power are interconnect classes, not new graphs.** An
  interconnect's `class` (data, signal, power) reuses the opaque side's
  ports, endpoints, layout and drawing; the class decides the roles
  (`CLASS_ROLES`: a power line's supply and loads, a signal's peers and
  monitors), the warnings, and that only data moves illustrative data
  (`opaqueRoute` refuses a signal or power source and never transits onto
  one). A transit group passes on one class. What follows from them for a
  device — Powered by, Supplies, signal inputs and outputs — is derived
  in `model/power-signal.ts`, which the details panel reads. Each kind of
  walk (towards the supplies, the loads, a signal's outputs, inputs,
  monitors) is a graph of interconnects and transit groups built once per
  model (memoised on its index); its strongly connected components (a
  loop of PDUs is one) each get their far ends from their successors',
  nearest first and at most `MAX_ENDS` per port (`more`), with `via`
  capped at `MAX_VIA` devices (`viaMore`). A panel call is then linear in
  the model, whatever its loops or ports per device: the model is
  untrusted, and a walk per port was minutes on a model at the limits.
  *Trade-off:* nothing electrical is modelled (voltage, current,
  polarity). Which devices go off with their power is one rule,
  `powerlessUnder` (`analysis/reference.ts`): power spreads from the real
  sources along each line once, so a ring of supplies never keeps itself up.
  `simulate` (`failure.ts`) and the simulation (`sim/power.ts`) both ask it.
* **Labels are placed at render time, deterministically.** Floating labels
  (cable labels, relation labels, addresses) go through a `LabelPlacer` in id
  order: first free candidate, else least overlap. Routes and label places
  are therefore a function of the model and the node positions only, also
  for manually placed nodes.
* **Rendering is data.** Renderers return a `VNode` tree, which keeps them
  testable in Node. `ui/dom.ts` is the single place that turns it into DOM,
  using only `createElementNS`, filtered `setAttribute` and text nodes. That
  is the safety boundary for untrusted names and labels.
* **No framework, no dependency injection.** Modules expose functions and a
  few small classes (`ModelDoc`, `Session`, `App`, `Editor`). The UI layer
  is still the largest part (`app.ts`, `inspector.ts`). `App` is split into
  controllers along its workspaces, each with a host interface that names
  what it needs of `App`: `SimController` (`sim-controller.ts`: the
  simulation on screen), `AnalyzeController` (`analyze-controller.ts`:
  the Analyze workspace; its two tasks — the one view (`onoff-task.ts`, with
  its Addressing part in `addressing-task.ts`) and the path trace
  (`comm-task.ts`) — are modules of their own that the controller asks
  through `AnalyzeTaskModule` and that reach `App` through `TaskHost`,
  both in `analyze-task.ts`),
  `ExperimentsController` (`experiments-controller.ts`: the Experiments
  workspace; `App` builds a run's playback) and `ArrangeController`
  (`arrange-controller.ts`: Auto-arrange in the toolbar, its options' state
  and the layout status). The target: the inspector into card builders
  per section that share one context.
* **Bundling.** `tsc` compiles to CommonJS in `build/js/` without comments
  (`removeComments`), and `scripts/build.mjs` removes each line's
  indentation outside string, template and regular-expression literals
  (found by TypeScript's parser; the build fails if a literal would
  change), wraps the modules (entry `app/main`) into one inline script and
  inlines the CSS. The output is deterministic, so a checked-in HTML file
  can be verified against the source (below).

## Extending

* **Capabilities, not type names.** What a device does — bridge, route,
  filter, pass between paired ports, receive copies, end a VPN, separate
  two domains, run guests — comes from one resolver,
  `model/capabilities.ts`, which reads the type, the mode, Supports Layer
  3, a System's purpose and a Security gateway's implementation. The
  thirteen equipment types (Controller … GNSS receiver) share one behaviour,
  `equipment`: a host on the IP side with opaque transit; their rows in
  Auto-arrange come from the registry's `tier`.
  Validation, the editor, Connect, the tracer, single points of failure,
  the simulation, Auto-arrange and the helpers ask it; only the registry
  (`model/device-types.ts`), the resolver and the icon lookup name types.
  `test/architecture.test.mjs` fails on a comparison with a type name
  anywhere else. Policy that more than one module applies is written once:
  a Security gateway's decisions in `analysis/separation.ts` (the tracer,
  the simulation's `analysis/sim/separation.ts`).

* **New protocol:** nothing to change in the code. Add it under
  `protocols:` in a YAML file, or extend the built-in table in
  `model/protocols.ts`.
* **New device type:** add it to `model/device-types.ts` (identifier,
  display name, kinds, modes and the behaviour it shares), give the
  behaviour its capabilities in `model/capabilities.ts`, give it a glyph in
  `diagram/icons.ts`, list it in `docs/FORMAT.md` and regenerate the
  capability matrix (`node scripts/capability-matrix.mjs --write`). Nothing
  else names it: every module decides by capabilities.
* **New field on an entity:** add the key to `yaml/schema.ts`, read and
  check it in `validation/validate.ts` (and the model type), then show and
  edit it in `ui/inspector.ts` using an existing `ModelDoc` operation.
  Round-tripping works automatically. First check that the fact isn't
  already configured somewhere else: if it is, add a function to
  `model/derive.ts` and show it read-only instead.
* **New view:** add layout functions under `layout/` (fed by
  `layout/input.ts`), a renderer under `diagram/`, and switch between them in
  `diagram/session.ts`.

## Build and verification

```sh
npm ci                 # TypeScript only (dev dependency, pinned by package-lock.json)
npm run build          # -> dist/netatlas.html (and the test build, build/netatlas-test.html)
npm test               # build + every test suite (unit, browser, public, viewport)
npm run check:dist     # are the checked-in generated files generated from this source?
npm run verify         # everything CI checks
```

`npm run check:dist` regenerates every generated file in memory (the
embedded examples, the help assets, the fixtures, `docs/SUPPORT.md` and the
bundle) and compares them byte-for-byte with the committed ones. It writes
none of them. It exits with status 1 and names the command that regenerates
a stale one. To confirm a checkout or a pull request, run it on a clean
working tree after `npm ci`. The suites, CI's checks and the release
verification are in [TESTING.md](TESTING.md) and
[CONTRIBUTING.md](../CONTRIBUTING.md).

## Project layout


The source is split into layers. Each layer imports only the layers below
it, and `test/architecture.test.mjs` enforces this. The layers above give their
responsibilities and the allowed dependencies.

```
src/
  model/        Network model: types, protocol registry, IP handling, queries (refs, search)
  analysis/     Network logic: address math, routing, consistency checks (pure, deterministic)
  yaml/         YAML boundary: subset parser, serializer, format schema (keys + order)
  validation/   Parsed tree -> model + errors/warnings (and check findings) located at YAML nodes
  layout/       Deterministic auto-arrange for both views, stored vs automatic positions
  diagram/      Model + positions -> virtual SVG tree; DOM-free view session
  editor/       Editable document: editing operations, undo/redo, renames, layout section
  ui/           Browser: app shell, inspector, panels, dialogs, file I/O, VNode -> DOM
  app/          Entry points: main.ts (the release) and main-test.ts (the test build); the in-browser
                self-tests (selftest.ts with its sections in selftest/: full, test build only;
                public-selftest.ts: the release's own)
                and the viewport check (test build only)
  generated/    The public examples (examples.ts), the internal examples and fixtures (test-examples.ts,
                test build only), the license text and the manual's screenshots, embedded at build time (do not edit)
  index.html, styles.css
scripts/        build.mjs, gen-examples.mjs, gen-help.mjs, gen-support.mjs, make-fixtures.mjs,
                capability-matrix.mjs, check-repro.mjs, release-check.mjs, run-tests.mjs,
                browser-selftest.mjs, cdp.mjs, manual-screenshots.mjs, readme-screenshots.mjs
test/           node:test suites; test/examples/: the internal test examples; test/fixtures/: generated test data
examples/       The public examples: the File menu's catalog (see examples/README.md)
docs/           ARCHITECTURE.md, FORMAT.md, YAML-SUBSET.md, LIMITATIONS.md, SUPPORT.md (generated), TESTING.md,
                REPOSITORY-SETTINGS.md (rulesets/: the GitHub rulesets as JSON), screenshots
                (docs/img/: the README's; docs/img/manual/: those of Help → User Manual)
dist/netatlas.html   The deliverable (checked in; see "Is the checked-in HTML current?" in CONTRIBUTING.md)
build/          tsc output and the test build build/netatlas-test.html (not committed)
CHANGELOG.md    Release notes per version
CONTRIBUTING.md Branch workflow and release procedure
```

## Security model


* Input is untrusted. Everything user-supplied (from files or typed into the
  editor) reaches the page only as text nodes, form-field values, or validated
  attribute values. Elements are only created with `createElement[NS]` and
  `setAttribute`; attribute names come from code and are filtered (no `on*`,
  `href`, `src`, `style`). Colours must match `#rgb`/`#rrggbb`. Class names
  derived from input are reduced to `[a-z0-9_-]`. The bundle contains no
  `innerHTML`, `eval` or `Function`.
* There is no network at all: a CSP with `default-src 'none'`, no external
  resources, and no network APIs. Saving writes to a file the user chose
  (File System Access API, Chromium-based browsers) or uses a local Blob
  download; the page never gets access to any other file.
* Input size and complexity are bounded at every stage: file size, YAML
  lines/depth/nodes/scalar length, entity counts, error count, layout
  iterations, and the undo history (100 steps).
