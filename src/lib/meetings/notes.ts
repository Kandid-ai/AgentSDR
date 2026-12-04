import "server-only";

/**
 * AI notes of a recorded call (docs/crm/meetings-log-plan.md, "Server:
 * generating notes"), and applying what they suggest.
 *
 * Generating: Fathom's transcript is read once (`GET /recordings/{id}/
 * transcript` with the recording's connection's key, spaced to Fathom's
 * heavy-request limit) and kept trimmed on the row; the lead's context (stage,
 * the stages it may move to, deal fields, latest messages) is added when the
 * recording has a lead; one structured call through the organization's
 * OpenRouter BYOK runtime and default (draft) model, traced as
 * `meeting-call-notes` (completeStructuredWithOpenRouter wraps it in
 * traceGeneration); the answer is validated (notesRules.ts) and stored with
 * status ready, or failed with the error. Nothing to read → skipped.
 *
 * When: in the background after a new (not historical) recording is
 * processed (recordings.ts), when a meeting is linked to a lead and its notes
 * were written without that lead (log links), on "Regenerate", and by
 * scripts/generate-meeting-notes.ts. The two automatic triggers run only with
 * MEETING_NOTES_AUTO=on (off by default: notes on click, for tokens). Background
 * work runs one at a time per process and never fails its caller.
 *
 * Applying: our own next steps become tasks (createRecordTask, due today +
 * dueInDays at 10:00 organization time), the stage goes through the person's
 * stage-change path (changeRecordStage, a pipeline move for another
 * pipeline's stage, the meeting-only set for a lead with no reply), fields
 * through the deal fields writer. What went through is kept in
 * `ai_notes.applied`.
 */
import { and, asc, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { completeStructuredWithOpenRouter } from "@/lib/ai/server/structuredCompletion";
import { channelRules } from "@/lib/channels/rules.server";
import { withoutQuotedHistory } from "@/lib/crm/context";
import { CrmConfigurationValidationError } from "@/lib/crm/categories";
import { listDealFields, setRecordFieldValues } from "@/lib/crm/dealFields.server";
import { changeRecordStage, moveRecordToPipeline } from "@/lib/crm/operations";
import { lockCrmRecord, findPersonCrmRecord } from "@/lib/crm/records";
import { CrmConflictError, CrmNotFoundError, withCrmTransaction } from "@/lib/crm/repository";
import {
  crmConversationMessages,
  crmConversations,
  crmPipelines,
  crmRecords,
  crmRecordTasks,
  crmSubcategories,
  type CrmCategoryKey,
} from "@/lib/crm/schema";
import { setStageWithoutReplyInTransaction } from "@/lib/crm/stageSet";
import { createRecordTask } from "@/lib/crm/tasks";
import { companies, people } from "@/lib/leads/schema";
import { getPrompt, getPromptTemplate } from "@/lib/observability/langfuse";
import { fillPrompt } from "@/lib/prompts/template";
import { currentOrganizationId, inOrg, runInOrganization } from "@/lib/tenancy/scope";
import { fathomCredentialsOf, getConnectionById } from "./connections";
import { FathomApiError, getFathomTranscript } from "./fathom";
import { recordingEndedAt, recordingStartedAt, truncateText } from "./fathomRules";
import {
  formatTranscript,
  meetingNotesJsonSchema,
  mergeApplied,
  messageExcerpt,
  NOTES_MESSAGES_MAX,
  parseNotesOutput,
  planApply,
  readStoredNotes,
  stageMoveAllowed,
  stageOptionsFor,
  stepDueAt,
  trimTranscript,
  validateMeetingNotes,
  type NotesCurrentStage,
  type NotesStageOption,
  type NotesValidationContext,
} from "./notesRules";
import { callRecordings } from "./schema";
import type { MeetingNotesApplyRequest, MeetingNotesStatus, MeetingNotesSuggestedStage } from "./types";

type RecordingRow = typeof callRecordings.$inferSelect;

const MODEL_TIMEOUT_MS = 120_000;
const MAX_OUTPUT_TOKENS = 6_000;
const SUMMARY_MAX_CHARS = 8_000;
const ERROR_MAX_CHARS = 500;
/** Fathom allows as few as 30 heavy requests a minute: one transcript every 2.1 s per process. */
const TRANSCRIPT_SPACING_MS = 2_100;
const DO_NOT_CONTACT_KEY = "do_not_contact";

function errorMessage(error: unknown): string {
  return truncateText(error instanceof Error ? error.message : String(error), ERROR_MAX_CHARS);
}

async function loadRecording(recordingId: string): Promise<RecordingRow> {
  const [row] = await db.select().from(callRecordings)
    .where(and(inOrg(callRecordings), eq(callRecordings.id, recordingId))).limit(1);
  if (!row) throw new CrmNotFoundError("Call recording", recordingId);
  return row;
}

async function updateRecording(recordingId: string, set: Partial<typeof callRecordings.$inferInsert>): Promise<void> {
  await db.update(callRecordings).set({ ...set, updatedAt: new Date() })
    .where(and(inOrg(callRecordings), eq(callRecordings.id, recordingId)));
}

async function organizationTimeZone(): Promise<string> {
  try {
    return (await channelRules("general")).timeZone ?? "UTC";
  } catch {
    return "UTC";
  }
}

function localDate(timeZone: string, at: Date): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
  } catch {
    return at.toISOString().slice(0, 10);
  }
}

