/**
 * A weak spot in words (failure.ts `Spof`): one definition for Analyze, the design report and the comparison of two
 * models. Only ids of the model are in it, never a label. Pure, DOM-free.
 */
import { lineKind } from '../model/interconnect';
import { Model, endpointText } from '../model/types';
import { serviceBreakText } from './breaks';
import { Spof } from './failure';

export const WEAK_KIND: { readonly [k in Spof['kind']]: string } = { device: 'device', cable: 'cable', lag: 'LAG', vswitch: 'virtual switch', passthrough: 'passthrough port', interconnect: 'interconnect', domain: 'failure domain' };

/** The first four names, and how many there are when that is not all. */
const few = (names: string[]): string => names.slice(0, 4).join(', ') + (names.length > 4 ? `, … (${names.length})` : '');

const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

/** What losing it takes down, one entry per kind of loss: "cuts off pc1, pc2", "3 relations down", "DHCP lost for 2 devices". */
export function weakLosses(s: Spof): string[] {
  const out: string[] = [];
  const cut = s.isolated.reduce((a, g) => a.concat(g), [] as string[]);
  if (cut.length) out.push(`cuts off ${few(cut)}`);
  if (s.relations.length) out.push(`${count(s.relations.length, 'relation')} down`);
  if (s.guests.length) out.push(`${count(s.guests.length, 'guest')} down`);
  if (s.powerless.length) out.push(`without power: ${few(s.powerless)}`);
  if (s.wires.length) out.push(`no data or signal: ${few(s.wires)}`);
  if (s.paths) out.push(`${count(s.paths, 'path')} lost`);
  for (const x of s.services) out.push(serviceBreakText(x));
  return out;
}

/** "device gw", "cable l1 (r1:eth0 ↔ inet)", "power line pw", "failure domain rack-a". */
export function weakElement(model: Model, s: Spof): string {
  // (a LAG or a port: "iface:sw1:po1")
  const id = s.ref.slice(s.ref.indexOf(':') + 1);
  const l = s.ref.indexOf('link:') === 0 ? model.index.links.get(id) : undefined;
  const ic = s.kind === 'interconnect' ? model.index.interconnects.get(id) : undefined;
  return `${ic ? lineKind(ic) : WEAK_KIND[s.kind]} ${l ? `${id} (${endpointText(l.a)} ↔ ${endpointText(l.b)})` : id}`;
}
