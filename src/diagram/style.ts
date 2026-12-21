/** Visual vocabulary shared by renderers and the legend. */
import { hashColor } from '../model/protocols';
import { parseSpeed } from '../model/speed';

export interface MediumStyle {
  key: string;
  label: string;
  color: string;
  /** the line pattern (stroke-dasharray); copper, the most common medium, is solid */
  dash?: string;
}

/* Every built-in medium has a line pattern of its own besides its colour, so no two are told apart by hue alone (WCAG
   1.4.1): fiber and AOC look alike to deuteranopes, copper and DAC to tritanopes, and an unspecified medium is as
   light as copper in Dark. The diagram and the legend draw the same pattern; test/theme.test.mjs checks that the
   patterns differ. A medium name outside this list keeps a colour of its own and a solid line. */
const MEDIA: Array<[string[], MediumStyle]> = [
  [['fiber', 'fibre', 'smf', 'mmf', 'optical', 'sfp', 'qsfp'], { key: 'fiber', label: 'Fiber', color: '#e67700', dash: '12 4' }],
  [['copper', 'utp', 'stp', 'cat5', 'cat5e', 'cat6', 'cat6a', 'rj45', 'ethernet'], { key: 'copper', label: 'Copper', color: '#1c7ed6' }],
  [['dac', 'twinax'], { key: 'dac', label: 'DAC / twinax', color: '#0b7285', dash: '5 1.5' }],
  [['aoc'], { key: 'aoc', label: 'AOC', color: '#d9480f', dash: '12 3 2 3 2 3' }],
  [['wireless', 'wifi', 'radio', 'microwave', 'lte', '4g', '5g', 'satellite'], { key: 'wireless', label: 'Wireless / radio', color: '#862e9c', dash: '7 4' }],
  [['serial', 't1', 'e1'], { key: 'serial', label: 'Serial', color: '#5c940d', dash: '2 3' }],
  [['virtual', 'vswitch', 'internal'], { key: 'virtual', label: 'Virtual', color: '#868e96', dash: '4 4' }],
  [['unspecified'], { key: 'unspecified', label: 'Unspecified', color: '#495057', dash: '8 3 1 3' }],
];

export function mediumStyle(medium: string): MediumStyle {
  const m = medium.toLowerCase();
  for (const [names, st] of MEDIA) if (names.indexOf(m) >= 0) return st;
  return { key: m, label: medium, color: hashColor('medium:' + m) };
}

/**
 * The style of a medium a part names ("fiber-mm", "OM3 fibre", "Cat6 patch"): a fibre or copper wording of its own is the
 * built-in fibre / copper style, so a stretch looks like the cable it belongs to; null when nothing here knows it.
 */
export function partMediumStyle(text: string): MediumStyle | null {
  const t = text.toLowerCase();
  const known = MEDIA.find(([names]) => names.indexOf(t) >= 0);
  if (known) return known[1];
  if (/fib(er|re)|\bfo\b|optical|\bom[1-5]\b|\bos[12]\b|single-?mode|multi-?mode/.test(t)) return MEDIA[0][1];
  if (/copper|\bcat ?[3-8]\b|\brj45\b|\butp\b/.test(t)) return MEDIA[1][1];
  return null;
}

export { parseSpeed };

export function speedWidth(speed: string | undefined): number {
  const bps = parseSpeed(speed);
  if (!bps) return 2;
  return 1.4 + Math.max(0, Math.min(3.8, Math.log10(bps / 1e8))) * 0.95;
}

/** Colour of IP networks in the logical view. */
export const NETWORK_COLOR = '#1c7ed6';

export function groupKindStyle(kind: string): { dash?: string; strong: boolean } {
  const k = kind.toLowerCase();
  if (k === 'site' || k === 'region' || k === 'campus' || k === 'datacenter' || k === 'building') return { strong: true };
  if (k === 'provider' || k === 'cloud' || k === 'external') return { dash: '6 4', strong: false };
  return { strong: false };
}