function localDateTime(timeZone: string, at: Date): string {
  try {
    return new Intl.DateTimeFormat("en-GB", { timeZone, dateStyle: "medium", timeStyle: "short" }).format(at);
  } catch {
    return at.toISOString();
  }
}

// --- the transcript -----------------------------------------------------------------

let lastTranscriptAt = 0;

async function spaceTranscriptRequests(): Promise<void> {
  const wait = lastTranscriptAt + TRANSCRIPT_SPACING_MS - Date.now();
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  lastTranscriptAt = Date.now();
}

/**
 * The trimmed transcript, read from Fathom the first time and kept. Fathom
 * having none (404) is remembered too; a failure (no key, rate limit, Fathom
 * down) leaves it to be tried again next time and the notes go on without.
 */
async function transcriptOf(recording: RecordingRow): Promise<string | null> {
  if (recording.transcriptFetched) return recording.transcriptText;
  const connection = recording.connectionId ? await getConnectionById(recording.connectionId) : null;
  const credentials = connection && connection.status !== "revoked" ? fathomCredentialsOf(connection) : null;
  if (!credentials) return null;
  try {
    await spaceTranscriptRequests();
    const items = await getFathomTranscript(credentials.apiKey, recording.providerRecordingId);
    const text = formatTranscript(items);
    const kept = text ? trimTranscript(text) : null;
    await updateRecording(recording.id, { transcriptFetched: true, transcriptText: kept });
    return kept;
  } catch (error) {
    if (error instanceof FathomApiError && error.status === 404) {
      await updateRecording(recording.id, { transcriptFetched: true, transcriptText: null });
      return null;
    }
    console.warn(`[meeting-notes] recording ${recording.id}: transcript not read: ${errorMessage(error)}`);
    return null;
  }
}

// --- the lead's context -------------------------------------------------------------

type LeadContext = {
  recordId: string;
  json: Record<string, unknown>;
  validation: NotesValidationContext;
};

/** Every active stage of the organization's active pipelines, Do Not Contact left out (a person decides that). */
async function allStageOptions(): Promise<(NotesStageOption & { handoffSubcategoryId: string | null })[]> {
  const rows = await db
    .select({
      id: crmSubcategories.id,
      key: crmSubcategories.key,
      name: crmSubcategories.name,
      pipelineId: crmSubcategories.pipelineId,
      pipelineName: crmPipelines.name,
      categoryKey: crmSubcategories.categoryKey,
      stageRank: crmSubcategories.stageRank,
      handoffSubcategoryId: crmSubcategories.handoffSubcategoryId,
    })
    .from(crmSubcategories)
    .innerJoin(crmPipelines, eq(crmPipelines.id, crmSubcategories.pipelineId))
    .where(and(inOrg(crmPipelines), eq(crmPipelines.active, true), eq(crmSubcategories.active, true)))
    .orderBy(asc(crmPipelines.position), asc(crmSubcategories.sortOrder));
  return rows.filter((row) => row.key !== DO_NOT_CONTACT_KEY).map((row) => ({
    id: row.id,
    name: row.name,
    pipelineId: row.pipelineId,
    pipelineName: row.pipelineName,
    categoryKey: row.categoryKey,
    stageRank: row.stageRank,
    handoffSubcategoryId: row.handoffSubcategoryId,
  }));
}

type RecordForStage = { id: string; pipelineId: string; subcategoryId: string | null; categoryKey: string | null };

