/**
 * What the modules of a device's Edit form share (EDIT-UX2). The Inspector's shell draws the categories that
 * model/form-parts.ts names, in its order; each has a base content (`renderDevice`), and a module may replace or
 * refine it for its device types: form-network.ts (access points, load balancers, clouds), form-security.ts (firewalls,
 * IDS/IPS, VPN and security gateways) and form-equipment.ts (equipment). A module only builds elements with the kit; the
 * Editor's own actions (`data-act`, `data-t`) do the edits.
 */
import type { Path, IfaceEntry, ModelDoc } from '../editor/document';
import type { Capabilities } from '../model/capabilities';
import type { DeviceForm, FormPart, PartKey } from '../model/form-parts';
import type { SvcDef } from '../model/service-registry';
import type { Device } from '../model/types';
import type { VpnCardHost } from './vpn-card';

/** One category: its header (title, one-line summary, ⓘ, chip, switch) and what it holds. */
export interface CategorySpec {
  key: string;
  title: string;
  kids: Array<HTMLElement | null>;
  /** computed, one line: what is set, never what could be */
  summary: string;
  /** the summary says something to look at (a firewall that passes everything): the warning colour, with the words */
  warn?: boolean;
  /** the text behind the ⓘ */
  info?: string;
  /** a short tag where a switch would be: "Built in", "Config only" */
  chip?: string;
  toggle?: HTMLElement;
  /** a feature that is off: the header only */
  bodyless?: boolean;
  rulesKey?: string;
  devId?: string;
}

/** The Inspector's helpers, for the device being edited. */
export interface FormKit {
  d: Document;
  doc: ModelDoc;
  /** the device: its index and path, its id, what it can do, its form, and the model's own object (none while the model has errors that keep it from being read) */
  index: number;
  base: Path;
  id: string;
  caps: Capabilities;
  form: DeviceForm;
  device: Device | undefined;
  /** a simulation is running: its parameters are in the Actions panel, not in this form */
  simOutside: boolean;
  e(tag: string, attrs?: { [k: string]: string }, children?: Array<Node | string | null>): HTMLElement;
  /** the texts of a list (or of one value) */
  texts(p: Path): string[];
  isOpen(card: string): boolean;
  /** the messages at a path (`exact`: at the path itself only), each an element placed once by the shell */
  issues(p: Path, exact?: boolean): HTMLElement[];
  field(label: string, control: HTMLElement, p: Path, help?: string): HTMLElement;
  textField(p: Path, label: string, order: string, help?: string, placeholder?: string, suggestions?: string[]): HTMLElement;
  intField(p: Path, label: string, order: string, help?: string): HTMLElement;
  listField(p: Path, label: string, order: string, placeholder: string, help?: string): HTMLElement;
  chipsField(p: Path, label: string, options: string[], help: string, addLabel: string): HTMLElement;
  /** a select of plain values (`t`: how it is written, 'text' or 'yesno') */
  select(p: Path, t: string, order: string, options: string[], emptyLabel: string, extra?: { [k: string]: string }): HTMLSelectElement;
  /** a select of [value, label] pairs */
  labelledSelect(p: Path, order: string, options: Array<[string, string]>, emptyLabel: string): HTMLSelectElement;
  derivedField(label: string, name: string, body: Array<Node | string | null>, help: string): HTMLElement;
  /** a titled group; with `fold`, a `<details>` whose summary line it is */
  group(title: string, kids: Array<HTMLElement | null>, key: string, fold?: string): HTMLElement;
  /** a part's children without its own title: its category carries the title */
  partKids(part: HTMLElement): HTMLElement[];
  /** a service's fields from the registry; its first value writes its block */
  serviceFields(def: SvcDef): HTMLElement[];
  /** the switch (On) of a service in use */
  serviceSwitch(id: string, label: string): HTMLElement;
  /** simulation parameters drawn here (by their YAML names) instead of in Simulation & attributes; [] while a simulation runs */
  simRows(yaml: readonly string[]): HTMLElement[];
  /** a simulation parameter's value in effect, as text (its own, else what it inherits) */
  simSaid(yaml: string): string;
  /** a VPN's prefixes from the model, and writing them */
  vpnFill: Pick<VpnCardHost, 'fill' | 'applyFill'>;
}

/**
 * A module's hand on a category: `base` builds what it would hold without the module. Return the base's, changed or not,
 * a new one, or null for none.
 */
export type PartBuilder = (kit: FormKit, part: FormPart, base: () => CategorySpec | null) => CategorySpec | null;
export type PartBuilders = { readonly [K in PartKey]?: PartBuilder };

/** The fields of an interface's card that a device type may do without; one that is written always shows, to remove it. */
export type PortField = 'ip' | 'dhcp' | 'vlans' | 'ipv6' | 'ra' | 'vrf' | 'mtu' | 'mac' | 'dhcp_relay';

/** The fields a module leaves out of an interface's card while nothing is written there. */
export type PortRule = (kit: FormKit, port: IfaceEntry) => readonly PortField[];

/** What a module exports. */
export interface FormModule {
  parts: PartBuilders;
  hidePortFields?: PortRule;
  /** what an interface's card calls it instead of its kind ("Radio · 2 networks"); null: its kind */
  portKind?: (kit: FormKit, port: IfaceEntry) => string | null;
}
