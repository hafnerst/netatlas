/**
 * A starter profile (model/starter-profiles.ts) as the YAML mapping `ModelDoc.addProfile` copies into the model: its
 * description and its settings, nested by category as the model writes them. Pure data in, a YAML node out.
 */
import type { StarterProfile } from '../model/starter-profiles';
import { YMap, YNode, mapNode, strNode } from '../yaml/parse';
import { settingNode } from './settings-doc';

export function starterTemplate(sp: StarterProfile): YMap {
  const cats: Array<[string, YNode]> = Object.keys(sp.settings).map((cat) => {
    const names = sp.settings[cat];
    return [cat, mapNode(Object.keys(names).map((k) => [k, settingNode(names[k] as never)] as [string, YNode]), true)] as [string, YNode];
  });
  return mapNode([['label', strNode(sp.label)], ['description', strNode(sp.purpose)], ['settings', mapNode(cats)]]);
}