async function currentStageOf(record: RecordForStage, stages: Awaited<ReturnType<typeof allStageOptions>>): Promise<NotesCurrentStage> {
  const [current] = record.subcategoryId
    ? await db.select({ stageRank: crmSubcategories.stageRank }).from(crmSubcategories).where(eq(crmSubcategories.id, record.subcategoryId)).limit(1)
    : [];
  const byId = new Map(stages.map((stage) => [stage.id, stage]));
  const handoffPipelineIds = [...new Set(stages
    .filter((stage) => stage.pipelineId === record.pipelineId && stage.handoffSubcategoryId)
    .map((stage) => byId.get(stage.handoffSubcategoryId!)?.pipelineId)
    .filter((id): id is string => Boolean(id) && id !== record.pipelineId))];
  return {
    pipelineId: record.pipelineId,
    subcategoryId: record.subcategoryId,
    categoryKey: record.categoryKey,
    stageRank: current?.stageRank ?? null,
    handoffPipelineIds,
  };
}

async function leadRecordIdOf(recording: RecordingRow): Promise<string | null> {
  if (recording.crmRecordId) return recording.crmRecordId;
  if (!recording.personId) return null;
  return (await findPersonCrmRecord(db, recording.personId))?.id ?? null;
}

async function leadContext(recordId: string): Promise<LeadContext | null> {
  const [row] = await db
    .select({ record: crmRecords, person: people, companyName: companies.name, companyDomain: companies.domain })
    .from(crmRecords)
    .innerJoin(people, and(eq(people.id, crmRecords.personId), inOrg(people)))
    .leftJoin(companies, and(eq(companies.id, people.companyId), inOrg(companies)))
    .where(and(inOrg(crmRecords), eq(crmRecords.id, recordId)))
    .limit(1);
  if (!row) return null;
  const { record, person } = row;
  const [stages, fields, messages] = await Promise.all([
    allStageOptions(),
    listDealFields({ pipelineId: record.pipelineId }),
    db
      .select({ direction: crmConversationMessages.direction, channel: crmConversationMessages.channel, subject: crmConversationMessages.subject, bodyText: crmConversationMessages.bodyText, sentAt: crmConversationMessages.sentAt })
      .from(crmConversationMessages)
      .innerJoin(crmConversations, eq(crmConversations.id, crmConversationMessages.conversationId))
      .where(and(inOrg(crmConversations), eq(crmConversations.crmRecordId, record.id)))
      .orderBy(desc(crmConversationMessages.sentAt))
      .limit(NOTES_MESSAGES_MAX),
  ]);
  const current = await currentStageOf(record, stages);
  const stageOptions: NotesStageOption[] = stageOptionsFor(current, stages).map((stage) => ({
    id: stage.id,
    name: stage.name,
    pipelineId: stage.pipelineId,
    pipelineName: stage.pipelineName,
    categoryKey: stage.categoryKey,
    stageRank: stage.stageRank,
  }));
  const currentStage = stages.find((stage) => stage.id === record.subcategoryId);
  const currentValues = (record.custom ?? {}) as Record<string, unknown>;
  const name = person.fullName?.trim() || [person.firstName, person.lastName].filter(Boolean).join(" ").trim() || person.email || "Unknown";
  return {
    recordId: record.id,
    validation: { stageOptions, fields, currentValues },
    json: {
      name,
      email: person.email,
      title: person.title,
      company: row.companyName ?? null,
      companyDomain: row.companyDomain ?? null,
      currentStage: currentStage ? { id: currentStage.id, name: currentStage.name, pipelineName: currentStage.pipelineName } : null,
      stageOptions: stageOptions.map((stage) => ({ id: stage.id, name: stage.name, pipelineName: stage.pipelineName })),
      dealFields: fields.map((field) => ({
        key: field.key,
        name: field.name,
        type: field.type,
        ...(field.config.options ? { options: field.config.options } : {}),
        ...(field.config.currency ? { currency: field.config.currency } : {}),
        currentValue: currentValues[field.key] ?? null,
      })),
      latestMessages: messages.reverse().map((message) => ({
        from: message.direction === "inbound" ? "them" : "us",
        channel: message.channel,
        sentAt: message.sentAt.toISOString(),
        ...(message.subject ? { subject: message.subject } : {}),
        text: messageExcerpt(withoutQuotedHistory(message.bodyText ?? "")),
      })),
    },
  };
}

// --- generating ---------------------------------------------------------------------

