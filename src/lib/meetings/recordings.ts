import "server-only";

/**
 * Fathom recordings reach the lead (docs/crm/meetings-integrations-plan.md,
 * "Fathom" → "Processing"). A recording (from the webhook, the backfill or
 * the hourly reconciliation, fathomSync.ts) is upserted into
 * `call_recordings` by its Fathom recording id, then processed:
 *
 * - Only a call with someone outside the team (Fathom's is_external and the
 *   organization's own domains) counts; an internal call is just stored.
 * - It is matched to the CRM meeting it was (a calendar event sharing an
 *   outside email and starting within 30 min, or the same call link; a
 *   Cal.com meeting by its person's email), else to the person by invitee
 *   email / company domain (matching.ts) and their record — created, and put
 *   at Meeting Done, for a person with none when the call is not history.
 * - Always: the recording is linked (person, record, meeting, event),
 *   crm_meetings.recording_id is set, and the record's history gets one
 *   `call.recorded` event (title, when, share link, summary ≤ 4,000 chars,
 *   action items) — written once, never doubled, when re-processed.
 * - The matched meeting's unanswered "Did they show up?" is answered
 *   "showed" by Fathom, history included (answerMeetingOutcome,
 *   outcome_source 'fathom': Meeting Done and its hand-off follow).
 * - Not historical (it ended after Fathom was connected): open action items
 *   for our side become tasks, due
 *   10:00 the next day in the organization's time zone, once per (record,
 *   title).
 *
 * Re-processing changes nothing that is already done. Runs inside the
 * organization's scope.
 */
