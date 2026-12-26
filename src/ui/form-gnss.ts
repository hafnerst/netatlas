/**
 * The Edit form's parts of satellite time and position (see ui/form-kit.ts): what a GNSS receiver receives, a GNSS
 * antenna, what a port carries of time and position, and the references of a PTP or NTP clock. The words and choices come
 * from model/gnss.ts; what a clock or a consumer makes of its sources is asked of analysis/reference.ts, never decided here.
 */
import { positionState, receiverState, referenceState, referencesOf } from '../analysis/reference';
import { ANTENNA_POWER, ANTENNA_TYPES, ANTI_JAM, Choice, GNSS_BANDS, GNSS_CONSTELLATIONS, GNSS_MODES, REFERENCE_KINDS, SECURE_MODES, SECURE_SIGNALS, SIGNAL_ROLES, STRATUM_LOST, classAfterLoss, hasGnssReceiver, isGnssAntenna, signalRoleLabel } from '../model/gnss';
import { SvcDef, serviceDef } from '../model/service-registry';
import type { CategorySpec, FormKit, FormModule, PartBuilder } from './form-kit';
import { plural } from './plural';
import { supportNote } from './support-note';
import { secretField } from './vpn-card';

type Path = Array<string | number>;
const J = (p: Path): string => JSON.stringify(p);
const pairs = (l: ReadonlyArray<Choice>): Array<[string, string]> => l.map((x) => [x.id, x.label]);
/** A choice's name without its explanation: "Timing (a fixed antenna)" is "Timing". */
const short = (l: ReadonlyArray<Choice>, id: string): string => (l.find((x) => x.id === id) || { label: id }).label.split(' (')[0];
const said = (l: string[]): string => l.filter((x) => x !== '').join(' · ');

/** A decimal number, written as one (`data-t="num"`, ModelDoc.setDecimal). */
function numField(kit: FormKit, p: Path, label: string, order: string, help: string, placeholder: string): HTMLElement {
  const f = kit.textField(p, label, order, help, placeholder);
  const i = f.querySelector('input') as HTMLInputElement;
  i.setAttribute('data-t', 'num');
  i.setAttribute('inputmode', 'text');
  return f;
}

/** The button that takes a whole block away (its fields would leave one that says nothing). */
function clearButton(kit: FormKit, p: Path, text: string): HTMLElement | null {
  return kit.doc.get(p) ? kit.e('div', { class: 'field' }, [kit.e('button', { type: 'button', class: 'mini danger', 'data-act': 'del-item', 'data-p': J(p) }, [text])]) : null;
}

/** Devices as links that select them. */
function links(kit: FormKit, ids: readonly string[]): Array<Node | string> {
  const out: Array<Node | string> = [];
  for (const id of ids) out.push(...(out.length ? [', '] : []), kit.e('button', { type: 'button', class: 'ref', 'data-goto': 'device:' + id }, [id]));
  return out;
}

/** What the analysis says, and below it what it only takes as stated. */
function verdict(kit: FormKit, text: string, stated: readonly string[], good: boolean): Array<Node | string> {
  return [kit.e('span', good ? {} : { class: 'warn-text' }, [text]), ...stated.map((x) => kit.e('div', { class: 'muted small' }, [`As stated: ${x}`]))];
}

// ------------------------------------------------------------------ the receiver

/** The clocks and the position consumers that take what a receiver gives, by id. */
function usersOf(kit: FormKit): { time: string[]; position: string[] } {
  const model = kit.doc.result.model;
  if (!model) return { time: [], position: [] };
  const ids = model.devices.map((d) => d.id).sort();
  return {
    time: ids.filter((id) => (['ptp', 'ntp'] as const).some((s) => referencesOf(model, id, s).length > 0 && (referenceState(model, id, s) || { inputs: [] }).inputs.some((x) => x.receiver === kit.id))),
    position: ids.filter((id) => (positionState(model, id) || { inputs: [] }).inputs.some((x) => x.receiver === kit.id)),
  };
}