/**
 * (Re)writes the notes of one recording now. Must run in the organization's
 * scope. Never throws for a failed generation: the row says failed, with the
 * error. Returns the status it ended in.
 */
export async function generateRecordingNotes(recordingId: string, now: Date = new Date()): Promise<MeetingNotesStatus> {
  let recording = await loadRecording(recordingId);
  await updateRecording(recording.id, { aiNotesStatus: "pending", aiNotesError: null });
  try {
    // Tokens: Fathom's summary and action items already digest the call, so
    // the transcript (≈10× the size) is read and sent only for a call that
    // has no summary.
    const transcript = recording.summaryMarkdown?.trim() ? null : await transcriptOf(recording);
    recording = await loadRecording(recordingId);
    if (!transcript && !recording.summaryMarkdown?.trim() && !recording.actionItems.length) {
      await updateRecording(recording.id, { aiNotesStatus: "skipped", aiNotesError: "Fathom has no transcript or summary for this call", aiNotesAt: now });
      return "skipped";
    }

    const recordId = await leadRecordIdOf(recording);
    const lead = recordId ? await leadContext(recordId) : null;
    const timeZone = await organizationTimeZone();
    const startedAt = recordingStartedAt(recording);
    const endedAt = recordingEndedAt(recording);
    const meetingJson = {
      title: recording.title,
      startedAt: startedAt ? `${startedAt.toISOString()} (${localDateTime(timeZone, startedAt)})` : null,
      durationMinutes: startedAt && endedAt ? Math.max(0, Math.round((endedAt.getTime() - startedAt.getTime()) / 60_000)) : null,
      recordedBy: recording.recordedByEmail,
      ourSide: recording.invitees.filter((invitee) => !invitee.external).map((invitee) => invitee.name ?? invitee.email),
      theirSide: recording.invitees.filter((invitee) => invitee.external).map((invitee) => ({ name: invitee.name, email: invitee.email })),
      recorderSummary: recording.summaryMarkdown ? truncateText(recording.summaryMarkdown, SUMMARY_MAX_CHARS) : null,
      recorderActionItems: recording.actionItems.map((item) => ({ description: item.description, assignee: item.assigneeName ?? item.assigneeEmail, completed: item.completed })),
    };

    const [system, userTemplate, tool] = await Promise.all([
      getPromptTemplate("meetings/call-notes"),
      getPromptTemplate("meetings/call-notes-user"),
      getPrompt("meetings/call-notes-tool"),
    ]);
    const userPrompt = fillPrompt(userTemplate.text, {
      today: localDate(timeZone, now),
      time_zone: timeZone,
      has_lead: Boolean(lead),
      lead_json: lead ? JSON.stringify(lead.json, null, 2) : "",
      meeting_json: JSON.stringify(meetingJson, null, 2),
      has_transcript: Boolean(transcript),
      transcript_trimmed: Boolean(transcript?.includes("characters of the middle of the call cut")),
      transcript: transcript ?? "",
    });
    const completion = await completeStructuredWithOpenRouter({
      timeoutMs: MODEL_TIMEOUT_MS,
      systemPrompt: system.text,
      userPrompt,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      jsonSchema: meetingNotesJsonSchema(),
      schemaName: "meeting_call_notes",
      schemaDescription: tool.text,
      accept: (output) => { parseNotesOutput(output); },
      trace: {
        name: "meeting-call-notes",
        prompts: [system, userTemplate, tool],
        metadata: { recordingId: recording.id, crmRecordId: lead?.recordId ?? null, hasTranscript: Boolean(transcript) },
      },
    });
    const notes = validateMeetingNotes(
      parseNotesOutput(completion.text),
      lead?.validation ?? { stageOptions: [], fields: [], currentValues: {} },
    );
    await updateRecording(recording.id, {
      aiNotes: notes,
      aiNotesStatus: "ready",
      aiNotesError: null,
      aiNotesAt: new Date(),
      aiNotesModel: completion.model,
      aiNotesRecordId: lead?.recordId ?? null,
    });
    return "ready";
  } catch (error) {
    if (error instanceof CrmNotFoundError) throw error;
    console.warn(`[meeting-notes] recording ${recordingId}: notes failed: ${errorMessage(error)}`);
    await updateRecording(recordingId, { aiNotesStatus: "failed", aiNotesError: errorMessage(error), aiNotesAt: new Date() }).catch(() => undefined);
    return "failed";
  }
}

let backgroundChain: Promise<void> = Promise.resolve();
const backgroundQueued = new Set<string>();

