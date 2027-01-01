/**
 * Editor UI: model outline + property inspector.
 *
 * All edits go through ModelDoc (undoable, validated). Inputs commit on
 * "change" (Enter / leaving the field), so nothing typed is lost when the
 * user clicks the diagram or another object: the browser fires "change"
 * before focus moves. Everything user-provided is rendered as text.
 *
 * Fields come in two kinds. Configured fields edit the one place in the YAML
 * file where a fact is stored. Derived fields (network members, the VLAN of
 * an interface, the ports carrying a VLAN interface's networks) are computed from the current
 * model on every render, are read-only, and are never written to the file.
 */
import { secretField } from './vpn-card';
import { runtimeIpv4Label } from '../model/pppoe';
import { RulesetKind } from '../model/ruleset';
import { proposeRelationRows } from '../analysis/relation-rows';
import { filtersBridged } from '../analysis/policy';
import type { RoutingCtx } from '../analysis/routing';
import { askPropose } from './propose-ui';
import { DocMap, DocNode, ENTITY_KINDS, EntityKind, IfaceEntry, KEY_ORDER, ModelDoc, Path, RouteEntry, SECTION, kindOfSection, DeviceModelKey } from '../editor/document';
import { LINK_STATE, POLICY_PROTOCOLS, REDISTRIBUTE_SOURCES, ROUTE_POLICY_KEYS } from '../model/routing-policy';
import { BlockTarget } from '../editor/yaml-block';
import { DialogOpts } from './dialogs';
import { ComboChoice, comboBox, comboMatches } from './combo';
import { el, icon, materialize } from './dom';
import { headOf, objectHead } from './panels';
import { compareNames, sortedByName } from '../model/order';
import { LOGICAL_SIDES, LogicalSide, SIDES, Side } from '../model/port-sides';
import { CATEGORIES, DIRECTIONS, DUPLEXES, Direction, InterfaceKind, LINE_STYLES, LOGICAL_IFACE_TYPES, VLAN_MAX, VLAN_MIN, ifaceKey, interfaceKindLabel, routeKey, CLOUD_GROUP_KINDS, CLOUD_PROVIDERS, deviceInterfaces } from '../model/types';
import { PortL2, containingNetworks, derivedVlanText, endL2, endNetworks, endTagText, interfaceAddresses, interfaceVlans, isBridgePort, isVlanInterface, lagOf, networkMembers, portBadgeText, portL2, portRuns, subinterfaceParent, tagMismatch, tagMismatchText, vlanPortsByMode, vlanRangesText } from '../model/derive';
import { SNOOPING_KEY, unsetSnoopingVlans } from '../model/snooping';
import { vlanTable } from '../analysis/device-summary';
import { SwitchKind } from '../editor/switch-doc';
import { Capabilities, capabilities, deviceRoutingRole, natRulesApply, isLayer2Switch, relationNeedsLayer3, layer3Option, DeviceLike } from '../model/capabilities';
import { nextHopCandidates, vrfKey } from '../analysis/routing';
import { CHECKS } from '../analysis/checks';
import { nextFreeChoices } from '../analysis/addressing';
import { builtinProtocols, lookupProtocol, normalizeProtocol, protocolBase } from '../model/protocols';
import { SelectionContext, contextState } from '../model/queries';
import { DEVICE_TYPES, TYPE_GROUPS, isDeviceType, kindsOf, modesOf, purposeDef, hasPurpose, ROLES, SYSTEM_PURPOSES, typeDef } from '../model/device-types';
import { ID_RE, Issue, PROTO_RE, scalarText } from '../validation/validate';
import { duplicateRelation, endpointName, pairProblem } from '../model/connect';
import { Endpoint, IcAttachment, IcClass, IcRole, Interconnect, PartKind, endpointText } from '../model/types';
import { MAX_LEGS, MAX_PARTS, MIN_LEGS, PART_KINDS, PART_KIND_TEXT } from '../model/cable-parts';
import { BUILTIN_SERVICES, ParamDef, ROUTER_ID_KEY, ServiceDef, paramApplies, paramDefault, paramsAt } from '../model/services';
import { parsePrefix } from '../model/ip';
import { MAX_DOCS, docHref, docListsOf, docSuggestions } from '../model/doc-link';
import { DocEntry, attachDocSuggest, docEntries } from './doc-links';
import { suggestedServices } from '../analysis/identity';
import { OffRow, offRows, protocolLine } from './service-rows';
import { CategorySpec, FormKit, FormModule, PortField } from './form-kit';
import { VrfList } from './vrf-list';
import { vpnTunnelMode } from '../model/vpn-params';
import { mayBePoePowered } from '../model/poe';
import { deviceVrfs, vrfSettings } from '../model/vrfs';
import { anyVtep, vniDistinguisher, vniTarget, vrfVniDevices } from '../model/fabric';
import { Fact, mlagOf } from '../analysis/mlag';
import { NETWORK_FORM, wirelessFields, wirelessSummary } from './form-network';
import { SECURITY_FORM } from './form-security';
import { EQUIPMENT_FORM } from './form-equipment';
import { CLOCK_KEYS, GNSS_FORM, referenceGroup, signalRoleField } from './form-gnss';
import { DeviceForm, FormPart, ownCategory } from '../model/form-parts';
import { Suggestion, netSuggestions, peerAsSuggestions, asnSuggestions, distanceSuggestions, generateMac, nextFreeContainerAddr, platformOui, groupSuggestions, mtuSuggestions, nextInterfaceName, routePrefixSuggestions, routerIdSuggestions, virtualIpSuggestions, vlanChoices, vlanSuggestions, vrfCaseVariants, vrfChoices } from '../analysis/helpers';
import { Device, Model, relationDevices } from '../model/types';
import { ACCESS_TEXT, CLASS_ROLES, CLASS_TEXT, DATA_TEXT, IC_CLASSES, IC_TOPOLOGIES, PROTOCOL_SUGGESTIONS, ROLE_TEXT, SIGNAL_DATA_TEXT, TECHNOLOGY_SUGGESTIONS, TOPOLOGY_TEXT, firstTransfer, initiates, joinedPorts, opaqueRoute, sends } from '../model/interconnect';
import { technologySuggestions } from './ic-class';
import { deviceAttributes, relationAttributes, vlanAttributes } from '../analysis/sim/attrs';
import { ParamDef as SimParamDef, ParamValue, SimParams, ceRef, deviceParamByYaml, fieldText, fieldUnit, formatValue, hvRef, parseValue, relRef, scopeRef, serviceParams, vlanRef, vswRef, zoneRef } from '../analysis/sim/params';
import { derivedRecords } from '../model/netservices';
import { CONTAINER_DRIVERS, CONTAINER_ENGINES, HOST_IFACE_ROLES, HV_PLATFORMS, IPVLAN_MODES, MACVLAN_MODES, TEAMINGS, VSWITCH_TYPES } from '../model/types';
import { containerNetworks, hostOf, portGroupAttachments, portGroupL2, portGroupText, vethNetwork, isGuest, isVm, isContainer, mayHostVms, mayHostContainers } from '../model/virtual';
import { scopeSuggestions } from '../analysis/helpers';
import { purposeIcons } from '../diagram/icons';
import { SERVICES, SvcDef, SvcList, SvcParam, serviceDef, serviceEligibility, isBuiltIn, builtInServices } from '../model/service-registry';
import { APP_PARAMS, APP_PROFILES, appProfile, appSummary } from '../model/applications';
import { CUSTOM_SUPPORT, simProfile } from '../model/sim-profiles';
import { SUPPORT_LEVELS } from '../model/support';
import { supportNote } from './support-note';
import { IPV6_METHODS } from '../model/ipv6';
import { formatAddr, networkOf } from '../analysis/ipmath';
import { plural } from './plural';
import { VpnCardHost, vpnCard } from './vpn-card';
import { CardState, renderConfigCard } from './settings-card';
import type { AddServer } from '../editor/connections-doc';
import { ServerLinksHost, askServerPlace, serverEntries, serverLinks } from './server-links';
import { PortTile, PortsOp, PortsPreview, editPorts } from './ports-dialog';
import { BulkOp, bulkPorts, groupPortPlan, planPortEdit, portNames } from '../model/bulk-ports';
import { natSides } from '../model/nat-ways';
import { ServiceClient, managedAccessPoints, ntpClients, serviceClients } from '../analysis/service-clients';
import { suggestDhcpGateway, suggestManagementInterface, suggestManagementVrf } from '../analysis/field-suggest';
import { vpnFill } from '../analysis/vpn-fill';
import { BINDING_MAX, bindingNote, bindingSuggestions, matchingSuggestions } from './binding-note';
import { GroupKind, LOCAL_KINDS } from '../model/net-policy';
import { PTP_DELAYS, PTP_PROFILES, PTP_TRANSPORTS, ptpMode } from '../model/ptp';
import { SYSLOG_PORTS, effectiveSettings, portHoldsSettings, settingOf, settingsClass, valueText } from '../model/settings-catalog';
/** how many of the model's links an empty link field offers at most */
const DOC_SUGGESTIONS = 8;

/** `iface`: the document path of the selected physical or logical interface of a device; `route`: of the selected static route. */
/**
 * What the Edit tab shows and marks: an object, and within it optionally an
 * interface or a route (their cards), or `entry`, a part just created (an
 * address, a DNS name, an attribute, an endpoint …), which is marked as the
 * selection until something else is selected.
 */
export type EditorSel = { kind: EntityKind | 'document'; index: number; iface?: Path; route?: Path; entry?: Path } | null;

/** Where the focus goes when a create is undone: the control that created the entry (found again by its attributes), else its card. */
interface FocusBack {
  attrs: Array<[string, string]>;
  card: string | null;
  /** the selection before the create (undoing it selects that again: the index of the new entry is gone or another entry's) */
  sel: EditorSel;
}

/** The attributes that find a control of the Edit tab or the outline again after a render. */
const BACK_ATTRS = ['data-act', 'data-t', 'data-kind', 'data-index', 'data-p', 'data-svc'];

/** A field of the selected object that the selection was made on in the diagram (see model/addresses.ts LineField). */
export interface SelDetail {
  field: string;
  value: string;
}

export interface EditorHost {
  /** called after every committed edit */
  changed(note?: string): void;
  /**
   * Where a new diagram object should appear: the middle of the visible diagram in the view on screen, or beside
   * `anchor` (the object being duplicated) when that is in sight. Null: the diagram is not visible.
   */
  placeHint?(anchor?: string): { view: 'physical' | 'logical'; at: { x: number; y: number } } | null;
  /** the editor selected an entity: sync the diagram */
  selected(sel: EditorSel): void;
  dialog(opts: DialogOpts): Promise<string>;
  toast(msg: string): void;
  /** open a documentation link (`doc:`) in a new tab, after checking it (false: not an allowed link) */
  /** a device's Connections category: its relations and the automatic connections (null: none) */
  connections?(device: string): CategorySpec | null;
  /** open the ruleset editor on a device's `communication_matrix` or `nat_rules` */
  openRulesets?(kind: RulesetKind, device: string): void;
  openDoc?(href: string): boolean;
  /** offer an object's several documentation links in a menu beside `anchor` (`resolve`: the links, from the model, again at each choice) */
  openDocMenu?(anchor: HTMLElement, title: string, resolve: () => DocEntry[]): boolean;
  /** open the Device view of a device (a read-only pop-up of it and its neighbours) */
  deviceView?(device: string): void;
  /** the view that draws an object the shown view never draws (null: this one can draw it) */
  drawnElsewhere?(ref: string): 'physical' | 'logical' | null;
  /** switch to the view that draws an object, keep it selected and bring it into sight */
  showInView?(ref: string): void;
  /** the ports chosen in Edit several ports changed (none: it is closed): their marks in the diagram */
  portsChosen?(device: string, ports: string[]): void;
  /** run an edit made outside `onClick` / `onChange`; one the lock refuses only says why */
  guarded?(run: () => void): void;
  /** take the last step back (Edit several ports undoes its own steps while it is open) */
  undo?(): void;
  /** how the model's file is saved, in words (for the model settings) */
  fileState(): string;
  /** the simulation-wide parameters in effect (the running simulation's, else those remembered for the next start) */
  simParams?(): { [key: string]: ParamValue };
  /**
   * The routing context Propose rows from relations… traces in: one with the addresses hosts take at runtime (a
   * private simulation of the model, settled), and how it was made in words; null: the configured model's only.
   */
  proposalCtx?(): { ctx: RoutingCtx; text: string } | null;
}

/**
 * A new physical link or logical relation whose endpoints were chosen in the
 * diagram. It lives only in the Edit tab until it is created: nothing is in
 * the model before the required fields are filled in and Create is pressed.
 */
export interface ConnectionDraft {
  kind: 'link' | 'relation';
  ends: Endpoint[];
  /** the values typed so far, by field: id, protocol, label, direction, medium, speed */
  values: { [k: string]: string };
  /** opened with + Add: its ends are chosen in the form (device, port), not in the diagram */
  pick?: boolean;
}

const J = (p: Path): string => JSON.stringify(p);

const TUNNEL_MODE_TEXT: Array<[string, string]> = [['gre', 'GRE'], ['ipip', 'IP in IP'], ['ipsec', 'IPsec'], ['wireguard', 'WireGuard'], ['vxlan', 'VXLAN']];

/** A suffix for element ids that tie a label or a list to its control: unique within the page. */
let uidSeq = 0;
const nextUid = (): string => (++uidSeq).toString(36);

/** Can the user type into or change this control now (enabled, writable, shown)? */
function editable(f: HTMLInputElement): boolean {
  if (f.disabled || f.readOnly || f.type === 'hidden' || f.closest('fieldset[disabled]')) return false;
  if (f.getAttribute('data-t') === 'draft') return false;
  return f.getClientRects().length > 0;
}
/** Model ref of an outline entity (protocol ids are normalized in the model). */
const entityRef = (kind: EntityKind, id: string): string => kind + ':' + (kind === 'protocol' ? normalizeProtocol(id) : id);
const P = (s: string | null): Path => (s ? (JSON.parse(s) as Path) : []);

const MEDIA = ['fiber', 'copper', 'dac', 'aoc', 'wireless', 'lte', '5g', 'microwave', 'serial', 'virtual'];
const GROUP_KINDS = ['site', 'building', 'floor', 'room', 'rack', 'provider', 'cloud', 'zone', 'region', ...CLOUD_GROUP_KINDS.map((k) => k.id)];

/** keys the format defines for a kind of mapping (single source: the format schema) */
const KNOWN: { [k: string]: string[] } = { ...KEY_ORDER, document: KEY_ORDER.top };

const KIND_TITLE: { [k in EntityKind]: string } = {
  device: 'Devices',
  link: 'Links (cables)',
  network: 'Networks',
  relation: 'Relations',
  group: 'Groups',
  protocol: 'Protocols',
  interconnect: 'Interconnects',
};

/** A feature's state for its main toggle: not written, on, off, or written without saying on or off. */
type FeatureState = 'unstated' | 'on' | 'off' | 'open';

/** A list's filter: words typed, a kind (one chip) and, for the ports, a VLAN chosen in the VLANs table. */
interface CatFilter {
  text: string;
  kind: string;
  vlan?: number;
}
/** How many ports or static routes a device needs before their list gets a filter. */
const FILTER_FROM = 8;

export class Editor {
  sel: EditorSel = null;
  /** What each category's list is filtered by ("ports|<device>", "routes|<device>"): kept while the page is open, never stored. */
  private catFilters = new Map<string, CatFilter>();
  /** open interface cards / collapsible sections, by path */
  private open = new Set<string>();
  private filter = '';
  /** the outline's filter box is shown (opened with Find → Filter object list…; it stays while a filter is set) */
  filterOpen = false;
  /**
   * Sections of the model outline that are folded to their heading. Links
   * and protocols start folded: they are the longest lists and the ones
   * least often picked from here.
   */
  private collapsed = new Set<EntityKind>(['link', 'protocol']);
  /** a new link or relation being completed in the Edit tab (not in the model yet) */
  draft: ConnectionDraft | null = null;
  /**
   * The field the selection was made on (an address line, a VRF …), with
   * where it was found last: an address that is edited keeps its mark while
   * its list keeps its length.
   */
  private detail: (SelDetail & { path: string | null; count: number }) | null = null;
  /** what the Edit tab marked last: it is scrolled into view only when that changes */
  private markedKey = '';
  /** unapplied text in the YAML source tab */
  sourceDraft: string | null = null;
  sourceError: string | null = null;

  constructor(private readonly d: Document, private readonly host: EditorHost, private readonly getDoc: () => ModelDoc | null) {}

  private get doc(): ModelDoc {
    return this.getDoc() as ModelDoc;
  }

  private e(tag: string, attrs: { [k: string]: string } = {}, children: Array<Node | string | null> = []): HTMLElement {
    return el(this.d, tag, attrs, children);
  }

  // ------------------------------------------------------------ selection

  /** Select by diagram ref ("device:x", "iface:dev:if", "relation:r" …). */
  selectRef(ref: string | null): void {
    this.leaveDraft(ref);
    if (!ref || !this.getDoc()) {
      this.sel = null;
      return;
    }
    const i = ref.indexOf(':');
    const kind = ref.slice(0, i);
    const id = ref.slice(i + 1);
    if (kind === 'iface') {
      const c = id.indexOf(':');
      const dev = this.doc.findEntity('device', id.slice(0, c));
      if (!dev) return;
      const entry = this.doc.interfaceEntries(dev.index).find((e) => e.id === id.slice(c + 1));
      this.sel = { kind: 'device', index: dev.index, iface: entry ? entry.path : undefined };
      if (entry) this.openIface(entry.path);
      return;
    }
    if (kind === 'route') {
      // "route:<device>:<index>": the index is the route's place in the device's list
      const c = id.lastIndexOf(':');
      const dev = this.doc.findEntity('device', id.slice(0, c));
      if (!dev) return;
      const entry = this.doc.routeEntries(dev.index)[Number(id.slice(c + 1))];
      this.sel = { kind: 'device', index: dev.index, route: entry ? entry.path : undefined };
      if (entry) this.openIface(entry.path);
      return;
    }
    const k = (kind === 'hub' ? 'relation' : kind) as EntityKind;
    if (!SECTION[k]) return;
    if (k === 'protocol') {
      // the model uses normalized protocol ids
      const i = this.doc.entities('protocol').findIndex((e) => !!e.id && normalizeProtocol(e.id) === id);
      if (i >= 0) this.sel = { kind: k, index: i };
      return;
    }
    const ent = this.doc.findEntity(k, id);
    if (ent) this.sel = { kind: k, index: ent.index };
  }

  /**
   * A device's policy, opened, with one row (by its id) or its default action marked as the selection (a diagnosis'
   * link to the decision): it selects and opens, nothing in the model changes; false when the device or that row is
   * not there.
   */
  revealPolicy(dev: string, rule: string): boolean {
    const ent = this.getDoc() ? this.doc.findEntity('device', dev) : null;
    if (!ent) return false;
    const pp: Path = ['devices', ent.index, 'policy'];
    const rn = this.doc.get(['devices', ent.index, 'communication_matrix']);
    const k = rule === 'default' || !rn || rn.kind !== 'seq' ? -1 : rn.items.findIndex((x) => { const e = x.kind === 'map' ? x.entries.get('id') : undefined; return !!e && scalarText(e.value) === rule; });
    if (rule !== 'default' && k < 0) return false;
    this.open.add(`np:${dev}`);
    this.sel = { kind: 'device', index: ent.index, entry: rule === 'default' ? pp.concat('default_action') : ['devices', ent.index, 'communication_matrix', k] };
    return true;
  }

  /** Diagram ref for the current selection (null if the entity has no valid id). */
  selectedRef(): string | null {
    const s = this.sel;
    if (!s || s.kind === 'document' || !this.getDoc()) return null;
    const ent = this.doc.entities(s.kind)[s.index];
    if (!ent || !ent.id) return null;
    if (s.kind === 'device' && s.iface !== undefined) {
      const want = J(s.iface);
      const entry = this.doc.interfaceEntries(s.index).find((e) => J(e.path) === want);
      if (entry && entry.id) return `iface:${ent.id}:${entry.id}`;
    }
    if (s.kind === 'device' && s.route !== undefined) {
      const k = s.route[3];
      if (typeof k === 'number' && this.doc.routeEntries(s.index)[k]) return 'route:' + routeKey(ent.id, k);
    }
    return entityRef(s.kind, ent.id);
  }

  /**
   * The selected object as a YAML location target: its kind and stable id
   * (and the interface, when one is selected). Null for the model settings,
   * or an entry without an id.
   */
  selectedTarget(): BlockTarget | null {
    const s = this.sel;
    if (!s || s.kind === 'document' || !this.getDoc()) return null;
    const ent = this.doc.entities(s.kind)[s.index];
    if (!ent || !ent.id) return null;
    if (s.kind === 'device' && s.iface !== undefined) {
      const want = J(s.iface);
      const entry = this.doc.interfaceEntries(s.index).find((e) => J(e.path) === want);
      return entry && entry.id ? { kind: s.kind, id: ent.id, iface: entry.id } : null;
    }
    return { kind: s.kind, id: ent.id };
  }

  /** Selecting something else (or nothing) leaves an open draft: it is discarded, and the user is told. */
  private leaveDraft(to: string | null): void {
    if (!this.draft) return;
    const kind = this.draft.kind;
    this.draft = null;
    this.host.toast(`The new ${kind === 'link' ? 'physical link' : 'relation'} was discarded (nothing was added)${to ? ': another object was selected' : ''}.`);
  }

  /**
   * The entry just created (a path in the document). After the next render
   * of the Edit tab it is marked as the selection, its card is opened and
   * scrolled into view, and its first editable field gets the keyboard focus
   * with its text selected (focusCreated). `focus: false`: the user had left
   * the control that created it (a typed value committed on Tab), so the
   * focus stays where they put it.
   */
  /** (first: the key of the field the cursor goes to, e.g. the copy's ID; else the first field of the entry) */
  private created: { path: Path; focus: boolean; first?: string } | null = null;
  /** per create (by the serial of its edit): where the focus goes when it is undone */
  private undoBack = new Map<number, FocusBack>();
  /** the field focusCreated put the cursor in, with its value then: while it is unchanged, Ctrl+Z undoes the create */
  private fresh: { t: string | null; p: string | null; value: string } | null = null;

  /** Is `t` the field of an entry just created, still as it was (nothing typed)? Then Ctrl+Z takes the create back, not the text. */
  untouchedNew(t: Element | null): boolean {
    const f = this.fresh;
    // (a render replaces the element; the field is the same while its data-t and data-p are)
    return !!f && !!t && t.getAttribute('data-t') === f.t && t.getAttribute('data-p') === f.p && (t as HTMLInputElement).value === f.value;
  }

  /**
   * An entry was created (one undo step, already done): select and mark it,
   * open the cards around it, give it the focus after the render, remember
   * where an undo puts the focus, and announce it (the note is the toast, a
   * polite live region).
   */
  private didCreate(path: Path, note: string, from: Element | null, opts: { sel?: EditorSel; focus?: boolean; first?: string } = {}): void {
    const doc = this.doc;
    const before = this.sel ? { ...this.sel } : null;
    if (opts.sel !== undefined) this.sel = opts.sel;
    else if (this.sel && this.sel.kind !== 'document') this.sel = { kind: this.sel.kind, index: this.sel.index, iface: this.sel.iface, route: this.sel.route, entry: path };
    this.detail = null;
    for (let k = 2; k <= path.length; k++) this.open.add(J(path.slice(0, k)));
    this.created = { path, focus: opts.focus !== false, first: opts.first };
    const card = from ? from.closest('[data-card]') : null;
    this.undoBack.set(doc.undoTop(), { attrs: from ? BACK_ATTRS.filter((a) => from.hasAttribute(a)).map((a) => [a, from.getAttribute(a) as string] as [string, string]) : [], card: card ? card.getAttribute('data-card') : null, sel: before });
    this.host.selected(this.sel);
    this.host.changed(note);
  }

  /** Is an entry waiting for the focus (it was just created)? */
  pendingCreate(): boolean {
    return !!this.created;
  }

  /** Is the creating control still focused (Enter, a click, a choice), or did the user move on (Tab)? */
  private stillFocused(t: Element): boolean {
    return this.d.activeElement === t;
  }

  /** The device of an entry, by its index ("hq-rtr1"). */
  private devName(i: number): string {
    return this.doc.text(['devices', i, 'id']) || 'the device';
  }

  /** The path of the last item of a list (after something was appended to it). */
  private lastItem(list: Path): Path {
    const n = this.doc.get(list);
    return n && n.kind === 'seq' ? list.concat(n.items.length - 1) : list;
  }

  /**
   * After a render: the entry just created gets the focus (see didCreate):
   * its first editable field in visual (document) order, with its text
   * selected so that typing replaces it; without one, its card's summary.
   * Folded sections around it open, and it is scrolled into view (smoothly
   * unless reduced motion is preferred). Returns whether there was one.
   */
  focusCreated(box: HTMLElement): boolean {
    const c = this.created;
    this.created = null;
    if (!c) return false;
    const key = J(c.path);
    const pre = key.slice(0, -1) + ',';
    const inside = (v: string | null): boolean => !!v && (v === key || v.indexOf(pre) === 0);
    let field: HTMLElement | null = null;
    const all = box.querySelectorAll('input, select, textarea');
    const unfold = (e: Element): void => {
      for (let p = e.parentElement; p && p !== box; p = p.parentElement) {
        if (p.tagName === 'DETAILS' && !p.hasAttribute('open')) {
          p.setAttribute('open', '');
          const k = p.getAttribute('data-card');
          if (k) this.open.add(k);
        }
        p.removeAttribute('data-cf-hidden');
      }
      e.removeAttribute('data-cf-hidden');
    };
    const firstKey = c.first ? J(c.path.concat(c.first)) : null;
    // (a field of that key that is not there, a guest's type: the first field, as without one)
    const hasKey = (b: HTMLElement, k: string): boolean => Array.prototype.some.call(b.querySelectorAll('input, select, textarea'), (x: Element) => x.getAttribute('data-p') === k);
    for (let i = 0; i < all.length && !field; i++) {
      const f = all[i] as HTMLInputElement;
      if (!inside(f.getAttribute('data-p')) || (firstKey && box.querySelector('[data-p]') && hasKey(box, firstKey) && f.getAttribute('data-p') !== firstKey)) continue;
      // a folded section around it (the attributes) opens first, so the field can be seen
      unfold(f);
      if (editable(f)) field = f;
    }
    const card = this.byPath(box, '[data-card]', 'data-card', key);
    // an entry with nothing to type in (an underlay chip with its Remove): its row, never its Remove button
    const holder = card || (field ? (field.closest('details.card, .list-row, .g-row, .ep-row, .field') as HTMLElement | null) : this.entryElement(box, c.path));
    const anchor = field || holder;
    if (!anchor) return false;
    unfold(anchor);
    this.reveal(holder || anchor);
    if (!c.focus) return true;
    const target = field || ((holder && holder.tagName === 'DETAILS' ? holder.querySelector('summary') : holder) as HTMLElement | null);
    if (!target) return true;
    if (!field && target.tabIndex < 0 && target.tagName !== 'SUMMARY') target.setAttribute('tabindex', '-1');
    target.focus({ preventScroll: true });
    this.fresh = field ? { t: field.getAttribute('data-t'), p: field.getAttribute('data-p'), value: (field as HTMLInputElement).value } : null;
    if (field && (field.tagName === 'TEXTAREA' || /^(text|search|url|email|tel|number)?$/.test((field as HTMLInputElement).type || ''))) {
      try {
        (field as HTMLInputElement).select();
      } catch (e) {
        /* not a text field */
      }
    }
    return true;
  }

  /**
   * Before an undo is shown (`serial`: the edit it takes back): when it is a
   * create, the selection goes back to what was selected before it. Returns
   * whether it was a create.
   */
  beforeUndo(serial: number): boolean {
    const b = this.undoBack.get(serial);
    if (!b) return false;
    this.fresh = null;
    this.created = null;
    this.sel = b.sel ? { ...b.sel } : null;
    this.detail = null;
    this.host.selected(this.sel);
    return true;
  }

  /**
   * After an undo of a create (`serial`) and the render: the focus goes to
   * the control that created the entry, else to the card it was in, else to
   * the object's heading (the entry and its fields are gone). Returns
   * whether it moved the focus.
   */
  focusAfterUndo(serial: number, side: HTMLElement, outline: HTMLElement): boolean {
    const b = this.undoBack.get(serial);
    if (!b) return false;
    const match = (e: Element): boolean => b.attrs.every(([k, v]) => e.getAttribute(k) === v);
    // candidates in order; the first that really takes the focus wins (a quick action is hidden until its row has the focus)
    const cands: HTMLElement[] = [];
    if (b.attrs.length)
      for (const root of [side, outline]) {
        const all = root.querySelectorAll('[' + b.attrs[0][0] + ']');
        for (let i = 0; i < all.length; i++) {
          if (!match(all[i]) || (all[i] as HTMLButtonElement).disabled) continue;
          cands.push(all[i] as HTMLElement);
          // … then its row's entry in the outline
          const row = all[i].closest('.ol-row');
          const item = row ? (row.querySelector('.ol-item') as HTMLElement | null) : null;
          if (item) cands.push(item);
        }
      }
    if (b.card) {
      const card = this.byPath(side, '[data-card]', 'data-card', b.card);
      const sum = card ? (card.querySelector('summary') as HTMLElement | null) : null;
      if (sum) cands.push(sum);
    }
    const h = side.querySelector('.insp-head h3, h3') as HTMLElement | null;
    if (h) {
      if (!h.hasAttribute('tabindex')) h.setAttribute('tabindex', '-1');
      cands.push(h);
    }
    for (const c of cands) {
      c.focus({ preventScroll: true });
      if (this.d.activeElement !== c) continue;
      this.reveal(c);
      return true;
    }
    return false;
  }

  /** Open the card of an interface. */
  openIface(path: Path): void {
    this.open.add(J(path));
  }

  /** The field of the selected object that the selection was made on (null: the object as a whole). */
  setDetail(d: SelDetail | null): void {
    this.detail = d ? { ...d, path: null, count: -1 } : null;
    // a part of the cable clicked in the diagram ("parts.2", "parts.2.speed", "parts.3.legs.0.parts.1"): the Parts chain selects it
    const m = d ? /^parts\.(\d+)(\.|$)/.exec(d.field) : null;
    this.partFromDiagram = m && d ? d.field : null;
  }

  /** The field of a part (or the split, or a leg) chosen by a click in the diagram, taken by the next Parts section drawn. */
  private partFromDiagram: string | null = null;
  /** the selected part: the list it is in (its owner: the cable's path, or a leg's, as JSON) and its index */
  private partSel: { owner: string; i: number } | null = null;
  /** the selected split (leg -1: the fork itself) of an interconnect (its path as JSON): its form is shown instead of a part's */
  private splitSel: { cable: string; leg: number } | null = null;
  private partAdd: { owner: string; at: number } | null = null;
  /** the open "Add a split" / "Add a leg" forms (the cable's path as JSON) */
  private splitAdd: { cable: string; what: 'split' | 'leg' } | null = null;

  /** The selected part of the selected cable, for the diagram's lighter highlight: its `data-part` (null: none). */
  selectedPart(): { ref: string; id: string } | null {
    const s = this.sel;
    const ref = this.selectedRef();
    if (!s || !ref || (s.kind !== 'link' && s.kind !== 'interconnect')) return null;
    const cable = J([SECTION[s.kind], s.index]);
    if (this.splitSel && this.splitSel.cable === cable) {
      const sp = this.doc.splitEntry([SECTION[s.kind], s.index]);
      return sp ? { ref, id: this.splitSel.leg < 0 ? String(sp.index) : `${sp.index}.legs.${this.splitSel.leg}` } : null;
    }
    if (!this.partSel) return null;
    const o = P(this.partSel.owner);
    if (J(o.slice(0, 2)) !== cable) return null;
    // (a leg's part: "<split>.legs.<j>.parts.<k>")
    return { ref, id: o.length > 2 ? `${o[3]}.legs.${o[5]}.parts.${this.partSel.i}` : String(this.partSel.i) };
  }

  private selectEntity(kind: EntityKind | 'document', index: number): void {
    this.leaveDraft(kind);
    this.detail = null;
    this.partSel = null;
    this.splitSel = null;
    this.splitAdd = null;
    this.partAdd = null;
    this.sel = { kind, index };
    this.host.selected(this.sel);
  }

  // -------------------------------------------------------------- outline

  /**
   * The model outline. With a selection context (from the diagram session),
   * entries are marked selected / directly related / not related; unrelated
   * entries stay visible and selectable.
   */
  renderOutline(box: HTMLElement, ctx: SelectionContext | null = null): void {
    while (box.firstChild) box.removeChild(box.firstChild);
    const doc = this.getDoc();
    if (!doc) {
      box.appendChild(this.e('p', { class: 'muted small' }, ['No model open. Use File → New model or Open model….']));
      return;
    }
    if (this.filterOpen || this.filter) {
      const f = this.e('input', { type: 'search', class: 'outline-filter', placeholder: 'Filter the object list…', 'data-t': 'outline-filter', value: this.filter, 'aria-label': 'Filter the object list (model outline)' });
      (f as HTMLInputElement).value = this.filter;
      box.appendChild(
        this.e('div', { class: 'ol-filter' + (this.filter ? ' active' : ''), role: 'search' }, [
          f,
          this.e('button', { type: 'button', class: 'mini', 'data-act': 'filter-close', 'aria-label': 'Clear and close the outline filter', title: 'Clear and close (Esc)' }, ['×']),
        ]),
      );
    }
    const counts = this.issueCounts();
    const kinds: EntityKind[] = ['device', 'link', 'network', 'relation', 'interconnect', 'group', 'protocol'];
    const allFolded = kinds.every((k) => this.collapsed.has(k));
    // The selection hint shares the row of "Collapse all", which is always there: selecting,
    // switching and clearing change its text only, never the position of anything below it.
    box.appendChild(
      this.e('div', { class: 'ol-tools' }, [
        this.e(
          'span',
          ctx ? { class: 'ol-ctx-hint small', 'data-related': String(ctx.related.size), title: `▸ selected · • ${ctx.related.size} directly related` } : { class: 'ol-ctx-hint small', 'data-related': '' },
          ctx
            ? [
                this.e('span', { class: 'ctx-mark sel', 'aria-hidden': 'true' }, ['▸']),
                ' selected · ',
                this.e('span', { class: 'ctx-mark rel', 'aria-hidden': 'true' }, ['•']),
                ` related (${ctx.related.size})`,
              ]
            : [],
        ),
        this.e('button', { type: 'button', class: 'mini', 'data-act': 'fold-all', 'data-kind': allFolded ? 'open' : 'close', title: allFolded ? 'Show the entries of every section' : 'Fold every section to its heading' }, [allFolded ? 'Expand all' : 'Collapse all']),
      ]),
    );
    const q = this.filter.toLowerCase();
    for (const kind of kinds) {
      const ents = doc.entities(kind);
      const folded = this.collapsed.has(kind);
      // what a folded section still tells: problems inside it, and how many of its entries are related to the selection
      let errs = 0;
      let warns = 0;
      let related = 0;
      for (const ent of ents) {
        const c = counts.get(kind + '#' + ent.index);
        if (c) {
          errs += c.e;
          warns += c.w;
        }
        if (ctx && ent.id && contextState(ctx, entityRef(kind, ent.id)) === 'related') related++;
      }
      const sec = this.e('section', { class: 'ol-section' + (folded ? ' folded' : ''), 'data-section': kind, 'data-folded': folded ? 'true' : 'false' });
      const listId = 'ol-list-' + kind;
      sec.appendChild(
        this.e('div', { class: 'ol-head' }, [
          this.e('button', { type: 'button', class: 'ol-toggle', 'data-act': 'fold', 'data-kind': kind, 'aria-expanded': folded ? 'false' : 'true', 'aria-controls': listId, title: (folded ? 'Show' : 'Hide') + ' the entries of this section' }, [
            this.e('span', { class: 'ol-caret', 'aria-hidden': 'true' }, ['▾']),
            this.e('span', { class: 'ol-title' }, [KIND_TITLE[kind]]),
            // (its own element, never cut off: a narrow list shortens the name, not the number)
            this.e('span', { class: 'ol-count' }, [` (${ents.length})`]),
            folded && related ? this.e('span', { class: 'ol-related', title: `${related} related to the selection` }, [`• ${related}`]) : null,
            folded ? this.badge(errs, warns) : null,
          ]),
          this.e('button', { type: 'button', class: 'mini', 'data-act': 'add-entity', 'data-kind': kind, title: 'Add ' + kind, 'aria-label': 'Add ' + kind }, ['+ Add']),
        ]),
      );
      const list = this.e('div', { class: 'ol-list', id: listId });
      sec.appendChild(list);
      for (const ent of ents) {
        const label = this.entityLabel(kind, ent.index);
        const active = !!this.sel && this.sel.kind === kind && this.sel.index === ent.index;
        const st = ent.id ? contextState(ctx, entityRef(kind, ent.id)) : ctx ? 'unrelated' : null;
        // A folded section shows its heading only, except for what would otherwise be lost from
        // view: the entry that is selected, and the matches of the filter.
        if (q ? (label + ' ' + (ent.id || '')).toLowerCase().indexOf(q) < 0 && this.entityExtra(kind, ent.index).indexOf(q) < 0 : folded && !active && st !== 'selected') continue;
        const c = counts.get(kind + '#' + ent.index) || { e: 0, w: 0 };
        const note = !!doc.text([SECTION[kind], ent.index, 'description']);
        const attrs: { [k: string]: string } = { type: 'button', class: 'ol-item' + (active ? ' active' : '') + (st ? ' ctx-' + st : ''), 'data-act': 'select', 'data-kind': kind, 'data-index': String(ent.index), title: ent.id || '(no id)' };
        if (ent.id) attrs['data-ref'] = entityRef(kind, ent.id);
        if (st) attrs['data-ctx'] = st;
        if (st === 'selected' || (!st && active)) attrs['aria-current'] = 'true';
        // a row: the entry (selects) and its quick actions, shown on the row under the pointer, the row
        // with the keyboard focus and, on a touch screen, the selected row (styles.css)
        list.appendChild(
          this.e('div', { class: 'ol-row' + (active || st === 'selected' ? ' current' : '') }, [
            this.e('button', attrs, [
              // every entry keeps the slot of the mark, so its label never moves when a selection starts or ends
              this.e('span', { class: 'ctx-mark' + (st === 'selected' ? ' sel' : st === 'related' ? ' rel' : ''), 'aria-hidden': 'true' }, [st === 'selected' ? '▸' : st === 'related' ? '•' : '']),
              this.e('span', { class: 'ol-label' }, [label]),
              note ? this.e('span', { class: 'ol-note', 'aria-hidden': 'true', title: 'Has a note' }, ['✎']) : null,
              note ? this.e('span', { class: 'sr-only' }, [' (has a note)']) : null,
              kind === 'device' ? this.layerTag(ent.index) : kind === 'link' ? this.linkVlanTag(ent.id) : null,
              st ? this.e('span', { class: 'sr-only' }, [st === 'selected' ? ' (selected)' : st === 'related' ? ' (directly related)' : ' (not related)']) : null,
              this.badge(c.e, c.w),
            ]),
            this.entityActions(kind, ent.index, 'ol-quick'),
          ]),
        );
      }
      box.appendChild(sec);
    }
  }

  /** Fold exactly these sections of the outline (a view state; tests and the self-test). */
  setFolded(kinds: EntityKind[]): void {
    this.collapsed = new Set(kinds);
    this.host.changed('filter');
  }

  /**
   * Re-render the outline and give the keyboard focus back to the control it was on (the
   * rendering replaces the buttons; a press with the mouse never focused them, so nothing moves then).
   */
  private refocusOutline(sel: string, render: () => void): void {
    const a = this.d.activeElement;
    const had = !!a && !!a.closest && !!a.closest('#outline') && a.matches(sel);
    render();
    if (!had) return;
    const b = this.d.querySelector('#outline ' + sel) as HTMLElement | null;
    if (b) b.focus({ preventScroll: true });
  }

  private badge(e: number, w: number): HTMLElement | null {
    if (!e && !w) return null;
    return this.e('span', { class: 'ol-badge ' + (e ? 'err' : 'warn'), title: `${plural(e, 'error')}, ${plural(w, 'warning')}` }, [String(e || w)]);
  }

  private issueCounts(): Map<string, { e: number; w: number }> {
    const m = new Map<string, { e: number; w: number }>();
    const doc = this.doc;
    for (const is of doc.errors.concat(doc.warnings, doc.findings)) {
      if (is.severity === 'info') continue;
      const ent = doc.issueEntity(is);
      const key = ent ? ent.kind + '#' + ent.index : 'document';
      const c = m.get(key) || { e: 0, w: 0 };
      if (is.severity === 'error') c.e++;
      else c.w++;
      m.set(key, c);
    }
    return m;
  }

  /** What the filter finds an entry by besides its name: its note and its attributes ("key value"), lower case. */
  private entityExtra(kind: EntityKind, index: number): string {
    const doc = this.doc;
    const base: Path = [SECTION[kind], index];
    const out: string[] = [doc.text(base.concat('description')) || ''];
    const n = doc.get(base.concat('attrs'));
    if (n && n.kind === 'map') n.entries.forEach((_v, k) => out.push(k + ' ' + (doc.text(base.concat('attrs', k)) || '')));
    return out.join('\n').toLowerCase();
  }

  entityLabel(kind: EntityKind, index: number): string {
    const doc = this.doc;
    const base: Path = [SECTION[kind], index];
    const id = doc.text(base.concat('id'));
    const label = doc.text(base.concat('label'));
    if (kind === 'relation') {
      const proto = doc.text(base.concat('protocol')) || '?';
      return `${proto.toUpperCase()} · ${label || id || '(no id)'}`;
    }
    if (kind === 'link') {
      const a = this.epText(base.concat('a'));
      const b = this.epText(base.concat('b'));
      return `${id || '(no id)'}: ${a || '?'} ⟷ ${b || '?'}`;
    }
    return label && label !== id ? `${label} (${id || 'no id'})` : id || '(no id)';
  }

  private epText(p: Path): string {
    const n = this.doc.get(p);
    if (!n) return '';
    if (n.kind === 'scalar') return scalarText(n) || '';
    if (n.kind === 'map') {
      const d = this.doc.text(p.concat('device')) || '?';
      const i = this.doc.text(p.concat('interface'));
      return i ? d + ':' + i : d;
    }
    return '';
  }

  // ------------------------------------------------------------ inspector
  // (SimOwner: below)

  /** a simulation is running: the device's Simulation section is drawn by renderSimSection (editable), not in the read-only form */
  private simOutside = false;
  /** the helpers of the device's form being drawn (renderDevice makes them anew each time) */
  private kit: FormKit | null = null;

  renderInspector(box: HTMLElement, opts: { simOutside?: boolean } = {}): void {
    this.simOutside = !!opts.simOutside;
    while (box.firstChild) box.removeChild(box.firstChild);
    const doc = this.getDoc();
    const wrap = this.e('div', { class: 'inspector' });
    if (!doc) {
      box.appendChild(wrap);
      wrap.appendChild(this.e('p', { class: 'muted' }, ['No model open.']));
      return;
    }
    if (this.draft) {
      // (the draft reads its own fields back by id as it is drawn: in the page)
      box.appendChild(wrap);
      this.renderDraft(wrap, this.draft);
      return;
    }
    if (this.multi.length >= 2) {
      box.appendChild(wrap);
      this.renderMulti(wrap, doc);
      return;
    }
    const s = this.sel;
    if (!s || (s.kind !== 'document' && !doc.entities(s.kind)[s.index])) {
      box.appendChild(wrap);
      this.sel = null;
      this.markedKey = '';
      wrap.appendChild(this.e('h3', {}, ['Edit']));
      wrap.appendChild(
        this.e('p', { class: 'muted' }, [
          'Select an object in the diagram or in the Objects list to edit it, or add one with “+ Add”. Changes apply when you press Enter or leave a field, and can be undone (Ctrl+Z).',
        ]),
      );
      wrap.appendChild(this.e('button', { type: 'button', 'data-act': 'select', 'data-kind': 'document', 'data-index': '0' }, ['Edit model settings']));
      return;
    }
    this.shownIssues = new Map();
    this.headIssues = [];
    if (s.kind === 'document') this.renderDocument(wrap);
    else {
      this.renderEntity(wrap, s.kind, s.index);
    }
    this.placeIssues(wrap, this.headIssues);
    // (names and hint toggles first: folding the hints changes the heights the selection is scrolled by)
    nameControls(wrap);
    this.hintToggles(wrap);
    // a form is built outside the page and put in once: a large one costs one style pass, not one per element
    box.appendChild(wrap);
    if (s.kind !== 'document') this.markSelection(wrap);
  }

  /**
   * Objects selected together in the diagram (refs, in the order chosen), set by the app before each render:
   * two or more show the "N objects selected" card instead of a form.
   */
  multi: string[] = [];

  /** The card for several objects: each one a link that selects it alone (the app's `data-goto`), and how to move them; no bulk editing. */
  private renderMulti(wrap: HTMLElement, doc: ModelDoc): void {
    const n = this.multi.length;
    wrap.appendChild(this.e('h3', { id: 'multi-title' }, [`${n} objects selected`]));
    const list = this.e('ul', { class: 'multi-list', 'aria-labelledby': 'multi-title' });
    for (const ref of this.multi) {
      const i = ref.indexOf(':');
      const kind = ref.slice(0, i) as EntityKind;
      const id = ref.slice(i + 1);
      const ent = ENTITY_KINDS.indexOf(kind) >= 0 ? doc.findEntity(kind, id) : null;
      if (!ent) continue;
      const word = kind === 'interconnect' ? 'bus' : kind;
      list.appendChild(
        this.e('li', {}, [
          this.e('button', { type: 'button', class: 'ref', 'data-goto': ref, title: `Select only ${id}` }, [id]),
          this.e('span', { class: 'muted' }, [' ' + word]),
        ]),
      );
    }
    wrap.appendChild(list);
    wrap.appendChild(
      this.e('p', { class: 'muted multi-hint' }, [
        'Drag one of them to move them all, or press the arrow keys in the diagram (Shift: a larger step); one undo step. Shift+click or Ctrl+click adds or removes an object; Esc or a click on the background selects none. Click a name to edit that object alone.',
      ]),
    );
  }

  // ------------------------------------------------------------ field hints

  /**
   * A field's hint belongs to its ⓘ (the toggle after the label). It shows:
   * - while the pointer is over the ⓘ (a popover, after a short delay: CSS only);
   * - after a click or tap on the ⓘ, pinned until Esc, another click, or the focus leaves the field (`hint-open`);
   * - while the field has the focus **from the keyboard** (`hint-kb`: Tab, arrow keys; a mouse click into a field shows
   *   nothing, the ⓘ is for the pointer and is no extra Tab stop);
   * - at a field with an error (`invalid`), where the message comes first.
   * A field that needs a value says "required" in its label (CSS), not with its hint. The hint stays in the page as the
   * control's description, so a screen reader says it with the field whatever is shown.
   */
  private hintToggles(wrap: HTMLElement): void {
    this.hintEvents(wrap);
    const all = wrap.querySelectorAll('.field > .help');
    for (let i = 0; i < all.length; i++) {
      const h = all[i] as HTMLElement;
      const f = h.parentElement as HTMLElement;
      // a status rather than a hint (DHCP on), or a field built with its own toggle
      if (f.hasAttribute('data-dhcp') || f.classList.contains('has-hint')) continue;
      if (!h.id) h.id = 'fh-' + nextUid();
      const lab = f.querySelector(':scope > label') as HTMLLabelElement | null;
      const name = lab ? (lab.textContent || '').replace(/▸ Selected$/, '').trim() : '';
      const ctls = controlsIn(f);
      for (const c of ctls) if ((c.getAttribute('aria-describedby') || '').indexOf(h.id) < 0 && !f.querySelector('[role="group"][aria-describedby~="' + h.id + '"]')) describe(c, [h.id]);
      const tog = this.e('button', { type: 'button', class: 'hint-tog', tabindex: '-1', 'aria-expanded': 'false', 'aria-controls': h.id, 'aria-label': name ? `Hint for ${name}` : 'Hint' }, ['i']);
      // (pressing it leaves the focus where it is: a focused field shows its hint anyway)
      tog.addEventListener('mousedown', (ev) => ev.preventDefault());
      f.classList.add('has-hint');
      if (ctls.some((c) => (c.hasAttribute('required') || c.getAttribute('aria-required') === 'true') && !(c as HTMLInputElement).value)) f.classList.add('hint-needed');
      f.insertBefore(tog, lab ? lab.nextSibling : f.firstChild);
    }
  }

  /** Whether the last thing the person did was press a key (not a pointer): the focus that follows is a keyboard focus. */
  private keyboardFocus = false;
  private hintInputBound = false;

  /** The listeners of a form's hints: keyboard focus shows a hint, Esc, another click or leaving the field folds a pinned one. */
  private hintEvents(wrap: HTMLElement): void {
    if (!this.hintInputBound) {
      this.hintInputBound = true;
      this.d.addEventListener('keydown', () => (this.keyboardFocus = true), true);
      this.d.addEventListener('pointerdown', () => (this.keyboardFocus = false), true);
    }
    const fieldOf = (t: EventTarget | null): HTMLElement | null => (t instanceof (this.d.defaultView as Window & typeof globalThis).Element ? ((t as Element).closest('.field.has-hint') as HTMLElement | null) : null);
    const unpin = (f: HTMLElement): void => {
      f.classList.remove('hint-open');
      const tog = f.querySelector(':scope > .hint-tog');
      if (tog) tog.setAttribute('aria-expanded', 'false');
    };
    wrap.addEventListener('focusin', (ev) => {
      const f = fieldOf(ev.target);
      if (f && this.keyboardFocus) f.classList.add('hint-kb');
    });
    wrap.addEventListener('focusout', (ev) => {
      const f = fieldOf(ev.target);
      if (!f) return;
      f.classList.remove('hint-kb');
      const to = (ev as FocusEvent).relatedTarget as Node | null;
      if (to && !f.contains(to)) unpin(f);
    });
    wrap.addEventListener('pointerdown', (ev) => {
      const t = ev.target as Element;
      if (t.closest && t.closest('.hint-tog')) return;
      const open = wrap.querySelectorAll('.field.hint-open');
      for (let i = 0; i < open.length; i++) unpin(open[i] as HTMLElement);
    });
    wrap.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Escape') return;
      const f = fieldOf(ev.target);
      if (f && (f.classList.contains('hint-open') || f.classList.contains('hint-kb'))) {
        unpin(f);
        f.classList.remove('hint-kb');
      }
    });
  }

  // ------------------------------------------------ the selection in the Edit tab

  /**
   * Mark the part of the Edit tab that belongs to what is selected, at the
   * most specific level there is: the field of the line it was clicked on
   * (an address, VRF, VLAN, tunnel end, attribute …), else the selected
   * interface's card, else the object's header. The mark is a tinted
   * background with an accent bar and a "Selected" tag (not colour alone),
   * and aria-current for assistive technology. When it moves to another
   * section, that section is scrolled into view if it is off screen
   * (smoothly, unless reduced motion is preferred); the keyboard focus is
   * never moved.
   */
  private markSelection(wrap: HTMLElement): void {
    const s = this.sel;
    if (!s || s.kind === 'document') return;
    // the ends of a selected relation or link: the interfaces (or devices) it is attached to in the diagram
    if (s.kind === 'relation' || s.kind === 'link') {
      const ends = wrap.querySelectorAll('.ep-bind');
      for (let i = 0; i < ends.length; i++) {
        const row = (ends[i].closest('.ep-row') || ends[i].closest('.field')) as HTMLElement | null;
        if (row) row.classList.add('end-mark');
      }
    }
    const base: Path = [SECTION[s.kind], s.index];
    const scope = s.iface || base;
    let target = this.detail ? this.detailElement(wrap, scope, this.detail) : null;
    if (!target && s.entry) target = this.entryElement(wrap, s.entry);
    if (!target && s.iface) target = this.byPath(wrap, 'details.card', 'data-card', J(s.iface));
    if (!target && s.route) target = this.byPath(wrap, 'details.card', 'data-card', J(s.route));
    if (!target) target = wrap.querySelector('.insp-head');
    if (!target) return;
    target.classList.add('sel-mark');
    target.setAttribute('aria-current', 'true');
    const tag = this.e('span', { class: 'sel-tag' }, [this.e('span', { 'aria-hidden': 'true' }, ['▸ ']), 'Selected']);
    if (target.tagName === 'DETAILS') {
      const sum = target.querySelector('summary') as HTMLElement;
      const title = sum.querySelector('.card-title');
      sum.insertBefore(tag, title ? title.nextSibling : sum.firstChild);
    } else if (target.classList.contains('insp-head')) {
      // after the name (the first row has no room to spare); the heading's accessible name stays the name, aria-current says it
      const h3 = target.querySelector('h3');
      tag.setAttribute('aria-hidden', 'true');
      if (h3) h3.appendChild(tag);
      else target.appendChild(tag);
    } else if (target.classList.contains('field')) {
      const label = target.querySelector('label');
      if (label) label.appendChild(tag);
      else target.insertBefore(tag, target.firstChild);
    } else {
      // before the row's own button (a created entry's row may hold its buttons deeper: then at its end)
      const btn = target.querySelector('button');
      if (btn && btn.parentElement === target) target.insertBefore(tag, btn);
      else target.appendChild(tag);
    }
    target.removeAttribute('data-cf-hidden');
    // a mark inside a folded section (the attributes) opens it
    for (let p = target.parentElement; p && p !== wrap; p = p.parentElement) {
      if (p.tagName === 'DETAILS' && !p.hasAttribute('open')) {
        p.setAttribute('open', '');
        const key = p.getAttribute('data-card');
        if (key) this.open.add(key);
      }
    }
    const key = (this.selectedRef() || '') + '|' + (this.detail ? this.detail.field + '=' + this.detail.value : '') + '|' + (target.getAttribute('data-card') || '') + '|' + (s.entry ? J(s.entry) : '');
    if (key === this.markedKey) return;
    this.markedKey = key;
    this.reveal(target);
  }

  /** The card or row of an entry (a path): its own card, else the row of its first field. */
  private entryElement(wrap: HTMLElement, path: Path): HTMLElement | null {
    const key = J(path);
    const card = this.byPath(wrap, '[data-card]', 'data-card', key);
    if (card) return card;
    const pre = key.slice(0, -1) + ',';
    const all = wrap.querySelectorAll('[data-p]');
    for (let i = 0; i < all.length; i++) {
      const v = all[i].getAttribute('data-p') as string;
      if (v === key || v.indexOf(pre) === 0) return all[i].closest('.rule-row, .list-row, .g-row, .ep-row, .svc-card, .field') as HTMLElement | null;
    }
    return null;
  }

  /** Scroll a marked section into view when it is not (wholly) visible in its scrolling panel. */
  private reveal(el: HTMLElement): void {
    let box: HTMLElement | null = el.parentElement;
    while (box && box !== this.d.body) {
      const st = this.d.defaultView ? this.d.defaultView.getComputedStyle(box) : null;
      if (st && /auto|scroll/.test(st.overflowY) && box.scrollHeight > box.clientHeight) break;
      box = box.parentElement;
    }
    if (!box || box === this.d.body || typeof el.scrollIntoView !== 'function') return;
    const r = el.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    if (r.top >= b.top && r.bottom <= b.bottom) return;
    const win = this.d.defaultView;
    const reduce = !!win && typeof win.matchMedia === 'function' && win.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ block: r.height > b.height ? 'start' : 'nearest', behavior: reduce ? 'auto' : 'smooth' });
    // Chrome now and then never starts the smooth scroll (seen in about 1 of 6 clicks in headless Chrome 155): when nothing
    // has moved after half a second, jump there. A scroll that did start, or the person's own, is left alone.
    const from = box.scrollTop;
    const pane = box;
    if (!reduce && win) win.setTimeout(() => {
      if (!el.isConnected || pane.scrollTop !== from) return;
      const now = el.getBoundingClientRect();
      const p = pane.getBoundingClientRect();
      if (now.top > p.bottom || now.bottom < p.top || (now.height <= p.height && now.bottom > p.bottom)) pane.scrollTop += now.height > p.height || now.top < p.top ? now.top - p.top : now.bottom - p.bottom;
    }, 500);
  }

  /** The first element matching `sel` whose attribute `attr` is `value` (paths contain quotes: no attribute selector). */
  private byPath(wrap: HTMLElement, sel: string, attr: string, value: string, more?: (e: Element) => boolean): HTMLElement | null {
    const all = wrap.querySelectorAll(sel);
    for (let i = 0; i < all.length; i++) if (all[i].getAttribute(attr) === value && (!more || more(all[i]))) return all[i] as HTMLElement;
    return null;
  }

  /** The row or field of `detail` in the section of `scope` (the selected interface, or the object). */
  private detailElement(wrap: HTMLElement, scope: Path, d: SelDetail & { path: string | null; count: number }): HTMLElement | null {
    const near = (e: Element | null, cls: string): HTMLElement | null => (e ? (e.closest(cls) as HTMLElement | null) : null);
    if (d.field === 'ip') {
      const lp = scope.concat('ip');
      const n = this.doc.get(lp);
      const items = n && n.kind === 'seq' ? n.items.map((it) => scalarText(it) || '') : n && n.kind === 'scalar' ? [scalarText(n) || ''] : [];
      if (!d.value) return near(this.byPath(wrap, 'input', 'data-p', J(lp)), '.field');
      const k = items.indexOf(d.value);
      let path: string | null = k < 0 ? null : J(n && n.kind === 'seq' ? lp.concat(k) : lp);
      // the address was edited since: the same place, while the list has as many addresses
      if (!path && d.path && d.count === items.length) path = d.path;
      if (!path) return null;
      d.path = path;
      d.count = items.length;
      return near(this.byPath(wrap, 'input', 'data-p', path), '.list-row');
    }
    const pm = /^parts\.(\d+)(\.|$)/.exec(d.field);
    if (pm) return wrap.querySelector(`[data-act="part-pick"][data-index="${pm[1]}"]`) as HTMLElement | null;
    // a setting of the Configuration card: its row there
    if (d.field.indexOf('settings.') === 0) return this.byPath(wrap, '[data-cfg-id]', 'data-cfg-id', d.field.slice(9));
    if (d.field === 'attr') return near(this.byPath(wrap, 'input.g-key', 'data-p', J(scope.concat('attrs')), (e) => e.getAttribute('data-k') === d.value), '.g-row');
    if (d.field === 'dhcp') return near(this.byPath(wrap, 'button.dhcp-switch', 'data-p', J(scope)), '.field');
    // a field inside a block ("protocols.bgp.asn"), or inside an entry of its list ("services.vpn.ipsec.peers[0].initiate")
    const parts: Path = d.field.split('.').flatMap((k) => { const m = /^([^[]+)\[(\d+)\]$/.exec(k); return m ? [m[1], Number(m[2])] : [k]; });
    return near(this.byPath(wrap, '[data-p]', 'data-p', J(scope.concat(parts))), '.field');
  }

  // ------------------------------------------------- a new link or relation

  /** Open a new link or relation between two endpoints chosen in the diagram (not in the model yet). */
  openDraft(kind: 'link' | 'relation', ends: Endpoint[]): void {
    const taken = this.doc.allIds();
    const base = (kind === 'relation' ? 'rel-' : '') + ends.map((e) => e.device).join('-');
    this.draft = { kind, ends, values: { id: this.doc.uniqueId(base, taken), label: '', protocol: '', direction: 'bidirectional', medium: '', speed: '', ports: kind === 'link' ? 'on' : '' } };
  }

  /**
   * Tab or Shift+Tab out of a field whose text was edited. Committing the
   * value redraws the form, which would drop the browser's own focus move
   * (to the page), so the next control is found first, the value committed,
   * and the focus put on that control again: found by its attributes, else
   * at the same position in the form. False: nothing to do (the browser's
   * own Tab applies).
   */
  tabAfterEdit(t: HTMLElement, back: boolean, commit: () => void): boolean {
    const box = t.closest('#side-body') as HTMLElement | null;
    const tt = t.getAttribute('data-t');
    if (!box || !tt || tt === 'draft') return false;
    const text = (t.tagName === 'INPUT' && (t as HTMLInputElement).type === 'text') || t.tagName === 'TEXTAREA';
    if (!text || (t as HTMLInputElement).value === (t as HTMLInputElement).defaultValue) return false;
    const order = tabbables(this.d.body);
    const next = order[order.indexOf(t) + (back ? -1 : 1)];
    if (!next) return false;
    const inBox = box.contains(next);
    const pos = inBox ? tabbables(box).indexOf(next) : -1;
    const key = focusAttrs(next);
    commit();
    let to: HTMLElement | null = next.isConnected ? next : null;
    if (!to && inBox) {
      const now = tabbables(box);
      to = now.find((e) => sameFocusAttrs(e, key)) || now[Math.min(pos, now.length - 1)] || null;
    }
    if (to) to.focus();
    return true;
  }

  /**
   * A press on a field while another one holds typed text: `commit` writes that text. When this redraws the form, the field
   * pressed gets the focus in the new form and shows its choices, as the press would have done: true, the press is done.
   */
  pressAfterEdit(target: Element, commit: () => void): boolean {
    const t = target.closest('input, select, textarea') as HTMLInputElement | null;
    const box = t ? (t.closest('#side-body') as HTMLElement | null) : null;
    const a = this.d.activeElement as HTMLInputElement | null;
    if (!t || !box || t.disabled || t.type === 'checkbox' || t.type === 'radio' || !a || a === t || !box.contains(a)) return false;
    const tt = a.getAttribute('data-t');
    if (!tt || tt === 'draft' || !(a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && a.type === 'text')) || a.value === a.defaultValue) return false;
    const key = focusAttrs(t);
    commit();
    if (t.isConnected) return false;
    const to = tabbables(box).find((e) => sameFocusAttrs(e, key)) as HTMLInputElement | undefined;
    if (!to) return false;
    to.focus();
    if (to.tagName === 'SELECT') {
      try {
        to.showPicker();
      } catch {
        // (a browser without it: the select has the focus)
      }
    } else {
      to.setSelectionRange(to.value.length, to.value.length);
      to.click();
    }
    return true;
  }

  /**
   * A new link or relation from "+ Add" (FORM-4): the same draft as from the
   * diagram, with both ends still to choose in the form; nothing is in the
   * model before it is complete and created.
   */
  openPickDraft(kind: 'link' | 'relation'): void {
    const taken = this.doc.allIds();
    this.draft = { kind, ends: [{ device: '' }, { device: '' }], pick: true, values: { id: this.doc.uniqueId(kind === 'link' ? 'link1' : 'rel1', taken), label: '', protocol: '', direction: 'bidirectional', medium: '', speed: '', ports: kind === 'link' ? 'on' : '' } };
  }

  /**
   * Put the cursor in the draft's first field to fill in: the device of its
   * first end when the ends are still to choose, else its ID with the
   * suggestion selected.
   */
  focusDraft(): void {
    const dr = this.draft;
    const end = dr && dr.pick ? dr.ends.findIndex((e) => !e.device) : -1;
    if (end >= 0) {
      const s = this.d.getElementById(`draft-end-${end}`) as HTMLElement | null;
      if (s) {
        s.focus();
        return;
      }
    }
    const i = this.d.getElementById('draft-id') as HTMLInputElement | null;
    if (!i) return;
    i.focus();
    i.select();
  }

  /** An end of a draft chosen in its form: its device (the port is reset) or its port. */
  draftEnd(t: HTMLElement): void {
    const dr = this.draft;
    const k = Number(t.getAttribute('data-end-index'));
    if (!dr || !dr.ends[k]) return;
    const v = (t as HTMLSelectElement).value;
    if (t.getAttribute('data-part') === 'device') dr.ends[k] = { device: v };
    else dr.ends[k] = v ? { device: dr.ends[k].device, iface: v } : { device: dr.ends[k].device };
    const id = t.id;
    this.host.changed('filter');
    const again = this.d.getElementById(id);
    if (again) again.focus();
  }

  /** Discard the draft (nothing was added to the model); one from + Add gives the focus back to that + Add. */
  cancelDraft(say = true): void {
    if (!this.draft) return;
    const kind = this.draft.kind;
    const pick = !!this.draft.pick;
    this.draft = null;
    if (say) this.host.toast(`The new ${kind === 'link' ? 'physical link' : 'relation'} was discarded; nothing was added.`);
    this.host.changed('filter');
    const add = pick ? (this.d.querySelector(`#outline [data-act="add-entity"][data-kind="${kind}"]`) as HTMLElement | null) : null;
    if (add) add.focus();
  }

  /** What still keeps the draft from being created, by field ('' fields are fine). */
  draftProblems(): { [k: string]: string } {
    const dr = this.draft;
    if (!dr) return {};
    const v = dr.values;
    const out: { [k: string]: string } = {};
    const id = v.id.trim();
    const what = dr.kind === 'link' ? 'physical link' : 'relation';
    if (!id) out.id = `Required: the new ${what} needs an ID.`;
    else if (!ID_RE.test(id)) out.id = 'An ID uses letters, digits and _ . - (up to 64 characters), and starts with a letter, a digit or _.';
    else if (this.doc.allIds().has(id)) out.id = `“${id}” is already used; IDs are unique across the model.`;
    const model = this.doc.result.model;
    if (dr.kind === 'relation') {
      const p = v.protocol.trim();
      if (!p) out.protocol = 'Choose a protocol (or type its name).';
      else if (!PROTO_RE.test(normalizeProtocol(p))) out.protocol = `“${p}” is not a protocol name: use letters, digits and _ . + -`;
      else if (model && dr.ends.some((e) => !!e.device && this.isL2Switch(e.device)) && relationNeedsLayer3(protocolBase(model.protocols, normalizeProtocol(p)), lookupProtocol(model.protocols, p).category)) {
        const l2 = dr.ends.filter((e) => this.isL2Switch(e.device)).map((e) => e.device);
        out.protocol = `${p} requires Layer 3: ${l2.join(' and ')} ${l2.length === 1 ? 'is a Layer 2 switch' : 'are Layer 2 switches'} (make ${l2.length === 1 ? 'it a Layer 3 switch in its' : 'them Layer 3 switches in their'} Edit tab first).`;
      } else if (model && dr.ends.every((e) => !!e.device)) {
        const dup = duplicateRelation(model, dr.ends, { protocol: p, label: v.label, direction: v.direction === 'unidirectional' ? 'unidirectional' : 'bidirectional' });
        if (dup) out.ends = `The same relation already exists (“${dup.id}”: same endpoints, protocol, label and direction). Give this one another label or direction, or cancel.`;
      }
    }
    const open = dr.ends.findIndex((e) => !e.device);
    if (open >= 0) out.ends = dr.kind === 'link' ? `Choose the device of End ${open === 0 ? 'A' : 'B'}.` : `Choose the device of endpoint ${open + 1}.`;
    if (!out.ends && model) {
      const why = pairProblem(model, dr.kind === 'link' ? 'physical' : 'logical', dr.ends[0], dr.ends[1]);
      if (why) out.ends = `These endpoints can no longer be connected: ${why}.`;
    }
    return out;
  }

  /** The form of a draft: its endpoints, its values, what is still missing, Create and Cancel. */
  private renderDraft(w: HTMLElement, dr: ConnectionDraft): void {
    const link = dr.kind === 'link';
    const what = link ? 'physical link' : 'relation';
    const model = this.doc.result.model;
    w.appendChild(materialize(objectHead(link ? 'new physical link' : 'new relation', link ? 'New physical link' : 'New logical relation', undefined, null), this.d));
    w.appendChild(this.e('p', { class: 'draft-note' }, [`Not in the model yet. Fill in the required fields (marked *) and press Create ${what}; Cancel discards it.`]));
    const input = (k: string, label: string, required: boolean, suggestions?: string[], placeholder?: string): HTMLElement => {
      const attrs: { [k: string]: string } = { type: 'text', id: 'draft-' + k, 'data-t': 'draft', 'data-k': k, spellcheck: 'false', autocomplete: 'off', 'aria-describedby': 'draft-err-' + k };
      if (required) {
        attrs.required = '';
        attrs['aria-required'] = 'true';
      }
      if (placeholder) attrs.placeholder = placeholder;
      const i = this.e('input', attrs) as HTMLInputElement;
      i.value = dr.values[k] || '';
      const ctl = suggestions ? this.suggestBox(i, suggestions, k === 'protocol' ? 'protocols' : k === 'medium' ? 'media' : 'speeds') : i;
      return this.e('div', { class: 'field' }, [this.e('label', { for: 'draft-' + k }, [label + (required ? ' *' : '')]), ctl, this.e('div', { class: 'field-err', id: 'draft-err-' + k, role: 'status' })]);
    };
    const identity = this.group('Identity', [input('id', 'ID', true), input('label', 'Label', false)], 'identity');
    // (from + Add the ends come first: they are what to choose; the ID is proposed)
    if (!dr.pick) w.appendChild(identity);
    // from + Add: a device and a port picker per end (the port: whole device, or one of its ports)
    const pickRow = (e: Endpoint, k: number): HTMLElement => {
      const side = link ? `End ${k === 0 ? 'A' : 'B'}` : `Endpoint ${k + 1}`;
      const dev = this.e('select', { id: `draft-end-${k}`, 'data-t': 'draft-end', 'data-part': 'device', 'data-end-index': String(k), 'aria-required': 'true', 'aria-describedby': 'draft-err-ends' }) as HTMLSelectElement;
      dev.appendChild(this.e('option', { value: '' }, ['Choose a device']));
      for (const d of this.deviceIds()) dev.appendChild(this.e('option', { value: d }, [d]));
      dev.value = e.device;
      if (!e.device) dev.classList.add('unset');
      const port = this.e('select', { id: `draft-port-${k}`, 'data-t': 'draft-end', 'data-part': 'port', 'data-end-index': String(k), 'aria-label': `Port of ${side}` }) as HTMLSelectElement;
      port.appendChild(this.e('option', { value: '', title: link ? 'No port named: the cable ends at the device itself (a hollow end in the diagram).' : 'No interface named: drawn from the device-level port, beside its name.' }, ['(whole device)']));
      if (e.device) for (const o of this.ifaceOptions(e.device, link)) port.appendChild(this.e('option', { value: o.id }, [o.label]));
      else port.disabled = true;
      port.value = e.iface || '';
      return this.e('div', { class: 'field', 'data-end': k === 0 ? 'A' : 'B' }, [this.e('label', { for: dev.id }, [side + ' *']), this.e('span', { class: 'ctl row' }, [dev, port])]);
    };
    const endRow = (e: Endpoint, side: string): HTMLElement =>
      this.e('div', { class: 'field draft-end', 'data-end': side }, [
        this.e('span', { class: 'draft-end-side' }, [link ? `End ${side}` : `Endpoint ${side === 'A' ? 1 : 2}`]),
        this.e('span', { class: 'ro' }, [model ? endpointName(model, e) : endpointText(e)]),
        this.e('code', { class: 'ih-id' }, [endpointText(e)]),
      ]);
    const ends = dr.pick ? [pickRow(dr.ends[0], 0), pickRow(dr.ends[1], 1)] : [endRow(dr.ends[0], 'A'), endRow(dr.ends[1], 'B')];
    if (link) ends.push(...this.draftPortsRow(dr));
    w.appendChild(this.group(link ? 'Ends' : 'Endpoints', [...ends, this.e('div', { class: 'field-err', id: 'draft-err-ends', role: 'status' })], 'ends'));
    if (dr.pick) w.appendChild(identity);
    if (link) {
      w.appendChild(this.group('Cable', [input('medium', 'Medium', false, MEDIA), input('speed', 'Speed', false, ['100M', '1G', '10G', '25G', '40G', '100G', '400G'])], 'cable'));
    } else {
      const l2ends = dr.ends.filter((e) => this.isL2Switch(e.device)).map((e) => e.device);
      const protos = Array.from(builtinProtocols().keys())
        .concat(this.ids('protocol'))
        .filter((x) => !l2ends.length || !relationNeedsLayer3(model ? protocolBase(model.protocols, x) : x, (builtinProtocols().get(x) || { category: '' }).category));
      const dir = this.e('select', { id: 'draft-direction', 'data-t': 'draft', 'data-k': 'direction' }, [
        this.e('option', { value: 'bidirectional' }, ['Bidirectional']),
        this.e('option', { value: 'unidirectional' }, ['Unidirectional (endpoint 1 → endpoint 2)']),
      ]) as HTMLSelectElement;
      dir.value = dr.values.direction === 'unidirectional' ? 'unidirectional' : 'bidirectional';
      w.appendChild(this.group('Protocol', [input('protocol', 'Protocol', true, protos, 'Select or type a protocol'), this.e('div', { class: 'field' }, [this.e('label', { for: 'draft-direction' }, ['Direction']), dir])], 'protocol'));
    }
    w.appendChild(
      this.e('div', { class: 'row-btns draft-actions' }, [
        this.e('button', { type: 'button', class: 'primary', id: 'draft-create', 'data-act': 'draft-create' }, [`Create ${what}`]),
        this.e('button', { type: 'button', 'data-act': 'draft-cancel' }, ['Cancel']),
      ]),
    );
    this.updateDraftUi();
  }

  /**
   * "Create a port on each end" of a new cable (on unless switched off): its whole-device ends that can take a port,
   * with the names the ports get. Nothing to show when both ends name a port or take none (a cloud).
   */
  private draftPortsRow(dr: ConnectionDraft): HTMLElement[] {
    const named = dr.ends.map((e) => ({ e, p: this.doc.newPortAt(endpointText(e)) })).filter((x) => !!x.p);
    if (!named.length) return [];
    const box = this.e('input', { type: 'checkbox', id: 'draft-ports', 'data-t': 'draft', 'data-k': 'ports', 'aria-describedby': 'draft-ports-names' }) as HTMLInputElement;
    box.checked = !!dr.values.ports;
    const model = this.doc.result.model;
    const sw = named.filter((x) => {
      const d = model ? model.index.devices.get(x.e.device) : undefined;
      return !!d && capabilities(d).switchFeatures;
    });
    const next = sw.length ? ` ${sw.map((x) => x.e.device).join(' and ')} ${sw.length === 1 ? 'is a switch: its port needs' : 'are switches: their ports need'} VLANs next.` : '';
    const names = named.map((x) => `${x.e.device}:${(x.p as { id: string }).id}`).join(' and ');
    return [
      this.e('div', { class: 'field draft-ports' }, [
        this.e('label', { class: 'check' }, [box, named.length === 2 ? ' Create a port on each end' : ` Create a port on ${named[0].e.device}`]),
        this.e('p', { class: 'muted small', id: 'draft-ports-names' }, [`New: ${names}. A router, server or endpoint uses a cable only at a port.${next}`]),
      ]),
    ];
  }

  /** A value of the draft was typed or chosen: keep it, and update its messages and the Create button. */
  draftInput(t: HTMLElement): void {
    const k = t.getAttribute('data-k');
    if (!this.draft || !k) return;
    const box = t as HTMLInputElement;
    this.draft.values[k] = box.type === 'checkbox' ? (box.checked ? 'on' : '') : box.value;
    this.updateDraftUi();
  }

  /** Messages of the draft form and whether Create is possible, without re-rendering it (the cursor stays). */
  private updateDraftUi(): void {
    const p = this.draftProblems();
    for (const k of ['id', 'protocol', 'ends']) {
      const m = this.d.getElementById('draft-err-' + k);
      if (m) m.textContent = p[k] || '';
      const i = this.d.getElementById('draft-' + k);
      if (i) i.setAttribute('aria-invalid', p[k] ? 'true' : 'false');
    }
    const b = this.d.getElementById('draft-create') as HTMLButtonElement | null;
    if (b) {
      b.disabled = Object.keys(p).length > 0;
      b.title = b.disabled ? 'Complete the required fields first' : `Add it to the model (one undo step)`;
    }
  }

  /** Create the drafted link or relation (one undo step) and select it; refused while something is missing. */
  createDraft(): boolean {
    const dr = this.draft;
    if (!dr) return false;
    const p = this.draftProblems();
    const first = ['id', 'protocol'].find((k) => p[k]);
    if (Object.keys(p).length) {
      this.updateDraftUi();
      const f = first ? (this.d.getElementById('draft-' + first) as HTMLElement | null) : null;
      if (f) f.focus();
      return false;
    }
    const v = dr.values;
    const id = v.id.trim();
    const fields: Array<[string, string]> =
      dr.kind === 'link'
        ? [['medium', v.medium], ['speed', v.speed], ['label', v.label]]
        : [['protocol', v.protocol], ['label', v.label], ['direction', v.direction === 'unidirectional' ? 'unidirectional' : '']];
    const index = this.doc.addConnection(dr.kind, id, dr.ends.map(endpointText), fields, !!v.ports);
    this.draft = null;
    this.didCreate([dr.kind === 'link' ? 'links' : 'relations', index], `Added ${dr.kind === 'link' ? 'physical link' : 'relation'} “${id}”. Undo with Ctrl+Z.`, null, { sel: { kind: dr.kind, index } });
    return true;
  }

  private renderDocument(w: HTMLElement): void {
    const docIssues = this.doc.errors.concat(this.doc.warnings).filter((i) => !this.doc.issueEntity(i));
    w.appendChild(this.header('model', this.doc.text(['title']) || 'Untitled model', null, docIssues));
    this.headIssues = docIssues;
    if (ENTITY_KINDS.every((k) => this.doc.entities(k).length === 0)) {
      w.appendChild(this.e('p', { class: 'hint-empty' }, ['This model is empty. Add a device, link, network, relation, group or protocol with “+ Add” in the Objects list; nothing is filled in for you.']));
    }
    w.appendChild(
      this.group(
        'Model',
        [
          this.textField(['title'], 'Title', 'top'),
          this.textField(['description'], 'Description', 'top', 'textarea'),
          this.textField(['doc_base'], 'Link base URL', 'top', 'text', undefined, 'Optional: the http:, https: or file: folder that relative links resolve against.', 'file:///srv/netdocs/'),
          this.textField(['as_of'], 'Date of the model', 'top', 'text', undefined, 'Optional: what expiry dates are compared with (never the clock).', '2027-01-31'),
          this.showAttrsField(),
        ],
        'model',
      ),
    );
    w.appendChild(
      this.group('File', [
        this.field('Model format version', this.e('span', { class: 'ro' }, [this.doc.text(['netatlas']) || '(missing)']), ['netatlas'], 'The YAML format version (not the app version). Only 1 is supported.'),
        this.e('p', { class: 'muted small file-note' }, [`File: ${this.doc.fileName} (${this.host.fileState()}).`]),
      ], 'file'),
    );
    w.appendChild(this.group('Consistency checks', [this.checksField()], 'checks'));
    const other = this.otherProps([], 'document');
    if (other.firstChild) w.appendChild(this.group('More', [other], 'more'));
  }

  /**
   * `show_attrs`: the attrs keys drawn on device boxes and cable labels, as
   * chips in their order, and a choice of the keys the model's devices and
   * cables use. A key no object has stays (it draws nothing); removing the
   * last chip removes the key.
   */
  private showAttrsField(): HTMLElement {
    const p: Path = ['show_attrs'];
    const listed = this.listTexts(p);
    const model = this.doc.result.model;
    const used = new Set<string>();
    if (model) {
      for (const d of model.devices) for (const [k] of d.attrs) used.add(k);
      for (const l of model.links) for (const [k] of l.attrs) used.add(k);
    }
    const n = this.doc.get(p);
    const box = this.e('div', { class: 'chips-ed', 'data-show-attrs': '' });
    const items: Array<{ id: string; path: Path }> = [];
    if (n && n.kind === 'seq') n.items.forEach((it, j) => items.push({ id: scalarText(it) || '', path: p.concat(j) }));
    for (const x of items) {
      const title = used.has(x.id) ? `Drawn where a device or cable has ${x.id}` : `No device or cable has ${x.id}: it draws nothing`;
      box.appendChild(this.e('span', { class: 'ref-chip', 'data-member': x.id, title }, [x.id, this.e('button', { type: 'button', class: 'mini', 'data-act': 'show-attr-del', 'data-p': J(x.path), title: `Stop drawing ${x.id}`, 'aria-label': `Stop drawing ${x.id}` }, ['×'])]));
    }
    const left = Array.from(used).filter((k) => listed.indexOf(k) < 0).sort(compareNames);
    const sel = this.e('select', { 'data-p': J(p), 'data-t': 'show-attr-append', 'data-o': 'top', 'aria-label': 'Draw an attribute on the diagram' }) as HTMLSelectElement;
    sel.appendChild(this.e('option', { value: '' }, [left.length ? '+ draw an attribute…' : used.size ? '(every attribute is drawn)' : '(no device or cable has attributes)']));
    for (const k of left) sel.appendChild(this.e('option', { value: k }, [k]));
    sel.classList.add('unset');
    box.appendChild(sel);
    return this.field('Attributes on the diagram', box, p, 'Optional: attrs keys (serial, rack_unit …) whose values are drawn on device boxes and cable labels. Values with an address are always drawn.');
  }

  /**
   * Every consistency check with its default severity, and what this model
   * makes of it: the default, another severity, or off (written to the
   * model's `checks:` section; the default writes nothing).
   */
  private checksField(): HTMLElement {
    const box = this.e('div', { class: 'checks-ed' });
    box.appendChild(this.e('p', { class: 'muted small' }, ['A check runs only on data the model has. Set one off or to another severity for this model.']));
    const table = this.e('table', { class: 'ports checks-table' }, [this.e('tr', {}, [this.e('th', {}, ['check']), this.e('th', {}, ['in this model'])])]);
    for (const c of CHECKS) {
      const cur = this.doc.checkSetting(c.id);
      const s = this.e('select', { 'data-t': 'check-setting', 'data-k': c.id, 'aria-label': `${c.title} (${c.id})` }) as HTMLSelectElement;
      s.appendChild(this.e('option', { value: '' }, [`Default (${c.severity})`]));
      for (const v of ['error', 'warning', 'info', 'off']) if (v !== c.severity) s.appendChild(this.e('option', { value: v }, [v === 'off' ? 'Off' : v.charAt(0).toUpperCase() + v.slice(1)]));
      if (cur && ['error', 'warning', 'info', 'off'].indexOf(cur) < 0) s.appendChild(this.e('option', { value: cur }, [cur + ' (not a setting)']));
      s.value = cur === c.severity ? '' : cur;
      table.appendChild(
        this.e('tr', { 'data-check': c.id, class: cur ? 'changed' : '' }, [
          this.e('td', { title: 'Reads: ' + c.reads }, [this.e('span', {}, [c.title]), this.e('code', { class: 'check-id' }, [c.id])]),
          this.e('td', {}, [s]),
        ]),
      );
    }
    box.appendChild(table);
    for (const is of this.doc.issuesAt(['checks'])) box.appendChild(this.issueMsg(is));
    return box;
  }

  /**
   * The header of the edit panel: one row with the object's type, its
   * validation state and its actions, and the object's name below it at full
   * width (long names wrap; nothing is cut off). The row wraps in a narrow
   * panel, and the action buttons drop their text, keeping icon, accessible
   * name and tooltip.
   */
  private header(kind: string, title: string, actions: HTMLElement | null, issues: Issue[], id?: string): HTMLElement {
    const errors = issues.filter((i) => i.severity === 'error').length;
    // the same header as in Details (panels.ts), with the actions added to its first row
    const head = materialize(objectHead(kind, title, id, { errors, warnings: issues.length - errors }), this.d) as HTMLElement;
    if (actions) (head.querySelector('.ih-row') as HTMLElement).appendChild(actions);
    const ref = this.sel && this.sel.kind !== 'document' && id !== undefined ? entityRef(this.sel.kind, id) : '';
    const other = ref && this.host.drawnElsewhere ? this.host.drawnElsewhere(ref) : null;
    if (other) {
      const name = (v: string): string => (v === 'logical' ? 'Logical' : 'Physical');
      head.appendChild(this.e('p', { class: 'ih-elsewhere' }, [`Not drawn in the ${name(other === 'logical' ? 'physical' : 'logical')} view. `, this.e('button', { type: 'button', class: 'mini', 'data-act': 'show-in', 'data-ref': ref, 'data-view': other }, [`Show in ${name(other)}`])]));
    }
    return head;
  }

  /** How the header names an entity: as Details does when the model has it, else from the file. */
  private entityHead(kind: EntityKind, index: number): { kind: string; title: string; id?: string } {
    const id = this.doc.entities(kind)[index]?.id;
    const model = this.doc.result.model;
    const fromModel = model && id ? headOf(model, entityRef(kind, id)) : null;
    return fromModel || { kind, title: this.entityLabel(kind, index) };
  }

  /**
   * Duplicate and Delete for one entity: in the Edit tab's header and, as
   * quick actions, on its row of the model outline. Both are the same
   * buttons ("dup-entity", "del-entity") and act through onClick, so the
   * confirmation, undo, selection and modified state are the same too.
   */
  private entityActions(kind: EntityKind, index: number, cls = 'insp-actions'): HTMLElement {
    const id = this.doc.entities(kind)[index]?.id || '(no id)';
    const btn = (act: string, name: string, label: string, tip: string, extra: string): HTMLElement =>
      this.e('button', { type: 'button', class: 'icon-btn' + extra, 'data-act': act, 'data-kind': kind, 'data-index': String(index), 'aria-label': `${label} ${kind} ${id}`, title: tip }, [
        icon(this.d, name) as unknown as Node,
        this.e('span', { class: 'ib-label', 'aria-hidden': 'true' }, [label]),
      ]);
    // (a copy of a cable would join ports that are already cabled: there is nothing to copy it onto)
    const copyable = kind !== 'link' && kind !== 'interconnect';
    return this.e('div', { class: cls, role: 'group', 'aria-label': `Actions for ${kind} ${id}` }, [
      ...(copyable ? [btn('dup-entity', 'duplicate', 'Duplicate', `Duplicate this ${kind}: add a copy with a new id`, '')] : []),
      btn('del-entity', 'delete', 'Delete', `Delete this ${kind} (asks first; can be undone)`, ' danger'),
    ]);
  }

  /** The issues of the object that the form shows, each under the id it is marked with (renderInspector starts it anew). */
  private shownIssues = new Map<Issue, string>();
  /** The issues the header counts (renderEntity, renderDocument); placeIssues puts each one where it is shown. */
  private headIssues: Issue[] = [];

  /** An issue's message at its field. The element is marked, so placeIssues knows where the issue is shown. */
  private issueMsg(is: Issue, id?: string): HTMLElement {
    let n = this.shownIssues.get(is);
    if (!n) {
      n = String(this.shownIssues.size + 1);
      this.shownIssues.set(is, n);
    }
    const attrs: { [k: string]: string } = { class: is.severity === 'error' ? 'field-err' : 'field-warn', 'data-shown-issue': n };
    if (id) attrs.id = id;
    return this.e('div', attrs, [is.message, this.removeKey(is)]);
  }

  /** A removed key that is only ignored: a button that deletes it (null for any other problem). */
  private removeKey(is: Issue): HTMLElement | null {
    const p = is.code === 'removed-key' ? this.doc.issuePath(is) : null;
    return p ? this.e('button', { type: 'button', class: 'mini issue-fix', 'data-act': 'del-item', 'data-p': J(p), title: 'Delete this key from the model (Ctrl+Z brings it back)', 'aria-label': `Delete ${String(p[p.length - 1])}` }, ['Delete']) : null;
  }

  /**
   * Each issue the header counts is shown once (FORM-4). An issue with a
   * message at its field is shown there (a second message of the same issue
   * is removed; the field's own one, which describes its control, is kept).
   * Inside a folded section or card, the section's summary counts it with a
   * badge, and a click on the badge opens the section and focuses the field.
   * An issue that no field shows (model-level ones, the keys the form has no
   * field for) is listed in the box under the header, so none can be hidden.
   */
  private placeIssues(wrap: HTMLElement, list: Issue[]): void {
    if (!list.length) return;
    const rest: Issue[] = [];
    const folds = new Map<HTMLElement, Issue[]>();
    for (const is of list) {
      const n = this.shownIssues.get(is);
      const els = n ? (Array.prototype.slice.call(wrap.querySelectorAll(`[data-shown-issue="${n}"]`)) as HTMLElement[]) : [];
      if (!els.length) {
        rest.push(is);
        continue;
      }
      // (NAT's own category before Services, whose block it is written in)
      const keep = els.filter((x) => !!x.closest('[data-cat="nat"]'))[0] || els.filter((x) => /^fm-/.test(x.id))[0] || els[0];
      for (const x of els) if (x !== keep) x.remove();
      for (let d = foldOf(keep); d; d = foldOf(d)) {
        const at = folds.get(d) || [];
        at.push(is);
        folds.set(d, at);
      }
    }
    folds.forEach((iss, det) => {
      const sum = det.firstElementChild;
      if (!sum || sum.tagName !== 'SUMMARY') return;
      const errs = iss.filter((i) => i.severity === 'error').length;
      const tip = `${plural(errs, 'error')}, ${plural(iss.length - errs, 'warning')} in here: click to show`;
      // a card that already counts its problems keeps its badge (always shown); it now also leads to them
      const own = Array.prototype.filter.call(sum.children, (c: Element) => c.classList.contains('ol-badge'))[0] as HTMLElement | undefined;
      if (own) {
        own.setAttribute('data-act', 'issue-jump');
        own.title = tip;
        return;
      }
      const b = this.e('span', { class: 'ol-badge fold-issues ' + (errs ? 'err' : 'warn'), 'data-act': 'issue-jump', title: tip }, [String(iss.length), this.e('span', { class: 'sr-only' }, [` (${plural(errs, 'error')}, ${plural(iss.length - errs, 'warning')})`])]);
      const del = sum.querySelector(':scope > button');
      sum.insertBefore(b, del);
    });
    if (rest.length) {
      const head = wrap.querySelector('.insp-head');
      wrap.insertBefore(this.issueBox(rest), head ? head.nextSibling : wrap.firstChild);
    }
  }

  /** A folded section's issue badge: open the section (and the cards around the issue) and focus the field of its first issue. */
  private revealIssue(badge: HTMLElement): void {
    const det = badge.closest('details');
    const m = det ? (det.querySelector('[data-shown-issue]') as HTMLElement | null) : null;
    if (!m) return;
    for (let d: HTMLElement | null = foldOf(m); d; d = foldOf(d)) {
      d.removeAttribute('data-cf-hidden');
      if (d.hasAttribute('open')) continue;
      d.setAttribute('open', '');
      const key = d.getAttribute('data-card');
      if (key) this.open.add(key);
    }
    const wrap = m.closest('.inspector') || this.d;
    const described = m.id ? (wrap.querySelector(`[aria-describedby~="${m.id}"]`) as HTMLElement | null) : null;
    const box = m.closest('.field, .card, .fgroup') || m.parentElement;
    // the row the message stands under (an unknown key), else the first control of its section that is not in a closed fold
    const row = m.previousElementSibling;
    const inFold = (x: Element): boolean => !!x.closest('details:not([open])');
    const near = (e: Element | null): HTMLElement | null => (e ? ((Array.prototype.slice.call(e.querySelectorAll('input:not([type="hidden"]), select, textarea')) as HTMLElement[]).find((x) => !inFold(x)) || null) : null);
    // a message about the list itself stands above the button that adds an entry
    const next = m.nextElementSibling;
    const add = next && next.classList.contains('rule-add') ? (next.querySelector('button') as HTMLElement | null) : null;
    const ctl = described || add || near(row && row.classList.contains('g-row') ? row : null) || near(box);
    if (typeof m.scrollIntoView === 'function') m.scrollIntoView({ block: 'nearest' });
    if (ctl) ctl.focus({ preventScroll: true });
  }

  /** The issues listed under the header (which counts them): those that no field of the form shows. */
  private issueBox(list: Issue[]): HTMLElement {
    const ul = this.e('ul', { class: 'issue-list' });
    for (const is of list.slice(0, 30)) {
      ul.appendChild(
        this.e('li', { class: is.severity, 'data-check': is.check || '' }, [
          this.e('b', {}, [is.severity === 'error' ? 'Error: ' : is.severity === 'warning' ? 'Warning: ' : 'Info: ']),
          this.e('span', { class: 'msg' }, [is.message]),
          is.check ? this.e('code', { class: 'check-id', title: 'Consistency check' }, [' ' + is.check]) : null,
          this.removeKey(is),
        ]),
      );
    }
    if (list.length > 30) ul.appendChild(this.e('li', {}, [`… and ${list.length - 30} more`]));
    return ul;
  }

  private renderEntity(w: HTMLElement, kind: EntityKind, index: number): void {
    const doc = this.doc;
    const base: Path = [SECTION[kind], index];
    const node = doc.get(base);
    const issues = doc.issuesAt(base);
    const head = this.entityHead(kind, index);
    const actions = this.entityActions(kind, index);
    // a device's Device view, one click away from its form (a read-only pop-up; nothing is edited): an icon with its
    // name and tooltip, so Duplicate and Delete keep their words in the header's one row
    const devId = kind === 'device' ? doc.entities(kind)[index]?.id : undefined;
    if (devId && this.host.deviceView) {
      actions.insertBefore(
        this.e('button', { type: 'button', class: 'icon-btn icon-only', 'data-act': 'device-view', 'data-kind': kind, 'data-index': String(index), 'aria-label': `Device view of ${devId}`, title: 'Device view: this device with its connections and their addresses, in a pop-up (V)' }, [
          icon(this.d, 'device-view') as unknown as Node,
        ]),
        actions.firstChild,
      );
    }
    // a documentation link is one click away from the header (the field itself is in Identity)
    if (kind !== 'protocol') {
      const open = this.docOpenAction(base.concat('doc'), `${kind} ${doc.entities(kind)[index]?.id || '(no id)'}`);
      if (open) actions.insertBefore(open, actions.firstChild);
    }
    w.appendChild(this.header(head.kind, head.title, actions, issues, head.id));
    this.headIssues = issues;
    if (!node || node.kind !== 'map') {
      w.appendChild(this.e('p', { class: 'muted' }, ['This entry is not a mapping; edit it in the YAML tab or delete it.']));
      if (node) w.appendChild(this.generic(base, node, 0));
      return;
    }
    const o = kind;
    const g = (title: string, kids: Array<HTMLElement | null>, key: string): void => {
      w.appendChild(this.group(title, kids, key));
    };
    // Notes: folded, with what they say (or "empty") in their summary; the documentation link is in Identity, never folded
    const notes = (): void => {
      const d = (doc.text(base.concat('description')) || '').split('\n')[0];
      const sum = d ? (d.length > 40 ? d.slice(0, 39) + '…' : d) : 'empty';
      const grp = this.group('Notes', [this.textField(base.concat('description'), 'Description', o, 'textarea')], 'notes', sum);
      // a note that is written is shown (a device's, where it comes early; the rest keep it folded)
      if (kind === 'device' && d) {
        grp.setAttribute('open', '');
        // (not remembered as opened by the person: another device's empty note stays folded)
        grp.setAttribute('data-auto-open', '');
      }
      w.appendChild(grp);
    };
    if (kind === 'device') {
      // the calmer Edit page (EDIT-UX): Identity open, every other part in a category folded to one line
      this.renderDevice(w, base, index);
      return;
    } else if (kind === 'link') {
      g('Identity', [this.idField(base, kind), this.textField(base.concat('label'), 'Label', o), this.docField(base, o)], 'identity');
      g('Ends', [this.endpointField(base.concat('a'), 'End A', o, false), this.endPortField(base.concat('a'), 'A'), this.endpointField(base.concat('b'), 'End B', o, false), this.endPortField(base.concat('b'), 'B'), this.tagMismatchNote(index)], 'ends');
      g('Cable', [
        this.comboField(base.concat('speed'), 'Speed', o, ['100M', '1G', '10G', '25G', '40G', '100G', '400G'].map((v) => ({ value: v })), 'speeds', 'The link’s speed; a port’s own speed is under its Port details.'),
        this.comboField(base.concat('medium'), 'Medium', o, MEDIA.map((v) => ({ value: v })), 'media', 'Set on the link only, not on ports.'),
        this.textField(base.concat('cable'), 'Cable / circuit id', o),
        this.directionField(base.concat('direction'), true),
        this.wifiNetworkField(base),
      ], 'cable');
      const lparts = this.partsGroup(base, 'link');
      if (lparts) w.appendChild(lparts);
      notes();
    } else if (kind === 'network') {
      g('Identity', [this.idField(base, kind), this.textField(base.concat('label'), 'Label', o), this.docField(base, o)], 'identity');
      const nm = doc.result.model;
      const nv = Number(doc.text(base.concat('vlan')));
      g('Addressing', [this.cidrField(base.concat('cidr'), o), this.withHelpers(this.intField(base.concat('vlan'), `VLAN ID (${VLAN_MIN}–${VLAN_MAX})`, o, 'Interfaces addressed in this network show it as their VLAN.'), base.concat('vlan'), 'int', nm ? vlanSuggestions(nm, nv).filter((s) => / \(next free\)$/.test(s.label)) : [], 'VLAN ID', 'network ' + (doc.text(base.concat('id')) || '')), ...this.vniFields(base, o)], 'addressing');
      g('Members', [this.membersField(index)], 'members');
      if (!this.simOutside) {
        const sim = this.vlanSimSection(index);
        if (sim) w.appendChild(sim);
      }
      notes();
    } else if (kind === 'relation') {
      // a Layer 3 protocol is not proposed while an endpoint is a Layer 2 switch
      const epDevs = this.listTexts(base.concat('endpoints')).map((t) => t.split(':')[0]);
      const rm = doc.result.model;
      const l2 = epDevs.some((d) => this.isL2Switch(d));
      const protos = Array.from(builtinProtocols().keys())
        .concat(this.ids('protocol'))
        .filter((x) => !l2 || !relationNeedsLayer3(rm ? protocolBase(rm.protocols, x) : x, (builtinProtocols().get(x) || { category: '' }).category));
      g('Identity', [this.idField(base, kind), this.textField(base.concat('label'), 'Label', o), this.docField(base, o)], 'identity');
      const pname = doc.text(base.concat('protocol'));
      const pprof = pname && rm ? simProfile(protocolBase(rm.protocols, pname)) : undefined;
      g('Protocol', [
        this.comboField(base.concat('protocol'), 'Protocol', o, this.protocolChoices(protos), 'protocols', 'Required. Built-in names get a default style; define others under Protocols.', 'Select or type a protocol'),
        pname ? supportNote(this.d, pprof && pprof.support ? pprof.support : CUSTOM_SUPPORT, pprof ? pprof.label : pname) : null,
        this.enumField(base.concat('category'), 'Category', o, CATEGORIES as unknown as string[], '(from protocol)'),
        this.directionField(base.concat('direction')),
      ], 'protocol');
      g('Endpoints', [this.endpointList(base.concat('endpoints'), 'Endpoints', o)], 'endpoints');
      g('Underlay', [this.overField(base.concat('over'), 'Carried over (underlay)', o, index)], 'underlay');
      const params = this.endpointParamsGroup(base);
      if (params) w.appendChild(params);
      const mlag = this.mlagGroup(base, o);
      if (mlag) w.appendChild(mlag);
      if (!this.simOutside) {
        const sim = this.relationSimSection(index);
        if (sim) w.appendChild(sim);
      }
      notes();
    } else if (kind === 'interconnect') {
      g('Identity', [this.idField(base, kind), this.textField(base.concat('label'), 'Label', o, 'text', undefined, 'Empty: its technology names it in the diagram.'), this.docField(base, o)], 'identity');
      const tname = (doc.text(base.concat('technology', 'name')) || '').toLowerCase();
      const known = TECHNOLOGY_SUGGESTIONS.find((t) => t.name.toLowerCase() === tname);
      const cls = this.icClassOf(base);
      g('Technology', [
        this.field('Class', this.labelledSelect(base.concat('class'), o, IC_CLASSES.filter((c) => c !== 'data').map((c) => [c, CLASS_TEXT[c]] as [string, string]), CLASS_TEXT.data, 'ic-class'), base.concat('class'), 'Data (the default): bytes move along it. Signal: an analog or digital signal, trigger, encoder or motor phases. Power: a supply line, with supplies and loads. Only data interconnects carry illustrative data.'),
        this.textField(base.concat('technology', 'name'), 'Technology *', 'icTechnology', 'text', technologySuggestions(cls), cls === 'power' ? 'Required: the supply, e.g. 24 V DC or 230 V AC. Suggestions only.' : 'Required. Suggestions only — any name may be written. Physical modelling: no protocol of it is simulated.', cls === 'power' ? '24 V DC, 230 V AC …' : cls === 'signal' ? 'TTL trigger, Analog 0–10 V …' : 'USB, RS-485, CAN, VME, PCIe …'),
        this.textField(base.concat('technology', 'version'), 'Version / revision', 'icTechnology', 'text', known ? known.versions : [], 'Text as written: "2.0", "FD", "revision B".'),
        this.field('Topology *', this.labelledSelect(base.concat('topology'), o, IC_TOPOLOGIES.map((t) => [t, TOPOLOGY_TEXT[t]] as [string, string]), 'Select topology'), base.concat('topology'), known ? `${known.name} is usually ${TOPOLOGY_TEXT[known.topology].toLowerCase()}.` : 'Point to point: exactly two ports. Shared: one medium (a bus) with its attachments.'),
        cls === 'data' ? this.field('Access', this.labelledSelect(base.concat('access'), o, [['controller_target', ACCESS_TEXT.controller_target]], ACCESS_TEXT.peer), base.concat('access'), 'Controllers initiate transfers with targets (several controllers are allowed; no arbitration is simulated), or all participants are peers.') : null,
      ], 'technology');
      g('Endpoints', [this.icEndpoints(base)], 'endpoints');
      const iparts = this.partsGroup(base, 'interconnect');
      if (iparts) w.appendChild(iparts);
      const data = this.icTraffic(base);
      if (data) w.appendChild(data);
      // the protocol it carries and its connector: optional, folded until they are used
      const more = !!doc.get(base.concat('protocol')) || !!doc.get(base.concat('connector'));
      const det = this.e('details', { class: 'fgroup ic-more', 'data-group': 'ic-more' }, [
        this.e('summary', { class: 'fgroup-title' }, [this.e('span', { role: 'heading', 'aria-level': '4' }, [cls === 'data' ? 'Carried protocol and connector' : 'Connector'])]),
        // (a signal or power interconnect carries no protocol)
        cls === 'data' ? this.textField(base.concat('protocol', 'name'), 'Application protocol', 'icTechnology', 'text', PROTOCOL_SUGGESTIONS.slice(), 'What it carries, if it matters (Modbus RTU over RS-485 …): descriptive.') : null,
        cls === 'data' ? this.textField(base.concat('protocol', 'version'), 'Protocol version', 'icTechnology', 'text') : null,
        this.textField(base.concat('connector'), 'Connector', o, 'text', ['USB-A', 'USB-B', 'USB-C', 'DB9', 'RJ45', 'M12', 'VPX'], 'Descriptive: it decides nothing.'),
      ]);
      if (more) det.setAttribute('open', '');
      w.appendChild(det);
      notes();
    } else if (kind === 'group') {
      const self = doc.text(base.concat('id'));
      // a public cloud's group (a region, a VPC, a VNet) names its provider
      const cloudKind = CLOUD_GROUP_KINDS.some((k) => k.id === (doc.text(base.concat('kind')) || '').toLowerCase());
      const provider = cloudKind || doc.get(base.concat('provider')) ? this.textField(base.concat('provider'), 'Provider', o, 'text', CLOUD_PROVIDERS.map((x) => x.id), cloudKind ? 'The cloud this region or virtual network is in (aws, azure, gcp, oci, or any other).' : 'Only a cloud group (cloud_region, vpc, vnet) has a provider.', 'aws') : null;
      g('Identity', [this.idField(base, kind), this.textField(base.concat('label'), 'Label', o), this.comboField(base.concat('kind'), 'Kind', o, GROUP_KINDS.map((v) => ({ value: v })), 'group kinds', undefined, 'Select or type a group kind'), provider, this.docField(base, o)], 'identity');
      g('Placement', [this.refField(base.concat('parent'), 'Parent group', o, this.ids('group').filter((x) => x !== self))], 'placement');
      // the diagram: the group as one box, or its devices again (display state, like a filter; the commands keep these in step)
      w.appendChild(this.e('div', { class: 'helpers grp-collapse', role: 'group', 'aria-label': `Diagram of group ${self || ''}` }, [
        this.e('button', { type: 'button', 'data-command': 'view.collapse' }, ['Collapse in diagram']),
        this.e('button', { type: 'button', 'data-command': 'view.expand' }, ['Expand']),
      ]));
      notes();
    } else if (kind === 'protocol') {
      g('Identity', [this.idField(base, kind), this.textField(base.concat('label'), 'Label', o)], 'identity');
      const own = simProfile(normalizeProtocol(doc.text(base.concat('id')) || ''));
      g('Drawing', [this.enumField(base.concat('category'), 'Category', o, CATEGORIES as unknown as string[], 'Select category'), this.colorField(base.concat('color'), 'Colour', o), this.enumField(base.concat('style'), 'Line style', o, LINE_STYLES as unknown as string[], '(from category)'), supportNote(this.d, own && own.support ? own.support : CUSTOM_SUPPORT, doc.text(base.concat('label')) || doc.text(base.concat('id')) || 'this protocol')], 'drawing');
      // a protocol of the model as a routing service devices can enable
      const pm = doc.result.model;
      const pid = doc.text(base.concat('id')) || '';
      const svc = pm ? pm.services.get(pid) : undefined;
      const declared = svc && !svc.builtin ? svc.params.map((x) => `${x.key} (${x.type}, ${x.scope}${x.required ? ', required' : ''})`) : [];
      if (!(svc && svc.builtin) && !BUILTIN_SERVICES.some((b) => b.id === pid)) g('Routing service', [
        this.field('Uses a router ID', this.selectEl(base.concat('router_id'), 'text', o, ['required', 'optional', 'none'], doc.text(base.concat('router_id')) || '', '(not a routing service)'), base.concat('router_id'), 'With a choice here (or parameters), devices can enable this protocol in their Protocols card.'),
        this.e('p', { class: 'muted small' }, [declared.length ? `Parameters: ${declared.join('; ')}. Edit them in the YAML tab (params:).` : 'Parameters are declared in the YAML tab (params:).']),
      ], 'service');
      notes();
    }
    const extra: HTMLElement[] = [];
    if (kind !== 'protocol') extra.push(this.attrsField(base.concat('attrs'), kind === 'relation' ? 'Protocol-specific attributes (attrs)' : 'Attributes (attrs)', o));
    const other = this.otherProps(base, kind);
    if (other.firstChild) extra.push(other);
    if (extra.length) {
      const set = extra.reduce((n, x) => n + x.querySelectorAll('.g-row').length, 0);
      w.appendChild(this.group('Attributes', extra, 'more', set ? `${set} set` : 'nothing set'));
    }
  }

  /**
   * A device's form as categories (EDIT-UX, EDIT-UX2): Identity open on top (with one fold line for hostname, group, notes
   * and link), then one folded category per part that model/form-parts.ts names, in its order, each a one-line header with
   * its computed summary, its problem badge, an ⓘ and, for a feature, its main toggle. Each part has its base content
   * here; the modules of the device types (ui/form-kit.ts) refine it. A category is a `<details>` whose data-group is the
   * part's key, so selection, problem jumps and created entries open it as any fold. A problem alone never opens one: its
   * badge does.
   */
  private renderDevice(w: HTMLElement, base: Path, index: number): void {
    const doc = this.doc;
    const form = doc.deviceForm(index);
    const kit = (this.kit = this.formKit(index, form));
    const unmanaged = doc.switchKind(index) === 'unmanaged';
    w.appendChild(this.identityPart(base, index, kit.caps.canBeGuest !== null));
    if (unmanaged) w.appendChild(this.e('p', { class: 'unmanaged-note muted small' }, ['Unmanaged: no configuration, VLANs or services. It forwards every frame it receives.']));
    if (hasPurpose(doc.text(base.concat('type')) || '') && !purposeDef(doc.text(base.concat('purpose')))) w.appendChild(this.e('p', { class: 'purpose-note muted small' }, ['Choose its purpose: what it can have follows from it.']));
    const cats = this.e('div', { class: 'cats', role: 'group', 'aria-label': `Categories of ${kit.id || 'this device'}` });
    w.appendChild(cats);
    const built = this.applianceGroups(base, index);
    for (const part of form.parts) {
      if (part.key === 'identity') continue;
      let make = (): CategorySpec | null => this.basePart(kit, part, built);
      for (const m of FORM_MODULES) {
        const b = m.parts[part.key];
        const prev = make;
        if (b) make = () => b(kit, part, prev);
      }
      const spec = make();
      if (spec) cats.appendChild(this.category({ ...(part.builtIn ? { chip: 'Built in' } : {}), ...spec }));
    }
    // what it is connected to, read from the model: nothing of it is written on the device
    const con = kit.id && !this.simOutside && this.host.connections ? this.host.connections(kit.id) : null;
    if (con) cats.appendChild(this.category(con));
  }

  /** The kit of the device being drawn, or a new one for another device. */
  private kitOf(index: number): FormKit {
    return this.kit && this.kit.index === index && this.kit.doc === this.doc ? this.kit : this.formKit(index, this.doc.deviceForm(index));
  }

  /** The Inspector's helpers bound to one device, for the form's modules (ui/form-kit.ts). */
  private formKit(index: number, form: DeviceForm): FormKit {
    const doc = this.doc;
    const base: Path = ['devices', index];
    const id = doc.text(base.concat('id')) || '';
    return {
      d: this.d, doc, index, base, id, form,
      caps: this.capsAt(index),
      device: doc.result.model ? doc.result.model.index.devices.get(id) : undefined,
      simOutside: this.simOutside,
      e: (tag, attrs, children) => this.e(tag, attrs, children),
      texts: (p) => this.listTexts(p),
      isOpen: (card) => this.open.has(card),
      issues: (p, exact) => doc.issuesAt(p, exact).map((x) => this.issueMsg(x)),
      field: (label, control, p, help) => this.field(label, control, p, help),
      textField: (p, label, order, help, placeholder, suggestions) => this.textField(p, label, order, 'text', suggestions, help, placeholder),
      intField: (p, label, order, help) => this.intField(p, label, order, help),
      listField: (p, label, order, placeholder, help) => this.listField(p, label, order, placeholder, help),
      chipsField: (p, label, options, help, addLabel) => this.chipsField(p, label, options, help, addLabel),
      select: (p, t, order, options, emptyLabel, extra) => this.selectEl(p, t, order, options, doc.text(p) || '', emptyLabel, extra),
      labelledSelect: (p, order, options, emptyLabel) => this.labelledSelect(p, order, options, emptyLabel),
      derivedField: (label, name, body, help) => this.derivedField(label, name, body, help),
      group: (title, kids, key, fold) => this.group(title, kids, key, fold),
      partKids: (part) => this.partKids(part),
      serviceFields: (def) => this.serviceFields(base.concat('services', def.id), def, index),
      serviceSwitch: (sid, label) => this.useToggle('remove-service', index, sid, label, id, `Turn ${label} off (asks first when it has values)`),
      vpnFill: this.vpnFills(base),
    };
  }

  /** What a category holds before the modules refine it (null: nothing to show). `built`: the parts of applianceGroups. */
  private basePart(kit: FormKit, part: FormPart, built: HTMLElement[]): CategorySpec | null {
    const { index, base } = kit;
    const spec = (kids: Array<HTMLElement | null>, summary: string, info?: string, more: Partial<CategorySpec> = {}): CategorySpec => ({ key: part.key, title: part.title, kids, summary, info, ...more });
    const appl = (key: string): HTMLElement | null => built.find((x) => x.getAttribute('data-group') === key) || null;
    const own = (key: string): HTMLElement[] => {
      const x = appl(key);
      return x ? this.partKids(x) : [];
    };
    switch (part.key) {
      case 'guest':
        return this.guestPart(kit, part);
      case 'wireless':
        return spec([], '');
      case 'load_balancing':
      case 'proxy':
      case 'wireless_controller':
      case 'inspection': {
        const def = serviceDef(part.key) as SvcDef;
        return spec(this.serviceFields(base.concat('services', def.id), def, index), this.serviceSaid(base.concat('services', def.id), def).join(' · ') || 'nothing set', def.help);
      }
      case 'vpn':
        return spec([appl('vpn')], '');
      case 'separation':
        return spec(own('separation'), '');
      case 'opaque-transit': {
        const n = this.itemsAt(base.concat('opaque_transit'));
        return spec(own('opaque-transit'), n ? plural(n, 'group') : 'none: nothing passes');
      }
      case 'ifaces':
        return this.ifacesPart(kit, part, appl('port-pairs'), appl('management'));
      case 'routing':
        return this.routingPart(kit, part);
      case 'netservices':
        return this.servicesPart(kit, part, appl('vpn'));
      case 'policy':
        return this.policyPart(kit, part);
      case 'nat':
        return this.natPart(kit, part);
      case 'config': {
        const d = kit.device;
        const cfg = d ? this.configGroup(d) : null;
        if (!cfg || !d) return null;
        const profs = d.profiles || [];
        return spec(this.partKids(cfg), `${d.settings ? d.settings.size : 0} set${profs.length ? ` · profile${profs.length === 1 ? '' : 's'} ${profs.join(', ')}` : ''}`, 'Settings written to the device configuration. Configuration only: not simulated.', { chip: 'Config only' });
      }
      case 'other': {
        const o: EntityKind = 'device';
        const sim = this.simOutside ? null : this.simulationSection(index);
        const extra: HTMLElement[] = [this.attrsField(base.concat('attrs'), 'Attributes (attrs)', o)];
        const rest = this.otherProps(base, 'device');
        if (rest.firstChild) extra.push(rest);
        const nAttrs = extra.reduce((n, x) => n + x.querySelectorAll('.g-row').length, 0);
        const nSim = [base].concat(this.serviceSimOwners(index).map((x) => x.o.path)).reduce((n, p) => n + this.writtenSim(p).length, 0);
        const said = [nSim ? plural(nSim, 'simulation value') : '', nAttrs ? plural(nAttrs, 'attribute') : ''].filter((x) => !!x);
        return spec([sim, ...(this.simOutside ? [] : this.serviceSimSections(index)), this.group('Attributes', extra, 'more', nAttrs ? `${nAttrs} set` : 'nothing set')], said.join(' · ') || 'nothing set', 'The simulation parameters and free attributes.');
      }
      case 'unused':
        return this.unusedPart(kit, part);
    }
    return null;
  }

  private itemsAt(p: Path): number {
    const n = this.doc.get(p);
    return n && n.kind === 'seq' ? n.items.length : 0;
  }

  /** A guest's own category: a VM's operating system and size, a container's image. */
  private guestPart(kit: FormKit, part: FormPart): CategorySpec {
    const { doc, base } = kit;
    const o = 'device';
    const t = (k: string): string => doc.text(base.concat(k)) || '';
    if (kit.caps.canBeGuest === 'vm') {
      return {
        key: part.key, title: part.title,
        kids: [this.textField(base.concat('guest_os'), 'Guest OS', o, 'text', undefined, undefined, 'Ubuntu 24.04'), this.intField(base.concat('vcpu'), 'vCPUs', o, 'Compared with its host’s CPU cores when both are given.'), this.textField(base.concat('ram'), 'Memory', o, 'text', undefined, 'A size, e.g. 16G; compared with its host’s memory when both are given.', '16G')],
        summary: [t('guest_os'), t('vcpu') ? t('vcpu') + ' vCPU' : '', t('ram')].filter((x) => !!x).join(' · ') || 'not described',
        info: 'What runs in it, for the documentation: none of it is simulated.',
      };
    }
    return { key: part.key, title: part.title, kids: [this.textField(base.concat('image'), 'Image', o, 'text', undefined, undefined, 'nginx:1.27')], summary: t('image') || 'not described', info: 'What runs in it, for the documentation: it is not simulated.' };
  }

  /** The interfaces: what joins them first (VLANs, port pairs), then the ports, the management interfaces, the logical ones. */
  private ifacesPart(kit: FormKit, part: FormPart, pairs: HTMLElement | null, management: HTMLElement | null): CategorySpec {
    const { doc, index, base, form, caps, device } = kit;
    const box = this.e('div');
    this.renderInterfaces(box, index, form);
    const take = (sel: string): HTMLElement | null => box.querySelector(`:scope > ${sel}`) as HTMLElement | null;
    const unmanaged = doc.switchKind(index) === 'unmanaged';
    const kids: Array<HTMLElement | null> = [];
    kids.push(this.placementGroup(base, 'device'));
    if (caps.switchFeatures && !unmanaged) kids.push(this.snoopingGroup(base, index));
    if (form.ports.portPairs !== 'no') kids.push(pairs);
    kids.push(take('[data-list="interfaces"]'));
    if (form.ports.management !== 'no') kids.push(management);
    kids.push(take('[data-list="logical"]'));
    if (form.dns.at === 'ifaces') kids.push(this.dnsPart(kit));
    const info = unmanaged
      ? 'The ports of this unmanaged switch. It has no VLANs and no addresses.'
      : caps.switchFeatures
        ? 'Its VLANs, ports and logical interfaces (loopbacks, VLAN interfaces, bonds, tunnels; never cabled). IGMP / MLD snooping, per VLAN: on, a group goes only to the ports that asked for it and to multicast routers; off, multicast is flooded. Press a VLAN to see only its ports.'
        : caps.canBeGuest === 'vm'
          ? 'A VM has no ports or cables: its virtual NICs are on its host’s port groups, or bound to a host port.'
          : caps.canBeGuest === 'container'
            ? 'A container has no ports or cables: it is attached to its host’s container networks.'
            : form.ports.logical === 'yes'
              ? 'Its ports, which can be cabled, and its logical interfaces (loopbacks, VLAN interfaces, bonds, subinterfaces, tunnels), which never are.'
              : 'Its ports: what can be cabled.';
    return { key: part.key, title: part.title, kids, summary: this.ifacesSummary(index, device), info };
  }

  /** Routing on a device that routes: the protocols, then the static routes. Management elsewhere: its default gateway and static routes, nothing else. */
  private routingPart(kit: FormKit, part: FormPart): CategorySpec {
    const { index, base, form } = kit;
    const host = form.routes !== 'router';
    const kids: Array<HTMLElement | null> = [form.protocols ? this.protocolsGroup(base, index) : null, host ? this.hostRoutes(index) : this.routesList(index)];
    if (form.dns.at === 'routing') kids.push(this.dnsPart(kit));
    return {
      key: part.key, title: part.title, kids, summary: this.routingSummary(index, host, form.protocols),
      info: host ? 'How the device itself reaches other networks: its default gateway (a static route to 0.0.0.0/0 or ::/0) and, seldom, more static routes. It routes nothing for others.' : form.protocols ? 'The routing protocols in use, then the static routes (prefix and next hop; a default gateway is a route to 0.0.0.0/0 or ::/0).' : 'Its static routes (prefix and next hop; a default gateway is a route to 0.0.0.0/0 or ::/0).',
    };
  }

  /** The services: those in use (a card each, its switch On), the DNS names and resolvers, then an Off line for each other one. */
  private servicesPart(kit: FormKit, part: FormPart, vpn: HTMLElement | null): CategorySpec {
    const { index, base, form } = kit;
    const svcs = this.netServicesGroup(base, index);
    const kids: Array<HTMLElement | null> = svcs ? this.partKids(svcs) : [];
    const off = kids.findIndex((x) => !!x && (x.classList.contains('off-fold') || x.classList.contains('off-rows')));
    const rows = off < 0 ? [] : kids.splice(off);
    if (vpn) kids.unshift(vpn);
    if (form.dns.at === 'netservices') kids.push(this.dnsPart(kit));
    kids.push(...rows);
    return { key: part.key, title: part.title, kids, summary: this.servicesSummary(index), info: 'The services this device runs, those in use first. A switch turned on writes the service and asks for what it needs; turned off, it asks before values go.' };
  }

  /** One card for DNS: this device's own names, and the resolvers it asks. */
  private dnsPart(kit: FormKit): HTMLElement | null {
    const { doc, index, base, form } = kit;
    const names = form.dns.names !== 'no' ? this.dnsSection(index) : null;
    const asks = form.dns.resolvers !== 'no' ? this.dnsClientGroup(base) : null;
    if (!names && !asks) return null;
    const n = doc.dnsEntries(index).length;
    const res = this.listTexts(base.concat('dns_servers'));
    const title = names && asks ? 'DNS names and resolvers' : names ? 'DNS names' : 'DNS resolvers';
    const said = [names ? (n ? plural(n, 'name') : asks ? '' : 'none') : '', res.length ? 'asks ' + res.join(', ') : names ? '' : 'none'].filter((x) => !!x).join(' · ') || 'none';
    const ck = 'grp|dns';
    const card = this.e('details', { class: 'card svc-fold dns-part', 'data-group': 'dns', 'data-card': ck }, [this.e('summary', {}, [this.e('span', { class: 'card-title', role: 'heading', 'aria-level': '4' }, [`${title} · ${said}`])]), names, asks]);
    if (this.open.has(ck)) card.setAttribute('open', '');
    return card;
  }

  /** The ACL or firewall policy, with its main toggle. */
  private policyPart(kit: FormKit, part: FormPart): CategorySpec | null {
    const { doc, index, base, caps, device } = kit;
    const npol = device ? this.netPolicyGroup(index, device) : null;
    if (!npol || !device) return null;
    const pol = device.policy;
    const written = !!doc.get(base.concat('policy'));
    const rows = device.commMatrix ? device.commMatrix.length : 0;
    const state: FeatureState = !written ? 'unstated' : pol && pol.enabled === true ? 'on' : pol && pol.enabled === false ? 'off' : 'open';
    const kept = rows ? ` · ${plural(rows, 'rule')} kept` : '';
    const summary = state === 'on' && pol ? `default ${pol.defaultAction || 'not chosen'}${pol.stateful !== undefined ? (pol.stateful ? ' · stateful' : ' · stateless') : caps.firewallPolicy ? ' · stateful' : ''} · ${plural(rows, 'rule')}` : state === 'off' ? `Off${kept}` : state === 'open' ? `on or off not stated${rows ? ' · ' + plural(rows, 'rule') : ''}` : `Off · not stated${kept}`;
    return { key: part.key, title: part.title, summary, toggle: this.featureToggle(index, 'policy', part.title, state), ...this.featureBody(state, 'policy', index, [base.concat('policy'), base.concat('communication_matrix')], this.partKids(npol)), rulesKey: rows ? 'communication_matrix' : undefined, devId: kit.id, info: 'Which traffic this device lets through: a default action, then the communication matrix’s rows. Off: it filters nothing (rows are kept).' };
  }

  /** The NAT rules, with their main toggle (devices that route). */
  private natPart(kit: FormKit, part: FormPart): CategorySpec | null {
    const { doc, index, base, device } = kit;
    const natg = device ? this.natGroup(index, device) : null;
    if (!natg || !device) return null;
    const svc = device.appServices ? device.appServices.get('nat') : undefined;
    const written = !!doc.get(base.concat('services', 'nat'));
    const rows = device.natRules ? device.natRules.length : this.itemsAt(base.concat('nat_rules'));
    const en = svc ? svc.values.enabled : undefined;
    const state: FeatureState = !written ? 'unstated' : en === true ? 'on' : en === false ? 'off' : 'open';
    const kept = rows ? ` · ${plural(rows, 'rule')} kept` : '';
    // (worked out from the rows, as the simulation and the export do)
    const sides = natSides(device, device.natRules || []);
    const inside = sides.inside.join(', ');
    const outside = sides.outside.join(', ');
    const summary = state === 'on' ? `${plural(rows, 'rule')}${inside || outside ? ` · inside ${inside || '?'} → outside ${outside || '?'}` : ''}` : state === 'off' ? `Off${kept}` : state === 'open' ? `on or off not stated${rows ? ' · ' + plural(rows, 'rule') : ''}` : `Off · not stated${kept}`;
    const drop = written ? this.e('div', { class: 'rule-add np-remove' }, [this.e('span', { class: 'help small' }, ['Removes the NAT settings; the rules stay (Ctrl+Z brings it back).']), this.e('button', { type: 'button', class: 'mini danger', 'data-act': 'remove-service', 'data-svc': 'nat', 'data-index': String(index) }, ['Remove NAT'])]) : null;
    const own = written ? doc.issuesAt(base.concat('services', 'nat')).map((x) => this.issueMsg(x)) : [];
    const hp = (serviceDef('nat') as SvcDef).params.find((p) => p.key === 'hairpin') as SvcParam;
    const hairpin = written ? this.svcParamField(base.concat('services', 'nat'), hp, 'nat', index) : null;
    return { key: part.key, title: part.title, summary, toggle: this.featureToggle(index, 'nat', 'NAT', state), ...this.featureBody(state, 'nat', index, [base.concat('services', 'nat'), base.concat('nat_rules')], [...own, ...this.partKids(natg), hairpin, drop]), rulesKey: rows ? 'nat_rules' : undefined, devId: kit.id, info: 'Address translation by the NAT rules, in order: the first that matches translates. The inside and outside interfaces follow from the rules’ interfaces and addresses.' };
  }

  /** What the file has that this device can't use: one line each, with its size, its message and Remove (one undo step each). */
  private unusedPart(kit: FormKit, part: FormPart): CategorySpec {
    const list = kit.doc.leftovers(kit.index);
    const placed = new Set<Issue>();
    const kids = list.map((x) => {
      const seen = new Set<Issue>();
      // (a message about the whole block, such as `protocols`, stands at the first of its entries)
      for (const p of x.paths) for (const is of kit.doc.issuesAt(p).concat(p.length > 3 ? kit.doc.issuesAt(p.slice(0, -1), true) : [])) if (!placed.has(is)) seen.add(is);
      seen.forEach((is) => placed.add(is));
      return this.e('div', { class: 'unused-row', 'data-unused': x.id }, [
        this.e('div', { class: 'unused-line' }, [
          this.e('span', { class: 'unused-name' }, [x.label]),
          x.size ? this.e('span', { class: 'muted small' }, [x.size]) : null,
          this.e('button', { type: 'button', class: 'mini danger', 'data-act': 'unused-remove', 'data-index': String(kit.index), 'data-v': x.id, 'aria-label': `Remove ${x.label} from ${kit.id || 'this device'}`, title: 'Remove it from the model (Ctrl+Z brings it back)' }, ['Remove']),
        ]),
        ...Array.from(seen).map((is) => this.issueMsg(is)),
      ]);
    });
    const names = list.map((x) => x.label);
    return { key: part.key, title: part.title, kids, summary: names.slice(0, 3).join(', ') + (names.length > 3 ? ` +${names.length - 3}` : ''), info: 'Values in the file that a device like this can’t have. They do nothing and are reported until you remove them, or change what the device is.' };
  }

  /** The children of a part (a section or a fold) without its own title or summary: its category carries the title. */
  private partKids(part: HTMLElement): HTMLElement[] {
    return (Array.prototype.slice.call(part.children) as HTMLElement[]).filter((c) => !(c.tagName === 'SUMMARY' || (c.tagName === 'H4' && c.classList.contains('fgroup-title'))));
  }

  /**
   * One category of a device's form (EDIT-UX, option C1): a `<details>` fold with the header's title and summary in its
   * summary, and its tools (an ⓘ, a "Config only" chip, the main toggle, "Edit rules…") as a sibling laid into the
   * header row, never inside the summary (no control inside a control). A feature that is Off has no body and no
   * chevron: a section with the header only. A problem never opens a category: its badge (placeIssues) does.
   */
  private category(o: CategorySpec): HTMLElement {
    const tools = this.e('div', { class: 'cat-tools' });
    if (o.chip) tools.appendChild(this.e('span', { class: 'cat-chip', title: o.info || '' }, [o.chip]));
    if (o.rulesKey && o.bodyless) tools.appendChild(this.e('button', { type: 'button', class: 'mini', 'data-act': 'rs-open', 'data-v': o.rulesKey, 'data-dev': o.devId || '', title: 'The rows stay while it is off: open them in the full-window editor' }, ['Edit rules…']));
    if (o.info) {
      const pid = `cat-pop-${o.key}-${nextUid()}`;
      const inf = this.e('button', { type: 'button', class: 'cat-info', 'data-act': 'cat-info', 'aria-label': `About ${o.title}`, 'aria-expanded': 'false', 'aria-controls': pid }, ['i']);
      // the pointer resting on it shows the text while it stays there; a press pins it
      let wait = 0;
      const win = this.d.defaultView as Window;
      inf.addEventListener('pointerenter', (ev) => {
        if (ev.pointerType === 'touch') return;
        wait = win.setTimeout(() => showCatPop(inf, false), 300);
      });
      inf.addEventListener('pointerleave', () => {
        win.clearTimeout(wait);
        if (inf.getAttribute('aria-expanded') !== 'true') showCatPop(inf, false, true);
      });
      inf.addEventListener('keydown', (ev) => {
        if (ev.key !== 'Escape' || inf.getAttribute('aria-expanded') !== 'true') return;
        ev.stopPropagation();
        closeCatPops(this.d);
      });
      inf.addEventListener('blur', () => closeCatPops(this.d));
      tools.appendChild(inf);
      tools.appendChild(this.e('p', { class: 'cat-pop', id: pid, role: 'note', hidden: '' }, [o.info]));
    }
    if (o.toggle) tools.appendChild(o.toggle);
    let body: HTMLElement;
    if (o.bodyless) {
      const id = 'fg-' + o.key;
      body = this.e('section', { class: 'fgroup fold cat cat-off', 'data-group': o.key, 'aria-labelledby': id }, [
        this.e('div', { class: 'fold-head' }, [this.e('h4', { class: 'fgroup-title', id }, [o.title]), this.e('span', { class: 'fold-sum' + (o.warn ? ' warn' : '') }, [o.summary])]),
      ]);
    } else {
      body = this.group(o.title, o.kids, o.key, o.summary);
      body.classList.add('cat');
      // decision 4: a problem inside shows on the badge; the category opens on a click (or the selection inside it)
      if (!this.open.has('grp|' + o.key)) body.removeAttribute('open');
      const sum = body.querySelector(':scope > summary .fold-sum') as HTMLElement | null;
      if (sum) {
        sum.title = o.summary;
        sum.classList.toggle('warn', !!o.warn);
      }
    }
    return this.e('div', { class: 'cat-wrap' + (o.toggle ? ' has-toggle' : '') + (o.bodyless ? ' is-off' : '') + (o.chip ? ' has-chip' : '') + (o.rulesKey && o.bodyless ? ' has-rules' : ''), 'data-cat': o.key }, [tools, body]);
  }

  /**
   * What a feature's category holds, by its state: on, its details; off or not stated, nothing (no body), unless what it
   * keeps has a problem: then only the problems, so the header's badge leads to them; written without saying on or
   * off, the choice first, then its details.
   */
  private featureBody(state: FeatureState, feature: string, devIndex: number, paths: Path[], kids: Array<HTMLElement | null>): { kids: Array<HTMLElement | null>; bodyless: boolean } {
    if (state === 'on') return { kids, bodyless: false };
    if (state === 'open') {
      const btn = (v: string, text: string): HTMLElement => this.e('button', { type: 'button', class: 'mini', 'data-act': 'feature', 'data-feature': feature, 'data-index': String(devIndex), 'data-set': v }, [text]);
      return { kids: [this.e('div', { class: 'feat-choose' }, [this.e('span', {}, ['The model does not say whether it is on.']), btn('true', 'Turn on'), btn('false', 'Turn off')]), ...kids], bodyless: false };
    }
    const iss = paths.reduce((all, p) => all.concat(this.doc.issuesAt(p).filter((x) => all.indexOf(x) < 0)), [] as Issue[]);
    if (!iss.length) return { kids: [], bodyless: true };
    return { kids: [this.e('div', { class: 'feat-problems', role: 'group', 'aria-label': 'Problems in what it keeps' }, iss.map((x) => this.issueMsg(x)))], bodyless: false };
  }

  /**
   * A feature's main toggle (EDIT-UX): On or Off; "not stated" is drawn Off and said in its description, so a feature
   * nobody stated writes nothing until it is turned on. `state` 'open': the block is written without enabled (an older
   * file): drawn Off, its summary says it.
   */
  featureToggle(devIndex: number, feature: string, name: string, state: FeatureState): HTMLElement {
    const on = state === 'on';
    const did = `ft-${feature}-${devIndex}-${nextUid()}`;
    const why = state === 'unstated' ? 'Not set in the model: the configuration says nothing about it until you turn it on.' : state === 'open' ? 'The model does not say whether it is on: choose.' : on ? 'On: its details are below.' : 'Off: it does nothing; its rows are kept.';
    return this.e('span', { class: 'feat-tog-box' }, [
      this.e('button', { type: 'button', class: 'feat-tog' + (on ? ' on' : ''), role: 'switch', 'aria-checked': on ? 'true' : 'false', 'aria-label': `${name}: ${on ? 'on' : 'off'}`, 'aria-describedby': did, 'data-act': 'feature', 'data-feature': feature, 'data-index': String(devIndex), 'data-state': state, title: why }, [this.e('span', { class: 'feat-knob', 'aria-hidden': 'true' }), on ? 'On' : 'Off']),
      this.e('span', { class: 'sr-only', id: did }, [why]),
    ]);
  }

  /** The toggle of a service or protocol in use: On; pressing it removes the block (it asks first when that loses values). */
  private useToggle(act: string, devIndex: number, id: string, name: string, dev: string, why: string): HTMLElement {
    return this.e('button', { type: 'button', class: 'feat-tog small on', role: 'switch', 'aria-checked': 'true', 'aria-label': `${name} on ${dev}: on`, 'data-act': act, 'data-index': String(devIndex), 'data-svc': id, title: why }, [this.e('span', { class: 'feat-knob', 'aria-hidden': 'true' }), 'On']);
  }

  /** Identity (open): type, kind, ID, role, label, the switch's kind; hostname, group, notes and link in one fold line. */
  private identityPart(base: Path, index: number, guest: boolean): HTMLElement {
    const doc = this.doc;
    const o = 'device';
    const idg = this.identityGroup(base, index, guest);
    const hostname = this.textField(base.concat('hostname'), 'Hostname', o, 'text', undefined, 'Empty: not stated. The name it calls itself, not its label.');
    const link = this.docField(base, o);
    const loc = this.locationGroup(base, guest, o);
    const desc = (doc.text(base.concat('description')) || '').split('\n')[0];
    const notes = this.e('div', { class: 'id-notes', 'data-part': 'notes' }, [this.textField(base.concat('description'), 'Notes', o, 'textarea')]);
    const vals = [doc.text(base.concat('hostname')) || 'no hostname', doc.text(base.concat('group')) ? 'in ' + doc.text(base.concat('group')) : 'no group', desc ? (desc.length > 30 ? desc.slice(0, 29) + '…' : desc) : 'no notes'];
    if (doc.get(base.concat('doc'))) vals.push('link');
    const more = this.group('Hostname, group, notes, link', [hostname, ...this.partKids(loc), notes, link], 'id-more', vals.join(' · '));
    more.classList.add('id-more');
    // the group select keeps its data-group "location" (the group's field is found by it)
    const grpField = Array.prototype.find.call(more.children, (c: Element) => !!c.querySelector && !!c.querySelector(`[data-p='${J(base.concat('group'))}']`)) as HTMLElement | undefined;
    if (grpField) grpField.setAttribute('data-part', 'location');
    idg.appendChild(more);
    return idg;
  }

  /**
   * "4 ports · 2 trunks · 3 logical · VLANs 10, 20 · snooping on 10, 20" (computed, never stored); on a device that
   * switches and routes nothing, its first address ("2 ports · 10.0.0.10/24"), a guest's NICs by their name.
   */
  private ifacesSummary(devIndex: number, d: Device | undefined): string {
    const entries = this.doc.interfaceEntries(devIndex);
    const phys = entries.filter((e) => e.kind === 'interface').length;
    const caps = this.capsAt(devIndex);
    const nics = caps.canBeGuest ? entries.filter((e) => e.type === (caps.canBeGuest === 'vm' ? 'vnic' : 'veth')).length : 0;
    const logical = entries.length - phys - nics;
    const out = [caps.canBeGuest ? plural(nics, caps.canBeGuest === 'vm' ? 'virtual NIC' : 'attachment') : plural(phys, 'port')];
    if (caps.canBeGuest && phys) out.push(plural(phys, 'port'));
    // cables that end at the device as a whole (a cloud's, or one drawn before its ports are named) are attachments too
    const whole = this.doc.result.model && d ? this.doc.result.model.links.filter((l) => [l.a, l.b].some((x) => x.device === d.id && !x.iface)).length : 0;
    if (whole) out.splice(0, phys || nics ? 0 : 1, `${plural(whole, 'cable')}, no named port${whole === 1 ? '' : 's'}`);
    if (!caps.l2Forward && !caps.l3Forward) {
      const addrs = entries.reduce((all, e) => all.concat(this.listTexts(e.path.concat('ip')).filter((x) => x !== 'dhcp')), [] as string[]);
      if (addrs.length) out.push(addrs[0] + (addrs.length > 1 ? ` +${addrs.length - 1}` : ''));
      else if (this.byDhcp(devIndex)) out.push('address by DHCP');
      else if (this.byPppoe(devIndex)) out.push('address by PPPoE');
    }
    const rows = this.doc.result.model && d ? vlanTable(this.doc.result.model, d.id) : [];
    const trunks = new Set(rows.reduce((a, x) => a.concat(x.trunk), [] as string[])).size;
    if (trunks) out.push(plural(trunks, 'trunk'));
    if (logical) out.push(`${logical} logical`);
    const runs = (list: typeof rows): string => {
      const t = vlanRangesText(list.reduce((a, x) => a.concat(Array.from({ length: x.to - x.from + 1 }, (_y, k) => x.from + k)), [] as number[])).split(',');
      return (t.length > 6 ? t.slice(0, 6).concat('…') : t).join(', ');
    };
    if (rows.length && !caps.canBeGuest) out.push(`VLAN${rows.length === 1 && rows[0].from === rows[0].to ? '' : 's'} ${runs(rows)}`);
    const on = rows.filter((x) => x.snooping === 'enabled');
    if (on.length) out.push(`snooping on ${runs(on)}`);
    return out.join(' · ');
  }

  /** "OSPF, VRRP · 3 static routes (0.0.0.0/0 via 198.51.100.1, …)"; a device that routes nothing: its default gateway. */
  private routingSummary(devIndex: number, host: boolean, runsProtocols: boolean): string {
    const list = this.doc.routeEntries(devIndex);
    const n = list.length;
    const first = (k: number): string => `${list[k].prefix || '(no prefix)'} ${list[k].blackhole ? 'blackhole' : list[k].via ? 'via ' + list[k].via : list[k].iface ? 'dev ' + list[k].iface : ''}`.trim();
    const def = list.findIndex((e) => DEFAULT_ROUTE.test(e.prefix));
    if (host) {
      const more = def >= 0 ? n - 1 : n;
      const gw = def >= 0 ? `default gateway ${list[def].via || first(def)}` : this.byDhcp(devIndex) ? 'default gateway by DHCP' : 'no default gateway';
      return gw + (more ? ` · ${plural(more, 'static route')}` : '');
    }
    const routes = n ? `${plural(n, 'static route')} (${first(def >= 0 ? def : 0)}${n > 1 ? ', …' : ''})` : 'no static route';
    if (!runsProtocols) return routes;
    const pn = this.doc.get(['devices', devIndex, 'protocols']);
    const protos = pn && pn.kind === 'map' ? Array.from(pn.entries.keys()).map((x) => (this.doc.servicesRegistry().get(x) || { label: x.toUpperCase() }).label) : [];
    return `${protos.length ? protos.join(', ') : 'no routing protocol'} · ${routes}`;
  }

  /** Does an interface of the device take its address by DHCP (and its gateway with it)? */
  private byPppoe(devIndex: number): boolean {
    return this.doc.interfaceEntries(devIndex).some((e) => this.doc.pppoeOn(e.path));
  }

  private byDhcp(devIndex: number): boolean {
    return this.doc.interfaceEntries(devIndex).some((e) => this.doc.dhcpOn(e.path));
  }

  /** "DHCP server, NTP, Syslog collector +2" or "none on": the services in use by name (NAT counts in its own category where it has one). */
  private servicesSummary(devIndex: number): string {
    const n = this.doc.get(['devices', devIndex, 'services']);
    const like = this.likeAt(['devices', devIndex]);
    const ids = n && n.kind === 'map' ? Array.from(n.entries.keys()).filter((k) => {
      const def = serviceDef(k);
      return !!def && k !== 'separation' && !ownCategory(k, like) && !isBuiltIn(def, like) && serviceEligibility(def, like) === null;
    }) : [];
    const names = ids.map((k) => (serviceDef(k) || { label: k }).label);
    return names.length ? names.slice(0, 3).join(', ') + (names.length > 3 ? ` +${names.length - 3}` : '') : 'none on';
  }

  /**
   * A device's Identity, compact (FORM-6): Type and Kind, then ID and Role,
   * side by side where the panel is wide enough (one column else), then the
   * label (one line until it has more) and what depends on the type.
   */
  private identityGroup(base: Path, index: number, guest: boolean): HTMLElement {
    const o = 'device';
    const model = this.modelFields(base, index).filter((x): x is HTMLElement => !!x);
    const isAt = (f: HTMLElement, key: string): boolean => !!f.querySelector(`[data-p$='"${key}"]']`);
    const kindF = model.find((f) => isAt(f, 'kind')) || null;
    const roleF = model.find((f) => isAt(f, 'role')) || null;
    const rest = model.filter((f) => f !== kindF && f !== roleF);
    const label = this.textField(base.concat('label'), 'Label', o, 'textarea', undefined, 'Line breaks are kept.');
    const ta = label.querySelector('textarea');
    if (ta) ta.rows = Math.min(8, Math.max(1, ta.value.split('\n').length));
    const cols = this.e('div', { class: 'id-cols' }, [this.typeField(base.concat('type'), o), kindF, this.idField(base, 'device'), roleF]);
    const wide = [label, ...rest, this.layer3Field(base, index)].filter((x): x is HTMLElement => !!x);
    return this.group('Identity', [guest ? this.hostField(base, index) : null, cols, ...wide], 'identity');
  }

  /** The filter-group kinds a device offers: switches the bridged ones, devices that route forward and output, any device input (and control-plane). */
  private groupKindsFor(d: Device): string[] {
    const c = capabilities(d);
    const out: string[] = [];
    if (c.switchFeatures && !c.firewallPolicy) out.push('global', 'vlan', 'port');
    if (c.l3Forward) out.push('forward', 'output');
    out.push('input', 'control-plane');
    return out;
  }

  /** Add the server a device's setting names (asks where only when the model doesn't say): one undo step. */
  addServer(device: string, s: AddServer): void {
    const model = this.doc.result.model;
    if (model) this.serverLinksHost(model, device).add(s);
  }

  /** Go to setting: the Configuration card shows every setting again (a search would hide it), and the field is scrolled to. */
  openSetting(field: string): void {
    this.markedKey = '';
    if (field.indexOf('settings.') === 0) this.cfgStates.forEach((c) => (c.search = ''));
  }

  /** Open the Configuration card of a device at its NTP servers (at the NTP switch while NTP is off) and focus it. */
  private showNtpServers(index: number): void {
    const id = this.doc.text(['devices', index, 'id']) || '';
    const state: CardState = this.cfgStates.get(id) || { search: '' };
    state.search = '';
    state.open = (state.open || []).filter((x) => x !== 'monitoring').concat('monitoring');
    this.cfgStates.set(id, state);
    this.open.add('grp|config');
    this.host.selected(this.sel);
    const row = this.d.querySelector('#side-body [data-group="config"] [data-cfg-id="logging.ntp_servers"], #side-body [data-group="config"] [data-cfg-id="logging.ntp"]');
    const ctl = row ? (row.querySelector('input, .cfg-tadd, .cfg-switch') as HTMLElement | null) : null;
    if (!ctl) return;
    ctl.focus({ preventScroll: true });
    if (typeof ctl.scrollIntoView === 'function') ctl.scrollIntoView({ block: 'nearest' });
  }

  /** What the server fields of a device need to say where each server is, and to add a missing one. */
  private serverLinksHost(model: Model, device: string): ServerLinksHost {
    return {
      doc: this.d, model, device, readOnly: this.doc.readOnly,
      add: (s) => {
        void askServerPlace(this.d, model, s, this.host).then((at) => {
          // (the model may have changed while the dialog was open: addServerFor checks everything again)
          if (!at) return;
          const run = (): void => {
            const r = this.doc.addServerFor(at);
            if ('problem' in r) this.host.toast(r.problem);
            else this.host.changed(`Added server ${r.id} for ${s.address}.`);
          };
          if (this.host.guarded) this.host.guarded(run);
          else run();
        });
      },
    };
  }

  /** The remembered tab and search of each Configuration card (per device or port), kept over redraws. */
  private cfgStates = new Map<string, CardState>();

  /** A device's Configuration card (ui/settings-card.ts): the catalog's settings that apply to it, written as the device's own. */
  private configGroup(d: Device, port?: string): HTMLElement | null {
    const model = this.doc.result.model;
    const cls = settingsClass(d);
    // (a port that may hold none, such as an IDS/IPS's data port, has no card)
    if (!model || !cls || (port && !portHoldsSettings(d, port))) return null;
    const key = port ? `${d.id}:${port}` : d.id;
    const state: CardState = this.cfgStates.get(key) || { search: '' };
    this.cfgStates.set(key, state);
    const target = port ? { device: d.id, iface: port } : { device: d.id };
    const card = renderConfigCard({
      doc: this.d, model, dev: d, cls, port, state,
      bridges: capabilities(d).firewallPolicy && !capabilities(d).l3Forward,
      readOnly: this.doc.readOnly,
      suggest: port ? undefined : (id) => {
        if (id === 'management.interface') {
          const v = suggestManagementInterface(d);
          return v !== undefined ? { value: v, fill: 'its management interface' } : undefined;
        }
        if (id !== 'management.vrf') return undefined;
        const at = effectiveSettings(model, d).get('management.interface');
        const v = suggestManagementVrf(d, at ? String(at.value) : undefined);
        return v !== undefined ? { value: v } : undefined;
      },
      issues: (id) => {
        const base = port ? this.doc.portPathOf(d.id, port) : ['devices', this.doc.deviceIndexOf(d.id)];
        return base ? this.doc.issuesAt((base as Path).concat('settings', ...id.split('.'))).map((is) => ({ message: is.message, node: this.issueMsg(is) })) : [];
      },
      sourcePorts: port ? undefined : deviceInterfaces(d),
      vrfs: port ? undefined : this.vrfRows(d),
      servers: port ? undefined : (id, value) => serverLinks(this.serverLinksHost(model, d.id), id, serverEntries(value)),
      profiles: {
        kind: port ? 'port' : 'config',
        current: (port ? (d.interfaces.find((i) => i.id === port) || { profiles: undefined }).profiles : d.profiles) || [],
        available: (port ? model.portProfiles : model.configProfiles).map((x) => ({ id: x.id, label: x.label })),
        set: (ids) => { if (this.doc.setProfiles(target, ids)) this.host.changed(`Profiles of ${key}: ${ids.length ? ids.join(', ') : 'none'}.`); },
      },
      set: (id, value) => {
        const def = settingOf(id, model.customSettings);
        if (!this.doc.setSetting(target, id, value)) return;
        this.host.changed(value === undefined ? `${def ? def.label : id} taken back on ${key}.` : `${def ? def.label : id} set on ${key}.`);
      },
      setMany: (changes) => {
        if (this.doc.setSettings(target, changes, `Clear ${changes.length} settings`)) this.host.changed(`${changes.length} setting${changes.length === 1 ? '' : 's'} taken back on ${key}.`);
      },
    });
    return this.group('Configuration', [card], port ? 'port-config' : 'config');
  }

  /** The VRFs of a device for its card (ui/vrf-list.ts): those its interfaces and routes are in, and those its file still describes. */
  private vrfRows(d: Device): VrfList | undefined {
    if (!capabilities(d).l3Forward && !this.doc.get(['devices', this.doc.deviceIndexOf(d.id), 'vrfs'])) return undefined;
    const doc = this.doc;
    const index = doc.deviceIndexOf(d.id);
    const lp: Path = ['devices', index, 'vrfs'];
    const used = Array.from(new Set(deviceInterfaces(d).map((i) => i.vrf || '').concat(d.routes.map((r) => r.vrf || '')))).filter((v) => v).sort();
    const written = doc.rowsAt(lp).map((r) => (r.find(([k]) => k === 'name') || ['', ''])[1]);
    // (what the export writes for an empty field: asked with a row for every VRF)
    const names = deviceVrfs(d);
    const m = doc.result.model;
    const asked = { ...d, vrfs: names.map((name) => (d.vrfs || []).find((v) => v.name === name) || { name, line: 0 }) };
    const follows = new Map(vrfSettings(asked, names, (vni) => ({ rd: vniDistinguisher(d, vni), target: m ? vniTarget(d, vni, vrfVniDevices(m, vni)) : undefined })).map((v) => [v.name, v]));
    const rows = used.concat(written.filter((n, k) => n && used.indexOf(n) < 0 && written.indexOf(n) === k)).map((name) => {
      const row = lp.concat(written.indexOf(name));
      const at = written.indexOf(name) >= 0;
      const text = (k: string): string => (at ? this.listTexts(row.concat(k)).join(', ') : '');
      const f = follows.get(name);
      const auto = f ? { rd: f.rd, import: f.import && f.import.join(', '), export: f.export && f.export.join(', ') } : {};
      return { name, used: used.indexOf(name) >= 0, values: { vni: text('vni'), rd: text('rd'), import: text('import'), export: text('export') }, auto, issues: at ? doc.issuesAt(row).map((is) => ({ message: is.message, node: this.issueMsg(is) })) : [] };
    });
    const guarded = (run: () => void): void => (this.host.guarded || ((f: () => void): void => f()))(run);
    return {
      rows,
      vni: this.fabric(),
      set: (name, key, text) => guarded(() => {
        doc.setVrfValue(index, name, key, text);
        this.host.changed(`VRF ${name} on ${d.id}: ${key} ${text ? 'set' : 'taken back'}.`);
      }),
      remove: (name) => guarded(() => {
        doc.removeVrf(index, name);
        this.host.changed(`The values of VRF ${name} on ${d.id} were removed.`);
      }),
    };
  }

  // ------------------------------------------------------ Edit several ports

  /** Edit several ports… of a device (ui/ports-dialog.ts): the selected port, if one is, is chosen. Every write is one undo step. */
  async editPorts(device: string): Promise<void> {
    // the model as it is at each call: every change made in the dialog replaces it
    const model = (): Model => this.doc.result.model as Model;
    const now = (): Device => model().index.devices.get(device) as Device;
    const devIndex = this.doc.entities('device').findIndex((x) => x.id === device);
    if (!this.doc.result.model || !model().index.devices.has(device) || devIndex < 0) return;
    const doc = this.doc;
    // an aggregate's members as the file writes them (also when the aggregate is refused and the model has none): they take its VLANs
    const memberOf = new Map<string, string>();
    for (const en of doc.interfaceEntries(devIndex)) if (en.kind === 'logical' && en.id) for (const m of this.listTexts(en.path.concat('members'))) if (!memberOf.has(m)) memberOf.set(m, en.id);
    const tiles = (): PortTile[] => bulkPorts(now()).map((i): PortTile => {
      const l2 = portL2(model(), device, i.id);
      const lid = model().index.ifaceLink.get(ifaceKey(device, i.id));
      const link = lid !== undefined ? model().index.links.get(lid) : undefined;
      const far = link ? (link.a.device === device && link.a.iface === i.id ? link.b : link.a) : undefined;
      const mode: PortTile['mode'] = l2 && (l2.kind === 'access' || l2.kind === 'trunk' || l2.kind === 'routed') ? l2.kind : 'none';
      const words = !l2 || mode === 'none' ? 'no VLAN' : mode === 'access' ? `access VLAN ${l2.untagged}` : mode === 'routed' ? 'routed' : `trunk ${vlanRangesText(l2.vlans).replace(/,/g, ', ')}${l2.native !== undefined ? ` (native ${l2.native})` : ''}`;
      const lag = (l2 && l2.lag) || memberOf.get(i.id);
      return {
        id: i.id, mode, ...(mode === 'access' && l2 ? { vlan: l2.untagged } : {}),
        text: words + (lag ? `, member of ${lag}` : ''),
        ...(i.members.length ? { aggregate: true, peer: plural(i.members.length, 'member port') } : { peer: far ? (far.iface !== undefined ? `${far.device}:${far.iface}` : far.device) : '' }),
        state: i.adminState || '',
      };
    });
    const target = (p: string): string => `${device}:${p}`;
    const holds = (p: string): boolean => portHoldsSettings(now(), p);
    const preview = (ports: string[], op: PortsOp): PortsPreview => {
      if (op.kind !== 'profile') {
        const g = groupPortPlan(planPortEdit(now(), ports, op as BulkOp, memberOf));
        return { changes: g.changes.map((x) => x.text), left: g.left.map((x) => x.text) };
      }
      // a profile: the ports that get the same settings from it, together
      const by = new Map<string, string[]>();
      const had: string[] = [];
      const physical = new Set(now().interfaces.map((i) => i.id));
      const none = ports.filter((p) => physical.has(p) && !holds(p));
      const aggregates = ports.filter((p) => !physical.has(p));
      for (const c of doc.applyProfilePreview('port', op.id, ports.filter((p) => physical.has(p) && holds(p)).map(target))) {
        const port = c.target.slice(device.length + 1);
        const what = c.changes.map((x) => `${x.id}: ${x.from ? valueText(x.from.value) : 'not stated'} → ${x.to ? valueText(x.to.value) : 'not stated'}`);
        const text = what.length ? what.slice(0, 6).join('; ') + (what.length > 6 ? `; and ${what.length - 6} more` : '') : 'no value in effect changes';
        if (c.already) had.push(port);
        else by.set(text, (by.get(text) || []).concat(port));
      }
      return {
        changes: Array.from(by, ([text, ps]) => `${plural(ps.length, 'port')}: ${op.id} added; ${text} (${portNames(ps)})`),
        left: [
          ...(had.length ? [`${plural(had.length, 'port')} left alone: ${op.id} is already there (${portNames(had)})`] : []),
          ...(none.length ? [`${plural(none.length, 'port')} left alone: only management interfaces hold settings here (${portNames(none)})`] : []),
          ...(aggregates.length ? [`${plural(aggregates.length, 'port')} left alone: a profile goes on the member ports (${portNames(aggregates)})`] : []),
        ],
      };
    };
    const ref = this.selectedRef() || '';
    const pre = `iface:${device}:`;
    const form = doc.deviceForm(devIndex);
    await editPorts({
      doc: this.d,
      device: this.devName(devIndex),
      tiles,
      carriesVlans: form.ports.assignVlans,
      vlans: () => {
        const names = new Map<number, string>();
        for (const n of model().networks) if (n.vlan !== undefined && !names.has(n.vlan)) names.set(n.vlan, n.label || n.id);
        return vlanChoices(model()).map((v) => ({ id: v.id, name: names.get(v.id) || '' }));
      },
      profiles: now().interfaces.some((i) => holds(i.id)) ? model().portProfiles.map((x) => ({ id: x.id, label: x.label })) : [],
      preview,
      apply: (ports, op) => {
        let said = '';
        (this.host.guarded || ((run: () => void): void => run()))(() => {
          let n: number;
          if (op.kind === 'profile') {
            const physical = new Set(now().interfaces.map((i) => i.id));
            n = doc.applyProfile('port', op.id, ports.filter((p) => physical.has(p) && holds(p)).map(target));
          } else {
            const rows = planPortEdit(now(), ports, op as BulkOp, memberOf);
            const what = op.kind === 'state' && ports.length === 1 ? `${op.state === 'up' ? 'Enable' : 'Disable'} ${ports[0]} of ${device}` : `Edit ${plural(rows.filter((r) => r.write).length, 'port')} of ${device}`;
            n = doc.applyPortPlan(devIndex, rows, what);
          }
          if (!n) return;
          said = op.kind === 'state' && ports.length === 1 ? `${ports[0]} is ${op.state === 'up' ? 'enabled' : 'disabled'}.` : `${plural(n, 'port')} of ${device} changed.`;
          this.host.changed(`${said} Ctrl+Z undoes it.`);
        });
        return said;
      },
      undo: () => this.host.undo && this.host.undo(),
      selected: (ports) => this.host.portsChosen && this.host.portsChosen(device, ports),
    }, (o) => this.host.dialog(o), ref.indexOf(pre) === 0 ? [ref.slice(pre.length)] : []);
    // the form was drawn again by a change: its button is a new one. Nobody could move the focus while the dialog was
    // modal, so wherever it is now (the page, the closed dialog, or the diagram a deferred task focused in between) it
    // goes back to the button, unless it is there already
    const at = this.d.activeElement as HTMLElement | null;
    if (at && at.isConnected && at.matches('#side-body [data-command="edit.bulk-ports"]')) return;
    const b = this.d.querySelector('#side-body [data-command="edit.bulk-ports"]') as HTMLElement | null;
    // (opened from the command palette, its category may be folded: the focus goes to the category's line)
    const fold = b ? (b.closest('details:not([open])') as HTMLElement | null) : null;
    const to = fold ? (fold.querySelector('summary') as HTMLElement | null) : b;
    if (to) to.focus({ preventScroll: true });
  }

  // ------------------------------------------------------ input helpers

  /**
   * Suggestion chips under a field: each is a button that writes its value
   * (one undo step; normal validation follows). The row is a labelled group
   * placed right after the field's control; without suggestions, the field
   * is returned as it is. `kind`: how the value is written (text, an integer,
   * a link end's untagged VLAN).
   */
  private withHelpers(field: HTMLElement, path: Path, kind: 'text' | 'int' | 'end-untagged' | 'ifid', items: Suggestion[], what: string, owner: string): HTMLElement {
    if (!items.length) return field;
    const row = this.e('div', { class: 'helpers', role: 'group', 'aria-label': `Suggestions for the ${what}${owner ? ' of ' + owner : ''}` });
    for (const s of items) {
      row.appendChild(
        this.e('button', { type: 'button', class: 'chip helper', 'data-act': 'set-value', 'data-p': J(path), 'data-kind': kind, 'data-v': s.value, title: s.title, 'aria-label': `Set the ${what}${owner ? ' of ' + owner : ''} to ${s.label}` }, [s.label]),
      );
    }
    const ctl = field.querySelector(':scope > label') ? field.children[1] : null;
    field.insertBefore(row, ctl ? ctl.nextSibling : field.firstChild);
    return field;
  }

  /** What the device being edited can do (model/capabilities.ts), from the document as it is now. */
  private capsAt(devIndex: number): Capabilities {
    return capabilities(this.likeAt(['devices', devIndex]));
  }

  /** What the device at a path is, as written: its type, Supports Layer 3, mode, purpose and separation implementation. */
  private likeAt(b: Path): DeviceLike {
    return this.doc.deviceLike(b[1] as number);
  }

  /** The MAC field with a Generate button: a random, locally administered unicast address no interface has, in the model's style. */
  private macField(p: Path, owner: string, order: string, oui?: { oui: number[]; name: string }): HTMLElement {
    const f = this.textField(p.concat('mac'), 'MAC', order);
    const btn = this.e('button', { type: 'button', class: 'chip helper', 'data-act': 'gen-mac', 'data-p': J(p.concat('mac')), 'aria-label': `Generate MAC address for ${owner}`, title: 'A random, locally administered unicast address that no interface of the model has, written like the model’s other MAC addresses' }, ['Generate']);
    // a guest's NIC: one with its platform's prefix too
    const pbtn = oui
      ? this.e('button', { type: 'button', class: 'chip helper', 'data-act': 'gen-mac', 'data-oui': oui.oui.join(','), 'data-p': J(p.concat('mac')), 'aria-label': `Generate a MAC address with the prefix ${oui.name} for ${owner}`, title: `A free address with the platform’s prefix ${oui.name}` }, [`Generate (${oui.name})`])
      : null;
    const row = this.e('div', { class: 'helpers', role: 'group', 'aria-label': `MAC address helpers for ${owner}` }, [btn, pbtn]);
    const ctl = f.children[1];
    f.insertBefore(row, ctl ? ctl.nextSibling : null);
    return f;
  }

  /**
   * A text field with its known values in a list (FORM-13): a combobox
   * (ui/combo.ts), its choices grouped (protocols by category) and with a
   * note (a protocol's support level). Any other value may still be typed.
   */
  private comboField(path: Path, label: string, order: string, choices: Array<{ value: string; group?: string; note?: string }>, what: string, help?: string, placeholder?: string): HTMLElement {
    const n = this.doc.get(path);
    if (n && n.kind !== 'scalar') return this.textField(path, label, order, 'text', choices.map((c) => c.value), help, placeholder);
    const val = this.doc.text(path) || '';
    const extra: { [k: string]: string } = { 'data-o': order };
    if (placeholder) extra.placeholder = placeholder;
    const ctl = comboBox(this.input(path, 'text', val, extra), { what, choices: (typed) => comboMatches(choices, typed), empty: (typed) => `Not a known one: press Enter to use “${typed}”` });
    return this.field(label, ctl, path, help);
  }

  /** The protocols a relation may have, grouped by category, each with what NetAtlas does with it (its support level). */
  private protocolChoices(names: string[]): Array<{ value: string; group?: string; note?: string }> {
    const model = this.doc.result.model;
    const b = builtinProtocols();
    const level = (x: string): string => {
      const prof = simProfile(model ? protocolBase(model.protocols, x) : x);
      const lv = prof && prof.support ? SUPPORT_LEVELS.find((l) => l.id === (prof.support as { level: string }).level) : undefined;
      return lv ? lv.label.toLowerCase() : '';
    };
    const rows = names.map((x) => ({ value: x, group: b.has(x) ? (b.get(x) as { category: string }).category : 'Defined in this model', note: level(x) }));
    return rows.sort((a, c) => (a.group === c.group ? 0 : a.group < c.group ? -1 : 1));
  }

  /**
   * A VRF field: a combobox (ui/combo.ts) that offers the VRFs the model uses (sorted, with how often each is used) and
   * takes a new name as typed. A name that differs from one in use only in case is flagged as a probable typo.
   */
  private vrfField(path: Path, owner: string, help: string): HTMLElement {
    const model = this.doc.result.model;
    const choices = model ? vrfChoices(model) : [];
    const val = this.doc.text(path) || '';
    const input = this.input(path, 'text', val, { 'aria-label': `VRF of ${owner}`, placeholder: '(default table)' });
    const all: ComboChoice[] = choices.map((c) => ({ value: c.name, note: `${c.count} use${c.count === 1 ? '' : 's'}` }));
    const ctl = comboBox(input, { what: 'VRFs of the model', button: false, choices: (typed) => comboMatches(all, typed), empty: (typed) => (typed ? 'A new VRF: press Enter to use it' : 'No VRF is used yet: type a name') });
    const note = this.e('div', { class: 'field-warn combo-note', 'aria-live': 'polite' });
    const variants = (name: string): string[] => (model ? vrfCaseVariants(model, name) : []);
    const showNote = (): void => {
      const v = variants(input.value);
      note.textContent = v.length ? `“${input.value.trim()}” differs from ${v.map((x) => `“${x}”`).join(', ')} only in case: probably a typo.` : '';
      note.hidden = !v.length;
    };
    input.addEventListener('input', showNote);
    input.addEventListener('focus', showNote);
    const f = this.field('VRF', ctl, path, help);
    f.appendChild(note);
    showNote();
    return f;
  }

  // ------------------------------------------------------ routing services

  /** The loopbacks of a device that have an IPv4 address (they can be the router ID), as "id" and "id — address". */
  private ridLoopbacks(devIndex: number): Array<{ id: string; text: string }> {
    const model = this.doc.result.model;
    const devId = this.doc.text(['devices', devIndex, 'id']);
    const d = model && devId ? model.index.devices.get(devId) : undefined;
    if (!d) return [];
    return d.logical
      .filter((i) => i.type === 'loopback')
      .map((i) => ({ i, a: i.addresses.map((x) => parsePrefix(x, true)).find((x) => !!x && x.version === 4) }))
      .filter((x) => !!x.a)
      .map((x) => ({ id: x.i.id, text: `${x.i.id} — ${(x.a as NonNullable<typeof x.a>).bytes.join('.')}` }));
  }

  /**
   * A switch's VLANs in one table: the networks in each, its ports by mode, its VLAN interface and its IGMP / MLD
   * snooping toggle (`igmp_mld_snooping`). A VLAN nobody chose for is drawn off, "not stated"; one press states every
   * such VLAN off. Pressing a VLAN shows only its ports below. Another device that has the key gets it listed to remove.
   */
  private snoopingGroup(base: Path, devIndex: number): HTMLElement | null {
    const doc = this.doc;
    const node = doc.get(base.concat(SNOOPING_KEY));
    const model = doc.result.model;
    const devId = doc.text(base.concat('id')) || '';
    const dev = model && devId ? model.index.devices.get(devId) : undefined;
    if (!model || !dev) return this.group('VLANs', [this.e('p', { class: 'muted small' }, ['Not available while the model has errors that keep it from being read.'])], 'snooping');
    const rows = vlanTable(model, devId);
    const info = `snoop-help-${devIndex}`;
    const kids: HTMLElement[] = [];
    // a written entry that is no VLAN, or whose value is neither enabled nor disabled: its problem, and Remove
    if (node && node.kind === 'map')
      node.entries.forEach((e, k) => {
        const v = e.value.kind === 'scalar' ? String(e.value.value) : '';
        const iss = doc.issuesAt(base.concat(SNOOPING_KEY, k));
        if (iss.length || (v !== 'enabled' && v !== 'disabled'))
          kids.push(this.e('div', { class: 'field snoop-bad', 'data-p': J(base.concat(SNOOPING_KEY, k)) }, [this.e('span', {}, [`Snooping entry ${k}: ${v || '?'} `]), this.e('button', { type: 'button', class: 'mini', 'data-act': 'snoop-clear', 'data-index': String(devIndex), 'data-key': k, 'aria-label': `Remove the snooping entry ${k}` }, ['Remove']), ...iss.map((x) => this.issueMsg(x))]));
      });
    if (!rows.length) kids.push(this.e('p', { class: 'muted small' }, ['Its ports carry no VLAN yet: give them their VLANs first.']));
    else {
      const flt = this.catFilters.get(`ports|${devId}`);
      const body = rows.map((x) => {
        const name = x.from === x.to ? String(x.from) : `${x.from}–${x.to}`;
        const ports = [x.access.length ? `${x.access.length} access` : '', x.trunk.length ? `${x.trunk.length} trunk` : ''].filter((t) => !!t).join(' · ');
        const svi = x.svis.map((i) => [i.id, i.addresses[0] || runtimeIpv4Label(i)].filter((t) => !!t).join(' ')).join(', ');
        const on = x.snooping === 'enabled';
        const chosen = !!flt && flt.vlan === x.from;
        const said = x.snooping === 'unset' ? `Not stated for VLAN ${name}: multicast is treated as flooded and a warning says so, until you turn it on or off` : on ? `Snooping on in VLAN ${name}: a group goes only to the ports that asked for it` : `Snooping off in VLAN ${name}: multicast is flooded`;
        const tog = x.snooping === undefined ? null : this.e('button', { type: 'button', class: 'feat-tog small' + (on ? ' on' : ''), role: 'switch', 'aria-checked': on ? 'true' : 'false', 'aria-label': `IGMP / MLD snooping of VLAN ${name}: ${x.snooping === 'unset' ? 'off, not stated' : on ? 'on' : 'off'}`, 'data-act': 'snoop', 'data-index': String(devIndex), 'data-from': String(x.from), 'data-to': String(x.to), 'data-state': x.snooping, title: said }, [this.e('span', { class: 'feat-knob', 'aria-hidden': 'true' }), on ? 'On' : 'Off']);
        return this.e('tr', { 'data-vlan-row': String(x.from), class: chosen ? 'chosen' : '' }, [
          this.e('th', { scope: 'row' }, [x.carried ? this.e('button', { type: 'button', class: 'ref', 'data-act': 'vlan-ports', 'data-index': String(devIndex), 'data-vlan': String(x.from), 'aria-pressed': chosen ? 'true' : 'false', title: chosen ? 'Show every port again' : `Show only the ports of VLAN ${name}` }, [name]) : name]),
          this.e('td', {}, [x.networks.length ? x.networks.map((n) => n.label || n.id).join(', ') : this.e('span', { class: 'muted' }, ['–'])]),
          this.e('td', {}, [ports || this.e('span', { class: 'muted' }, [x.carried ? '–' : 'no port'])]),
          this.e('td', {}, [svi || this.e('span', { class: 'muted' }, ['–'])]),
          this.e('td', { class: 'vt-snoop' }, [
            x.snooping === 'unset' ? this.e('span', { class: 'muted small' }, ['not stated']) : null,
            !x.carried && x.key ? this.e('button', { type: 'button', class: 'mini', 'data-act': 'snoop-clear', 'data-index': String(devIndex), 'data-key': `${x.from}${x.to > x.from ? '-' + x.to : ''}`, title: 'No port carries this VLAN: remove the choice', 'aria-label': `Remove the snooping choice of VLAN ${name}` }, ['Remove']) : tog,
          ]),
        ]);
      });
      kids.push(this.e('div', { class: 'vlan-table-wrap' }, [this.e('table', { class: 'vlan-table', 'aria-describedby': info }, [
        this.e('thead', {}, [this.e('tr', {}, ['VLAN', 'Network', 'Ports', 'VLAN interface', 'Snooping'].map((t) => this.e('th', { scope: 'col', title: t === 'Snooping' ? 'IGMP / MLD snooping' : '' }, [t])))]),
        this.e('tbody', {}, body),
      ])]));
    }
    const unset = unsetSnoopingVlans(dev).length;
    if (unset) kids.push(this.e('div', { class: 'rule-add' }, [this.e('span', { class: 'field-warn' }, [`Snooping is not stated for ${plural(unset, 'VLAN')}.`]), this.e('button', { type: 'button', class: 'mini', 'data-act': 'snoop-rest', 'data-index': String(devIndex), title: 'Write "disabled" for every VLAN without a choice (one undo step)' }, ['State all unset: Off'])]));
    kids.push(this.e('p', { class: 'sr-only', id: info }, ['Snooping covers IGMP (IPv4) and MLD (IPv6) together. On: a group goes only to ports where a member reported it, and to multicast router ports. Off: multicast is flooded in the VLAN.']));
    return this.group('VLANs', kids, 'snooping');
  }

  /**
   * A device's routing protocols in use (its `protocols:`): a card each with its parameters at the device and its toggle,
   * the router ID while one of them uses it, where they run, then an Off line for each other one. Only devices that route
   * have them (form-parts.ts); elsewhere what the file still has is under "Not used by this device". Protocols its
   * relations use but that are not enabled are offered with one click.
   */
  private protocolsGroup(base: Path, devIndex: number): HTMLElement | null {
    const doc = this.doc;
    const reg = doc.servicesRegistry();
    const devId = doc.text(base.concat('id')) || '';
    const block = doc.get(base.concat('protocols'));
    const enabled = block && block.kind === 'map' ? Array.from(block.entries.keys()).sort() : [];
    const kids: Array<HTMLElement | null> = [];
    const label = (id: string): string => (reg.get(id) || { label: id }).label;
    // what the device's relations and routes use, offered with one click
    const model = doc.result.model;
    const sugg = model && devId ? suggestedServices(model, devId) : [];
    if (sugg.length) {
      const chips = this.e('div', { class: 'svc-suggest', role: 'group', 'aria-label': `Protocols ${devId} uses but does not enable` });
      for (const s of sugg) {
        const why = `used by ${s.relations.join(', ')}`;
        chips.appendChild(
          this.e('button', { type: 'button', class: 'chip', 'data-act': 'enable-service', 'data-index': String(devIndex), 'data-svc': s.service, 'aria-label': `Enable ${label(s.service)} on ${devId} (${why})`, title: `Enable ${label(s.service)}: ${why}` }, [
            this.e('span', { 'aria-hidden': 'true' }, ['+ ']),
            `Enable ${label(s.service)}`,
            this.e('span', { class: 'chip-why' }, [' · ' + why]),
          ]),
        );
      }
      kids.push(this.field('Suggested', chips, [], 'Used by its relations, not enabled.'));
    }
    for (const id of enabled) kids.push(this.serviceCard(base, devIndex, devId, id));
    // the router ID the enabled protocols share: only while one uses it (or the file still has it)
    const users = enabled.filter((id) => {
      const d = reg.get(id);
      return !!d && d.routerId !== 'none';
    });
    if (users.length || doc.get(base.concat('router_id'))) {
      const req = users.filter((id) => (reg.get(id) as ServiceDef).routerId === 'required').map(label);
      const loops = this.ridLoopbacks(devIndex);
      const help = users.length
        ? `Shared by ${users.map(label).join(', ')}: a loopback (its IPv4 address) or an IPv4 address${req.length ? '; required' : ''}.`
        : 'Not applicable: no enabled protocol uses a router ID.';
      const rmodel = doc.result.model;
      kids.push(this.withHelpers(this.textField(base.concat('router_id'), 'Router ID', 'device', 'text', undefined, help, loops.length ? loops[0].id + ' or 10.255.0.1' : '10.255.0.1'), base.concat('router_id'), 'text', rmodel && devId ? routerIdSuggestions(rmodel, devId, doc.text(base.concat('router_id'))) : [], 'router ID', devId));
    }
    const run = this.whereTheyRun(devIndex, devId, enabled);
    if (run) kids.push(run);
    // the others it could run: an Off line each
    const off = Array.from(reg.values())
      .filter((x) => enabled.indexOf(x.id) < 0)
      .sort((a, b) => (a.label.toLowerCase() < b.label.toLowerCase() ? -1 : 1))
      .map((x) => ({ id: x.id, label: x.label + (x.builtin ? '' : ' (defined in this model)'), line: protocolLine(x.id, x.description) }));
    kids.push(offRows(this.d, { rows: off, what: 'protocols', act: 'enable-service', devIndex, device: devId, isOpen: (k) => this.open.has(k) }));
    return this.group('Protocols in use', kids, 'protocols');
  }

  /**
   * Where the protocols in use run: each interface with a protocol's own parameters there (its groups) and those its
   * relations end at (with that end's parameters). Read-only: each leads to the interface, or to the relation, where it
   * is edited.
   */
  private whereTheyRun(devIndex: number, devId: string, enabled: string[]): HTMLElement | null {
    const doc = this.doc;
    const model = doc.result.model;
    if (!model || !enabled.length) return null;
    const reg = doc.servicesRegistry();
    const rows: Array<{ at: string; ref: string; proto: string; text: string; rel?: string }> = [];
    for (const id of enabled) {
      const def = reg.get(id);
      const name = def ? def.label : id;
      for (const e of doc.interfaceEntries(devIndex)) {
        const n = e.id ? doc.get(e.path.concat('protocols', id)) : null;
        if (!n) continue;
        const said = def ? paramsAt(def, 'interface').map((x) => [x.label, doc.text(e.path.concat('protocols', id, x.key))]).filter((x) => !!x[1]).slice(0, 3).map((x) => `${x[0]} ${x[1]}`) : [];
        rows.push({ at: e.id as string, ref: `iface:${devId}:${e.id}`, proto: name, text: said.join(' · ') });
      }
      model.relations.forEach((rel) => {
        if (protocolBase(model.protocols, rel.protocol) !== id) return;
        const end = rel.endpoints.find((x) => x.device === devId);
        const at = doc.findEntity('relation', rel.id);
        if (!end || !at) return;
        const ap: Path = ['relations', at.index, 'attrs'];
        const said = def ? paramsAt(def, 'endpoint').map((x) => [x.label, doc.text(ap.concat(x.key, devId)) || doc.text(ap.concat(x.key))]).filter((x) => !!x[1]).slice(0, 3).map((x) => `${x[0]} ${x[1]}`) : [];
        rows.push({ at: end.iface || rel.id, ref: end.iface ? `iface:${devId}:${end.iface}` : `relation:${rel.id}`, proto: name, text: said.join(' · '), rel: rel.id });
      });
    }
    if (!rows.length) return null;
    const ck = `run|${devId}`;
    const ref = (to: string, text: string, title: string): HTMLElement => this.e('button', { type: 'button', class: 'ref', 'data-goto': to, title }, [text]);
    const det = this.e('details', { class: 'adv-section where-run', 'data-card': ck }, [
      this.e('summary', {}, ['Where they run', this.e('span', { class: 'muted small' }, [` · ${plural(new Set(rows.map((x) => x.at)).size, 'place')}`])]),
      this.e('ul', { class: 'run-list' }, rows.map((x) => this.e('li', {}, [ref(x.ref, x.at, `Edit ${x.at}`), ` ${x.proto}${x.text ? ' · ' + x.text : ''}`, x.rel && x.rel !== x.at ? ' · ' : '', x.rel && x.rel !== x.at ? ref(`relation:${x.rel}`, x.rel, `Edit the relation ${x.rel}, where these parameters are set`) : null]))),
    ]);
    if (this.open.has(ck)) det.setAttribute('open', '');
    return det;
  }

  private disableButton(devIndex: number, devId: string, id: string, name: string): HTMLElement {
    return this.useToggle('disable-service', devIndex, id, name, devId, `Turn ${name} off (asks first when it has values)`);
  }

  /** One enabled protocol: its device parameters, its own router ID, and where its other parameters are set. */
  private serviceCard(base: Path, devIndex: number, devId: string, id: string): HTMLElement {
    const def = this.doc.servicesRegistry().get(id);
    const name = def ? def.label : id;
    const sp = base.concat('protocols', id);
    const m = this.doc.result.model;
    const rels = m && def && def.sessions ? m.relations.filter((x) => protocolBase(m.protocols, x.protocol) === id && x.endpoints.some((e) => e.device === devId)).length : -1;
    const used = rels < 0 || (!rels && paramsAt(def as ServiceDef, 'interface').length) ? null : this.e('span', { class: 'muted small svc-used' }, [rels ? `used by ${plural(rels, 'relation')}` : 'used by no relation']);
    const card = this.e('div', { class: 'svc-card', 'data-svc': id, role: 'group', 'aria-label': `${name} on ${devId}` }, [this.e('div', { class: 'svc-head' }, [this.e('span', { class: 'svc-name' }, [name]), used, this.disableButton(devIndex, devId, id, name)])]);
    if (!def) return card;
    const rare: HTMLElement[] = [];
    for (const p of paramsAt(def, 'device')) {
      const extra = !m ? undefined : p.key === 'asn' && id === 'bgp' ? asnSuggestions(m, devId) : p.type === 'net' ? netSuggestions(m, devId, this.doc.text(sp.concat(p.key))) : undefined;
      (p.advanced ? rare : { push: (f: HTMLElement) => card.appendChild(f) }).push(this.paramField(sp.concat(p.key), p, id, '', `${name} on ${devId}`, extra));
    }
    if (rare.length) card.appendChild(this.rareFold(sp, paramsAt(def, 'device').filter((x) => x.advanced).map((x) => x.key), rare));
    if (def.routerId !== 'none') {
      // an own router ID is rare: behind a disclosure, open while one is written
      const own = this.e('details', { class: 'svc-own-rid' }, [
        this.e('summary', {}, [`Own router ID for ${name}`]),
        this.withHelpers(this.textField(sp.concat(ROUTER_ID_KEY), `Own router ID for ${name}`, '', 'text', undefined, `Only when ${name} uses another router ID than the device’s; empty: the device’s.`), sp.concat(ROUTER_ID_KEY), 'text', this.doc.result.model ? routerIdSuggestions(this.doc.result.model, devId, this.doc.text(sp.concat(ROUTER_ID_KEY))) : [], `${name} router ID`, devId),
      ]);
      if (this.doc.get(sp.concat(ROUTER_ID_KEY)) || this.fieldIssues(sp.concat(ROUTER_ID_KEY)).length) own.setAttribute('open', '');
      card.appendChild(own);
    }
    const atIf = paramsAt(def, 'interface');
    if (atIf.length) {
      const where = this.doc.interfaceEntries(devIndex).filter((e) => !!this.doc.get(e.path.concat('protocols', id)));
      if (!where.length) card.appendChild(this.e('p', { class: 'muted small' }, ['Groups are set per interface: none yet.']));
    }
    if (POLICY_PROTOCOLS.indexOf(id) >= 0) card.appendChild(this.routingPolicyBox(sp, devId, id, name));
    return card;
  }

  /**
   * A device's ACL / firewall policy and its communication matrix (model/net-policy.ts, model/ruleset.ts), for a device
   * that forwards IP: none yet — a choice of the default action starts one (nothing is chosen for the user); with one:
   * enabled, the default action, statefulness, zones and filter groups; then the matrix's row count and "Configure
   * communication matrix…" (the full-window editor), and Remove policy last. A firewall without a policy offers Propose
   * rows from relations…. The NAT rules are a group of their own (natGroup).
   */
  private netPolicyGroup(devIndex: number, d: Device): HTMLElement | null {
    const caps = capabilities(d);
    if (caps.securityGateway || (deviceRoutingRole(d) !== 'router' && !caps.firewallPolicy && !caps.switchFeatures)) return null;
    const pp: Path = ['devices', devIndex, 'policy'];
    const pol = d.policy;
    const rows = d.commMatrix ? d.commMatrix.length : 0;
    const box = this.e('div', { class: 'np-box', 'data-np': d.id });
    if (this.doc.get(pp)) {
      box.appendChild(this.field('Default action', this.selectEl(pp.concat('default_action'), 'text', '', ['allow', 'deny'], this.doc.text(pp.concat('default_action')) || '', 'Select…'), pp.concat('default_action'), 'What no row decides gets.'));
      if (filtersBridged(d)) {
        // a Layer 2 switch: a toggle, off by default (stateless unless stateful: true is written)
        const on = this.doc.text(pp.concat('stateful')) === 'true';
        const tg = this.e('button', { type: 'button', class: 'mini dhcp-switch' + (on ? ' on' : ''), role: 'switch', 'aria-checked': on ? 'true' : 'false', 'data-act': 'pol-stateful', 'data-p': J(pp.concat('stateful')), title: on ? 'Turn sessions off: each packet is checked alone (the default)' : 'Turn sessions on: replies of permitted flows pass back by their session' }, ['Stateful ', this.e('span', { class: 'dhcp-state' }, [on ? 'on' : 'off'])]);
        box.appendChild(this.field('Stateful', tg, pp.concat('stateful'), 'Off (the default): each packet is checked alone, a reply needs its own row. On: replies pass by their session.'));
      } else box.appendChild(this.field('Stateful', this.selectEl(pp.concat('stateful'), 'yesno', '', ['true', 'false'], this.doc.text(pp.concat('stateful')) || '', caps.firewallPolicy ? 'its sessions (default)' : 'stateless (default)'), pp.concat('stateful'), 'Replies of permitted flows pass back by their session.'));
      // zones: name and interfaces, one row each
      const zn = this.doc.get(pp.concat('zones'));
      const zones = zn && zn.kind === 'seq' ? zn.items : [];
      const zbox = this.policyFold('Zones', pp.concat('zones'), zones.map((_z, k) => this.doc.text(pp.concat('zones', k, 'name')) || ''), { 'data-np-zones': '' });
      zones.forEach((_z, k) => {
        const zp = pp.concat('zones', k);
        zbox.appendChild(this.e('div', { class: 'list-row' }, [this.input(zp.concat('name'), 'text', this.doc.text(zp.concat('name')) || '', { placeholder: 'name', 'aria-label': `Name of zone ${k + 1}` }), this.input(zp.concat('interfaces'), 'csv', this.csvOf(zp.concat('interfaces')), { placeholder: 'interfaces, comma-separated', 'aria-label': `Interfaces of zone ${k + 1}` }), this.e('button', { type: 'button', class: 'mini danger', 'data-act': 'del-item', 'data-p': J(zp), 'aria-label': `Delete zone ${k + 1}` }, ['×'])]));
      });
      zbox.appendChild(this.e('div', { class: 'rule-add' }, [this.e('button', { type: 'button', class: 'mini', 'data-act': 'add-svc-item', 'data-p': J(pp.concat('zones')), 'data-what': 'zone' }, ['+ zone'])]));
      box.appendChild(zbox);
      // filter groups: a name and its bindings (where: an interface, a zone or ANY; in or out)
      const gn = this.doc.get(pp.concat('filter_groups'));
      const groups = gn && gn.kind === 'seq' ? gn.items : [];
      const gbox = this.policyFold('Filter groups', pp.concat('filter_groups'), groups.map((_g, k) => this.doc.text(pp.concat('filter_groups', k, 'name')) || ''), { 'data-np-groups': '' });
      // what each field of a row is (R2-14): the fields carry only placeholders and accessible names
      if (groups.length) gbox.appendChild(this.e('div', { class: 'np-group-head help small', 'aria-hidden': 'true' }, ['Name · Kind · Bound to · Direction']));
      groups.forEach((_g, k) => {
        const gp = pp.concat('filter_groups', k);
        const bn = this.doc.get(gp.concat('bind'));
        const binds = bn && bn.kind === 'seq' ? bn.items : [];
        const kindNow = this.doc.text(gp.concat('kind')) || '';
        const local = LOCAL_KINDS.indexOf(kindNow as GroupKind) >= 0;
        const row = this.e('div', { class: 'list-row np-group-row', 'data-np-group': String(k) }, [this.input(gp.concat('name'), 'text', this.doc.text(gp.concat('name')) || '', { placeholder: 'name', 'aria-label': `Name of filter group ${k + 1}` })]);
        row.appendChild(this.selectEl(gp.concat('kind'), 'text', '', this.groupKindsFor(d), kindNow, '(transit)', { 'aria-label': `Kind of filter group ${k + 1}`, title: 'What the group filters: transit traffic by VLAN, port or all, or what goes to (input) or from (output) the device itself' }));
        if (local) row.appendChild(this.selectEl(gp.concat('default_action'), 'text', '', ['allow', 'deny'], this.doc.text(gp.concat('default_action')) || '', 'default…', { 'aria-label': `Default action of filter group ${k + 1} (required for this kind)` }));
        binds.forEach((_b, j) => {
          const bp = gp.concat('bind', j);
          const typed = this.doc.text(bp.concat('at')) || '';
          const at = this.input(bp.concat('at'), 'text', typed, { placeholder: kindNow === 'vlan' ? 'VLAN or range' : 'port, zone or ANY', 'aria-label': `Binding ${j + 1} of filter group ${k + 1}: where`, maxlength: String(BINDING_MAX), 'data-np-bind': '' });
          const note = this.e('span', { class: 'help small bind-note', 'data-np-bind-note': '', 'aria-live': 'polite' });
          const show = (): void => {
            const n = bindingNote(d, kindNow, at.value);
            note.textContent = n.text;
            at.classList.toggle('bind-existing', n.state === 'existing' || n.state === 'any');
            at.classList.toggle('bind-unknown', n.state === 'unknown');
            note.setAttribute('data-state', n.state);
          };
          at.addEventListener('input', show);
          show();
          // what matches what is typed, a prefix first
          row.appendChild(comboBox(at, { what: kindNow === 'vlan' ? 'VLANs of the device' : 'places to bind to', choices: (typed) => matchingSuggestions(bindingSuggestions(d, kindNow), typed).map((v) => ({ value: v })) }));
          if (kindNow !== 'input' && kindNow !== 'output') row.appendChild(this.selectEl(bp.concat('dir'), 'text', '', ['in', 'out', 'both'], this.doc.text(bp.concat('dir')) || '', 'dir…', { 'aria-label': `Binding ${j + 1} of filter group ${k + 1}: direction` }));
          row.appendChild(note);
        });
        row.appendChild(this.e('button', { type: 'button', class: 'mini', 'data-act': 'add-svc-item', 'data-p': J(gp.concat('bind')), 'data-what': 'binding' }, ['+ binding']));
        row.appendChild(this.e('button', { type: 'button', class: 'mini danger', 'data-act': 'del-item', 'data-p': J(gp), 'aria-label': `Delete filter group ${k + 1}` }, ['×']));
        gbox.appendChild(row);
      });
      // what is missing from the list itself (no group for the traffic to the device) stands above the button that adds one
      for (const is of this.doc.issuesAt(pp.concat('filter_groups'), true)) gbox.appendChild(this.issueMsg(is));
      gbox.appendChild(this.e('div', { class: 'rule-add' }, [this.e('button', { type: 'button', class: 'mini', 'data-act': 'add-svc-item', 'data-p': J(pp.concat('filter_groups')), 'data-what': 'filter group' }, ['+ filter group'])]));
      box.appendChild(gbox);
    }
    // no rows yet: the rows its relations would need, proposed for review
    if (!rows && (caps.firewallPolicy || filtersBridged(d))) box.appendChild(this.e('div', { class: 'rule-add', 'data-rs-actions': '' }, [this.e('button', { type: 'button', class: 'mini', 'data-act': 'rs-propose', 'data-dev': d.id, 'data-p': J(pp), title: 'Rows that would permit what the model’s relations carry through it, to review and tick' }, ['Propose rows from relations…'])]));
    box.appendChild(this.rowsTable(devIndex, 'communication_matrix', d.id));
    // Remove policy last, apart from the matrix's button (R2-14): next to it, it read as "remove the matrix"
    if (pol) box.appendChild(this.e('div', { class: 'rule-add np-remove' }, [this.e('span', { class: 'help small' }, ['Removes the policy settings; the matrix rows stay (Ctrl+Z brings it back).']), this.e('button', { type: 'button', class: 'mini danger', 'data-act': 'del-item', 'data-p': J(pp), title: 'Remove the policy, its rows stay (Ctrl+Z brings it back)' }, ['Remove policy'])]));
    return this.group('ACL / firewall policy', [box], 'policy');
  }

  /** The zones or the filter groups of a policy, folded to one line: "Filter groups · 2 (from-lan, from-wan)"; open while one has a problem. */
  private policyFold(title: string, p: Path, names: string[], attrs: { [k: string]: string }): HTMLElement {
    const said = names.filter((x) => x !== '');
    const key = J(p);
    const box = this.e('details', { class: 'rule-ed np-fold', 'data-card': key, ...attrs }, [this.e('summary', { class: 'rule-title' }, [`${title} · ${names.length ? names.length : 'none'}${said.length ? ` (${said.slice(0, 3).join(', ')}${said.length > 3 ? ' …' : ''})` : ''}`])]);
    if (this.open.has(key) || this.doc.issuesAt(p).length) box.setAttribute('open', '');
    return box;
  }

  /**
   * A device's NAT rules (`nat_rules`), a group of their own (not inside the ACL / firewall policy, where they were folded
   * and offered only when rows or a NAT service existed): every device that may hold them (one that routes, where
   * validation accepts the key) shows the row count, the problems, "Configure NAT rules…" and, with none yet, an empty
   * state whose button opens the editor to add the first. Without a NAT service the rules are kept but not simulated:
   * said here, as validation warns.
   */
  private natGroup(devIndex: number, d: Device): HTMLElement | null {
    if (!natRulesApply(d)) return null;
    const lp: Path = ['devices', devIndex, 'nat_rules'];
    const nat = this.doc.get(lp);
    const n = nat && nat.kind === 'seq' ? nat.items.length : 0;
    const kids: HTMLElement[] = [];
    if (!n) {
      kids.push(this.e('div', { class: 'rule-ed np-nat-empty', 'data-rules': 'nat_rules' }, [
        this.e('p', { class: 'help', 'data-rs-summary': 'nat_rules' }, ['No NAT rules yet. In order: the first rule that matches translates.']),
        this.e('div', { class: 'rule-add' }, [this.e('button', { type: 'button', class: 'mini', 'data-act': 'rs-open', 'data-v': 'nat_rules', 'data-dev': d.id, title: 'Open the NAT rules in a full-window table, add the first with "Add rule" or read them from a file (Import…); nothing is written until Apply' }, ['Add the first NAT rule…'])]),
      ]));
    } else kids.push(this.rowsTable(devIndex, 'nat_rules', d.id));
    return this.group('NAT rules', kids, 'nat');
  }

  /**
   * A ruleset in the Inspector: its row count and problems in one line, "Configure communication matrix…" or "Configure NAT
   * rules…" (the full-window ruleset editor,
   * ui/ruleset-editor.ts, where the rows are edited on a draft) and, when ids are missing or used twice, "Assign missing ids".
   * No row is edited here: a table of hundreds of rows would be rebuilt on every keystroke.
   */
  private rowsTable(devIndex: number, kind: RulesetKind, dev: string): HTMLElement {
    const lp: Path = ['devices', devIndex, kind];
    const ln = this.doc.get(lp);
    const n = ln && ln.kind === 'seq' ? ln.items.length : 0;
    const bad = this.doc.issuesAt(lp).filter((x) => x.severity === 'error').length;
    // (the NAT rules are a group of their own, whose title says "NAT rules")
    const title = kind === 'communication_matrix' ? 'Communication matrix (in order: the first row that decides wins)' : 'In order: the first rule that matches translates';
    const wrap = this.e('div', { class: 'rule-ed', 'data-rules': kind }, [this.e('div', { class: 'rule-title' }, [title])]);
    wrap.appendChild(this.e('p', { class: 'help', 'data-rs-summary': kind }, [`${n} row${n === 1 ? '' : 's'}${bad ? ` · ${bad} problem${bad === 1 ? '' : 's'} in the file` : ''}`]));
    // each ruleset's button names it (R2-14): two "Configure entries…" had the same accessible name
    const name = kind === 'communication_matrix' ? 'Configure communication matrix…' : 'Configure NAT rules…';
    const row = this.e('div', { class: 'rule-add' }, [this.e('button', { type: 'button', class: 'mini', 'data-act': 'rs-open', 'data-v': kind, 'data-dev': dev, title: 'Edit the rows in a full-window table: search, filters, paste, bulk edit, export and import; nothing is written until Apply' }, [name])]);
    if (this.doc.result.errors.some((x) => /has no id|is used twice/.test(x.message) && x.path.indexOf(`.${kind}[`) >= 0)) row.appendChild(this.e('button', { type: 'button', class: 'mini', 'data-act': 'rs-ids', 'data-p': J(lp) }, ['Assign missing ids']));
    wrap.appendChild(row);
    return wrap;
  }

  /** A short list as comma-separated text (one scalar, or a list). */
  private csvOf(p: Path): string {
    const n = this.doc.get(p);
    if (!n) return '';
    if (n.kind === 'scalar') return scalarText(n) || '';
    return n.kind === 'seq' ? n.items.map((x) => scalarText(x) || '').filter((x) => x).join(', ') : '';
  }

  /**
   * A routing protocol's policy (model/routing-policy.ts), collapsed by
   * default with a one-line summary: what the device advertises, a default
   * route, what it redistributes, and the ordered rules (import, export)
   * (a compact table each: action, prefix, peer; the lengths and BGP's
   * attributes behind "More"). Export is not offered for a link-state
   * protocol.
   */
  private routingPolicyBox(sp: Path, devId: string, id: string, name: string): HTMLElement {
    const m = this.doc.result.model;
    const d = m ? m.index.devices.get(devId) : undefined;
    const svc = d ? d.services.find((x) => x.id === id) : undefined;
    const pol = svc ? svc.policy : undefined;
    const ls = LINK_STATE.indexOf(id) >= 0;
    const parts: string[] = [];
    if (pol) {
      parts.push(pol.advertise ? `advertises ${pol.advertise.length} prefix${pol.advertise.length === 1 ? '' : 'es'}` : 'advertises its connected networks');
      if (pol.defaultRoute) parts.push(`default route ${pol.defaultRoute === 'always' ? 'always' : 'if installed'}`);
      if (pol.redistribute.length) parts.push('redistributes ' + pol.redistribute.join(', '));
      if (pol.import.length) parts.push(`import ${pol.import.length} rule${pol.import.length === 1 ? '' : 's'}`);
      if (pol.export.length) parts.push(`export ${pol.export.length} rule${pol.export.length === 1 ? '' : 's'}`);
    }
    // (collapsed unless the user opened it, or it has a problem: the summary says what it holds; the open state survives a redraw)
    const key = `rp:${devId}:${id}`;
    const box = this.e('details', { class: 'rp-box', 'data-rp': id, 'data-card': key }, [this.e('summary', {}, [`Routing policy · ${parts.length ? parts.join(' · ') : 'none: every connected network is advertised, every route accepted'}`])]);
    if (this.open.has(key) || ROUTE_POLICY_KEYS.some((k) => this.doc.issuesAt(sp.concat(k)).length > 0)) box.setAttribute('open', '');
    box.appendChild(this.listField(sp.concat('advertise'), 'Advertise (instead of every connected network)', '', '10.10.0.0/16', 'Prefixes it originates; each needs a connected network or a static route.'));
    const dr = this.selectEl(sp.concat('default_route'), 'text', '', ['always', 'if_installed'], this.doc.text(sp.concat('default_route')) || '', 'Not originated');
    box.appendChild(this.field('Default route', dr, sp.concat('default_route'), 'Always, or only while it has a default route itself (if_installed).'));
    // redistribution: a check box per source
    const red = this.e('div', { class: 'rp-red', role: 'group', 'aria-label': `Redistribute into ${name}` });
    const cur = new Set(pol ? pol.redistribute : []);
    for (const src of REDISTRIBUTE_SOURCES) {
      if (src === id) continue;
      const cid = `rp-${devId}-${id}-${src}`.replace(/[^A-Za-z0-9_-]/g, '_');
      const cb = this.e('input', { type: 'checkbox', id: cid, 'data-act': 'rp-red', 'data-p': J(sp.concat('redistribute')), 'data-v': src }) as HTMLInputElement;
      cb.checked = cur.has(src);
      red.appendChild(this.e('label', { class: 'check', for: cid }, [cb, ' ' + src]));
    }
    box.appendChild(this.field('Redistribute', red, sp.concat('redistribute'), 'Sources it originates too; no route re-enters a domain it came through.'));
    const neighbours = new Set<string>();
    if (m) for (const r of m.relations) if (protocolBase(m.protocols, r.protocol) === id && relationDevices(r).indexOf(devId) >= 0) for (const x of relationDevices(r)) if (x !== devId) neighbours.add(x);
    for (const dir of ls ? (['import'] as const) : (['import', 'export'] as const)) box.appendChild(this.ruleTable(sp.concat(dir), dir, id, Array.from(neighbours).sort()));
    if (ls) box.appendChild(this.e('p', { class: 'muted small' }, [`${name} floods: no export rules; its import: rules decide what it installs.`]));
    return box;
  }

  /** An ordered filter (first match wins, the implicit deny at the end) as a compact table. */
  private ruleTable(lp: Path, dir: 'import' | 'export', proto: string, neighbours: string[]): HTMLElement {
    const n = this.doc.get(lp);
    const items = n && n.kind === 'seq' ? n.items : [];
    const wrap = this.e('div', { class: 'rule-ed', 'data-rules': dir });
    wrap.appendChild(this.e('div', { class: 'rule-title' }, [dir === 'import' ? 'Import rules (what it accepts)' : 'Export rules (what it advertises)']));
    if (items.length) {
      const t = this.e('table', { class: 'rule-table' });
      t.appendChild(this.e('thead', {}, [this.e('tr', {}, ['#', 'Action', 'Prefix', 'Peer', ''].map((h, k) => this.e('th', { scope: 'col' }, k === 4 ? [this.e('span', { class: 'sr-only' }, ['Actions'])] : [h])))]));
      const tb = this.e('tbody');
      items.forEach((_it, k) => {
        const rp = lp.concat(k);
        const label = `${dir} rule ${k + 1}`;
        const act = this.selectEl(rp.concat('action'), 'text', '', ['permit', 'deny'], this.doc.text(rp.concat('action')) || '', 'Select…', { 'aria-label': `Action of ${label}` });
        const pre = this.input(rp.concat('prefix'), 'text', this.doc.text(rp.concat('prefix')) || '', { placeholder: 'any route', 'aria-label': `Prefix of ${label}` });
        const peer = this.selectEl(rp.concat('peer'), 'text', '', neighbours, this.doc.text(rp.concat('peer')) || '', 'any neighbour', { 'aria-label': `Peer of ${label}` });
        const more = this.e('details', { class: 'rule-more' }, [this.e('summary', {}, ['More'])]);
        for (const [k2, lab] of [['ge', 'ge'], ['le', 'le']] as Array<[string, string]>) more.appendChild(this.e('label', { class: 'rule-mini' }, [lab + ' ', this.input(rp.concat(k2), 'int', this.doc.text(rp.concat(k2)) || '', { inputmode: 'numeric', 'aria-label': `${lab} of ${label}` })]));
        if (proto === 'bgp' && dir === 'import') more.appendChild(this.e('label', { class: 'rule-mini' }, ['local-pref ', this.input(rp.concat('local_pref'), 'int', this.doc.text(rp.concat('local_pref')) || '', { inputmode: 'numeric', 'aria-label': `Local preference of ${label}` })]));
        if (proto === 'bgp' && dir === 'export') more.appendChild(this.e('label', { class: 'rule-mini' }, ['prepend ', this.input(rp.concat('prepend'), 'int', this.doc.text(rp.concat('prepend')) || '', { inputmode: 'numeric', 'aria-label': `AS prepend of ${label}` })]));
        if (['ge', 'le', 'local_pref', 'prepend'].some((x) => this.doc.get(rp.concat(x)))) more.setAttribute('open', '');
        const tools = this.e('td', { class: 'nowrap' }, [
          this.e('button', { type: 'button', class: 'mini', 'data-act': 'move-up', 'data-p': J(rp), title: 'Move up', 'aria-label': `Move ${label} up`, ...(k === 0 ? { disabled: '' } : {}) }, ['↑']),
          this.e('button', { type: 'button', class: 'mini danger', 'data-act': 'del-item', 'data-p': J(rp), title: 'Delete', 'aria-label': `Delete ${label}` }, ['×']),
        ]);
        tb.appendChild(this.e('tr', { class: this.doc.issuesAt(rp).some((x) => x.severity === 'error') ? 'invalid' : '' }, [this.e('td', {}, [String(k + 1)]), this.e('td', {}, [act]), this.e('td', {}, [pre, more]), this.e('td', {}, [peer]), tools]));
      });
      t.appendChild(tb);
      wrap.appendChild(t);
      wrap.appendChild(this.e('p', { class: 'muted small' }, ['First match wins; a route no rule matches is denied (the implicit deny).']));
    }
    wrap.appendChild(
      this.e('div', { class: 'rule-add' }, [
        this.e('button', { type: 'button', class: 'mini', 'data-act': 'rule-add', 'data-p': J(lp), 'data-v': 'permit' }, [`+ permit rule`]),
        this.e('button', { type: 'button', class: 'mini', 'data-act': 'rule-add', 'data-p': J(lp), 'data-v': 'deny' }, [`+ deny rule`]),
      ]),
    );
    return wrap;
  }

  /** A protocol parameter's field, by its type: a choice for an enum, a number field for an int, else text; suggestions offered. */
  /**
   * A protocol parameter's field. Its default (`svc`'s, see paramDefault) is
   * the placeholder, "10 (default)": an empty field reads as the value in
   * effect, and nothing redundant is offered to be written. The chips offer
   * values that carry knowledge (the peer's AS, a common non-default).
   */
  private paramField(path: Path, p: ParamDef, svc: string, labelPrefix = '', owner = '', extra?: Suggestion[]): HTMLElement {
    const cur = this.doc.text(path);
    const dflt = paramDefault(svc, p);
    const sugg = (extra || []).concat((p.suggest || []).filter((v) => v !== cur && v !== dflt && !(extra || []).some((x) => x.value === v)).map((v) => ({ value: v, label: v, title: `A common value for ${p.label}` })));
    return this.withHelpers(this.paramControl(path, p, labelPrefix, dflt), path, p.type === 'int' ? 'int' : 'text', sugg, p.label, owner || labelPrefix.replace(/: $/, ''));
  }

  private paramControl(path: Path, p: ParamDef, labelPrefix = '', dflt?: string): HTMLElement {
    const label = `${labelPrefix}${p.label}${p.required ? ' (required)' : ''}${p.unsimulated ? ' (not simulated)' : ''}`;
    const range = p.type === 'int' && p.min !== undefined && (p.help || '').indexOf(`${p.min}–${p.max}`) < 0 ? ` ${p.min}–${p.max}.` : '';
    const help = ((p.help || '') + range).trim() || undefined;
    const ph = dflt !== undefined ? `${dflt} (default)` : undefined;
    if (p.type === 'enum') return this.field(label, this.selectEl(path, 'text', '', p.values || [], this.doc.text(path) || '', ph ? `(not set: ${ph})` : '(not set)'), path, help);
    if (p.type === 'int') {
      const val = this.doc.text(path) || '';
      const extra: { [k: string]: string } = { inputmode: 'numeric' };
      if (p.required) extra['aria-required'] = 'true';
      if (ph) extra.placeholder = ph;
      return this.field(label, this.input(path, 'int', val, extra), path, help);
    }
    return this.textField(path, label, '', 'text', undefined, help, ph);
  }

  /** The settings of the device's services on one interface (a VRRP group …): offered for the services the device enables. */
  private ifaceServiceCards(devIndex: number, p: Path, ifId: string): HTMLElement[] {
    const doc = this.doc;
    const reg = doc.servicesRegistry();
    const block = doc.get(['devices', devIndex, 'protocols']);
    const enabled = block && block.kind === 'map' ? Array.from(block.entries.keys()) : [];
    const ib = doc.get(p.concat('protocols'));
    const here = ib && ib.kind === 'map' ? Array.from(ib.entries.keys()) : [];
    const ids = Array.from(new Set(enabled.concat(here))).sort();
    const out: HTMLElement[] = [];
    for (const id of ids) {
      const def = reg.get(id);
      const atIf = def ? paramsAt(def, 'interface') : [];
      if (def && !atIf.length && here.indexOf(id) < 0) continue;
      const name = def ? def.label : id;
      if (def && atIf.length && !atIf.some((x) => x.key === 'group')) {
        const own = this.ifaceProtocolFields(devIndex, p, ifId, def, atIf, here.indexOf(id) >= 0);
        if (own) out.push(own);
        continue;
      }
      if (here.indexOf(id) < 0) {
        out.push(this.e('div', { class: 'field' }, [this.e('button', { type: 'button', class: 'mini', 'data-act': 'iface-svc-on', 'data-p': J(p), 'data-svc': id, 'aria-label': `Add a ${name} group on ${ifId}` }, [`+ ${name} group`])]));
        continue;
      }
      const sp = p.concat('protocols', id);
      const card = this.e('div', { class: 'svc-card', 'data-svc': id, role: 'group', 'aria-label': `${name} on ${ifId}` }, [
        this.e('div', { class: 'svc-head' }, [
          this.e('span', { class: 'svc-name' }, [name]),
          this.e('button', { type: 'button', class: 'mini', 'data-act': 'iface-svc-off', 'data-p': J(p), 'data-svc': id, 'aria-label': `Remove the ${name} group from ${ifId}` }, ['Remove']),
        ]),
      ]);
      const gm = doc.result.model;
      const dn = doc.text(['devices', devIndex, 'id']) || '';
      const li = gm ? gm.index.interfaces.get(dn + ':' + ifId) : undefined;
      // (a redundancy group's key shows once its authentication is on, or while it is written)
      const auth = doc.text(sp.concat('auth'));
      const rare: HTMLElement[] = [];
      for (const prm of atIf) {
        if (prm.key === 'auth-key' && (!auth || auth === 'none') && !doc.get(sp.concat('auth-key'))) continue;
        const extra = gm && li && def ? (prm.key === 'group' ? groupSuggestions(gm, li, def) : prm.key === 'virtual_ip' ? virtualIpSuggestions(gm, li, def) : undefined) : undefined;
        // (the interface a group watches is one of this device's others)
        const others = prm.key === 'track' ? doc.interfaceEntries(devIndex).map((e) => e.id || '').filter((x) => x && x !== ifId) : [];
        const f = this.paramField(sp.concat(prm.key), prm.key === 'track' ? { ...prm, type: 'enum', values: others } : prm, id, '', `${name} on ${dn} ${ifId}`, extra);
        if (prm.advanced) rare.push(f);
        else card.appendChild(f);
      }
      if (rare.length) {
        card.appendChild(this.rareFold(sp, atIf.filter((x) => x.advanced).map((x) => x.key), rare));
      }
      for (const is of this.fieldIssues(sp)) if (is.path && !atIf.some((x) => (is.message || '').indexOf(x.label) >= 0)) card.appendChild(this.issueMsg(is));
      out.push(card);
    }
    return out;
  }

  /** Rare fields of one block behind "More…", which says how many are set; open with a problem inside. */
  private rareFold(at: Path, keys: string[], fields: HTMLElement[]): HTMLElement {
    const mk = J(at.concat('#more'));
    const n = keys.filter((k) => !!this.doc.get(at.concat(k))).length;
    const more = this.e('details', { class: 'adv-section', 'data-card': mk, 'data-rare': '' }, [this.e('summary', {}, [`More…${n ? ` · ${n} set` : ''}`]), ...fields]);
    if (this.open.has(mk) || more.querySelector('.field.invalid, .field-err, .field-warn')) more.setAttribute('open', '');
    return more;
  }

  /**
   * What a protocol without groups says about one interface (OSPF: its area, and whether it is passive), on an interface
   * where no relation of the protocol ends: there the relation says it. Null: nothing to show.
   */
  private ifaceProtocolFields(devIndex: number, p: Path, ifId: string, def: ServiceDef, params: ParamDef[], written: boolean): HTMLElement | null {
    const doc = this.doc;
    const model = doc.result.model;
    const dev = doc.text(['devices', devIndex, 'id']) || '';
    const rel = model ? model.relations.some((r) => protocolBase(model.protocols, r.protocol) === def.id && r.endpoints.some((e) => e.device === dev && e.iface === ifId)) : false;
    const addressed = !!this.listTexts(p.concat('ip')).length || doc.runtimeIpv4(p);
    if (!written && (rel || !addressed)) return null;
    const box = this.e('div', { class: 'svc-card', 'data-svc': def.id, role: 'group', 'aria-label': `${def.label} on ${ifId}` }, [this.e('div', { class: 'svc-head' }, [this.e('span', { class: 'svc-name' }, [def.label])])]);
    for (const prm of params) {
      const at = p.concat('protocols', def.id, prm.key);
      const f = this.paramField(at, prm, def.id, '', `${def.label} on ${dev} ${ifId}`);
      // (the block of the protocol comes and goes with its values: ModelDoc.setIfaceParam)
      for (const c of Array.from(f.querySelectorAll('[data-p]'))) if (c.getAttribute('data-p') === J(at)) c.setAttribute('data-t', 'iface-param');
      box.appendChild(f);
    }
    return box;
  }

  /**
   * A relation of a protocol with parameters per endpoint (OSPF area, cost …),
   * as one grid (FORM-2): a row per parameter, a column per endpoint device
   * (more than three ends: a row per device, a column per parameter), so the
   * ends can be compared at a glance. Each cell is the parameter's field for
   * that end (its default as placeholder, its chips: the peer's AS); a value
   * written once for both ends spans the row. The parameter's hint is on its
   * row header, once. A parameter that can't apply to this session (route
   * reflection on eBGP: ParamDef.applies) is left out unless it is written;
   * past the protocol's essential ones, the rest fold under More parameters.
   */
  private endpointParamsGroup(base: Path): HTMLElement | null {
    const doc = this.doc;
    const model = doc.result.model;
    const proto = doc.text(base.concat('protocol'));
    if (!model || !proto) return null;
    const def = model.services.get(protocolBase(model.protocols, proto));
    const id = doc.text(base.concat('id')) || '';
    const r = model.index.relations.get(id);
    const all = def ? paramsAt(def, 'endpoint') : [];
    const written = (p: ParamDef): boolean => !!doc.get(base.concat('attrs', p.key));
    // (which address a BGP session peers with is a question only where an end has several)
    const several = !!r && relationDevices(r).some((x) => { const e = model.index.devices.get(x); return !!e && deviceInterfaces(e).reduce((n, i) => n + i.addresses.length, 0) > 1; });
    const params = all.filter((p) => written(p) || !r || (paramApplies(p, model, r) && (p.key !== 'peer-address' || several)));
    if (!def || !params.length) return null;
    const devs = r ? relationDevices(r) : [];
    const anyBasic = params.some((p) => p.basic);
    const main = params.filter((p) => !anyBasic || p.basic || written(p));
    const rest = params.filter((p) => main.indexOf(p) < 0);
    const kids: HTMLElement[] = [this.paramGrid(base, def, main, devs, id)];
    if (rest.length) {
      const mk = J(base.concat('#ep-more'));
      const more = this.e('details', { class: 'adv-section ep-more', 'data-card': mk }, [this.e('summary', {}, [`More parameters (${rest.map((p) => p.label).join(', ')})`]), this.paramGrid(base, def, rest, devs, id)]);
      if (this.open.has(mk)) more.setAttribute('open', '');
      kids.push(more);
    }
    const skipped = all.filter((p) => params.indexOf(p) < 0);
    kids.push(this.e('p', { class: 'muted small' }, [`Per endpoint device, in the relation’s attrs; the checks compare the ends.${skipped.length ? ` Not for this session: ${skipped.map((p) => p.label).join(', ')}.` : ''}`]));
    return this.group(`${def.label} parameters`, kids, 'endpoint-params');
  }

  /** The grid of endpoint parameters × endpoint devices (see endpointParamsGroup). */
  /**
   * An MLAG pair: its domain, what is rare behind More…, and for each switch what follows from cables, aggregates and
   * addresses (analysis/mlag.ts, as the export writes it), read-only, or why it does not follow.
   */
  private mlagGroup(base: Path, o: string): HTMLElement | null {
    const doc = this.doc;
    const model = doc.result.model;
    const proto = doc.text(base.concat('protocol'));
    if (!model || !proto || protocolBase(model.protocols, proto) !== 'mlag') return null;
    const id = doc.text(base.concat('id')) || '';
    const r = model.index.relations.get(id);
    const devs = r ? relationDevices(r) : [];
    const def: ServiceDef = { id: 'mlag', label: 'MLAG', routerId: 'none', params: [], sessions: false, builtin: true };
    const at = (k: string): Path => base.concat('attrs', k);
    /** one value for the pair; a file that writes it per switch keeps its columns */
    const one = (key: string, label: string, help: string, ph: string): HTMLElement => {
      const n = doc.get(at(key));
      return n && n.kind === 'map' ? this.paramGrid(base, def, [{ key, label, type: 'text', scope: 'endpoint', help }], devs, id) : this.textField(at(key), label, o, 'text', undefined, help, ph);
    };
    const kids: HTMLElement[] = [
      one('domain-id', 'Domain ID', 'The same on both switches, and no other pair’s.', '10'),
      this.rareFold(base.concat('attrs'), ['reload-delay', 'peer-address'], [
        one('reload-delay', 'Reload delay (s)', 'Seconds a restarted switch waits before it takes traffic.', '300'),
        this.paramGrid(base, def, [{ key: 'peer-address', label: 'Peer address', type: 'address', scope: 'endpoint', help: 'The other switch’s address; empty: the one worked out below.' }], devs, id),
      ]),
    ];
    const say = (f: Fact): HTMLElement => ('value' in f ? this.e('span', {}, [f.value]) : this.e('span', { class: 'muted' }, [`not known: ${f.why}`]));
    for (const id2 of devs) {
      const d = model.index.devices.get(id2);
      const m = d && mlagOf(model, d);
      if (!m || m.relation !== id) continue;
      const li = (name: string, v: HTMLElement): HTMLElement => this.e('li', {}, [`${name}: `, v]);
      const aggs = m.aggregates.map((a) => (a.why === undefined ? `${a.id} (${a.device})` : `${a.id} (not shared: ${a.why})`)).join(', ');
      const f = this.derivedField(`On ${id2}`, 'mlag', [
        'why' in m.peer
          ? say(m.peer)
          : this.e('ul', { class: 'derived-list' }, [li('Peer link', say(m.peerLink)), li('Interface to the peer', say(m.peerInterface)), li('Address of the peer', say(m.peerAddress)), li('Shared aggregates', aggs ? this.e('span', {}, [aggs]) : this.e('span', { class: 'muted' }, ['none']))]),
      ], 'From the cables, the aggregates and the VLAN interfaces.');
      f.setAttribute('data-mlag', id2);
      kids.push(f);
    }
    return this.group('MLAG', kids, 'mlag');
  }

  /** Is a virtual interface a VLAN interface, by its VLAN or by the network its address is in? */
  private isVlanIface(devIndex: number, id: string | undefined): boolean {
    const m = this.doc.result.model;
    const i = m && m.index.interfaces.get(ifaceKey(this.doc.text(['devices', devIndex, 'id']) || '', id || ''));
    return !!m && !!i && isVlanInterface(m, i);
  }

  private paramGrid(base: Path, def: ServiceDef, params: ParamDef[], devs: string[], id: string): HTMLElement {
    const doc = this.doc;
    const model = doc.result.model;
    const byParam = devs.length <= 3;
    const head = (p: ParamDef): HTMLElement => {
      const range = p.type === 'int' && p.min !== undefined && (p.help || '').indexOf(`${p.min}–${p.max}`) < 0 ? ` ${p.min}–${p.max}.` : '';
      const help = ((p.help || '') + range).trim();
      return this.e('th', { scope: byParam ? 'row' : 'col' }, [this.e('div', { class: 'field ep-head' }, [this.e('label', {}, [p.label]), help ? this.e('div', { class: 'help' }, [help]) : null])]);
    };
    /** a cell: the field of one parameter at one end, its label for assistive technology only, its hint on the header */
    const cell = (p: ParamDef, dv: string): HTMLElement => {
      const ap = base.concat('attrs', p.key);
      const other = devs.length === 2 ? devs[devs[0] === dv ? 1 : 0] : '';
      const extra = model && p.key === 'peer-as' && other ? peerAsSuggestions(model, other, doc.text(ap.concat(dv))) : undefined;
      const f = this.paramField(ap.concat(dv), { ...p, help: undefined }, def.id, `${dv}: `, `${dv} in ${id}`, extra);
      f.classList.add('ep-cell');
      return this.e('td', { 'data-end': dv }, [f]);
    };
    /** one value for all ends: a single cell across the row */
    const both = (p: ParamDef): HTMLElement => {
      const f = this.paramField(base.concat('attrs', p.key), { ...p, help: undefined }, def.id, 'All ends: ', `relation ${id}`);
      f.classList.add('ep-cell');
      return this.e('td', { colspan: String(Math.max(1, devs.length)), 'data-end': '*' }, [f]);
    };
    const scalar = (p: ParamDef): boolean => {
      const n = doc.get(base.concat('attrs', p.key));
      return !!n && n.kind === 'scalar';
    };
    const t = this.e('table', { class: 'ep-grid' + (byParam ? '' : ' by-device'), 'aria-label': `${def.label} parameters of ${id} per endpoint` });
    if (byParam) {
      t.appendChild(this.e('tr', {}, [this.e('td', {}), ...devs.map((dv) => this.e('th', { scope: 'col' }, [dv]))]));
      for (const p of params) t.appendChild(this.e('tr', { 'data-param': p.key }, [head(p), ...(scalar(p) ? [both(p)] : devs.map((dv) => cell(p, dv)))]));
    } else {
      t.appendChild(this.e('tr', {}, [this.e('td', {}), ...params.map(head)]));
      // (a value for all ends: one cell down the column)
      devs.forEach((dv, k) => {
        const cells: HTMLElement[] = [];
        for (const p of params) {
          if (!scalar(p)) cells.push(cell(p, dv));
          else if (k === 0) {
            const c = both(p);
            c.removeAttribute('colspan');
            c.setAttribute('rowspan', String(devs.length));
            cells.push(c);
          }
        }
        t.appendChild(this.e('tr', { 'data-end': dv }, [this.e('th', { scope: 'row' }, [dv]), ...cells]));
      });
    }
    return this.e('div', { class: 'ep-grid-wrap' }, [t]);
  }

  /**
   * A titled group of fields in the Edit tab (a card). The same look as the
   * sections of the Details tab, so both tabs read alike; every field keeps
   * its own label, help and messages.
   */
  private group(title: string, kids: Array<HTMLElement | null>, key: string, fold?: string): HTMLElement {
    const id = 'fg-' + key;
    if (fold === undefined) return this.e('section', { class: 'fgroup', 'data-group': key, 'aria-labelledby': id }, [this.e('h4', { class: 'fgroup-title', id }, [title]), ...kids]);
    // a folded section: its title and a one-line summary; it opens when opened before (remembered like a card),
    // when something in it has a problem, or when the selection is inside (markSelection)
    const ck = 'grp|' + key;
    const det = this.e('details', { class: 'fgroup fold', 'data-group': key, 'data-card': ck }, [
      this.e('summary', { class: 'fold-head' }, [this.e('h4', { class: 'fgroup-title', id }, [title]), fold ? this.e('span', { class: 'fold-sum' }, [fold]) : null]),
      ...kids,
    ]);
    if (this.open.has(ck) || det.querySelector('.field.invalid, .field-err, .field-warn, .hint-needed')) det.setAttribute('open', '');
    return det;
  }

  private ids(kind: EntityKind): string[] {
    return this.doc
      .entities(kind)
      .map((e) => e.id)
      .filter((x): x is string => !!x);
  }

  // ------------------------------------------------------- interface cards

  /**
   * The interfaces of a device in their two categories: physical and
   * logical. Cards are shown in alphabetical order of their ids; identical
   * ids keep their file order. Only the display is sorted: every card still
   * edits its own entry, and the lists in the file stay in the order they have.
   */
  private renderInterfaces(w: HTMLElement, devIndex: number, form: DeviceForm): void {
    const doc = this.doc;
    const entries = doc.interfaceEntries(devIndex);
    const sorted = (kind: IfaceEntry['kind']): IfaceEntry[] => sortedByName(entries.filter((e) => e.kind === kind), (e) => e.id || '');
    const notList = (key: string): HTMLElement | null => {
      const n = doc.get(['devices', devIndex, key]);
      return n && n.kind !== 'seq' && !(n.kind === 'scalar' && n.value === null) ? this.e('p', { class: 'field-err' }, [`"${key}" is not a list; fix it in the YAML tab.`]) : null;
    };

    const phys = sorted('interface');
    const dtype = doc.text(['devices', devIndex, 'type']) || '';
    const guest = isGuest({ type: dtype });
    // a guest has no ports: only while its file still lists some (an error to fix) is the section shown
    const is = this.e('section', { class: 'sub', 'data-list': 'interfaces' }, [
      this.e('div', { class: 'sub-head' }, [
        this.e('h4', {}, [`Physical interfaces (${phys.length})`]),
        this.e('span', { class: 'ctl row' }, [
          this.e('button', { type: 'button', class: 'mini', 'data-act': 'add-iface', 'data-index': String(devIndex), title: 'Add one physical interface' }, ['+ Interface']),
          this.e('button', { type: 'button', class: 'mini', 'data-act': 'add-range', 'data-index': String(devIndex), title: 'Add a numbered range of physical interfaces, e.g. ge 1/1 to ge 1/24' }, ['+ Port Range']),
          this.capsAt(devIndex).panelPorts ? this.e('button', { type: 'button', class: 'mini', 'data-act': 'add-panel-ports', 'data-index': String(devIndex), title: 'Add numbered ports, each with a front and a back that are joined' }, ['+ Panel ports…']) : null,
          form.ports.several ? this.e('button', { type: 'button', class: 'mini', 'data-command': 'edit.bulk-ports' }, ['Edit several ports…']) : null,
        ]),
      ]),
      phys.length ? null : this.e('p', { class: 'muted small' }, ['Ports: the only interfaces that can be cabled.']),
      notList('interfaces'),
    ]);
    const pf = this.portFilter(devIndex, phys);
    if (pf) is.appendChild(pf.bar);
    for (const e of phys) is.appendChild(this.ifaceCard(devIndex, e));
    if (pf) pf.apply(is);
    if (!guest || phys.length) w.appendChild(is);

    const logical = sorted('logical');
    const bad = notList('logical_interfaces');
    if (form.ports.logical === 'no' && !bad) return;
    const add = (type: string, label: string): HTMLElement => this.e('button', { type: 'button', class: 'mini', 'data-act': 'add-logical', 'data-index': String(devIndex), 'data-kind': type }, [label]);
    const ls = this.e('section', { class: 'sub', 'data-list': 'logical' }, [
      this.e('div', { class: 'sub-head' }, [
        this.e('h4', {}, [`Logical interfaces (${logical.length})`]),
        this.e(
          'span',
          { class: 'ctl row' },
          form.ports.logical !== 'yes' ? [] : isVm({ type: dtype })
            ? [add('vnic', '+ Virtual NIC'), add('virtual', '+ Virtual'), add('loopback', '+ Loopback'), add('tunnel', '+ Tunnel')]
            : isContainer({ type: dtype })
              ? [add('veth', '+ Network attachment'), add('loopback', '+ Loopback')]
              : [doc.get(['devices', devIndex, 'services', 'hypervisor']) ? add('vnic', '+ Host interface') : null, add('loopback', '+ Loopback'), add('virtual', '+ Virtual'), add('tunnel', '+ Tunnel')],
        ),
      ]),
      bad,
    ]);
    for (const e of logical) ls.appendChild(this.ifaceCard(devIndex, e));
    w.appendChild(ls);
  }

  // ------------------------------------------------------------ DNS names

  /** How an interface is shown in DNS-name selectors: its name (label), with the id it is stored as. */
  /** What the ports of a device can be filtered by: each port's words, its kinds (chips) and its VLANs. */
  private portFilter(devIndex: number, phys: IfaceEntry[]): { bar: HTMLElement; apply: (list: HTMLElement) => void } | null {
    const doc = this.doc;
    const dev = doc.text(['devices', devIndex, 'id']) || '';
    const fk = `ports|${dev}`;
    const flt = this.catFilters.get(fk);
    if (phys.length < FILTER_FROM && !(flt && flt.vlan !== undefined)) return null;
    const model = doc.result.model;
    const facts = new Map<string, { words: string; kinds: string[]; vlans: number[] }>();
    for (const e of phys) {
      const l = model && dev && e.id ? portL2(model, dev, e.id) : undefined;
      const kinds: string[] = [];
      if (l && (l.kind === 'access' || l.kind === 'trunk' || l.kind === 'routed')) kinds.push(l.kind);
      if (model && e.id && !model.links.some((x) => (x.a.device === dev && x.a.iface === e.id) || (x.b.device === dev && x.b.iface === e.id)) && !model.index.portInterconnect.has(`${dev}:${e.id}`)) kinds.push('unused');
      if (doc.issuesAt(e.path).length) kinds.push('problems');
      facts.set(J(e.path), { words: [e.id || '', doc.text(e.path.concat('label')) || '', doc.text(e.path.concat('description')) || '', ...this.listTexts(e.path.concat('ip')), l ? portBadgeText(l) : ''].join(' ').toLowerCase(), kinds, vlans: l ? l.vlans : [] });
    }
    const all = Array.from(facts.values());
    const chips = [['access', 'Access'], ['trunk', 'Trunk'], ['routed', 'Routed'], ['unused', 'Unused'], ['problems', 'With problems']].filter(([k]) => all.some((x) => x.kinds.indexOf(k) >= 0));
    return this.listFilter(fk, 'ports', 'Name, VLAN or address', chips as Array<[string, string]>, phys.length >= FILTER_FROM, (key, v) => {
      const x = facts.get(key);
      if (!x) return true;
      if (v.vlan !== undefined && x.vlans.indexOf(v.vlan) < 0) return false;
      if (v.kind && x.kinds.indexOf(v.kind) < 0) return false;
      return v.text.toLowerCase().split(/\s+/).every((t) => !t || x.words.indexOf(t) >= 0 || (/^\d+$/.test(t) && x.vlans.indexOf(Number(t)) >= 0));
    });
  }

  /**
   * A filter over the cards of one list (ports, static routes): a box, one chip per kind that matches something, and how
   * many are shown. It only hides cards (data-cf-hidden), never redraws the form, and never hides the selected one.
   */
  private listFilter(fk: string, what: string, hint: string, chips: Array<[string, string]>, box: boolean, match: (card: string, f: CatFilter) => boolean): { bar: HTMLElement; apply: (list: HTMLElement) => void } {
    const flt: CatFilter = this.catFilters.get(fk) || { text: '', kind: '' };
    if (flt.kind && !chips.some(([k]) => k === flt.kind)) flt.kind = '';
    const cid = `cf-${nextUid()}`;
    const count = this.e('span', { class: 'cf-count muted small', id: cid });
    const bar = this.e('div', { class: 'cat-filter', role: 'search', 'aria-label': `Filter the ${what}` });
    let list: HTMLElement | null = null;
    const run = (): void => {
      const on = !!(flt.text.trim() || flt.kind || flt.vlan !== undefined);
      if (on) this.catFilters.set(fk, flt);
      else this.catFilters.delete(fk);
      if (!list) return;
      const cards = Array.prototype.slice.call(list.querySelectorAll(':scope > details.card')) as HTMLElement[];
      const s = this.sel;
      const kept = s ? [s.iface, s.route].filter((x): x is Path => !!x).map(J) : [];
      let n = 0;
      for (const c of cards) {
        const key = c.getAttribute('data-card') as string;
        const show = !on || match(key, flt) || kept.indexOf(key) >= 0;
        if (show) n++;
        c.toggleAttribute('data-cf-hidden', !show);
      }
      count.textContent = on ? `${n} of ${cards.length} ${what}` : '';
      for (const b of Array.prototype.slice.call(bar.querySelectorAll('[data-cf-kind]')) as HTMLElement[]) b.setAttribute('aria-pressed', (b.getAttribute('data-cf-kind') || '') === flt.kind ? 'true' : 'false');
    };
    if (box) {
      const inp = this.e('input', { type: 'search', class: 'cf-text', placeholder: hint, 'aria-label': `Filter the ${what}: ${hint.toLowerCase()}`, 'aria-describedby': cid, autocomplete: 'off', spellcheck: 'false' }) as HTMLInputElement;
      inp.value = flt.text;
      inp.addEventListener('input', () => {
        flt.text = inp.value;
        run();
      });
      inp.addEventListener('keydown', (ev) => {
        if (ev.key !== 'Escape' || !inp.value) return;
        ev.preventDefault();
        ev.stopPropagation();
        inp.value = '';
        flt.text = '';
        run();
      });
      bar.appendChild(inp);
      if (chips.length)
        bar.appendChild(this.e('span', { class: 'cf-chips', role: 'group', 'aria-label': `Kind of ${what}` }, [['', 'All'] as [string, string], ...chips].map(([k, label]) => {
          const b = this.e('button', { type: 'button', class: 'cf-chip', 'data-cf-kind': k, 'aria-pressed': 'false' }, [label]);
          b.addEventListener('click', () => {
            flt.kind = flt.kind === k ? '' : k;
            run();
          });
          return b;
        })));
    }
    if (flt.vlan !== undefined) {
      const v = this.e('button', { type: 'button', class: 'cf-chip cf-vlan', 'aria-label': `Only VLAN ${flt.vlan}: show every port again`, title: 'Show every port again' }, [`VLAN ${flt.vlan} `, this.e('span', { 'aria-hidden': 'true' }, ['×'])]);
      v.addEventListener('click', () => {
        delete flt.vlan;
        v.remove();
        run();
      });
      bar.appendChild(v);
    }
    bar.appendChild(count);
    return { bar, apply: (l) => { list = l; run(); } };
  }

  private ifaceName(devIndex: number, id: string): string {
    const e = this.doc.interfaceEntries(devIndex).find((x) => x.id === id);
    const label = e ? this.doc.text(e.path.concat('label')) : undefined;
    return label && label !== id ? `${label} (${id})` : id;
  }

  /** Manually configured addresses of an interface of a device, as written. */
  private ifaceAddrs(devIndex: number, id: string): string[] {
    const e = this.doc.interfaceEntries(devIndex).find((x) => x.id === id);
    return e ? this.listTexts(e.path.concat('ip')) : [];
  }

  /** The note for interfaces with several addresses: the name belongs to the interface, not to one address. */
  private multiAddrNote(devIndex: number, ids: string[]): HTMLElement | null {
    const multi = ids.filter((id) => this.ifaceAddrs(devIndex, id).length > 1);
    if (!multi.length) return null;
    return this.e('div', { class: 'help dns-multi', 'data-dns-multi': multi.join(',') }, [
      `${multi.map((id) => `${id} has ${this.ifaceAddrs(devIndex, id).length} addresses`).join('; ')}: the name belongs to the interface, not to one address.`,
    ]);
  }

  /**
   * The DNS names of a device, after its interfaces. Each name is entered
   * once and associated with one or more interfaces of the device (stored by
   * interface id). Interfaces with DHCP on can't be selected. Only the
   * association is stored: no DNS record is created or derived.
   */
  private dnsSection(devIndex: number): HTMLElement {
    const doc = this.doc;
    const entries = sortedByName(doc.dnsEntries(devIndex), (e) => e.name || '');
    const listPath: Path = ['devices', devIndex, 'dns_names'];
    const n = doc.get(listPath);
    const sec = this.e('section', { class: 'sub', 'data-list': 'dns-names' }, [
      this.e('div', { class: 'sub-head' }, [
        this.e('h4', {}, [`DNS names (${entries.length})`]),
        this.e('span', { class: 'ctl row' }, [this.e('button', { type: 'button', class: 'mini', 'data-act': 'add-dns', 'data-index': String(devIndex), title: 'Add a DNS name and associate it with interfaces of this device' }, ['+ DNS name'])]),
      ]),
      entries.length ? null : this.e('p', { class: 'muted small' }, ['No names.']),
      n && n.kind !== 'seq' && !(n.kind === 'scalar' && n.value === null) ? this.e('p', { class: 'field-err' }, ['"dns_names" is not a list; fix it in the YAML tab.']) : null,
    ]);
    const eligible = sortedByName(doc.dnsEligible(devIndex), (e) => e.id as string).map((e) => e.id as string);
    for (const e of entries) {
      const k = e.path[3] as number;
      const iss = doc.issuesAt(e.path);
      const box = this.e('div', { class: 'dns-entry' + (iss.some((i) => i.severity === 'error') ? ' invalid' : ''), 'data-dns': e.name || '' });
      const node = doc.get(e.path);
      if (!node || node.kind !== 'map') {
        box.appendChild(this.e('div', { class: 'field-err' }, ['This entry is not a mapping with "name:" and "interfaces:"; fix it in the YAML tab or delete it.']));
        box.appendChild(this.e('button', { type: 'button', class: 'mini danger', 'data-act': 'del-dns', 'data-index': String(devIndex), 'data-k': String(k) }, ['Delete']));
        sec.appendChild(box);
        continue;
      }
      const nameInput = this.input(e.path.concat('name'), 'text', e.name || '', { 'data-o': 'dnsName', placeholder: 'www.example.com', 'aria-label': 'DNS name' });
      box.appendChild(
        this.e('div', { class: 'list-row dns-name-row' }, [
          nameInput,
          this.e('button', { type: 'button', class: 'mini danger', 'data-act': 'del-dns', 'data-index': String(devIndex), 'data-k': String(k), title: `Delete the DNS name ${e.name || ''}` }, ['×']),
        ]),
      );
      for (const is of doc.issuesAt(e.path.concat('name'))) box.appendChild(this.issueMsg(is));
      const ip = e.path.concat('interfaces');
      const ifn = doc.get(ip);
      const chips = this.e('div', { class: 'vlan-chips dns-ifaces' });
      e.interfaces.forEach((id, j) => {
        const at = ifn && ifn.kind === 'seq' ? ip.concat(j) : ip;
        const last = e.interfaces.length === 1;
        chips.appendChild(
          this.e('span', { class: 'ref-chip' + (eligible.indexOf(id) < 0 ? ' invalid' : ''), 'data-dns-iface': id }, [
            this.ifaceName(devIndex, id),
            last
              ? null
              : this.e('button', { type: 'button', class: 'mini', 'data-act': 'del-item', 'data-p': J(at), title: `Remove the association with ${id}` }, ['×']),
          ]),
        );
      });
      box.appendChild(chips);
      const pick = this.e('select', { 'data-p': J(ip), 'data-t': 'dns-iface-append', 'aria-label': `Associate ${e.name || 'this name'} with another interface` }) as HTMLSelectElement;
      const more = eligible.filter((id) => e.interfaces.indexOf(id) < 0);
      pick.appendChild(this.e('option', { value: '' }, [more.length ? '+ associate an interface…' : '(no other interface with manual addressing)']));
      for (const id of more) pick.appendChild(this.e('option', { value: id }, [this.ifaceName(devIndex, id)]));
      box.appendChild(pick);
      for (const is of doc.issuesAt(ip)) box.appendChild(this.issueMsg(is));
      const note = this.multiAddrNote(devIndex, e.interfaces);
      if (note) box.appendChild(note);
      sec.appendChild(box);
    }
    if (entries.length) {
      sec.appendChild(
        this.e('p', { class: 'muted small' }, ['Tied to whole interfaces; a DNS server’s zone that holds it answers it.']),
      );
    }
    return sec;
  }

  /**
   * "+ DNS name": ask for the name and the interfaces it belongs to, and
   * create the entry only when both are valid. Cancel changes nothing.
   */
  private async addDnsName(devIndex: number): Promise<void> {
    const doc = this.doc;
    const nameIn = this.e('input', { type: 'text', id: 'dns-name', spellcheck: 'false', autocomplete: 'off', placeholder: 'www.example.com' }) as HTMLInputElement;
    const eligible = sortedByName(doc.dnsEligible(devIndex), (e) => e.id as string).map((e) => e.id as string);
    const dhcp = sortedByName(doc.interfaceEntries(devIndex).filter((e) => !!e.id && doc.runtimeIpv4(e.path)), (e) => e.id as string).map((e) => e.id as string);
    const boxes = eligible.map((id) => this.e('input', { type: 'checkbox', value: id }) as HTMLInputElement);
    const list = this.e('div', { id: 'dns-ifaces', class: 'dns-pick' }, eligible.length ? eligible.map((id, k) => this.e('label', { class: 'dns-pick-row' }, [boxes[k], ' ' + this.ifaceName(devIndex, id)])) : [this.e('span', { class: 'muted' }, ['This device has no interface with manual addressing.'])]);
    const preview = this.e('div', { id: 'dns-preview', class: 'range-preview', role: 'status', 'aria-live': 'polite' });
    let create: HTMLButtonElement | null = null;
    const chosen = (): string[] => boxes.filter((b) => b.checked).map((b) => b.value);
    const refresh = (): void => {
      while (preview.firstChild) preview.removeChild(preview.firstChild);
      const err = doc.dnsNameError(devIndex, nameIn.value.trim(), chosen());
      const untouched = !nameIn.value.trim() && !chosen().length;
      preview.setAttribute('data-state', err ? (untouched ? 'empty' : 'error') : 'ok');
      if (err) preview.appendChild(this.e('div', { class: untouched ? 'muted' : 'field-err' }, [untouched ? 'Enter the name once and select every interface it belongs to.' : err]));
      else preview.appendChild(this.e('div', {}, [`“${nameIn.value.trim()}” will be associated with ${chosen().map((id) => this.ifaceName(devIndex, id)).join(', ')}.`]));
      const note = this.multiAddrNote(devIndex, chosen());
      if (note) preview.appendChild(note);
      if (create) create.disabled = !!err;
    };
    const answer = await this.host.dialog({
      help: 'services', title: 'Add a DNS name',
      body: [
        this.e('div', { class: 'range-form' }, [this.e('label', { class: 'dl-label' }, ['Name ', nameIn])]),
        this.e('div', { class: 'dl-label' }, ['Interfaces']),
        list,
        dhcp.length ? this.e('p', { class: 'muted small', 'data-dns-excluded': dhcp.join(',') }, [`Not offered because DHCP is on: ${dhcp.join(', ')}.`]) : null,
        preview,
        this.e('p', { class: 'muted small' }, ['A DNS server’s zone that holds it answers it. Undo with Ctrl+Z.']),
      ].filter((x): x is HTMLElement => !!x),
      buttons: [
        { label: 'Cancel', value: 'cancel' },
        { label: 'Add DNS name', value: 'create', kind: 'primary' },
      ],
      ready: (dialog) => {
        create = dialog.querySelector('[data-value="create"]') as HTMLButtonElement | null;
        nameIn.addEventListener('input', refresh);
        for (const b of boxes) b.addEventListener('change', refresh);
        nameIn.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && create && !create.disabled) {
            e.preventDefault();
            create.click();
          }
        });
        refresh();
      },
    });
    if (answer !== 'create') return;
    const name = nameIn.value.trim();
    const k = doc.addDnsName(devIndex, name, chosen());
    if (k < 0) {
      this.host.toast(doc.dnsNameError(devIndex, name, chosen()) || 'The DNS name was not added.');
      return;
    }
    this.didCreate(['devices', devIndex, 'dns_names', k], `DNS name “${name}” added to ${this.devName(devIndex)}.`, this.d.querySelector('[data-act="add-dns"]'));
  }

  /**
   * The DHCP switch of an interface. Turning it on removes the manual
   * addresses and the DNS-name associations of the interface, so when there
   * are any, it asks first and lists them; Cancel changes nothing.
   */
  private async toggleDhcp(p: Path, method: 'dhcp' | 'pppoe' = 'dhcp'): Promise<void> {
    const doc = this.doc;
    const name = method === 'dhcp' ? 'DHCP' : 'PPPoE';
    const on = !(method === 'dhcp' ? doc.dhcpOn(p) : doc.pppoeOn(p));
    const ifid = doc.text(p.concat('id')) || scalarText(doc.get(p) as DocNode) || '?';
    if (on) {
      const imp = doc.dhcpImpact(p);
      if (imp.addresses.length || imp.dns.length) {
        const body: Array<Node | string> = [];
        if (imp.addresses.length) {
          body.push(this.e('p', {}, [`An interface that obtains its address by ${name} has no manually configured addresses. ${imp.addresses.length === 1 ? 'This address is' : `These ${imp.addresses.length} addresses are`} deleted:`]));
          body.push(this.e('ul', { class: 'dhcp-loss', 'data-loss': 'addresses' }, imp.addresses.map((a) => this.e('li', { class: 'ro' }, [a]))));
        }
        if (imp.dns.length) {
          body.push(this.e('p', {}, ['A DNS name can only be associated with an interface whose addresses are configured. These associations are removed:']));
          body.push(
            this.e(
              'ul',
              { class: 'dhcp-loss', 'data-loss': 'dns' },
              imp.dns.map((x) => this.e('li', {}, [this.e('span', { class: 'ro' }, [x.name]), x.removed ? ' — it has no other interface, so the name is deleted too' : ''])),
            ),
          );
        }
        body.push(this.e('p', { class: 'muted small' }, [`Turning ${name} off later does not bring them back. You can undo this with Ctrl+Z.`]));
        const a = await this.host.dialog({
          help: 'services', title: `Turn ${name} on for “${ifid}”?`,
          body,
          buttons: [
            { label: 'Cancel', value: 'cancel' },
            { label: `Delete and turn ${name} on`, value: 'dhcp', kind: 'danger' },
          ],
        });
        if (a !== 'dhcp') return;
      }
    }
    doc.setIpv4Method(p, method, on);
    this.host.changed(on ? `${name} on for ${ifid}: it has no manually configured addresses.` : `${name} off for ${ifid}: addresses can be entered again.`);
  }

  /**
   * "+ Port Range": ask for the first and the last port name, show what
   * would be created while typing, and create the ports only when the whole
   * range is valid. Cancel, or an invalid range, changes nothing.
   */
  private async addPanelPorts(devIndex: number): Promise<void> {
    const doc = this.doc;
    const outlet = doc.text(['devices', devIndex, 'kind']) === 'wall_outlet';
    const count = this.e('input', { type: 'number', id: 'panel-count', min: '1', max: '256', step: '1', value: outlet ? '2' : '24' }) as HTMLInputElement;
    const preview = this.e('div', { id: 'panel-preview', class: 'range-preview', role: 'status', 'aria-live': 'polite' });
    let create: HTMLButtonElement | null = null;
    const refresh = (): void => {
      const plan = doc.planPanelPorts(devIndex, count.value.trim() ? Number(count.value) : NaN);
      preview.setAttribute('data-state', plan.ok ? 'ok' : 'error');
      preview.textContent = plan.ok ? `Creates front-${plan.first} to front-${plan.last} and back-${plan.first} to back-${plan.last}, each front joined to its back.` : plan.error;
      if (create) create.disabled = !plan.ok;
    };
    const answer = await this.host.dialog({
      help: 'edit', title: 'Add panel ports',
      body: [this.e('div', { class: 'range-form' }, [this.e('label', { class: 'dl-label' }, ['Number of ports ', count])]), preview, this.e('p', { class: 'muted small' }, ['Cable the front to the equipment and the back to the fixed cabling. You can undo this with Ctrl+Z.'])],
      buttons: [{ label: 'Cancel', value: 'cancel' }, { label: 'Create ports', value: 'create', kind: 'primary' }],
      ready: (dialog) => {
        create = dialog.querySelector('[data-value="create"]') as HTMLButtonElement | null;
        count.addEventListener('input', refresh);
        count.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && create && !create.disabled) {
            e.preventDefault();
            create.click();
          }
        });
        refresh();
      },
      focus: '#panel-count',
    });
    if (answer !== 'create') return;
    const done = doc.addPanelPorts(devIndex, Number(count.value));
    if (done.ok) this.host.changed(`Ports ${done.first} to ${done.last} added to ${this.devName(devIndex)}: each front is joined to its back.`);
  }

  private async addPortRange(devIndex: number): Promise<void> {
    const doc = this.doc;
    const from = this.e('input', { type: 'text', id: 'range-from', spellcheck: 'false', autocomplete: 'off', placeholder: 'ge 1/1' }) as HTMLInputElement;
    const to = this.e('input', { type: 'text', id: 'range-to', spellcheck: 'false', autocomplete: 'off', placeholder: 'ge 1/24' }) as HTMLInputElement;
    const preview = this.e('div', { id: 'range-preview', class: 'range-preview', role: 'status', 'aria-live': 'polite' });
    let create: HTMLButtonElement | null = null;
    const refresh = (): void => {
      while (preview.firstChild) preview.removeChild(preview.firstChild);
      const untouched = !from.value.trim() && !to.value.trim();
      const plan = doc.planPortRange(devIndex, from.value, to.value);
      preview.setAttribute('data-state', plan.ok ? 'ok' : untouched ? 'empty' : 'error');
      if (plan.ok) {
        const ports = plan.ports;
        preview.appendChild(this.e('div', { class: 'range-count' }, [`${ports.length} physical interfaces will be created:`]));
        preview.appendChild(this.e('div', { class: 'range-list ro' }, [ports.map((p) => p.name).join(', ')]));
        if (ports.some((p) => p.id !== p.name)) {
          preview.appendChild(this.e('div', { class: 'help' }, [`An interface id cannot contain spaces: the ids are ${ports[0].id} … ${ports[ports.length - 1].id}, and the names as typed become the labels.`]));
        }
      } else {
        preview.appendChild(this.e('div', { class: untouched ? 'muted' : 'field-err' }, [untouched ? 'The last number of each name is the port number; everything before it must be the same.' : plan.error]));
      }
      if (create) {
        create.disabled = !plan.ok;
        create.textContent = plan.ok ? `Create ${plan.ports.length} ports` : 'Create ports';
      }
    };
    const answer = await this.host.dialog({
      help: 'edit', title: 'Add a range of physical interfaces',
      body: [
        this.e('div', { class: 'range-form' }, [
          this.e('label', { class: 'dl-label' }, ['From ', from]),
          this.e('label', { class: 'dl-label' }, ['To ', to]),
        ]),
        preview,
        this.e('p', { class: 'muted small' }, ['Only the interfaces are created: no addresses, VLANs or links. You can undo this with Ctrl+Z.']),
      ],
      buttons: [
        { label: 'Cancel', value: 'cancel' },
        { label: 'Create ports', value: 'create', kind: 'primary' },
      ],
      ready: (dialog) => {
        create = dialog.querySelector('[data-value="create"]') as HTMLButtonElement | null;
        for (const input of [from, to]) {
          input.addEventListener('input', refresh);
          input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && create && !create.disabled) {
              e.preventDefault();
              create.click();
            }
          });
        }
        refresh();
      },
    });
    if (answer !== 'create') return;
    // checked again at the moment of creating: all ports, or none
    const before = doc.interfaceEntries(devIndex).filter((e) => e.path[2] === 'interfaces').length;
    const done = doc.addPortRange(devIndex, from.value, to.value);
    if (!done.ok) {
      this.host.toast(done.error);
      return;
    }
    // the first new port is the one to fill in
    const first: Path = ['devices', devIndex, 'interfaces', before];
    this.didCreate(first, `${done.ports.length} ports added to ${this.devName(devIndex)} (${done.ports[0].name} … ${done.ports[done.ports.length - 1].name}).`, this.d.querySelector('[data-act="add-range"]'), { sel: { kind: 'device', index: devIndex, iface: first } });
  }

  /** A model was opened: every device's Simulation section starts collapsed again. */
  foldSimSections(): void {
    for (const k of Array.from(this.open)) if (k.indexOf('sim-section|') === 0) this.open.delete(k);
  }

  /** Forget everything that belonged to the model that was open: selection, open cards, filter, folded sections, YAML draft. */
  reset(): void {
    this.sel = null;
    this.undoBack.clear();
    this.created = null;
    this.fresh = null;
    this.draft = null;
    this.open.clear();
    this.filter = '';
    this.filterOpen = false;
    this.collapsed = new Set<EntityKind>(['link', 'protocol']);
    this.sourceDraft = null;
    this.sourceError = null;
  }

  /** The kind of an interface entry: physical by its list, else the type written on it (virtual while it has none). */
  private entryKind(e: IfaceEntry): InterfaceKind {
    if (e.kind === 'interface') return 'physical';
    return (LOGICAL_IFACE_TYPES as readonly string[]).indexOf(e.type || '') >= 0 ? (e.type as InterfaceKind) : 'virtual';
  }

  private ifaceCard(devIndex: number, entry: IfaceEntry): HTMLElement {
    const doc = this.doc;
    const p = entry.path;
    const o = entry.kind;
    const kind = this.entryKind(entry);
    const loop = kind === 'loopback';
    const id = entry.id;
    const iss = doc.issuesAt(p);
    const errs = iss.filter((i) => i.severity === 'error').length;
    const addrs = this.listTexts(p.concat('ip'));
    const dhcp = doc.runtimeIpv4(p);
    const kit = this.kitOf(devIndex);
    const called = FORM_MODULES.map((m) => (m.portKind ? m.portKind(kit, entry) : null)).find((x) => !!x);
    const summary = [id || '(no id)', called ? called : o === 'logical' && !entry.type ? '(no type)' : o === 'interface' && doc.text(p.concat('stack')) === 'opaque' ? 'Opaque port' : interfaceKindLabel(kind), doc.text(p.concat('label')), dhcp && !addrs.length ? 'DHCP' : addrs.slice(0, 2).join(', ') + (addrs.length > 2 ? ' …' : '')].filter((x) => !!x).join(' · ');
    const card = this.e('details', { class: 'card' + (errs ? ' has-err' : ''), 'data-card': J(p), 'data-iface': id || '', 'data-kind': kind });
    const selected = !!this.sel && !!this.sel.iface && J(this.sel.iface) === J(p);
    if (this.open.has(J(p)) || selected) card.setAttribute('open', '');
    card.appendChild(
      this.e('summary', {}, [
        this.e('span', { class: 'card-title' }, [summary]),
        o === 'interface' || doc.get(p.concat('members')) ? this.modeBadge(this.cardL2(devIndex, p)) : null,
        iss.length ? this.badge(errs, iss.length - errs) : null,
        this.e('button', { type: 'button', class: 'mini danger', 'data-act': 'del-iface', 'data-p': J(p), title: 'Delete this interface', 'aria-label': `Delete interface ${id || '(no id)'}` }, ['×']),
      ]),
    );
    card.appendChild(this.ifIdField(p, loop ? 'lo0' : kind === 'tunnel' ? 'tun0' : kind === 'virtual' ? 'Vlan10, bond0' : 'ge-0/0/1'));
    // an opaque port: its stack (to make it a network port again), label, interconnect and description only
    if (o === 'interface' && doc.text(p.concat('stack')) === 'opaque') {
      card.appendChild(this.field('Port stack', this.labelledSelect(p.concat('stack'), 'interface', [['opaque', 'Opaque: no network stack (USB, serial, a bus or backplane)']], 'Network (Ethernet, IP)'), p.concat('stack'), 'An opaque port has no addresses, VLANs or MAC: it connects only through an interconnect.'));
      card.appendChild(signalRoleField(kit, p));
      card.appendChild(this.textField(p.concat('label'), 'Label', o));
      card.appendChild(this.sideField(devIndex, p, id || '', false));
      const model = doc.result.model;
      const devName = doc.text(['devices', devIndex, 'id']) || '';
      const on = model && id ? model.index.portInterconnect.get(`${devName}:${id}`) : undefined;
      card.appendChild(this.e('p', { class: 'help' }, [on ? `Attached to the interconnect ${on}.` : 'On no interconnect yet: add it to an interconnect’s endpoints (Interconnects in the Objects list).']));
      card.appendChild(this.textField(p.concat('description'), 'Description', o, 'textarea'));
      card.appendChild(this.attrsField(p.concat('attrs'), 'Attributes (attrs)', o));
      return card;
    }
    card.appendChild(this.ifTypeField(p, entry));
    // a guest's virtual NIC and a container's network attachment: what they are attached to, right after what they are
    if (kind === 'vnic') for (const f of this.vnicFields(devIndex, p, id || '')) card.appendChild(f);
    if (kind === 'veth') for (const f of this.vethFields(devIndex, p, id || '')) card.appendChild(f);
    // a Layer 2 switch's port has no IP: addresses, VRF and IPv6 only while its file has them (with their error)
    const caps = this.capsAt(devIndex);
    const plain = doc.switchKind(devIndex) === 'unmanaged';
    // (its out-of-band port, named in `management`, is no switch port: an address and a VRF, no VLANs)
    const l2switch = !plain && caps.switchFeatures && !caps.l3Forward;
    const oob = l2switch && o === 'interface' && !!id && this.listTexts(['devices', devIndex, 'management']).indexOf(id) >= 0;
    const l2port = o === 'interface' && (plain || l2switch) && !oob;
    const written = (...keys: string[]): boolean => keys.some((k) => doc.get(p.concat(k)) !== undefined || doc.issuesAt(p.concat(k)).length > 0);
    // (the modules of the device types leave out what a port of theirs has no use for: ui/form-kit.ts)
    const without = new Set<PortField>(l2port ? ['ip', 'ipv6', 'ra', 'vrf'] : oob ? ['vlans', 'ra', 'dhcp_relay'] : []);
    for (const m of FORM_MODULES) if (m.hidePortFields) for (const k of m.hidePortFields(kit, entry)) without.add(k);
    const has = (k: PortField, ...keys: string[]): boolean => !without.has(k) || written(k, ...keys);
    const withIp = has('ip', 'ipv4');
    if (l2switch && o === 'interface' && id) card.appendChild(this.outOfBandField(devIndex, id, oob));
    // the essentials first (FORM-9): its addresses (and the next free one), its VLANs, its label, what they make of it
    if (withIp) card.appendChild(this.addressField(p, loop, o, !without.has('dhcp')));
    if (withIp && (doc.pppoeOn(p) || doc.get(p.concat('pppoe')))) this.pppoeFields(p).forEach((f) => card.appendChild(f));
    if (withIp && !loop && !dhcp && id) {
      const nf = this.nextFreeField(devIndex, p, id);
      if (nf) card.appendChild(nf);
    }
    // a port's (or an aggregate's) VLANs
    const isLagCard = o === 'logical' && !!doc.get(p.concat('members'));
    if ((o === 'interface' && !plain && has('vlans')) || isLagCard || doc.get(p.concat('vlans')) || doc.get(p.concat('native')) || doc.get(p.concat('routed'))) card.appendChild(this.portVlanField(devIndex, p, entry));
    card.appendChild(this.textField(p.concat('label'), loop ? 'Name' : 'Label', o, 'text', undefined, loop ? 'Descriptive name, e.g. “Router ID” or “BGP source”.' : undefined));
    if (withIp) card.appendChild(this.ifaceDerivedField(devIndex, p));
    if (o === 'logical') {
      // Each association belongs to one type. A field of another type is only shown while the file still has it, so it can be removed.
      const has = (k: string): boolean => !!doc.get(p.concat(k));
      // A virtual interface is not assumed to be a bond or a VLAN interface: once it is one of them, only
      // that association is shown; while it is neither, both are offered.
      const vlans = this.cardVlans(devIndex, p);
      if (has('members') || (kind === 'virtual' && !has('vlan') && !vlans.length)) card.appendChild(this.membersPortsField(devIndex, p));
      if (has('min_links') || has('members')) card.appendChild(this.intField(p.concat('min_links'), 'Minimum links', o, 'How many member links must be up for the aggregate to be up.'));
      if (has('vlan') || (kind === 'virtual' && (!has('members') || vlans.length > 0))) {
        const model = doc.result.model;
        const cur = Number(doc.text(p.concat('vlan')));
        card.appendChild(this.withHelpers(this.intField(p.concat('vlan'), `VLAN ID (${VLAN_MIN}–${VLAN_MAX})`, o, 'VLAN interfaces only. Empty: taken from the network of an address above.'), p.concat('vlan'), 'int', model ? vlanSuggestions(model, cur) : [], 'VLAN ID', `${doc.text(['devices', devIndex, 'id']) || ''} ${id || ''}`.trim()));
      }
      // the VTEP of a VXLAN fabric: a virtual interface that is nothing else; and a gateway every leaf answers for
      const sw = this.capsAt(devIndex);
      if (has('vtep_source') || (kind === 'virtual' && sw.switchFeatures && sw.l3Forward && !has('vlan') && !has('members') && !vlans.length && !addrs.length)) {
        const loops = doc.interfaceEntries(devIndex).filter((e) => e.type === 'loopback' && !!e.id).map((e) => e.id as string);
        card.appendChild(this.field('VTEP source', this.selectEl(p.concat('vtep_source'), 'text', o, loops, doc.text(p.concat('vtep_source')) || '', 'Not a VTEP'), p.concat('vtep_source'), 'A loopback makes this the VTEP: VXLAN leaves from its address.'));
      }
      if (has('anycast') || (kind === 'virtual' && (has('vlan') || this.isVlanIface(devIndex, id)) && addrs.length > 0 && sw.l3Forward && this.fabric()))
        card.appendChild(this.field('Anycast gateway', this.selectEl(p.concat('anycast'), 'yesno', o, ['true', 'false'], doc.text(p.concat('anycast')) || '', '(not stated)'), p.concat('anycast'), 'The same address on every leaf, on purpose. Give the device an anycast MAC too.'));
      if (kind === 'virtual' && vlans.length && !has('members')) card.appendChild(this.bridgePortsField(devIndex, p));
      if (kind === 'tunnel' || has('source')) {
        const others = sortedByName(doc.interfaceEntries(devIndex).filter((e) => !!e.id && e.id !== id), (e) => e.id as string).map((e) => e.id as string);
        card.appendChild(this.textField(p.concat('source'), 'Tunnel source', o, 'text', others, 'An interface of this device (e.g. a loopback) or an IP address.', 'Interface or address'));
      }
      if (kind === 'tunnel' || has('destination')) {
        card.appendChild(this.textField(p.concat('destination'), 'Tunnel destination', o, 'text', this.deviceIds().filter((x) => x !== doc.text(['devices', devIndex, 'id'])), 'An IP address, a device, or device:interface.', 'Address, device or device:interface'));
      }
      if (kind === 'tunnel' || has('tunnel_mode')) card.appendChild(this.tunnelModeField(devIndex, p, id || '', o));
    }
    // its groups of the device's services (a VRRP group …)
    for (const sc of this.ifaceServiceCards(devIndex, p, id || '')) card.appendChild(sc);
    // the rest folded under More, which says how many of them are written; it opens with a problem inside or the selection
    const devName = doc.text(['devices', devIndex, 'id']) || '';
    const owner = `${devName} ${id || ''}`.trim();
    const mk = J(p.concat('#more'));
    const more = this.e('details', { class: 'adv-section iface-more', 'data-card': mk });
    const moreKids: HTMLElement[] = [];
    if (o === 'interface' && !isGuest({ type: doc.text(['devices', devIndex, 'type']) || '' }))
      moreKids.push(this.field('Port stack', this.labelledSelect(p.concat('stack'), 'interface', [['opaque', 'Opaque: no network stack (USB, serial, a bus or backplane)']], 'Network (Ethernet, IP)'), p.concat('stack'), 'An opaque port has no addresses, VLANs or MAC: it connects only through an interconnect.'));
    // how it gets its IPv6 addresses, and a router's advertisements on it
    if (o === 'interface' || doc.get(p.concat('side'))) moreKids.push(this.sideField(devIndex, p, id || '', false));
    moreKids.push(this.sideField(devIndex, p, id || '', true));
    if (!loop && kind !== 'tunnel' && has('ipv6')) moreKids.push(this.ipv6Field(p, o));
    const raCard = has('ra', 'ipv6_ra') ? this.raCard(devIndex, p, o, id || '') : null;
    if (raCard) moreKids.push(raCard);
    if (!plain || written('admin_state')) moreKids.push(this.enumField(p.concat('admin_state'), 'Admin state', o, ['up', 'down'], '(not stated)'));
    if (has('vrf')) moreKids.push(this.vrfField(p.concat('vrf'), owner, 'The VRF this interface is assigned to, if any.'));
    const model = doc.result.model;
    const live = model && devName && id ? model.index.interfaces.get(devName + ':' + id) : undefined;
    if ((!loop && has('mtu')) || doc.get(p.concat('mtu'))) {
      moreKids.push(this.withHelpers(this.intField(p.concat('mtu'), 'MTU (bytes)', o, 'Empty: not modelled (no MTU is assumed).'), p.concat('mtu'), 'int', model && live ? mtuSuggestions(model, live) : [], 'MTU', owner));
    }
    if ((!loop && has('mac')) || doc.get(p.concat('mac'))) moreKids.push(this.macField(p, owner, o, this.platformOuiOf(devIndex, kind)));
    // a routed interface with an address: its DHCP relay (helper addresses)
    const routes = this.capsAt(devIndex).l3Forward;
    if ((routes && addrs.length && has('dhcp_relay')) || doc.get(p.concat('dhcp_relay'))) {
      const rf = this.listField(p.concat('dhcp_relay'), 'DHCP relay (helper addresses)', o, '10.0.0.10', 'Forwards its subnet’s DHCP broadcasts to these servers (unicast, its address as giaddr).');
      const srvs = this.serviceAddrs('dhcp');
      moreKids.push(this.withHelpers(rf, p.concat('dhcp_relay'), 'text', srvs.map((x) => ({ value: x.a, label: `${x.a} (${x.d})`, title: `The DHCP server ${x.d}` })), 'DHCP relay', owner));
    }
    if ((addrs.length || dhcp) || doc.get(p.concat('tcp_mss'))) moreKids.push(this.textField(p.concat('tcp_mss'), 'TCP MSS clamp (bytes)', o, 'text', ['pmtu'], 'Lowers the segment size TCP connections agree on; pmtu: from the path’s MTU.', '1360 or pmtu'));
    // a switch's access port: the VLAN its phone tags
    if ((caps.switchFeatures && !plain && !oob && o === 'interface' && (this.cardL2(devIndex, p) || { kind: '' }).kind === 'access') || doc.get(p.concat('voice_vlan')))
      moreKids.push(this.intField(p.concat('voice_vlan'), 'Voice VLAN', o, 'A phone on this port tags its traffic with it; the VLAN above stays untagged.'));
    // the cable powers the device: a port of its own, on a device that takes its power so
    const poeDev = model && devName ? model.index.devices.get(devName) : undefined;
    if ((o === 'interface' && !plain && !!poeDev && mayBePoePowered(poeDev)) || doc.get(p.concat('poe_powered')))
      moreKids.push(this.field('Powered over Ethernet', this.selectEl(p.concat('poe_powered'), 'yesno', o, ['true', 'false'], doc.text(p.concat('poe_powered')) || '', '(not stated)'), p.concat('poe_powered'), 'This device gets power from the cable: it goes off with the switch there.'));
    if (isLagCard || doc.get(p.concat('lacp'))) moreKids.push(this.field('Aggregation protocol', this.labelledSelect(p.concat('lacp'), o, [['static', 'None: a static aggregate']], 'As its LACP relation says'), p.concat('lacp'), 'Static: its members are bundled without LACP, on both ends.'));
    const MORE_KEYS = ['stack', 'side', 'logical_side', 'ipv6', 'ra', 'vrf', 'admin_state', 'mtu', 'mac', 'dhcp_relay', 'tcp_mss', 'voice_vlan', 'poe_powered', 'lacp'];
    const set = MORE_KEYS.filter((k) => doc.get(p.concat(k)) !== undefined).length;
    const names = moreKids.map((f) => ((f.querySelector(':scope > label') || { textContent: '' }).textContent || '').replace(/ \(.*$/, '').trim()).filter((x) => !!x);
    more.appendChild(this.e('summary', {}, [`More${set ? ` (${set} set)` : ''}`, this.e('span', { class: 'muted small' }, [` · ${names.slice(0, 4).join(', ')}${names.length > 4 ? ' …' : ''}`])]));
    for (const f of moreKids) more.appendChild(f);
    if (this.open.has(mk) || more.querySelector('.field.invalid, .field-err, .field-warn')) more.setAttribute('open', '');
    card.appendChild(more);
    card.appendChild(this.textField(p.concat('description'), 'Description', o, 'textarea'));
    if (id) {
      const dev = doc.text(['devices', devIndex, 'id']);
      const refs = dev ? doc.references('device', dev, id) : [];
      if (refs.length) {
        const names: string[] = [];
        for (const r of refs) {
          // a logical interface (member port, tunnel source or destination) is named as device:interface
          const sk = kindOfSection(String(r[0]));
          const name = r[0] === 'devices' && r[2] === 'dns_names' ? `DNS name ${doc.text(r.slice(0, 4).concat('name')) || '?'}` : r[0] === 'devices' ? `${doc.text([r[0], r[1], 'id']) || '?'}:${doc.text(r.slice(0, 4).concat('id')) || '?'}` : sk ? doc.text([r[0], r[1], 'id']) || sk : '?';
          if (names.indexOf(name) < 0) names.push(name);
        }
        card.appendChild(this.e('div', { class: 'used-by muted small' }, ['Used by: ' + names.join(', ')]));
      }
    }
    if (o === 'interface' && id) {
      const dv = doc.result.model ? doc.result.model.index.devices.get(String(doc.text(['devices', devIndex, 'id']))) : undefined;
      const pc = dv ? this.configGroup(dv, id) : null;
      if (pc) {
        // the port's own settings: one fold line, remembered per port
        const set = ((dv as Device).interfaces.find((i) => i.id === id) || { settings: undefined }).settings;
        const profs = ((dv as Device).interfaces.find((i) => i.id === id) || { profiles: undefined }).profiles || [];
        const ck = J(p.concat('#config'));
        const fold = this.e('details', { class: 'adv-section port-config', 'data-group': 'port-config', 'data-card': ck }, [this.e('summary', {}, [this.e('span', { role: 'heading', 'aria-level': '5' }, ['Port configuration']), this.e('span', { class: 'muted small' }, [` · ${set ? set.size : 0} set${profs.length ? ' · ' + profs.join(', ') : ''}`])]), ...this.partKids(pc)]);
        if (this.open.has(ck)) fold.setAttribute('open', '');
        card.appendChild(fold);
      }
    }
    card.appendChild(this.attrsField(p.concat('attrs'), 'Attributes (attrs)', o));
    // (an interface's old `simulation:` is removed and ignored: its warning has the Delete button)
    card.appendChild(this.otherProps(p, o, ['simulation']));
    return card;
  }

  /** Does the model use VXLAN: an interface that is a VTEP (its fields show nowhere else)? */
  private fabric(): boolean {
    const m = this.doc.result.model;
    return !!m && anyVtep(m);
  }

  /** A network's VNI beside its VLAN, once a device is a VTEP or while one is written; its route target is rare. */
  private vniFields(base: Path, o: string): HTMLElement[] {
    const doc = this.doc;
    const rt = base.concat('route_target');
    const out: HTMLElement[] = [];
    if (this.fabric() || doc.get(base.concat('vni'))) out.push(this.intField(base.concat('vni'), 'VNI', o, 'Its VXLAN network identifier, the same on every leaf (1–16777215).', '10110'));
    if (doc.get(base.concat('vni')) || doc.get(rt)) {
      out.push(this.rareFold(base, ['route_target'], [
        this.textField(rt, 'Route target', o, 'text', undefined, 'Empty: each leaf’s AS number and the VNI. Write it where the AS numbers differ.', '65000:10110'),
      ]));
    }
    return out;
  }

  /** A Layer 2 switch's out-of-band management port: a switch of the port, written in the device's `management` list. */
  private outOfBandField(devIndex: number, id: string, on: boolean): HTMLElement {
    const mp: Path = ['devices', devIndex, 'management'];
    const box = this.e('input', { type: 'checkbox', 'data-act': 'oob-port', 'data-p': J(mp), 'data-v': id }) as HTMLInputElement;
    box.checked = on;
    return this.field('Out-of-band', this.e('label', { class: 'check' }, [box, ' Management port']), mp, 'Outside the switched network: it has an address and a VRF, no VLANs.');
  }

  /** What a tunnel interface carries: written, or what the VPN's peers say (the rule of docs/DEVICE-CONFIG.md). */
  private tunnelModeField(devIndex: number, p: Path, id: string, o: string): HTMLElement {
    const dv = this.doc.result.model ? this.doc.result.model.index.devices.get(this.doc.text(['devices', devIndex, 'id']) || '') : undefined;
    const auto = dv ? vpnTunnelMode(dv, id) : undefined;
    const said = TUNNEL_MODE_TEXT.find(([k]) => k === auto);
    return this.field('Tunnel mode', this.labelledSelect(p.concat('tunnel_mode'), o, TUNNEL_MODE_TEXT, said ? `Automatic: ${said[1]}` : '(not stated)'), p.concat('tunnel_mode'), 'How it carries its packets. A VPN peer that names it decides it.');
  }

  /**
   * An interface's IPv6 method (`ipv6:`): static from its written addresses
   * (none written: no IPv6), or automatic by SLAAC, DHCPv6 or both. One
   * choice instead of independent flags, so no contradictory state can be
   * set; what it learned is the simulation's (its status, its tables).
   */
  private ipv6Field(p: Path, o: string): HTMLElement {
    const doc = this.doc;
    const cur = doc.text(p.concat('ipv6')) || '';
    const v6 = this.listTexts(p.concat('ip')).some((a) => a.indexOf(':') >= 0);
    const sel = this.e('select', { 'data-p': J(p.concat('ipv6')), 'data-t': 'ipv6-method', 'data-o': o }) as HTMLSelectElement;
    sel.appendChild(this.e('option', { value: '' }, [v6 ? 'Static (its IPv6 addresses above)' : 'None (no IPv6 address)']));
    for (const m of IPV6_METHODS) if (m.id !== 'static') sel.appendChild(this.e('option', { value: m.id }, [m.label]));
    if (cur === 'static') sel.appendChild(this.e('option', { value: 'static' }, ['Static (written)']));
    sel.value = cur;
    const def = IPV6_METHODS.find((x) => x.id === cur);
    return this.field('IPv6', sel, p.concat('ipv6'), def ? def.help : v6 ? 'Only the addresses written above; no router discovery.' : 'SLAAC or DHCPv6 can give it addresses; nothing is configured until you choose.');
  }

  /**
   * A routing interface's router advertisements (`ipv6_ra:`): off until
   * switched on, then its prefixes (each written: the interface's own /64s
   * are offered, never filled in), the rest collapsed under Advanced with
   * RFC 4861's defaults as placeholders.
   */
  private raCard(devIndex: number, p: Path, o: string, id: string): HTMLElement | null {
    const doc = this.doc;
    const rp = p.concat('ipv6_ra');
    const on = !!doc.get(rp);
    const kind = doc.text(p.concat('type')) || 'physical';
    if (!on && (!this.capsAt(devIndex).l3Forward || kind === 'loopback' || kind === 'tunnel' || doc.get(p.concat('vlans')))) return null;
    const box = this.e('details', { class: 'card ra-card', 'data-card': J(rp) });
    if (this.open.has(J(rp)) || doc.issuesAt(rp).some((x) => x.severity === 'error')) box.setAttribute('open', '');
    const cb = this.e('input', { type: 'checkbox', id: `ra-${devIndex}-${id}`, 'data-act': 'ra-toggle', 'data-p': J(rp) }) as HTMLInputElement;
    cb.checked = on;
    const iss = doc.issuesAt(rp);
    box.appendChild(this.e('summary', {}, [this.e('span', { class: 'card-title' }, [`IPv6 router advertisements${on ? ': ' + (this.listTexts(rp.concat('prefixes')).join(', ') || 'no prefix yet') : ''}`]), iss.length ? this.badge(iss.filter((x) => x.severity === 'error').length, iss.filter((x) => x.severity !== 'error').length) : null]));
    box.appendChild(this.e('div', { class: 'field' }, [this.e('label', { class: 'check', for: `ra-${devIndex}-${id}` }, [cb, ' Send router advertisements on this interface'])]));
    box.appendChild(supportNote(this.d, (simProfile('ndp') as { support: import('../model/support').Support }).support, 'Router advertisements'));
    if (!on) return box;
    const own = this.listTexts(p.concat('ip')).map((a) => parsePrefix(a, false)).filter((x): x is NonNullable<typeof x> => !!x && x.version === 6);
    const sug = Array.from(new Set(own.map((x) => `${formatAddr(networkOf({ ...x, prefix: 64 }))}/64`))).filter((x) => this.listTexts(rp.concat('prefixes')).indexOf(x) < 0);
    const owner = `${doc.text(['devices', devIndex, 'id']) || ''} ${id}`.trim();
    box.appendChild(this.withHelpers(this.listField(rp.concat('prefixes'), 'Prefixes *', 'ipv6Ra', '2001:db8:10::/64', 'Each prefix it advertises (its own /64s are offered); SLAAC hosts form an address in each.'), rp.concat('prefixes'), 'text', sug.map((x) => ({ value: x, label: x, title: `Advertise ${x} (a prefix of ${id})` })), 'prefix', owner));
    const adv = this.e('details', { class: 'adv-section', 'data-card': J(rp.concat('#advanced')) });
    const advKeys = ['dns', 'managed', 'other', 'autonomous', 'router_lifetime', 'interval', 'preferred_lifetime', 'valid_lifetime', 'dns_lifetime'];
    const set = advKeys.filter((k) => doc.get(rp.concat(k)) !== undefined).length;
    if (this.open.has(J(rp.concat('#advanced'))) || advKeys.some((k) => doc.issuesAt(rp.concat(k)).some((x) => x.severity === 'error'))) adv.setAttribute('open', '');
    adv.appendChild(this.e('summary', {}, [`Advanced${set ? ` (${set} set)` : ''}`]));
    adv.appendChild(this.listField(rp.concat('dns'), 'DNS servers (RDNSS)', 'ipv6Ra', '2001:db8:10::53', 'IPv6 DNS servers it advertises (RFC 8106).'));
    const yn = (k: string, label: string, help: string, dflt: string): HTMLElement => this.field(label, this.selectEl(rp.concat(k), 'yesno', 'ipv6Ra', ['true', 'false'], doc.text(rp.concat(k)) || '', `default (${dflt})`), rp.concat(k), help);
    adv.appendChild(yn('managed', 'Managed (M flag)', 'Hosts may get their addresses by DHCPv6 (a host’s method decides).', 'no'));
    adv.appendChild(yn('other', 'Other configuration (O flag)', 'Hosts with SLAAC ask DHCPv6 for DNS (stateless DHCPv6).', 'no'));
    adv.appendChild(yn('autonomous', 'Prefixes for SLAAC (A flag)', 'Hosts form addresses in its prefixes (each a /64).', 'yes'));
    const dur = (k: string, label: string, ph: string, help: string): HTMLElement => this.textField(rp.concat(k), label, 'ipv6Ra', 'text', undefined, help, ph);
    adv.appendChild(dur('router_lifetime', 'Router lifetime', '30min (3 × interval)', 'How long hosts keep it as a default router (0: it is none).'));
    adv.appendChild(dur('interval', 'Advertisement interval', '600s (MaxRtrAdvInterval)', 'The longest time between two unsolicited advertisements.'));
    adv.appendChild(dur('preferred_lifetime', 'Preferred lifetime', '7d', 'How long an address in its prefixes is preferred.'));
    adv.appendChild(dur('valid_lifetime', 'Valid lifetime', '30d', 'How long such an address is valid at all.'));
    adv.appendChild(dur('dns_lifetime', 'DNS servers’ lifetime', '30min (3 × interval)', 'How long hosts keep its DNS servers.'));
    box.appendChild(adv);
    return box;
  }

  /**
   * The addresses of an interface, with the DHCP switch next to them. While
   * DHCP is on, manual addresses can't be entered (a file that has both shows
   * them, with the error, so they can be removed). A loopback can't use
   * DHCP, so it has no switch, unless its file says "ipv4: dhcp": then the
   * switch is shown so that it can be turned off.
   */
  private addressField(p: Path, loop: boolean, o: string, dhcp = true): HTMLElement {
    const doc = this.doc;
    const on = doc.dhcpOn(p);
    const label = loop ? 'Addresses (IPv4 / IPv6 with prefix)' : 'Addresses';
    const example = loop ? '10.255.0.1/32 or 2001:db8::1/128' : '192.0.2.1/24';
    if (!on && (!dhcp || !doc.dhcpAllowed(p))) return this.listField(p.concat('ip'), label, o, example);
    const addrs = this.listTexts(p.concat('ip'));
    const ppp = doc.pppoeOn(p);
    // (a line to a provider ends at what routes the house: a router, a firewall)
    const caps = this.capsAt(p[1] as number);
    const pppOffered = !loop && caps.l3Forward && !caps.switchFeatures && !caps.securityGateway && doc.get(p.concat('members')) === undefined && doc.text(p.concat('type')) !== 'tunnel';
    const locked = (on || ppp) && !addrs.length;
    const sw = this.e(
      'button',
      {
        type: 'button',
        class: 'mini dhcp-switch' + (on ? ' on' : ''),
        role: 'switch',
        'aria-checked': on ? 'true' : 'false',
        'data-act': 'dhcp',
        'data-p': J(p),
        title: on ? 'Turn DHCP off: addresses can then be configured manually' : 'Turn DHCP on: the interface obtains its address by DHCP (its manual addresses are deleted after a confirmation)',
      },
      ['DHCP ', this.e('span', { class: 'dhcp-state' }, [on ? 'on' : 'off'])],
    );
    const help = !on
      ? ppp
        ? 'Assigned by the provider: unknown here, so no network or VLAN.'
        : undefined
      : loop
        ? 'A loopback cannot obtain its address by DHCP. Turn DHCP off and enter its address.'
        : 'Obtained by DHCP: unknown here, so no network or VLAN.';
    const f = this.listField(p.concat('ip'), label, o, example, help, locked);
    f.setAttribute('data-dhcp', on ? 'on' : 'off');
    // the switch sits beside the label (see .field[data-dhcp] in the styles)
    f.insertBefore(sw, f.firstChild ? f.firstChild.nextSibling : null);
    if (ppp || pppOffered) {
      const ps = this.e('button', { type: 'button', class: 'mini dhcp-switch' + (ppp ? ' on' : ''), role: 'switch', 'aria-checked': ppp ? 'true' : 'false', 'data-act': 'pppoe', 'data-p': J(p), title: ppp ? 'Turn PPPoE off: addresses can then be configured manually (its login is deleted)' : 'Turn PPPoE on: the provider assigns the address when the interface dials in' }, ['PPPoE ', this.e('span', { class: 'dhcp-state' }, [ppp ? 'on' : 'off'])]);
      sw.after(ps);
      f.setAttribute('data-pppoe', ppp ? 'on' : 'off');
    }
    for (const is of doc.issuesAt(p.concat('ipv4'))) f.appendChild(this.issueMsg(is));
    return f;
  }

  /** A PPPoE client's login: who it is, its password (a reference, never the password), and the service it asks for. */
  private pppoeFields(p: Path): HTMLElement[] {
    const at = p.concat('pppoe');
    const out: HTMLElement[] = [];
    out.push(this.textField(at.concat('username'), 'PPPoE user name', 'pppoeClient'));
    out.push(secretField({ d: this.d, text: (x) => this.doc.text(x) || '', field: (l, c, x, h) => this.field(l, c, x, h) }, at.concat('password'), 'pppoeClient', { key: 'password', label: 'PPPoE password', help: 'A reference to the password, never the password itself.', placeholder: 'vault:wan/dsl#password' }));
    out.push(this.textField(at.concat('service_name'), 'PPPoE service name', 'pppoeClient', 'text', undefined, 'Only if the provider asks for one.'));
    for (const f of out) f.setAttribute('data-pppoe-login', '');
    return out;
  }

  /**
   * Adding an address: the next free address of a network, chosen from the
   * networks of the interface's VRF that have one, those its cable carries
   * or its peer port is in first (see analysis/addressing.ts). Pressing
   * "Add" appends it with the network's prefix length (one undo step). Not
   * shown when the model has no such network.
   */
  private nextFreeField(devIndex: number, p: Path, ifaceId: string): HTMLElement | null {
    const model = this.doc.result.model;
    const dev = this.doc.text(['devices', devIndex, 'id']);
    if (!model || !dev) return null;
    const choices = nextFreeChoices(model, dev, ifaceId);
    if (!choices.length) return null;
    const sel = this.e('select', { 'data-next-free': '', 'aria-label': 'Network to take the next free address from' }) as HTMLSelectElement;
    for (const c of choices) sel.appendChild(this.e('option', { value: c.id }, [`${c.text} ${c.label}${c.suggested ? ' (on this cable)' : ''} → ${c.nextFree}`]));
    const btn = this.e('button', { type: 'button', class: 'mini', 'data-act': 'add-next-free', 'data-p': J(p.concat('ip')), 'data-iface': ifaceId, 'data-dev': dev, title: 'Add the next free address of the chosen network to this interface' }, ['+ Add']);
    return this.e('div', { class: 'field next-free', 'data-next-free-field': '' }, [
      this.e('label', {}, ['Next free address']),
      this.e('span', { class: 'ctl row' }, [sel, btn]),
      this.e('div', { class: 'help' }, ['The lowest address no interface or VIP of the network uses.']),
    ]);
  }

  /**
   * The type of an interface. A physical interface has none to choose
   * (read-only text); a logical interface is a loopback, virtual or tunnel.
   */
  private ifTypeField(p: Path, entry: IfaceEntry): HTMLElement {
    if (entry.kind === 'interface') {
      return this.e('div', { class: 'field', 'data-iface-type': 'physical' }, [
        this.e('label', {}, ['Type']),
        this.e('span', { class: 'ro' }, ['Physical']),
        this.e('div', { class: 'help' }, ['A port: the only kind of interface that can be cabled.']),
      ]);
    }
    const tp = p.concat('type');
    const cur = this.doc.text(tp) || '';
    const valid = (LOGICAL_IFACE_TYPES as readonly string[]).indexOf(cur) >= 0;
    const s = this.e('select', { 'data-p': J(tp), 'data-t': 'logical-type', 'data-o': 'logical' }) as HTMLSelectElement;
    if (!cur) {
      s.appendChild(this.e('option', { value: '' }, ['Select type']));
      s.classList.add('unset');
    } else if (!valid) s.appendChild(this.e('option', { value: cur }, [cur + ' (not a valid type)']));
    // a virtual NIC on a VM (or a hypervisor's host interface), a network attachment on a container: offered where they apply
    const dp = p.slice(0, 2);
    const dtype = this.doc.text(dp.concat('type')) || '';
    const vnic = isVm({ type: dtype }) || !!this.doc.get(dp.concat('services', 'hypervisor'));
    const veth = isContainer({ type: dtype });
    for (const t of LOGICAL_IFACE_TYPES) if ((t !== 'vnic' || vnic || cur === t) && (t !== 'veth' || veth || cur === t)) s.appendChild(this.e('option', { value: t }, [interfaceKindLabel(t)]));
    s.value = cur;
    const hint = veth
      ? 'Container network attachment: on a network of its host. Also loopback, virtual, tunnel.'
      : vnic
        ? 'Virtual NIC: on a port group, or passthrough. Also loopback, virtual, tunnel.'
        : 'Loopback: own address. Virtual: VLAN interface, bond, subinterface … Tunnel: tunnel end.';
    return this.field('Type', s, tp, hint);
  }

  /** Member ports of an aggregate (bond, LAG): physical interfaces of this device, picked from a list. */
  private membersPortsField(devIndex: number, p: Path): HTMLElement {
    const doc = this.doc;
    const mp = p.concat('members');
    const n = doc.get(mp);
    const cur = this.listTexts(mp);
    const ports = sortedByName(doc.interfaceEntries(devIndex).filter((e) => e.kind === 'interface' && !!e.id), (e) => e.id as string).map((e) => e.id as string);
    const box = this.e('div', { class: 'list-ed', 'data-members': String(cur.length) });
    if (cur.length) {
      const chips = this.e('div', { class: 'vlan-chips' });
      cur.forEach((id, k) => {
        const ip = n && n.kind === 'seq' ? mp.concat(k) : mp;
        chips.appendChild(
          this.e('span', { class: 'ref-chip' + (ports.indexOf(id) < 0 ? ' invalid' : ''), 'data-member': id }, [id, this.e('button', { type: 'button', class: 'mini', 'data-act': 'del-item', 'data-p': J(ip), title: `Remove member port ${id}` }, ['×'])]),
        );
      });
      box.appendChild(chips);
    }
    const s = this.e('select', { 'data-p': J(mp), 'data-t': 'member-append', 'data-o': 'logical', 'aria-label': 'Add a member port' }) as HTMLSelectElement;
    s.appendChild(this.e('option', { value: '' }, [ports.length ? '+ add a physical interface…' : '(the device has no physical interfaces)']));
    for (const id of ports.filter((x) => cur.indexOf(x) < 0)) s.appendChild(this.e('option', { value: id }, [id]));
    box.appendChild(s);
    return this.field('Member ports', box, mp, 'Bonds / aggregates only: their physical member ports.');
  }

  /** The VLANs of the interface at `p` in the current model (written on it or derived from its addresses); none while it has errors. */
  private cardVlans(devIndex: number, p: Path): number[] {
    const model = this.doc.result.model;
    const dev = this.doc.text(['devices', devIndex, 'id']);
    const id = this.doc.text(p.concat('id'));
    const inf = model && dev && id ? model.index.interfaces.get(ifaceKey(dev, id)) : undefined;
    return model && inf ? interfaceVlans(model, inf) : [];
  }

  private listTexts(p: Path): string[] {
    const n = this.doc.get(p);
    if (!n) return [];
    if (n.kind === 'scalar') {
      const t = scalarText(n);
      return t ? [t] : [];
    }
    if (n.kind === 'seq') return n.items.map((i) => scalarText(i) || '').filter((x) => x);
    return [];
  }

  // ---------------------------------------------------------------- fields

  private fieldIssues(p: Path): Issue[] {
    return this.doc.issuesAt(p);
  }

  /**
   * A labelled field: its label, its control, its hint and its messages.
   * The label names the control (`for`), or, when the field holds several
   * controls, the group they form; the hint and the messages describe it
   * (`aria-describedby`), and an error marks it invalid (`aria-invalid`).
   */
  private field(label: string, control: HTMLElement, p: Path | string[], help?: string): HTMLElement {
    const path = p as Path;
    const iss = path.length && typeof path[0] === 'string' && path.length > 1 ? this.fieldIssues(path) : [];
    const invalid = iss.some((i) => i.severity === 'error');
    const lab = this.e('label', {}, [label]);
    const helpEl = help ? this.e('div', { class: 'help', id: 'fh-' + nextUid() }, [help]) : null;
    const f = this.e('div', { class: 'field' + (invalid ? ' invalid' : '') }, [lab, control, helpEl]);
    const described: string[] = helpEl ? [helpEl.id] : [];
    for (const is of iss) {
      const m = this.issueMsg(is, 'fm-' + nextUid());
      described.push(m.id);
      f.appendChild(m);
    }
    nameField(lab, control, described, invalid);
    this.tieToRows(f, control, path, iss);
    return f;
  }

  /**
   * A field of several rows (addresses, DNS servers): a message about one row describes that row's input too, and only
   * the inputs with an error of their own are marked wrong (the group is not read again while the focus stays in it).
   */
  private tieToRows(f: HTMLElement, control: HTMLElement, path: Path, iss: Issue[]): void {
    const ctls = controlsIn(control);
    if (ctls.length < 2) return;
    const wrong = new Set<HTMLElement>();
    let all = true;
    for (const is of iss) {
      const at = this.doc.issuePath(is);
      const c = at && at.length > path.length ? ctls.filter((x) => x.getAttribute('data-p') === J(at))[0] : undefined;
      const n = this.shownIssues.get(is);
      const m = c && n ? (f.querySelector(`:scope > [data-shown-issue="${n}"]`) as HTMLElement | null) : null;
      if (c && m) describe(c, [m.id]);
      if (is.severity !== 'error') continue;
      if (c) wrong.add(c);
      else all = false;
    }
    if (all) for (const c of ctls) if (!wrong.has(c)) c.removeAttribute('aria-invalid');
  }

  private input(p: Path, t: string, value: string, extra: { [k: string]: string } = {}): HTMLInputElement {
    const i = this.e('input', { type: 'text', 'data-p': J(p), 'data-t': t, spellcheck: 'false', autocomplete: 'off', ...extra }) as HTMLInputElement;
    i.value = value;
    i.defaultValue = value;
    return i;
  }

  /** A text field with suggestions: one click shows them all, any other value may be typed (none to offer: the plain field). */
  private suggestBox(input: HTMLInputElement, values: string[], what: string): HTMLElement {
    const all: ComboChoice[] = values.map((v) => ({ value: v }));
    return all.length ? comboBox(input, { what, choices: (typed) => comboMatches(all, typed) }) : input;
  }

  private textField(p: Path, label: string, order: string, kind: 'text' | 'textarea' = 'text', suggestions?: string[], help?: string, placeholder?: string): HTMLElement {
    const n = this.doc.get(p);
    const val = n ? (n.kind === 'scalar' ? scalarText(n) || '' : '') : '';
    if (n && n.kind !== 'scalar') return this.field(label, this.generic(p, n, 0), p, 'Not a single value — shown as a structure.');
    let ctl: HTMLElement;
    if (kind === 'textarea') {
      const ta = this.e('textarea', { 'data-p': J(p), 'data-t': 'text', 'data-o': order, rows: String(Math.min(8, Math.max(2, val.split('\n').length))) }) as HTMLTextAreaElement;
      ta.value = val;
      ta.defaultValue = val;
      ctl = ta;
    } else {
      const extra: { [k: string]: string } = { 'data-o': order };
      if (placeholder) extra.placeholder = placeholder;
      const inp = this.input(p, 'text', val, extra);
      ctl = suggestions ? this.suggestBox(inp, suggestions, `suggestions for ${label.replace(/ \*$/, '')}`) : inp;
    }
    return this.field(label, ctl, p, help);
  }

  /**
   * An object's documentation links (`doc:`, model/doc-link.ts): one row per
   * link, each with Open ↗ (when it is allowed) and × (remove), then
   * "+ Add link". Without a link, one empty row; an empty row offers the
   * links already in the model (attachDocSuggest). A row's text is the link
   * as written in the file, a refused one too (shown, never opened).
   */
  private docField(base: Path, order: string): HTMLElement {
    const p = base.concat('doc');
    const n = this.doc.get(p);
    if (n && n.kind !== 'scalar' && !(n.kind === 'seq' && n.items.every((x) => x.kind === 'scalar'))) return this.field('Documentation links', this.generic(p, n, 0), p, 'Not a link or a list of links — shown as a structure.');
    const raws = this.doc.docLinks(p);
    const box = this.e('div', { class: 'doc-rows', 'data-doc-list': J(p) });
    const rows = raws.length ? raws : [''];
    rows.forEach((raw, i) => box.appendChild(this.docRow(p, i, raw, order, rows.length > 1)));
    if (raws.length && raws.length < MAX_DOCS) box.appendChild(this.e('button', { type: 'button', class: 'mini doc-add', 'data-act': 'doc-add', 'data-p': J(p), 'data-o': order, title: 'Add another documentation link' }, ['+ Add link']));
    return this.field(raws.length > 1 ? 'Documentation links' : 'Documentation link', box, p, 'An http:, https: or file: URL, or a path relative to the model’s link base URL.');
  }

  /** Row `i` of the documentation links at `p`: its text field, Open ↗ for an allowed link, × to remove it. */
  private docRow(p: Path, i: number, raw: string, order: string, numbered: boolean): HTMLElement {
    const rp = p.concat(i);
    const name = numbered ? `Documentation link ${i + 1}` : 'Documentation link';
    const inp = this.input(rp, 'doc-link', raw, { 'data-o': order, placeholder: 'https: or file: URL', 'aria-label': name });
    const parts: HTMLElement[] = [inp];
    const one = raw ? this.docEntriesAt(rp) : [];
    // the button names the row only: a click resolves the link from the model again (docEntriesAt), never from the page
    if (one.length && this.host.openDoc) parts.push(this.e('button', { type: 'button', class: 'mini doc-open', 'data-act': 'open-doc', 'data-doc-p': J(rp), title: 'Open ' + one[0].href + ' in a new tab', 'aria-label': `Open ${name.toLowerCase()} in a new tab` }, ['Open ↗']));
    if (raw) parts.push(this.e('button', { type: 'button', class: 'mini danger doc-remove', 'data-act': 'doc-remove', 'data-p': J(rp), title: 'Remove this link', 'aria-label': `Remove ${name.toLowerCase()}` }, ['×']));
    else this.docSuggest(inp as HTMLInputElement);
    return this.e('div', { class: 'list-row doc-row' }, parts);
  }

  /** An empty link field offers the links already in the model (only allowed ones; not those of this object). */
  private docSuggest(inp: HTMLInputElement): void {
    const listPath = P(inp.getAttribute('data-p')).slice(0, -1);
    attachDocSuggest(
      inp,
      (filter) => {
        const model = this.doc.result.model;
        return model ? docSuggestions(docListsOf(model), filter, DOC_SUGGESTIONS, this.doc.docLinks(listPath).map((x) => x.trim())) : [];
      },
      (raw) => {
        const model = this.doc.result.model;
        return docHref(raw, model ? model.docBase : undefined) || raw;
      },
    );
  }

  /**
   * "Open documentation" for the form's header: shown only when the object
   * has an allowed link; with several, it opens the menu of them. Like the
   * field's buttons it names the key only, and a click resolves the links
   * from the model again (onClick "open-doc").
   */
  private docOpenAction(p: Path, owner: string): HTMLElement | null {
    const entries = this.docEntriesAt(p);
    if (!entries.length || !this.host.openDoc) return null;
    const many = entries.length > 1;
    const attrs: { [k: string]: string } = { type: 'button', class: 'icon-btn doc-head', 'data-act': 'open-doc', 'data-doc-p': J(p) };
    attrs['aria-label'] = many ? `Open the documentation of ${owner}: choose one of ${entries.length} links` : `Open the documentation of ${owner} in a new tab`;
    attrs.title = many ? `Choose one of ${entries.length} documentation links` : 'Open ' + entries[0].href + ' in a new tab';
    if (many) attrs['aria-haspopup'] = 'menu';
    return this.e('button', attrs, [icon(this.d, 'external') as unknown as Node, this.e('span', { class: 'ib-label', 'aria-hidden': 'true' }, [many ? `Open documentation (${entries.length})…` : 'Open documentation'])]);
  }

  /**
   * The allowed documentation links at `p` as the diagram uses them
   * (validated, resolved against the model's `doc_base`): every link of a
   * `doc:` key, or the one at `[…, 'doc', i]`. Empty for anything else.
   */
  private docEntriesAt(p: Path): DocEntry[] {
    const last = p[p.length - 1];
    const item = typeof last === 'number' && p[p.length - 2] === 'doc';
    if (!item && last !== 'doc') return [];
    const all = this.doc.docLinks(item ? p.slice(0, -1) : p);
    const raws = item ? (all[last as number] !== undefined ? [all[last as number]] : []) : all;
    const model = this.doc.result.model;
    return docEntries(raws, model ? model.docBase : undefined);
  }

  private idField(base: Path, kind: EntityKind): HTMLElement {
    const val = this.doc.text(base.concat('id')) || '';
    return this.field('ID', this.input(base.concat('id'), 'id', val, { 'data-kind': kind, required: '' }), base.concat('id'), 'Stable identifier. Renaming updates every reference to it.');
  }

  private ifIdField(p: Path, example: string): HTMLElement {
    const n = this.doc.get(p) as DocNode;
    const val = n.kind === 'map' ? this.doc.text(p.concat('id')) || '' : scalarText(n) || '';
    const f = this.field('ID', this.input(p.concat('id'), 'ifid', val), p.concat('id'), `Unique on this device, e.g. ${example}. Renaming updates references.`);
    // a name that follows the device's other names of this kind (ge-0/0/3 after ge-0/0/2), when this one doesn't
    const model = this.doc.result.model;
    const dev = this.doc.text(['devices', p[1] as number, 'id']) || '';
    const live = model && dev ? model.index.interfaces.get(dev + ':' + val) : undefined;
    if (model && live) {
      const next = nextInterfaceName(model, dev, live.type);
      const stem = (s: string): string => s.replace(/[0-9]+$/, '');
      if (stem(next) !== stem(val)) return this.withHelpers(f, p.concat('id'), 'ifid', [{ value: next, label: next, title: `Named like this device’s other ${live.type} interfaces; every reference follows the rename` }], 'name', `${dev} ${val}`);
    }
    return f;
  }

  /** The device whose "Ports on" boxes were refused the last box, until the next edit (the message sits at the field). */
  private sidesRefused: string | null = null;

  /** The edges a device's written `port_sides` allows (all four when it is absent or unusable), in the format's order. */
  private allowedSides(base: Path): Side[] {
    const written = this.listTexts(base.concat('port_sides'));
    const ok = SIDES.filter((x) => written.indexOf(x) >= 0);
    return ok.length && ok.length === written.length && new Set(written).size === written.length ? ok : SIDES.slice();
  }

  /** Opens the device form's "Port placement" section the next time the form is drawn (the right-click menu's Edit…). */
  revealPlacement(): void {
    // (placement sits inside the interfaces' category: both open)
    this.open.add('grp|ifaces');
    this.open.add('grp|placement');
  }

  /**
   * A cable's Parts (a link's or a point-to-point interconnect's, from end a to end b): a chain
   * end — part — part — end with a + between and at both ends of it, the selected part highlighted and only its form
   * below the chain. + opens the four kinds; the part's kind select ("Replace with…") and Remove edit the chain.
   * Every change is one ModelDoc operation (one undo step). A cable without parts shows only its ends and one +.
   * An interconnect's cable can end in a split: the trunk's chain ends in a fork button, and one chain per leg follows
   * (fork — parts — leg end). The selected part's form, or the split's or a leg's, comes below the chains.
   */
  private partsGroup(base: Path, kind: 'link' | 'interconnect'): HTMLElement | null {
    const doc = this.doc;
    if (kind === 'interconnect' && doc.text(base.concat('topology')) !== 'point_to_point') return null;
    const model = doc.result.model;
    const id = doc.text(base.concat('id')) || '';
    const cable = J(base);
    const parts = doc.partEntries(base);
    const split = kind === 'interconnect' ? doc.splitEntry(base) : null;
    const endTexts = kind === 'interconnect' ? this.listTextsAt(base.concat('endpoints'), 'port') : [];
    const ends = ((): [string, string] => {
      if (!model) return ['end A', 'end B'];
      if (kind === 'link') {
        const l = model.index.links.get(id);
        return l ? [endpointText(l.a), endpointText(l.b)] : ['end A', 'end B'];
      }
      const ic = model.interconnects.find((x) => x.id === id);
      const e = ic ? ic.endpoints : [];
      return e.length >= 2 ? [`${e[0].device}:${e[0].port}`, `${e[1].device}:${e[1].port}`] : ['end A', 'end B'];
    })();
    // a part, the split or a leg chosen by a click in the diagram
    if (this.partFromDiagram !== null) {
      const f = this.partFromDiagram;
      this.partFromDiagram = null;
      const leg = /^parts\.(\d+)\.legs\.(\d+)\.parts\.(\d+)/.exec(f);
      const legOnly = /^parts\.(\d+)\.legs\.(\d+)(\.|$)/.exec(f);
      const top = /^parts\.(\d+)(\.|$)/.exec(f);
      const lp = (j: number): Path | null => doc.legPath(base, j);
      if (split && leg && lp(Number(leg[2]))) {
        this.partSel = { owner: J(lp(Number(leg[2])) as Path), i: Number(leg[3]) };
        this.splitSel = null;
      } else if (split && legOnly) {
        this.splitSel = { cable, leg: Number(legOnly[2]) };
        this.partSel = null;
      } else if (split && top && Number(top[1]) === split.index) {
        this.splitSel = { cable, leg: -1 };
        this.partSel = null;
      } else if (top) {
        this.partSel = { owner: cable, i: Number(top[1]) };
        this.splitSel = null;
      }
    }
    const mine = (o: string): boolean => J(P(o).slice(0, 2)) === cable;
    if (this.splitSel && this.splitSel.cable === cable && split && this.splitSel.leg >= split.legs.length) this.splitSel = { cable, leg: -1 };
    else if (this.splitSel && (!split || this.splitSel.cable !== cable)) this.splitSel = null;
    if (this.partSel && mine(this.partSel.owner)) {
      const have = doc.partEntries(P(this.partSel.owner)).length;
      if (!have) this.partSel = null;
      else if (this.partSel.i >= have) this.partSel = { owner: this.partSel.owner, i: have - 1 };
    }
    const legPaths: Array<Path | null> = split ? split.legs.map((_, j) => doc.legPath(base, j)) : [];
    const bad = (path: Path): Issue[] => doc.issuesAt(path);
    // nothing chosen: the first part with a problem (the trunk, the split, then the legs); none stays closed
    if (!this.splitSel && !(this.partSel && mine(this.partSel.owner))) {
      const t = parts.findIndex((_, i) => bad(base.concat('parts', i)).length > 0);
      if (t >= 0) this.partSel = { owner: cable, i: t };
      else if (split && bad(base.concat('parts', split.index)).length > 0) this.splitSel = { cable, leg: -1 };
      else if (split) {
        for (let j = 0; j < legPaths.length && !this.partSel && !this.splitSel; j++) {
          const lpth = legPaths[j];
          if (!lpth) continue;
          const k = doc.partEntries(lpth).findIndex((_, q) => bad(lpth.concat('parts', q)).length > 0);
          if (k >= 0) this.partSel = { owner: J(lpth), i: k };
          else if (bad(lpth).length > 0) this.splitSel = { cable, leg: j };
        }
      }
    }
    const adding = this.partAdd && mine(this.partAdd.owner) ? this.partAdd : null;
    const o = kind;
    const glyph: { [k in PartKind]: string } = { connector: '▏', segment: '━', adapter: '⇄', converter: '⇄' };
    const plus = (owner: Path, count: number, at: number, a: string, b: string): HTMLElement => {
      const on = !!adding && adding.owner === J(owner) && adding.at === at;
      const where = at === 0 ? 'at the start, next to ' + a : at >= count ? 'at the end, next to ' + b : `before part ${at + 1}`;
      return this.e('button', { type: 'button', class: 'pc-plus' + (on ? ' on' : ''), 'data-act': 'part-add-open', 'data-index': String(at), 'data-p': J(owner), 'aria-expanded': on ? 'true' : 'false', 'aria-label': `Add a part ${where}`, title: `Add a part ${where}` }, ['+']);
    };
    /** one chain: head, the parts of `owner` with a + around each, tail */
    const row = (owner: Path, list: ReturnType<ModelDoc['partEntries']>, head: HTMLElement[], tail: HTMLElement[], a: string, b: string, aria: string): HTMLElement => {
      const chosen = this.partSel && this.partSel.owner === J(owner) ? this.partSel.i : -1;
      const chain: HTMLElement[] = [...head, plus(owner, list.length, 0, a, b)];
      list.forEach((x, i) => {
        const name = x.label || x.text;
        const flags = bad(owner.concat('parts', i));
        chain.push(
          this.e('button', { type: 'button', class: `pc-part pc-${x.kind}` + (i === chosen ? ' on' : '') + (flags.length ? ' has-issue' : ''), 'data-act': 'part-pick', 'data-index': String(i), 'data-p': J(owner), 'aria-pressed': i === chosen ? 'true' : 'false', title: `${PART_KIND_TEXT[x.kind]}: ${x.text}${x.length ? ' · ' + x.length : ''}${x.speed ? ' · ' + x.speed : ''}` }, [
            this.e('span', { class: 'pc-glyph', 'aria-hidden': 'true' }, [glyph[x.kind] + ' ']),
            this.e('span', { class: 'pc-name' }, [name]),
            x.length ? this.e('span', { class: 'pc-len' }, [' ' + x.length]) : null,
            flags.length ? this.e('span', { class: 'pc-warn', 'aria-hidden': 'true' }, [' ⚠']) : null,
            this.e('span', { class: 'sr-only' }, [`, ${PART_KIND_TEXT[x.kind].toLowerCase()}, part ${i + 1} of ${list.length}${flags.length ? ', has a problem' : ''}`]),
          ]),
          plus(owner, list.length, i + 1, a, b),
        );
      });
      chain.push(...tail);
      return this.e('div', { class: 'parts-chain', role: 'group', 'aria-label': aria }, chain);
    };
    const endEl = (tag: string, text: string): HTMLElement => this.e('span', { class: 'pc-end', title: text }, [this.e('span', { class: 'pc-endtag' }, [tag]), text]);
    const kids: HTMLElement[] = [];
    if (!split) {
      kids.push(
        this.e('p', { class: 'help' }, [kind === 'link' ? 'Passive parts on the cable, from end A to end B: connectors, cable segments, adapters and media converters. They are not devices.' : 'Passive parts on the cable, from the first endpoint to the second: connectors, segments, adapters. A split divides it into legs, one to each further port.']),
        row(base, parts, [endEl('A ', ends[0])], [endEl('B ', ends[1])], ends[0], ends[1], `Parts of ${id}, from ${ends[0]} to ${ends[1]}`),
      );
    } else {
      const forkBad = bad(base.concat('parts', split.index)).length > 0;
      const forkOn = !!this.splitSel && this.splitSel.leg < 0;
      const fork = this.e('button', { type: 'button', class: 'pc-part pc-split' + (forkOn ? ' on' : '') + (forkBad ? ' has-issue' : ''), 'data-act': 'split-pick', 'data-leg': '-1', 'data-p': cable, 'aria-pressed': forkOn ? 'true' : 'false', title: `Split: ${split.text}` }, [
        this.e('span', { class: 'pc-glyph', 'aria-hidden': 'true' }, [icon(this.d, 'split') as unknown as Node]),
        this.e('span', { class: 'pc-name' }, [split.label || split.text]),
        forkBad ? this.e('span', { class: 'pc-warn', 'aria-hidden': 'true' }, [' ⚠']) : null,
        this.e('span', { class: 'sr-only' }, [`, split into ${split.legs.length} legs${forkBad ? ', has a problem' : ''}`]),
      ]);
      const first = endTexts[0] || ends[0];
      kids.push(
        this.e('p', { class: 'help' }, ['This cable divides: a trunk from the first endpoint, then a leg to each other endpoint. Data moves between the first endpoint and each leg’s end, never from leg to leg.']),
        row(base, parts, [endEl('Trunk ', first)], [fork], first, 'the split', `Trunk of ${id}, from ${first} to the split`),
      );
      split.legs.forEach((g, j) => {
        const lpth = legPaths[j];
        if (!lpth) return;
        const legOn = !!this.splitSel && this.splitSel.leg === j;
        const legBad = bad(lpth).length > 0;
        const endBtn = this.e('button', { type: 'button', class: 'pc-part pc-leg-end' + (legOn ? ' on' : '') + (legBad ? ' has-issue' : ''), 'data-act': 'split-pick', 'data-leg': String(j), 'data-p': cable, 'aria-pressed': legOn ? 'true' : 'false', title: `Leg ${j + 1}, to ${g.end}${g.label ? ' (' + g.label + ')' : ''}` }, [
          this.e('span', { class: 'pc-endtag' }, [`Leg ${j + 1} `]),
          g.label ? g.label + ' · ' + g.end : g.end,
          legBad ? this.e('span', { class: 'pc-warn', 'aria-hidden': 'true' }, [' ⚠']) : null,
        ]);
        kids.push(row(lpth, doc.partEntries(lpth), [this.e('span', { class: 'pc-end pc-fork', 'aria-hidden': 'true' }, [icon(this.d, 'split') as unknown as Node])], [endBtn], 'the split', g.end, `Leg ${j + 1} of ${id}, from the split to ${g.end}`));
      });
    }
    if (adding) {
      const owner = P(adding.owner);
      const list = doc.partEntries(owner);
      const room = this.partsLeft(base) > 0;
      const choices = PART_KINDS.map((k) => {
        const b = this.e('button', { type: 'button', class: 'mini', 'data-act': 'part-add', 'data-kind': k, 'data-index': String(adding.at), 'data-p': adding.owner }, [PART_KIND_TEXT[k]]);
        if (!room) (b as HTMLButtonElement).disabled = true;
        return b;
      });
      // a fifth kind at the trunk's end of a point-to-point interconnect: the split
      if (kind === 'interconnect' && !split && adding.owner === cable && adding.at >= list.length) {
        const b = this.e('button', { type: 'button', class: 'mini', 'data-act': 'split-add-open', 'data-p': cable, title: 'The cable divides into legs, one to each further port (a Y cable)' }, ['Split']);
        if (!room) (b as HTMLButtonElement).disabled = true;
        choices.push(b);
      }
      kids.push(this.e('div', { class: 'parts-add', role: 'group', 'aria-label': 'Add a part' }, [this.e('span', { class: 'muted' }, [room ? 'Add: ' : `At most ${MAX_PARTS} parts. `]), ...choices]));
    }
    if (this.splitAdd && this.splitAdd.cable === cable) kids.push(this.splitAddForm(base, split, endTexts));
    const showSplit = !!this.splitSel && !!split;
    if (showSplit && split && this.splitSel) kids.push(this.splitForm(base, split, this.splitSel.leg));
    else if (this.partSel && mine(this.partSel.owner)) {
      const owner = P(this.partSel.owner);
      kids.push(this.partForm(owner, o, doc.partEntries(owner), this.partSel.i));
    } else if (!parts.length && !split) kids.push(this.e('p', { class: 'muted small' }, ['No parts: the cable runs from end A to end B in one piece. + adds one; right-click the cable → Insert media converter… adds a converter pair.']));
    const total = parts.length + (split ? split.legs.reduce((n, g) => n + g.parts, 0) : 0);
    const sum = split ? `${plural(total, 'part')} · split in ${split.legs.length}` : parts.length ? plural(parts.length, 'part') : 'none';
    const g = this.group('Parts', kids, 'parts', sum);
    if (total || split || adding || this.splitAdd) g.setAttribute('open', '');
    return g;
  }

  private disabledIf(b: HTMLElement, off: boolean): HTMLElement {
    if (off) (b as HTMLButtonElement).disabled = true;
    return b;
  }

  /** How many more parts the cable may take (the limit counts the trunk and every leg). */
  private partsLeft(base: Path): number {
    const doc = this.doc;
    const sp = doc.splitEntry(base);
    return MAX_PARTS - doc.partEntries(base).length - (sp ? sp.legs.reduce((n, g) => n + g.parts, 0) : 0);
  }

  /** The opaque ports of the model that no interconnect uses (the endpoints' picker), as "device:port". */
  private freeOpaquePorts(): string[] {
    const model = this.doc.result.model;
    const free: string[] = [];
    if (model) for (const d of model.devices) for (const op of d.opaquePorts) if (!model.index.portInterconnect.has(`${d.id}:${op.id}`)) free.push(`${d.id}:${op.id}`);
    return free;
  }

  /** What a new endpoint of this interconnect may be (its role choices), or none to choose from when the roles are the peers' (the default). */
  private roleChoices(base: Path): Array<[string, string]> {
    const cls = this.icClassOf(base);
    const controller = cls === 'data' && this.doc.text(base.concat('access')) === 'controller_target';
    if (!controller && cls === 'data') return [];
    const roles: readonly IcRole[] = cls === 'data' ? (['controller', 'target', 'controller_target', 'monitor'] as const) : CLASS_ROLES[cls];
    return roles.map((r) => [r, ROLE_TEXT[r]] as [string, string]);
  }

  /**
   * The form that makes a cable divide (a Y cable): the kind text, the port of the new leg (the second endpoint is the other
   * leg) and its role when the interconnect's access needs one. One undo step when "Add split" is pressed.
   */
  private splitAddForm(base: Path, split: ReturnType<ModelDoc['splitEntry']>, endTexts: string[]): HTMLElement {
    const adding = split ? 'leg' : 'split';
    const free = this.freeOpaquePorts();
    const roles = this.roleChoices(base);
    const sel = this.e('select', { 'data-t': 'split-draft', 'data-f': 'port', 'aria-label': 'Port of the new leg' }) as HTMLSelectElement;
    sel.appendChild(this.e('option', { value: '' }, ['Select an opaque port']));
    for (const f of free) sel.appendChild(this.e('option', { value: f }, [f]));
    const role = this.e('select', { 'data-t': 'split-draft', 'data-f': 'role', 'aria-label': 'Role of the new endpoint' }) as HTMLSelectElement;
    role.appendChild(this.e('option', { value: '' }, [roles.length ? 'Select role' : 'Peer']));
    for (const [v, l] of roles) role.appendChild(this.e('option', { value: v }, [l]));
    const text = this.e('input', { type: 'text', 'data-t': 'split-draft', 'data-f': 'text', value: 'Y', 'aria-label': 'Kind of the split', placeholder: 'Y, RJ45 / 2 x RS-232' }) as HTMLInputElement;
    const fields: HTMLElement[] = [];
    if (adding === 'split') {
      fields.push(this.e('div', { class: 'field' }, [this.e('label', {}, ['Split (kind) *']), text, this.e('div', { class: 'help' }, ['What it is, e.g. “Y, RJ45 / 2 x RS-232”.'])]));
      fields.push(this.e('p', { class: 'muted small' }, [endTexts.length >= 2 ? `Leg 1 goes to ${endTexts[1]} (its endpoint now). Choose the port of leg 2:` : 'Choose the port of the second leg:']));
    } else fields.push(this.e('p', { class: 'muted small' }, ['Choose the port the new leg ends at:']));
    fields.push(this.e('div', { class: 'field' }, [this.e('label', {}, ['Port of the new leg *']), sel, free.length ? null : this.e('div', { class: 'help' }, ['No free opaque port: set a port’s stack to Opaque on its device first.'])]));
    if (roles.length) fields.push(this.e('div', { class: 'field' }, [this.e('label', {}, ['Role of that endpoint *']), role]));
    const go = this.e('button', { type: 'button', class: 'mini', 'data-act': 'split-add', 'data-p': J(base), 'data-what': adding }, [adding === 'split' ? 'Add split' : 'Add leg']);
    const no = this.e('button', { type: 'button', class: 'mini', 'data-act': 'split-cancel', 'data-p': J(base) }, ['Cancel']);
    fields.push(this.e('div', { class: 'parts-form-head' }, [go, no]));
    return this.e('div', { class: 'parts-form parts-split-add', role: 'group', 'aria-label': adding === 'split' ? 'Add a split' : 'Add a leg' }, fields);
  }

  /** The form of the selected split (leg < 0) or leg: its kind, label and description; Add leg and Remove split, or Remove leg. */
  private splitForm(base: Path, split: NonNullable<ReturnType<ModelDoc['splitEntry']>>, leg: number): HTMLElement {
    const doc = this.doc;
    const cable = J(base);
    const isLeg = leg >= 0;
    const at = isLeg ? (doc.legPath(base, leg) as Path) : (doc.splitPath(base) as Path);
    const common = { 'data-t': 'split-field', 'data-p': cable, 'data-leg': String(leg) };
    const input = (f: string, path: Path, value: string, extra: { [k: string]: string } = {}): HTMLInputElement => this.input(path, 'split-field', value, { ...common, 'data-f': f, 'data-o': 'interconnect', ...extra });
    const fields: HTMLElement[] = [];
    if (!isLeg) {
      fields.push(
        this.e('div', { class: 'parts-form-head' }, [
          this.e('strong', {}, [`Split into ${split.legs.length} legs`]),
          this.disabledIf(this.e('button', { type: 'button', class: 'mini', 'data-act': 'split-add-leg', 'data-p': cable, title: 'Add a leg to another opaque port' }, ['Add leg']), split.legs.length >= MAX_LEGS),
        ]),
        this.field('Split (kind) *', input('text', at.concat('split'), split.text), at.concat('split'), 'What divides the cable, e.g. “Y, RJ45 / 2 x RS-232”.'),
        this.field('Label', input('label', at.concat('label'), split.label), at.concat('label'), 'A short name shown on the fork in the diagram, e.g. y1.'),
        this.field('Description', input('description', at.concat('description'), split.description), at.concat('description')),
        this.attrsField(at.concat('attrs'), 'Attributes (attrs)', 'interconnect'),
      );
      const keep = this.e('select', { 'data-t': 'split-keep', 'aria-label': 'The leg the cable keeps when the split is removed' }) as HTMLSelectElement;
      split.legs.forEach((g, j) => keep.appendChild(this.e('option', { value: String(j) }, [`Keep leg ${j + 1}: ${g.end}`])));
      fields.push(this.e('div', { class: 'parts-form-head' }, [keep, this.e('button', { type: 'button', class: 'mini danger', 'data-act': 'split-remove', 'data-p': cable, title: 'The cable runs on to the leg kept; the other legs and their ports go off the cable' }, ['Remove split'])]));
    } else {
      const g = split.legs[leg];
      fields.push(
        this.e('div', { class: 'parts-form-head' }, [
          this.e('strong', {}, [`Leg ${leg + 1}, to ${g.end}`]),
          this.disabledIf(this.e('button', { type: 'button', class: 'mini danger', 'data-act': 'leg-remove', 'data-p': cable, 'data-leg': String(leg), title: split.legs.length <= MIN_LEGS ? 'A split keeps two legs: remove the split instead' : 'Remove this leg and its endpoint', 'aria-label': `Remove leg ${leg + 1}, to ${g.end}` }, ['Remove leg']), split.legs.length <= MIN_LEGS),
        ]),
        this.field('Label', input('label', at.concat('label'), g.label), at.concat('label'), 'A short name for this leg, e.g. to the PC.'),
        this.field('Description', input('description', at.concat('description'), g.description), at.concat('description')),
        this.e('p', { class: 'muted small' }, [`It ends at ${g.end}: change the port in Endpoints (the leg follows a rename), its role and data are set there too.`]),
      );
    }
    return this.e('div', { class: 'parts-form', role: 'group', 'aria-label': isLeg ? `Leg ${leg + 1}` : 'Split' }, fields);
  }

  /** The form of one selected part: its kind ("Replace with…" and Remove), then the fields of its kind. */
  private partForm(base: Path, o: string, parts: Array<{ kind: PartKind; text: string; label: string; length: string; speed: string; description: string }>, i: number): HTMLElement {
    const x = parts[i];
    const pp = base.concat('parts', i);
    const owner = J(base);
    const common = { 'data-t': 'part-field', 'data-owner': owner, 'data-index': String(i) };
    const input = (f: string, path: Path, value: string, extra: { [k: string]: string } = {}): HTMLInputElement => this.input(path, 'part-field', value, { ...common, 'data-f': f, ...extra });
    const textLabel = x.kind === 'segment' ? 'Medium' : x.kind === 'converter' ? 'Converter (side toward A / side toward B)' : x.kind === 'adapter' ? 'Adapter' : 'Connector';
    const textHelp = x.kind === 'segment' ? 'The medium of this stretch, e.g. fiber-mm, fiber-sm, copper. It changes the line’s colour from here.' : x.kind === 'converter' ? 'Written like "RJ45 / FO MM": the side facing end A, then the side facing end B.' : x.kind === 'adapter' ? 'e.g. RS-232 / USB.' : 'e.g. DB9, RJ45, USB-A.';
    const replace = this.e('select', { 'data-t': 'part-replace', 'data-owner': owner, 'data-index': String(i), 'aria-label': `Replace part ${i + 1} with another kind` }) as HTMLSelectElement;
    replace.appendChild(this.e('option', { value: '' }, ['Replace with…']));
    for (const k of PART_KINDS) if (k !== x.kind) replace.appendChild(this.e('option', { value: k }, [PART_KIND_TEXT[k]]));
    replace.value = '';
    const head = this.e('div', { class: 'parts-form-head' }, [
      this.e('strong', {}, [`${PART_KIND_TEXT[x.kind]} ${i + 1} of ${parts.length}`]),
      replace,
      this.e('button', { type: 'button', class: 'mini danger', 'data-act': 'part-remove', 'data-index': String(i), 'data-p': J(base), title: 'Remove this part', 'aria-label': `Remove part ${i + 1}, ${x.label || x.text}` }, ['Remove']),
    ]);
    const fields: HTMLElement[] = [
      head,
      this.field(textLabel, input('text', pp.concat(x.kind), x.text, { 'data-o': o }), pp, textHelp),
      this.field('Label', input('label', pp.concat('label'), x.label, { 'data-o': o }), pp.concat('label'), 'A short name shown on the diagram, e.g. mc-a.'),
    ];
    if (x.kind === 'segment') fields.push(this.field('Length', input('length', pp.concat('length'), x.length, { 'data-o': o, placeholder: '450m' }), pp.concat('length'), 'e.g. 450m, 1.2km. Adds propagation delay in the simulation when the cable has no latency of its own.'));
    if (x.kind === 'converter' || x.kind === 'adapter') fields.push(this.field('Speed', input('speed', pp.concat('speed'), x.speed, { 'data-o': o, placeholder: '100M' }), pp.concat('speed'), 'The cable is limited to the slowest part’s speed.'));
    fields.push(this.field('Description', input('description', pp.concat('description'), x.description, { 'data-o': o }), pp.concat('description')));
    fields.push(this.attrsField(pp.concat('attrs'), 'Attributes (attrs)', o));
    return this.e('div', { class: 'parts-form', role: 'group', 'aria-label': `${PART_KIND_TEXT[x.kind]} ${i + 1}: ${x.label || x.text}` }, fields);
  }

  /**
   * A device's "Group / location": its own section, never folded (a plain titled card, like the Identity's fields), because
   * where a device sits is the first thing to know about it. A guest without a group of its own shows its host's.
   */
  private locationGroup(base: Path, guest: boolean, o: EntityKind): HTMLElement {
    const doc = this.doc;
    return this.group('Group / location', [guest && !doc.get(base.concat('group')) ? this.guestLocationField(base) : this.refField(base.concat('group'), 'Group / location', o, this.ids('group'))], 'location');
  }

  /**
   * The folded "Port placement" section of a device: its tier, the edges its ports may sit on in the Physical view and its
   * own port's side in the Logical view. The summary names all of it; the section opens on its own only for the two port
   * keys (the tier shows in the summary and is written in most models). data-group stays "placement".
   */
  private placementGroup(base: Path, o: EntityKind): HTMLElement {
    const doc = this.doc;
    const dev = doc.text(base.concat('id')) || '';
    const allowed = this.allowedSides(base);
    // (a guest has no port of its own to place)
    const guest = !!this.capsAt(base[1] as number).canBeGuest && doc.get(base.concat('port_sides')) === undefined;
    const box = this.e('div', { class: 'port-sides-box', role: 'group', 'aria-label': 'Edges the ports may sit on in the Physical view' });
    for (const x of SIDES) {
      const id = `ps-${nextUid()}`;
      const cb = this.e('input', { type: 'checkbox', id, 'data-t': 'port-sides', 'data-dev': dev, 'data-side': x }) as HTMLInputElement;
      cb.checked = allowed.indexOf(x) >= 0;
      box.appendChild(this.e('label', { class: 'check', for: id }, [cb, ` ${x[0].toUpperCase()}${x.slice(1)}`]));
    }
    const ports = this.field('Ports on', box, base.concat('port_sides'), 'The Physical view puts this device’s ports only on the ticked edges.');
    if (this.sidesRefused === dev) ports.appendChild(this.issueMsg({ severity: 'warning', line: 0, path: '', message: 'At least one edge must stay ticked: the ports need a place. Tick another one first.' }));
    const sel = this.e('select', { 'data-t': 'logical-side', 'data-dev': dev, 'data-iface': '' }) as HTMLSelectElement;
    sel.appendChild(this.e('option', { value: '' }, ['Automatic']));
    for (const x of LOGICAL_SIDES) sel.appendChild(this.e('option', { value: x }, [x === 'left' ? 'Left' : 'Right']));
    const cur = doc.text(base.concat('logical_side')) || '';
    if (cur && LOGICAL_SIDES.indexOf(cur as LogicalSide) < 0) sel.appendChild(this.e('option', { value: cur }, [cur + ' (not a side)']));
    sel.value = cur;
    if (!cur) sel.classList.add('unset');
    const own = this.field('Logical view: own port on', sel, base.concat('logical_side'), 'The side of its box where relations bound to the device itself attach.');
    const tier = doc.text(base.concat('tier'));
    const sum = `tier ${tier || 'auto'}${guest ? '' : allowed.length === 4 ? ' · ports on every edge' : ' · ports ' + allowed.join(', ')}${cur ? ' · own port ' + cur : ''}`;
    const g = this.group(
      'Port placement',
      [this.intField(base.concat('tier'), 'Tier (0–9)', o, 'Row in the physical view (0 = top). Empty: automatic.'), guest ? null : ports, own],
      'placement',
      sum,
    );
    if (doc.get(base.concat('port_sides')) !== undefined || cur) g.setAttribute('open', '');
    return g;
  }

  /** An interface's (or opaque port's) side in the Physical view (logical false) or in the Logical view (true): Automatic or an edge. */
  private sideField(devIndex: number, p: Path, id: string, logical: boolean): HTMLElement {
    const doc = this.doc;
    const dev = doc.text(['devices', devIndex, 'id']) || '';
    const key = logical ? 'logical_side' : 'side';
    const list: readonly string[] = logical ? LOGICAL_SIDES : SIDES;
    const sel = this.e('select', { 'data-t': logical ? 'logical-side' : 'port-side', 'data-dev': dev, 'data-iface': id, 'aria-label': `Side in the ${logical ? 'Logical' : 'Physical'} view of ${dev} ${id}`.trim() }) as HTMLSelectElement;
    sel.appendChild(this.e('option', { value: '' }, ['Automatic']));
    for (const x of list) sel.appendChild(this.e('option', { value: x }, [x[0].toUpperCase() + x.slice(1)]));
    const cur = doc.text(p.concat(key)) || '';
    if (cur && list.indexOf(cur) < 0) sel.appendChild(this.e('option', { value: cur }, [cur + ' (not a side)']));
    sel.value = cur;
    if (!cur) sel.classList.add('unset');
    const f = this.field(logical ? 'Side in the logical view' : 'Side in the physical view', sel, p.concat(key), logical ? 'Left or right of its box. Automatic: where its relations lead. Drag its port to set it.' : 'Which edge of the device its cable ends sit on. Drag its port to set it.');
    if (!logical && cur && SIDES.indexOf(cur as Side) >= 0) {
      const allowed = this.allowedSides(['devices', devIndex]);
      if (allowed.indexOf(cur as Side) < 0) f.appendChild(this.e('div', { class: 'help side-note' }, [`Outside this device’s “Ports on” (${allowed.join(', ')}): the port’s own side wins.`]));
    }
    return f;
  }

  private intField(p: Path, label: string, order: string, help?: string, placeholder?: string): HTMLElement {
    const val = this.doc.text(p) || '';
    return this.field(label, this.input(p, 'int', val, { 'data-o': order, inputmode: 'numeric', ...(placeholder ? { placeholder } : {}) }), p, help);
  }

  private selectEl(p: Path, t: string, order: string, options: string[], current: string, emptyLabel: string, extra: { [k: string]: string } = {}): HTMLSelectElement {
    const s = this.e('select', { 'data-p': J(p), 'data-t': t, 'data-o': order, ...extra }) as HTMLSelectElement;
    s.appendChild(this.e('option', { value: '' }, [emptyLabel]));
    const opts = options.slice();
    if (current && opts.indexOf(current) < 0) s.appendChild(this.e('option', { value: current }, [current + ' (missing!)']));
    for (const o of opts) s.appendChild(this.e('option', { value: o }, [o]));
    s.value = current;
    if (!current) s.classList.add('unset');
    return s;
  }

  /** A switch's layer in the object list: "L2" / "L3" beside its name (its accessible text says it in full). */
  /**
   * What a cable's two ports carry, in the Objects list: their diagram tags
   * ("A 10", "T 10,20 · N 10"), once when both ends agree; ⚠ when they
   * disagree. The words are in the text (and spelled out for screen readers),
   * not in a colour.
   */
  private linkVlanTag(id: string | null | undefined): HTMLElement | null {
    const model = this.doc.result.model;
    const l = model && id ? model.index.links.get(id) : undefined;
    if (!model || !l) return null;
    const a = endTagText(model, l.a);
    const b = endTagText(model, l.b);
    if (!a && !b) return null;
    const mm = tagMismatch(model, l);
    const words = (e: typeof l.a): string => portBadgeText(endL2(model, e)) || 'no VLANs';
    const said = a === b ? `${words(l.a)} at both ends` : `${words(l.a)} at ${l.a.device}, ${words(l.b)} at ${l.b.device}`;
    return this.e('span', { class: 'ol-vlan' + (mm ? ' mismatch' : ''), 'data-vlans': a === b ? a : `${a}|${b}`, title: (mm ? '⚠ ' + tagMismatchText(mm) + ' — ' : '') + said }, [
      this.e('span', { 'aria-hidden': 'true' }, [(mm ? '⚠ ' : '') + (a === b ? a : `${a || '–'} ⟷ ${b || '–'}`)]),
      this.e('span', { class: 'sr-only' }, [` (VLANs: ${said}${mm ? '; they disagree' : ''})`]),
    ]);
  }

  private layerTag(devIndex: number): HTMLElement | null {
    const doc = this.doc;
    if (!this.capsAt(devIndex).switchFeatures && doc.switchKind(devIndex) !== 'unmanaged') return null;
    const kind = doc.switchKind(devIndex);
    const [cls, short, long] = kind === 'unmanaged' ? [' um', 'UM', 'Unmanaged switch'] : doc.text(['devices', devIndex, 'layer3']) === 'true' ? [' l3', 'L3', 'Layer 3 switch'] : ['', 'L2', 'Layer 2 switch'];
    return this.e('span', { class: 'ol-layer' + cls, title: long }, [this.e('span', { 'aria-hidden': 'true' }, [short]), this.e('span', { class: 'sr-only' }, [` (${long})`])]);
  }

  /**
   * A switch's layer (Layer 2, Layer 3 or unmanaged), or whether a VM routes for others (`layer3: true`): one choice
   * each. `layer3` on another type is under "Not used by this device".
   */
  private layer3Field(base: Path, devIndex: number): HTMLElement | null {
    const doc = this.doc;
    const type = doc.text(base.concat('type')) || '';
    const on = doc.text(base.concat('layer3')) === 'true';
    const kind = doc.switchKind(devIndex);
    if (kind) return this.switchKindField(base, devIndex, kind);
    if (!layer3Option(type)) return null;
    // a VM: a host, or a virtual router or firewall, one choice as on a switch
    const lid = `vk-label-${devIndex}`;
    const opts: Array<[string, string, string]> = [
      ['host', 'Host', 'Has its addresses and a default gateway; routes nothing for others'],
      ['router', 'Virtual router or firewall (Layer 3)', 'Routes between its networks: routing protocols, a policy, NAT'],
    ];
    const f = this.e('div', { class: 'field switch-kind layer3-field', 'data-p': J(base.concat('layer3')) }, [
      this.e('span', { class: 'sk-label', id: lid }, ['The VM is a']),
      this.e('span', { class: 'sk-opts', role: 'radiogroup', 'aria-labelledby': lid }, opts.map(([v, label, tip]) => {
        const b = this.e('input', { type: 'radio', name: `vm-kind-${devIndex}`, value: v, 'data-act': 'layer3', 'data-index': String(devIndex), title: tip }) as HTMLInputElement;
        b.checked = (v === 'router') === on;
        return this.e('label', { class: 'check', title: tip }, [b, ' ' + label]);
      })),
    ]);
    for (const is of doc.issuesAt(base.concat('layer3'))) f.appendChild(this.issueMsg(is));
    return f;
  }

  /**
   * What a switch is: Layer 2, Layer 3 or unmanaged, one choice (`layer3` and `unmanaged` are never written
   * together). A change that takes something away asks first and lists it.
   */
  private switchKindField(base: Path, devIndex: number, kind: SwitchKind): HTMLElement {
    const doc = this.doc;
    const lid = `sk-label-${devIndex}`;
    const opts: Array<[SwitchKind, string, string]> = [
      ['l2', 'Layer 2 (managed)', 'Switches frames in its VLANs; routes nothing'],
      ['l3', 'Layer 3 (managed)', 'Routes between its VLANs and subnets too: routing protocols, gateways'],
      ['unmanaged', 'Unmanaged', 'No configuration: no VLANs, no addresses, no services; it forwards every frame'],
    ];
    const f = this.e('div', { class: 'field switch-kind', 'data-p': J(base.concat(kind === 'unmanaged' ? 'unmanaged' : 'layer3')) }, [
      this.e('span', { class: 'sk-label', id: lid }, ['Switch']),
      this.e('span', { class: 'sk-opts', role: 'radiogroup', 'aria-labelledby': lid }, opts.map(([v, label, tip]) => {
        const b = this.e('input', { type: 'radio', name: `switch-kind-${devIndex}`, value: v, 'data-act': 'switch-kind', 'data-index': String(devIndex), title: tip }) as HTMLInputElement;
        b.checked = v === kind;
        return this.e('label', { class: 'check', title: tip }, [b, ' ' + label]);
      })),
    ]);
    for (const k of ['layer3', 'unmanaged']) for (const is of doc.issuesAt(base.concat(k))) f.appendChild(this.issueMsg(is));
    return f;
  }

  /**
   * A server's network services (`services:`): two checkboxes, DHCP server
   * and DNS server, both off by default. An enabled one shows what it still
   * needs as errors (nothing is chosen for the user): a DHCP server its
   * scopes (network, range, gateway, DNS servers; lease time, exclusions,
   * reservations, domain), a DNS server its zones (the records the model's
   * DNS names give, read-only with their source, and its own A, AAAA and
   * CNAME records), its listening address, forwarders and reverse zones.
   * Each scope and zone has its collapsed Simulation subsection.
   */
  private netServicesGroup(base: Path, devIndex: number): HTMLElement | null {
    const doc = this.doc;
    const sp = base.concat('services');
    const node = doc.get(sp);
    const like = { ...this.likeAt(base), wireless: doc.get(sp.concat('wireless')) ? true : undefined };
    if (!SERVICES.some((x) => x.id !== 'separation' && serviceEligibility(x, like) === null) && !node) return null;
    const dev = doc.text(base.concat('id')) || '';
    const model = doc.result.model;
    const kids: Array<HTMLElement | null> = [];
    /** may it run the service? (one its file has and it can't run is under "Not used by this device") */
    const runs = (id: string): boolean => serviceEligibility(serviceDef(id) as SvcDef, like) === null;
    const note = (path: Path): void => {
      for (const is of doc.issuesAt(path, true)) kids.push(this.issueMsg(is));
    };
    note(sp);
    // a built-in kind of service it runs (FORM-8): a card like every other service, folded to a summary line, with
    // its Remove (×); one it doesn't run is an entry of Add service… (no standing checkbox)
    type Own = 'dhcp' | 'dns' | 'hypervisor' | 'container_engine';
    const card = (id: Own, label: string, sum: string, body: Array<HTMLElement | null>): HTMLElement => {
      const ck = J(sp.concat(id));
      const c = this.e('details', { class: 'card svc-fold', 'data-svc-card': id, 'data-card': ck }, [
        this.e('summary', {}, [
          this.e('span', { class: 'card-title' }, [[label, sum].filter((x) => !!x).join(' · ')]),
          this.useToggle('netsvc-off', devIndex, id, label, dev, `Turn the ${label} off (asks first when it has values)`),
        ]),
        supportNote(this.d, (serviceDef(id) as SvcDef).support, label, (serviceDef(id) as SvcDef).help),
        ...body,
      ]);
      if (this.open.has(ck) || c.querySelector('.field-err, .field-warn, .field.invalid')) c.setAttribute('open', '');
      return c;
    };
    const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
    const dhcp = runs('dhcp') ? doc.get(sp.concat('dhcp')) : undefined;
    if (dhcp) {
      const body: Array<HTMLElement | null> = [];
      const lp = sp.concat('dhcp', 'scopes');
      const n = doc.get(lp);
      const scopes = n && n.kind === 'seq' ? n.items : [];
      const at = kids.length;
      note(sp.concat('dhcp'));
      note(lp);
      body.push(...kids.splice(at));
      scopes.forEach((_it, k) => body.push(this.scopeCard(lp.concat(k), dev, k, model)));
      body.push(this.e('div', { class: 'field' }, [this.e('button', { type: 'button', class: 'mini', 'data-act': 'add-svc-item', 'data-p': J(lp), 'data-what': 'scope' }, ['+ Add scope'])]));
      kids.push(card('dhcp', 'DHCP server', count(scopes.length, 'scope', 'scopes'), body));
    }
    const dns = runs('dns') ? doc.get(sp.concat('dns')) : undefined;
    if (dns) {
      const dp = sp.concat('dns');
      const body: Array<HTMLElement | null> = [];
      const at = kids.length;
      note(dp);
      note(dp.concat('zones'));
      body.push(...kids.splice(at));
      const own = this.serviceAddrs(null, dev).map((x) => x.a);
      body.push(this.withHelpers(this.textField(dp.concat('listen'), 'Listening address', 'dnsService', 'text', undefined, 'One of its addresses; empty: all of them.', 'all its addresses'), dp.concat('listen'), 'text', own.map((a) => ({ value: a, label: a, title: `Listen on ${a} only` })), 'listening address', dev));
      const zp = dp.concat('zones');
      const zn = doc.get(zp);
      const zitems = zn && zn.kind === 'seq' ? zn.items : [];
      zitems.forEach((_it, k) => body.push(this.zoneCard(zp.concat(k), dev, model)));
      body.push(this.e('div', { class: 'field' }, [this.e('button', { type: 'button', class: 'mini', 'data-act': 'add-svc-item', 'data-p': J(zp), 'data-what': 'zone' }, ['+ Add zone'])]));
      body.push(this.listField(dp.concat('forwarders'), 'Forwarders', 'dnsService', '9.9.9.9', 'Asked for names outside its zones (a DNS server of the model; else SERVFAIL).'));
      body.push(this.listField(dp.concat('reverse_zones'), 'Reverse zones (PTR)', 'dnsService', '10.10.0.0/16', 'Networks it answers PTR queries for.'));
      kids.push(card('dns', 'DNS server', count(zitems.length, 'zone', 'zones') + (doc.text(dp.concat('listen')) ? ` · on ${doc.text(dp.concat('listen'))}` : ''), body));
    }
    // the Hypervisor (a server) and the Container engine (a server or a VM): their own folded card (with its Remove),
    // with its guests (and + VM) in it
    const remove = (c: HTMLElement, id: Own, label: string, guests: HTMLElement): HTMLElement => {
      c.appendChild(guests);
      (c.querySelector(':scope > summary') as HTMLElement).appendChild(this.useToggle('netsvc-off', devIndex, id, label, dev, `Turn the ${label} off (asks first when it has values)`));
      return c;
    };
    if (runs('hypervisor') && doc.get(sp.concat('hypervisor'))) kids.push(remove(this.hypervisorCard(sp.concat('hypervisor'), dev, devIndex), 'hypervisor', 'Hypervisor', this.guestsField(dev, devIndex, 'vm')));
    if (runs('container_engine') && doc.get(sp.concat('container_engine'))) kids.push(remove(this.engineCard(sp.concat('container_engine'), dev, devIndex), 'container_engine', 'Container engine', this.guestsField(dev, devIndex, 'container')));
    // its applications: each a collapsed entry, with Add application
    if (runs('applications') && doc.get(sp.concat('applications'))) kids.push(this.applicationsCard(devIndex));
    // the other services of the registry it runs (a router's Wireless access among them), then Add service…
    const builtIn = builtInServices(like).map((x) => x.id);
    for (const def of SERVICES) {
      if (OWN_UI.indexOf(def.id) >= 0 || builtIn.indexOf(def.id) >= 0 || !doc.get(sp.concat(def.id)) || serviceEligibility(def, like) !== null || ownCategory(def.id, like)) continue;
      kids.push(this.serviceCardGeneric(sp.concat(def.id), def, devIndex));
    }
    kids.push(offRows(this.d, { rows: this.offServices(devIndex, like), what: 'services', act: 'service-on', devIndex, device: dev, isOpen: (k) => this.open.has(k) }));
    return this.group('Services', kids, 'netservices');
  }

  /**
   * Applications (`services.applications`): each a collapsed entry with its
   * one-line summary ("Management · TCP listener · 443"); opened: its id,
   * name and profile, the profile's basic fields, and its other fields in
   * a collapsed Advanced section; Duplicate and Remove. Add application
   * appends one and focuses its profile (nothing is chosen for it).
   */
  private applicationsCard(devIndex: number): HTMLElement {
    const doc = this.doc;
    const lp = doc.appsPath(devIndex);
    const n = doc.get(lp);
    const items = n && n.kind === 'seq' ? n.items : [];
    const def = serviceDef('applications') as SvcDef;
    const names = items.map((_it, k) => doc.text(lp.concat(k, 'name')) || doc.text(lp.concat(k, 'id')) || '').filter((x) => !!x);
    const ck = J(lp);
    const card = this.e('details', { class: 'card svc-card svc-fold', 'data-svc-card': 'applications', 'data-card': ck }, [
      this.e('summary', { class: 'svc-head' }, [
        this.e('span', { class: 'svc-name card-title' }, [[`Applications (${items.length})`, names.slice(0, 2).join(', ') + (names.length > 2 ? ` +${names.length - 2}` : '')].filter((x) => !!x).join(' · ')]),
        this.useToggle('remove-service', devIndex, 'applications', 'Applications', this.devName(devIndex), 'Turn Applications off (asks first: its applications go)'),
      ]),
      supportNote(this.d, def.support, def.label, 'TCP, UDP and MQTT behaviour; a name such as “Modbus TCP” only labels it.'),
    ]);
    if (this.open.has(ck) || doc.issuesAt(lp, true).length) card.setAttribute('open', '');
    for (const is of doc.issuesAt(lp, true)) card.appendChild(this.issueMsg(is));
    items.forEach((_it, k) => card.appendChild(this.appEntry(devIndex, k)));
    card.appendChild(this.e('div', { class: 'field' }, [this.e('button', { type: 'button', class: 'mini', 'data-act': 'add-app', 'data-index': String(devIndex) }, ['+ Add application'])]));
    return card;
  }

  /** One application: its summary; opened, its fields (basic, then Advanced), Duplicate and Remove. */
  private appEntry(devIndex: number, k: number): HTMLElement {
    const doc = this.doc;
    const p = doc.appsPath(devIndex).concat(k);
    const dev = doc.text(['devices', devIndex, 'id']) || '';
    const v = this.valuesAt(p);
    const id = doc.text(p.concat('id')) || '';
    const portText = doc.text(p.concat('port'));
    const summary = appSummary({ id, name: doc.text(p.concat('name')), profile: doc.text(p.concat('profile')), port: portText !== undefined && /^[0-9]+$/.test(portText) ? Number(portText) : undefined, peer: doc.text(p.concat('peer')), broker: doc.text(p.concat('broker')), publish: this.listTexts(p.concat('publish')), subscribe: this.listTexts(p.concat('subscribe')) });
    const iss = doc.issuesAt(p);
    const errs = iss.filter((i) => i.severity === 'error').length;
    const card = this.e('details', { class: 'card app-card' + (errs ? ' has-err' : ''), 'data-card': J(p), 'data-app': id });
    if (this.open.has(J(p))) card.setAttribute('open', '');
    card.appendChild(this.e('summary', {}, [this.e('span', { class: 'card-title' }, [summary]), iss.length ? this.badge(errs, iss.length - errs) : null]));
    const o = 'application';
    card.appendChild(this.field('Id *', this.input(p.concat('id'), 'app-id', id, { required: '' }), p.concat('id'), `Unique on ${dev || 'the device'}; others name it ${dev || 'device'}/${id || 'id'}. Renaming updates them.`));
    const shown = APP_PARAMS.filter((x) => x.key !== 'id' && (!x.when || x.when(v)));
    for (const prm of shown.filter((x) => !x.advanced)) card.appendChild(this.appParamField(p, prm, devIndex, o));
    const adv = shown.filter((x) => x.advanced);
    if (adv.length && v.profile) {
      const ap = p.concat('#advanced');
      const set = adv.filter((x) => doc.get(p.concat(x.key)) !== undefined).length;
      const advErr = adv.some((x) => doc.issuesAt(p.concat(x.key)).some((i) => i.severity === 'error'));
      const box = this.e('details', { class: 'adv-section', 'data-card': J(ap) });
      if (this.open.has(J(ap)) || advErr) box.setAttribute('open', '');
      box.appendChild(this.e('summary', {}, [`Advanced${set ? ` (${set} set)` : ''}`]));
      box.appendChild(this.e('p', { class: 'help' }, ['Empty fields take the profile’s modelling defaults (their placeholders).']));
      for (const prm of adv) box.appendChild(this.appParamField(p, prm, devIndex, o));
      card.appendChild(box);
    }
    for (const is of iss.filter((x) => !x.key && doc.pathOf(x.node) !== null && J(doc.pathOf(x.node) as Path) === J(p))) card.appendChild(this.issueMsg(is));
    card.appendChild(
      this.e('div', { class: 'app-actions' }, [
        this.e('button', { type: 'button', class: 'mini', 'data-act': 'dup-app', 'data-index': String(devIndex), 'data-k': String(k), title: `Duplicate ${id}` }, ['Duplicate']),
        this.e('button', { type: 'button', class: 'mini danger', 'data-act': 'del-app', 'data-index': String(devIndex), 'data-k': String(k), title: `Remove ${id}`, 'aria-label': `Remove the application ${id}` }, ['Remove']),
      ]),
    );
    return card;
  }

  /** A field of an application: its peer and broker with what the model offers, its topic lists; the others as a service's. */
  private appParamField(p: Path, prm: SvcParam, devIndex: number, o: string): HTMLElement {
    const doc = this.doc;
    const model = doc.result.model;
    const dev = doc.text(['devices', devIndex, 'id']) || '';
    const fp = p.concat(prm.key);
    const req = typeof prm.required === 'function' ? prm.required(this.valuesAt(p)) : !!prm.required;
    const label = prm.label + (req ? ' *' : '');
    if (prm.key === 'profile') {
      const sel = this.labelledSelect(fp, o, APP_PROFILES.map((x) => [x.id, x.label] as [string, string]), 'Select a profile');
      sel.setAttribute('data-t', 'app-profile');
      const prof = appProfile(doc.text(fp));
      const f = this.field(label, sel, fp, (prof || { help: prm.help }).help);
      if (prof) f.appendChild(supportNote(this.d, prof.support, prof.label));
      return f;
    }
    if (prm.key === 'peer') {
      // the listeners of the other devices this profile can talk to, then the devices
      const prof = appProfile(doc.text(p.concat('profile')));
      const apps: string[] = [];
      for (const d of model ? model.devices : []) for (const a of d.applications || []) if (d.id !== dev && prof && prof.peerProfiles.indexOf(a.profile) >= 0) apps.push(`${d.id}/${a.id}`);
      return this.textField(fp, label, o, 'text', apps.concat(this.ids('device').filter((x) => x !== dev)), prm.help, apps[0] || prm.placeholder);
    }
    if (prm.key === 'broker') {
      const brokers = model ? model.devices.filter((d) => !!d.appServices && d.appServices.has('mqtt_broker')).map((d) => d.id) : [];
      return this.field(label, this.selectEl(fp, 'text', o, brokers, doc.text(fp) || '', brokers.length ? 'Select the broker' : 'No device runs an MQTT broker'), fp, prm.help);
    }
    if (prm.key === 'client_id') return this.textField(fp, label, o, 'text', undefined, prm.help, `${dev}-${doc.text(p.concat('id')) || 'app'}`);
    if (prm.type === 'topics') return this.listField(fp, label, o, prm.placeholder || 'a/topic', prm.help);
    if (prm.key === 'description') return this.textField(fp, label, o, 'textarea', undefined, prm.help);
    return this.svcParamField(p, prm, o, devIndex);
  }

  /** A service's switch turned on: its block is written, nothing is chosen for it, its card opens with the focus at what it needs first. */
  private turnServiceOn(devIndex: number, id: string, from: HTMLElement): void {
    const doc = this.doc;
    const def = serviceDef(id);
    if (!def) return;
    const p: Path = ['devices', devIndex, 'services', id];
    const dev = this.devName(devIndex);
    if (id === 'applications') {
      const k = doc.addApplication(devIndex);
      this.didCreate(p.concat(k, 'profile'), `Application ${doc.text(p.concat(k, 'id')) || ''} added to ${dev}: choose its profile.`, from);
      return;
    }
    if (id === 'dhcp' || id === 'dns' || id === 'hypervisor' || id === 'container_engine') doc.setNetService(devIndex, id, true);
    else doc.addBlock(p, def.label);
    if (id === 'vpn') this.open.add('grp|vpn');
    this.didCreate(p, `${def.label} on for ${dev}: fill in what it needs (nothing is chosen for you).`, from);
  }

  /**
   * A service's switch turned off: its block goes. Whenever values go with it, or something else then names a service that
   * is gone (its guests, wireless connections, access points), it asks first and lists them; one undo step.
   */
  private async turnServiceOff(devIndex: number, id: string): Promise<void> {
    const doc = this.doc;
    const def = serviceDef(id);
    const label = def ? def.label : id;
    const dev = this.devName(devIndex);
    const plan = doc.appServiceRemoval(devIndex, id);
    if (plan.values.length || plan.kept.length) {
      const list = (xs: string[]): HTMLElement => this.e('ul', { class: 'removal-list' }, xs.map((x) => this.e('li', {}, [x])));
      const body: Array<string | HTMLElement> = [];
      if (plan.values.length) body.push('Its configuration goes with it:', list(plan.values));
      if (plan.kept.length) body.push('These stay and are reported until you change them:', list(plan.kept));
      body.push('You can undo this with Ctrl+Z.');
      const a = await this.host.dialog({ help: 'services-wifi', title: `Turn ${label} off on ${dev}?`, body: body as unknown as string[], buttons: [{ label: 'Cancel', value: 'cancel' }, { label: 'Turn off', value: 'go', kind: 'danger' }] });
      if (a !== 'go') {
        this.host.changed();
        return;
      }
    }
    if (id === 'dhcp' || id === 'dns' || id === 'hypervisor' || id === 'container_engine') doc.setNetService(devIndex, id, false);
    else doc.removeService(devIndex, id, label);
    this.host.changed(`${label} is off on ${dev}${plan.values.length ? '; its configuration was removed' : ''}.`);
  }

  /**
   * The services a device could run and does not, in the registry's order: each gets an Off line. NAT has a
   * category of its own where its rules apply; a built-in function is never off.
   */
  private offServices(devIndex: number, like: DeviceLike): OffRow[] {
    const sp: Path = ['devices', devIndex, 'services'];
    const own = (id: string): boolean => id === 'separation' || ownCategory(id, like);
    return SERVICES.filter((x) => !own(x.id) && !this.doc.get(sp.concat(x.id)) && !isBuiltIn(x, like) && serviceEligibility(x, like) === null).map((x) => ({ id: x.id, label: x.label, line: x.help }));
  }

  /**
   * A service's card from its parameters' definitions (model/service-registry.ts):
   * a field per parameter by its type, its lists as cards; a remove button
   * unless it is built in.
   */
  private serviceCardGeneric(p: Path, def: SvcDef, devIndex: number): HTMLElement {
    const doc = this.doc;
    // one pattern for every service (FORM-8): a card folded to a summary line (what is set, how many list items), with its switch
    const head = this.e('summary', { class: 'svc-head' }, [
      this.e('span', { class: 'svc-name card-title' }, [[def.label, ...(def.id === 'wireless' ? [wirelessSummary(this.kitOf(devIndex))] : this.serviceSaid(p, def))].join(' · ')]),
      this.useToggle('remove-service', devIndex, def.id, def.label, doc.text(['devices', devIndex, 'id']) || '', `Turn ${def.label} off (asks first when it has values)`),
    ]);
    const ck = J(p);
    const card = this.e('details', { class: 'card svc-card svc-fold', 'data-svc-card': def.id, 'data-card': ck }, [head, supportNote(this.d, def.support, def.label, def.help), ...this.serviceFields(p, def, devIndex, false)]);
    if (this.open.has(ck) || doc.issuesAt(p, true).length) card.setAttribute('open', '');
    return card;
  }

  /** What is set of a service, for its summary line: its first values by name, then how many entries its lists have. */
  private serviceSaid(p: Path, def: SvcDef): string[] {
    const doc = this.doc;
    const said = (x: SvcParam): string => {
      const name = (y: string): string => {
        // (an option's name without its explanation: "NFS (TCP 2049)")
        const q = (x.options || []).find((z) => z.id === y);
        return q ? q.label.split(' (')[0] : y;
      };
      const v = doc.text(p.concat(x.key));
      if (v) return name(v);
      const many = this.listTexts(p.concat(x.key)).map(name);
      return many.slice(0, 3).join(', ') + (many.length > 3 ? ` +${many.length - 3}` : '');
    };
    const lists = (def.lists || []).map((l) => this.itemsAt(p.concat(l.key))).map((n, k) => (n ? plural(n, (def.lists as SvcList[])[k].item) : ''));
    return def.params.filter((x) => !x.advanced && x.type !== 'secret').map(said).filter((x) => !!x).slice(0, 2).concat(lists.filter((x) => !!x));
  }

  /** A service's fields from its parameters' definitions; `note`: its support note first (a built-in function has no card to carry it). */
  private serviceFields(p: Path, def: SvcDef, devIndex: number, note = true): HTMLElement[] {
    if (def.id === 'wireless') return wirelessFields(this.kitOf(devIndex));
    const doc = this.doc;
    const order = def.id;
    const card = this.e('div');
    if (note) card.appendChild(supportNote(this.d, def.support, def.label));
    // a managed network device has one list of NTP servers, in its Configuration: the service's own shows only while it is written
    const oneList = def.id === 'ntp' && !!settingsClass({ type: doc.text(['devices', devIndex, 'type']) || '' });
    // (a value that does not apply here shows only while it is written, with its problem)
    const vals = this.valuesAt(p);
    for (const prm of def.params.filter((x) => !x.advanced && (!x.when || x.when(vals) || doc.get(p.concat(x.key)) !== undefined))) {
      if (oneList && prm.key === 'upstreams') {
        if (doc.get(p.concat('upstreams')) === undefined) {
          card.appendChild(this.derivedField('Upstream servers', 'ntp-one-list', [this.e('button', { type: 'button', class: 'ref', 'data-act': 'ntp-servers', 'data-index': String(devIndex) }, ['NTP servers'])], 'Set in its Configuration, under Monitoring.'));
          continue;
        }
        // (never required here: the one list is the Configuration's)
        const f = this.svcParamField(p, { ...prm, required: false }, order, devIndex);
        const why = doc.ntpMoveProblem(devIndex);
        f.appendChild(this.e('div', { class: 'helpers' }, [this.e('button', { type: 'button', class: 'mini', 'data-act': 'ntp-move', 'data-index': String(devIndex), title: why || 'Adds them to NTP servers in its Configuration and removes them here (one step)', ...(why ? { disabled: '' } : {}) }, ['Move to NTP servers'])]));
        if (why) f.appendChild(this.e('p', { class: 'muted small' }, [why]));
        card.appendChild(f);
        continue;
      }
      card.appendChild(this.svcParamField(p, prm, order, devIndex));
    }
    const derived = this.derivedClients(def.id, devIndex);
    if (derived) card.appendChild(derived);
    // what is seldom changed (modelling defaults, timers): collapsed until opened, open while one of them has an error
    // (what keeps a clock's time stands with its references)
    const clock = (def.lists || []).some((l) => l.key === 'reference');
    const adv = def.params.filter((x) => x.advanced && !(clock && CLOCK_KEYS.indexOf(x.key) >= 0) && (!x.when || x.when(this.valuesAt(p))));
    if (clock) {
      const g = referenceGroup(this.kitOf(devIndex), p, def.id, def.params.filter((x) => CLOCK_KEYS.indexOf(x.key) >= 0).map((x) => this.svcParamField(p, x, order, devIndex)));
      if (g) card.appendChild(g);
    }
    if (adv.length) {
      const ap = p.concat('#advanced');
      const set = adv.filter((x) => doc.get(p.concat(x.key)) !== undefined).length;
      const box = this.e('details', { class: 'adv-section', 'data-card': J(ap) });
      if (this.open.has(J(ap)) || adv.some((x) => doc.issuesAt(p.concat(x.key)).some((i) => i.severity === 'error'))) box.setAttribute('open', '');
      box.appendChild(this.e('summary', {}, [`Advanced${set ? ` (${set} set)` : ''}`]));
      for (const prm of adv) box.appendChild(this.svcParamField(p, prm, order, devIndex));
      card.appendChild(box);
    }
    for (const l of def.lists || []) {
      if (l.key === 'reference') continue; // (its own group, above)
      const lp = p.concat(l.key);
      const ln = doc.get(lp);
      const n = ln && ln.kind === 'seq' ? ln.items.length : 0;
      const fits = !l.when || l.when(vals);
      if (!fits && ln === undefined) continue;
      for (const x of [...doc.issuesAt(lp)].filter(() => !n)) card.appendChild(this.issueMsg(x));
      for (let j = 0; j < n; j++) {
        const ip = lp.concat(j);
        // a list item (a NAT rule …): folded to a summary row of its values, like a scope or an interface
        const vals = l.params.map((x) => doc.text(ip.concat(x.key))).filter((x): x is string => !!x).slice(0, 4);
        const sk = J(ip);
        const sub = this.e('details', { class: 'card svc-item', 'data-card': sk }, [
          this.e('summary', {}, [this.e('span', { class: 'card-title' }, [[`${l.item.charAt(0).toUpperCase() + l.item.slice(1)} ${j + 1}`].concat(vals).join(' · ')]), this.e('button', { type: 'button', class: 'mini danger', 'data-act': 'del-item', 'data-p': J(ip), title: `Delete this ${l.item}`, 'aria-label': `Delete ${l.item} ${j + 1}` }, ['×'])]),
        ]);
        for (const prm of l.params) sub.appendChild(this.svcParamField(ip, prm, order, devIndex));
        if (this.open.has(sk) || doc.issuesAt(ip, true).length) sub.setAttribute('open', '');
        card.appendChild(sub);
      }
      if (fits) card.appendChild(this.e('div', { class: 'field' }, [this.e('button', { type: 'button', class: 'mini', 'data-act': 'add-svc-item', 'data-p': J(lp), 'data-what': l.item }, [`+ Add ${l.item}`])]));
    }
    return Array.prototype.slice.call(card.children) as HTMLElement[];
  }

  /** Devices as links that select them, each with what to say after it. */
  private deviceLinks(list: ReadonlyArray<{ id: string; note?: string }>): Array<Node | string> {
    const out: Array<Node | string> = [];
    list.forEach((x, k) => {
      if (k) out.push(', ');
      out.push(this.e('button', { type: 'button', class: 'ref', 'data-goto': 'device:' + x.id }, [x.id]));
      if (x.note) out.push(this.e('span', { class: 'muted small' }, [` (${x.note})`]));
    });
    return out;
  }

  /**
   * What other devices say about a service this device runs, read-only: the access points that name a Wireless controller,
   * and the devices whose settings name this AAA, syslog or NTP server. One that the service lists too says so: its entry
   * here is not needed.
   */
  private derivedClients(service: string, devIndex: number): HTMLElement | null {
    const model = this.doc.result.model;
    const dev = this.doc.text(['devices', devIndex, 'id']) || '';
    if (!model || !model.index.devices.has(dev)) return null;
    if (service === 'wireless_controller') {
      const aps = managedAccessPoints(model, dev);
      return this.derivedField('Managed access points', 'managed-aps', aps.length ? this.deviceLinks(aps.map((id) => ({ id }))) : [this.e('span', { class: 'muted' }, ['none: no access point names it as its controller'])], 'Chosen on the access point: Wireless access, Controller.');
    }
    if (service !== 'aaa' && service !== 'syslog' && service !== 'ntp') return null;
    const all: ServiceClient[] = service === 'ntp' ? ntpClients(model, dev) : serviceClients(model, dev, service);
    const named = all.filter((x) => x.settings);
    if (!named.length) return null;
    // (an NTP client's other entry is on the client itself, in its NTP service)
    const twice = service === 'ntp' ? 'also in its NTP service' : 'also in its settings: can be removed here';
    return this.derivedField('From their settings', 'settings-clients', this.deviceLinks(named.map((x) => ({ id: x.client, note: x.listed ? twice : undefined }))), 'Devices whose Configuration names this server.');
  }

  /** A field for one parameter of a service, by its type. */
  private svcParamField(base: Path, prm: SvcParam, order: string, devIndex: number): HTMLElement {
    const doc = this.doc;
    const p = base.concat(prm.key);
    const req = typeof prm.required === 'function' ? prm.required(this.valuesAt(base)) : !!prm.required;
    const label = prm.label + (req ? ' *' : '') + (prm.unsimulated ? ' (not simulated)' : '');
    const ifaces = doc.interfaceEntries(devIndex).filter((e) => e.id).map((e) => e.id as string);
    switch (prm.type) {
      case 'int':
      case 'port':
        return this.intField(p, label, order, prm.help, order === 'syslog' && prm.key === 'port' && doc.text(base.concat('transport')) === 'tls' ? String(SYSLOG_PORTS.tls) : prm.placeholder);
      case 'enum':
        return this.field(label, this.labelledSelect(p, order, (prm.options || []).filter((o) => order !== 'ptp' || this.ptpAllows(base, prm.key, o.id)).map((o) => [o.id, o.label]), order === 'ptp' ? this.ptpEmpty(base, prm.key) : 'Select'), p, prm.help);
      case 'bool':
        return this.field(label, this.selectEl(p, 'yesno', order, ['true', 'false'], doc.text(p) || '', 'not set'), p, prm.help);
      case 'addresses':
      case 'hosts':
      case 'prefixes':
        return this.listField(p, label, order, prm.placeholder || 'an address', prm.help);
      case 'devices':
        return this.chipsField(p, label, this.ids('device').filter((x) => x !== doc.text(['devices', devIndex, 'id'])), prm.help, 'Add a device');
      case 'interfaces':
        return this.chipsField(p, label, ifaces, prm.help, 'Add an interface');
      case 'interface':
        return this.field(label, this.selectEl(p, 'text', order, ifaces, doc.text(p) || '', 'Select interface'), p, prm.help);
      case 'opaque_port': {
        const opaque = doc.interfaceEntries(devIndex).filter((e) => !!e.id && doc.text(e.path.concat('stack')) === 'opaque').map((e) => e.id as string);
        return this.field(label, this.selectEl(p, 'text', order, opaque, doc.text(p) || '', 'none'), p, prm.help);
      }
      case 'portlist':
        return prm.options ? this.chipsField(p, label, prm.options.map((o) => o.id), prm.help, 'Add') : this.listField(p, label, order, prm.placeholder || 'tcp/443', prm.help);
      default:
        return this.textField(p, label, order, 'text', prm.suggestions ? (prm.suggestions as string[]) : undefined, prm.help, prm.placeholder);
    }
  }

  /** Can a PTP clock of its profile have this transport or delay mechanism? (what is written stays shown, with its error) */
  private ptpAllows(base: Path, key: string, value: string): boolean {
    const pr = PTP_PROFILES.find((x) => x.id === this.doc.text(base.concat('profile')));
    const list: readonly string[] | null = !pr ? null : key === 'transport' ? pr.transports : key === 'delay_mechanism' ? pr.delays : null;
    return !list || list.indexOf(value) >= 0 || this.doc.text(base.concat(key)) === value;
  }

  /** An empty choice of a PTP clock: what holds then, by its profile. */
  private ptpEmpty(base: Path, key: string): string {
    if (key === 'clock_step') return 'the device’s own';
    if (key !== 'transport' && key !== 'delay_mechanism') return 'Select';
    const m = ptpMode({ profile: this.doc.text(base.concat('profile')) });
    const o = key === 'transport' ? PTP_TRANSPORTS.find((x) => x.id === m.transport) : PTP_DELAYS.find((x) => x.id === m.delay);
    return `the profile’s: ${(o as { label: string }).label.replace(' (not simulated)', '')}`;
  }

  /** The written scalar values of a map, for the parameters whose need depends on the others. */
  private valuesAt(p: Path): { [k: string]: unknown } {
    const n = this.doc.get(p);
    const out: { [k: string]: unknown } = {};
    if (n && n.kind === 'map') n.entries.forEach((e, k) => (out[k] = scalarText(e.value) !== undefined ? scalarText(e.value) : true));
    return out;
  }

  // ------------------------------------------------- virtualization: guests, Hypervisor, Container engine

  /** A select of id / label pairs (the label shown, the id written), '' first; a value not offered is kept and marked. */
  private pairSelect(p: Path, order: string, opts: ReadonlyArray<{ id: string; label: string }>, empty: string, aria: string, t = 'text'): HTMLSelectElement {
    const cur = this.doc.text(p) || '';
    const sel = this.e('select', { 'data-p': J(p), 'data-t': t, 'data-o': order, 'aria-label': aria }) as HTMLSelectElement;
    sel.appendChild(this.e('option', { value: '' }, [empty]));
    if (cur && !opts.some((x) => x.id === cur)) sel.appendChild(this.e('option', { value: cur }, [cur + ' (not offered)']));
    for (const x of opts) sel.appendChild(this.e('option', { value: x.id }, [x.label]));
    sel.value = cur;
    if (!cur) sel.classList.add('unset');
    return sel;
  }

  /**
   * A guest's host: a picker that offers only the devices that can run it
   * (a VM: servers with the Hypervisor service; a container: servers and
   * VMs with the Container engine service). Required: nothing is chosen.
   */
  private hostField(base: Path, devIndex: number): HTMLElement {
    const doc = this.doc;
    const type = doc.text(base.concat('type')) || '';
    const self = doc.text(base.concat('id')) || '';
    // a cloud instance: in a cloud region, VPC or VNet, on the provider's hosts (not modelled)
    const md = doc.result.model ? doc.result.model.index.devices.get(self) : undefined;
    if (md && md.cloudInstance && !doc.get(base.concat('host'))) return this.derivedField('Host', 'cloud-instance', [this.e('span', { class: 'muted' }, ['none: a cloud instance'])], 'In a cloud group, on the provider’s hosts (not modelled).');
    const opts: Array<{ id: string; label: string }> = [];
    doc.entities('device').forEach((d) => {
      if (!d.id || d.id === self) return;
      const t = doc.text(['devices', d.index, 'type']) || '';
      const ok = isVm({ type: type }) ? mayHostVms({ type: t }) && !!doc.get(['devices', d.index, 'services', 'hypervisor']) : mayHostContainers({ type: t }) && !!doc.get(['devices', d.index, 'services', 'container_engine']);
      const label = doc.text(['devices', d.index, 'label']);
      if (ok) opts.push({ id: d.id, label: label && label !== d.id ? `${label} (${d.id})` : d.id });
    });
    const what = isVm({ type: type }) ? 'a server with the Hypervisor service' : 'a server or a VM with the Container engine service';
    const f = this.field('Host *', this.pairSelect(base.concat('host'), 'device', opts, 'Select its host', `Host of ${self}`), base.concat('host'), `What it runs on: ${what}. Its network goes through the host; its location is the host’s.${opts.length ? '' : ' No device has that service yet: enable it on a server first.'}`);
    void devIndex;
    return f;
  }

  /** A guest's location: its host's (derived). */
  private guestLocationField(base: Path): HTMLElement {
    const doc = this.doc;
    const model = doc.result.model;
    const self = doc.text(base.concat('id')) || '';
    const d = model ? model.index.devices.get(self) : undefined;
    const h = model && d ? hostOf(model, d) : undefined;
    const g = d && d.group && model ? model.index.groups.get(d.group) : undefined;
    return this.derivedField(
      'Group / location',
      'guest-location',
      [h ? (g ? this.e('button', { type: 'button', class: 'ref', 'data-goto': 'group:' + g.id }, [g.label]) : this.e('span', { class: 'muted' }, ['none'])) : this.e('span', { class: 'muted' }, ['(its host’s, once it has one)']), h ? this.e('span', { class: 'muted' }, [' — from its host ']) : null, h ? this.e('button', { type: 'button', class: 'ref', 'data-goto': 'device:' + h.id }, [h.label]) : null],
      'A guest is where its host is: set the host’s location.',
    );
  }

  /** The guests a host runs (VMs or containers), each a link, and the button that adds one already assigned to it. */
  private guestsField(hostId: string, devIndex: number, type: 'vm' | 'container'): HTMLElement {
    const doc = this.doc;
    const guests = doc.guestsOfHost(hostId).filter((x) => x.type === type);
    const what = isVm({ type: type }) ? 'VMs' : 'Containers';
    const list = guests.length
      ? this.e('ul', { class: 'derived-list guests' }, guests.map((x) => this.e('li', {}, [this.e('button', { type: 'button', class: 'ref', 'data-goto': 'device:' + x.id }, [x.id])])))
      : this.e('span', { class: 'muted' }, [`No ${what.toLowerCase()} run on it yet.`]);
    const addText = `Add a ${isVm({ type: type }) ? 'VM' : 'container'} that runs on ${hostId}`;
    const add = this.e('button', { type: 'button', class: 'mini', 'data-act': 'add-guest', 'data-type': type, 'data-index': String(devIndex), title: addText, 'aria-label': addText }, [isVm({ type: type }) ? '+ VM' : '+ Container']);
    return this.e('div', { class: 'field derived', 'data-derived': `guests-${type}` }, [
      this.e('label', {}, [`${what} on this host (${guests.length}) `, this.e('span', { class: 'derived-tag', title: 'The guests whose host is this device' }, ['derived'])]),
      this.e('div', { class: 'derived-body' }, [list]),
      this.e('div', { class: 'guest-add' }, [add]),
    ]);
  }

  /**
   * The Hypervisor service: its platform, HA cluster and inventory, the
   * VMs it runs, its virtual switches (each with uplinks, teaming, MTU and
   * port groups); a collapsible card.
   */
  private hypervisorCard(hp: Path, dev: string, devIndex: number): HTMLElement {
    const doc = this.doc;
    const model = doc.result.model;
    const o = 'hypervisor';
    const iss = doc.issuesAt(hp);
    const errs = iss.filter((i) => i.severity === 'error').length;
    const plat = HV_PLATFORMS.find((x) => x.id === doc.text(hp.concat('platform')));
    const card = this.e('details', { class: 'card svc-card', 'data-card': J(hp), 'data-svc-card': 'hypervisor' });
    if (this.open.has(J(hp)) || errs) card.setAttribute('open', '');
    const vsN = doc.get(hp.concat('vswitches'));
    const vsItems = vsN && vsN.kind === 'seq' ? vsN.items : [];
    card.appendChild(this.e('summary', {}, [this.e('span', { class: 'card-title' }, [['Hypervisor', plat ? plat.label : '(no platform)', doc.text(hp.concat('cluster')) ? `cluster ${doc.text(hp.concat('cluster'))}` : '', `${vsItems.length} virtual switch${vsItems.length === 1 ? '' : 'es'}`].filter((x) => x).join(' · ')]), iss.length ? this.badge(errs, iss.length - errs) : null]));
    for (const is of doc.issuesAt(hp, false).filter((x) => !x.key)) card.appendChild(this.issueMsg(is));
    card.appendChild(this.field('Platform *', this.pairSelect(hp.concat('platform'), o, HV_PLATFORMS, 'Select the platform', `Hypervisor platform of ${dev}`), hp.concat('platform')));
    const clusters = model ? Array.from(new Set(model.devices.filter((d) => d.hypervisor && d.hypervisor.cluster).map((d) => (d.hypervisor as { cluster: string }).cluster))).sort() : [];
    card.appendChild(this.textField(hp.concat('cluster'), 'HA cluster', o, 'text', clusters, 'Hypervisors with the same cluster name restart each other’s VMs.', 'none'));
    card.appendChild(this.intField(hp.concat('cpu'), 'CPU cores', o, 'Inventory; compared with its VMs’ vCPUs when both are given (info).'));
    card.appendChild(this.textField(hp.concat('ram'), 'Memory', o, 'text', undefined, 'Inventory, e.g. 512G.', '512G'));
    const vp = hp.concat('vswitches');
    vsItems.forEach((_it, k) => card.appendChild(this.vswitchCard(vp.concat(k), dev, devIndex, k)));
    card.appendChild(this.e('div', { class: 'field' }, [this.e('button', { type: 'button', class: 'mini', 'data-act': 'add-svc-item', 'data-p': J(vp), 'data-what': 'virtual switch' }, ['+ Add virtual switch'])]));
    return card;
  }

  /** A virtual switch: name, type, uplinks (the host's ports and bonds), teaming, MTU, its port groups. */
  private vswitchCard(vp: Path, dev: string, devIndex: number, k: number): HTMLElement {
    const doc = this.doc;
    const o = 'vswitch';
    const name = doc.text(vp.concat('name')) || '';
    const iss = doc.issuesAt(vp);
    const errs = iss.filter((i) => i.severity === 'error').length;
    const card = this.e('details', { class: 'card' + (errs ? ' has-err' : ''), 'data-card': J(vp), 'data-vswitch': name });
    if (this.open.has(J(vp)) || errs) card.setAttribute('open', '');
    const ups = this.listTexts(vp.concat('uplinks'));
    card.appendChild(
      this.e('summary', {}, [
        this.e('span', { class: 'card-title' }, [[name || `Virtual switch ${k + 1}`, (VSWITCH_TYPES.find((x) => x.id === doc.text(vp.concat('type'))) || { label: '' }).label, ups.length ? `uplinks ${ups.join(', ')}` : 'internal'].filter((x) => x).join(' · ')]),
        iss.length ? this.badge(errs, iss.length - errs) : null,
        this.e('button', { type: 'button', class: 'mini danger', 'data-act': 'del-item', 'data-p': J(vp), title: 'Delete this virtual switch' }, ['×']),
      ]),
    );
    card.appendChild(this.textField(vp.concat('name'), 'Name *', o, 'text', undefined, 'Unique on this host, e.g. vSwitch0 or br0.', 'vSwitch0'));
    card.appendChild(this.field('Type *', this.pairSelect(vp.concat('type'), o, VSWITCH_TYPES, 'Select the type', `Type of virtual switch ${name || k + 1}`), vp.concat('type')));
    // uplinks: the host's ports and bonds, in order (active / standby: the first is active)
    const ports = doc.interfaceEntries(devIndex).filter((e) => !!e.id && (e.kind === 'interface' || !!doc.get(e.path.concat('members')))).map((e) => e.id as string);
    const used = new Set<string>();
    const vsl = doc.get(vp.slice(0, -1));
    if (vsl && vsl.kind === 'seq') vsl.items.forEach((_x, j) => this.listTexts(vp.slice(0, -1).concat(j, 'uplinks')).forEach((u) => used.add(u)));
    const ubox = this.e('div', { class: 'list-ed uplinks' });
    ups.forEach((u, j) =>
      ubox.appendChild(
        this.e('div', { class: 'list-row' }, [
          this.e('span', { class: 'uplink-order muted' }, [`${j + 1}.`]),
          this.e('span', {}, [u]),
          this.e('button', { type: 'button', class: 'mini', 'data-act': 'del-item', 'data-p': J(this.doc.get(vp.concat('uplinks'))?.kind === 'seq' ? vp.concat('uplinks', j) : vp.concat('uplinks')), 'aria-label': `Remove uplink ${u} from ${name || 'the virtual switch'}`, title: 'Remove this uplink' }, ['×']),
        ]),
      ),
    );
    const addSel = this.e('select', { 'data-p': J(vp.concat('uplinks')), 'data-t': 'list-append', 'data-o': o, 'aria-label': `Add an uplink to ${name || 'the virtual switch'}` }) as HTMLSelectElement;
    addSel.appendChild(this.e('option', { value: '' }, ['+ add an uplink (a port or bond)']));
    for (const x of ports) if (!used.has(x)) addSel.appendChild(this.e('option', { value: x }, [x]));
    ubox.appendChild(addSel);
    card.appendChild(this.field('Uplinks', ubox, vp.concat('uplinks'), 'The host’s ports or bonds that carry its port groups; none: an internal switch. Active / standby: in this order.'));
    if (ups.length || doc.get(vp.concat('teaming'))) card.appendChild(this.field('Teaming *', this.pairSelect(vp.concat('teaming'), o, TEAMINGS, 'Select the teaming', `Teaming of ${name || 'the virtual switch'}`), vp.concat('teaming'), 'LACP needs one bond as its uplink.'));
    card.appendChild(this.intField(vp.concat('mtu'), 'MTU (bytes)', o, 'Empty: not modelled.'));
    // its port groups
    const pp = vp.concat('port_groups');
    const pn = doc.get(pp);
    const pbox = this.e('div', { class: 'list-ed port-groups' });
    (pn && pn.kind === 'seq' ? pn.items : []).forEach((_it, j) => pbox.appendChild(this.portGroupRow(pp.concat(j), dev, j)));
    pbox.appendChild(this.e('button', { type: 'button', class: 'mini', 'data-act': 'add-svc-item', 'data-p': J(pp), 'data-what': 'port group' }, ['+ Add port group']));
    card.appendChild(this.field('Port groups *', pbox, pp, 'Each with its VLAN mode, as on a port: one VLAN (access), several (a trunk, with a native VLAN), or guest tagging.'));
    return card;
  }

  /** A port group: its name, VLANs (or guest tagging), native VLAN; the vnics on it (derived). */
  private portGroupRow(pp: Path, dev: string, j: number): HTMLElement {
    const doc = this.doc;
    const model = doc.result.model;
    const name = doc.text(pp.concat('name')) || '';
    const gt = doc.text(pp.concat('guest_tagging')) === 'true';
    const vl = doc.portVlans(pp);
    const label = name || `port group ${j + 1}`;
    const uid = `pg-${dev}-${j}-${nextUid()}`;
    const box = this.e('input', { type: 'checkbox', id: uid, 'data-act': 'pg-guest', 'data-p': J(pp) }) as HTMLInputElement;
    box.checked = gt;
    const nat = vl.length > 1 || doc.get(pp.concat('native'));
    const host = model ? model.index.devices.get(dev) : undefined;
    const pg = host && host.hypervisor ? host.hypervisor.vswitches.reduce((a: unknown, v) => a || v.portGroups.find((x) => x.name === name), undefined as unknown) : undefined;
    const on = model && host && name ? portGroupAttachments(model, host, name) : [];
    const row = this.e('div', { class: 'pg-row' + (doc.issuesAt(pp).some((i) => i.severity === 'error') ? ' invalid' : ''), 'data-pg': name }, [
      this.e('div', { class: 'list-row' }, [
        this.input(pp.concat('name'), 'text', name, { placeholder: 'name (Servers)', 'aria-label': `Port group ${j + 1}: name`, 'data-o': 'portGroup' }),
        this.input(pp.concat('vlans'), 'pg-vlans', vl.join(', '), gt ? { placeholder: '(the guests tag)', disabled: '', 'aria-label': `${label}: VLANs` } : { placeholder: 'VLANs: 10 or 10, 20', 'aria-label': `${label}: VLANs (one: access; several: a trunk)` }),
        this.e('button', { type: 'button', class: 'mini danger', 'data-act': 'del-item', 'data-p': J(pp), 'aria-label': `Delete ${label}`, title: 'Delete this port group' }, ['×']),
      ]),
      this.e('div', { class: 'list-row' }, [
        this.e('label', { class: 'check', for: uid }, [box, ' Guest tagging (VGT)']),
        nat
          ? this.pairSelect(pp.concat('native'), 'portGroup', [{ id: '', label: '' }].slice(1).concat(vl.filter((x) => /^[0-9]+$/.test(x)).map((x) => ({ id: x, label: `native VLAN ${x}` }))), 'no native VLAN (all tagged)', `${label}: native VLAN`, 'vlan-native')
          : null,
        pg ? this.e('span', { class: 'mode-badge mode-' + (gt ? 'trunk' : vl.length > 1 ? 'trunk' : 'access') }, [portGroupText(pg as never)]) : null,
      ]),
      on.length ? this.e('div', { class: 'muted small' }, [`On it: ${on.map((i) => `${i.device}:${i.id}`).join(', ')}`]) : null,
    ]);
    for (const is of doc.issuesAt(pp)) row.appendChild(this.issueMsg(is));
    return row;
  }

  /** The Container engine service: its engine, the containers it runs, its networks. */
  private engineCard(ep: Path, dev: string, devIndex: number): HTMLElement {
    const doc = this.doc;
    const o = 'containerEngine';
    const iss = doc.issuesAt(ep);
    const errs = iss.filter((i) => i.severity === 'error').length;
    const eng = CONTAINER_ENGINES.find((x) => x.id === doc.text(ep.concat('engine')));
    const card = this.e('details', { class: 'card svc-card', 'data-card': J(ep), 'data-svc-card': 'container_engine' });
    if (this.open.has(J(ep)) || errs) card.setAttribute('open', '');
    const nN = doc.get(ep.concat('networks'));
    const nItems = nN && nN.kind === 'seq' ? nN.items : [];
    card.appendChild(this.e('summary', {}, [this.e('span', { class: 'card-title' }, [['Container engine', eng ? eng.label : '(no engine)', `${nItems.length} network${nItems.length === 1 ? '' : 's'}`].join(' · ')]), iss.length ? this.badge(errs, iss.length - errs) : null]));
    for (const is of doc.issuesAt(ep, false).filter((x) => !x.key)) card.appendChild(this.issueMsg(is));
    card.appendChild(this.field('Engine *', this.pairSelect(ep.concat('engine'), o, CONTAINER_ENGINES, 'Select the engine', `Container engine of ${dev}`), ep.concat('engine'), 'Kubernetes pods, services and CNI plugins are not modelled.'));
    const np = ep.concat('networks');
    nItems.forEach((_it, k) => card.appendChild(this.cnetCard(np.concat(k), dev, devIndex, k)));
    card.appendChild(this.e('div', { class: 'field' }, [this.e('button', { type: 'button', class: 'mini', 'data-act': 'add-svc-item', 'data-p': J(np), 'data-what': 'container network' }, ['+ Add container network'])]));
    return card;
  }

  /** A container network: name, driver, and what the driver needs (bridge interface, subnet, gateway, NAT, parent, mode, hosts, range). */
  private cnetCard(np: Path, dev: string, devIndex: number, k: number): HTMLElement {
    const doc = this.doc;
    const model = doc.result.model;
    const o = 'containerNetwork';
    const name = doc.text(np.concat('name')) || '';
    const driver = doc.text(np.concat('driver')) || '';
    const iss = doc.issuesAt(np);
    const errs = iss.filter((i) => i.severity === 'error').length;
    const card = this.e('details', { class: 'card' + (errs ? ' has-err' : ''), 'data-card': J(np), 'data-cnet': name });
    if (this.open.has(J(np)) || errs) card.setAttribute('open', '');
    card.appendChild(
      this.e('summary', {}, [
        this.e('span', { class: 'card-title' }, [[name || `Network ${k + 1}`, driver, doc.text(np.concat('subnet')) || ''].filter((x) => x).join(' · ')]),
        iss.length ? this.badge(errs, iss.length - errs) : null,
        this.e('button', { type: 'button', class: 'mini danger', 'data-act': 'del-item', 'data-p': J(np), title: 'Delete this container network' }, ['×']),
      ]),
    );
    card.appendChild(this.textField(np.concat('name'), 'Name *', o, 'text', undefined, 'Unique on this host; its containers name it.', 'bridge'));
    card.appendChild(this.field('Driver *', this.pairSelect(np.concat('driver'), o, CONTAINER_DRIVERS, 'Select the driver', `Driver of container network ${name || k + 1}`), np.concat('driver')));
    const has = (key: string): boolean => !!doc.get(np.concat(key));
    if (driver === 'bridge' || has('interface')) card.appendChild(this.withHelpers(this.textField(np.concat('interface'), 'Bridge interface *', o, 'text', undefined, 'The interface it creates on the host, with the gateway address.', 'docker0'), np.concat('interface'), 'text', has('interface') ? [] : [{ value: 'docker0', label: 'docker0', title: 'Docker’s default bridge' }, { value: `br-${name || 'net'}`.slice(0, 15), label: `br-${name || 'net'}`.slice(0, 15), title: 'A user-defined bridge' }], 'bridge interface', `${dev} ${name}`.trim()));
    if (['bridge', 'macvlan', 'ipvlan', 'overlay'].indexOf(driver) >= 0 || has('subnet')) card.appendChild(this.textField(np.concat('subnet'), 'Subnet *', o, 'text', undefined, undefined, driver === 'bridge' ? '172.17.0.0/16' : '10.10.0.0/24'));
    if (['bridge', 'macvlan', 'ipvlan', 'overlay'].indexOf(driver) >= 0 || has('gateway')) card.appendChild(this.textField(np.concat('gateway'), driver === 'overlay' ? 'Gateway' : 'Gateway *', o, 'text', undefined, driver === 'bridge' ? 'The bridge interface’s address on the host.' : 'The router’s address in the subnet.', driver === 'bridge' ? '172.17.0.1' : '10.10.0.1'));
    if (driver === 'bridge' || has('nat')) {
      const nsel = this.e('select', { 'data-p': J(np.concat('nat')), 'data-t': 'yesno', 'data-o': o, 'aria-label': `NAT of container network ${name}` }) as HTMLSelectElement;
      for (const [v, l] of [['', 'Select'], ['true', 'On: masquerade to the host’s address'], ['false', 'Off: routed']]) nsel.appendChild(this.e('option', { value: v }, [l]));
      nsel.value = doc.text(np.concat('nat')) || '';
      if (!nsel.value) nsel.classList.add('unset');
      card.appendChild(this.field('NAT *', nsel, np.concat('nat'), 'Published ports are forwarded to its containers (DNAT).'));
    }
    if (driver === 'macvlan' || driver === 'ipvlan' || has('parent')) {
      const parents = doc.interfaceEntries(devIndex).filter((e) => !!e.id).map((e) => ({ id: e.id as string, label: e.id as string }));
      card.appendChild(this.field('Parent interface *', this.pairSelect(np.concat('parent'), o, parents, 'Select the parent', `Parent interface of container network ${name}`), np.concat('parent'), 'The host interface it sits on: a port, a bond, a VLAN subinterface (on a VM: its vNIC).'));
      const modes = (driver === 'ipvlan' ? IPVLAN_MODES : MACVLAN_MODES).map((m) => ({ id: m, label: m }));
      card.appendChild(this.field('Mode *', this.pairSelect(np.concat('mode'), o, modes, 'Select the mode', `Mode of container network ${name}`), np.concat('mode')));
    }
    if (driver === 'overlay' || has('hosts')) card.appendChild(this.listField(np.concat('hosts'), 'Other hosts', o, 'docker-02', 'The other container engines that take part; their containers can attach to it too.'));
    if (['bridge', 'macvlan', 'ipvlan', 'overlay'].indexOf(driver) >= 0 || has('range')) card.appendChild(this.textField(np.concat('range'), 'Address range (IPAM)', o, 'text', undefined, 'start-end: where the next free address of a container is taken from; empty: the subnet.', '172.17.0.100-172.17.0.199'));
    // derived: the bridge interface it creates, the containers on it
    const owner = model ? model.index.devices.get(dev) : undefined;
    const net = owner && owner.containerEngine ? owner.containerEngine.networks.find((x) => x.name === name) : undefined;
    if (net && net.driver === 'bridge' && net.iface && net.gateway && net.subnet) card.appendChild(this.derivedField('Creates on the host', 'bridge-iface', [`${net.iface} with ${net.gateway}/${net.subnet.split('/')[1]}${net.nat ? ' (NAT)' : ''}`], 'Never written: it follows from the network.'));
    if (net && model && owner) {
      const on = model.devices.filter((d) => isContainer(d)).reduce((a: string[], d) => a.concat(d.logical.filter((i) => i.type === 'veth' && (vethNetwork(model, i) || { net: null }).net === net).map((i) => `${d.id}:${i.id}`)), []);
      card.appendChild(this.derivedField('Containers on it', 'cnet-containers', [on.length ? on.join(', ') : this.e('span', { class: 'muted' }, ['none yet'])], 'Their network attachments name it.'));
    }
    return card;
  }

  /** A vnic: its port group on the host (or a host port by passthrough, with an SR-IOV virtual function), a host interface's role. */
  private vnicFields(devIndex: number, p: Path, id: string): HTMLElement[] {
    const doc = this.doc;
    const model = doc.result.model;
    const out: HTMLElement[] = [];
    const dtype = doc.text(['devices', devIndex, 'type']) || '';
    const devId = doc.text(['devices', devIndex, 'id']) || '';
    const hostId = isVm({ type: dtype }) ? doc.text(['devices', devIndex, 'host']) || '' : devId;
    const hi = doc.entities('device').find((d) => d.id === hostId);
    const hp: Path | null = hi ? ['devices', hi.index, 'services', 'hypervisor', 'vswitches'] : null;
    // the port groups the host provides
    const pgs: Array<{ id: string; label: string }> = [];
    const hm = model && hostId ? model.index.devices.get(hostId) : undefined;
    if (hm && hm.hypervisor) {
      for (const vs of hm.hypervisor.vswitches) for (const pg of vs.portGroups) if (pg.name) pgs.push({ id: pg.name, label: `${pg.name} (${vs.name} · ${portGroupText(pg)})` });
    } else if (hp) {
      const vl = doc.get(hp);
      if (vl && vl.kind === 'seq') vl.items.forEach((_v, k) => {
        const pl = doc.get(hp.concat(k, 'port_groups'));
        if (pl && pl.kind === 'seq') pl.items.forEach((_x, j) => {
          const nm = doc.text(hp.concat(k, 'port_groups', j, 'name'));
          if (nm) pgs.push({ id: nm, label: nm });
        });
      });
    }
    const pt = !!doc.get(p.concat('passthrough'));
    // suggestions: the port groups of the VLAN its address is in (untagged on the port group)
    const iface = model ? model.index.interfaces.get(devId + ':' + id) : undefined;
    const vlans = new Set<number>();
    if (model && iface) for (const a of iface.addresses) for (const n of containingNetworks(a, model.networks)) if (n.vlan !== undefined) vlans.add(n.vlan);
    const fits: Suggestion[] = [];
    if (hm && hm.hypervisor && vlans.size) {
      for (const vs of hm.hypervisor.vswitches) {
        for (const pg of vs.portGroups) {
          const u = portGroupL2(pg).untagged;
          if (pg.name && u !== undefined && vlans.has(u) && pg.name !== (iface ? iface.portGroup : undefined)) fits.push({ value: pg.name, label: pg.name, title: `${pg.name} on ${vs.name} carries VLAN ${u} untagged: the VLAN of its address` });
        }
      }
    }
    if (!pt) out.push(this.withHelpers(this.field('Port group *', this.pairSelect(p.concat('port_group'), 'logical', pgs, hostId ? 'Select its port group' : 'Choose the host first', `Port group of ${devId} ${id}`), p.concat('port_group'), hostId ? `On ${hostId}’s virtual switches; its VLAN comes from the port group.` : 'The host’s port groups are offered once the host is set.'), p.concat('port_group'), 'text', fits, 'port group', `${devId} ${id}`));
    if (isVm({ type: dtype })) {
      // passthrough: one of the host's ports that no virtual switch uses
      const uplinks = new Set<string>();
      if (hm && hm.hypervisor) for (const vs of hm.hypervisor.vswitches) for (const u of vs.uplinks) uplinks.add(u);
      const ports = hm ? hm.interfaces.filter((i) => !uplinks.has(i.id)).map((i) => ({ id: i.id, label: i.id })) : [];
      if (pt || ports.length) {
        out.push(this.field('Passthrough port', this.pairSelect(p.concat('passthrough'), 'logical', ports, pt ? '(none)' : 'none: on a port group', `Passthrough port of ${devId} ${id}`), p.concat('passthrough'), 'Bound directly to this host port (exclusive; no port group).'));
        if (pt || doc.get(p.concat('vf'))) out.push(this.intField(p.concat('vf'), 'SR-IOV virtual function', 'logical', 'Empty: the whole port.'));
      }
    } else if (mayHostVms({ type: dtype })) {
      out.push(this.field('Role', this.pairSelect(p.concat('role'), 'logical', HOST_IFACE_ROLES.map((r) => ({ id: r, label: r })), 'none', `Role of host interface ${id}`), p.concat('role'), 'What the host uses it for (management, migration, storage).'));
    }
    return out;
  }

  /** A veth: its container network on the host (or an overlay that lists the host), the next free address, aliases, published ports. */
  private vethFields(devIndex: number, p: Path, id: string): HTMLElement[] {
    const doc = this.doc;
    const model = doc.result.model;
    const out: HTMLElement[] = [];
    const devId = doc.text(['devices', devIndex, 'id']) || '';
    const hostId = doc.text(['devices', devIndex, 'host']) || '';
    const nets = model && hostId ? containerNetworks(model, hostId) : [];
    const opts = nets.map((x) => ({ id: x.net.name, label: `${x.net.name} (${x.net.driver || '?'}${x.net.subnet ? ' · ' + x.net.subnet : ''}${x.owner.id !== hostId ? ` · overlay of ${x.owner.id}` : ''})` }));
    out.push(this.field('Container network *', this.pairSelect(p.concat('network'), 'logical', opts, hostId ? 'Select its network' : 'Choose the host first', `Container network of ${devId} ${id}`), p.concat('network'), hostId ? `A network of ${hostId}’s container engine.` : 'The host’s networks are offered once the host is set.'));
    // the next free address of its network (from its IPAM range)
    const cur = doc.text(p.concat('network'));
    const net = nets.find((x) => x.net.name === cur);
    if (net && model && !this.listTexts(p.concat('ip')).length && ['bridge', 'macvlan', 'ipvlan', 'overlay'].indexOf(net.net.driver || '') >= 0) {
      const next = nextFreeContainerAddr(model, net.net);
      if (next) {
        out.push(
          this.e('div', { class: 'field' }, [
            this.e('div', { class: 'helpers', role: 'group', 'aria-label': `Suggestions for the address of ${devId} ${id}` }, [
              this.e('button', { type: 'button', class: 'chip helper', 'data-act': 'set-value', 'data-p': J(p.concat('ip')), 'data-kind': 'text', 'data-v': next, title: `The next free address of ${net.net.name}${net.net.range ? ` (range ${net.net.range})` : ''}`, 'aria-label': `Set the address of ${devId} ${id} to the next free one, ${next}` }, [`Next free: ${next}`]),
            ]),
          ]),
        );
      }
    }
    out.push(this.listField(p.concat('aliases'), 'Aliases', 'logical', 'db', 'Further names of the container on its network.'));
    // published ports (a bridge network's)
    const pp = p.concat('publish');
    const pn = doc.get(pp);
    if ((net && net.net.driver === 'bridge') || pn) {
      const box = this.e('div', { class: 'list-ed publish' });
      (pn && pn.kind === 'seq' ? pn.items : []).forEach((_it, j) => {
        const ip = pp.concat(j);
        const proto = this.e('select', { 'data-p': J(ip.concat('protocol')), 'data-t': 'text', 'data-o': 'published', 'aria-label': `Published port ${j + 1}: protocol` }) as HTMLSelectElement;
        for (const x of ['', 'tcp', 'udp']) proto.appendChild(this.e('option', { value: x }, [x || 'protocol']));
        proto.value = doc.text(ip.concat('protocol')) || '';
        box.appendChild(
          this.e('div', { class: 'list-row pub-row' + (doc.issuesAt(ip).some((i) => i.severity === 'error') ? ' invalid' : '') }, [
            this.input(ip.concat('host_ip'), 'text', doc.text(ip.concat('host_ip')) || '', { placeholder: 'host address (all)', 'aria-label': `Published port ${j + 1}: host address`, 'data-o': 'published' }),
            this.input(ip.concat('host_port'), 'int', doc.text(ip.concat('host_port')) || '', { placeholder: 'host port', inputmode: 'numeric', 'aria-label': `Published port ${j + 1}: host port`, 'data-o': 'published' }),
            this.e('span', { 'aria-hidden': 'true' }, [' → ']),
            this.input(ip.concat('port'), 'int', doc.text(ip.concat('port')) || '', { placeholder: 'container port', inputmode: 'numeric', 'aria-label': `Published port ${j + 1}: container port`, 'data-o': 'published' }),
            proto,
            this.e('button', { type: 'button', class: 'mini', 'data-act': 'del-item', 'data-p': J(ip), title: 'Remove this published port' }, ['×']),
          ]),
        );
        for (const is of doc.issuesAt(ip)) box.appendChild(this.issueMsg(is));
      });
      box.appendChild(this.e('button', { type: 'button', class: 'mini', 'data-act': 'add-svc-item', 'data-p': J(pp), 'data-what': 'published port' }, ['+ Publish a port']));
      out.push(this.field('Published ports', box, pp, 'Accepted on the host’s address and forwarded to the container (DNAT); a bridge network’s.'));
    }
    return out;
  }

  /** The MAC prefix of a guest's platform, for the Generate helper (a VM: its host's hypervisor; a container: Docker's). */
  private platformOuiOf(devIndex: number, kind: string): { oui: number[]; name: string } | undefined {
    const doc = this.doc;
    if (kind === 'veth') return platformOui('docker');
    if (kind !== 'vnic') return undefined;
    const t = doc.text(['devices', devIndex, 'type']);
    const hostId = isVm({ type: t || '' }) ? doc.text(['devices', devIndex, 'host']) : doc.text(['devices', devIndex, 'id']);
    const hi = doc.entities('device').find((d) => d.id === hostId);
    return hi ? platformOui(doc.text(['devices', hi.index, 'services', 'hypervisor', 'platform'])) : undefined;
  }

  /** A DHCP scope: its network, range, gateway, DNS servers, lease time, exclusions, reservations, domain. */
  private scopeCard(p: Path, dev: string, k: number, model: Model | null): HTMLElement {
    const doc = this.doc;
    const o = 'dhcpScope';
    const net = doc.text(p.concat('network')) || '';
    const range = doc.text(p.concat('range')) || '';
    const iss = doc.issuesAt(p);
    const errs = iss.filter((i) => i.severity === 'error').length;
    const card = this.e('details', { class: 'card' + (errs ? ' has-err' : ''), 'data-card': J(p) });
    if (this.open.has(J(p)) || errs) card.setAttribute('open', '');
    card.appendChild(this.e('summary', {}, [this.e('span', { class: 'card-title' }, [[`Scope ${k + 1}`, net || '(no network)', range].filter((x) => x).join(' · ')]), iss.length ? this.badge(errs, iss.length - errs) : null, this.e('button', { type: 'button', class: 'mini danger', 'data-act': 'del-item', 'data-p': J(p), title: 'Delete this scope' }, ['×'])]));
    const nets = model ? model.networks.filter((x) => !!x.cidr).map((x) => x.id) : [];
    const chosen = model && net ? model.networks.find((x) => x.id === net) : undefined;
    // an IPv6 network makes it a DHCPv6 scope: stateful with a range, stateless (DNS only) without; no gateway (routers advertise themselves)
    const v6 = !!chosen && !!chosen.cidr && chosen.cidr.indexOf(':') >= 0;
    card.appendChild(this.refField(p.concat('network'), 'Network *', o, nets, v6 ? 'An IPv6 network: a DHCPv6 scope (RFC 8415).' : 'The network it leases addresses in (an IPv4 network: DHCP; an IPv6 network: DHCPv6).'));
    const sug = model && net && !v6 ? scopeSuggestions(model, net) : { range: [], gateway: [], dns: [] };
    const owner = `${dev} scope ${k + 1}`;
    if (v6) {
      card.appendChild(this.textField(p.concat('range'), 'Address range', o, 'text', undefined, 'start-end: what it leases (stateful). Empty: DNS only (stateless DHCPv6).', '2001:db8:10::100-2001:db8:10::1ff'));
      card.appendChild(this.listField(p.concat('dns'), doc.get(p.concat('range')) ? 'DNS servers' : 'DNS servers *', o, '2001:db8:10::53', 'The IPv6 DNS servers it gives its clients.'));
      if (doc.get(p.concat('gateway'))) card.appendChild(this.textField(p.concat('gateway'), 'Default gateway', o, 'text', undefined, 'DHCPv6 has no gateway option: delete it (routers advertise themselves).'));
      card.appendChild(this.textField(p.concat('lease'), 'Lease time', o, 'text', undefined, 'Its addresses’ preferred and valid lifetime (renewed at half of it); empty: 1 day.', '1 day (default)'));
    } else {
      card.appendChild(this.withHelpers(this.textField(p.concat('range'), 'Address range *', o, 'text', undefined, 'start-end, inside the network; not the gateway or a static address.', '10.1.1.100-10.1.1.199'), p.concat('range'), 'text', sug.range, 'range', owner));
      card.appendChild(this.withHelpers(this.textField(p.concat('gateway'), 'Default gateway *', o, 'text', undefined, 'The router’s address (or virtual address) in the network.', (model && suggestDhcpGateway(model, net || undefined)) || '10.1.1.1'), p.concat('gateway'), 'text', sug.gateway, 'default gateway', owner));
      card.appendChild(this.withHelpers(this.listField(p.concat('dns'), 'DNS servers *', o, '10.1.1.10', 'The DNS servers it gives its clients.'), p.concat('dns'), 'text', sug.dns, 'DNS servers', owner));
      card.appendChild(this.listField(p.concat('ntp'), 'NTP servers', o, '10.1.1.10', 'The time servers it gives its clients (option 42).'));
      card.appendChild(this.textField(p.concat('lease'), 'Lease time', o, 'text', undefined, 'How long a lease lasts (renewed at half of it); empty: 1 day.', '1 day (default)'));
    }
    card.appendChild(this.listField(p.concat('exclude'), 'Excluded addresses', o, v6 ? '2001:db8:10::150' : '10.1.1.150', 'Addresses of the range it never leases.'));
    if (v6) {
      if (doc.get(p.concat('domain'))) card.appendChild(this.textField(p.concat('domain'), 'Domain name', o, 'text', undefined, 'The domain its clients get.', 'hq.example'));
      for (const is of iss.filter((x) => !x.key)) card.appendChild(this.issueMsg(is));
      return card;
    }
    // reservations: a MAC address and its address
    const rp = p.concat('reservations');
    const rn = doc.get(rp);
    const rbox = this.e('div', { class: 'list-ed' });
    (rn && rn.kind === 'seq' ? rn.items : []).forEach((_it, j) => {
      const ip = rp.concat(j);
      rbox.appendChild(
        this.e('div', { class: 'list-row res-row' + (doc.issuesAt(ip).some((i) => i.severity === 'error') ? ' invalid' : '') }, [
          this.input(ip.concat('mac'), 'text', doc.text(ip.concat('mac')) || '', { placeholder: 'MAC 02:00:00:00:00:01', 'aria-label': `Reservation ${j + 1}: MAC address`, 'data-o': 'dhcpReservation' }),
          this.e('span', { 'aria-hidden': 'true' }, [' → ']),
          this.input(ip.concat('ip'), 'text', doc.text(ip.concat('ip')) || '', { placeholder: '10.1.1.21', 'aria-label': `Reservation ${j + 1}: address`, 'data-o': 'dhcpReservation' }),
          this.e('button', { type: 'button', class: 'mini', 'data-act': 'del-item', 'data-p': J(ip), title: 'Remove this reservation' }, ['×']),
        ]),
      );
    });
    rbox.appendChild(this.e('button', { type: 'button', class: 'mini', 'data-act': 'add-svc-item', 'data-p': J(rp), 'data-what': 'reservation' }, ['+ Add reservation']));
    card.appendChild(this.field('Reservations', rbox, rp, 'A client (its MAC address) always gets this address.'));
    card.appendChild(this.textField(p.concat('domain'), 'Domain name', o, 'text', undefined, 'The domain its clients get (option 15).', 'hq.example'));
    for (const is of iss.filter((x) => !x.key)) card.appendChild(this.issueMsg(is));
    return card;
  }

  /** A DNS zone: its name, the records the model's DNS names give (read-only, with their source), its own records. */
  private zoneCard(p: Path, dev: string, model: Model | null): HTMLElement {
    const doc = this.doc;
    const o = 'dnsZone';
    const name = (doc.text(p.concat('name')) || '').toLowerCase().replace(/\.$/, '');
    const iss = doc.issuesAt(p);
    const errs = iss.filter((i) => i.severity === 'error').length;
    const card = this.e('details', { class: 'card' + (errs ? ' has-err' : ''), 'data-card': J(p) });
    if (this.open.has(J(p)) || errs) card.setAttribute('open', '');
    card.appendChild(this.e('summary', {}, [this.e('span', { class: 'card-title' }, [`Zone ${name || '(no name)'}`]), iss.length ? this.badge(errs, iss.length - errs) : null, this.e('button', { type: 'button', class: 'mini danger', 'data-act': 'del-item', 'data-p': J(p), title: 'Delete this zone' }, ['×'])]));
    card.appendChild(this.textField(p.concat('name'), 'Zone name *', o, 'text', undefined, 'A domain, e.g. hq.example: the model’s DNS names in it are its A / AAAA records.', 'hq.example'));
    // the derived records: read-only, with their source
    const derived = model && name ? derivedRecords(model, name) : [];
    const t = this.e('table', { class: 'mini-table' });
    t.appendChild(this.e('caption', { class: 'sr-only' }, [`Records of ${name} from the model’s DNS names`]));
    t.appendChild(this.e('thead', {}, [this.e('tr', {}, ['Name', 'Type', 'Value', 'Source'].map((h) => this.e('th', { scope: 'col' }, [h])))]));
    const tb = this.e('tbody');
    for (const r of derived) tb.appendChild(this.e('tr', {}, [r.fqdn, r.type, r.value, r.source].map((x) => this.e('td', {}, [x]))));
    if (!derived.length) tb.appendChild(this.e('tr', {}, [this.e('td', { colspan: '4', class: 'muted' }, [name ? 'No DNS name of the model is in this zone yet.' : 'Name the zone first.'])]));
    t.appendChild(tb);
    card.appendChild(this.derivedField('From the model’s DNS names', 'records', [t], 'Read-only: change a device’s DNS names to change them.'));
    // its own records
    const rp = p.concat('records');
    const rn = doc.get(rp);
    const rbox = this.e('div', { class: 'list-ed' });
    (rn && rn.kind === 'seq' ? rn.items : []).forEach((_it, j) => {
      const ip = rp.concat(j);
      const ty = this.e('select', { 'data-p': J(ip.concat('type')), 'data-t': 'text', 'data-o': 'dnsRecord', 'aria-label': `Record ${j + 1}: type` }) as HTMLSelectElement;
      for (const x of ['', 'A', 'AAAA', 'CNAME']) ty.appendChild(this.e('option', { value: x }, [x || 'Type']));
      ty.value = (doc.text(ip.concat('type')) || '').toUpperCase();
      rbox.appendChild(
        this.e('div', { class: 'list-row rec-row' + (doc.issuesAt(ip).some((i) => i.severity === 'error') ? ' invalid' : '') }, [
          this.input(ip.concat('name'), 'text', doc.text(ip.concat('name')) || '', { placeholder: 'name (www)', 'aria-label': `Record ${j + 1}: name`, 'data-o': 'dnsRecord' }),
          ty,
          this.input(ip.concat('value'), 'text', doc.text(ip.concat('value')) || '', { placeholder: 'address or name', 'aria-label': `Record ${j + 1}: value`, 'data-o': 'dnsRecord' }),
          this.e('button', { type: 'button', class: 'mini', 'data-act': 'del-item', 'data-p': J(ip), title: 'Remove this record' }, ['×']),
        ]),
      );
      for (const is of doc.issuesAt(ip)) rbox.appendChild(this.issueMsg(is));
    });
    rbox.appendChild(this.e('button', { type: 'button', class: 'mini', 'data-act': 'add-svc-item', 'data-p': J(rp), 'data-what': 'record' }, ['+ Add record']));
    card.appendChild(this.field('Its own records (A, AAAA, CNAME)', rbox, rp));
    return card;
  }

  /** The IPv4 addresses of the model's DHCP or DNS servers (or of one device: kind null). */
  private serviceAddrs(kind: 'dhcp' | 'dns' | null, dev?: string): Array<{ a: string; d: string }> {
    const m = this.doc.result.model;
    const out: Array<{ a: string; d: string }> = [];
    if (!m) return out;
    for (const x of m.devices) {
      if (dev !== undefined ? x.id !== dev : !x.netServices || !x.netServices[kind as 'dhcp' | 'dns']) continue;
      for (const i of x.interfaces.concat(x.logical)) for (const a of i.addresses) if (a.indexOf(':') < 0) out.push({ a: a.split('/')[0], d: x.id });
    }
    return out;
  }

  /** A host's DNS servers (`dns_servers:`, static): what it asks unless a DHCP lease gives others. */
  private dnsClientGroup(base: Path): HTMLElement {
    const doc = this.doc;
    const srvs = this.serviceAddrs('dns');
    const f = this.withHelpers(this.listField(base.concat('dns_servers'), 'DNS servers', 'device', '10.0.0.53', 'The DNS servers it asks (a DHCP client gets them from its lease as well).'), base.concat('dns_servers'), 'text', srvs.map((x) => ({ value: x.a, label: `${x.a} (${x.d})`, title: `The DNS server ${x.d}` })), 'DNS servers', doc.text(base.concat('id')) || '');
    const model = doc.result.model;
    const dev = model ? model.index.devices.get(doc.text(base.concat('id')) || '') : undefined;
    const links = model && dev && dev.dnsServers ? serverLinks(this.serverLinksHost(model, dev.id), 'dns_servers', dev.dnsServers.map((host) => ({ host }))) : null;
    return this.group('Name resolution (DNS client)', [f, links], 'dnsclient');
  }

  /**
   * A device's Simulation section: its device-wide simulation attributes
   * (the protocol simulation's values, analysis/sim/params.ts), and the
   * device-wide defaults of what its interfaces or relations set
   * themselves; collapsed until opened with its disclosure button.
   */
  simulationSection(devIndex: number): HTMLElement | null {
    const doc = this.getDoc();
    const model = doc ? doc.result.model : null;
    if (!doc || !model) return null;
    const id = doc.text(['devices', devIndex, 'id']) || '';
    const live = model.index.devices.get(id);
    if (!live) return null;
    const path: Path = ['devices', devIndex];
    // (running, the whole list is drawn in the Actions panel; a host polls others only with the Monitoring service)
    const written = this.writtenSim(path);
    const c = capabilities(live);
    const polls = !c.monitoring || c.passiveCopy || !!(live.appServices && live.appServices.has('monitoring')) || model.relations.some((r) => protocolBase(model.protocols, r.protocol) === 'snmp' && r.endpoints.some((x) => x.device === id));
    // (a transparent firewall routes nothing: proxy ARP and redirects only while written)
    const idle = c.firewallPolicy && !c.l3Forward ? ['proxy_arp', 'icmp_redirects'].filter((k) => written.indexOf(k) < 0) : [];
    const defs = deviceAttributes(model, live, written).filter((x) => idle.indexOf(x.yaml) < 0 && (polls || written.indexOf(x.yaml) >= 0 || !(x.device && x.device.every((a) => a === 'monitor'))));
    return this.simSection({ path, device: id, at: null, idBase: 'dev', what: 'this device', name: id, top: true }, defs);
  }

  /** A network's Simulation subsection: its VLAN's (the snooping querier, fast leave), for every switch carrying it (snooping itself is each switch's own configuration). */
  vlanSimSection(netIndex: number): HTMLElement | null {
    const doc = this.getDoc();
    if (!doc) return null;
    const p: Path = ['networks', netIndex];
    const vlan = Number(doc.text(p.concat('vlan')));
    if (!vlan) return null;
    const defs = vlanAttributes(this.writtenSim(p));
    return this.simSection({ path: p, device: undefined, at: vlanRef(vlan), idBase: 'net-' + netIndex, what: `VLAN ${vlan}`, name: `VLAN ${vlan}`, note: `For every switch carrying VLAN ${vlan}. IGMP / MLD snooping itself is each switch's configuration (its IGMP / MLD snooping section).` }, defs);
  }

  /** A relation's Simulation subsection: a session's, a tunnel's, a redundancy group's or a service's (its pool) attributes. */
  relationSimSection(relIndex: number): HTMLElement | null {
    const doc = this.getDoc();
    const model = doc ? doc.result.model : null;
    if (!doc || !model) return null;
    const id = doc.text(['relations', relIndex, 'id']) || '';
    const r = model.index.relations.get(id);
    if (!r) return null;
    const p: Path = ['relations', relIndex];
    const defs = relationAttributes(model, r, this.writtenSim(p));
    const first = relationDevices(r)[0];
    return this.simSection({ path: p, device: first, at: relRef(id), idBase: 'rel-' + id, what: 'this relation', name: id, note: defs.some((x) => x.devDefault) ? 'Each end inherits its own device’s default where it has one (shown: the first end’s).' : undefined }, defs);
  }

  /** The keys an object's `simulation:` block has written. */
  private writtenSim(path: Path): string[] {
    const block = this.doc.get(path.concat('simulation'));
    return block && block.kind === 'map' ? Array.from(block.entries.keys()) : [];
  }

  /**
   * A Simulation section of an object: every field shows the value in
   * effect: the object's own (written in its `simulation:` block), else the
   * inherited one and where it comes from (Inherited: device, simulation,
   * or the default and its source). Only overrides are written; Reset makes
   * it inherit again. The documented exception to the simulation's edit
   * lock: it stays editable, and undoable, while a simulation runs.
   */
  private simSection(o: SimOwner, defs: SimParamDef[]): HTMLElement | null {
    const doc = this.getDoc();
    const model = doc ? doc.result.model : null;
    if (!doc || !model || !defs.length) return null;
    const written = this.writtenSim(o.path);
    const devs = new Map<string, { type: string; values: Map<string, ParamValue> }>();
    const dl = o.device ? model.index.devices.get(o.device) : undefined;
    if (o.device && dl) devs.set(o.device, { type: dl.type, values: dl.simulation || new Map() });
    const params = new SimParams(this.host.simParams ? this.host.simParams() : {}, devs);
    if (o.at) {
      const own = new Map<string, ParamValue>();
      for (const y of written) {
        const def = deviceParamByYaml(y);
        const t = doc.text(o.path.concat('simulation', y));
        if (!def || t === undefined) continue;
        const v = parseValue(def, t);
        if (!('error' in v)) own.set(def.key, v.value);
      }
      params.setObject(o.at, o.device, own);
    }
    // an endpoint's test traffic: one switch; what it sends shows while it is on (or is written)
    const tt = defs.find((x) => x.yaml === 'test_traffic');
    const own = tt && o.device ? params.deviceValue(o.device, tt.key) : undefined;
    const sends = !!tt && !!o.device && String(own !== undefined ? own : params.inherited(tt.key, o.device).value) === 'on';
    const shown = defs.filter((x) => !tt || sends || TEST_TRAFFIC.indexOf(x.yaml) < 0 || written.indexOf(x.yaml) >= 0);
    const key = 'sim-section|' + J(o.path);
    const open = this.open.has(key);
    const bodyId = `fg-sim-body-${o.idBase}`;
    const btnId = o.top ? 'fg-simulation' : `fg-sim-${o.idBase}`;
    const set = defs.filter((d) => written.indexOf(d.yaml) >= 0).length;
    const btn = this.e('button', { type: 'button', class: 'fgroup-toggle', id: btnId, 'data-act': 'sim-toggle', 'data-key': key, 'aria-expanded': open ? 'true' : 'false', 'aria-controls': bodyId }, [`Simulation (${shown.length})`]);
    const body = this.e('div', { class: 'sim-attrs', id: bodyId }, [
      this.e('p', { class: 'muted small' }, [`For Simulate ▾. Empty fields inherit; only values set here are saved.${o.note ? ' ' + o.note : ''}`]),
    ]);
    if (!open) body.hidden = true;
    for (const def of shown) body.appendChild(this.simAttrRow(o, def, params, doc.text(o.path.concat('simulation', def.yaml))));
    return this.e('section', { class: 'fgroup sim-section' + (o.top ? '' : ' sim-sub') + (open ? '' : ' folded'), 'data-group': o.top ? 'simulation' : 'simulation-' + o.idBase, 'aria-labelledby': btnId }, [
      this.e(o.top ? 'h4' : 'h5', { class: 'fgroup-title fgroup-disclosure' }, [btn, this.e('span', { class: 'small muted' }, [set ? ` ${set} set on ${o.what}` : ' none set']) ]),
      body,
    ]);
  }

  private simAttrRow(o: SimOwner, def: SimParamDef, params: SimParams, written: string | undefined): HTMLElement {
    const fid = `sim-attr-${o.top ? '' : o.idBase + '-'}${def.yaml}`.replace(/[^A-Za-z0-9_-]/g, '_');
    const own = o.at ? params.objectValue(o.at, def.key) : o.device ? params.deviceValue(o.device, def.key) : undefined;
    const inh = o.at ? params.inheritedAt(def.key, o.device) : params.inherited(def.key, o.device as string);
    const inhText = `${formatValue(def, inh.value)} (${inh.source === 'device' ? 'device' : inh.source === 'simulation' ? 'simulation' : 'default — ' + def.source})`;
    const unit = fieldUnit(def);
    const describe = `${fid}-state ${fid}-help ${fid}-err`;
    const data = { 'data-t': 'sim-attr', 'data-p': J(o.path), 'data-k': def.yaml, 'data-name': o.name };
    let ctl: HTMLElement;
    if (def.yaml === 'test_traffic' && o.top) {
      const on = String(own !== undefined ? own : inh.value) === 'on';
      ctl = this.e('button', { type: 'button', id: fid, class: 'feat-tog small' + (on ? ' on' : ''), role: 'switch', 'aria-checked': on ? 'true' : 'false', 'aria-label': `${def.label} of ${o.name}: ${on ? 'on' : 'off'}`, 'aria-describedby': describe, 'data-act': 'test-traffic', 'data-p': J(o.path), 'data-name': o.name, 'data-v': on ? 'off' : 'on', 'data-inherited': String(inh.value) }, [this.e('span', { class: 'feat-knob', 'aria-hidden': 'true' }), on ? 'On' : 'Off']);
    } else if (def.kind === 'enum') {
      const sel = this.e('select', { id: fid, ...data, 'aria-describedby': describe }) as HTMLSelectElement;
      sel.appendChild(this.e('option', { value: '' }, [`Inherited${inh.source === 'device' ? ' (device)' : ''}: ${formatValue(def, inh.value)}`]));
      for (const x of def.options || []) sel.appendChild(this.e('option', { value: x.value }, [x.label]));
      sel.value = own !== undefined ? String(own) : '';
      ctl = sel;
    } else {
      ctl = this.e('input', { type: 'text', id: fid, ...data, inputmode: def.kind === 'list' ? 'text' : 'decimal', autocomplete: 'off', spellcheck: 'false', placeholder: fieldText(def, inh.value) || formatValue(def, inh.value), value: written !== undefined ? written : own !== undefined ? fieldText(def, own) : '', 'aria-describedby': describe });
    }
    const state = own !== undefined ? `Set on ${o.what}: ${formatValue(def, own)}. It would inherit ${inhText}.` : written !== undefined ? `“${written}” is not valid (see Problems); inherited meanwhile: ${inhText}.` : `Inherited: ${inhText}.`;
    return this.e('div', { class: 'field sim-attr' + (own !== undefined ? ' overridden' : ''), 'data-sim-attr': def.yaml }, [
      this.e('label', { for: fid }, [def.label]),
      this.e('span', { class: 'pinput' }, [ctl, unit ? this.e('span', { class: 'punit', 'aria-hidden': 'true' }, [unit]) : null]),
      this.e('p', { class: 'small sim-attr-state', id: fid + '-state' }, [state]),
      this.e('p', { class: 'help', id: fid + '-help' }, [def.help]),
      this.e('p', { class: 'field-err', id: fid + '-err', hidden: '' }, ['']),
      own !== undefined || written !== undefined ? this.e('button', { type: 'button', class: 'mini', 'data-act': 'sim-reset', 'data-p': J(o.path), 'data-k': def.yaml, 'data-name': o.name, 'aria-label': `Reset ${def.label} of ${o.name} to inherited` }, ['Reset to inherited']) : null,
    ]);
  }

  /** A Simulation field was changed: checked first (range and unit), then written as one undo step (or removed when emptied). */
  private simAttrChange(target: HTMLElement, doc: ModelDoc, text: string): boolean {
    const path = P(target.getAttribute('data-p'));
    const k = target.getAttribute('data-k') as string;
    const name = target.getAttribute('data-name') || '';
    const def = deviceParamByYaml(k);
    if (!def) return true;
    const err = this.d.getElementById(target.id + '-err');
    if (text === '') {
      if (doc.get(path.concat('simulation', k))) {
        doc.setSimAttrAt(path, k, undefined);
        this.host.changed(`${name}: ${def.label} is inherited again.`);
      }
      return true;
    }
    const p = parseValue(def, text);
    if ('error' in p) {
      if (err) {
        err.textContent = `${def.label} ${p.error}.`;
        err.hidden = false;
      }
      target.setAttribute('aria-invalid', 'true');
      return true;
    }
    doc.setSimAttrAt(path, k, fieldText(def, p.value));
    this.host.changed(`${name}: ${def.label} set to ${formatValue(def, p.value)}.`);
    return true;
  }

  /** The objects of a device's services with simulation attributes: its Hypervisor and virtual switches, its Container engine, its DHCP scopes and DNS zones. */
  private serviceSimOwners(devIndex: number): Array<{ title: string; o: SimOwner; defs: SimParamDef[] }> {
    const doc = this.getDoc();
    if (!doc) return [];
    const dev = doc.text(['devices', devIndex, 'id']) || '';
    const sp: Path = ['devices', devIndex, 'services'];
    const count = (p: Path): number => {
      const n = doc.get(p);
      return n && n.kind === 'seq' ? n.items.length : 0;
    };
    const out: Array<{ title: string; o: SimOwner; defs: SimParamDef[] }> = [];
    const hp = sp.concat('hypervisor');
    if (doc.get(hp)) {
      out.push({ title: 'Hypervisor', o: { path: hp, device: dev, at: hvRef(dev), idBase: `hv-${dev}`, what: 'the Hypervisor', name: `${dev} Hypervisor` }, defs: serviceParams('hypervisor') });
      for (let k = 0; k < count(hp.concat('vswitches')); k++) {
        const vp = hp.concat('vswitches', k);
        const name = doc.text(vp.concat('name')) || '';
        if (name) out.push({ title: name, o: { path: vp, device: dev, at: vswRef(dev, name), idBase: `vsw-${dev}-${name}`, what: `virtual switch ${name}`, name: `${dev} ${name}` }, defs: serviceParams('vswitch') });
      }
    }
    const ep = sp.concat('container_engine');
    if (doc.get(ep)) out.push({ title: 'Container engine', o: { path: ep, device: dev, at: ceRef(dev), idBase: `ce-${dev}`, what: 'the Container engine', name: `${dev} Container engine` }, defs: serviceParams('container_engine') });
    for (let k = 0; k < count(sp.concat('dhcp', 'scopes')); k++) out.push({ title: `DHCP scope ${k + 1}`, o: { path: sp.concat('dhcp', 'scopes', k), device: dev, at: scopeRef(dev, k), idBase: `scope-${dev}-${k}`, what: `scope ${k + 1}`, name: `${dev} DHCP scope ${k + 1}` }, defs: serviceParams('dhcp') });
    for (let k = 0; k < count(sp.concat('dns', 'zones')); k++) {
      const zp = sp.concat('dns', 'zones', k);
      const name = doc.text(zp.concat('name')) || '';
      if (name) out.push({ title: `DNS zone ${name}`, o: { path: zp, device: dev, at: zoneRef(dev, name), idBase: `zone-${dev}-${name}`, what: `zone ${name}`, name: `${dev} zone ${name}` }, defs: serviceParams('dns') });
    }
    return out;
  }

  /** The Simulation subsections of a device's services, each collapsed under its name: drawn with the device's own, never in the services' cards. */
  private serviceSimSections(devIndex: number): HTMLElement[] {
    const out: HTMLElement[] = [];
    for (const { title, o, defs } of this.serviceSimOwners(devIndex)) {
      const sec = this.simSection(o, defs);
      if (!sec) continue;
      const t = sec.querySelector('.fgroup-toggle');
      if (t) t.textContent = `${title}: ${t.textContent || ''}`;
      out.push(sec);
    }
    return out;
  }

  /** The selected device's Simulation section, editable (drawn above the read-only form while a simulation runs); false: no device selected. */
  renderSimSection(box: HTMLElement): boolean {
    const s = this.sel;
    if (!s) return false;
    const secs: Array<HTMLElement | null> = [];
    if (s.kind === 'device') {
      secs.push(this.simulationSection(s.index));
      // what its services have (each collapsed, under its name)
      secs.push(...this.serviceSimSections(s.index));
    } else if (s.kind === 'network') secs.push(this.vlanSimSection(s.index));
    else if (s.kind === 'relation') secs.push(this.relationSimSection(s.index));
    const shown = secs.filter((x): x is HTMLElement => !!x);
    for (const x of shown) box.appendChild(x);
    return shown.length > 0;
  }

  /** Device type: the format's types by display name; a disallowed current value stays visible. */
  private typeField(p: Path, order: string): HTMLElement {
    const n = this.doc.get(p);
    if (n && n.kind !== 'scalar') return this.field('Type', this.generic(p, n, 0), p, 'Not a single value — shown as a structure.');
    const current = this.doc.text(p) || '';
    const s = this.e('select', { 'data-p': J(p), 'data-t': 'dev-model', 'data-key': 'type', 'data-index': String(p[1]), 'data-o': order }) as HTMLSelectElement;
    s.appendChild(this.e('option', { value: '' }, ['Select device type']));
    if (!current) s.classList.add('unset');
    if (current && !isDeviceType(current)) s.appendChild(this.e('option', { value: current }, [current + ' (not a valid type)']));
    // by group (Network, Security, Compute, Equipment, General), each in the format's order
    for (const g of TYPE_GROUPS) {
      const og = this.e('optgroup', { label: g.label });
      for (const t of DEVICE_TYPES) if (t.group === g.id) og.appendChild(this.e('option', { value: t.id }, [t.label]));
      if (og.childNodes.length) s.appendChild(og);
    }
    s.value = current;
    return this.field('Type', s, p, 'Decides what the device can do: route, switch, filter, run services. Also its icon.');
  }

  /**
   * What the device is, after its type: its kind (optional; Other with a
   * name), its role (suggested or its own), its mode (a firewall, an
   * IDS/IPS, an access point) or a System's purpose and icon. Nothing is
   * chosen for it; a mode not written is the type's first.
   */
  private modelFields(base: Path, devIndex: number): Array<HTMLElement | null> {
    const doc = this.doc;
    const o = 'device';
    const type = doc.text(base.concat('type')) || '';
    const out: Array<HTMLElement | null> = [];
    const kinds = kindsOf(type);
    const kp = base.concat('kind');
    if (kinds.length || doc.get(kp)) {
      const cur = doc.text(kp) || '';
      const sel = this.e('select', { 'data-p': J(kp), 'data-t': 'text', 'data-o': o }) as HTMLSelectElement;
      // (a type named by its kind, a Component, has no "No kind": only the unchosen state)
      if (!(typeDef(type) || { kindRequired: false }).kindRequired) sel.appendChild(this.e('option', { value: '' }, ['No kind']));
      else if (!cur) sel.appendChild(this.e('option', { value: '' }, ['Select a kind']));
      if (cur && !kinds.some((k) => k.id === cur)) sel.appendChild(this.e('option', { value: cur }, [cur + ' (not a kind of this type)']));
      for (const k of kinds) sel.appendChild(this.e('option', { value: k.id }, [k.label]));
      sel.value = cur;
      if (!cur) sel.classList.add('unset');
      out.push(this.field('Kind', sel, kp, (typeDef(type) || { kindRequired: false }).kindRequired ? 'Required: Other, named below.' : 'Optional: what kind it is (some kinds have their own icon). Other: name it below.'));
      if (cur === 'other') out.push(this.textField(base.concat('kind_label'), 'Kind name *', o, 'text', undefined, 'The name of its kind (with Other).', 'e.g. Console server'));
    }
    out.push(this.textField(base.concat('role'), 'Role', o, 'text', ROLES.map((r) => r.id), 'Optional: suggested or your own. Auto-arrange and Find use it.', 'core, access, spine …'));
    const modes = modesOf(type);
    const mp = base.concat('mode');
    if (modes.length > 1 || (modes.length && doc.get(mp))) {
      const cur = doc.text(mp) || '';
      const sel = this.e('select', { 'data-p': J(mp), 'data-t': 'dev-model', 'data-key': 'mode', 'data-index': String(devIndex), 'data-o': o }) as HTMLSelectElement;
      sel.appendChild(this.e('option', { value: '' }, [modes.length ? `${modes[0].label} (default)` : '(none)']));
      if (cur && !modes.some((m) => m.id === cur)) sel.appendChild(this.e('option', { value: cur }, [cur + ' (not a mode of this type)']));
      for (const m of modes) sel.appendChild(this.e('option', { value: m.id }, [m.label]));
      sel.value = cur;
      const m = modes.find((x) => x.id === (cur || (modes[0] && modes[0].id)));
      out.push(this.field('Mode', sel, mp, m && m.help ? m.help : 'How it works in the network.'));
    }
    const pp = base.concat('purpose');
    if (hasPurpose(type)) {
      const cur = doc.text(pp) || '';
      const sel = this.e('select', { 'data-p': J(pp), 'data-t': 'dev-model', 'data-key': 'purpose', 'data-index': String(devIndex), 'data-o': o, 'aria-required': 'true' }) as HTMLSelectElement;
      sel.appendChild(this.e('option', { value: '' }, ['Select what it does']));
      if (cur && !purposeDef(cur)) sel.appendChild(this.e('option', { value: cur }, [cur + ' (not a purpose)']));
      for (const x of SYSTEM_PURPOSES) sel.appendChild(this.e('option', { value: x.id }, [x.label]));
      sel.value = cur;
      if (!cur) sel.classList.add('unset');
      const def = purposeDef(cur);
      out.push(this.field('Purpose *', sel, pp, def ? def.help : 'Required: what the System does. A security boundary is a Security gateway, not a System.'));
      const icons = purposeIcons(cur);
      if (icons.length > 1 || doc.get(base.concat('icon'))) {
        const ip = base.concat('icon');
        const ic = doc.text(ip) || '';
        const isel = this.e('select', { 'data-p': J(ip), 'data-t': 'text', 'data-o': o }) as HTMLSelectElement;
        isel.appendChild(this.e('option', { value: '' }, [icons.length ? `${icons[0].label} (the purpose’s)` : '(the type’s)']));
        if (ic && !icons.some((x) => x.id === ic)) isel.appendChild(this.e('option', { value: ic }, [ic + ' (not an icon of this purpose)']));
        for (const x of icons.slice(1)) isel.appendChild(this.e('option', { value: x.id }, [x.label]));
        isel.value = ic;
        out.push(this.field('Icon', isel, ip, 'Its icon in the diagram, among those of its purpose.'));
      }
    }
    return out;
  }

  /** A change of type, mode, purpose or implementation: a confirmation when something has to go (what, and what stays but is reported); one undo step. */
  private async changeDeviceModel(devIndex: number, key: DeviceModelKey, value: string): Promise<void> {
    const doc = this.doc;
    const dev = doc.text(['devices', devIndex, 'id']) || 'the device';
    const plan = doc.deviceModelPlan(devIndex, key, value);
    const what = key === 'implementation' ? 'implementation' : key;
    if (plan.removed.length || plan.kept.length) {
      const body: Array<string | HTMLElement> = [];
      if (plan.removed.length) body.push(`These values no longer fit ${dev} and are removed with the change (nothing is kept hidden in the model):`, this.e('ul', { class: 'removal-list' }, plan.removed.map((x) => this.e('li', {}, [x.text]))));
      if (plan.kept.length) body.push('These stay and are reported until you change or remove them:', this.e('ul', { class: 'removal-list' }, plan.kept.map((x) => this.e('li', {}, [x]))));
      body.push('Nothing new is chosen for it. You can undo this with Ctrl+Z.');
      const a = await this.host.dialog({
        title: `Change the ${what} of ${dev}?`,
        body: body as unknown as string[],
        buttons: [
          { label: 'Cancel', value: 'cancel' },
          { label: `Change the ${what}`, value: 'go', kind: 'danger' },
        ],
      });
      if (a !== 'go') {
        this.host.changed();
        return;
      }
    }
    doc.applyDeviceModel(devIndex, key, value);
    this.host.changed(`${dev}: ${what} ${value || 'removed'}${plan.removed.length ? `; ${plan.removed.length} value${plan.removed.length === 1 ? '' : 's'} that no longer fit removed` : ''}.`);
  }

  /** A list of ids as chips (each removable) and a select to add one of `options`. */
  private chipsField(p: Path, label: string, options: string[], help: string, addLabel: string): HTMLElement {
    const doc = this.doc;
    const n = doc.get(p);
    const items: Array<{ id: string; path: Path }> = [];
    if (n && n.kind === 'seq') n.items.forEach((it, j) => items.push({ id: scalarText(it) || '', path: p.concat(j) }));
    else if (n && n.kind === 'scalar') items.push({ id: scalarText(n) || '', path: p });
    const box = this.e('div', { class: 'chips-ed' });
    for (const x of items) {
      box.appendChild(this.e('span', { class: 'ref-chip' + (options.indexOf(x.id) < 0 ? ' invalid' : ''), 'data-member': x.id }, [x.id, this.e('button', { type: 'button', class: 'mini', 'data-act': 'del-item', 'data-p': J(x.path), title: `Remove ${x.id}`, 'aria-label': `Remove ${x.id}` }, ['×'])]));
    }
    const sel = this.e('select', { 'data-p': J(p), 'data-t': 'member-append', 'data-o': 'device', 'aria-label': addLabel }) as HTMLSelectElement;
    const left = options.filter((x) => !items.some((y) => y.id === x));
    sel.appendChild(this.e('option', { value: '' }, [left.length ? '+ ' + addLabel.toLowerCase() + '…' : '(none left to add)']));
    for (const x of left) sel.appendChild(this.e('option', { value: x }, [x]));
    sel.classList.add('unset');
    box.appendChild(sel);
    return this.field(label, box, p, help);
  }

  /**
   * A device's appliance settings, each where it applies: its port pairs (an
   * inline or pass-through device), its management interfaces, a VPN
   * Gateway's VPN gateway configuration and a Security gateway's Domain
   * separation. The built-in functions can't be removed; their required
   * fields are reported until filled in.
   */
  private applianceGroups(base: Path, devIndex: number): HTMLElement[] {
    const doc = this.doc;
    const caps = this.capsAt(devIndex);
    const out: HTMLElement[] = [];
    const ports = doc.interfaceEntries(devIndex).filter((e) => e.kind === 'interface' && e.id).map((e) => e.id as string);
    const logical = doc.interfaceEntries(devIndex).filter((e) => e.kind !== 'interface' && e.id);
    // the VPN (ui/vpn-card.ts): on every VPN gateway, and wherever one is written; elsewhere it is off, a line like any service
    const vp = base.concat('services', 'vpn');
    const vpnDef = serviceDef('vpn') as SvcDef;
    if (doc.get(vp) && !isBuiltIn(vpnDef, this.likeAt(base))) {
      const host: VpnCardHost = {
        d: this.d,
        text: (p) => doc.text(p) || '',
        has: (p) => !!doc.get(p),
        count: (p) => {
          const n = doc.get(p);
          return n && n.kind === 'seq' ? n.items.length : 0;
        },
        textField: (p, label, order, help, placeholder) => this.textField(p, label, order, 'text', undefined, help, placeholder),
        intField: (p, label, order, help) => this.intField(p, label, order, help),
        listField: (p, label, order, placeholder, help) => this.listField(p, label, order, placeholder, help),
        chipsField: (p, label, options, help, addLabel) => this.chipsField(p, label, options, help, addLabel),
        select: (p, order, options, emptyLabel) => this.labelledSelect(p, order, options, emptyLabel),
        field: (label, control, p, help) => this.field(label, control, p, help),
        issues: (p) => doc.issuesAt(p, true).map((x) => this.issueMsg(x)),
        isOpen: (card) => this.open.has(card),
        ...this.vpnFills(base),
      };
      out.push(
        vpnCard(host, {
          path: vp,
          devIndex,
          device: doc.text(base.concat('id')) || '',
          tunnels: logical.filter((e) => e.type === 'tunnel').map((e) => e.id as string),
          interfaces: ports.concat(logical.map((e) => e.id as string)),
          support: supportNote(this.d, vpnDef.support, 'VPN'),
        }),
      );
    }
    // port pairs
    const ppath = base.concat('port_pairs');
    if (caps.needsPortPairs || doc.get(ppath)) {
      const kids: Array<HTMLElement | null> = [this.e('p', { class: 'help' }, [caps.passThrough ? 'Joins each pair physically (no IP stack); a copy port gets what passes.' : caps.inspection ? 'Passes traffic only within a pair (one way if set).' : 'Passes traffic only within a pair (one way if set); a copy port gets a copy.'])];
      const pn = doc.get(ppath);
      const n = pn && pn.kind === 'seq' ? pn.items.length : 0;
      for (let j = 0; j < n; j++) {
        const ip = ppath.concat(j);
        const pick = (k: 'a' | 'b'): HTMLSelectElement => this.selectEl(ip.concat(k), 'text', 'portPair', ports, doc.text(ip.concat(k)) || '', k === 'a' ? 'Port a' : 'Port b', { 'aria-label': `Pair ${j + 1}: port ${k}` });
        const dir = this.selectEl(ip.concat('direction'), 'text', 'portPair', ['a_to_b'], doc.text(ip.concat('direction')) || '', 'both ways', { 'aria-label': `Pair ${j + 1}: direction` });
        const card = this.e('div', { class: 'svc-card pair-card', role: 'group', 'aria-label': `Pair ${j + 1}` }, [
          this.e('div', { class: 'svc-head' }, [this.e('span', { class: 'svc-name' }, [`Pair ${j + 1}`]), this.e('button', { type: 'button', class: 'mini danger', 'data-act': 'del-item', 'data-p': J(ip), title: 'Delete this pair', 'aria-label': `Delete pair ${j + 1}` }, ['×'])]),
          this.field('Ports', this.e('span', { class: 'ctl row' }, [pick('a'), this.e('span', { 'aria-hidden': 'true' }, [' ↔ ']), pick('b')]), ip, undefined),
          this.field('Direction', dir, ip.concat('direction'), 'Both ways, or only from port a to port b (a one-way device).'),
          caps.inspection && !doc.get(ip.concat('copy')) ? null : this.chipsField(ip.concat('copy'), 'Copy to', ports, 'Monitor ports: they get a copy and send nothing back.', 'Add a copy port'),
        ]);
        kids.push(card);
      }
      kids.push(this.e('div', { class: 'field' }, [this.e('button', { type: 'button', class: 'mini', 'data-act': 'add-svc-item', 'data-p': J(ppath), 'data-what': 'port pair' }, ['+ Add port pair'])]));
      out.push(this.group('Port pairs', kids, 'port-pairs'));
    }
    // opaque transit: the groups of its opaque ports it passes illustrative data between (a System only; none is assumed)
    const tpath = base.concat('opaque_transit');
    if (caps.opaqueTransit || doc.get(tpath)) {
      const opaque = doc.interfaceEntries(devIndex).filter((e) => e.kind === 'interface' && e.id && doc.text(e.path.concat('stack')) === 'opaque').map((e) => e.id as string);
      const kids: Array<HTMLElement | null> = [this.e('p', { class: 'help' }, [opaque.length ? 'Passes data, or power or a signal of one class, only between the ports of one group (a fabric switch, an active hub, a PDU, a breakout box), and without a group nothing passes. Data is converted between technologies only by an Adapter or an I/O module (USB → GPIB); elsewhere a group is of one technology.' : 'No opaque port yet: set a port’s stack to Opaque first.'])];
      const tn = doc.get(tpath);
      const n = tn && tn.kind === 'seq' ? tn.items.length : 0;
      for (let j = 0; j < n; j++) {
        const gp = tpath.concat(j);
        kids.push(
          this.e('div', { class: 'svc-card transit-card', role: 'group', 'aria-label': `Transit group ${j + 1}` }, [
            this.e('div', { class: 'svc-head' }, [this.e('span', { class: 'svc-name' }, [`Transit group ${j + 1}`]), this.e('button', { type: 'button', class: 'mini danger', 'data-act': 'del-item', 'data-p': J(gp), title: 'Delete this transit group', 'aria-label': `Delete transit group ${j + 1}` }, ['×'])]),
            this.chipsField(gp.concat('ports'), 'Ports', opaque, 'Two or more of its opaque ports; a port is in one group at most.', 'Add a port'),
          ]),
        );
      }
      kids.push(this.e('div', { class: 'field' }, [this.e('button', { type: 'button', class: 'mini', 'data-act': 'add-svc-item', 'data-p': J(tpath), 'data-what': 'transit group', ...(opaque.length < 2 ? { disabled: '' } : {}) }, ['+ Add transit group'])]));
      out.push(this.group('Opaque transit', kids, 'opaque-transit'));
    }
    // management interfaces
    const mpath = base.concat('management');
    if (caps.managementInterfaces || doc.get(mpath)) {
      out.push(this.group('Management interfaces', [ports.length || doc.get(mpath) ? this.chipsField(mpath, 'Management interfaces', ports, 'Its interfaces for managing it: never forwarded, in no domain.', 'Add a management interface') : this.e('p', { class: 'help' }, ['Add a port first.'])], 'management'));
    }
    return out;
  }

  /**
   * An interconnect's endpoints, one card each: the opaque port (one not
   * attached elsewhere), its role (the access model's), what it does with
   * data (both, send, receive: never the order of the endpoints), and the
   * descriptive system-controller flag.
   */
  private icEndpoints(base: Path): HTMLElement {
    const doc = this.doc;
    const model = doc.result.model;
    const ep = base.concat('endpoints');
    const self = doc.text(base.concat('id')) || '';
    const cls = this.icClassOf(base);
    const access = cls === 'data' && doc.text(base.concat('access')) === 'controller_target' ? 'controller_target' : 'peer';
    // by class: data by its access, a signal's peers and monitors, a power line's supplies and loads
    const roles: readonly IcRole[] = cls === 'data' ? (access === 'peer' ? (['peer', 'monitor'] as const) : (['controller', 'target', 'controller_target', 'monitor'] as const)) : CLASS_ROLES[cls];
    // the opaque ports of the model that are free (or this interconnect's own)
    const free: string[] = [];
    if (model) for (const d of model.devices) for (const op of d.opaquePorts) {
      const k = `${d.id}:${op.id}`;
      const on = model.index.portInterconnect.get(k);
      if (!on || on === self) free.push(k);
    }
    const box = this.e('div', { class: 'ic-endpoints' });
    // a cable with a split: every endpoint is the trunk's end or a leg's (Parts adds and removes them with their legs)
    const split = doc.splitEntry(base);
    const n = doc.get(ep);
    const count = n && n.kind === 'seq' ? n.items.length : 0;
    for (let j = 0; j < count; j++) {
      const ip = ep.concat(j);
      const port = doc.text(ip.concat('port')) || '';
      const legNo = split ? split.legs.findIndex((g) => g.end === port) : -1;
      const why = split ? (j === 0 ? 'the trunk end of the split' : legNo >= 0 ? `the end of leg ${legNo + 1} of the split` : '') : '';
      const del = this.e('button', { type: 'button', class: 'mini danger', 'data-act': 'del-item', 'data-p': J(ip), title: why ? `Cannot be removed: it is ${why}. ${j === 0 ? 'Remove the split first.' : 'Remove the leg in Parts.'}` : 'Remove this endpoint', 'aria-label': `Remove endpoint ${j + 1}` }, ['×']);
      if (why) (del as HTMLButtonElement).disabled = true;
      box.appendChild(
        this.e('div', { class: 'svc-card ic-endpoint', role: 'group', 'aria-label': `Endpoint ${j + 1}${port ? ': ' + port : ''}` }, [
          this.e('div', { class: 'svc-head' }, [this.e('span', { class: 'svc-name' }, [port || `Endpoint ${j + 1}`]), why ? this.e('span', { class: 'muted small' }, [` ${j === 0 ? 'trunk' : 'leg ' + (legNo + 1)}`]) : null, del]),
          this.field('Port *', this.selectEl(ip.concat('port'), 'text', 'icEndpoint', free.filter((x) => x === port || !this.listTextsAt(ep, 'port').includes(x)), port, 'Select an opaque port', { 'aria-label': `Endpoint ${j + 1}: port` }), ip.concat('port'), free.length ? undefined : 'No free opaque port: set a port\'s stack to Opaque on its device first.'),
          this.field(access === 'peer' && cls !== 'power' ? 'Role' : 'Role *', this.labelledSelect(ip.concat('role'), 'icEndpoint', roles.map((r) => [r, ROLE_TEXT[r]] as [string, string]), access === 'peer' && cls !== 'power' ? ROLE_TEXT.peer : 'Select role'), ip.concat('role'), cls === 'power' ? 'Supply feeds the line, load takes from it. A load may have two supplies (redundancy).' : cls === 'signal' ? 'A monitor only listens (a scope probe).' : 'On this interconnect only. A target is not receive-only: a controller may read from it.'),
          cls === 'power' ? null : cls === 'signal' ? this.field('Direction', this.labelledSelect(ip.concat('data'), 'icEndpoint', [['send', SIGNAL_DATA_TEXT.send], ['receive', SIGNAL_DATA_TEXT.receive]], SIGNAL_DATA_TEXT.both), ip.concat('data'), 'What this port does with the signal: an output sends it, an input receives it.') : this.field('Data', this.labelledSelect(ip.concat('data'), 'icEndpoint', [['send', DATA_TEXT.send], ['receive', DATA_TEXT.receive]], DATA_TEXT.both), ip.concat('data'), 'What this port does with data here. Both is not full duplex, and no reply is made because of it.'),
          access === 'controller_target' ? this.field('System controller', this.selectEl(ip.concat('system_controller'), 'yesno', 'icEndpoint', ['true'], doc.text(ip.concat('system_controller')) || '', 'no'), ip.concat('system_controller'), 'Descriptive (an arbiter, a slot-1 controller): no arbitration is simulated.') : null,
        ]),
      );
    }
    const addEp = this.e('button', { type: 'button', class: 'mini', 'data-act': 'add-svc-item', 'data-p': J(ep), 'data-what': 'endpoint', title: split ? 'A cable with a split gets its endpoints from its legs: add a leg in Parts' : 'Add an endpoint' }, ['+ Add endpoint']);
    if (split) (addEp as HTMLButtonElement).disabled = true;
    box.appendChild(this.e('div', { class: 'field' }, [addEp, split ? this.e('span', { class: 'muted small' }, [' Add a leg in Parts instead.']) : null]));
    return box;
  }

  /**
   * An interconnect's illustrative data (`traffic:`): what runs on it whenever the simulation runs, one card per transfer
   * with every key of the format. Folded while there is none. What the interconnect's rules refuse is said under the
   * recipients, by the rule the simulation asks (opaqueRoute): the model stays valid, the transfer does not arrive.
   */
  private icTraffic(base: Path): HTMLElement | null {
    const doc = this.doc;
    const tp = base.concat('traffic');
    const n = doc.get(tp);
    const cls = this.icClassOf(base);
    if (cls !== 'data') {
      // (written in the YAML: it can't be here, and this is its way out)
      if (!n) return null;
      return this.group('Illustrative data', [...doc.issuesAt(tp).map((x) => this.issueMsg(x)), this.e('div', { class: 'field' }, [this.e('button', { type: 'button', class: 'mini danger', 'data-act': 'del-item', 'data-p': J(tp) }, ['Remove the illustrative data'])])], 'ic-traffic');
    }
    const model = doc.result.model;
    const ic = model ? model.index.interconnects.get(doc.text(base.concat('id')) || '') : undefined;
    const own = this.listTextsAt(base.concat('endpoints'), 'port');
    const joined = model && ic ? joinedPorts(model.index, ic) : [];
    const at = (k: string): IcAttachment | undefined => (ic ? ic.endpoints.find((x) => `${x.device}:${x.port}` === k) : undefined);
    // (a port that can't do what the field asks is offered with its reason, never hidden)
    const starts = own.map((k) => { const a = at(k); return [k, a && ic && !initiates(ic, a) ? `${k} (${a.role === 'monitor' ? 'a monitor' : 'no controller'}: can’t start)` : k] as [string, string]; });
    const gives = own.map((k) => { const a = at(k); return [k, a && !sends(a) ? `${k} (receives only)` : k] as [string, string]; });
    const count = n && n.kind === 'seq' ? n.items.length : 0;
    const kids: Array<HTMLElement | null> = [this.e('p', { class: 'help' }, ['Data that runs along it whenever the simulation runs. Illustrative: no protocol is simulated.'])];
    if (n && n.kind !== 'seq') kids.push(this.field('Illustrative data', this.generic(tp, n, 0), tp, 'Not a list: shown as a structure.'));
    for (let j = 0; j < count; j++) kids.push(this.transferCard(tp.concat(j), j, { ic, own, joined, starts, gives }));
    kids.push(this.e('div', { class: 'field' }, [this.e('button', { type: 'button', class: 'mini', 'data-act': 'ic-transfer-add', 'data-p': J(base), ...(own.length < 2 ? { disabled: '', title: 'Give it two endpoints first' } : { title: 'Add data that this interconnect carries' }) }, ['+ Add illustrative data'])]));
    return this.group('Illustrative data', kids, 'ic-traffic', count ? plural(count, 'transfer') : 'none');
  }

  /** One entry of an interconnect's `traffic`. */
  private transferCard(p: Path, j: number, o: { ic: Interconnect | undefined; own: string[]; joined: string[]; starts: Array<[string, string]>; gives: Array<[string, string]> }): HTMLElement {
    const doc = this.doc;
    const name = `Transfer ${j + 1}`;
    const initiator = doc.text(p.concat('initiator')) || '';
    const from = doc.text(p.concat('from')) || initiator;
    const tn = doc.get(p.concat('to'));
    const to: Array<{ id: string; path: Path }> = tn && tn.kind === 'seq' ? tn.items.map((x, k) => ({ id: scalarText(x) || '', path: p.concat('to', k) })) : tn && tn.kind === 'scalar' ? [{ id: scalarText(tn) || '', path: p.concat('to', 0) }] : [];
    const box = this.e('div', { class: 'chips-ed' });
    for (const x of to) box.appendChild(this.e('span', { class: 'ref-chip', 'data-member': x.id }, [x.id, this.e('button', { type: 'button', class: 'mini', 'data-act': 'ic-entry-del', 'data-p': J(tn && tn.kind === 'scalar' ? p.concat('to') : x.path), 'data-what': 'recipient', title: `Remove ${x.id}`, 'aria-label': `${name}: remove the recipient ${x.id}` }, ['×'])]));
    const left = (l: string[]): string[] => l.filter((k) => k !== from && !to.some((x) => x.id === k));
    const add = this.e('select', { class: 'unset', 'data-p': J(p.concat('to')), 'data-t': 'ic-to-append', 'data-o': 'icTraffic', 'aria-label': `${name}: add a recipient` }) as HTMLSelectElement;
    const near = left(o.own);
    const far = left(o.joined);
    add.appendChild(this.e('option', { value: '' }, [near.length || far.length ? '+ add a recipient…' : '(none left to add)']));
    const opts = (l: string[]): HTMLElement[] => l.map((k) => this.e('option', { value: k }, [k]));
    if (near.length) add.appendChild(this.e('optgroup', { label: 'On this interconnect' }, opts(near)));
    if (far.length) add.appendChild(this.e('optgroup', { label: 'Through a device that passes it on' }, opts(far)));
    box.appendChild(add);
    const recipients = this.field('To *', box, p.concat('to'), 'Who gets it: one recipient or several.');
    const model = doc.result.model;
    if (model && o.ic && initiator) for (const x of to) {
      const way = opaqueRoute(model.index, from, x.id, initiator);
      if (typeof way === 'string') recipients.appendChild(this.e('div', { class: 'field-note ic-refused', 'data-refused': x.id }, [`Never arrives at ${x.id}: ${way}.`]));
    }
    return this.e('div', { class: 'svc-card ic-transfer', role: 'group', 'aria-label': `${name}${from && to.length ? `: ${from} to ${to.map((x) => x.id).join(', ')}` : ''}` }, [
      this.e('div', { class: 'svc-head' }, [this.e('span', { class: 'svc-name' }, [name]), this.e('button', { type: 'button', class: 'mini danger', 'data-act': 'ic-entry-del', 'data-p': J(p), 'data-what': 'transfer', title: 'Remove this transfer', 'aria-label': `Remove ${name.toLowerCase()}` }, ['×'])]),
      ...doc.issuesAt(p, true).filter((x) => !x.key).map((x) => this.issueMsg(x)),
      this.field('Started by *', this.labelledSelect(p.concat('initiator'), 'icTraffic', o.starts, 'Select an endpoint'), p.concat('initiator'), 'The endpoint that starts each transfer.'),
      this.field('Data from', this.labelledSelect(p.concat('from'), 'icTraffic', o.gives, 'The endpoint that starts it'), p.concat('from'), 'A controller reads from a target by naming the target here.'),
      recipients,
      this.textField(p.concat('interval'), 'Interval *', 'icTraffic', 'text', ['100ms', '500ms', '1s', '5s', '1min'], 'Simulated time from one transfer to the next, 100ms to 1d.', '1s'),
      this.intField(p.concat('count'), 'Count', 'icTraffic', 'Transfers in all, 1 to 10000.', 'until the simulation ends'),
      this.intField(p.concat('size'), 'Size (bytes)', 'icTraffic', 'A label only, 0 to 65536.', '64'),
    ]);
  }

  /** An interconnect's class as written (data when none, or an unknown one). */
  private icClassOf(base: Path): IcClass {
    const c = this.doc.text(base.concat('class'));
    return c === 'signal' || c === 'power' ? c : 'data';
  }

  /** The values of one key in each map of a list (a list of endpoints' ports). */
  private listTextsAt(listPath: Path, key: string): string[] {
    const n = this.doc.get(listPath);
    if (!n || n.kind !== 'seq') return [];
    return n.items.map((_, k) => this.doc.text(listPath.concat(k, key)) || '').filter((x) => !!x);
  }

  /**
   * A wireless connection's Wi-Fi network: at a radio of a Wireless access, the
   * networks on that radio by SSID (their ids are what is stored: an SSID need
   * not be unique). Null for any other cable.
   */
  private wifiNetworkField(base: Path): HTMLElement | null {
    const doc = this.doc;
    const model = doc.result.model;
    const p = base.concat('wireless_network');
    if (!model) return null;
    const ends = ['a', 'b'].map((k) => {
      const t = doc.text(base.concat(k)) || '';
      const i = t.indexOf(':');
      return i < 0 ? { device: t, iface: undefined as string | undefined } : { device: t.slice(0, i), iface: t.slice(i + 1) };
    });
    const medium = (doc.text(base.concat('medium')) || '').toLowerCase();
    let nets: Array<[string, string]> = [];
    let where = '';
    for (const e of ends) {
      const d = model.index.devices.get(e.device);
      if (!d || !d.wireless || e.iface === undefined) continue;
      const on = d.wireless.networks.filter((x) => x.radio === e.iface);
      if (on.length) {
        nets = on.map((x) => [x.id, `${x.ssid || x.id} (${x.id}) · ${x.vlan !== undefined ? 'VLAN ' + x.vlan : 'untagged'}`]);
        where = `${d.id}:${e.iface}`;
      }
    }
    if (medium !== 'wireless' && !doc.get(p)) return null;
    if (!nets.length && !doc.get(p)) return null;
    const req = medium === 'wireless' && nets.length > 0;
    return this.field(req ? 'Wi-Fi network *' : 'Wi-Fi network', this.labelledSelect(p, 'link', nets, 'Select network'), p, where ? `The network it is associated with on ${where}; it takes that network’s VLAN.` : 'Only a wireless connection at a radio with Wi-Fi networks has one.');
  }

  /** A select of [value, label] pairs at a path (a value that is not one of them is kept and marked). */
  private labelledSelect(p: Path, order: string, options: Array<[string, string]>, emptyLabel: string, t = 'text'): HTMLSelectElement {
    const cur = this.doc.text(p) || '';
    const sel = this.e('select', { 'data-p': J(p), 'data-t': t, 'data-o': order }) as HTMLSelectElement;
    sel.appendChild(this.e('option', { value: '' }, [emptyLabel]));
    if (cur && !options.some((x) => x[0] === cur)) sel.appendChild(this.e('option', { value: cur }, [cur + ' (not supported)']));
    for (const [v, l] of options) sel.appendChild(this.e('option', { value: v }, [l]));
    sel.value = cur;
    if (!cur) sel.classList.add('unset');
    return sel;
  }

  /** The prefixes the model says for a VPN's peers, and writing them (ui/vpn-card.ts). */
  private vpnFills(base: Path): Pick<VpnCardHost, 'fill' | 'applyFill'> {
    const doc = this.doc;
    return {
    fill: (k) => (doc.result.model ? vpnFill(doc.result.model, doc.text(base.concat('id')) || '', k) : null),
    applyFill: (peer, k) => {
      // (from the model as it is now, not from what the button said when it was drawn)
      const f = doc.result.model ? vpnFill(doc.result.model, doc.text(base.concat('id')) || '', k) : null;
      if (!f || 'why' in f) return;
      const todo = f.values.filter((x) => x.now !== 'same');
      if (!todo.length) return;
      (this.host.guarded || ((run: () => void): void => run()))(() => {
        doc.setTextLists(todo.map((x) => ({ path: peer.concat(x.key), items: x.prefixes })), 'Fill VPN prefixes from the model');
        this.host.changed(`${todo.map((x) => x.key).join(' and ')} filled from the protected networks of ${Array.from(new Set(todo.map((x) => x.from))).join(' and ')}.`);
      });
    },
    };
  }

  private enumField(p: Path, label: string, order: string, options: string[], emptyLabel: string): HTMLElement {
    return this.field(label, this.selectEl(p, 'text', order, options, this.doc.text(p) || '', emptyLabel), p);
  }

  private refField(p: Path, label: string, order: string, options: string[], help?: string): HTMLElement {
    return this.field(label, this.selectEl(p, 'text', order, options, this.doc.text(p) || '', '(none)'), p, help);
  }

  private colorField(p: Path, label: string, order: string): HTMLElement {
    const val = this.doc.text(p) || '';
    const picker = this.e('input', { type: 'color', 'data-p': J(p), 'data-t': 'text', 'data-o': order, title: 'Pick a colour' }) as HTMLInputElement;
    if (/^#[0-9a-fA-F]{6}$/.test(val)) picker.value = val;
    return this.field(label, this.e('span', { class: 'ctl row' }, [picker, this.input(p, 'text', val, { 'data-o': order, placeholder: '#rrggbb' })]), p);
  }

  /** Editable list of scalars (addresses, prefixes). Also handles a single scalar value. */
  private listField(p: Path, label: string, order: string, placeholder: string, help?: string, disabled = false): HTMLElement {
    const n = this.doc.get(p);
    const box = this.e('div', { class: 'list-ed' + (disabled ? ' disabled' : '') });
    if (disabled) {
      const i = this.input(p, 'list-append', '', { placeholder: 'Obtained by DHCP — no manual address', class: 'append', disabled: '', 'aria-disabled': 'true' });
      box.appendChild(i);
      return this.field(label, box, p, help);
    }
    const row = (ip: Path, val: string, t: string): HTMLElement =>
      this.e('div', { class: 'list-row' + (this.doc.issuesAt(ip).some((i) => i.severity === 'error') ? ' invalid' : '') }, [
        this.input(ip, t, val),
        this.e('button', { type: 'button', class: 'mini', 'data-act': 'del-item', 'data-p': J(ip), title: 'Remove' }, ['×']),
      ]);
    if (n && n.kind === 'scalar' && scalarText(n) !== undefined) box.appendChild(row(p, scalarText(n) as string, 'list-scalar'));
    else if (n && n.kind === 'seq') n.items.forEach((it, k) => box.appendChild(row(p.concat(k), scalarText(it) || '', 'list-item')));
    box.appendChild(this.input(p, 'list-append', '', { placeholder: '+ add: ' + placeholder, 'data-o': order, class: 'append' }));
    return this.field(label, box, p, help);
  }

  // ------------------------------------------------- derived (read-only) fields

  /** A computed value: shown, never edited, never written to the file. */
  private derivedField(label: string, name: string, body: Array<Node | string | null>, help: string): HTMLElement {
    return this.e('div', { class: 'field derived', 'data-derived': name }, [
      this.e('label', {}, [label, ' ', this.e('span', { class: 'derived-tag', title: 'Computed from the model; not stored in the YAML file' }, ['derived'])]),
      this.e('div', { class: 'derived-body' }, body),
      this.e('div', { class: 'help' }, [help]),
    ]);
  }

  /** Members of a network: the devices with an address inside its prefixes. */
  private membersField(netIndex: number): HTMLElement {
    const model = this.doc.result.model;
    const id = this.doc.text(['networks', netIndex, 'id']);
    const net = model && id ? model.index.networks.get(id) : undefined;
    const help = 'Devices with an address in this prefix.';
    if (!model || !net) return this.derivedField('Members', 'members', [this.e('span', { class: 'muted' }, ['Not available while this network has errors.'])], help);
    const members = networkMembers(model, net.id);
    const rows = members.map((m) => {
      const dev = model.index.devices.get(m.device);
      return this.e('li', { 'data-member': m.device }, [
        this.e('button', { type: 'button', class: 'ref', 'data-goto': 'device:' + m.device }, [dev ? dev.label : m.device]),
        this.e('span', { class: 'ro small' }, [' ' + m.matches.map((x) => `${x.iface}${x.loopback ? ' (loopback)' : ''} ${x.address}`).join(', ')]),
      ]);
    });
    const body = rows.length
      ? [this.e('ul', { class: 'derived-list' }, rows)]
      : [this.e('span', { class: 'muted' }, [net.cidr ? 'No device has a configured address in this network.' : 'No valid prefix yet, so there are no members.'])];
    return this.derivedField(`Members (${members.length})`, 'members', body, help);
  }

  /** Network and VLAN of each address of an interface, from the networks containing it. */
  private ifaceDerivedField(devIndex: number, p: Path): HTMLElement {
    const doc = this.doc;
    const model = doc.result.model;
    const dev = doc.text(['devices', devIndex, 'id']);
    const n = doc.get(p) as DocNode;
    const id = n.kind === 'map' ? doc.text(p.concat('id')) : scalarText(n);
    const help = 'From the network that contains the address.';
    const label = 'Network / VLAN';
    const inf = model && dev && id ? model.index.interfaces.get(ifaceKey(dev, id)) : undefined;
    if (!model || !inf) return this.derivedField(label, 'iface-vlan', [this.e('span', { class: 'muted' }, ['Not available while this interface has errors.'])], help);
    const assocs = interfaceAddresses(model, inf.device, inf.id);
    if (!assocs.length && inf.dhcp) return this.derivedField(label, 'iface-vlan', [this.e('span', { class: 'muted' }, ['Address obtained by DHCP and not known here, so no network and no VLAN can be derived.'])], help);
    if (!assocs.length) return this.derivedField(label, 'iface-vlan', [this.e('span', { class: 'muted' }, ['No address, so no network and no VLAN.'])], help);
    const rows = assocs.map((a) => {
      let text: string;
      let cls = '';
      if (!a.valid) text = 'not an IP address — no network';
      else if (!a.networks.length) text = 'no network contains it — no VLAN';
      else {
        const nets = a.networks.map((nid) => model.index.networks.get(nid)).filter((x): x is NonNullable<typeof x> => !!x);
        if (a.vlan.state === 'ambiguous') {
          cls = 'field-warn';
          text = 'VLAN ambiguous: ' + nets.filter((x) => x.vlan !== undefined).map((x) => `VLAN ${x.vlan} (${x.label})`).join(' or ') + ' — none is chosen';
        } else {
          text = nets.map((x) => x.label).join(', ') + ' · ' + (a.vlan.state === 'vlan' ? derivedVlanText(a.vlan) : 'no VLAN defined');
        }
      }
      return this.e('li', { class: cls, 'data-vlan': a.vlan.state === 'vlan' ? String(a.vlan.vlan) : a.vlan.state }, [this.e('span', { class: 'ro' }, [a.address]), ' → ' + text]);
    });
    return this.derivedField(label, 'iface-vlan', [this.e('ul', { class: 'derived-list' }, rows)], help);
  }

  // ------------------------------------------------------ a port's VLANs

  /** The port (or aggregate) an interface card edits, at layer 2, in the current model (none while it has errors). */
  private cardL2(devIndex: number, p: Path): PortL2 | undefined {
    const model = this.doc.result.model;
    const dev = this.doc.text(['devices', devIndex, 'id']);
    const id = this.doc.text(p.concat('id'));
    return model && dev && id ? portL2(model, dev, id) : undefined;
  }

  /** A port's mode as a badge: its words carry it (Access · VLAN 10, Trunk · 10, 20 (native 10), Routed, No VLANs), the frame style only adds to them. */
  private modeBadge(l: PortL2 | undefined): HTMLElement | null {
    const t = portBadgeText(l);
    if (!l || !t) return null;
    return this.e('span', { class: 'mode-badge mode-' + l.kind, 'data-mode': l.kind, title: l.kind === 'unset' ? 'A switch port says what it carries: give it its VLANs' : t }, [t]);
  }

  /**
   * A port's VLANs (`vlans`), as a multi-select combobox: the VLANs it has
   * are chips (each removable), the field offers the model's VLANs with
   * their names as you type and takes new IDs and ranges ("100-199"),
   * Enter or a comma adds them; Backspace in the empty field removes the
   * last one. One VLAN makes it an access port, several a trunk: then a
   * Native VLAN picker appears. On a Layer 3 switch a port may instead be
   * set to routed. A member of an aggregate shows its aggregate's VLANs,
   * read-only. Suggestions copy a neighbouring port's or the connected
   * port's VLANs (one undo step each).
   */
  private portVlanField(devIndex: number, p: Path, entry: IfaceEntry): HTMLElement {
    const doc = this.doc;
    const model = doc.result.model;
    const devId = doc.text(['devices', devIndex, 'id']) || '';
    const type = doc.text(['devices', devIndex, 'type']) || '';
    const l3switch = capabilities({ type: type }).switchFeatures && doc.text(['devices', devIndex, 'layer3']) === 'true';
    const id = entry.id || '';
    const vp = p.concat('vlans');
    const own = doc.portVlans(p);
    const routed = doc.text(p.concat('routed')) === 'true';
    const l2 = this.cardL2(devIndex, p);
    const lag = model && entry.kind === 'interface' && id ? lagOf(model, devId, id) : undefined;
    const box = this.e('div', { class: 'port-l2', 'data-port-l2': l2 ? l2.kind : 'unknown' });
    // a member port takes its aggregate's VLANs
    if (lag !== undefined && !own.length && !doc.get(p.concat('native')) && !routed) {
      box.appendChild(
        this.derivedField(
          'VLANs',
          'port-vlans',
          [this.modeBadge(l2), this.e('span', { class: 'muted' }, [' from its aggregate ']), this.e('button', { type: 'button', class: 'ref', 'data-goto': `iface:${devId}:${lag}` }, [lag])],
          `A member of ${lag}: it carries the aggregate's VLANs (set them there).`,
        ),
      );
      return box;
    }
    const uid = 'vl-' + nextUid();
    const chips = this.e('span', { class: 'vlan-chips', role: 'list', 'aria-label': `VLANs of ${id}` });
    for (const v of own) {
      chips.appendChild(
        this.e('span', { class: 'ref-chip vlan-chip', role: 'listitem', 'data-vlan': v }, [
          v.replace('-', '–'),
          this.e('button', { type: 'button', class: 'mini', 'data-act': 'vlan-remove', 'data-p': J(p), 'data-v': v, 'aria-label': `Remove VLAN ${v} from ${id}`, title: `Remove VLAN ${v}` }, ['×']),
        ]),
      );
    }
    const input = this.e('input', {
      type: 'text',
      id: uid,
      'data-p': J(vp),
      'data-t': 'vlan-combo',
      'data-o': entry.kind,
      'aria-label': `Add VLANs to ${id}`,
      spellcheck: 'false',
      inputmode: 'text',
      placeholder: own.length ? 'add a VLAN or range' : routed ? '(routed)' : '10, or 10, 20, 30-39',
    }) as HTMLInputElement;
    if (routed) input.disabled = true;
    const ownIds = l2 ? l2.vlans : [];
    const choices = model
      ? vlanChoices(model)
          .filter((c) => ownIds.indexOf(c.id) < 0)
          .map((c) => {
            const nets = model.networks.filter((n) => n.vlan === c.id).map((n) => n.label || n.id);
            return { id: c.id, name: nets.length ? nets.join(', ') : c.names.length ? `on ${c.names.length} port${c.names.length === 1 ? '' : 's'} or interface${c.names.length === 1 ? '' : 's'}` : '' };
          })
      : [];
    // a pick (or what is typed) is added through the change handler: one undo step, the field keeps the focus
    const add = (): void => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const ctl = comboBox(input, {
      what: 'VLANs of the model',
      button: false,
      choices: (typed) => {
        const q = typed.toLowerCase();
        return choices.filter((c) => !q || String(c.id).indexOf(q) === 0 || c.name.toLowerCase().indexOf(q) >= 0).map((c) => ({ value: String(c.id), text: `VLAN ${c.id}`, note: c.name }));
      },
      empty: (typed) => (typed ? 'A VLAN ID or range: press Enter to add it' : 'Type a VLAN ID (1–4094) or a range such as 100-199'),
    });
    ctl.classList.add('vlan-combo');
    ctl.insertBefore(chips, input);
    input.addEventListener('input', () => {
      if (!/[,;]\s*$/.test(input.value)) return;
      input.value = input.value.replace(/[,;]\s*$/, '');
      add();
    });
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !ev.defaultPrevented) {
        ev.preventDefault();
        if (input.value.trim()) add();
      } else if (ev.key === 'Backspace' && !input.value && own.length) {
        // the last VLAN goes (one undo step)
        ev.preventDefault();
        const last = chips.querySelector('.vlan-chip:last-child [data-act="vlan-remove"]') as HTMLElement | null;
        if (last) last.click();
      }
    });
    const switchPort = capabilities({ type: type }).switchFeatures && !routed;
    const label = `VLANs${switchPort ? ' *' : ''}`;
    const help = routed ? 'A routed port has no VLANs.' : 'One VLAN: access (untagged). Several: a trunk, tagged except its native VLAN.';
    // (the field describes the combobox by its hint)
    const f = this.field(label, ctl, vp, help);
    // the mode badge beside the label (its words say it)
    const badge = this.modeBadge(l2);
    if (badge) f.insertBefore(badge, f.children[1] || null);
    box.appendChild(f);
    // a trunk's native VLAN
    if (ownIds.length > 1 || doc.get(p.concat('native'))) {
      const cur = doc.text(p.concat('native')) || '';
      const sel = this.e('select', { 'data-p': J(p.concat('native')), 'data-t': 'vlan-native', 'data-o': entry.kind, 'aria-label': `Native VLAN of ${id}` }) as HTMLSelectElement;
      sel.appendChild(this.e('option', { value: '' }, ['None: every VLAN tagged']));
      if (cur && ownIds.indexOf(Number(cur)) < 0) sel.appendChild(this.e('option', { value: cur }, [`${cur} (not one of its VLANs)`]));
      if (ownIds.length <= 400) for (const v of ownIds) sel.appendChild(this.e('option', { value: String(v) }, [`VLAN ${v}`]));
      sel.value = cur;
      box.appendChild(this.field('Native VLAN', sel, p.concat('native'), 'Untagged on the trunk; every other VLAN is tagged.'));
    }
    // a Layer 3 switch's routed port
    if (l3switch || routed) {
      const cb = this.e('input', { type: 'checkbox', id: uid + '-routed', 'data-act': 'port-routed', 'data-p': J(p) }) as HTMLInputElement;
      cb.checked = routed;
      const why = 'A switch port that works as a router interface: it routes with its own IP, no VLANs.';
      const loses = own.length && !routed ? 'Setting it to routed removes its VLANs (one undo step).' : '';
      box.appendChild(this.e('div', { class: 'field' }, [this.e('label', { class: 'check', for: uid + '-routed', title: why }, [cb, ' Routed port']), this.e('div', { class: 'help' }, [why]), loses ? this.e('div', { class: 'muted small' }, [loses]) : null]));
    }
    // suggestions: the same as a neighbouring port, or as the connected port
    const sugg = this.vlanSuggestions(devIndex, p, id);
    if (sugg.length && !routed) {
      const row = this.e('div', { class: 'helpers', role: 'group', 'aria-label': `Suggestions for the VLANs of ${id}` });
      for (const s of sugg) row.appendChild(this.e('button', { type: 'button', class: 'chip', 'data-act': 'vlan-copy', 'data-index': String(devIndex), 'data-id': id, 'data-v': s.vlans, 'data-n': s.native, title: s.title }, [s.label]));
      box.appendChild(row);
    }
    return box;
  }

  /** "Same as <the port before it>" and "Like the connected port", when they would change something. */
  private vlanSuggestions(devIndex: number, p: Path, id: string): Array<{ label: string; title: string; vlans: string; native: string }> {
    const model = this.doc.result.model;
    const devId = this.doc.text(['devices', devIndex, 'id']) || '';
    const d = model ? model.index.devices.get(devId) : undefined;
    if (!model || !d || !id) return [];
    const mine = portL2(model, devId, id);
    const same = (l: PortL2): boolean => !!mine && mine.vlans.join(',') === l.vlans.join(',') && mine.native === l.native;
    const out: Array<{ label: string; title: string; vlans: string; native: string }> = [];
    // the nearest port before it (by name) that has VLANs of its own
    const ports = sortedByName(d.interfaces.filter((x) => x.id !== id && x.vlans.length > 0 && lagOf(model, devId, x.id) === undefined), (x) => x.id);
    const before = ports.filter((x) => compareNames(x.id, id) < 0);
    const near = before.length ? before[before.length - 1] : ports[0];
    if (near) {
      const l = portL2(model, devId, near.id) as PortL2;
      if (!same(l)) out.push({ label: `Same as ${near.id}`, title: `${portBadgeText(l)}, like ${near.id}`, vlans: vlanRangesText(l.vlans), native: l.native !== undefined ? String(l.native) : '' });
    }
    // the port at the other end of its cable
    const lid = model.index.ifaceLink.get(ifaceKey(devId, id));
    const lk = lid !== undefined ? model.index.links.get(lid) : undefined;
    if (lk) {
      const far = lk.a.device === devId && lk.a.iface === id ? lk.b : lk.a;
      const fl = endL2(model, far);
      if (fl && isBridgePort(fl) && !same(fl)) out.push({ label: `VLANs of the connected port`, title: `${far.device}:${far.iface}: ${portBadgeText(fl)}`, vlans: vlanRangesText(fl.vlans), native: fl.native !== undefined ? String(fl.native) : '' });
    }
    return out;
  }

  /** A VLAN interface's bridge ports, read-only, by mode; each a link to its port. Replaces "Ports carrying its VLAN". */
  private bridgePortsField(devIndex: number, p: Path): HTMLElement {
    const doc = this.doc;
    const model = doc.result.model;
    const dev = doc.text(['devices', devIndex, 'id']);
    const id = doc.text(p.concat('id'));
    const help = 'Every port of this device whose VLANs include its VLAN (set on the ports).';
    const inf = model && dev && id ? model.index.interfaces.get(ifaceKey(dev, id)) : undefined;
    if (!model || !inf) return this.derivedField('Bridge ports', 'bridge-ports', [this.e('span', { class: 'muted' }, ['Not available while this interface has errors.'])], help);
    const vlans = interfaceVlans(model, inf);
    const parent = subinterfaceParent(model, inf);
    if (parent !== undefined) {
      return this.derivedField(`Subinterface of`, 'bridge-ports', [this.e('button', { type: 'button', class: 'ref', 'data-goto': `iface:${inf.device}:${parent}` }, [parent]), this.e('span', { class: 'ro small' }, [` VLAN ${vlans.join(', ')} tagged`])], 'Its name says its port (port.number): its VLAN is 802.1Q-tagged there.');
    }
    const g = vlanPortsByMode(model, inf);
    const groups: HTMLElement[] = [];
    for (const [label, ids] of [['Access', g.access], ['Trunk', g.trunk]] as Array<[string, string[]]>) {
      if (!ids.length) continue;
      const row = this.e('li', { 'data-mode': label.toLowerCase() }, [this.e('span', { class: 'ro' }, [label + ': '])]);
      portRuns(ids).forEach((r, k) => {
        if (k) row.appendChild(this.e('span', {}, [', ']));
        row.appendChild(this.e('button', { type: 'button', class: 'ref', 'data-goto': `iface:${inf.device}:${r.first}`, 'data-port': r.first }, [r.last !== undefined ? r.first : r.text]));
        if (r.last !== undefined) {
          row.appendChild(this.e('span', {}, ['–']));
          row.appendChild(this.e('button', { type: 'button', class: 'ref', 'data-goto': `iface:${inf.device}:${r.last}`, 'data-port': r.last, 'aria-label': r.last }, [r.text.slice(r.text.indexOf('–') + 1)]));
        }
      });
      groups.push(row);
    }
    const body = groups.length ? [this.e('ul', { class: 'derived-list bridge-ports' }, groups)] : [this.e('span', { class: 'muted' }, [`No port of this device has VLAN ${vlans.join(', ')}.`])];
    return this.derivedField(`Bridge ports (VLAN ${vlans.join(', ')})`, 'bridge-ports', body, help);
  }

  /**
   * One end of a link: the port it plugs into and what that port is set to
   * (speed, duplex). Its VLANs are the port's (set on the port's card):
   * shown here read-only, with the networks of those VLANs.
   */
  private endPortField(endPath: Path, side: string): HTMLElement {
    const doc = this.doc;
    const hasEnd = !!this.epParts(endPath).device;
    const box = this.e('div', { class: 'tag-ed', 'data-tag-end': side });
    if (!hasEnd) {
      box.appendChild(this.e('span', { class: 'muted small' }, ['Choose the device of this end first.']));
      return this.field(`End ${side}: port`, box, endPath.concat('speed'));
    }
    // the port's own speed and duplex (FORM-10): folded under Port details unless written, since the cable has the speed
    const speed = this.input(endPath.concat('speed'), 'end-text', doc.text(endPath.concat('speed')) || '', { 'data-k': 'speed', placeholder: 'e.g. 1G', 'aria-label': `Port speed at end ${side}` });
    const pk = J(endPath.concat('#port'));
    const port = this.e('details', { class: 'adv-section port-details', 'data-card': pk });
    const written = ['speed', 'duplex'].filter((k) => doc.get(endPath.concat(k)) !== undefined).length;
    port.appendChild(this.e('summary', {}, [`Port details${written ? ` (${written} set)` : ''}`]));
    port.appendChild(this.field('Port speed (if it differs from the cable)', speed, endPath.concat('speed')));
    const dpx = this.e('select', { 'data-p': J(endPath), 'data-t': 'end-duplex', 'aria-label': `Duplex at end ${side}` }) as HTMLSelectElement;
    const curDpx = doc.text(endPath.concat('duplex')) || '';
    dpx.appendChild(this.e('option', { value: '' }, ['Not modelled']));
    if (curDpx && (DUPLEXES as readonly string[]).indexOf(curDpx) < 0) dpx.appendChild(this.e('option', { value: curDpx }, [curDpx + ' (not a duplex)']));
    for (const x of DUPLEXES) dpx.appendChild(this.e('option', { value: x }, [x === 'auto' ? 'Auto' : x === 'full' ? 'Full' : 'Half']));
    dpx.value = curDpx;
    port.appendChild(this.field('Duplex', dpx, endPath.concat('duplex')));
    if (written || this.open.has(pk) || port.querySelector('.field-err, .field-warn')) port.setAttribute('open', '');
    box.appendChild(port);
    const model = doc.result.model;
    const l = model ? model.index.links.get(doc.text([endPath[0], endPath[1], 'id']) || '') : undefined;
    const end = l ? (endPath[2] === 'a' ? l.a : l.b) : undefined;
    if (model && end && end.iface !== undefined) {
      const l2 = endL2(model, end);
      const nets = endNetworks(model, end);
      const src = l2 && l2.lag !== undefined ? l2.lag : end.iface;
      box.appendChild(
        this.derivedField(
          'VLANs (of the port)',
          'end-vlans',
          [
            this.modeBadge(l2) || this.e('span', { class: 'muted' }, ['No VLANs (untagged)']),
            this.e('span', {}, [' ']),
            this.e('button', { type: 'button', class: 'ref', 'data-goto': `iface:${end.device}:${src}` }, [`set on ${end.device}:${src}`]),
            nets.length ? this.e('div', { class: 'ro small' }, ['Networks: ' + nets.map((n) => (model.index.networks.get(n) as { label: string }).label).join(', ')]) : null,
          ],
          'What the cable carries here follows from the port’s VLANs.',
        ),
      );
    }
    const node = doc.get(endPath);
    if (node && node.kind === 'map') box.appendChild(this.otherProps(endPath, 'linkEnd'));
    return this.e('div', { class: 'field tag-field', 'data-tagging': side }, [this.e('label', {}, [`End ${side}: port`]), box]);
  }

  /** How the two ports of a cable disagree, shown but never repaired. */
  private tagMismatchNote(linkIndex: number): HTMLElement {
    const model = this.doc.result.model;
    const l = model ? model.index.links.get(this.doc.text(['links', linkIndex, 'id']) || '') : undefined;
    const mm = l && model ? tagMismatch(model, l) : null;
    if (!mm) return this.e('div', { class: 'net-match', 'data-tag-mismatch': 'no' });
    return this.e('div', { class: 'net-mismatch-note field-warn', 'data-tag-mismatch': 'yes', role: 'status' }, ['⚠ The two ports disagree (' + tagMismatchText(mm) + '). Nothing is changed automatically.']);
  }

  // ------------------------------------------------------------ static routes

  /**
   * The static routes of a device, after its interfaces and DNS names: a
   * card per route, in display order (VRF, destination, distance; the file
   * keeps its order). A device whose type has no routing table offers none.
   */
  private routesList(devIndex: number): HTMLElement {
    const doc = this.doc;
    const entries = doc.routeEntries(devIndex);
    const model = doc.result.model;
    const dev = doc.text(['devices', devIndex, 'id']) || '';
    const md = model ? model.index.devices.get(dev) : undefined;
    const order = (e: RouteEntry): string => {
      const r = md ? md.routes.find((x) => x.index === e.index) : undefined;
      // (the default route first in its table)
      return [e.vrf, /^(0\.0\.0\.0\/0|::\/0)$/.test(e.prefix) ? '0' : '1', r ? '0' : '1', e.prefix, e.distance.padStart(3, '0'), e.metric.padStart(10, '0'), e.via, e.iface, String(e.index).padStart(4, '0')].join('|');
    };
    const sorted = entries.slice().sort((a, b) => (order(a) < order(b) ? -1 : order(a) > order(b) ? 1 : 0));
    const sec = this.e('section', { class: 'sub', 'data-list': 'routes' }, [
      this.e('div', { class: 'sub-head' }, [
        this.e('h4', {}, [`Static routes (${entries.length})`]),
        this.e('span', { class: 'ctl row' }, [this.e('button', { type: 'button', class: 'mini', 'data-act': 'add-route', 'data-index': String(devIndex), title: 'Add a static route to this device' }, ['+ Route'])]),
      ]),
      entries.length ? null : this.e('p', { class: 'muted small' }, ['No static route.']),
    ]);
    const n = doc.get(['devices', devIndex, 'routes']);
    if (n && n.kind !== 'seq' && !(n.kind === 'scalar' && n.value === null)) sec.appendChild(this.e('p', { class: 'field-err' }, ['"routes" is not a list; fix it in the YAML tab.']));
    const words = new Map(sorted.map((e) => [J(e.path), [e.prefix, e.via, e.iface, e.blackhole ? 'blackhole' : '', e.vrf, e.name, doc.text(e.path.concat('description')) || ''].join(' ').toLowerCase()] as [string, string]));
    const rf = sorted.length >= FILTER_FROM ? this.listFilter(`routes|${dev}`, 'routes', 'Prefix, next hop or comment', [], true, (key, v) => v.text.toLowerCase().split(/\s+/).every((t) => (words.get(key) || '').indexOf(t) >= 0)) : null;
    if (rf) sec.appendChild(rf.bar);
    for (const e of sorted) sec.appendChild(this.routeCard(devIndex, e));
    if (rf) rf.apply(sec);
    return sec;
  }

  /**
   * How a device that routes nothing reaches other networks: its default gateway as one field (an IPv6 one too, once it
   * has an IPv6 address or such a route), then "+ Static route" and one line per route written besides it. A default
   * route that says more than its next hop keeps its line, so nothing written is hidden.
   */
  private hostRoutes(devIndex: number): HTMLElement {
    const doc = this.doc;
    const entries = doc.routeEntries(devIndex);
    const lp: Path = ['devices', devIndex, 'routes'];
    const sec = this.e('section', { class: 'sub host-routes', 'data-list': 'routes' }, []);
    const n = doc.get(lp);
    if (n && n.kind !== 'seq' && !(n.kind === 'scalar' && n.value === null)) sec.appendChild(this.e('p', { class: 'field-err' }, ['"routes" is not a list; fix it in the YAML tab.']));
    const v6 = doc.interfaceEntries(devIndex).some((e) => this.listTexts(e.path.concat('ip')).some((a) => a.indexOf(':') >= 0));
    const asField = new Set<number>();
    for (const prefix of ['0.0.0.0/0', '::/0']) {
      const e = entries.find((x) => x.prefix === prefix && !x.blackhole && !x.vrf);
      if (prefix === '::/0' && !e && !v6) continue;
      const p = e ? e.path.concat('via') : lp;
      const own = prefix === '::/0';
      const label = own ? 'IPv6 default gateway' : 'Default gateway';
      const ctl = this.input(p, 'default-gw', e ? e.via : '', { 'data-index': String(devIndex), 'data-v': prefix, placeholder: !e && !own && this.byDhcp(devIndex) ? 'from its DHCP lease' : !e && !own && this.byPppoe(devIndex) ? 'from its PPPoE session' : own ? '2001:db8::1' : '10.0.0.1' });
      const model = doc.result.model;
      const dev = this.devName(devIndex);
      const cands = model ? nextHopCandidates(model, dev, vrfKey('')).filter((c) => (c.address.indexOf(':') >= 0) === own) : [];
      const f = this.field(label, ctl, e ? p : ['devices', String(devIndex), 'routes', '#gateway'], `The router it sends everything to that is not in its own networks. Written as a static route to ${prefix}.`);
      this.suggestBox(ctl, cands.map((c) => c.address), 'routers in its networks');
      sec.appendChild(f);
      if (!e) continue;
      const node = doc.get(e.path);
      const plain = !!node && node.kind === 'map' && Array.from(node.entries.keys()).every((k) => k === 'prefix' || k === 'via' || (k === 'name' && /^default( gateway| route)?$/i.test(e.name)));
      const selected = !!this.sel && !!this.sel.route && J(this.sel.route) === J(e.path);
      const others = doc.issuesAt(e.path).some((x) => J((doc.issuePath(x) || []) as Path) !== J(p));
      if (plain && !selected && !others) asField.add(e.index);
    }
    for (const e of entries) if (!asField.has(e.index)) sec.appendChild(this.routeCard(devIndex, e));
    sec.appendChild(this.e('div', { class: 'rule-add' }, [this.e('button', { type: 'button', class: 'mini', 'data-act': 'add-route', 'data-index': String(devIndex), title: 'Add a static route: a network it reaches through another router' }, ['+ Static route'])]));
    return sec;
  }

  /** The default gateway typed: its route is added, its next hop changed or, emptied, the route removed; one undo step. */
  private setGateway(devIndex: number, p: Path, prefix: string, v: string): string {
    const doc = this.doc;
    const dev = this.devName(devIndex);
    const written = p[p.length - 1] === 'via';
    if (!written) {
      if (!v) return '';
      doc.addRoute(devIndex, [['prefix', v.indexOf(':') >= 0 ? '::/0' : prefix], ['via', v]]);
      return `Default gateway of ${dev}: ${v}.`;
    }
    if (v) {
      doc.setText(p, v);
      return `Default gateway of ${dev}: ${v}.`;
    }
    const node = doc.get(p.slice(0, -1));
    if (node && node.kind === 'map' && Array.from(node.entries.keys()).every((k) => k === 'prefix' || k === 'via' || k === 'name')) doc.deleteRoute(devIndex, p[3] as number);
    else doc.setText(p, '');
    return `Default gateway of ${dev} removed.`;
  }

  private routeCard(devIndex: number, e: RouteEntry): HTMLElement {
    const doc = this.doc;
    const p = e.path;
    const iss = doc.issuesAt(p);
    const errs = iss.filter((i) => i.severity === 'error').length;
    const nextHop = e.blackhole ? 'blackhole' : [e.via ? 'via ' + e.via : '', e.iface ? 'dev ' + e.iface : ''].filter((x) => x).join(' ') || '(no next hop)';
    const summary = [e.prefix || '(no prefix)', nextHop, e.distance ? 'AD ' + e.distance : '', e.vrf ? 'VRF ' + e.vrf : '', e.name].filter((x) => !!x).join(' · ');
    const card = this.e('details', { class: 'card route-card' + (errs ? ' has-err' : ''), 'data-card': J(p), 'data-route': String(e.index) });
    const selected = !!this.sel && !!this.sel.route && J(this.sel.route) === J(p);
    if (this.open.has(J(p)) || selected) card.setAttribute('open', '');
    card.appendChild(
      this.e('summary', {}, [
        this.e('span', { class: 'card-title' }, [summary]),
        iss.length ? this.badge(errs, iss.length - errs) : null,
        this.e('button', { type: 'button', class: 'mini', 'data-act': 'dup-route', 'data-index': String(devIndex), 'data-k': String(e.index), title: 'Duplicate this route (e.g. for a backup with another distance)', 'aria-label': `Duplicate route ${e.prefix}` }, [icon(this.d, 'duplicate') as unknown as Node]),
        this.e('button', { type: 'button', class: 'mini danger', 'data-act': 'del-route', 'data-index': String(devIndex), 'data-k': String(e.index), title: 'Delete this route', 'aria-label': `Delete route ${e.prefix}` }, ['×']),
      ]),
    );
    const node = doc.get(p);
    if (!node || node.kind !== 'map') {
      card.appendChild(this.e('div', { class: 'field-err' }, ['This entry is not a mapping with "prefix:" and a next hop; fix it in the YAML tab or delete it.']));
      return card;
    }
    const o = 'route';
    const rm = doc.result.model;
    const rdev = doc.text(['devices', devIndex, 'id']) || '';
    const rname = `route ${e.prefix || '(new)'} of ${rdev}`;
    card.appendChild(this.withHelpers(this.textField(p.concat('prefix'), 'Destination prefix', o, 'text', undefined, 'IPv4 or IPv6 prefix; 0.0.0.0/0 or ::/0 for a default route.', '10.0.0.0/8'), p.concat('prefix'), 'text', rm ? routePrefixSuggestions(rm, rdev, e.prefix) : [], 'destination prefix', rname));
    // the blackhole switch: a route either has a next hop or drops the traffic
    const sw = this.e(
      'button',
      { type: 'button', class: 'mini dhcp-switch' + (e.blackhole ? ' on' : ''), role: 'switch', 'aria-checked': e.blackhole ? 'true' : 'false', 'data-act': 'blackhole', 'data-p': J(p), title: e.blackhole ? 'Make the route forward again (then enter its next hop)' : 'Make this a blackhole (null) route: its next hop is removed' },
      ['Blackhole ', this.e('span', { class: 'dhcp-state' }, [e.blackhole ? 'on' : 'off'])],
    );
    card.appendChild(this.field('Blackhole (null route)', sw, p.concat('blackhole'), e.blackhole ? 'Traffic to the prefix is dropped.' : undefined));
    if (!e.blackhole) {
      const model = doc.result.model;
      const dev = doc.text(['devices', devIndex, 'id']) || '';
      const cands = model ? nextHopCandidates(model, dev, vrfKey(e.vrf)) : [];
      card.appendChild(this.textField(p.concat('via'), 'Next-hop address', o, 'text', cands.map((c) => c.address), cands.length ? 'Suggestions: neighbours in this device’s networks.' : 'An address in a network of this device, or one a route resolves.', 'Address'));
      const ifs = sortedByName(doc.interfaceEntries(devIndex).filter((x) => !!x.id), (x) => x.id as string).map((x) => x.id as string);
      card.appendChild(this.refField(p.concat('interface'), 'Exit interface', o, ifs, 'Optional with an address; alone for a point-to-point or tunnel interface.'));
    }
    card.appendChild(this.withHelpers(this.intField(p.concat('distance'), 'Administrative distance (1–255)', o, 'Empty: route selection takes 1. A higher distance makes a floating (backup) route.'), p.concat('distance'), 'int', distanceSuggestions(e.distance), 'administrative distance', rname));
    card.appendChild(this.intField(p.concat('metric'), 'Metric', o, 'Optional: among routes with the same distance, the lower metric is used.'));
    const model = doc.result.model;
    const dev = doc.text(['devices', devIndex, 'id']) || '';
    card.appendChild(this.vrfField(p.concat('vrf'), model && dev ? rname : 'route', 'Empty: the default table.'));
    card.appendChild(this.textField(p.concat('name'), 'Name', o));
    card.appendChild(this.textField(p.concat('description'), 'Description', o, 'textarea'));
    card.appendChild(this.attrsField(p.concat('attrs'), 'Attributes (attrs)', o));
    card.appendChild(this.otherProps(p, o));
    return card;
  }

  /**
   * "+ Route": a new, empty route (one undo step), selected with its card
   * open. Nothing is filled in for the user: the card shows what is still
   * missing (the destination prefix and the next hop).
   */
  private addRoute(devIndex: number): void {
    const k = this.doc.addRoute(devIndex, [['prefix', '']]);
    const path: Path = ['devices', devIndex, 'routes', k];
    this.didCreate(path, `Route added to ${this.devName(devIndex)} — enter its destination prefix and next hop.`, this.d.querySelector('[data-act="add-route"]'), { sel: { kind: 'device', index: devIndex, route: path } });
  }

  /**
   * A relation's direction as a two-way switch.  /**
   * A relation's direction as a two-way switch. Bidirectional is the default
   * and is not written; unidirectional runs from the first endpoint to the
   * last, so the endpoint order matters (↑ reorders).
   */
  /** A relation's direction, or a link's (`link`: from end A to end B). */
  private directionField(p: Path, link = false): HTMLElement {
    const cur = this.doc.text(p);
    const on = cur === undefined ? 'bidirectional' : cur;
    const valid = (DIRECTIONS as readonly string[]).indexOf(on) >= 0;
    const label: { [k in Direction]: string } = { bidirectional: 'Bidirectional', unidirectional: 'Unidirectional' };
    const sw = this.e(
      'div',
      { class: 'seg dir-switch', role: 'radiogroup', 'aria-label': 'Direction', 'data-direction': valid ? on : 'invalid' },
      DIRECTIONS.map((d) =>
        this.e('button', { type: 'button', class: 'mini' + (d === on ? ' active' : ''), role: 'radio', 'aria-checked': d === on ? 'true' : 'false', 'data-act': 'direction', 'data-p': J(p), 'data-k': d }, [label[d]]),
      ),
    );
    const help = link
      ? on === 'unidirectional'
        ? 'End A → End B only (simplex fibre, a data diode, a TAP or SPAN feed), with an arrow; traffic is never traced the other way. Swap the ends to turn it.'
        : 'The default. Unidirectional: End A → End B only (simplex fibre, a data diode, a TAP or SPAN feed).'
      : on === 'unidirectional'
        ? 'First endpoint → last, with an arrow. Reorder with ↑ to turn it.'
        : 'The default. Unidirectional: first endpoint → last (e.g. syslog).';
    return this.field('Direction', sw, p, valid ? help : `"${on}" is not a direction: choose one.`);
  }

  /** The network's one prefix. */
  private cidrField(p: Path, order: string): HTMLElement {
    const n = this.doc.get(p);
    if (n && n.kind !== 'scalar') {
      // a list from a file: shown, with the error, so it can be fixed in the YAML tab
      return this.field('IP network (CIDR)', this.generic(p, n, 0), p, 'A network has exactly one prefix. Keep one here and make a network for each other prefix.');
    }
    return this.field(
      'IP network (CIDR)',
      this.input(p, 'text', this.doc.text(p) || '', { 'data-o': order, placeholder: '192.0.2.0/24 or 2001:db8::/64' }),
      p,
      'Required: exactly one IPv4 or IPv6 prefix. Every device with a configured address inside it is a member.',
    );
  }

  // -------------------------------------------------------------- endpoints

  private deviceIds(): string[] {
    return this.ids('device');
  }

  /**
   * Interface ids of a device id, alphabetically, with a marker for the ones
   * that are not physical. A link end (`physicalOnly`) can only name a
   * physical interface.
   */
  private ifaceOptions(devId: string, physicalOnly: boolean): Array<{ id: string; label: string }> {
    const ent = this.doc.findEntity('device', devId);
    if (!ent) return [];
    const entries = this.doc.interfaceEntries(ent.index).filter((e) => !!e.id && (!physicalOnly || e.kind === 'interface'));
    return sortedByName(entries, (e) => e.id as string).map((e) => {
      const id = e.id as string;
      return { id, label: e.kind === 'interface' ? id : `${id} (${interfaceKindLabel(this.entryKind(e)).toLowerCase()})` };
    });
  }

  private epParts(p: Path): { device: string; iface: string } {
    const t = this.epText(p);
    const c = t.indexOf(':');
    return { device: c < 0 ? t : t.slice(0, c), iface: c < 0 ? '' : t.slice(c + 1) };
  }

  /**
   * An endpoint's device and port. The pair is where the diagram attaches
   * the end (data-end: pointing at it marks that in the diagram); what an
   * unnamed port means is said in the empty option ("whole device"), and in
   * full in the pair's tooltip, instead of a note repeated under every end.
   */
  private epControls(p: Path, order: string): HTMLElement {
    const { device, iface } = this.epParts(p);
    const cable = order === 'link';
    const devSel = this.selectEl(p, 'ep-dev', order, this.endpointDevices(p, device), device, '(device)');
    const ifSel = this.e('select', { 'data-p': J(p), 'data-t': 'ep-if', 'data-o': order }) as HTMLSelectElement;
    ifSel.appendChild(this.e('option', { value: '', title: cable ? 'No port named: the cable ends at the device itself (a hollow end in the diagram).' : 'No interface named: drawn from the device-level port, beside its name.' }, ['(whole device)']));
    const opts = this.ifaceOptions(device, order === 'link');
    if (iface && !opts.some((o) => o.id === iface)) ifSel.appendChild(this.e('option', { value: iface }, [iface + ' (missing!)']));
    for (const o of opts) ifSel.appendChild(this.e('option', { value: o.id }, [o.label]));
    ifSel.value = iface;
    return this.e('span', { class: 'ctl row ep-bind', 'data-end': device ? (iface ? `iface:${device}:${iface}` : 'device:' + device) : '', title: this.bindingText(device, iface, cable) }, [devSel, ifSel]);
  }

  private endpointField(p: Path, label: string, order: string, _ext: boolean): HTMLElement {
    return this.field(label, this.epControls(p, order), p, undefined);
  }

  /**
   * Where the diagram attaches an endpoint: the port of the interface it
   * names, or the device-level port (a relation) / the device itself (a
   * cable). (The pair of selects is marked as an end of the selection: markSelection.)
   */
  private bindingText(device: string, iface: string, cable: boolean): string {
    return !device
      ? ''
      : iface
        ? cable
          ? `Plugged into the port ${iface} of ${device}.`
          : `Drawn from the port of ${iface} on ${device} (beside its row; its name is the end label).`
        : cable
          ? `Plugged into ${device} as a whole (no port named): a hollow end in the diagram.`
          : `Bound to ${device} as a whole: drawn from its device-level port, beside its name.`;
  }

  private endpointList(p: Path, label: string, order: string): HTMLElement {
    const doc = this.doc;
    const n = doc.get(p);
    const box = this.e('div', { class: 'ep-list' });
    const items = n && n.kind === 'seq' ? n.items : [];
    items.forEach((it, k) => {
      const ip = p.concat(k);
      const iss = doc.issuesAt(ip);
      const rowEl = this.e('div', { class: 'ep-row' + (iss.some((i) => i.severity === 'error') ? ' invalid' : '') }, [
        this.e('div', { class: 'ep-main' }, [
          this.epControls(ip, 'endpoint'),
          this.e('button', { type: 'button', class: 'mini', 'data-act': 'move-up', 'data-p': J(ip), title: 'Move up', 'aria-label': `Move endpoint ${k + 1} up` }, ['↑']),
          this.e('button', { type: 'button', class: 'mini', 'data-act': 'del-item', 'data-p': J(ip), title: 'Remove endpoint', 'aria-label': `Remove endpoint ${k + 1}` }, ['×']),
        ]),
      ]);
      // an endpoint is a device and, optionally, one of its interfaces; keys a file adds beyond that are shown so they can be removed
      if (it.kind === 'map') rowEl.appendChild(this.otherProps(ip, 'endpoint'));
      for (const is of iss) rowEl.appendChild(this.issueMsg(is));
      box.appendChild(rowEl);
    });
    if (n && n.kind !== 'seq' && !(n.kind === 'scalar' && n.value === null)) box.appendChild(this.e('div', { class: 'field-err' }, ['Not a list; fix it in the YAML tab.']));
    box.appendChild(this.selectEl(p, 'ep-append', order, this.endpointDevices(p.concat(0), ''), '', '+ add endpoint (device)…'));
    const why = this.layer3Note(p.concat(0));
    if (why) box.appendChild(this.e('p', { class: 'muted small' }, [why]));
    return this.field(label, box, p.length ? [] : p);
  }

  /** The relation an endpoint path belongs to needs Layer 3 at every end (OSPF, BGP, VRRP, a tunnel …)? */
  private endpointNeedsLayer3(p: Path): boolean {
    if (p[0] !== 'relations' || typeof p[1] !== 'number') return false;
    const proto = this.doc.text(['relations', p[1], 'protocol']) || '';
    const model = this.doc.result.model;
    const base = model ? protocolBase(model.protocols, normalizeProtocol(proto)) : normalizeProtocol(proto);
    const cat = this.doc.text(['relations', p[1], 'category']) || (model && proto ? lookupProtocol(model.protocols, proto).category : '');
    return relationNeedsLayer3(base, cat);
  }

  /** The devices an endpoint may name: every device, but no Layer 2 switch for a relation that needs Layer 3 (the current one stays). */
  private endpointDevices(p: Path, current: string): string[] {
    if (!this.endpointNeedsLayer3(p)) return this.deviceIds();
    return this.deviceIds().filter((id) => id === current || !this.isL2Switch(id));
  }

  private isL2Switch(id: string): boolean {
    const model = this.doc.result.model;
    const d = model ? model.index.devices.get(id) : undefined;
    return !!d && isLayer2Switch(d);
  }

  /** Why Layer 2 switches are not offered as endpoints ('' when they are, or there are none). */
  private layer3Note(p: Path): string {
    if (!this.endpointNeedsLayer3(p)) return '';
    const l2 = this.deviceIds().filter((id) => this.isL2Switch(id));
    if (!l2.length) return '';
    return `Not offered: ${l2.join(', ')} (Layer 2 switch${l2.length === 1 ? '' : 'es'}; this protocol requires Layer 3 — make it a Layer 3 switch first).`;
  }

  private overField(p: Path, label: string, order: string, selfIndex: number): HTMLElement {
    const doc = this.doc;
    const self = doc.text(['relations', selfIndex, 'id']);
    const cur = this.listTexts(p);
    const box = this.e('div', { class: 'list-ed' });
    const n = doc.get(p);
    const kinds = new Map<string, string>();
    for (const k of ['link', 'relation', 'network'] as EntityKind[]) for (const id of this.ids(k)) kinds.set(id, k);
    cur.forEach((id, k) => {
      const ip = n && n.kind === 'seq' ? p.concat(k) : p;
      box.appendChild(
        this.e('div', { class: 'list-row' + (kinds.has(id) ? '' : ' invalid') }, [
          this.e('span', { class: 'ref-chip' }, [`${kinds.get(id) || 'missing'}: ${id}`]),
          this.e('button', { type: 'button', class: 'mini', 'data-act': 'del-item', 'data-p': J(ip), title: 'Remove' }, ['×']),
        ]),
      );
    });
    const opts = Array.from(kinds.keys()).filter((id) => id !== self && cur.indexOf(id) < 0);
    const s = this.e('select', { 'data-p': J(p), 'data-t': 'over-append', 'data-o': order }) as HTMLSelectElement;
    s.appendChild(this.e('option', { value: '' }, ['+ add link / relation / network…']));
    for (const id of opts) s.appendChild(this.e('option', { value: id }, [`${kinds.get(id)}: ${id}`]));
    box.appendChild(s);
    return this.field(label, box, p, 'What it rides on: cables, networks or relations (e.g. GRE over IPsec), also a tunnel of other devices on its way.');
  }

  // --------------------------------------------------- generic / attributes

  private attrsField(p: Path, label: string, order: string): HTMLElement {
    const n = this.doc.get(p);
    const key = J(p);
    const det = this.e('details', { class: 'attrs', 'data-card': key });
    const count = n && n.kind === 'map' ? n.entries.size : 0;
    if (this.open.has(key) || this.doc.issuesAt(p).length) det.setAttribute('open', '');
    det.appendChild(this.e('summary', {}, [`${label}${count ? ' (' + count + ')' : ''}`]));
    // what becomes of the values (so that an address that turns up on the diagram is no surprise)
    det.appendChild(this.e('p', { class: 'help attrs-help' }, [label.indexOf('Protocol-specific') === 0 ? 'Protocol parameters. A value with an IP, prefix or MAC is drawn on the diagram.' : 'Your own data. A value with an IP, prefix or MAC is drawn on the diagram.']));
    if (n && n.kind !== 'map') {
      det.appendChild(this.e('div', { class: 'field-err' }, ['"attrs" must be a mapping of key: value pairs.']));
      det.appendChild(this.generic(p, n, 0));
    } else det.appendChild(this.genericMap(p, n && n.kind === 'map' ? n : null, 0, order));
    for (const is of this.doc.issuesAt(p, true)) det.appendChild(this.issueMsg(is));
    return det;
  }

  /** Keys of the entity that the format does not define: shown and editable, never dropped. */
  private otherProps(base: Path, kind: string, shownElsewhere: string[] = []): HTMLElement {
    const n = base.length ? this.doc.get(base) : this.doc.root;
    const known = (KNOWN[kind] || []).concat(shownElsewhere);
    const box = this.e('div', { class: 'other' });
    if (!n || n.kind !== 'map') return box;
    const extra = Array.from(n.entries.keys()).filter((k) => known.indexOf(k) < 0);
    if (!extra.length) return box;
    box.appendChild(this.e('h4', {}, ['Other properties (not part of the format)']));
    box.appendChild(this.e('p', { class: 'muted small' }, ['Kept and exported as they are, but reported as errors: move them into attrs, rename or delete them.']));
    for (const k of extra) {
      const vp = base.concat(k);
      box.appendChild(
        this.e('div', { class: 'g-row' }, [
          this.input(base, 'g-key', k, { 'data-k': k, class: 'g-key' }),
          this.generic(vp, (n.entries.get(k) as { value: DocNode }).value, 1),
          kind !== 'document' && kind !== 'endpoint' && kind !== 'linkEnd' ? this.e('button', { type: 'button', class: 'mini', 'data-act': 'to-attrs', 'data-p': J(base), 'data-k': k, title: 'Move into attrs' }, ['→ attrs']) : null,
          this.e('button', { type: 'button', class: 'mini danger', 'data-act': 'del-item', 'data-p': J(vp), title: 'Delete property' }, ['×']),
        ]),
      );
      for (const is of this.doc.issuesAt(vp)) box.appendChild(this.issueMsg(is));
    }
    return box;
  }

  /** Recursive editor for any value. */
  generic(p: Path, n: DocNode, depth: number): HTMLElement {
    if (n.kind === 'map') return this.genericMap(p, n, depth, undefined);
    if (n.kind === 'seq') {
      const box = this.e('div', { class: 'g-seq' });
      if (depth > 8) {
        box.appendChild(this.e('span', { class: 'muted small' }, ['(deeply nested — edit in the YAML tab)']));
        return box;
      }
      n.items.forEach((it, k) =>
        box.appendChild(
          this.e('div', { class: 'g-row' }, [
            this.e('span', { class: 'g-idx' }, ['–']),
            this.generic(p.concat(k), it, depth + 1),
            this.e('button', { type: 'button', class: 'mini', 'data-act': 'del-item', 'data-p': J(p.concat(k)), title: 'Remove item', 'aria-label': `Remove item ${k + 1}` }, ['×']),
          ]),
        ),
      );
      box.appendChild(
        this.e('div', { class: 'g-add' }, [
          this.e('button', { type: 'button', class: 'mini', 'data-act': 'g-push', 'data-p': J(p), 'data-kind': 'scalar' }, ['+ value']),
          this.e('button', { type: 'button', class: 'mini', 'data-act': 'g-push', 'data-p': J(p), 'data-kind': 'map' }, ['+ group']),
          this.e('button', { type: 'button', class: 'mini', 'data-act': 'g-push', 'data-p': J(p), 'data-kind': 'seq' }, ['+ list']),
        ]),
      );
      return box;
    }
    const val = scalarText(n);
    const typeTag = n.value === null ? 'null' : typeof n.value === 'string' ? '' : typeof n.value;
    return this.e('span', { class: 'ctl g-val' }, [
      this.input(p, 'auto', val === undefined ? '' : val, { placeholder: n.value === null ? '(empty)' : '', 'aria-label': typeof p[p.length - 1] === 'number' ? `Item ${(p[p.length - 1] as number) + 1}` : `Value of ${String(p[p.length - 1])}` }),
      typeTag ? this.e('span', { class: 'g-type', title: 'YAML type of this value' }, [typeTag]) : null,
    ]);
  }

  private genericMap(p: Path, n: DocMap | null, depth: number, order: string | undefined): HTMLElement {
    const box = this.e('div', { class: 'g-map' });
    if (n && depth > 8) {
      box.appendChild(this.e('span', { class: 'muted small' }, ['(deeply nested — edit in the YAML tab)']));
      return box;
    }
    if (n) {
      n.entries.forEach((e, k) => {
        box.appendChild(
          this.e('div', { class: 'g-row' }, [
            this.input(p, 'g-key', k, { 'data-k': k, class: 'g-key', 'aria-label': `Key ${k}` }),
            this.generic(p.concat(k), e.value, depth + 1),
            this.e('button', { type: 'button', class: 'mini', 'data-act': 'del-item', 'data-p': J(p.concat(k)), title: 'Remove', 'aria-label': `Remove ${k}` }, ['×']),
          ]),
        );
      });
    }
    const typeSel = this.e('select', { class: 'g-newtype', title: 'Type of the new entry' }) as HTMLSelectElement;
    for (const [v, l] of [['scalar', 'value'], ['map', 'group'], ['seq', 'list']]) typeSel.appendChild(this.e('option', { value: v }, [l]));
    box.appendChild(
      this.e('div', { class: 'g-add' }, [
        this.input(p, 'g-newkey', '', { placeholder: '+ new key', class: 'g-key', 'data-o': order || '' }),
        typeSel,
      ]),
    );
    return box;
  }

  // ------------------------------------------------------------- events

  /** Delete an entity after asking: the Edit tab's and the Objects list's Delete, and the Delete key on the diagram. */
  async deleteEntity(kind: EntityKind, index: number): Promise<void> {
    const doc = this.doc;
    const ent = doc.entities(kind)[index];
    if (!ent) return;
    const id = ent.id;
    const refs = id ? doc.references(kind, id) : [];
    // a host: the guests that run on it are named
    const guests = kind === 'device' && id ? doc.guestsOfHost(id) : [];
    // the failure domains that name it are listed before anything is deleted
    const users = doc.analysisUsers(refs);
    // a device goes with its cables, a group's members to its parent, unless the object alone is asked for
    const cables = kind === 'device' && id ? doc.cablesAt(id) : { links: [], interconnects: [] };
    const n = cables.links.length + cables.interconnects.length;
    const members = kind === 'group' && id ? refs.filter((p) => p[0] === 'devices' || p[0] === 'groups').length : 0;
    const together = n ? `Delete with its ${n} cable${n > 1 ? 's' : ''}` : members ? 'Move members to the parent' : '';
    const left = (all: boolean): string => {
      const e = doc.errorsAfterDelete(kind, index, all).length;
      return e ? `${e} error${e > 1 ? 's' : ''}` : 'no errors';
    };
    const invalid = `${refs.length} reference${refs.length > 1 ? 's' : ''} to it will become invalid`;
    const answer = await this.host.dialog({
      help: 'edit', title: `Delete ${kind} “${id || '(no id)'}”?`,
      body: [
        together
          ? `${together}: leaves ${left(true)}. Delete alone: ${invalid}, leaving ${left(false)} to fix or remove.`
          : refs.length
            ? `${invalid}; deleting leaves ${left(false)} to fix or remove.`
            : 'Nothing refers to it.',
        ...(users.length
          ? [' The failure domains that name it (the member is an error until you change them):', this.e('ul', { class: 'removal-list', 'data-analysis-users': '' }, users.map((x) => this.e('li', {}, [x])))]
          : []),
        ...(guests.length
          ? [` ${guests.length === 1 ? 'This guest runs' : `These ${guests.length} guests run`} on it (${guests.length === 1 ? 'its host reference breaks' : 'their host references break'}):`, this.e('ul', { class: 'removal-list' }, guests.map((x) => this.e('li', {}, [`${x.id} (${isVm(x) ? 'VM' : 'container'})`])))]
          : []),
        ' You can undo this with Ctrl+Z.',
      ],
      buttons: together
        ? [
            { label: 'Cancel', value: 'cancel' },
            { label: 'Delete', value: 'delete', kind: 'danger' },
            { label: together, value: 'delete-together', kind: 'primary' },
          ]
        : [
            { label: 'Cancel', value: 'cancel' },
            { label: 'Delete', value: 'delete', kind: 'danger' },
          ],
    });
    if (answer !== 'delete' && answer !== 'delete-together') return;
    doc.deleteEntity(kind, index, answer === 'delete-together');
    this.sel = null;
    this.host.selected(null);
    this.host.changed('Deleted.');
  }

  /** A typed value that can't be taken: it stays in the field, marked, and the toast says why. Nothing is written. */
  private refuseInField(field: HTMLElement, why: string): boolean {
    field.setAttribute('aria-invalid', 'true');
    this.host.toast(why);
    return true;
  }

  /** Delegated "change" handling for inspector and outline inputs. Returns true if handled. */
  onChange(target: HTMLElement): boolean {
    const t = target.getAttribute('data-t');
    if (!t) return false;
    if (t === 'draft-end') {
      this.draftEnd(target);
      return true;
    }
    if (t === 'outline-filter') {
      this.filter = (target as HTMLInputElement).value;
      this.host.changed('filter');
      return true;
    }
    // a draft's values stay in the draft until it is created
    if (t === 'draft') {
      this.draftInput(target);
      return true;
    }
    const doc = this.getDoc();
    if (!doc) return true;
    this.sidesRefused = null;
    const p = P(target.getAttribute('data-p'));
    const val = (target as HTMLInputElement).value;
    const trimmed = typeof val === 'string' ? val.trim() : '';
    let note: string | undefined;
    /** an entry this change created (it is marked, revealed and, while the control still has the focus, focused) */
    let made: Path | null = null;
    switch (t) {
      case 'sim-attr':
        return this.simAttrChange(target, doc, trimmed);
      case 'default-gw':
        note = this.setGateway(Number(target.getAttribute('data-index')), p, target.getAttribute('data-v') as string, trimmed) || undefined;
        break;
      case 'split-draft':
      case 'split-keep':
        // (the "Add a split" form is read when Add is pressed; nothing is written before)
        return true;
      case 'split-field': {
        const f = target.getAttribute('data-f') as 'text' | 'label' | 'description';
        const j = Number(target.getAttribute('data-leg'));
        const cable = P(target.getAttribute('data-p'));
        const ok = j < 0 ? doc.updateSplit(cable, f, trimmed) : doc.updateLeg(cable, j, f as 'label' | 'description', trimmed);
        if (!ok) this.host.toast('The split needs its kind: it cannot be empty.');
        this.host.changed();
        return true;
      }
      case 'part-field':
      case 'part-replace': {
        const owner = P(target.getAttribute('data-owner'));
        const at = Number(target.getAttribute('data-index'));
        if (t === 'part-replace') {
          if (!val) return true;
          const kind = val as PartKind;
          if (!doc.replacePartKind(owner, at, kind)) this.host.toast('That part cannot be replaced.');
          else note = `Part ${at + 1} is now a ${PART_KIND_TEXT[kind].toLowerCase()}.`;
          this.host.changed(note);
          return true;
        }
        const f = (target.getAttribute('data-f') || 'text') as 'text' | 'label' | 'length' | 'speed' | 'description';
        if (!doc.updatePart(owner, at, f, trimmed)) this.host.toast(f === 'text' ? 'A part needs its name: it cannot be empty.' : 'That value does not belong on this kind of part.');
        this.host.changed();
        return true;
      }
      case 'dev-model': {
        // a type, mode, purpose or implementation: what the device could no longer have is listed first
        void this.changeDeviceModel(Number(target.getAttribute('data-index')), target.getAttribute('data-key') as DeviceModelKey, val);
        return true;
      }
      case 'port-sides': {
        const dev = target.getAttribute('data-dev') as string;
        const boxes = Array.prototype.slice.call((target.closest('.port-sides-box') as HTMLElement).querySelectorAll('input[data-side]')) as HTMLInputElement[];
        const on = boxes.filter((b) => b.checked).map((b) => b.getAttribute('data-side') as Side);
        if (!on.length) {
          // the last edge stays: the message is at the field until the next edit
          (target as HTMLInputElement).checked = true;
          this.sidesRefused = dev;
          this.host.changed();
          return true;
        }
        doc.setPortSides(dev, on.length === 4 ? null : on);
        note = on.length === 4 ? `${dev}: ports may sit on every edge.` : `${dev}: ports only on ${on.join(', ')}.`;
        break;
      }
      case 'port-side':
      case 'logical-side': {
        const dev = target.getAttribute('data-dev') as string;
        const ifc = target.getAttribute('data-iface') || '';
        const what = t === 'port-side' ? 'Physical' : 'Logical';
        const ok = t === 'port-side' ? doc.setPortSide(dev, ifc, (trimmed || null) as Side | null) : doc.setLogicalSide(dev, ifc || null, (trimmed || null) as LogicalSide | null);
        if (!ok) return true;
        const name = ifc ? `${ifc} of ${dev}` : `${dev} (its own port)`;
        note = trimmed ? `${name}: ${trimmed} side in the ${what} view.` : `${name}: side in the ${what} view is automatic.`;
        break;
      }
      case 'sep-direction': {
        const box = target as HTMLInputElement;
        doc.setSepDirection(p, target.getAttribute('data-from') as string, target.getAttribute('data-to') as string, box.checked);
        note = box.checked ? `${target.getAttribute('data-from')} → ${target.getAttribute('data-to')} is a permitted direction now (its rules say what may pass).` : `${target.getAttribute('data-from')} → ${target.getAttribute('data-to')} is no longer permitted: nothing passes that way.`;
        break;
      }
      case 'snooping': {
        const key = target.getAttribute('data-key') as string;
        doc.setSnooping(Number(target.getAttribute('data-index')), key, val as '' | 'enabled' | 'disabled');
        note = `IGMP / MLD snooping of VLAN ${key.replace('-', '–')}: ${val || 'not configured (an error until chosen)'}.`;
        break;
      }
      case 'ic-class': {
        const gone = doc.setInterconnectClass(p.slice(0, -1), (trimmed || '') as '' | 'data' | 'signal' | 'power');
        note = `${CLASS_TEXT[(trimmed || 'data') as IcClass]} interconnect.` + (gone.length ? ` Removed what it does not allow: ${gone.join(', ')}.` : '');
        break;
      }
      case 'text':
        doc.setText(p, target.tagName === 'TEXTAREA' ? val.replace(/\s+$/, '') : trimmed);
        break;
      case 'doc-link':
        // one link of an object's documentation links (written as a list); emptied, it is removed
        if (typeof p[p.length - 1] === 'number') doc.setDocLink(p.slice(0, -1), p[p.length - 1] as number, trimmed);
        break;
      case 'wifi-vlan':
        doc.setWifiVlan(p.slice(0, -1), trimmed);
        break;
      case 'int':
        doc.setInteger(p, trimmed);
        break;
      case 'num':
        doc.setDecimal(p, trimmed);
        break;
      case 'pg-vlans':
        // a port group's VLANs, written as a port's (merged ranges; a native VLAN that no longer fits goes)
        doc.setPortVlans(p.slice(0, -1), trimmed);
        break;
      case 'yesno':
        doc.setYesNo(p, trimmed as '' | 'true' | 'false');
        break;
      case 'auto':
        doc.setValue(p, trimmed);
        break;
      case 'id': {
        const kind = target.getAttribute('data-kind') as EntityKind;
        if (trimmed === '') {
          this.host.toast('The ID cannot be empty.');
          break;
        }
        // (refused before anything is rewritten: another object's id would take this one's references)
        const why = doc.idProblem(kind, p[1] as number, trimmed);
        if (why) return this.refuseInField(target, why);
        const n = doc.renameEntity(kind, p[1] as number, trimmed);
        note = n ? `Renamed; ${n} reference${n > 1 ? 's' : ''} updated.` : undefined;
        break;
      }
      case 'ipv6-method':
        if (val) doc.setText(p, val);
        else doc.remove(p, 'IPv6 static');
        note = val ? `IPv6: ${(IPV6_METHODS.find((x) => x.id === val) || { label: val }).label}.` : 'IPv6: static (its written addresses).';
        break;
      case 'app-profile': {
        const gone = doc.setAppProfile(p.slice(0, -1), val);
        note = val ? `Profile: ${(appProfile(val) || { label: val }).label}${gone.length ? ` (${gone.join(', ')} removed: not part of it)` : ''}.` : undefined;
        break;
      }
      case 'app-id': {
        const di = p[1] as number;
        const k = p[4] as number;
        const cur = doc.text(p) || '';
        if (trimmed === cur) return true;
        if (!ID_RE.test(trimmed)) {
          this.host.toast('An application id is letters, digits, “_”, “.” and “-”.');
          this.host.changed();
          return true;
        }
        if (doc.appIds(di).some((x, j) => j !== k && x === trimmed)) {
          this.host.toast(`${this.devName(di)} already has an application “${trimmed}”.`);
          this.host.changed();
          return true;
        }
        const n = doc.renameApplication(di, k, trimmed);
        note = n ? `Renamed; ${n} peer${n > 1 ? 's' : ''} updated.` : undefined;
        break;
      }
      case 'ifid': {
        if (trimmed === '') {
          this.host.toast('The interface ID cannot be empty.');
          break;
        }
        const why = doc.ifaceIdProblem(p.slice(0, -1), trimmed);
        if (why) return this.refuseInField(target, why);
        const n = doc.renameInterface(p.slice(0, -1), trimmed);
        note = n ? `Renamed; ${n} reference${n > 1 ? 's' : ''} updated.` : undefined;
        break;
      }
      case 'logical-type':
        if (!val) return true;
        doc.setText(p, val);
        break;
      case 'show-attr-append':
        if (!val) return true;
        doc.appendText(p, val, 'Draw an attribute on the diagram');
        note = `${val} is drawn on the diagram where a device or cable has it.`;
        break;
      case 'ic-to-append':
        if (!val) return true;
        doc.appendText(p, val, 'Add a recipient');
        note = `${val} gets this data too.`;
        break;
      case 'member-append':
        if (!val) return true;
        doc.appendText(p, val, 'Add member port');
        made = this.lastItem(p);
        note = `Member port ${val} added.`;
        break;
      case 'dns-iface-append':
        if (!val) return true;
        doc.appendText(p, val, 'Associate interface with DNS name');
        made = this.lastItem(p);
        note = `Interface ${val} associated with the DNS name.`;
        break;
      case 'list-item':
      case 'list-scalar':
        doc.setText(p, trimmed);
        break;
      case 'csv':
        doc.setTextList(p, trimmed);
        break;
      case 'iface-param':
        doc.setIfaceParam(p.slice(0, -3), String(p[p.length - 2]), String(p[p.length - 1]), trimmed);
        break;
      case 'yesno':
        doc.setYesNo(p, trimmed as '' | 'true' | 'false');
        break;
      case 'list-append':
        if (trimmed === '') return true;
        doc.appendText(p, trimmed);
        made = this.lastItem(p);
        note = `${p[p.length - 1] === 'ip' ? 'Address' : 'Entry'} ${trimmed} added.`;
        break;
      case 'vlan-combo': {
        // a VLAN, a range or a list typed or picked: added to the port's VLANs
        if (!trimmed) return true;
        const port = p.slice(0, -1);
        doc.setPortVlans(port, doc.portVlans(port).concat([trimmed]).join(','));
        note = `VLAN ${trimmed} added to ${doc.text(port.concat('id')) || 'the port'}.`;
        break;
      }
      case 'vlan-native':
        doc.setPortNative(p.slice(0, -1), val);
        note = val ? `Native VLAN ${val}.` : 'No native VLAN: every VLAN is tagged.';
        break;
      case 'end-duplex':
        doc.setEndText(p, 'duplex', val);
        break;
      case 'end-text':
        doc.setEndText(p.slice(0, -1), target.getAttribute('data-k') === 'duplex' ? 'duplex' : 'speed', trimmed);
        break;
      case 'check-setting':
        doc.setCheck(target.getAttribute('data-k') as string, val);
        break;
      case 'over-append':
        if (!val) return true;
        doc.appendText(p, val, 'Add underlay');
        made = this.lastItem(p);
        note = `Underlay ${val} added.`;
        break;
      case 'ep-append':
        if (!val) return true;
        doc.appendText(p, val, 'Add endpoint');
        made = this.lastItem(p);
        note = `Endpoint ${val} added.`;
        break;
      case 'ep-dev':
      case 'ep-if': {
        const cur = this.epParts(p);
        doc.setEndpoint(p, t === 'ep-dev' ? val : cur.device, t === 'ep-dev' ? '' : val);
        break;
      }
      case 'g-key': {
        const oldKey = target.getAttribute('data-k') as string;
        if (trimmed === oldKey) return true;
        const r = doc.renameField(p, oldKey, trimmed);
        if (r !== 'ok') {
          this.host.toast(r === 'exists' ? `Key "${trimmed}" already exists here.` : 'A key cannot be empty.');
          this.host.changed();
          return true;
        }
        break;
      }
      case 'g-newkey': {
        if (!trimmed) return true;
        const typeSel = target.parentElement ? (target.parentElement.querySelector('.g-newtype') as HTMLSelectElement | null) : null;
        const ty = typeSel ? typeSel.value : 'scalar';
        const r = doc.addField(p, trimmed, ty === 'map' ? 'group' : ty === 'seq' ? 'list' : 'value');
        if (r === 'exists') {
          this.host.toast(`Key "${trimmed}" already exists here.`);
          return true;
        }
        this.open.add(J(p));
        made = p.concat(trimmed);
        note = `Attribute “${trimmed}” added — enter its value.`;
        break;
      }
      default:
        return false;
    }
    if (made) this.didCreate(made, note || 'Added.', target, { focus: this.stillFocused(target) });
    else this.host.changed(note);
    return true;
  }

  /** Delegated click handling. Returns true if handled. */
  async onClick(target: HTMLElement): Promise<boolean> {
    // a field's hint toggle: shows or folds the hint (no edit; not a [data-act], so it never commits a field first)
    const hint = target.closest('.hint-tog') as HTMLElement | null;
    if (hint) {
      const f = hint.parentElement as HTMLElement;
      const on = !f.classList.contains('hint-open');
      f.classList.toggle('hint-open', on);
      hint.setAttribute('aria-expanded', on ? 'true' : 'false');
      return true;
    }
    const btn = target.closest('[data-act]') as HTMLElement | null;
    if (!btn) return false;
    const act = btn.getAttribute('data-act') as string;
    const doc = this.getDoc();
    if (!doc) return true;
    const kind = btn.getAttribute('data-kind') as EntityKind;
    const index = Number(btn.getAttribute('data-index'));
    const p = P(btn.getAttribute('data-p'));
    switch (act) {
      case 'issue-jump':
        this.revealIssue(btn);
        return true;
      case 'cat-info': {
        // a category's ⓘ: its explanation pinned below the header until Esc, another click or a second press
        const was = btn.getAttribute('aria-expanded') === 'true';
        closeCatPops(this.d);
        if (!was) showCatPop(btn, true);
        return true;
      }
      case 'snoop': {
        // a VLAN's (or a run of like VLANs') snooping: On ↔ Off; not stated goes to On (Off for the rest: State all unset)
        const from = Number(btn.getAttribute('data-from'));
        const to = Number(btn.getAttribute('data-to'));
        const on = btn.getAttribute('data-state') !== 'enabled';
        doc.setSnoopingVlans(index, Array.from({ length: to - from + 1 }, (_x, k) => from + k), on ? 'enabled' : 'disabled');
        this.host.changed(`IGMP / MLD snooping of VLAN ${from}${to > from ? '–' + to : ''} turned ${on ? 'on' : 'off'}.`);
        return true;
      }
      case 'snoop-clear': {
        const key = btn.getAttribute('data-key') as string;
        doc.setSnooping(index, key, '');
        this.host.changed(`The snooping entry of VLAN ${key.replace('-', '–')} was removed.`);
        return true;
      }
      case 'snoop-rest': {
        const n = doc.stateUnsetSnooping(index, 'disabled');
        this.host.changed(`IGMP / MLD snooping stated off for ${plural(n, 'VLAN')}.`);
        return true;
      }
      case 'vlan-ports': {
        // a VLAN of the table: its ports only (again: every port); nothing is edited
        const v = Number(btn.getAttribute('data-vlan'));
        const fk = `ports|${doc.text(['devices', index, 'id']) || ''}`;
        const f = this.catFilters.get(fk) || { text: '', kind: '' };
        const again = f.vlan === v;
        if (again) delete f.vlan;
        else f.vlan = v;
        if (f.vlan === undefined && !f.text && !f.kind) this.catFilters.delete(fk);
        else this.catFilters.set(fk, f);
        this.host.changed('filter');
        return true;
      }
      case 'switch-kind': {
        const to = (btn as unknown as HTMLInputElement).value as SwitchKind;
        const dev = doc.text(['devices', index, 'id']) || 'the switch';
        const what = to === 'l2' ? 'a Layer 2 switch' : to === 'l3' ? 'a Layer 3 switch' : 'an unmanaged switch';
        const plan = doc.switchKindPlan(index, to);
        if (plan.removed.length || plan.relations.length || plan.kept.length) {
          const list = (xs: string[]): HTMLElement => this.e('ul', { class: 'removal-list' }, xs.map((x) => this.e('li', {}, [x])));
          const body: Array<string | HTMLElement> = [];
          if (plan.removed.length) body.push('These no longer apply and are removed (nothing is kept hidden in the model):', list(plan.removed));
          if (plan.relations.length) body.push(`These relations end at ${dev}; they stay and are reported until you change them:`, list(plan.relations));
          if (plan.kept.length) body.push('These stay and are reported until you remove them:', list(plan.kept));
          body.push('You can undo this with Ctrl+Z.');
          const a = await this.host.dialog({ help: 'switches', title: `Make ${dev} ${what}?`, body: body as unknown as string[], buttons: [{ label: 'Cancel', value: 'cancel' }, { label: `Make it ${to === 'unmanaged' ? 'unmanaged' : what.slice(2)}`, value: 'go', kind: 'danger' }] });
          if (a !== 'go') {
            this.host.changed();
            return true;
          }
        }
        doc.setSwitchKind(index, to);
        this.host.changed(`${dev} is ${what} now.`);
        return true;
      }
      case 'feature': {
        // a feature's main toggle (EDIT-UX): on writes only that it is on (its required details then show their
        // errors, nothing is chosen for the user); off writes enabled: false and keeps its rows
        const feat = btn.getAttribute('data-feature') || '';
        const on = btn.hasAttribute('data-set') ? btn.getAttribute('data-set') === 'true' : btn.getAttribute('aria-checked') !== 'true';
        const dev = doc.text(['devices', index, 'id']) || '';
        if (feat === 'nat') doc.setNatEnabled(index, on);
        else if (feat === 'policy') doc.setPolicyEnabled(index, on);
        else return true;
        if (on) this.open.add('grp|' + feat);
        this.host.changed(`${feat === 'nat' ? 'NAT' : 'The ACL / firewall policy'} turned ${on ? 'on' : 'off'} for ${dev}${on ? (feat === 'nat' ? ': its rules say what is translated' : ': choose its default action') : ''}.`);
        // what it still needs is the next thing to fill in
        if (on) {
          const need = this.d.querySelector(`#side-body [data-cat="${feat}"] .field.invalid :is(select, input), #side-body [data-cat="${feat}"] details :is(select, input)`) as HTMLElement | null;
          if (need) need.focus();
        }
        return true;
      }
      case 'netsvc-off': {
        await this.turnServiceOff(index, btn.getAttribute('data-svc') as string);
        return true;
      }
      case 'part-pick': {
        this.partSel = { owner: J(p), i: index };
        this.splitSel = null;
        this.host.changed('select');
        return true;
      }
      case 'part-add-open': {
        const same = !!this.partAdd && this.partAdd.owner === J(p) && this.partAdd.at === index;
        this.partAdd = same ? null : { owner: J(p), at: index };
        this.host.changed('select');
        // the choices come right after the chain: the first of them takes the focus
        return true;
      }
      case 'part-add': {
        const k = btn.getAttribute('data-kind') as PartKind;
        const base = doc.text(p.concat('medium')) || '';
        const text = k === 'connector' ? 'RJ45' : k === 'segment' ? base || 'copper' : k === 'adapter' ? 'adapter' : 'RJ45 / FO MM';
        const at = doc.addPart(p, index, k, text);
        this.partSel = { owner: J(p), i: at };
        this.splitSel = null;
        this.partAdd = null;
        this.didCreate(p.concat('parts', at), `${PART_KIND_TEXT[k]} added to ${doc.text(p.concat('id')) || 'the cable'} as part ${at + 1}: name it.`, btn, { sel: this.sel || undefined });
        return true;
      }
      case 'part-remove': {
        const name = doc.partLabel(p, index);
        doc.removePart(p, index);
        const left = doc.partEntries(p).length;
        this.partSel = left ? { owner: J(p), i: Math.min(index, left - 1) } : null;
        this.host.changed(`Part ${index + 1}${name ? ' (' + name + ')' : ''} removed.`);
        return true;
      }
      case 'split-pick': {
        this.splitSel = { cable: J(p), leg: Number(btn.getAttribute('data-leg')) };
        this.partSel = null;
        this.host.changed('select');
        return true;
      }
      case 'split-add-open':
      case 'split-add-leg': {
        // the "Add a split" form (a cable without a split: the fifth kind) or the "Add a leg" form (the split's form)
        this.splitAdd = { cable: J(p), what: act === 'split-add-open' ? 'split' : 'leg' };
        this.partAdd = null;
        this.host.changed('select');
        return true;
      }
      case 'split-cancel': {
        this.splitAdd = null;
        this.host.changed('select');
        return true;
      }
      case 'split-add': {
        const form = btn.closest('.parts-split-add') as HTMLElement;
        const val = (f: string): string => {
          const c = form.querySelector(`[data-f="${f}"]`) as HTMLInputElement | HTMLSelectElement | null;
          return c ? c.value.trim() : '';
        };
        const port = val('port');
        const role = val('role');
        const what = btn.getAttribute('data-what');
        const needRole = this.roleChoices(p).length > 0;
        if (!port) {
          this.host.toast('Choose the port the new leg ends at first.');
          return true;
        }
        if (needRole && !role) {
          this.host.toast('Choose the role of the new endpoint first: this interconnect needs one for every port.');
          return true;
        }
        let refused: string | null;
        if (what === 'split') {
          const second = this.listTextsAt(p.concat('endpoints'), 'port')[1];
          refused = doc.addSplit(p, val('text') || 'Y', second ? [second, port] : undefined, role ? { [port]: role } : {});
        } else refused = doc.addLeg(p, port, role || undefined);
        if (refused) {
          this.host.toast(`Not added: ${refused}.`);
          return true;
        }
        this.splitAdd = null;
        const sp = doc.splitEntry(p);
        const cable = doc.text(p.concat('id')) || 'the cable';
        if (what === 'split' && sp) {
          this.splitSel = { cable: J(p), leg: -1 };
          this.partSel = null;
          this.didCreate(doc.splitPath(p) as Path, `${cable} divides now: ${sp.legs.length} legs. Name the split, then add parts to the trunk and the legs.`, btn, { sel: this.sel || undefined });
        } else if (sp) {
          this.splitSel = { cable: J(p), leg: sp.legs.length - 1 };
          this.partSel = null;
          this.didCreate(doc.legPath(p, sp.legs.length - 1) as Path, `Leg ${sp.legs.length} added to ${cable}, ending at ${port}.`, btn, { sel: this.sel || undefined });
        }
        return true;
      }
      case 'leg-remove': {
        const j = Number(btn.getAttribute('data-leg'));
        const sp = doc.splitEntry(p);
        const end = sp && sp.legs[j] ? sp.legs[j].end : '';
        const refused = doc.removeLeg(p, j);
        if (refused) {
          this.host.toast(`Not removed: ${refused}.`);
          return true;
        }
        this.splitSel = { cable: J(p), leg: -1 };
        this.host.changed(`Leg ${j + 1} (to ${end}) removed, and ${end} is no longer an endpoint of ${doc.text(p.concat('id')) || 'the cable'}.`);
        return true;
      }
      case 'split-remove': {
        const sel = btn.parentElement ? (btn.parentElement.querySelector('[data-t="split-keep"]') as HTMLSelectElement | null) : null;
        const keep = sel ? Number(sel.value) || 0 : 0;
        const sp = doc.splitEntry(p);
        const kept = sp && sp.legs[keep] ? sp.legs[keep].end : '';
        const gone = doc.removeSplit(p, keep);
        if (!gone) return true;
        this.splitSel = null;
        this.partSel = null;
        this.host.changed(`Split removed: ${doc.text(p.concat('id')) || 'the cable'} runs on to ${kept}${gone.length ? '; no longer endpoints: ' + gone.join(', ') : ''}. Ctrl+Z brings it back.`);
        return true;
      }
      case 'add-guest': {
        const t = (btn.getAttribute('data-type') || 'vm') as 'vm' | 'container';
        const i = doc.addGuest(index, t);
        if (i < 0) return true;
        this.didCreate(['devices', i], `Added ${isVm({ type: t }) ? 'VM' : 'container'} “${doc.text(['devices', i, 'id']) || ''}” on ${this.devName(index)}: add its ${isVm({ type: t }) ? 'virtual NICs' : 'network attachments'}.`, btn, { sel: { kind: 'device', index: i } });
        return true;
      }
      case 'pg-guest': {
        const box = btn as unknown as HTMLInputElement;
        doc.setGuestTagging(p, box.checked);
        this.host.changed(box.checked ? 'Guest tagging on: the guests tag their VLANs.' : 'Guest tagging off: give the port group its VLANs.');
        return true;
      }
      case 'ntp-move': {
        const n = doc.moveNtpUpstreams(index);
        if (n < 0) this.host.toast(doc.ntpMoveProblem(index) || 'Nothing to move.');
        else this.host.changed(n ? `${plural(n, 'server')} moved to NTP servers (Configuration, Monitoring).` : 'They were in NTP servers already: removed here.');
        return true;
      }
      case 'ntp-servers': {
        this.showNtpServers(index);
        return true;
      }
      case 'remove-service': {
        await this.turnServiceOff(index, btn.getAttribute('data-svc') as string);
        return true;
      }
      case 'del-wifi': {
        const dev = doc.text(['devices', index, 'id']) || '';
        const net = doc.text(p.concat('id')) || '';
        const clients = net ? doc.networkClients(dev, net) : [];
        if (clients.length) {
          const a = await this.host.dialog({
            help: 'services-wifi', title: `Delete the Wi-Fi network ${net}?`,
            body: ['These wireless connections name it; they stay and are reported until you move or delete them:', this.e('ul', { class: 'removal-list' }, clients.map((x) => this.e('li', {}, [x]))) as unknown as string, 'You can undo this with Ctrl+Z.'],
            buttons: [{ label: 'Cancel', value: 'cancel' }, { label: 'Delete', value: 'go', kind: 'danger' }],
          });
          if (a !== 'go') return true;
        }
        doc.remove(p, 'Delete Wi-Fi network');
        this.host.changed(`The Wi-Fi network ${net} was deleted${clients.length ? `; ${clients.length} connection${clients.length === 1 ? '' : 's'} now name${clients.length === 1 ? 's' : ''} a missing network` : ''}.`);
        return true;
      }
      case 'ra-toggle': {
        const box = btn as unknown as HTMLInputElement;
        if (box.checked) {
          doc.addBlock(p, 'router advertisements');
          this.didCreate(p.concat('prefixes'), 'Router advertisements on: write the prefixes it advertises (its own /64s are offered).', btn);
        } else {
          doc.remove(p, 'Router advertisements off');
          this.host.changed('Router advertisements off.');
        }
        return true;
      }
      case 'add-app': {
        const k = doc.addApplication(index);
        this.didCreate(doc.appsPath(index).concat(k, 'profile'), `Application ${doc.text(doc.appsPath(index).concat(k, 'id')) || ''} added to ${this.devName(index)}: choose its profile.`, btn);
        return true;
      }
      case 'dup-app': {
        const k = Number(btn.getAttribute('data-k'));
        const j = doc.duplicateApplication(index, k);
        if (j < 0) return true;
        this.didCreate(doc.appsPath(index).concat(j, 'id'), `Duplicated as ${doc.text(doc.appsPath(index).concat(j, 'id')) || ''}: give it its own port or peer where it needs one.`, btn);
        return true;
      }
      case 'del-app': {
        const k = Number(btn.getAttribute('data-k'));
        const dev = doc.text(['devices', index, 'id']) || '';
        const id = doc.text(doc.appsPath(index).concat(k, 'id')) || '';
        const refs = doc.applicationRefTexts(dev, id);
        if (refs.length) {
          const a = await this.host.dialog({
            help: 'applications', title: `Remove the application ${dev}/${id}?`,
            body: [`${refs.length === 1 ? 'This application names it as its peer' : `These ${refs.length} applications name it as their peer`}; ${refs.length === 1 ? 'its peer is' : 'their peers are'} removed with it and reported as missing until you choose another:`, this.e('ul', { class: 'removal-list' }, refs.map((x) => this.e('li', {}, [x]))) as unknown as string, 'You can undo this with Ctrl+Z.'],
            buttons: [{ label: 'Cancel', value: 'cancel' }, { label: 'Remove', value: 'go', kind: 'danger' }],
          });
          if (a !== 'go') return true;
        }
        doc.removeApplication(index, k);
        this.host.changed(`The application ${id} was removed${refs.length ? `; ${refs.length} peer${refs.length === 1 ? '' : 's'} now missing` : ''}.`);
        return true;
      }
      case 'add-block': {
        const what = btn.getAttribute('data-what') || 'configuration';
        doc.addBlock(p, what);
        this.host.changed(`The ${what} was added: fill in what it needs (nothing is chosen for you).`);
        return true;
      }
      case 'add-svc-item': {
        const what = btn.getAttribute('data-what') || 'item';
        doc.addServiceItem(p, what);
        this.open.add(J(p.concat(Math.max(0, ((doc.get(p) as { items?: unknown[] }) || {}).items ? ((doc.get(p) as { items: unknown[] }).items.length - 1) : 0))));
        this.host.changed(`A ${what} was added: fill in what it needs.`);
        return true;
      }
      case 'sim-toggle': {
        const key = btn.getAttribute('data-key') as string;
        const open = btn.getAttribute('aria-expanded') !== 'true';
        btn.setAttribute('aria-expanded', open ? 'true' : 'false');
        const body = this.d.getElementById(btn.getAttribute('aria-controls') as string);
        if (body) body.hidden = !open;
        const sec = btn.closest('.sim-section');
        if (sec) sec.classList.toggle('folded', !open);
        if (open) this.open.add(key);
        else this.open.delete(key);
        return true;
      }
      case 'test-traffic': {
        // (what it would inherit anyway is not written)
        const to = btn.getAttribute('data-v') as string;
        doc.setSimAttrAt(p, 'test_traffic', to === btn.getAttribute('data-inherited') ? undefined : to);
        this.host.changed(`${btn.getAttribute('data-name') || ''}: test traffic ${to}.`);
        return true;
      }
      case 'sim-reset': {
        const k = btn.getAttribute('data-k') as string;
        const def = deviceParamByYaml(k);
        doc.setSimAttrAt(p, k, undefined);
        this.host.changed(`${btn.getAttribute('data-name') || ''}: ${def ? def.label : k} is inherited again.`);
        return true;
      }
      case 'device-view': {
        const id = doc.entities('device')[index]?.id;
        if (id && this.host.deviceView) this.host.deviceView(id);
        return true;
      }
      case 'draft-create':
        this.createDraft();
        return true;
      case 'draft-cancel':
        this.cancelDraft();
        return true;
      case 'select':
        this.selectEntity(kind, index);
        this.host.changed('select');
        return true;
      case 'fold':
        // fold or unfold one section of the outline (a view state: nothing in the model changes)
        if (this.collapsed.has(kind)) this.collapsed.delete(kind);
        else this.collapsed.add(kind);
        this.refocusOutline(`[data-act="fold"][data-kind="${kind}"]`, () => this.host.changed('filter'));
        return true;
      case 'filter-close':
        this.filter = '';
        this.filterOpen = false;
        this.host.changed('filter');
        return true;
      case 'fold-all':
        this.collapsed = new Set(kind === ('close' as string) ? ENTITY_KINDS : []);
        this.refocusOutline('[data-act="fold-all"]', () => this.host.changed('filter'));
        return true;
      case 'show-in':
        if (this.host.showInView) this.host.showInView(btn.getAttribute('data-ref') || '');
        return true;
      case 'add-entity': {
        this.collapsed.delete(kind);
        // a link or a relation is complete only with its ends: the draft form, as Connect has; nothing is written yet
        if (kind === 'link' || kind === 'relation') {
          this.leaveDraft(kind);
          this.openPickDraft(kind);
          // ('select': shown in the Edit tab, nothing written)
          this.host.changed('select');
          this.focusDraft();
          return true;
        }
        doc.placeNext(this.host.placeHint ? this.host.placeHint() : null);
        let i: number;
        try {
          i = doc.addEntity(kind);
        } finally {
          doc.placeNext(null);
        }
        this.leaveDraft(kind);
        // the cursor goes to the first essential field (FORM-4): a device's Type, a network's prefix, a group's kind; the ID is proposed
        const first = kind === 'device' ? 'type' : kind === 'network' ? 'cidr' : kind === 'group' ? 'kind' : undefined;
        this.didCreate([SECTION[kind], i], `Added ${kind} “${doc.entities(kind)[i].id}”. Fill in the highlighted fields.`, btn, { sel: { kind, index: i }, first });
        return true;
      }
      case 'dup-entity': {
        const src = doc.entities(kind)[index];
        doc.placeNext(this.host.placeHint ? this.host.placeHint(src && src.id ? src.id : undefined) : null);
        let i: number;
        try {
          i = doc.duplicateEntity(kind, index);
        } finally {
          doc.placeNext(null);
        }
        if (i < 0) {
          this.host.changed();
          return true;
        }
        this.leaveDraft(kind);
        // (a copy: its proposed id is what to change first)
        const left = doc.leftOut.length ? ` Left out, as the copy can’t share them: ${doc.leftOut.join(', ')}.` : '';
        this.didCreate([SECTION[kind], i], `Duplicated as ${kind} “${doc.entities(kind)[i].id}”.${left}`, btn, { sel: { kind, index: i }, first: 'id' });
        return true;
      }
      case 'del-entity': {
        await this.deleteEntity(kind, index);
        return true;
      }
      case 'add-opaque':
      case 'add-iface': {
        const k = act === 'add-opaque' ? doc.addOpaquePort(index) : doc.addInterface(index);
        const path: Path = ['devices', index, 'interfaces', k];
        this.didCreate(path, `Interface ${doc.text(path.concat('id')) || ''} added to ${this.devName(index)}.`, btn, { sel: { kind: 'device', index, iface: path } });
        return true;
      }
      case 'vlan-remove': {
        const v = btn.getAttribute('data-v') || '';
        doc.setPortVlans(p, doc.portVlans(p).filter((x) => x !== v).join(','));
        this.host.changed(`VLAN ${v} removed from ${doc.text(p.concat('id')) || 'the port'}.`);
        return true;
      }
      case 'vlan-copy': {
        const id = btn.getAttribute('data-id') || '';
        const r = doc.assignPortVlans(index, [id], btn.getAttribute('data-v') || '', btn.getAttribute('data-n') || '');
        this.host.changed(r.done ? `${id}: ${btn.getAttribute('title') || 'VLANs copied'}.` : `Not a port of this device: ${id}.`);
        return true;
      }
      case 'port-routed': {
        const box = btn as unknown as HTMLInputElement;
        doc.setPortRouted(p, box.checked);
        this.host.changed(`${doc.text(p.concat('id')) || 'The port'} is ${box.checked ? 'a routed port (no VLANs)' : 'a switch port again: give it its VLANs'}.`);
        return true;
      }
      case 'add-range':
        await this.addPortRange(index);
        return true;
      case 'add-panel-ports':
        await this.addPanelPorts(index);
        return true;
      case 'add-logical': {
        const type = (btn.getAttribute('data-kind') || 'virtual') as 'loopback' | 'virtual' | 'tunnel' | 'vnic' | 'veth';
        const k = type === 'loopback' ? doc.addLoopback(index, []) : doc.addLogical(index, type, [], type === 'vnic' && mayHostVms({ type: doc.text(['devices', index, 'type']) || '' }) ? 'vmk0' : type === 'vnic' || type === 'veth' ? 'eth0' : undefined);
        const path: Path = ['devices', index, 'logical_interfaces', k];
        const name = `${doc.text(path.concat('id')) || ''} added to ${this.devName(index)}`;
        this.didCreate(path, type === 'loopback' ? `Loopback ${name} — enter its addresses.` : type === 'tunnel' ? `Tunnel interface ${name} — set its source and destination.` : type === 'vnic' ? `Virtual NIC ${name} — choose its port group.` : type === 'veth' ? `Network attachment ${name} — choose its container network.` : `Virtual interface ${name}.`, btn, { sel: { kind: 'device', index, iface: path } });
        return true;
      }
      case 'del-iface': {
        const dev = doc.text(['devices', p[1], 'id']);
        const ifid = doc.text(p.concat('id')) || scalarText(doc.get(p) as DocNode);
        // DNS-name associations go with the interface; every other reference becomes an error to fix
        const refs = (dev && ifid ? doc.references('device', dev, ifid) : []).filter((r) => r[2] !== 'dns_names');
        const dns = ifid ? doc.dnsAffected(p[1] as number, ifid) : [];
        if (refs.length || dns.length) {
          const body: string[] = [];
          if (refs.length) body.push(`${refs.length} reference${refs.length > 1 ? 's' : ''} to ${dev}:${ifid} (links, relations, member lists, tunnel sources or destinations) will become invalid and will be listed as errors. `);
          if (dns.length) {
            const gone = dns.filter((x) => x.removed).map((x) => x.name);
            body.push(
              `Its association with the DNS name${dns.length > 1 ? 's' : ''} ${dns.map((x) => x.name).join(', ')} is removed` +
                (gone.length ? `; ${gone.join(', ')} ${gone.length > 1 ? 'have' : 'has'} no other interface and ${gone.length > 1 ? 'are' : 'is'} deleted too. ` : '. '),
            );
          }
          body.push('You can undo this with Ctrl+Z.');
          const a = await this.host.dialog({
            help: 'edit', title: `Delete interface “${ifid}”?`,
            body,
            buttons: [
              { label: 'Cancel', value: 'cancel' },
              { label: 'Delete', value: 'delete', kind: 'danger' },
            ],
          });
          if (a !== 'delete') return true;
        }
        doc.deleteInterface(p);
        this.host.changed('Interface deleted.');
        return true;
      }
      case 'dhcp':
        await this.toggleDhcp(p);
        return true;
      case 'pppoe':
        await this.toggleDhcp(p, 'pppoe');
        return true;
      case 'add-dns':
        await this.addDnsName(index);
        return true;
      case 'del-dns':
        doc.removeDnsName(index, Number(btn.getAttribute('data-k')));
        this.host.changed('DNS name deleted.');
        return true;
      case 'ic-transfer-add': {
        // (it starts as the first transfer the interconnect's rules allow, so that it runs as it is)
        const m = doc.result.model;
        const ic = m ? m.index.interconnects.get(doc.text(p.concat('id')) || '') : undefined;
        const first = ic ? firstTransfer(ic) : null;
        const k = doc.addTransfer(p, first ? { ...first, interval: '1s' } : null);
        this.didCreate(p.concat('traffic', k), first ? `Illustrative data added: ${first.from || first.initiator} to ${first.to}, every second.` : 'Illustrative data added: choose who starts it and where it goes.', btn, { sel: this.sel || undefined });
        return true;
      }
      case 'ic-entry-del': {
        const what = btn.getAttribute('data-what') || 'entry';
        doc.removeEntry(p, `Remove ${what}`);
        this.host.changed(`${what[0].toUpperCase()}${what.slice(1)} removed.`);
        return true;
      }
      case 'del-item':
        doc.remove(p);
        this.host.changed();
        return true;
      case 'show-attr-del': {
        // the last key: the whole show_attrs goes (an empty list would be left otherwise)
        const list = doc.get(p.slice(0, -1));
        doc.remove(list && list.kind === 'seq' && list.items.length <= 1 ? p.slice(0, -1) : p, 'Stop drawing an attribute');
        this.host.changed();
        return true;
      }
      case 'rule-add': {
        // (the box stays open for the rule to be filled in)
        const card = btn.closest('[data-card]');
        if (card) this.open.add(card.getAttribute('data-card') as string);
        doc.addRule(p, btn.getAttribute('data-v') as string, p[p.length - 1] + ' rule');
        this.host.changed(`A ${btn.getAttribute('data-v')} rule was added at the end.`);
        return true;
      }
      case 'oob-port': {
        // a Layer 2 switch's out-of-band port on or off (the list goes with its last entry)
        const v = btn.getAttribute('data-v') as string;
        const cur = this.listTexts(p);
        if ((btn as HTMLInputElement).checked) doc.appendText(p, v, `Out-of-band port ${v}`);
        else if (cur.indexOf(v) >= 0) {
          const n = doc.get(p);
          doc.remove(cur.length === 1 || !n || n.kind !== 'seq' ? p : p.concat(cur.indexOf(v)), `Port ${v} is a switch port`);
        }
        this.host.changed((btn as HTMLInputElement).checked ? `${v} is an out-of-band management port: give it an address.` : `${v} is a switch port again: it needs its VLANs.`);
        return true;
      }
      case 'rp-red': {
        // a redistribution source on or off (the list goes with its last entry)
        const v = btn.getAttribute('data-v') as string;
        const n = doc.get(p);
        const cur = n && n.kind === 'seq' ? n.items.map((x) => scalarText(x) || '') : [];
        if ((btn as HTMLInputElement).checked) doc.appendText(p, v, 'Redistribute ' + v);
        else {
          const k = cur.indexOf(v);
          if (k >= 0) doc.remove(cur.length === 1 ? p : p.concat(k), 'Stop redistributing ' + v);
        }
        this.host.changed();
        return true;
      }
      case 'set-value': {
        // a suggestion chip: one undo step; validation follows as for typing
        const v = btn.getAttribute('data-v') as string;
        const k = btn.getAttribute('data-kind');
        if (k === 'int') doc.setInteger(p, v);
        else if (k === 'ifid') {
          const why = doc.ifaceIdProblem(p.slice(0, -1), v);
          if (why) {
            this.host.toast(why);
            return true;
          }
          const n = doc.renameInterface(p.slice(0, -1), v);
          this.host.changed(n ? `Renamed; ${n} reference${n > 1 ? 's' : ''} updated.` : undefined);
          return true;
        }
        else doc.setText(p, v);
        this.host.changed();
        return true;
      }
      case 'gen-mac': {
        const model = doc.result.model;
        const cr = this.d.defaultView ? this.d.defaultView.crypto : undefined;
        if (!model || !cr) return true;
        const oui = btn.getAttribute('data-oui');
        doc.setText(p, generateMac(model, (n) => cr.getRandomValues(new Uint8Array(n)), undefined, oui ? oui.split(',').map((x) => Number(x)) : undefined));
        this.host.changed('A MAC address was generated.');
        return true;
      }
      case 'unused-remove': {
        const id = btn.getAttribute('data-v') as string;
        const x = doc.leftovers(index).find((y) => y.id === id);
        if (x && doc.removeLeftover(index, id)) this.host.changed(`${x.label} removed from ${this.devName(index)} (Ctrl+Z brings it back).`);
        return true;
      }
      case 'service-on': {
        this.turnServiceOn(index, btn.getAttribute('data-svc') as string, btn);
        return true;
      }
      case 'enable-service': {
        const svc = btn.getAttribute('data-svc') as string;
        doc.enableService(index, svc);
        const def = doc.servicesRegistry().get(svc);
        this.didCreate(['devices', index, 'protocols', svc], `${def ? def.label : svc} enabled on ${this.devName(index)}${def && def.params.some((x) => x.required && x.scope === 'device') ? ' — fill in its required parameters' : ''}.`, btn);
        return true;
      }
      case 'layer3': {
        const box = btn as unknown as HTMLInputElement;
        const dev = doc.text(['devices', index, 'id']) || '';
        // (a VM's choice, two radios; a switch's kind is `switch-kind`)
        if (box.value === 'router') {
          doc.setLayer3(index, true);
          this.host.changed(`${dev} is a virtual router or firewall now.`);
          return true;
        }
        const plan = doc.layer2Removal(index);
        if (plan.removed.length || plan.relations.length || plan.kept.length) {
          const list = (xs: string[]): HTMLElement => this.e('ul', { class: 'removal-list' }, xs.map((x) => this.e('li', {}, [x])));
          const body: Array<string | HTMLElement> = [];
          if (plan.removed.length) body.push('A host routes nothing for others. These values are removed with its Layer 3 role (nothing is kept hidden in the model):', list(plan.removed));
          if (plan.relations.length) body.push(`These relations need routing at ${dev}; they stay and are reported until you change them:`, list(plan.relations));
          if (plan.kept.length) body.push('These stay and are reported until you remove them:', list(plan.kept));
          body.push('You can undo this with Ctrl+Z.');
          const a = await this.host.dialog({
            title: `Make ${dev} a host?`,
            body: body as unknown as string[],
            buttons: [
              { label: 'Cancel', value: 'cancel' },
              { label: 'Make it a host', value: 'l2', kind: 'danger' },
            ],
          });
          if (a !== 'l2') {
            this.host.changed();
            return true;
          }
        }
        doc.setLayer3(index, false);
        this.host.changed(`${dev} is a host now${plan.removed.length ? '; its Layer 3 values were removed' : ''}.`);
        return true;
      }
      case 'disable-service': {
        const svc = btn.getAttribute('data-svc') as string;
        const def = doc.servicesRegistry().get(svc);
        const name = def ? def.label : svc;
        const dev = doc.text(['devices', index, 'id']) || '';
        const lost = doc.serviceRemoval(index, svc);
        if (lost.length) {
          const list = this.e('ul', { class: 'removal-list' });
          for (const l of lost) list.appendChild(this.e('li', {}, [l]));
          const a = await this.host.dialog({
            help: 'services', title: `Disable ${name} on ${dev}?`,
            body: [`These values are removed with it (nothing is kept hidden in the model):`, list as unknown as string, 'You can undo this with Ctrl+Z.'],
            buttons: [
              { label: 'Cancel', value: 'cancel' },
              { label: `Disable ${name}`, value: 'disable', kind: 'danger' },
            ],
          });
          if (a !== 'disable') return true;
        }
        doc.disableService(index, svc);
        this.host.changed(`${name} disabled${lost.length ? '; its values were removed' : ''}.`);
        return true;
      }
      case 'iface-svc-on':
      case 'iface-svc-off': {
        const svc = btn.getAttribute('data-svc') as string;
        doc.setIfaceService(p, svc, act === 'iface-svc-on');
        const def = doc.servicesRegistry().get(svc);
        if (act === 'iface-svc-on') this.didCreate(p.concat('protocols', svc), `${def ? def.label : svc} added on the interface — fill in its group.`, btn);
        else this.host.changed();
        return true;
      }
      case 'add-next-free': {
        // the address is looked up now, from the model as it is
        const model = doc.result.model;
        const field = btn.closest('[data-next-free-field]');
        const sel = field ? (field.querySelector('select[data-next-free]') as HTMLSelectElement | null) : null;
        const pick = model && sel ? nextFreeChoices(model, btn.getAttribute('data-dev') as string, btn.getAttribute('data-iface') as string).find((c) => c.id === sel.value) : undefined;
        if (!pick) return true;
        doc.appendText(p, pick.nextFree);
        this.didCreate(this.lastItem(p), `Address ${pick.nextFree} from ${pick.text} added.`, btn);
        return true;
      }
      case 'direction': {
        const k = btn.getAttribute('data-k');
        // bidirectional is the default: the key is removed
        doc.setText(p, k === 'unidirectional' ? 'unidirectional' : '');
        this.host.changed();
        return true;
      }
      case 'add-route':
        this.addRoute(index);
        return true;
      case 'dup-route': {
        const k = doc.duplicateRoute(index, Number(btn.getAttribute('data-k')));
        if (k < 0) {
          this.host.changed();
          return true;
        }
        const path: Path = ['devices', index, 'routes', k];
        this.didCreate(path, 'Route duplicated: change its next hop or distance.', btn, { sel: { kind: 'device', index, route: path } });
        return true;
      }
      case 'del-route': {
        const k = Number(btn.getAttribute('data-k'));
        doc.deleteRoute(index, k);
        if (this.sel && this.sel.route) this.sel = { kind: 'device', index };
        this.host.selected(this.sel);
        this.host.changed('Route deleted.');
        return true;
      }
      case 'blackhole':
        doc.setBlackhole(p, !(doc.routeEntries(p[1] as number)[p[3] as number] || { blackhole: false }).blackhole);
        this.host.changed();
        return true;
      case 'move-up': {
        doc.moveUp(p);
        this.host.changed();
        return true;
      }
      case 'move-down': {
        const list = doc.get(p.slice(0, -1));
        const k = p[p.length - 1];
        if (typeof k === 'number' && list && list.kind === 'seq' && k < list.items.length - 1) doc.moveUp(p.slice(0, -1).concat(k + 1));
        this.host.changed();
        return true;
      }
      case 'rs-open': {
        const card = btn.closest('[data-card]');
        if (card) this.open.add(card.getAttribute('data-card') as string);
        if (this.host.openRulesets) this.host.openRulesets(btn.getAttribute('data-v') as RulesetKind, btn.getAttribute('data-dev') || '');
        return true;
      }
      case 'pol-stateful': {
        // a switch's Stateful toggle: on writes stateful: true, off removes the key (stateless is a switch's default)
        const on = doc.text(p) === 'true';
        doc.setYesNo(p, on ? '' : 'true');
        this.host.changed(on ? 'Stateful off: each packet is checked alone.' : 'Stateful on: replies pass by their session.');
        return true;
      }
      case 'rs-propose': {
        const m = doc.result.model;
        const dev = btn.getAttribute('data-dev') as string;
        if (!m || !m.index.devices.has(dev)) return true;
        const c = this.host.proposalCtx ? this.host.proposalCtx() : null;
        const r = proposeRelationRows(m, dev, c ? c.ctx : {});
        const devIndex = Number(p[1]);
        void askPropose(this.d, (o) => this.host.dialog(o), dev, r.proposals, r.untraced, c ? c.text : 'Traced in the configured model.').then((rows) => {
          if (!rows) return;
          const n = this.doc.addProposedRows(devIndex, rows);
          this.host.changed(n ? `${n} row${n === 1 ? '' : 's'} added to ${dev}'s communication matrix (each with its relation).` : 'No row was ticked: nothing added.');
        });
        return true;
      }
      case 'rs-ids': {
        const n = doc.assignRulesetIds();
        this.host.changed(n ? `${n} row${n === 1 ? '' : 's'} got a new id.` : 'Every row has its own id.');
        return true;
      }
      case 'open-doc': {
        // the links of the key the button names, from the model: one opens, several offer a menu
        const dp = P(btn.getAttribute('data-doc-p'));
        const entries = this.docEntriesAt(dp);
        if (entries.length === 1 && this.host.openDoc) this.host.openDoc(entries[0].href);
        else if (entries.length > 1 && this.host.openDocMenu) {
          const own = dp.slice(0, -1);
          const id = own.length === 2 ? this.doc.text(own.concat('id')) : undefined;
          this.host.openDocMenu(btn, `Documentation of ${id || 'this object'}`, () => this.docEntriesAt(dp));
        }
        return true;
      }
      case 'doc-remove':
        if (typeof p[p.length - 1] === 'number') {
          doc.setDocLink(p.slice(0, -1), p[p.length - 1] as number, '');
          this.host.changed('Documentation link removed.');
        }
        return true;
      case 'doc-add': {
        // a new empty row (nothing is written before it has a link); it offers the model's links
        const key = J(p);
        const box = Array.prototype.find.call(this.d.querySelectorAll('#side-body [data-doc-list]'), (b: Element) => b.getAttribute('data-doc-list') === key) as HTMLElement | undefined;
        if (!box) return true;
        const rows = box.querySelectorAll('input[data-t="doc-link"]');
        const last = rows[rows.length - 1] as HTMLInputElement | undefined;
        if (last && !last.value.trim()) {
          last.focus();
          return true;
        }
        const add = box.querySelector('.doc-add');
        const row = this.docRow(p, rows.length, '', btn.getAttribute('data-o') || '', true);
        box.insertBefore(row, add);
        (row.querySelector('input') as HTMLInputElement).focus();
        return true;
      }
      case 'to-attrs': {
        const k = btn.getAttribute('data-k') as string;
        const r = doc.moveIntoAttrs(p, k);
        if (r === 'exists') {
          this.host.toast(`attrs already has a key "${k}".`);
          return true;
        }
        if (r === 'missing') return true;
        this.open.add(J(p.concat('attrs')));
        this.host.changed(`Moved “${k}” into attrs.`);
        return true;
      }
      case 'g-push': {
        const what = btn.getAttribute('data-kind');
        doc.pushItem(p, what === 'map' ? 'group' : what === 'seq' ? 'list' : 'value');
        this.didCreate(this.lastItem(p), 'Item added.', btn);
        return true;
      }
    }
    return false;
  }

  onToggle(target: HTMLElement): void {
    const key = target.getAttribute('data-card');
    if (!key || target.hasAttribute('data-auto-open')) return;
    if ((target as HTMLDetailsElement).open) this.open.add(key);
    else this.open.delete(key);
  }
}

/** Show a category's explanation under its ⓘ (`pin`: until Esc, a press elsewhere or a second press), or hide it. */
function showCatPop(btn: HTMLElement, pin: boolean, hide = false): void {
  const pop = btn.ownerDocument.getElementById(btn.getAttribute('aria-controls') || '');
  if (!pop) return;
  pop.toggleAttribute('hidden', hide);
  if (pin) btn.setAttribute('aria-expanded', 'true');
}

/** Close every pinned category explanation. */
function closeCatPops(d: Document): void {
  const all = d.querySelectorAll('.cat-info');
  for (let i = 0; i < all.length; i++) {
    all[i].setAttribute('aria-expanded', 'false');
    showCatPop(all[i] as HTMLElement, false, true);
  }
}

/** Whose Simulation section: a device, an interface, a network (its VLAN) or a relation. */
interface SimOwner {
  /** the entry in the model file */
  path: Path;
  /** the device it inherits from (a VLAN: none) */
  device: string | undefined;
  /** its object reference (a device: none) */
  at: string | null;
  /** for ids */
  idBase: string;
  /** "this device", "this interface", "VLAN 10", "this relation" */
  what: string;
  /** for messages */
  name: string;
  /** a device's own section (its heading level, its id) */
  top?: boolean;
  note?: string;
}

/** The services whose fields this file draws in their own cards (not from their parameters' definitions). */
const OWN_UI = ['dhcp', 'dns', 'hypervisor', 'container_engine', 'vpn', 'separation', 'applications'];

/** A default route, of either family. */
const DEFAULT_ROUTE = /^(0\.0\.0\.0\/0|::\/0)$/;

/** What an endpoint's test traffic is made of: asked for only while it is on. */
const TEST_TRAFFIC = ['test_interval', 'test_type', 'app_timeout', 'test_targets'];

/** The device types' own hands on the form (ui/form-kit.ts), in turn. */
const FORM_MODULES: readonly FormModule[] = [NETWORK_FORM, SECURITY_FORM, EQUIPMENT_FORM, GNSS_FORM];

/** The form controls in `root`, itself included. */
function controlsIn(root: HTMLElement): HTMLElement[] {
  const own = /^(INPUT|SELECT|TEXTAREA)$/.test(root.tagName) ? [root] : [];
  return own.concat(Array.prototype.slice.call(root.querySelectorAll('input, select, textarea')) as HTMLElement[]);
}

/** Add ids to an element's `aria-describedby` (keeping those it has). */
function describe(e: HTMLElement, ids: string[]): void {
  if (!ids.length) return;
  const had = (e.getAttribute('aria-describedby') || '').split(/\s+/).filter((x) => x);
  e.setAttribute('aria-describedby', had.concat(ids.filter((x) => had.indexOf(x) < 0)).join(' '));
}

/**
 * Connect a field's label to its control: `for` when it holds one control,
 * else a labelled group around the controls (each keeps its own name). The
 * hint and the messages describe the control, or the group.
 */
function nameField(lab: HTMLElement, control: HTMLElement, described: string[], invalid: boolean): void {
  const ctls = controlsIn(control).filter((c) => (c as HTMLInputElement).type !== 'hidden');
  if (ctls.length === 1) {
    const c = ctls[0];
    if (!c.id) c.id = 'f-' + nextUid();
    (lab as HTMLLabelElement).htmlFor = c.id;
    describe(c, described);
    if (invalid) c.setAttribute('aria-invalid', 'true');
    return;
  }
  lab.id = 'fl-' + nextUid();
  if (!control.getAttribute('role')) control.setAttribute('role', 'group');
  if (!control.getAttribute('aria-label')) control.setAttribute('aria-labelledby', lab.id);
  describe(control, described);
  if (invalid) for (const c of ctls) c.setAttribute('aria-invalid', 'true');
}

/** A control's accessible name from markup: a label (around it, or one of `labelled`: the ids of the form's label[for]), aria-label or aria-labelledby. */
function hasName(c: HTMLElement, labelled: Set<string>): boolean {
  return !!((c.id && labelled.has(c.id)) || c.closest('label') || (c.getAttribute('aria-label') || '').trim() || c.getAttribute('aria-labelledby'));
}

/**
 * Name the form's controls that are still unnamed after it is built (the
 * inputs of a list, a table row, a key–value pair): after their row's or
 * field's label, their placeholder or their title. Run once per render.
 */
export function nameControls(root: HTMLElement): void {
  // (the form may not be in the page yet: its labels are looked up in it, not through the document)
  const labelled = new Set<string>();
  const ls = root.querySelectorAll('label[for]');
  for (let i = 0; i < ls.length; i++) labelled.add((ls[i] as HTMLLabelElement).htmlFor);
  const all = root.querySelectorAll('input, select, textarea');
  for (let i = 0; i < all.length; i++) {
    const c = all[i] as HTMLInputElement;
    if (c.type === 'hidden' || hasName(c, labelled)) continue;
    const field = c.closest('.field, .ep-params, [role="group"][aria-label], fieldset');
    const own = field ? (field.getAttribute('aria-label') || ((field.querySelector(':scope > label, :scope > legend, :scope > .ep-params-label') || { textContent: '' }).textContent || '')).trim() : '';
    const what = (c.getAttribute('placeholder') || c.getAttribute('title') || '').trim();
    const name = own && what && what !== own ? `${own}: ${what}` : own || what;
    if (name) c.setAttribute('aria-label', name);
  }
  // the "×" of a row or a card: what it removes, not only "Remove"
  const xs = root.querySelectorAll('button:not([aria-label])');
  for (let i = 0; i < xs.length; i++) {
    const b = xs[i] as HTMLElement;
    if ((b.textContent || '').trim() !== '×') continue;
    const row = b.closest('.list-row');
    const own = row ? (row.querySelector('input, select') as HTMLInputElement | null) : null;
    const head = b.closest('summary');
    const title = head ? head.querySelector('.card-title') : null;
    const what = (own ? own.value : title ? title.textContent || '' : '').trim();
    const verb = b.title || 'Remove';
    b.setAttribute('aria-label', what && verb.indexOf(what) < 0 ? `${verb}: ${what}` : verb);
  }
}

/** The elements Tab reaches in `root`, in document order (no positive tabindex is used here). */
function tabbables(root: HTMLElement): HTMLElement[] {
  const all = root.querySelectorAll('a[href], button, input, select, textarea, summary, [tabindex]');
  const out: HTMLElement[] = [];
  for (let i = 0; i < all.length; i++) {
    const e = all[i] as HTMLElement;
    if ((e as HTMLButtonElement).disabled || e.tabIndex < 0 || !e.getClientRects().length) continue;
    if ((e as HTMLInputElement).type === 'hidden') continue;
    out.push(e);
  }
  return out;
}

const FOCUS_ATTRS = ['data-t', 'data-p', 'data-k', 'data-act', 'data-svc', 'data-kind', 'data-index', 'data-command'];

/** What finds a control again after the form is redrawn: its tag and data attributes (a summary: its card's). */
function focusAttrs(e: HTMLElement): string {
  const of = e.tagName === 'SUMMARY' && e.parentElement ? e.parentElement : e;
  const own = FOCUS_ATTRS.concat(['data-card', 'data-group']).map((a) => a + '=' + (of.getAttribute(a) || '')).join('|');
  return e.tagName + '|' + own;
}

function sameFocusAttrs(e: HTMLElement, key: string): boolean {
  return /\|[a-z-]+=[^|]/.test(key) && focusAttrs(e) === key;
}

/** The folded section or card (a details element) that an element of the form is in, if any. */
function foldOf(el: Element): HTMLElement | null {
  const p = el.parentElement;
  return p ? (p.closest('details') as HTMLElement | null) : null;
}