/** A receiver's signal now, and whom it serves; none while the model can't be read. */
function receptionFields(kit: FormKit): HTMLElement[] {
  const model = kit.doc.result.model;
  if (!model || !kit.device) return [];
  const st = receiverState(model, kit.id);
  const users = usersOf(kit);
  return [
    kit.derivedField('Signal', 'gnss-signal', verdict(kit, st.text, st.stated, st.locked), 'Followed over its RF port and the cable to the antenna and its power.'),
    ...(users.time.length ? [kit.derivedField('Gives time to', 'gnss-time', links(kit, users.time), 'The clocks that name it as a reference.')] : []),
    ...(users.position.length ? [kit.derivedField('Gives position to', 'gnss-position', links(kit, users.position), 'By a navigation port or an NMEA relation.')] : []),
  ];
}

/** The military signal: configuration only. No text of it is shown but the choices; the key is "set" or "not set". */
function secureGroup(kit: FormKit, p: Path): HTMLElement {
  const o = 'gnssSecure';
  const t = (k: string): string => kit.doc.text(p.concat(k)) || '';
  const written = !!kit.doc.get(p);
  const known = (l: ReadonlyArray<Choice>, id: string): string => (l.some((x) => x.id === id) ? short(l, id) : '');
  const kids: Array<HTMLElement | null> = [
    ...kit.issues(p, true),
    kit.e('p', { class: 'muted small' }, ['Configuration only: no signal and no cryptography is simulated, and nothing of it is verified.']),
    kit.field(written ? 'Mode *' : 'Mode', kit.labelledSelect(p.concat('mode'), o, pairs(SECURE_MODES), 'Not stated'), p.concat('mode'), 'The security module of the receiver.'),
    kit.field('Signal', kit.labelledSelect(p.concat('signal'), o, pairs(SECURE_SIGNALS), 'Not stated'), p.concat('signal'), 'SAASM receives P(Y), an M-code receiver M.'),
    secretField({ d: kit.d, text: (x) => kit.doc.text(x) || '', field: kit.field }, p.concat('key'), o, { key: 'key', label: 'Key', help: 'A reference to the key, never the key itself.', placeholder: 'vault:gnss/receiver#key' }),
    kit.textField(p.concat('key_expires'), 'Key expires', o, 'YYYY-MM-DD; compared with the model’s date (Edit model settings).', '2027-03-31'),
    kit.field('Resists jamming by', kit.labelledSelect(p.concat('anti_jam'), o, pairs(ANTI_JAM), 'Not stated'), p.concat('anti_jam'), 'With a CRPA antenna, a jamming fault leaves it its signal, as stated.'),
    kit.field('Rejects spoofing', kit.select(p.concat('anti_spoof'), 'yesno', o, ['true', 'false'], 'Not stated'), p.concat('anti_spoof'), 'As stated: a spoofing fault then leaves its time and position true.'),
    clearButton(kit, p, 'Remove the military signal'),
  ];
  return kit.group('Military signal', kids, 'gnss-secure', written ? said([known(SECURE_MODES, t('mode')) || 'mode missing', t('key') ? 'key set' : 'no key']) : 'none: civil signals only');
}