/**
 * Notes are written on click by default (tokens): the automatic writing after
 * a new recording or a link runs only with MEETING_NOTES_AUTO=on, and
 * PAUSE_MEETING_NOTES=true stops it even then. "Write notes" / "Rewrite
 * notes" (the notes route) and the backfill script always run.
 */
export function meetingNotesPaused(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.MEETING_NOTES_AUTO !== "on" || env.PAUSE_MEETING_NOTES === "true";
}

/**
 * Writes the notes in the background, one recording at a time per process
 * (Fathom's rate limit and the model's), never failing the caller. Marks the
 * row pending first so the page shows it. In the organization's scope.
 */
export async function requestRecordingNotes(recordingId: string): Promise<boolean> {
  if (meetingNotesPaused() || backgroundQueued.has(recordingId)) return false;
  const organizationId = currentOrganizationId();
  backgroundQueued.add(recordingId);
  try {
    await updateRecording(recordingId, { aiNotesStatus: "pending", aiNotesError: null });
  } catch (error) {
    backgroundQueued.delete(recordingId);
    console.warn(`[meeting-notes] recording ${recordingId}: not queued: ${errorMessage(error)}`);
    return false;
  }
  backgroundChain = backgroundChain
    .then(() => runInOrganization(organizationId, () => generateRecordingNotes(recordingId)))
    .then(() => undefined, (error: unknown) => {
      console.warn(`[meeting-notes] recording ${recordingId}: ${errorMessage(error)}`);
    })
    .finally(() => {
      backgroundQueued.delete(recordingId);
    });
  return true;
}

/** After a recording is processed: a call with someone outside the team, after Fathom was connected, that has no notes yet. */
export function wantsNotesAfterProcessing(recording: Pick<RecordingRow, "historical" | "externalEmails" | "aiNotesStatus">): boolean {
  return !recording.historical && recording.externalEmails.length > 0 && recording.aiNotesStatus === null;
}

/**
 * After a link: notes written (or being written, or left pending by a
 * restart) for no lead, or for another one, are written again with this
 * lead's context. A recording never given notes waits for the backfill.
 */
export function wantsNotesAfterLink(recording: Pick<RecordingRow, "aiNotesStatus" | "aiNotesRecordId">, recordId: string): boolean {
  if (recording.aiNotesStatus === null) return false;
  return recording.aiNotesRecordId !== recordId;
}

// --- applying -----------------------------------------------------------------------

export type ApplyActor = { actorRef: string };

async function applyStage(recordId: string, stage: MeetingNotesSuggestedStage, callTitle: string | null, actor: ApplyActor): Promise<void> {
  const [record] = await db.select().from(crmRecords).where(and(inOrg(crmRecords), eq(crmRecords.id, recordId))).limit(1);
  if (!record) throw new CrmNotFoundError("CRM record", recordId);
  if (record.subcategoryId === stage.subcategoryId) return;
  const stages = await allStageOptions();
  const target = stages.find((candidate) => candidate.id === stage.subcategoryId);
  if (!target) throw new CrmConflictError(`${stage.name} is no longer an active stage`);
  if (!stageMoveAllowed(await currentStageOf(record, stages), target)) {
    throw new CrmConflictError(`The lead has moved since the call; ${stage.name} would move it backwards`);
  }
  const note = truncateText(`After the call${callTitle ? ` "${callTitle}"` : ""}: ${stage.why || `moved to ${stage.name}`}`, 2_000);
  if (target.pipelineId !== record.pipelineId) {
    await moveRecordToPipeline({ recordId, targetSubcategoryId: target.id, expectedContextVersion: record.contextVersion, note, actorRef: actor.actorRef });
    return;
  }
  if (record.latestInboundMessageId) {
    await changeRecordStage({
      recordId,
      categoryKey: target.categoryKey as CrmCategoryKey,
      subcategoryId: target.id,
      expectedContextVersion: record.contextVersion,
      next: "follow_up",
      note,
      actorRef: actor.actorRef,
    });
    return;
  }
  // A lead met only through meetings or calls: no reply to continue from.
  await withCrmTransaction(async (tx) => {
    const locked = await lockCrmRecord(tx, recordId);
    await setStageWithoutReplyInTransaction(tx, locked, {
      categoryKey: target.categoryKey as CrmCategoryKey,
      subcategoryId: target.id,
      doNotContact: false,
      source: "human",
      actorType: "authenticated_operator",
      actorRef: actor.actorRef,
      reason: note,
      doNotContactReason: "",
      eventMeta: { via: "meeting_notes" },
      interruptReason: "stage_set_from_meeting_notes",
      workflowReason: note,
    });
  });
}

