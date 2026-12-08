/**
 * The rules behind a recorded call's AI notes (docs/crm/meetings-log-plan.md,
 * "Server: generating notes"), kept pure so they can be tested: the
 * transcript as the model reads it (trimmed, keeping start and end), the
 * stages it may suggest (never backwards), the tool's JSON schema, what of
 * its answer is kept (known stage ids, known deal fields with valid values,
 * at most six next steps), and the Apply request. No database, no network.
 */
import { wallTime, wallTimeToInstant } from "@/lib/scheduler/slots";
import { parseDealFieldValue, type DealField, type DealFieldValue } from "@/lib/crm/dealFields";
import { MEETING_ANSWERS, isMeetingAnswer } from "@/lib/crm/meetingAnswerRules";
import type {
  MeetingNoteNextStep,
  MeetingNotes,
  MeetingNotesApplyRequest,
  MeetingNotesSuggestedAnswer,
  MeetingNotesSuggestedField,
  MeetingNotesSuggestedStage,
} from "./types";

/** The transcript the model reads, at most (start and end kept). */
/** Only for a call without a Fathom summary (notes.ts); kept small for tokens. */
export const TRANSCRIPT_MAX_CHARS = 12_000;
export const NEXT_STEPS_MAX = 6;
export const NOTES_LIST_MAX = 8;
export const NOTES_ITEM_MAX = 300;
export const NOTES_SUMMARY_MAX = 1_200;
export const NEXT_STEP_TITLE_MAX = 200;
/** A next step with no due day is due this many days out (at 10:00, organization time). */
export const DEFAULT_STEP_DUE_DAYS = 2;
export const STEP_DUE_DAYS_MAX = 365;
/** The lead's recent messages the model is shown, and how much of each. */
export const NOTES_MESSAGES_MAX = 5;
export const NOTES_MESSAGE_EXCERPT_CHARS = 600;

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

// --- the transcript ---------------------------------------------------------------

/** One line of `GET /recordings/{id}/transcript` (Fathom). */
export type FathomTranscriptItem = {
  speaker?: { display_name?: string | null; matched_calendar_invitee_email?: string | null } | null;
  text?: string | null;
  timestamp?: string | null;
};

/** "[00:05:32] Alice Johnson: text" per line; empty lines dropped. */
export function formatTranscript(items: readonly FathomTranscriptItem[] | null | undefined): string {
  const lines: string[] = [];
  for (const item of items ?? []) {
    const text = item.text?.replace(/\s+/g, " ").trim();
    if (!text) continue;
    const speaker = item.speaker?.display_name?.trim() || item.speaker?.matched_calendar_invitee_email?.trim() || "Speaker";
    const at = item.timestamp?.trim();
    lines.push(`${at ? `[${at}] ` : ""}${speaker}: ${text}`);
  }
  return lines.join("\n");
}

/**
 * At most `max` characters: a longer transcript keeps its first and last
 * parts (how the call opened, and what was agreed at the end) with a marker
 * saying how much of the middle was cut. Cuts fall on line breaks when one
 * is near.
 */
export function trimTranscript(text: string, max: number = TRANSCRIPT_MAX_CHARS): string {
  if (text.length <= max) return text;
  const marker = (cut: number) => `\n[… ${cut.toLocaleString("en-US")} characters of the middle of the call cut …]\n`;
  const budget = Math.max(0, max - marker(text.length).length);
  const headLength = Math.floor(budget * 0.4);
  const tailLength = budget - headLength;
  let head = text.slice(0, headLength);
  const headBreak = head.lastIndexOf("\n");
  if (headBreak > headLength * 0.8) head = head.slice(0, headBreak);
  let tail = text.slice(text.length - tailLength);
  const tailBreak = tail.indexOf("\n");
  if (tailBreak >= 0 && tailBreak < tailLength * 0.2) tail = tail.slice(tailBreak + 1);
  return `${head}${marker(text.length - head.length - tail.length)}${tail}`;
}

// --- stages ------------------------------------------------------------------------