const gnss: PartBuilder = (kit, part): CategorySpec => {
  const def = serviceDef('gnss') as SvcDef;
  const p = kit.base.concat('services', 'gnss');
  const o = 'gnss';
  const { doc } = kit;
  const mode = doc.text(p.concat('mode')) || '';
  const survey = doc.get(p.concat('survey_in')) !== undefined;
  const fixed = doc.get(p.concat('position')) !== undefined;
  const systems = kit.texts(p.concat('constellations'));
  const kids: Array<HTMLElement | null> = [
    supportNote(kit.d, def.support, def.label),
    ...kit.issues(p, true),
    kit.field('Mode', kit.labelledSelect(p.concat('mode'), o, pairs(GNSS_MODES), 'Not stated'), p.concat('mode'), 'Timing assumes that the antenna never moves; Position is for vehicles.'),
    kit.chipsField(p.concat('constellations'), 'Satellite systems', GNSS_CONSTELLATIONS.map((x) => x.id), 'What it receives; sbas is an augmentation.', 'Add a system'),
    kit.chipsField(p.concat('bands'), 'Bands', GNSS_BANDS.slice(), 'The frequency bands it receives.', 'Add a band'),
  ];
  // (a place it is given or finds itself: one of the two, and only a timing receiver has either)
  if (survey || (mode === 'timing' && !fixed)) kids.push(kit.textField(p.concat('survey_in'), 'Survey-in', o, 'How long it averages its place, e.g. 2h; empty to give a fixed position.', '2h'));
  if (fixed || (mode === 'timing' && !survey)) {
    const pp = p.concat('position');
    const star = fixed ? ' *' : '';
    kids.push(
      kit.group('Fixed position', [
        ...kit.issues(pp, true),
        numField(kit, pp.concat('lat'), 'Latitude' + star, 'gnssPosition', 'Degrees, north is positive.', '52.5'),
        numField(kit, pp.concat('lon'), 'Longitude' + star, 'gnssPosition', 'Degrees, east is positive.', '13.4'),
        numField(kit, pp.concat('height_m'), 'Height (m)', 'gnssPosition', 'Metres above the ellipsoid; optional.', '80'),
        clearButton(kit, pp, 'Remove the position'),
      ], 'gnss-place', fixed ? said([doc.text(pp.concat('lat')) || '', doc.text(pp.concat('lon')) || '']) || 'incomplete' : 'not given'),
    );
  }
  kids.push(kit.textField(p.concat('rollover'), 'Week rollover', o, 'When its week counter rolls over, as its maker states it (YYYY-MM-DD).', '2038-11-20'));
  kids.push(secureGroup(kit, p.concat('secure')), ...receptionFields(kit));
  const written = !!doc.get(p);
  return {
    key: part.key, title: part.title, kids,
    summary: said([mode ? short(GNSS_MODES, mode) : '', systems.length ? systems.slice(0, 3).map((x) => short(GNSS_CONSTELLATIONS, x)).join(', ') + (systems.length > 3 ? ` +${systems.length - 3}` : '') : '', doc.get(p.concat('secure')) ? 'military signal' : '']) || 'nothing stated',
    info: def.help,
    ...(written ? { toggle: kit.serviceSwitch('gnss', def.label) } : {}),
  };
};

// ------------------------------------------------------------------ the antenna

const antenna: PartBuilder = (kit, part): CategorySpec => {
  const p = kit.base.concat('antenna');
  const o = 'antenna';
  const { doc } = kit;
  const t = (k: string): string => doc.text(p.concat(k)) || '';
  const amplifier = t('lna') === 'true';
  const model = doc.result.model;
  const users = model && kit.device ? model.devices.filter((d) => hasGnssReceiver(d) && receiverState(model, d.id).antennas.indexOf(kit.id) >= 0).map((d) => d.id).sort() : null;
  return {
    key: part.key, title: part.title,
    kids: [
      ...kit.issues(p, true),
      kit.field('Antenna type', kit.labelledSelect(p.concat('type'), o, pairs(ANTENNA_TYPES), 'Not stated'), p.concat('type'), 'A CRPA steers its reception away from a jammer.'),
      kit.chipsField(p.concat('bands'), 'Bands', GNSS_BANDS.slice(), 'The frequency bands it is made for.', 'Add a band'),
      numField(kit, p.concat('gain_db'), 'Gain (dB)', o, 'For the documentation: no signal level is computed.', '40'),
      kit.field('Amplifier (LNA)', kit.select(p.concat('lna'), 'yesno', o, ['true', 'false'], 'Not stated'), p.concat('lna'), 'Built into the antenna: it needs power.'),
      amplifier || t('powered_by') ? kit.field('Powered by', kit.labelledSelect(p.concat('powered_by'), o, pairs(ANTENNA_POWER), 'Its own power line (not stated)'), p.concat('powered_by'), 'Its own line is an interconnect of class Power to one of its ports.') : null,
      users ? kit.derivedField('Feeds', 'antenna-feeds', users.length ? links(kit, users) : [kit.e('span', { class: 'warn-text' }, ['no receiver gets a signal from it'])], 'The receivers its signal reaches.') : null,
    ],
    summary: said([t('type') ? short(ANTENNA_TYPES, t('type')) : '', amplifier ? `amplifier, ${t('powered_by') === 'rf' ? 'powered over its RF cable' : 'its own power line'}` : '']) || 'nothing stated',
    info: 'A GNSS antenna: its RF port joins a receiver’s by an interconnect of class Signal, with its splitters and amplifiers as cable parts.',
  };
};

