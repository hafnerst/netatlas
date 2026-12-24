/**
 * The coverage view: devices × categories, how much of each category a device states (model/settings-catalog.ts
 * `coverage`). Nothing is defaulted, so a gap is a fact to see: "3/7" says three of seven settings are stated, and the
 * words (all, some, none) say it too, never colour alone. A cell lists the settings it is missing; a device's name
 * selects it. Filter groups whose bindings name nothing of the device (they filter nothing) are listed per device.
 */
import { groupsFilteringNothing } from '../analysis/checks-rulesets';
import { CATEGORIES, CategoryId, coverage, settingsClass } from '../model/settings-catalog';
import type { Model } from '../model/types';
import { deviceInterfaces } from '../model/types';
import { deviceTypeLabel } from '../model/device-types';
import { el } from './dom';

export interface CoverageHost {
  doc: Document;
  model(): Model | null;
  select(deviceId: string): void;
}

const WORD = { stated: 'all stated', partly: 'partly stated', none: 'none stated' } as const;

export function renderCoverage(host: CoverageHost): HTMLElement {
  const d = host.doc;
  const root = el(d, 'div', { class: 'cov', 'data-cov': '' });
  const model = host.model();
  if (!model) return el(d, 'p', { class: 'help' }, ['Open or create a model first.']);
  const devs = model.devices.filter((x) => settingsClass(x));
  root.appendChild(el(d, 'p', { class: 'help' }, ['What each device states, per category. Nothing is defaulted: a setting nobody states stays "not stated" (and is listed so in the device configuration export). Choose a cell to see what is missing.']));
  if (!devs.length) {
    root.appendChild(el(d, 'p', { class: 'help', 'data-cov-empty': '' }, ['No device in this model has a Configuration (switches, routers, firewalls, access points and security appliances have one).']));
    return root;
  }
  const cats: CategoryId[] = [];
  const rows = devs.map((dv) => {
    const sd = { ...dv, interfaces: deviceInterfaces(dv) } as never;
    const cv = coverage(model, sd);
    for (const c of cv) if (cats.indexOf(c.category) < 0) cats.push(c.category);
    return { dev: dv, cv, nothing: groupsFilteringNothing(dv) };
  });
  const order = CATEGORIES.filter((c) => cats.indexOf(c.id) >= 0);
  const detail = el(d, 'div', { class: 'cov-detail', 'data-cov-detail': '', role: 'status' });
  const head = el(d, 'tr', {}, [el(d, 'th', { scope: 'col' }, ['Device']), ...order.map((c) => el(d, 'th', { scope: 'col' }, [c.label])), el(d, 'th', { scope: 'col' }, ['Filter groups'])]);
  const body = el(d, 'tbody', {});
  for (const r of rows) {
    const name = el(d, 'button', { type: 'button', class: 'link', 'data-cov-device': r.dev.id }, [r.dev.id]);
    name.addEventListener('click', () => host.select(r.dev.id));
    const tr = el(d, 'tr', { 'data-cov-row': r.dev.id }, [el(d, 'th', { scope: 'row' }, [name, el(d, 'span', { class: 'cov-type', 'data-cov-type': r.dev.type }, [deviceTypeLabel(r.dev.type) || r.dev.type])])]);
    for (const c of order) {
      const x = r.cv.find((y) => y.category === c.id);
      if (!x) { tr.appendChild(el(d, 'td', { class: 'cov-na', 'data-cov-state': 'na' }, ['—'])); continue; }
      const b = el(d, 'button', { type: 'button', class: `cov-cell cov-${x.state}`, 'data-cov-cell': `${r.dev.id}|${c.id}`, 'aria-label': `${r.dev.id}, ${c.label}: ${x.stated} of ${x.of} stated, ${WORD[x.state]}` }, [`${x.stated}/${x.of}`, el(d, 'span', { class: 'cov-word' }, [` ${x.state === 'stated' ? 'all' : x.state === 'partly' ? 'some' : 'none'}`])]);
      b.addEventListener('click', () => {
        detail.textContent = '';
        detail.appendChild(el(d, 'strong', {}, [`${r.dev.id} · ${c.label}: `]));
        detail.appendChild(document_text(d, x.missing.length ? `not stated: ${x.missing.join(', ')}` : 'everything in this category is stated.'));
      });
      tr.appendChild(el(d, 'td', { 'data-cov-state': x.state }, [b]));
    }
    tr.appendChild(el(d, 'td', { 'data-cov-nothing': String(r.nothing.length) }, [r.nothing.length ? `${r.nothing.length} filter nothing: ${r.nothing.map((n) => n.group.name).join(', ')}` : 'none']));
    body.appendChild(tr);
  }
  root.appendChild(el(d, 'div', { class: 'cov-scroll' }, [el(d, 'table', { class: 'data-table cov-table' }, [el(d, 'thead', {}, [head]), body])]));
  root.appendChild(detail);
  return root;
}

const document_text = (d: Document, t: string): Node => d.createTextNode(t);