import { and, desc, eq, gte, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { listOrgMembers } from "@/lib/auth/members";
import { users } from "@/lib/auth/schema";
import { channelRules } from "@/lib/channels/rules.server";
import { appendCrmEvent } from "@/lib/crm/events";
import { answerMeetingOutcome, stageMeetingOnlyRecordInTransaction } from "@/lib/crm/meetings";
import { findPersonCrmRecord, getOrCreateCrmRecordForCall, lockCrmRecord } from "@/lib/crm/records";
import { CrmConflictError, CrmNotFoundError, withCrmTransaction } from "@/lib/crm/repository";
import { crmEvents, crmMeetings, crmRecordTasks, crmRecords } from "@/lib/crm/schema";
import { createRecordTask } from "@/lib/crm/tasks";
import { people } from "@/lib/leads/schema";
import { StaleCrmContextError } from "@/lib/crm/stateMachine";
import { currentOrganizationId, inOrg } from "@/lib/tenancy/scope";
import type { MemberConnection } from "./connections";
import {
  CALL_RECORDED_EVENT,
  callRecordedEventData,
  isHistoricalRecording,
  nextDayAtTen,
  pickRecordingMeeting,
  recordingEndedAt,
  recordingStartedAt,
  recordingTaskTitle,
  taskActionItems,
  type ParsedRecording,
  type RecordingMeetingCandidate,
} from "./fathomRules";
import { fillMissingPersonNames, matchPersonForEmails } from "./matching";
import { requestRecordingNotes, wantsNotesAfterProcessing } from "./notes";
import { linkRecordingToCalendarEvent } from "./recordingEvents";
import { readStoredNotes } from "./notesRules";
import { internalDomainsFrom } from "./rules";
import { calendarEvents, callRecordings, memberConnections } from "./schema";
import type { EarlierMeetingView, RecordCallsResponse, RecordedCallView } from "./types";

export type CallRecordingRow = typeof callRecordings.$inferSelect;

export type RecordingOutcome =
  /** Nobody from outside the team on it. */
  | "internal"
  /** Nobody on it is in AgentSDR. */
  | "unmatched"
  /** Matched and written on the lead. */
  | "matched";

const ACTOR = "Fathom";
/** Calendar meetings this far either side of the call are looked at. */
const CANDIDATE_WINDOW_MS = 12 * 60 * 60 * 1000;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Stores one Fathom recording, idempotent by its recording id. A later copy
 * never loses what an earlier one had (a summary, action items), and a
 * recording any connection saw as new stays new (two of the team may both
 * receive a shared recording). Returns the row id.
 */
export async function upsertRecording(connection: Pick<MemberConnection, "id" | "connectedAt">, parsed: ParsedRecording): Promise<string> {
  const historical = isHistoricalRecording(recordingEndedAt(parsed), connection.connectedAt);
  const values = {
    title: parsed.title,
    scheduledStartAt: parsed.scheduledStartAt,
    scheduledEndAt: parsed.scheduledEndAt,
    recordingStartAt: parsed.recordingStartAt,
    recordingEndAt: parsed.recordingEndAt,
    url: parsed.url,
    shareUrl: parsed.shareUrl,
    meetingUrl: parsed.meetingUrl,
    recordedByEmail: parsed.recordedByEmail,
    invitees: parsed.invitees,
    externalEmails: parsed.externalEmails,
    summaryMarkdown: parsed.summaryMarkdown,
    actionItems: parsed.actionItems,
  };
  const [row] = await db
    .insert(callRecordings)
    .values({
      organizationId: currentOrganizationId(),
      connectionId: connection.id,
      provider: "fathom",
      providerRecordingId: parsed.providerRecordingId,
      historical,
      ...values,
    })
    .onConflictDoUpdate({
      target: [callRecordings.organizationId, callRecordings.provider, callRecordings.providerRecordingId],
      set: {
        ...values,
        connectionId: sql`coalesce(${callRecordings.connectionId}, excluded.connection_id)`,
        summaryMarkdown: sql`coalesce(excluded.summary_markdown, ${callRecordings.summaryMarkdown})`,
        actionItems: sql`case when jsonb_array_length(excluded.action_items) > 0 then excluded.action_items else ${callRecordings.actionItems} end`,
        historical: sql`${callRecordings.historical} and excluded.historical`,
        updatedAt: new Date(),
      },
    })
    .returning({ id: callRecordings.id });
  return row.id;
}

async function loadRecording(recordingId: string): Promise<CallRecordingRow | null> {
  const [row] = await db
    .select()
    .from(callRecordings)
    .where(and(inOrg(callRecordings), eq(callRecordings.id, recordingId)))
    .limit(1);
  return row ?? null;
}

async function markProcessed(recordingId: string, set: Partial<typeof callRecordings.$inferInsert> = {}): Promise<void> {
  const now = new Date();
  await db
    .update(callRecordings)
    .set({ ...set, processedAt: now, updatedAt: now })
    .where(and(inOrg(callRecordings), eq(callRecordings.id, recordingId)));
}

/** The CRM meetings around the call, with what their calendar events (or person) say about who was on them. */
async function meetingCandidates(recording: CallRecordingRow): Promise<RecordingMeetingCandidate[]> {
  const at = recording.scheduledStartAt ?? recording.recordingStartAt;
  if (!at) return [];
  const rows = await db
    .select({
      meetingId: crmMeetings.id,
      recordId: crmMeetings.crmRecordId,
      ownEventId: crmMeetings.calendarEventId,
      status: crmMeetings.status,
      startAt: crmMeetings.startAt,
      personEmail: people.email,
      eventId: calendarEvents.id,
      eventEmails: calendarEvents.externalEmails,
      eventUrl: calendarEvents.meetingUrl,
    })
    .from(crmMeetings)
    .innerJoin(crmRecords, and(eq(crmRecords.id, crmMeetings.crmRecordId), inOrg(crmRecords)))
    .leftJoin(people, and(eq(people.id, crmMeetings.personId), inOrg(people)))
    .leftJoin(calendarEvents, and(
      inOrg(calendarEvents),
      or(eq(calendarEvents.id, crmMeetings.calendarEventId), eq(calendarEvents.crmMeetingId, crmMeetings.id)),
    ))
    .where(and(
      inOrg(crmMeetings),
      gte(crmMeetings.startAt, new Date(at.getTime() - CANDIDATE_WINDOW_MS)),
      lte(crmMeetings.startAt, new Date(at.getTime() + CANDIDATE_WINDOW_MS)),
    ));
  const byMeeting = new Map<string, RecordingMeetingCandidate & { emails: Set<string> }>();
  for (const row of rows) {
    let candidate = byMeeting.get(row.meetingId);
    if (!candidate) {
      candidate = {
        meetingId: row.meetingId,
        recordId: row.recordId,
        calendarEventId: row.ownEventId ?? row.eventId ?? null,
        startAt: row.startAt,
        externalEmails: [],
        meetingUrl: null,
        cancelled: row.status === "cancelled",
        emails: new Set<string>(),
      };
      byMeeting.set(row.meetingId, candidate);
    }
    const personEmail = row.personEmail?.trim().toLowerCase();
    if (personEmail) candidate.emails.add(personEmail);
    for (const email of row.eventEmails ?? []) candidate.emails.add(email);
    if (!candidate.meetingUrl && row.eventUrl) candidate.meetingUrl = row.eventUrl;
    if (!candidate.calendarEventId && row.eventId) candidate.calendarEventId = row.eventId;
  }
  return [...byMeeting.values()].map(({ emails, ...candidate }) => ({ ...candidate, externalEmails: [...emails] }));
}

/** The org member with this email, for a task's assignee. */
async function memberIdsByEmail(): Promise<{ byEmail: Map<string, string>; internalDomains: Set<string> }> {
  const members = await listOrgMembers();
  return {
    byEmail: new Map(members.map((member) => [member.email.trim().toLowerCase(), member.userId])),
    internalDomains: internalDomainsFrom(members.map((member) => member.email)),
  };
}

async function organizationTimeZone(): Promise<string> {
  try {
    return (await channelRules("general")).timeZone ?? "UTC";
  } catch {
    return "UTC";
  }
}

/** Processings running in this process: the webhook and a sync never work one recording at once here. */
const running = new Set<string>();

/** Matches one stored recording and writes it on the lead. Idempotent. */
export async function processRecording(recordingId: string, now: Date = new Date()): Promise<RecordingOutcome> {
  if (running.has(recordingId)) return "matched";
  running.add(recordingId);
  let outcome: RecordingOutcome;
  try {
    outcome = await processRecordingOnce(recordingId, now);
  } finally {
    running.delete(recordingId);
  }
  if (outcome !== "internal") {
    await linkCalendarEventQuietly(recordingId);
    await queueNotesIfNew(recordingId);
  }
  return outcome;
}

/**
 * The calendar event the call was, when it matched no CRM meeting (history
 * included): so the meetings log shows the meeting once. Changes nothing on
 * the lead; never fails processing.
 */
async function linkCalendarEventQuietly(recordingId: string): Promise<void> {
  try {
    await linkRecordingToCalendarEvent(recordingId);
  } catch (error) {
    console.warn(`[fathom] recording ${recordingId}: calendar event not linked: ${errorMessage(error)}`);
  }
}

/** A new call with someone outside the team gets AI notes in the background (notes.ts); never fails processing. */
async function queueNotesIfNew(recordingId: string): Promise<void> {
  try {
    const recording = await loadRecording(recordingId);
    if (recording && wantsNotesAfterProcessing(recording)) await requestRecordingNotes(recordingId);
  } catch (error) {
    console.warn(`[fathom] recording ${recordingId}: notes not queued: ${errorMessage(error)}`);
  }
}

async function processRecordingOnce(recordingId: string, now: Date): Promise<RecordingOutcome> {
  const recording = await loadRecording(recordingId);
  if (!recording) throw new CrmNotFoundError("Call recording", recordingId);
  if (!recording.externalEmails.length) {
    await markProcessed(recording.id);
    return "internal";
  }

  const external = new Set(recording.externalEmails);
  await fillMissingPersonNames(recording.invitees.filter((invitee) => external.has(invitee.email))).catch((error) => {
    console.warn(`[fathom] recording ${recording.id}: names not filled: ${errorMessage(error)}`);
  });

  // 1. The CRM meeting it was.
  const meeting = pickRecordingMeeting(
    {
      externalEmails: recording.externalEmails,
      scheduledStartAt: recording.scheduledStartAt,
      recordingStartAt: recording.recordingStartAt,
      meetingUrl: recording.meetingUrl,
    },
    await meetingCandidates(recording),
  );

  // 2. Else the person, and their record.
  let personId: string | null = null;
  let recordId: string | null = meeting?.recordId ?? null;
  if (!recordId) {
    personId = recording.personId ?? (await matchPersonForEmails(recording.externalEmails));
    if (!personId) {
      await markProcessed(recording.id);
      return "unmatched";
    }
  }

  const endedAt = recordingEndedAt(recording) ?? now;

  // 3. Link it, and write it on the lead's history (once).
  const linked = await withCrmTransaction(async (tx) => {
    await tx
      .select({ id: callRecordings.id })
      .from(callRecordings)
      .where(and(inOrg(callRecordings), eq(callRecordings.id, recording.id)))
      .for("update");
    if (!recordId && personId) {
      const existing = await findPersonCrmRecord(tx, personId);
      if (existing) {
        recordId = existing.id;
      } else if (!recording.historical) {
        const { record } = await getOrCreateCrmRecordForCall(tx, { personId, cause: "first_meeting", actorType: "integration", actorRef: ACTOR });
        recordId = record.id;
        await stageMeetingOnlyRecordInTransaction(tx, record.id, { endAt: endedAt }, { actorType: "integration", actorRef: ACTOR }, now);
      }
    }
    const record = recordId ? await lockCrmRecord(tx, recordId) : null;
    const eventPersonId = record?.personId ?? personId;
    if (!eventPersonId) return null;
    await writeRecordingOnLeadInTransaction(tx, recording, { record, personId: eventPersonId, meeting }, now);
    return { recordId: record?.id ?? null, closed: record?.workflowState === "closed" };
  });

  if (!linked) {
    await markProcessed(recording.id);
    return "unmatched";
  }

  // 4. A recording proves the meeting took place: an unanswered "Did they
  // show up?" is answered whenever the call was recorded (history too — an
  // open question is still open). Action items become tasks only for calls
  // after Fathom was connected; older ones stay on the history.
  if (linked.recordId && meeting && !meeting.cancelled) {
    await answerShowedIfOpen(linked.recordId, meeting.meetingId, now);
  }
  if (!recording.historical && linked.recordId && !linked.closed) {
    await createActionItemTasks(linked.recordId, recording, now);
  }
  await markProcessed(recording.id);
  return "matched";
}

type LeadRecord = Awaited<ReturnType<typeof lockCrmRecord>>;

/**
 * Links the recording to its lead (person, record, meeting, event), points
 * the meeting at it, and puts the call on the lead's history once
 * (`call.recorded`, never doubled). In the caller's transaction, with the
 * recording row locked by the caller.
 */
async function writeRecordingOnLeadInTransaction(
  tx: Parameters<Parameters<typeof withCrmTransaction>[0]>[0],
  recording: CallRecordingRow,
  lead: { record: LeadRecord | null; personId: string; meeting: { meetingId: string; calendarEventId: string | null } | null },
  now: Date,
): Promise<void> {
  const { record, meeting } = lead;
  const eventPersonId = lead.personId;
  const startedAt = recordingStartedAt(recording);
  const endedAt = recordingEndedAt(recording) ?? now;
  await tx
    .update(callRecordings)
    .set({
      personId: eventPersonId,
      crmRecordId: record?.id ?? null,
      // A meeting found now replaces the link; none keeps what the recording had (a calendar event of history).
      crmMeetingId: meeting?.meetingId ?? recording.crmMeetingId,
      calendarEventId: meeting?.calendarEventId ?? recording.calendarEventId,
      updatedAt: new Date(),
    })
    .where(and(inOrg(callRecordings), eq(callRecordings.id, recording.id)));
  if (meeting) {
    await tx
      .update(crmMeetings)
      .set({ recordingId: recording.id, updatedAt: new Date() })
      .where(and(inOrg(crmMeetings), eq(crmMeetings.id, meeting.meetingId), or(isNull(crmMeetings.recordingId), eq(crmMeetings.recordingId, recording.id))));
  }

  const toData = callRecordedEventData({
    id: recording.id,
    title: recording.title,
    startedAt,
    shareUrl: recording.shareUrl ?? recording.url,
    summaryMarkdown: recording.summaryMarkdown,
    actionItems: recording.actionItems,
  });
  const [existingEvent] = await tx
    .select({ id: crmEvents.id })
    .from(crmEvents)
    .where(and(
      inOrg(crmEvents),
      eq(crmEvents.eventType, CALL_RECORDED_EVENT),
      eq(crmEvents.personId, eventPersonId),
      sql`${crmEvents.toData}->>'recordingId' = ${recording.id}`,
    ))
    .orderBy(desc(crmEvents.createdAt))
    .limit(1);
  // crm_events is append-only (a trigger refuses UPDATE): once the call is on
  // the history it stays as written. A later, fuller copy of the recording
  // still lands in call_recordings, which the record's calls card reads.
  if (!existingEvent) {
    await appendCrmEvent(tx, {
      personId: eventPersonId,
      crmRecordId: record?.id ?? null,
      pipelineId: record?.pipelineId ?? null,
      eventType: CALL_RECORDED_EVENT,
      actorType: "integration",
      actorRef: ACTOR,
      toData,
      meta: { provider: "fathom", providerRecordingId: recording.providerRecordingId, historical: recording.historical },
      contextVersion: record?.contextVersion ?? null,
      // Dated when the call ended, so the history reads in the order things happened.
      createdAt: endedAt.getTime() <= now.getTime() ? endedAt : undefined,
    });
  }
}

/**
 * A person linked the meeting to a lead from the meetings log
 * (logLinks.ts): the recording joins that record (and the meeting, when the
 * meeting has one), the call goes on the record's history once, an open
 * "Did they show up?" is answered by Fathom, and — for a call after Fathom
 * was connected — our open action items become tasks. Idempotent.
 */
export async function linkRecordingToRecord(
  recordingId: string,
  recordId: string,
  meeting: { meetingId: string; calendarEventId: string | null; cancelled: boolean } | null,
  now: Date = new Date(),
): Promise<void> {
  const recording = await loadRecording(recordingId);
  if (!recording) throw new CrmNotFoundError("Call recording", recordingId);
  const linked = await withCrmTransaction(async (tx) => {
    await tx
      .select({ id: callRecordings.id })
      .from(callRecordings)
      .where(and(inOrg(callRecordings), eq(callRecordings.id, recording.id)))
      .for("update");
    const record = await lockCrmRecord(tx, recordId);
    await writeRecordingOnLeadInTransaction(tx, recording, { record, personId: record.personId, meeting }, now);
    return { closed: record.workflowState === "closed" };
  });
  if (meeting && !meeting.cancelled) await answerShowedIfOpen(recordId, meeting.meetingId, now);
  if (!recording.historical && !linked.closed) await createActionItemTasks(recordId, recording, now);
  await markProcessed(recording.id);
}

/**
 * The recording's link to its lead is undone (logLinks.ts): person, record
 * and CRM meeting cleared. It stays with its calendar event (`calendarEventId`
 * when given), so the meeting's row in the log keeps showing it. What it
 * already wrote (the history event, an answered outcome, tasks) stays:
 * crm_events is append-only.
 */
export async function unlinkRecording(recordingId: string, calendarEventId: string | null = null): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .update(crmMeetings)
      .set({ recordingId: null, updatedAt: new Date() })
      .where(and(inOrg(crmMeetings), eq(crmMeetings.recordingId, recordingId)));
    await tx
      .update(callRecordings)
      .set({
        personId: null,
        crmRecordId: null,
        crmMeetingId: null,
        calendarEventId: calendarEventId ? sql`coalesce(${callRecordings.calendarEventId}, ${calendarEventId}::uuid)` : callRecordings.calendarEventId,
        updatedAt: new Date(),
      })
      .where(and(inOrg(callRecordings), eq(callRecordings.id, recordingId)));
  });
}