// ------------------------------------------------------------------ ports and position consumers

/** What an opaque port carries of time and position. */
export function signalRoleField(kit: FormKit, port: Path): HTMLElement {
  const p = port.concat('signal_role');
  return kit.field('Carries', kit.labelledSelect(p, 'interface', SIGNAL_ROLES.map((x) => [x.id, x.label]), 'Not stated'), p, 'Only for time and position: an antenna, a pulse, a time or navigation line.');
}

/** A device that takes its position from another one, or that has a receiver built in, says so above its ports. */
const ifaces: PartBuilder = (kit, _part, base) => {
  const c = base();
  const model = kit.doc.result.model;
  if (!c || !model || !kit.device) return c;
  const own = kit.form.parts.some((x) => x.key === 'gnss');
  const pos = positionState(model, kit.id);
  const add = [
    ...(!own && !isGnssAntenna(kit.device) && hasGnssReceiver(kit.device) ? receptionFields(kit) : []),
    ...(pos ? [kit.derivedField('Position', 'position', verdict(kit, pos.text, pos.stated, pos.fix), 'From a navigation port or an NMEA relation; the first usable one.')] : []),
  ];
  return add.length ? { ...c, kids: [...add, ...c.kids] } : c;
};

// ------------------------------------------------------------------ the references of a clock

/** Has a clock of this service references: a PTP clock that can be a source, an NTP server with a stratum of its own? What is written always shows. */
function takesReferences(kit: FormKit, p: Path, service: string): boolean {
  const t = (k: string): string => kit.doc.text(p.concat(k)) || '';
  if (['reference', 'oscillator', 'holdover'].some((k) => kit.doc.get(p.concat(k)) !== undefined)) return true;
  if (service === 'ntp') return kit.doc.get(p.concat('upstreams')) === undefined;
  return t('clock') === 'boundary' || (t('clock') === 'ordinary' && t('role') === 'source_capable');
}

/** One reference, folded to its line: its kind and, where it needs one, its port, those that carry it first. */
function referenceItem(kit: FormKit, lp: Path, k: number, n: number, service: string): HTMLElement {
  const p = lp.concat(k);
  const { doc } = kit;
  const kind = doc.text(p.concat('kind')) || '';
  const via = doc.text(p.concat('via')) || '';
  const def = REFERENCE_KINDS.find((x) => x.id === kind);
  const title = said([`Reference ${k + 1}`, def ? short([def], kind) : kind || 'kind not chosen', via]);
  const button = (act: string, sign: string, what: string, off: boolean): HTMLElement => kit.e('button', { type: 'button', class: act === 'del-item' ? 'mini danger' : 'mini', 'data-act': act, 'data-p': J(p), title: what, 'aria-label': `${what}: reference ${k + 1}`, ...(off ? { disabled: '' } : {}) }, [sign]);
  // the ports that carry this kind first, then the others with what they carry (a wrong one is a finding, not hidden)
  const ports = doc.interfaceEntries(kit.index).filter((e) => !!e.id && doc.text(e.path.concat('stack')) === 'opaque').map((e) => ({ id: e.id as string, role: doc.text(e.path.concat('signal_role')) || '' }));
  const fits = (role: string): boolean => (SIGNAL_ROLES.find((x) => x.id === role) || { reference: undefined }).reference === kind;
  const offered = ports.filter((x) => fits(x.role)).concat(ports.filter((x) => !fits(x.role)));
  const needsPort = !!def && def.via !== 'never';
  const kinds = REFERENCE_KINDS.filter((x) => x.id !== 'ptp' || service === 'ntp' || kind === 'ptp');
  const card = kit.e('details', { class: 'card svc-item', 'data-card': J(p) }, [
    kit.e('summary', {}, [
      kit.e('span', { class: 'card-title' }, [title]),
      ...(n > 1 ? [button('move-up', '↑', 'Prefer it', k === 0), button('move-down', '↓', 'Prefer it less', k === n - 1)] : []),
      button('del-item', '×', 'Delete', false),
    ]),
    ...kit.issues(p, true),
    kit.field('Kind *', kit.labelledSelect(p.concat('kind'), 'clockReference', kinds.map((x) => [x.id, x.label]), 'Select'), p.concat('kind'), 'What gives it its time.'),
    needsPort || via
      ? kit.field(def && def.via === 'required' ? 'Port *' : 'Port', kit.labelledSelect(p.concat('via'), 'clockReference', offered.map((x) => [x.id, x.role ? `${x.id} · ${signalRoleLabel(x.role)}` : x.id]), kind === 'gnss' ? 'its built-in receiver' : 'Select a port'), p.concat('via'), ports.length ? 'Its own opaque port the reference comes in at.' : 'It has no opaque port yet: add one under its ports.')
      : null,
  ]);
  if (kit.isOpen(J(p)) || doc.issuesAt(p).some((x) => x.severity === 'error')) card.setAttribute('open', '');
  return card;
}

