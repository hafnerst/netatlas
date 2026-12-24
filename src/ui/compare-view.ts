/**
 * Compare…: two devices' effective settings side by side (model/settings-catalog.ts `effectiveSettings`, the same values the
 * export writes), each with where it comes from. By default only the differences are listed: a setting one device states and
 * the other does not, two different values, or one that applies to only one of the two device classes. Nothing is defaulted, so
 * "not stated" is shown as a state of its own. Model text reaches the page as text nodes only.
 */
import { CATEGORIES, SETTINGS, SettingDef, settingOf, effectiveSettings, originText, settingsClass, sameValue, valueText } from '../model/settings-catalog';
import type { Model } from '../model/types';
import { deviceInterfaces } from '../model/types';
import { el } from './dom';

export interface CompareHost {
  doc: Document;
  model(): Model | null;
}

export interface CompareState {
  a: string;
  b: string;
  same: boolean;
}

export type CompareStatus = 'differs' | 'only-a' | 'only-b' | 'same' | 'neither' | 'not-applicable';

export interface CompareRow {
  def: SettingDef;
  status: CompareStatus;
  a: string;
  b: string;
  aFrom: string;
  bFrom: string;
}

/** The rows of a comparison, in catalog order (custom settings after it): pure, so a test reads them without a page. */
export function compareDevices(model: Model, aId: string, bId: string): CompareRow[] {
  const dev = (id: string) => {
    const dv = model.index.devices.get(id);
    return dv ? ({ ...dv, interfaces: deviceInterfaces(dv) } as never) : undefined;
  };
  const A = dev(aId);
  const B = dev(bId);
  if (!A || !B) return [];
  const ca = settingsClass(model.index.devices.get(aId) as never);
  const cb = settingsClass(model.index.devices.get(bId) as never);
  const ea = effectiveSettings(model, A);
  const eb = effectiveSettings(model, B);
  const custom = model.customSettings.map((c) => settingOf(`custom.${c.id}`, model.customSettings)).filter((x): x is SettingDef => !!x && x.scope !== 'interface');
  const defs: SettingDef[] = SETTINGS.concat(custom).filter((s) => !s.home && s.scope !== 'interface' && ((ca && s.applies.indexOf(ca) >= 0) || (cb && s.applies.indexOf(cb) >= 0)));
  return defs.map((def) => {
    const okA = !!ca && def.applies.indexOf(ca) >= 0;
    const okB = !!cb && def.applies.indexOf(cb) >= 0;
    const x = ea.get(def.id);
    const y = eb.get(def.id);
    const status: CompareStatus = !okA || !okB ? 'not-applicable' : x && y ? (sameValue(x.value, y.value) ? 'same' : 'differs') : x ? 'only-a' : y ? 'only-b' : 'neither';
    return {
      def,
      status,
      a: !okA ? 'does not apply' : x ? valueText(x.value) : 'not stated',
      b: !okB ? 'does not apply' : y ? valueText(y.value) : 'not stated',
      aFrom: x ? originText(x.origin) : '',
      bFrom: y ? originText(y.origin) : '',
    };
  });
}

/** A row's result in words, naming the device (R2-13: "only edge1", not "only in the first"). */
export function compareWord(r: CompareRow, a: string, b: string): string {
  switch (r.status) {
    case 'only-a': return `only ${a}`;
    case 'only-b': return `only ${b}`;
    case 'not-applicable': return r.a === 'does not apply' ? (r.b === 'does not apply' ? 'applies to neither' : `applies to ${b} only`) : `applies to ${a} only`;
    case 'neither': return 'not stated in either';
    default: return r.status;
  }
}

