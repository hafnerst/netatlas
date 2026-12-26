/**
 * What a form module outside the Inspector (ui/vpn-card.ts, ui/form-security.ts) gets from the Editor: reading the text of
 * the model, and its field builders, so values, undo, hints and problems work as everywhere in the form. A module lays
 * its fields out and decides which apply; it never writes the model.
 */
export type FormPath = Array<string | number>;

export interface FormHost {
  d: Document;
  /** the scalar at a path, as text ('' when not written) */
  text(p: FormPath): string;
  /** is anything written at a path? */
  has(p: FormPath): boolean;
  /** how many entries the list at a path has */
  count(p: FormPath): number;
  textField(p: FormPath, label: string, order: string, help: string, placeholder: string, suggestions?: string[]): HTMLElement;
  intField(p: FormPath, label: string, order: string, help: string): HTMLElement;
  listField(p: FormPath, label: string, order: string, placeholder: string, help: string): HTMLElement;
  chipsField(p: FormPath, label: string, options: string[], help: string, addLabel: string): HTMLElement;
  select(p: FormPath, order: string, options: Array<[string, string]>, emptyLabel: string): HTMLSelectElement;
  /** a labelled field around a control, with the problems at its path */
  field(label: string, control: HTMLElement, p: FormPath, help: string): HTMLElement;
  /** the problems at exactly this path, that no field shows (a block's own) */
  issues(p: FormPath): HTMLElement[];
  /** did the person open this fold? (`data-card`, Editor.onToggle) */
  isOpen(card: string): boolean;
}

/** The body of a main function's category (EDIT-UX2), and what its header says. */
export interface MainPart {
  title: string;
  summary: string;
  /** something is missing, so that it lets everything or nothing through: the summary is drawn as a warning */
  warn: boolean;
  /** the text behind the category's ⓘ */
  info: string;
  kids: Array<HTMLElement | null>;
}

/**
 * The problems of a service's block itself (`services.<id>`). While the device has no `services` at all, "it needs its
 * VPN" is reported at that missing key: it belongs to the block too.
 */
export function blockIssues(h: FormHost, block: FormPath): HTMLElement[] {
  const services = block.slice(0, -1);
  return h.issues(block).concat(h.has(services) ? [] : h.issues(services));
}
