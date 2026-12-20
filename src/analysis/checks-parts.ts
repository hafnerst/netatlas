/**
 * Consistency checks of a cable's passive parts (`parts:` of a link or an
 * interconnect, model/cable-parts.ts). Warnings only, read from free text where it
 * is recognisable: where the text says nothing the check is silent.
 */
import { CablePart, Interconnect, Link, Model } from '../model/types';
import { converterSides, fibreKind, linkBaseSpeed, partName, partsOf, partsSpeedLimit, stretches } from '../model/cable-parts';
import { CheckDef } from './checks';

type Cable = { kind: 'link'; c: Link } | { kind: 'interconnect'; c: Interconnect };

/** Every cable with parts, links first, in model order. */
function cables(model: Model): Cable[] {
  const out: Cable[] = [];
  for (const l of model.links) if (partsOf(l).length) out.push({ kind: 'link', c: l });
  for (const ic of model.interconnects) if (partsOf(ic).length) out.push({ kind: 'interconnect', c: ic });
  return out;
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
        const parts = partsOf(x.c);
        const st = stretches(parts, baseMedium(x));
        // a converter is the boundary between st[k] (the stretch before it) and st[k + 1]
        let k = 0;
        parts.forEach((p: CablePart, i) => {
          if (p.kind !== 'converter') return;
          const sides = converterSides(p.text);
          const before = st[k];
          const after = st[k + 1];
          k++;
          if (!sides || !before || !after) return;
          const pairs: Array<[string, string, string]> = [
            [sides.a, before.medium, 'before'],
            [sides.b, after.medium, 'after'],
          ];
          for (const [side, medium, where] of pairs) {
            const want = fibreKind(side);
            const have = fibreKind(medium);
            if (want && have && want !== have)
              emit({ message: `${nameOf(x)}: converter ${named(p)} is ${kindWord(want)} on that side, the segment ${where} it is ${kindWord(have)} (${medium})`, refs: [refOf(x)], at: { ref: refOf(x), field: `parts.${i}` } });
          }
        });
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
        const parts = partsOf(x.c);
        let prev = -1;
        parts.forEach((p: CablePart, i) => {
          if (p.kind === 'segment') prev = -1;
          if (p.kind !== 'converter') return;
          if (prev >= 0) emit({ message: `${nameOf(x)}: converters ${partName(parts[prev])} and ${partName(p)} have no cable segment between them`, refs: [refOf(x)], at: { ref: refOf(x), field: `parts.${i}` } });
          prev = i;
        });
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
