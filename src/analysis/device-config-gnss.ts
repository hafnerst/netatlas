/**
 * Time and position in a device's configuration export (docs/DEVICE-CONFIG.md "Time and position"): what a GNSS
 * receiver is set to receive (`services.gnss`), and the ports that carry a timing or navigation signal
 * (`signal_ports`), which a clock's `reference` names with `via`.
 *
 * The military signal is configuration as stated. Its key is written only as the model's reference, never as a value,
 * and nothing here says that the key, or the resistance to jamming and spoofing, was verified.
 */
import { GNSS_BANDS, GNSS_CONSTELLATIONS } from '../model/gnss';
import { attachmentOf } from '../model/interconnect';
import { compareNames } from '../model/order';
import { isSecretRef } from '../model/secret-ref';
import type { Device, GnssSecure, Model } from '../model/types';
import type { DcFinding, DcObj, DcValue } from './device-config';
import { durationText, unsafeText } from './device-config-relations';

type Entries = Array<[string, DcValue | undefined]>;
const o = (e: Entries): DcObj => ({ entries: e.filter((x): x is [string, DcValue] => x[1] !== undefined) });

/** A set of known words in the order of their list (the order written says nothing); undefined when none is stated. */
const inOrder = (words: readonly string[], known: readonly string[]): string[] | undefined => (words.length ? known.filter((w) => words.indexOf(w) >= 0) : undefined);

function secureBlock(s: GnssSecure): DcObj {
  return o([
    ['mode', s.mode],
    ['signal', s.signal],
    // (validation keeps no key written as text; checked again here, so the export never writes one)
    ['key', s.key !== undefined && isSecretRef(s.key) ? s.key : undefined],
    ['key_expires', s.keyExpires],
    ['anti_jam', s.antiJam],
    ['anti_spoof', s.antiSpoof],
  ]);
}

/** `services.gnss` as stated. A military signal without its key has it in `not_stated`; the block's other fields are optional. */
export function gnssConfig(dev: Device, notRep: DcFinding[]): DcObj | undefined {
  const g = dev.gnss;
  if (!g) return undefined;
  if (g.rollover !== undefined) notRep.push({ what: 'services.gnss.rollover', why: 'when its week counter rolls over is a property of the receiver’s firmware, not a setting' });
  const p = g.position;
  return o([
    ['constellations', inOrder(g.constellations, GNSS_CONSTELLATIONS.map((c) => c.id))],
    ['bands', inOrder(g.bands, GNSS_BANDS)],
    ['mode', g.mode],
    ['survey_in', g.surveyIn === undefined ? undefined : durationText(g.surveyIn)],
    ['position', p && o([['lat', p.lat], ['lon', p.lon], ['height_m', p.heightM]])],
    ['secure', g.secure && secureBlock(g.secure)],
    ['not_stated', g.secure && (g.secure.key === undefined || !isSecretRef(g.secure.key)) ? ['secure.key'] : undefined],
  ]);
}

/** The ports with a `signal_role`, and which way the signal goes where the cable says so (`data` of its end there). */
export function signalPorts(model: Model, dev: Device, notRep: DcFinding[]): DcObj[] {
  return dev.opaquePorts
    .filter((p) => p.signalRole !== undefined)
    .sort((a, b) => compareNames(a.id, b.id))
    .map((p) => {
      const at = attachmentOf(model.index, `${dev.id}:${p.id}`);
      const bad = p.description ? unsafeText(p.description) : '';
      if (bad) notRep.push({ what: `signal_ports.${p.id}.description`, why: bad });
      return o([
        ['id', p.id],
        ['signal_role', p.signalRole],
        ['data', at && at.a.data !== 'both' ? at.a.data : undefined],
        ['description', bad || !p.description ? undefined : p.description],
      ]);
    });
}