export type NotesStageOption = {
  id: string;
  name: string;
  pipelineId: string;
  pipelineName: string;
  categoryKey: string;
  stageRank: number | null;
};

export type NotesCurrentStage = {
  pipelineId: string;
  subcategoryId: string | null;
  categoryKey: string | null;
  stageRank: number | null;
  /** Pipelines a stage of the record's pipeline hands off to: the only other pipelines that are "forward". */
  handoffPipelineIds: readonly string[];
};

/**
 * Whether a suggestion may move the record to `target`: never to where it
 * is, never backwards by rank within its pipeline (a ranked stage below the
 * current one), never out of customer, and to another pipeline only when the
 * record's pipeline hands off there. An unranked stage (off the funnel: not
 * interested, nurture) is sideways and allowed.
 */
export function stageMoveAllowed(current: NotesCurrentStage, target: NotesStageOption): boolean {
  if (target.id === current.subcategoryId) return false;
  if (target.pipelineId !== current.pipelineId) return current.handoffPipelineIds.includes(target.pipelineId);
  if (current.categoryKey === "customer" && target.categoryKey !== "customer") return false;
  if (target.stageRank === null || current.stageRank === null || !current.subcategoryId) return true;
  return target.stageRank >= current.stageRank;
}

/** The stages the model is offered. */
export function stageOptionsFor<T extends NotesStageOption>(current: NotesCurrentStage, stages: readonly T[]): T[] {
  return stages.filter((stage) => stageMoveAllowed(current, stage));
}

// --- the model's answer ------------------------------------------------------------

/** What the model may suggest beyond the call itself; empty when the meeting has no lead. */
export type NotesValidationContext = {
  stageOptions: readonly NotesStageOption[];
  fields: readonly Pick<DealField, "key" | "name" | "type" | "config">[];
  currentValues: Readonly<Record<string, unknown>>;
};

const stringArray = { type: "array", items: { type: "string" } };

