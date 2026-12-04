/**
 * Pure rules for several CRM pipelines (docs/crm/multi-pipeline-plan.md).
 * No database access: records.ts, pipelineSettings.ts and operations.ts read
 * the rows and ask these.
 */
import type { AiInstructionBlock } from "./ai/instructions";

// --- the person's record in any pipeline -----------------------------------------

/**
 * A person has one record that moves between pipelines, but older data (or a
 * record created in a named pipeline) can leave more than one. The one that
 * stands for the person: an open record before a closed one, then the most
 * recently updated, then the lowest id so the choice is stable. The SQL twin
 * is `personCrmRecordIdSql` in records.ts; keep the two in step.
 */
export function pickPersonRecord<T extends { id: string; workflowState: string; updatedAt: Date }>(
  records: readonly T[],
): T | null {
  let best: T | null = null;
  for (const record of records) {
    if (!best || comparePersonRecords(record, best) < 0) best = record;
  }
  return best;
}

function comparePersonRecords(
  a: { id: string; workflowState: string; updatedAt: Date },
  b: { id: string; workflowState: string; updatedAt: Date },
): number {
  const aClosed = a.workflowState === "closed" ? 1 : 0;
  const bClosed = b.workflowState === "closed" ? 1 : 0;
  if (aClosed !== bClosed) return aClosed - bClosed;
  const byTime = b.updatedAt.getTime() - a.updatedAt.getTime();
  if (byTime !== 0) return byTime;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

// --- hand-off ----------------------------------------------------------------------

export type HandoffTarget = {
  subcategoryId: string;
  subcategoryActive: boolean;
  pipelineId: string;
  pipelineActive: boolean;
};

/**
 * Why a stage's hand-off target cannot be followed, or null when it can. The
 * target must be an active stage of another active pipeline; `target` null
 * means it was not found in this organization (the caller reads it through
 * the organization's own pipelines). One hop only: the target stage's own
 * hand-off is never consulted here.
 */
export function handoffTargetIssue(input: {
  sourcePipelineId: string;
  target: HandoffTarget | null;
}): string | null {
  if (!input.target) return "The hand-off stage does not exist in this organization";
  if (input.target.pipelineId === input.sourcePipelineId) return "A hand-off must lead to another pipeline";
  if (!input.target.subcategoryActive) return "The hand-off stage is archived";
  if (!input.target.pipelineActive) return "The hand-off pipeline is inactive";
  return null;
}

// --- settings per pipeline ---------------------------------------------------------

/** The crm_settings fields this file merges; the rest of the row is the pipeline's own. */
export type PipelineSettingsFields = {
  draftInstructions: AiInstructionBlock[] | null;
  classificationInstructions: AiInstructionBlock[] | null;
  callingInstructions: AiInstructionBlock[] | null;
  bookingUrl: string | null;
};

/** The fields a pipeline inherits from the default pipeline when it has none of its own. */
export const INHERITED_PIPELINE_SETTINGS = [
  "draftInstructions",
  "classificationInstructions",
  "callingInstructions",
  "bookingUrl",
] as const satisfies readonly (keyof PipelineSettingsFields)[];

function isUnset(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === "string") return value.trim() === "";
  return false;
}

/**
 * A pipeline's settings with the default pipeline's filling the gaps, field
 * by field, for the four inherited fields: instructions (draft,
 * classification, calling) and the booking URL. "Unset" is null, an empty
 * list or a blank string — the settings form stores an emptied field as
 * null, and an empty list already meant "none" (calling: "the defaults").
 * Every other field is the pipeline's own; with no row of its own the
 * default pipeline's row stands in whole.
 */
export function mergePipelineSettings<T extends PipelineSettingsFields>(
  own: T | null,
  fallback: T | null,
): T | null {
  if (!own) return fallback;
  if (!fallback) return own;
  const merged: T = { ...own };
  for (const field of INHERITED_PIPELINE_SETTINGS) {
    if (isUnset(own[field]) && !isUnset(fallback[field])) {
      (merged as PipelineSettingsFields)[field] = fallback[field] as never;
    }
  }
  return merged;
}