export function renderCompare(host: CompareHost, state?: Partial<CompareState>): HTMLElement {
  const d = host.doc;
  const root = el(d, 'div', { class: 'cmp', 'data-cmp': '' });
  const model = host.model();
  if (!model) return el(d, 'p', { class: 'help' }, ['Open or create a model first.']);
  const devs = model.devices.filter((x) => settingsClass(x));
  if (devs.length < 2) return el(d, 'p', { class: 'help', 'data-cmp-empty': '' }, ['Compare needs two devices with a Configuration (switches, routers, firewalls, access points or security appliances).']);
  const st: CompareState = { a: devs[0].id, b: devs[1].id, same: false, ...state };
  const mk = (which: 'a' | 'b', label: string): HTMLSelectElement => {
    const s = el(d, 'select', { 'aria-label': label, 'data-cmp-pick': which }, devs.map((x) => el(d, 'option', { value: x.id }, [x.label && x.label !== x.id ? `${x.id} (${x.label})` : x.id]))) as HTMLSelectElement;
    s.value = st[which];
    return s;
  };
  const sa = mk('a', 'First device');
  const sb = mk('b', 'Second device');
  const same = el(d, 'input', { type: 'checkbox', id: 'cmp-same' }) as HTMLInputElement;
  same.checked = st.same;
  const out = el(d, 'div', { class: 'cmp-out' });
  const draw = (): void => {
    st.a = sa.value;
    st.b = sb.value;
    st.same = same.checked;
    out.textContent = '';
    if (st.a === st.b) { out.appendChild(el(d, 'p', { class: 'help', 'data-cmp-note': '' }, ['Choose two different devices.'])); return; }
    const rows = compareDevices(model, st.a, st.b);
    const diff = rows.filter((r) => r.status === 'differs' || r.status === 'only-a' || r.status === 'only-b' || r.status === 'not-applicable');
    const alike = rows.filter((r) => r.status === 'same').length;
    const neither = rows.filter((r) => r.status === 'neither').length;
    out.appendChild(el(d, 'p', { role: 'status', 'data-cmp-sum': '' }, [`${diff.length} setting${diff.length === 1 ? '' : 's'} differ, ${alike} are the same, ${neither} are stated in neither.`]));
    const shown = st.same ? rows.filter((r) => r.status !== 'neither') : diff;
    if (!shown.length) { out.appendChild(el(d, 'p', { class: 'help' }, ['No difference.'])); return; }
    const tb = el(d, 'tbody', {});
    let cat = '';
    for (const r of shown) {
      if (r.def.category !== cat) {
        cat = r.def.category;
        const c = CATEGORIES.find((x) => x.id === cat);
        tb.appendChild(el(d, 'tr', { class: 'cmp-cat' }, [el(d, 'th', { colspan: '4', scope: 'colgroup' }, [c ? c.label : cat])]));
      }
      const cell = (text: string, from: string): HTMLElement => el(d, 'td', {}, [el(d, 'span', { class: r.status === 'not-applicable' ? 'help' : '' }, [text]), from ? el(d, 'div', { class: 'help small' }, [from]) : null]);
      tb.appendChild(el(d, 'tr', { 'data-cmp-row': r.def.id, 'data-cmp-status': r.status }, [el(d, 'th', { scope: 'row', title: r.def.meaning }, [r.def.label, el(d, 'div', { class: 'help small' }, [r.def.id])]), cell(r.a, r.aFrom), cell(r.b, r.bFrom), el(d, 'td', {}, [compareWord(r, st.a, st.b)])]));
    }
    out.appendChild(el(d, 'div', { class: 'cov-scroll' }, [el(d, 'table', { class: 'data-table cmp-table' }, [el(d, 'thead', {}, [el(d, 'tr', {}, [el(d, 'th', { scope: 'col' }, ['Setting']), el(d, 'th', { scope: 'col' }, [st.a]), el(d, 'th', { scope: 'col' }, [st.b]), el(d, 'th', { scope: 'col' }, ['Result'])])]), tb])]));
  };
  for (const x of [sa, sb, same]) x.addEventListener('change', draw);
  root.append(el(d, 'div', { class: 'cmp-pick' }, [el(d, 'label', {}, ['Compare ', sa]), el(d, 'label', {}, [' with ', sb]), el(d, 'label', { class: 'check' }, [same, ' also list the same'])]), out);
  draw();
  return root;
}