async function saveApplied(recordingId: string, done: { tasks: string[]; stage: boolean; fields: string[] }): Promise<void> {
  if (!done.tasks.length && !done.stage && !done.fields.length) return;
  await db.transaction(async (tx) => {
    const [row] = await tx.select({ aiNotes: callRecordings.aiNotes }).from(callRecordings)
      .where(and(inOrg(callRecordings), eq(callRecordings.id, recordingId))).limit(1).for("update");
    const notes = readStoredNotes(row?.aiNotes);
    if (!notes) return;
    await tx.update(callRecordings).set({ aiNotes: mergeApplied(notes, done), updatedAt: new Date() })
      .where(and(inOrg(callRecordings), eq(callRecordings.id, recordingId)));
  });
}

/**
 * POST /api/meetings/recordings/:id/apply. Fields first, then tasks, then
 * the stage (a stage move may start a sequence; the rest is plain data).
 * Whatever went through is recorded even when a later part is refused, and
 * the refusal is rethrown. Applying a part twice does nothing.
 */
export async function applyRecordingNotes(recordingId: string, request: MeetingNotesApplyRequest, actor: ApplyActor, now: Date = new Date()): Promise<void> {
  const recording = await loadRecording(recordingId);
  const notes = recording.aiNotesStatus === "ready" ? readStoredNotes(recording.aiNotes) : null;
  if (!notes) throw new CrmConflictError("The notes of this call are not ready");
  const recordId = recording.crmRecordId;
  if (!recordId) throw new CrmConflictError("Link this meeting to a lead first");
  const plan = planApply(notes, request);
  if (!plan.ok) throw new CrmConfigurationValidationError(plan.error);

  const done = { tasks: [] as string[], stage: false, fields: [] as string[] };
  try {
    if (plan.value.fields.length) {
      await setRecordFieldValues(
        recordId,
        Object.fromEntries(plan.value.fields.map((field) => [field.key, field.value])),
        { actorRef: actor.actorRef, actorType: "authenticated_operator" },
      );
      done.fields.push(...plan.value.fields.map((field) => field.key));
    }
    if (plan.value.tasks.length) {
      const timeZone = await organizationTimeZone();
      const titles = plan.value.tasks.map((step) => step.title);
      const open = await db.select({ title: crmRecordTasks.title }).from(crmRecordTasks)
        .where(and(inOrg(crmRecordTasks), eq(crmRecordTasks.crmRecordId, recordId), eq(crmRecordTasks.status, "open"), inArray(crmRecordTasks.title, titles)));
      const taken = new Set(open.map((row) => row.title));
      for (const step of plan.value.tasks) {
        if (!taken.has(step.title)) {
          await createRecordTask(
            recordId,
            {
              title: step.title,
              dueAt: stepDueAt(step.dueInDays, timeZone, now),
              notes: [step.why, recording.shareUrl ?? recording.url].filter(Boolean).join("\n") || null,
            },
            { actorType: "authenticated_operator", actorRef: actor.actorRef },
          );
          taken.add(step.title);
        }
        done.tasks.push(step.id);
      }
    }
    if (plan.value.stage) {
      await applyStage(recordId, plan.value.stage, recording.title, actor);
      done.stage = true;
    }
  } finally {
    await saveApplied(recording.id, done);
  }
}

/** Recordings the backfill would write notes for: processed, with someone outside the team, notes not ready. Oldest first. */
export async function recordingsNeedingNotes(limit: number) {
  return db
    .select({
      id: callRecordings.id,
      title: callRecordings.title,
      aiNotesStatus: callRecordings.aiNotesStatus,
      transcriptFetched: callRecordings.transcriptFetched,
      crmRecordId: callRecordings.crmRecordId,
      personId: callRecordings.personId,
      recordingStartAt: callRecordings.recordingStartAt,
      scheduledStartAt: callRecordings.scheduledStartAt,
      historical: callRecordings.historical,
    })
    .from(callRecordings)
    .where(and(
      inOrg(callRecordings),
      isNotNull(callRecordings.processedAt),
      sql`cardinality(${callRecordings.externalEmails}) > 0`,
      sql`${callRecordings.aiNotesStatus} is distinct from 'ready'`,
    ))
    .orderBy(asc(callRecordings.createdAt))
    .limit(limit);
}