/** "Did they show up?" → showed, by Fathom — only while nobody has answered and the meeting has started. */
async function answerShowedIfOpen(recordId: string, meetingId: string, now: Date): Promise<void> {
  const [meeting] = await db
    .select({ outcome: crmMeetings.outcome, status: crmMeetings.status, startAt: crmMeetings.startAt })
    .from(crmMeetings)
    .where(and(inOrg(crmMeetings), eq(crmMeetings.id, meetingId)))
    .limit(1);
  if (!meeting || meeting.outcome || meeting.status !== "booked" || meeting.startAt.getTime() > now.getTime()) return;
  try {
    const result = await answerMeetingOutcome({ recordId, meetingId, outcome: "showed", actorName: ACTOR, source: "fathom" });
    if (!result.stageMoved && result.stageNote) console.info(`[fathom] record ${recordId}: ${result.stageNote}`);
  } catch (error) {
    // Someone answered first, or it was cancelled meanwhile: theirs stands.
    if (error instanceof CrmConflictError || error instanceof StaleCrmContextError) return;
    throw error;
  }
}

/** Open action items for our side → tasks on the record, once per (record, title). */
async function createActionItemTasks(recordId: string, recording: CallRecordingRow, now: Date): Promise<number> {
  if (!recording.actionItems.length) return 0;
  const { byEmail, internalDomains } = await memberIdsByEmail();
  const items = taskActionItems(recording.actionItems, internalDomains);
  if (!items.length) return 0;
  const titles = [...new Set(items.map((item) => recordingTaskTitle(item.description)))];
  const existing = await db
    .select({ title: crmRecordTasks.title })
    .from(crmRecordTasks)
    .where(and(inOrg(crmRecordTasks), eq(crmRecordTasks.crmRecordId, recordId), inArray(crmRecordTasks.title, titles)));
  const taken = new Set(existing.map((row) => row.title));
  const dueAt = nextDayAtTen(await organizationTimeZone(), now);
  let created = 0;
  for (const item of items) {
    const title = recordingTaskTitle(item.description);
    if (!title || taken.has(title)) continue;
    taken.add(title);
    const assigneeUserId = item.assigneeEmail ? byEmail.get(item.assigneeEmail) : undefined;
    try {
      await createRecordTask(
        recordId,
        { title, dueAt, notes: item.playbackUrl ?? recording.shareUrl ?? recording.url ?? null, assigneeUserId },
        { actorType: "integration", actorRef: ACTOR },
      );
      created++;
    } catch (error) {
      if (error instanceof CrmConflictError) return created; // The record closed meanwhile.
      console.warn(`[fathom] record ${recordId}: task "${title}" not created: ${errorMessage(error)}`);
    }
  }
  return created;
}