/** The parameters of the `meeting_call_notes` function. */
export function meetingNotesJsonSchema(): Record<string, unknown> {
  return {
    type: "object",
    additionalProperties: false,
    required: ["summary", "needs", "objections", "pricing", "promises", "decisionMakers", "sentiment", "nextSteps", "suggestedStage", "suggestedFields", "suggestedAnswer"],
    properties: {
      summary: { type: "string", description: "2–4 plain sentences: what the call was about and where it landed." },
      needs: { ...stringArray, description: "What they need or want, in their terms." },
      objections: { ...stringArray, description: "Concerns or objections they raised." },
      pricing: { type: ["string", "null"], description: "What was said about price or budget; null when nothing was." },
      promises: { ...stringArray, description: "What WE committed to do." },
      decisionMakers: { ...stringArray, description: "Who decides or signs off, as named on the call." },
      sentiment: { type: ["string", "null"], enum: ["positive", "neutral", "negative", null] },
      nextSteps: {
        type: "array",
        maxItems: NEXT_STEPS_MAX,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["title", "owner", "dueInDays", "why"],
          properties: {
            title: { type: "string", description: "One concrete action, imperative, under 200 characters." },
            owner: { type: "string", enum: ["us", "them"] },
            dueInDays: { type: ["integer", "null"], description: "Days from today it is due; null when not said." },
            why: { type: "string", description: "The moment of the call that calls for it." },
          },
        },
      },
      suggestedStage: {
        type: ["object", "null"],
        additionalProperties: false,
        required: ["subcategoryId", "why"],
        properties: {
          subcategoryId: { type: "string", description: "One of the ids in stageOptions, exactly." },
          why: { type: "string" },
        },
      },
      suggestedAnswer: {
        type: ["object", "null"],
        additionalProperties: false,
        required: ["answer", "why"],
        properties: {
          answer: { type: "string", enum: [...MEETING_ANSWERS], description: "What happened in the meeting." },
          why: { type: "string", description: "The moment of the call that shows it." },
        },
      },
      suggestedFields: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["key", "value", "why"],
          properties: {
            key: { type: "string", description: "One of the keys in dealFields, exactly." },
            value: { type: ["string", "number"], description: "A value valid for the field's type (date: YYYY-MM-DD; select: one of its options)." },
            why: { type: "string" },
          },
        },
      },
    },
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function clip(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max - 1).trimEnd()}…`;
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/\s+/g, " ").trim();
  return cleaned ? clip(cleaned, max) : null;
}

function textList(value: unknown, maxItems = NOTES_LIST_MAX, maxChars = NOTES_ITEM_MAX): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    const cleaned = text(item, maxChars);
    if (!cleaned || seen.has(cleaned.toLowerCase())) continue;
    seen.add(cleaned.toLowerCase());
    out.push(cleaned);
    if (out.length >= maxItems) break;
  }
  return out;
}

/** The tool's arguments as an object; throws (so the attempt is retried) when they are not one with a summary. */
export function parseNotesOutput(textValue: string): Record<string, unknown> {
  const parsed = asRecord(JSON.parse(textValue));
  if (!parsed) throw new Error("The notes must be a JSON object");
  if (typeof parsed.summary !== "string" || !parsed.summary.trim()) throw new Error("The notes need a summary");
  return parsed;
}

function nextSteps(value: unknown): MeetingNoteNextStep[] {
  if (!Array.isArray(value)) return [];
  const out: MeetingNoteNextStep[] = [];
  for (const item of value) {
    const step = asRecord(item);
    const title = step ? text(step.title, NEXT_STEP_TITLE_MAX) : null;
    if (!step || !title) continue;
    const due = typeof step.dueInDays === "number" && Number.isFinite(step.dueInDays)
      ? Math.min(STEP_DUE_DAYS_MAX, Math.max(0, Math.round(step.dueInDays)))
      : null;
    out.push({
      id: `s${out.length + 1}`,
      title,
      owner: step.owner === "them" ? "them" : "us",
      dueInDays: due,
      why: text(step.why, NOTES_ITEM_MAX) ?? "",
    });
    if (out.length >= NEXT_STEPS_MAX) break;
  }
  return out;
}

/** One of the meeting answers, or nothing. */
function suggestedAnswer(value: unknown): MeetingNotesSuggestedAnswer | null {
  const answer = asRecord(value);
  if (!answer || !isMeetingAnswer(answer.answer)) return null;
  return { answer: answer.answer, why: typeof answer.why === "string" ? answer.why.trim().slice(0, NOTES_ITEM_MAX) : "" };
}

function suggestedStage(value: unknown, options: readonly NotesStageOption[]): MeetingNotesSuggestedStage | null {
  const stage = asRecord(value);
  const id = typeof stage?.subcategoryId === "string" ? stage.subcategoryId.trim() : "";
  const option = stage && id ? options.find((candidate) => candidate.id === id) : undefined;
  if (!stage || !option) return null;
  return { subcategoryId: option.id, name: option.name, pipelineName: option.pipelineName, why: text(stage.why, NOTES_ITEM_MAX) ?? "" };
}

function sameValue(a: unknown, b: DealFieldValue): boolean {
  if (typeof a === "string" && typeof b === "string") return a.trim().toLowerCase() === b.trim().toLowerCase();
  return a === b;
}

function suggestedFields(value: unknown, context: NotesValidationContext): MeetingNotesSuggestedField[] {
  if (!Array.isArray(value)) return [];
  const byKey = new Map(context.fields.map((field) => [field.key, field]));
  const seen = new Set<string>();
  const out: MeetingNotesSuggestedField[] = [];
  for (const item of value) {
    const suggestion = asRecord(item);
    const key = typeof suggestion?.key === "string" ? suggestion.key.trim() : "";
    const field = byKey.get(key);
    if (!suggestion || !field || seen.has(key)) continue;
    const parsed = parseDealFieldValue(field, suggestion.value);
    if (!parsed.ok || parsed.value === null) continue;
    if (sameValue(context.currentValues[key], parsed.value)) continue;
    seen.add(key);
    out.push({ key, name: field.name, value: parsed.value, why: text(suggestion.why, NOTES_ITEM_MAX) ?? "" });
  }
  return out;
}

/**
 * What is kept of the model's answer: plain text trimmed to its limits, at
 * most six next steps (ids s1…s6 in order), a stage only when it is one of
 * the options offered (forward or sideways, stageMoveAllowed), fields only
 * known keys with values valid for their type that differ from the record's.
 * Nothing applied yet.
 */
export function validateMeetingNotes(raw: Record<string, unknown>, context: NotesValidationContext): MeetingNotes {
  const sentiment = raw.sentiment === "positive" || raw.sentiment === "neutral" || raw.sentiment === "negative" ? raw.sentiment : null;
  return {
    summary: text(raw.summary, NOTES_SUMMARY_MAX) ?? "",
    needs: textList(raw.needs),
    objections: textList(raw.objections),
    pricing: text(raw.pricing, NOTES_ITEM_MAX * 2),
    promises: textList(raw.promises),
    decisionMakers: textList(raw.decisionMakers),
    sentiment,
    nextSteps: nextSteps(raw.nextSteps),
    suggestedStage: suggestedStage(raw.suggestedStage, context.stageOptions),
    suggestedFields: suggestedFields(raw.suggestedFields, context),
    suggestedAnswer: suggestedAnswer(raw.suggestedAnswer),
    applied: { tasks: [], stage: false, fields: [] },
  };
}

/** Notes as stored, read defensively (an older or hand-edited row never breaks a page). */
export function readStoredNotes(value: unknown): MeetingNotes | null {
  const notes = asRecord(value);
  if (!notes || typeof notes.summary !== "string") return null;
  const applied = asRecord(notes.applied);
  return {
    summary: notes.summary,
    needs: Array.isArray(notes.needs) ? notes.needs.filter((item): item is string => typeof item === "string") : [],
    objections: Array.isArray(notes.objections) ? notes.objections.filter((item): item is string => typeof item === "string") : [],
    pricing: typeof notes.pricing === "string" ? notes.pricing : null,
    promises: Array.isArray(notes.promises) ? notes.promises.filter((item): item is string => typeof item === "string") : [],
    decisionMakers: Array.isArray(notes.decisionMakers) ? notes.decisionMakers.filter((item): item is string => typeof item === "string") : [],
    sentiment: notes.sentiment === "positive" || notes.sentiment === "neutral" || notes.sentiment === "negative" ? notes.sentiment : null,
    nextSteps: Array.isArray(notes.nextSteps) ? (notes.nextSteps as MeetingNoteNextStep[]) : [],
    suggestedStage: (asRecord(notes.suggestedStage) as MeetingNotesSuggestedStage | null) ?? null,
    suggestedFields: Array.isArray(notes.suggestedFields) ? (notes.suggestedFields as MeetingNotesSuggestedField[]) : [],
    suggestedAnswer: suggestedAnswer(notes.suggestedAnswer),
    applied: {
      tasks: Array.isArray(applied?.tasks) ? applied.tasks.filter((item): item is string => typeof item === "string") : [],
      stage: applied?.stage === true,
      fields: Array.isArray(applied?.fields) ? applied.fields.filter((item): item is string => typeof item === "string") : [],
    },
  };
}

// --- Apply --------------------------------------------------------------------------

function stringIds(value: unknown, name: string, max: number): ParseResult<string[] | undefined> {
  if (value === undefined) return { ok: true, value: undefined };
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || !item.trim() || item.length > 80)) {
    return { ok: false, error: `${name} must be a list of ids` };
  }
  const ids = [...new Set(value.map((item: string) => item.trim()))];
  if (ids.length > max) return { ok: false, error: `${name} names too many items` };
  return { ok: true, value: ids };
}

/** POST /api/meetings/recordings/:id/apply { tasks?, stage?, fields? }: at least one thing to apply. */
export function parseApplyRequest(value: unknown): ParseResult<MeetingNotesApplyRequest> {
  const body = asRecord(value);
  if (!body) return { ok: false, error: "Request body must be a JSON object" };
  const extra = Object.keys(body).filter((key) => !["tasks", "stage", "fields"].includes(key));
  if (extra.length) return { ok: false, error: `Unknown field: ${extra[0]}` };
  const tasks = stringIds(body.tasks, "tasks", NEXT_STEPS_MAX);
  if (!tasks.ok) return tasks;
  const fields = stringIds(body.fields, "fields", 100);
  if (!fields.ok) return fields;
  if (body.stage !== undefined && typeof body.stage !== "boolean") return { ok: false, error: "stage must be true or false" };
  const request: MeetingNotesApplyRequest = {
    ...(tasks.value?.length ? { tasks: tasks.value } : {}),
    ...(body.stage === true ? { stage: true } : {}),
    ...(fields.value?.length ? { fields: fields.value } : {}),
  };
  if (!request.tasks && !request.stage && !request.fields) return { ok: false, error: "Choose at least one next step, the stage or a field to apply" };
  return { ok: true, value: request };
}

/** What Apply would do with a request against the notes, or why it cannot. */
export type ApplyPlan = {
  tasks: MeetingNoteNextStep[];
  stage: MeetingNotesSuggestedStage | null;
  fields: MeetingNotesSuggestedField[];
};

/**
 * The parts of the notes a request applies. Only our own next steps become
 * tasks; a step, the stage or a field already applied is skipped (applying
 * twice does nothing); an id the notes do not hold is an error.
 */
export function planApply(notes: MeetingNotes, request: MeetingNotesApplyRequest): ParseResult<ApplyPlan> {
  const tasks: MeetingNoteNextStep[] = [];
  for (const id of request.tasks ?? []) {
    const step = notes.nextSteps.find((candidate) => candidate.id === id);
    if (!step) return { ok: false, error: `The notes have no next step ${id}` };
    if (step.owner !== "us") return { ok: false, error: `"${step.title}" is theirs to do, not a task for us` };
    if (!notes.applied.tasks.includes(id)) tasks.push(step);
  }
  let stage: MeetingNotesSuggestedStage | null = null;
  if (request.stage) {
    if (!notes.suggestedStage) return { ok: false, error: "The notes suggest no stage" };
    if (!notes.applied.stage) stage = notes.suggestedStage;
  }
  const fields: MeetingNotesSuggestedField[] = [];
  for (const key of request.fields ?? []) {
    const field = notes.suggestedFields.find((candidate) => candidate.key === key);
    if (!field) return { ok: false, error: `The notes suggest no value for ${key}` };
    if (!notes.applied.fields.includes(key)) fields.push(field);
  }
  return { ok: true, value: { tasks, stage, fields } };
}

/** `applied` after some parts went through. */
export function mergeApplied(notes: MeetingNotes, done: { tasks: string[]; stage: boolean; fields: string[] }): MeetingNotes {
  return {
    ...notes,
    applied: {
      tasks: [...new Set([...notes.applied.tasks, ...done.tasks])],
      stage: notes.applied.stage || done.stage,
      fields: [...new Set([...notes.applied.fields, ...done.fields])],
    },
  };
}

/** A next step's due time: today + dueInDays (default 2) at 10:00 in the organization's time zone. */
export function stepDueAt(dueInDays: number | null, timeZone: string, now: Date): Date {
  let zone = timeZone;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
  } catch {
    zone = "UTC";
  }
  const days = dueInDays === null ? DEFAULT_STEP_DUE_DAYS : Math.min(STEP_DUE_DAYS_MAX, Math.max(0, Math.round(dueInDays)));
  const today = wallTime(zone, now.getTime());
  const day = new Date(Date.UTC(today.year, today.month - 1, today.day + days));
  return new Date(wallTimeToInstant(zone, day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), 10, 0));
}

/** Plain text of the latest messages for the prompt, newest last. */
export function messageExcerpt(body: string, max: number = NOTES_MESSAGE_EXCERPT_CHARS): string {
  return clip(body.replace(/\s+/g, " ").trim(), max);
}
