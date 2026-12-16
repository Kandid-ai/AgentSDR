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
  caseStudyUrl: string | null;
};

/** The fields a pipeline inherits from the default pipeline when it has none of its own. */
export const INHERITED_PIPELINE_SETTINGS = [
  "draftInstructions",
  "classificationInstructions",
  "callingInstructions",
  "bookingUrl",
  "caseStudyUrl",
] as const satisfies readonly (keyof PipelineSettingsFields)[];

function isUnset(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === "string") return value.trim() === "";
  return false;
}

/**
 * A pipeline's settings with the default pipeline's filling the gaps, field
 * by field, for the inherited fields: instructions (draft,
 * classification, calling), the booking URL and the case study URL. "Unset" is null, an empty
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

// --- pipeline requests -------------------------------------------------------------

export const PIPELINE_NAME_MAX = 80;

export type PipelineRequestResult<T> = { ok: true; value: T } | { ok: false; error: string };

const PIPELINE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function pipelineName(value: unknown): PipelineRequestResult<string> {
  if (typeof value !== "string") return { ok: false, error: "name must be a string" };
  const name = value.replace(/\s+/g, " ").trim();
  if (!name) return { ok: false, error: "name is required" };
  if (name.length > PIPELINE_NAME_MAX) return { ok: false, error: `name must be at most ${PIPELINE_NAME_MAX} characters` };
  return { ok: true, value: name };
}

function requestObject(value: unknown, allowed: readonly string[]): PipelineRequestResult<Record<string, unknown>> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ok: false, error: "Request body must be a JSON object" };
  const body = value as Record<string, unknown>;
  const extras = Object.keys(body).filter((key) => !allowed.includes(key));
  if (extras.length) return { ok: false, error: `Unknown field${extras.length === 1 ? "" : "s"}: ${extras.join(", ")}` };
  return { ok: true, value: body };
}

/** POST /api/crm/pipelines */
export function parseCreatePipeline(value: unknown): PipelineRequestResult<{ name: string }> {
  const body = requestObject(value, ["name"]);
  if (!body.ok) return body;
  const name = pipelineName(body.value.name);
  return name.ok ? { ok: true, value: { name: name.value } } : name;
}

export type UpdatePipelineInput = {
  name?: string;
  position?: number;
  defaultOwnerUserId?: string | null;
  aiMovesStages?: boolean;
  active?: boolean;
};

/** PATCH /api/crm/pipelines/:id */
export function parseUpdatePipeline(value: unknown): PipelineRequestResult<UpdatePipelineInput> {
  const body = requestObject(value, ["name", "position", "defaultOwnerUserId", "aiMovesStages", "active"]);
  if (!body.ok) return body;
  const raw = body.value;
  const result: UpdatePipelineInput = {};
  if (raw.name !== undefined) {
    const name = pipelineName(raw.name);
    if (!name.ok) return name;
    result.name = name.value;
  }
  if (raw.position !== undefined) {
    if (typeof raw.position !== "number" || !Number.isSafeInteger(raw.position) || raw.position < 0) {
      return { ok: false, error: "position must be a non-negative integer" };
    }
    result.position = raw.position;
  }
  if (raw.defaultOwnerUserId !== undefined) {
    if (raw.defaultOwnerUserId !== null && (typeof raw.defaultOwnerUserId !== "string" || !PIPELINE_UUID.test(raw.defaultOwnerUserId))) {
      return { ok: false, error: "defaultOwnerUserId must be a user id or null" };
    }
    result.defaultOwnerUserId = raw.defaultOwnerUserId;
  }
  for (const key of ["aiMovesStages", "active"] as const) {
    if (raw[key] === undefined) continue;
    if (typeof raw[key] !== "boolean") return { ok: false, error: `${key} must be a boolean` };
    result[key] = raw[key];
  }
  if (!Object.keys(result).length) return { ok: false, error: "At least one field is required" };
  return { ok: true, value: result };
}

/** Why a pipeline change is refused, or null. The default pipeline (where replies land) stays active. */
export function pipelineUpdateIssue(pipeline: { isDefault: boolean }, input: UpdatePipelineInput): string | null {
  if (pipeline.isDefault && input.active === false) return "The default pipeline cannot be deactivated";
  return null;
}
