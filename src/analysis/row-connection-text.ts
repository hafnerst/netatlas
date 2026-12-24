/**
 * The `connection` column of a communication matrix's spreadsheet: the state of each row (row-connection.ts) by its id,
 * in words that name only ids of the model and settings, never a cell's text. A row that is no connection stays empty.
 */
import type { RulesetRow } from '../model/ruleset';
import type { Model } from '../model/types';
import { rowConnection } from './row-connection';

export function rowConnectionTexts(model: Model, device: string, rows: readonly RulesetRow[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of rows) {
    if (!r.id) continue;
    const c = rowConnection(model, device, r);
    if (c.state === 'modelled') out.set(r.id, `modelled: ${c.relations.join(', ')}`);
    else if (c.state === 'auto') out.set(r.id, `automatic: from ${c.connection.sources.map((s) => s.text).join(' and ')}`);
    else if (c.state === 'none') out.set(r.id, 'not modelled');
  }
  return out;
}
