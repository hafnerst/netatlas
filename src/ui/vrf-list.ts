/**
 * The VRFs of a device on its Configuration card (Routing & IP security): the ones its interfaces and routes use, each a
 * row filled in by itself. Behind a row's Options stand its route distinguisher and its import and export targets; an
 * empty field says what holds without it (the rule of docs/DEVICE-CONFIG.md), and nothing is written until a value is.
 * A row of the file whose VRF nothing uses any more is shown too, with Remove.
 *
 * DOM only: it draws what it is given and hands each value on as text. Model text reaches the page as text nodes and
 * control values.
 */
import { el } from './dom';

/** What a VRF's row can hold: the keys of `devices[].vrfs[]`. */
export type VrfKey = 'vni' | 'rd' | 'import' | 'export';

export interface VrfRow {
  name: string;
  /** an interface or a route of the device is in it */
  used: boolean;
  /** as written; a list as comma-separated text */
  values: { [k in VrfKey]?: string };
  /** what holds without a value; empty when the model does not say it (no router ID, no AS number) */
  auto: { [k in VrfKey]?: string };
  issues: ReadonlyArray<{ message: string; node: HTMLElement }>;
}

export interface VrfList {
  rows: readonly VrfRow[];
  /** VXLAN is in use: a VRF can have a VNI */
  vni: boolean;
  set(name: string, key: VrfKey, text: string): void;
  remove(name: string): void;
}

export interface VrfListHost {
  doc: Document;
  readOnly: string;
  /** the open rows, by name (kept over a redraw) */
  open: string[];
  key(part: string): string;
  /** a value was handed on: the focus goes on from the control drawn in its place */
  step(key: string): void;
}

const FIELDS: ReadonlyArray<{ key: VrfKey; label: string; help: string; none: string }> = [
  { key: 'rd', label: 'Route distinguisher', help: 'Keeps its routes apart in BGP: AS or address, a colon, a number.', none: 'e.g. 65000:1' },
  { key: 'import', label: 'Import targets', help: 'It takes the routes that carry one of these (separate them with commas).', none: 'e.g. 65000:1' },
  { key: 'export', label: 'Export targets', help: 'Its routes carry these (separate them with commas).', none: 'e.g. 65000:1' },
];
const VNI = { key: 'vni' as VrfKey, label: 'VNI', help: 'The VXLAN network identifier of its routed traffic, the same on every leaf.', none: 'not stated' };

export function vrfList(h: VrfListHost, l: VrfList): HTMLElement | null {
  if (!l.rows.length) return null;
  const d = h.doc;
  const box = el(d, 'div', { class: 'cfg-row cfg-vrfs', 'data-cfg-vrfs': '', role: 'group', 'aria-label': 'VRFs' }, [
    el(d, 'div', { class: 'cfg-head' }, [el(d, 'span', { class: 'cfg-label', title: 'Its virtual routing tables: the ones its interfaces and routes are in.' }, ['VRFs'])]),
  ]);
  const list = el(d, 'ul', { class: 'cfg-trows' });
  l.rows.forEach((r) => {
    const field = (f: { key: VrfKey; label: string; help: string; none: string }): HTMLElement => {
      const key = h.key(`vrf ${r.name} ${f.key}`);
      const auto = r.auto[f.key];
      const input = el(d, 'input', {
        type: 'text', autocomplete: 'off', spellcheck: 'false', 'data-cfg-key': key, 'data-vrf-key': f.key, 'aria-label': `${f.label} of VRF ${r.name}`, title: f.help,
        inputmode: f.key === 'vni' ? 'numeric' : 'text', placeholder: auto ? `automatic: ${auto}` : f.none,
      }) as HTMLInputElement;
      input.value = r.values[f.key] || '';
      input.disabled = !!h.readOnly;
      input.addEventListener('change', () => {
        l.set(r.name, f.key, input.value.trim());
        h.step(key);
      });
      const lab = el(d, 'label', { class: 'cfg-collabel' }, [f.label, input]);
      return el(d, 'div', { class: 'cfg-col' }, [lab, f.key === 'vni' ? null : el(d, 'span', { class: 'cfg-colhelp muted small' }, [f.help])]);
    };
    const set = FIELDS.filter((f) => r.values[f.key]);
    const said = set.map((f) => (f.key === 'rd' ? `RD ${r.values.rd}` : f.label.toLowerCase())).join(' · ');
    const opts = el(d, 'details', { class: 'cfg-ropts', 'data-cfg-ropts': '' }, [
      el(d, 'summary', { 'data-cfg-key': h.key(`vrf ${r.name} options`), 'aria-label': `Options of VRF ${r.name}${said ? `: ${said}` : ''}` }, ['Options', said ? el(d, 'span', { class: 'cfg-ropts-sum' }, [` · ${said}`]) : null]),
      el(d, 'div', { class: 'cfg-ropts-body' }, FIELDS.map(field)),
    ]) as HTMLDetailsElement;
    opts.open = h.open.indexOf(r.name) >= 0 || r.issues.length > 0;
    opts.addEventListener('toggle', () => {
      const at = h.open.indexOf(r.name);
      if (opts.open && at < 0) h.open.push(r.name);
      if (!opts.open && at >= 0) h.open.splice(at, 1);
    });
    const main = el(d, 'div', { class: 'cfg-tmain' }, [
      el(d, 'span', { class: 'cfg-vrf-name' }, [r.name, r.used ? null : el(d, 'span', { class: 'muted small' }, [' · not used by an interface or a route'])]),
      l.vni || r.values.vni ? field(VNI) : null,
    ]);
    if (!r.used) {
      const b = el(d, 'button', { type: 'button', class: 'mini danger cfg-tdel', 'aria-label': `Remove the values of VRF ${r.name}`, title: 'Remove its values', 'data-cfg-key': h.key(`vrf ${r.name} del`) }, ['×']) as HTMLButtonElement;
      b.disabled = !!h.readOnly;
      b.addEventListener('click', () => l.remove(r.name));
      main.appendChild(b);
    }
    list.appendChild(el(d, 'li', { class: 'cfg-trow', 'data-cfg-vrf': r.name }, [main, opts, ...r.issues.map((x) => x.node)]));
  });
  box.appendChild(list);
  return box;
}