// --- the record page ----------------------------------------------------------------

const RECORD_CALLS_LIMIT = 50;

/**
 * GET /api/crm/records/:id/calls: the lead's recorded calls (linked to the
 * record, or to its person before any record existed) and their calendar
 * meetings from before the calendar was connected (reference only), newest
 * first. 404 for another organization's record.
 */
export async function listRecordCalls(recordId: string): Promise<RecordCallsResponse> {
  const [record] = await db
    .select({ id: crmRecords.id, personId: crmRecords.personId })
    .from(crmRecords)
    .where(and(inOrg(crmRecords), eq(crmRecords.id, recordId)))
    .limit(1);
  if (!record) throw new CrmNotFoundError("CRM record", recordId);

  const [recordings, earlier] = await Promise.all([
    db
      .select()
      .from(callRecordings)
      .where(and(
        inOrg(callRecordings),
        or(eq(callRecordings.crmRecordId, record.id), and(isNull(callRecordings.crmRecordId), eq(callRecordings.personId, record.personId))),
      ))
      .orderBy(desc(sql`coalesce(${callRecordings.recordingStartAt}, ${callRecordings.scheduledStartAt}, ${callRecordings.createdAt})`))
      .limit(RECORD_CALLS_LIMIT),
    db
      .select({ event: calendarEvents, userName: users.name, userEmail: users.email })
      .from(calendarEvents)
      .innerJoin(memberConnections, and(eq(memberConnections.id, calendarEvents.connectionId), inOrg(memberConnections)))
      .innerJoin(users, eq(users.id, memberConnections.userId))
      .where(and(
        inOrg(calendarEvents),
        eq(calendarEvents.personId, record.personId),
        eq(calendarEvents.historical, true),
        ne(calendarEvents.status, "cancelled"),
      ))
      .orderBy(desc(calendarEvents.startAt))
      .limit(RECORD_CALLS_LIMIT),
  ]);

  // The same meeting on two connected calendars shows once.
  const seen = new Set<string>();
  const earlierMeetings: EarlierMeetingView[] = [];
  for (const { event, userName, userEmail } of earlier) {
    const key = `${event.icalUid ?? event.googleEventId}:${event.startAt.toISOString()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const external = new Set(event.externalEmails);
    earlierMeetings.push({
      id: event.id,
      title: event.title,
      startAt: event.startAt.toISOString(),
      endAt: event.endAt.toISOString(),
      calendarUrl: event.htmlLink,
      meetingUrl: event.meetingUrl,
      attendees: event.attendees
        .filter((attendee) => external.has(attendee.email.toLowerCase()))
        .map((attendee) => ({ email: attendee.email.toLowerCase(), name: attendee.name })),
      connectionUserName: userName?.trim() || userEmail,
    });
  }

  return {
    recordings: recordings.map((row): RecordedCallView => ({
      id: row.id,
      title: row.title,
      startedAt: recordingStartedAt(row)?.toISOString() ?? null,
      endedAt: recordingEndedAt(row)?.toISOString() ?? null,
      shareUrl: row.shareUrl ?? row.url,
      recordedByEmail: row.recordedByEmail,
      summaryMarkdown: row.summaryMarkdown,
      actionItems: row.actionItems.map((item) => ({
        description: item.description,
        completed: item.completed,
        assigneeEmail: item.assigneeEmail,
        assigneeName: item.assigneeName,
        playbackUrl: item.playbackUrl,
      })),
      historical: row.historical,
      crmMeetingId: row.crmMeetingId,
      notesStatus: row.aiNotesStatus ?? null,
      notes: readStoredNotes(row.aiNotes),
      notesError: row.aiNotesError ?? null,
    })),
    earlierMeetings,
  };
}
