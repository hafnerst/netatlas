/**
 * Convert to rulesets: what converting a device's earlier rule forms
 * (model/ruleset-migrate.ts, read into `Device.legacy`) would write, and
 * which of it the user's choices let through. Pure; ModelDoc.convertRulesets
 * writes it in one undo step.
 *
 * An earlier block (a policy's `default` and `rules`, a firewall's
 * `simulation.allow`, the NAT service's `rules`) is converted as a whole or
 * not at all — never half: an earlier and a new form on one device is an
 * error. Each item of a block is `accept` (its rows are written), `delete`
 * (the earlier rule is removed and no row written: said, chosen by the
 * user) or `keep` (undecided: the whole block stays in the earlier form).
 * An exact item starts as `accept`; an item to review starts as `keep`, so
 * nothing the converter could not decide is written unless the user says so.
 */
import type { MigrationItem } from './ruleset-migrate';
import type { RulesetRow } from './ruleset';
import type { Device, Model } from './types';

export type ItemChoice = 'accept' | 'delete' | 'keep';

/** The earlier block an item belongs to. */
export type LegacyBlock = 'policy' | 'allow' | 'nat';

export interface ConvertItem {
  device: string;
  block: LegacyBlock;
  /** its key among the device's items: "policy.rules[0]", "simulation.allow", "services.nat.rules[1]" */
  from: string;
  was: string;
  status: 'exact' | 'review';
  why?: string;
  rows: RulesetRow[];
}

export interface DeviceConvert {
  device: string;
  /** the policy's earlier `default` as a default action (permit → allow), when it has one */
  defaultAction?: 'allow' | 'deny';
  /** the policy's earlier `default` is written (converted with the policy block) */
  legacyDefault: boolean;
  items: ConvertItem[];
}

/** A choice's key: the device and the item's `from`. */
export function choiceKey(device: string, from: string): string {
  return device + '|' + from;
}

function blockOf(it: MigrationItem): LegacyBlock {
  return it.from === 'simulation.allow' ? 'allow' : it.from.indexOf('services.nat') === 0 ? 'nat' : 'policy';
}

/** What converting a device would write (null: nothing in the earlier form). */
export function deviceConvert(dev: Device): DeviceConvert | null {
  const legacy = dev.legacy;
  const legacyDefault = !!(dev.policy && dev.policy.legacy);
  if (!legacy && !legacyDefault) return null;
  const items: ConvertItem[] = [];
  for (const it of legacy ? legacy.cm.concat(legacy.nat) : []) {
    const c: ConvertItem = { device: dev.id, block: blockOf(it), from: it.from, was: it.was, status: it.status, rows: it.rows };
    if (it.why) c.why = it.why;
    items.push(c);
  }
  const out: DeviceConvert = { device: dev.id, legacyDefault, items };
  if (legacyDefault && dev.policy && dev.policy.defaultAction) out.defaultAction = dev.policy.defaultAction;
  return out;
}

/** Every device of the model with something in the earlier form, in the model's order. */
export function convertPlan(model: Model, only?: string): DeviceConvert[] {
  return model.devices.filter((d) => only === undefined || d.id === only).map(deviceConvert).filter((x): x is DeviceConvert => !!x);
}

/** The choices an item starts with: exact accepted, to review undecided. */
export function initialChoices(plan: DeviceConvert[]): Map<string, ItemChoice> {
  const m = new Map<string, ItemChoice>();
  for (const d of plan) for (const it of d.items) m.set(choiceKey(d.device, it.from), it.status === 'exact' ? 'accept' : 'keep');
  return m;
}

/** A block converts when every one of its items is decided (accept or delete). The policy block without rules (only `default`) always does. */
export function blockConverts(d: DeviceConvert, block: LegacyBlock, choices: Map<string, ItemChoice>): boolean {
  const items = d.items.filter((x) => x.block === block);
  if (!items.length) return block === 'policy' && d.legacyDefault;
  return items.every((x) => (choices.get(choiceKey(d.device, x.from)) || 'keep') !== 'keep');
}

/** What Apply would do, counted: rows written, earlier rules deleted, items left (their blocks stay in the earlier form). */
export function convertSummary(plan: DeviceConvert[], choices: Map<string, ItemChoice>): { rows: number; deleted: number; kept: number; blocks: number } {
  let rows = 0;
  let deleted = 0;
  let kept = 0;
  let blocks = 0;
  for (const d of plan)
    for (const b of ['policy', 'allow', 'nat'] as LegacyBlock[]) {
      const items = d.items.filter((x) => x.block === b);
      if (!items.length && !(b === 'policy' && d.legacyDefault)) continue;
      if (!blockConverts(d, b, choices)) {
        kept += items.length;
        continue;
      }
      blocks++;
      for (const it of items) {
        const c = choices.get(choiceKey(d.device, it.from));
        if (c === 'accept') rows += it.rows.length;
        else deleted++;
      }
    }
  return { rows, deleted, kept, blocks };
}