/** What happens to the clock when it loses its references: from its class or stratum and its holdover. */
function lossText(service: string, level: number, holdover: string): string {
  const after = service === 'ptp' ? `clock class ${classAfterLoss(level, false)}` : `stratum ${STRATUM_LOST}, unsynchronized`;
  return holdover ? `When it is lost: ${service === 'ptp' ? `clock class ${classAfterLoss(level, true)}` : `still stratum ${level}`} for ${holdover}, then ${after}.` : `When it is lost: ${after} at once (no holdover is stated).`;
}

/**
 * The clock reference of a PTP or NTP service: its references in order of preference, what keeps its time without them
 * (`own`: the fields of `CLOCK_KEYS`), and what the analysis makes of it. Null for a clock that can have none.
 */
export function referenceGroup(kit: FormKit, p: Path, service: string, own: HTMLElement[]): HTMLElement | null {
  if (!takesReferences(kit, p, service)) return null;
  const { doc } = kit;
  const lp = p.concat('reference');
  const l = doc.get(lp);
  const n = l && l.kind === 'seq' ? l.items.length : 0;
  const model = doc.result.model;
  const st = n && model && kit.device && (service === 'ptp' || service === 'ntp') ? referenceState(model, kit.id, service) : null;
  const holdover = doc.text(p.concat('holdover')) || '';
  const level = st ? (service === 'ptp' ? st.clockClass : st.stratum) : undefined;
  const kids: Array<HTMLElement | null> = [...kit.issues(lp, true)];
  for (let k = 0; k < n; k++) kids.push(referenceItem(kit, lp, k, n, service));
  kids.push(
    kit.e('div', { class: 'field' }, [kit.e('button', { type: 'button', class: 'mini', 'data-act': 'add-svc-item', 'data-p': J(lp), 'data-what': 'reference' }, ['+ Add reference'])]),
    ...own,
    st ? kit.derivedField('State', `clock-${service}`, verdict(kit, st.text, st.stated, st.mode === 'locked' || st.mode === 'free_running').concat(st.mode === 'locked' && level !== undefined ? [kit.e('div', { class: 'muted small' }, [lossText(service, level, holdover)])] : []), 'With everything of the model on.') : null,
  );
  const first = n ? short(REFERENCE_KINDS, doc.text(lp.concat(0, 'kind')) || '') || 'kind not chosen' : '';
  return kit.group('Clock reference', kids, `clock-ref-${service}`, n ? said([n > 1 ? `${plural(n, 'reference')}, first ${first}` : first, holdover ? `holdover ${holdover}` : '']) : 'none stated');
}

/** The parameters of a clock service that stand in its reference group. */
export const CLOCK_KEYS: readonly string[] = ['oscillator', 'holdover'];

export const GNSS_FORM: FormModule = {
  parts: { gnss, antenna, ifaces },
  portKind: (kit, port) => {
    const role = port.kind === 'interface' && kit.doc.text(port.path.concat('stack')) === 'opaque' ? kit.doc.text(port.path.concat('signal_role')) : '';
    return role ? `Opaque port · ${signalRoleLabel(role)}` : null;
  },
};
