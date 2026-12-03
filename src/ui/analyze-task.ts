/**
 * What the Analyze tasks (Communication, Resilience, Design review,
 * Addressing) share: the interface AnalyzeController asks a task through,
 * and what every task needs of the app.
 *
 * Each task is a module of its own (comm-task.ts, resilience-task.ts,
 * review-task.ts, addressing-task.ts): its question, its result, its
 * panels and its actions. App builds them and registers them with the
 * controller.
 */
import type { AnalysisContext } from '../analysis/result';
import type { AnalysisSnapshot } from '../analysis/snapshot';
import type { Session } from '../diagram/session';
import type { ModelDoc } from '../editor/document';
import type { Model } from '../model/types';
import type { AnalyzeController, AnalyzeParts } from './analyze-controller';
import type { ContextBarState } from './analysis-ui';
import type { HistoryEntry } from './overview';
import type { AnalyzeTask, ResilienceMode, ReviewMode } from './workspace';

/** One task of the Analyze workspace, as AnalyzeController asks it. */
export interface AnalyzeTaskModule {
  /** its three panels, in the mode in front */
  parts(): AnalyzeParts;
  /** the result it shows (its history entry follows it; null: none) */
  result(): unknown;
  /** a history entry's result put back (before the task is shown) */
  reopen(h: HistoryEntry): void;
  /** a history entry's answer as text, for its offline record */
  recordBody(h: HistoryEntry, outdated: boolean): string;
  /** the item it shows when none is chosen ('' none) */
  defaultItem?(): string;
  /** its actions of the evidence's Inspect next (false: not one of its) */
  next?(id: string, ref: string): boolean;
  /** what it leaves when another task takes its place, or Analyze is left */
  leave?(): void;
}

/** What every task needs of the app. */
export interface TaskHost {
  doc: Document;
  /** the Analyze shell: selection, history, evidence panel, render */
  an(): AnalyzeController;
  session(): Session | null;
  mdoc(): ModelDoc | null;
  /** enter Analyze with a task (or switch to it there) */
  show(task: AnalyzeTask, mode?: ResilienceMode | ReviewMode): void;
  /** the task in front ('' when Analyze is not) */
  activeTask(): AnalyzeTask | '';
  /** the snapshot a new analysis uses (null: the configured model) */
  snapshot(): AnalysisSnapshot | null;
  /** the context line's state of a window */
  barState(id: string, context: AnalysisContext | null, model: Model | null, noSnapshot?: string): ContextBarState;
  /** choose what the next computation reads (while a simulation runs) */
  setSource(src: 'model' | 'snapshot'): void;
  /** the model changed since this one (a result computed on it is outdated) */
  outdatedSince(m: Model): boolean;
  appVersion(): string;
  select(ref: string | null, reveal: boolean): void;
  toast(text: string): void;
  copyText(text: string, done: string, orSave?: () => void): Promise<void>;
}
