/**
 * Consistency checks of a cable's passive parts (`parts:` of a link or an
 * interconnect, model/cable-parts.ts). Warnings only, read from free text where it
 * is recognisable: where the text says nothing the check is silent.
 */
import { CablePart, Interconnect, Link, Model } from '../model/types';
import { Channel, channelStretches, channels, converterSides, fibreKind, linkBaseSpeed, partName, partsOf, partsSpeedLimit } from '../model/cable-parts';
import { CheckDef } from './checks';

type Cable = { kind: 'link'; c: Link } | { kind: 'interconnect'; c: Interconnect };

/** Every cable with parts, links first, in model order. */
function cables(model: Model): Cable[] {
  const out: Cable[] = [];
  for (const l of model.links) if (partsOf(l).length) out.push({ kind: 'link', c: l });
  for (const ic of model.interconnects) if (partsOf(ic).length || ic.split) out.push({ kind: 'interconnect', c: ic });
  return out;
}

/**
 * The ways through a cable, each with the field of every part: a link's parts, an interconnect's trunk and a leg
 * (channels()). The trunk is in every channel: a finding on a trunk part is made once (on the first), and one on a
 * leg's part with its own.
 */
function ways(x: Cable): Channel[] {
  if (x.kind === 'link') {
    const parts = partsOf(x.c);
    return [{ leg: -1, end: '', parts, trunk: parts.length, fields: parts.map((_, i) => `parts.${i}`) }];
  }
  return channels(x.c);
}

/** a part named by its label, with its text after it ("mc-a (RJ45 / FO MM)"); by its text alone without one */
const named = (p: CablePart): string => (p.label ? `${p.label} (${p.text})` : p.text);
const refOf = (x: Cable): string => `${x.kind}:${x.c.id}`;
const nameOf = (x: Cable): string => `${x.kind} ${x.c.id}`;
const kindWord = (k: 'mm' | 'sm'): string => (k === 'mm' ? 'multimode' : 'single-mode');
const baseMedium = (x: Cable): string => (x.kind === 'link' ? x.c.medium : 'unspecified');

export const PART_CHECKS: CheckDef[] = [
  {
    id: 'part-fibre-mismatch',
    severity: 'warning',
    title: 'Multimode and single-mode fibre meet at a converter',
    reads: 'parts: converter text (the side before and after "/"), segment text',
    run(model, emit) {
      for (const x of cables(model)) {
        for (const w of ways(x)) {
          const parts = w.parts;
          const trunk = w.trunk;
          const st = channelStretches(w, baseMedium(x));
          // a converter is the boundary between the stretch that ends at it and the one that starts after it
          parts.forEach((p: CablePart, i) => {
            if (p.kind !== 'converter') return;
            const sides = converterSides(p.text);
            const before = st.find((s) => s.to === i);
            const after = st.find((s) => s.from === i + 1);
            if (w.leg > 0 && i < trunk) return;
            if (!sides || !before || !after) return;
            const pairs: Array<[string, string, string]> = [
              [sides.a, before.medium, 'before'],
              [sides.b, after.medium, 'after'],
            ];
            for (const [side, medium, where] of pairs) {
              const want = fibreKind(side);
              const have = fibreKind(medium);
              if (want && have && want !== have)
                emit({ message: `${nameOf(x)}: converter ${named(p)} is ${kindWord(want)} on that side, the segment ${where} it is ${kindWord(have)} (${medium})`, refs: [refOf(x)], at: { ref: refOf(x), field: w.fields[i] } });
            }
          });
        }
      }
    },
  },
  {
    id: 'part-converters-adjacent',
    severity: 'warning',
    title: 'Two converters with no cable segment between them',
    reads: 'parts: converter, segment',
    run(model, emit) {
      for (const x of cables(model)) {
        for (const w of ways(x)) {
          const parts = w.parts;
          const trunk = w.trunk;
          let prev = -1;
          parts.forEach((p: CablePart, i) => {
            if (p.kind === 'segment') prev = -1;
            if (p.kind !== 'converter') return;
            if (prev >= 0 && !(w.leg > 0 && i < trunk)) emit({ message: `${nameOf(x)}: converters ${partName(parts[prev])} and ${partName(p)} have no cable segment between them`, refs: [refOf(x)], at: { ref: refOf(x), field: w.fields[i] } });
            prev = i;
          });
        }
      }
    },
  },
  {
    id: 'part-speed-limit',
    severity: 'warning',
    title: 'A converter or adapter slower than the cable',
    reads: 'parts: converter / adapter speed; links: speed, a/b speed',
    run(model, emit) {
      for (const l of model.links) {
        const lim = partsSpeedLimit(partsOf(l));
        const own = linkBaseSpeed(l);
        if (!lim || !own || lim.bps >= own.bps) continue;
        const i = partsOf(l).indexOf(lim.part);
        emit({ message: `link ${l.id}: limited to ${lim.part.speed} by ${partName(lim.part)} (the cable is ${own.text})`, refs: ['link:' + l.id], at: { ref: 'link:' + l.id, field: `parts.${i}.speed` } });
      }
    },
  },
];
