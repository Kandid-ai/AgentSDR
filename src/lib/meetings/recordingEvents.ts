import "server-only";

/**
 * Links Fathom recordings to the calendar event they are the call of
 * (`call_recordings.calendar_event_id`; the rule is recordingEventRules.ts),
 * so the meetings log shows the meeting once with its recording folded in.
 * Before this only a recording that matched a CRM meeting got the link, so
 * every historical call showed twice (the event and the recording).
 *
 * Only a recording with neither an event nor a CRM meeting is linked here
 * (one with a CRM meeting takes that meeting's event in recordings.ts), and
 * the update re-checks that, so a race never overwrites a link. The link only
 * says which event it was: no outcome, task, stage or lead changes.
 *
 * From both sides: after a recording is processed (recordings.ts) and after a
 * calendar event is synced (calendarSync.ts); and for existing data by
 * scripts/link-recordings-to-events.ts. In the organization's scope.
 */
import { and, eq, gte, isNull, lte, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { inOrg } from "@/lib/tenancy/scope";
import { RECORDING_MEETING_WINDOW_MS } from "./fathomRules";
import { pickRecordingEvent, type RecordingEventCandidate, type RecordingEventDecision } from "./recordingEventRules";
import { calendarEvents, callRecordings } from "./schema";

type RecordingRow = typeof callRecordings.$inferSelect;

/** Calendar events that could be the call: starting within 30 min of any of these instants. */
async function candidatesAround(instants: readonly Date[]): Promise<(RecordingEventCandidate & { title: string | null })[]> {
  if (!instants.length) return [];
  const times = instants.map((at) => at.getTime());
  const rows = await db
    .select({
      id: calendarEvents.id,
      icalUid: calendarEvents.icalUid,
      googleEventId: calendarEvents.googleEventId,
      title: calendarEvents.title,
      startAt: calendarEvents.startAt,
      externalEmails: calendarEvents.externalEmails,
      meetingUrl: calendarEvents.meetingUrl,
      status: calendarEvents.status,
      allDay: calendarEvents.allDay,
    })
    .from(calendarEvents)
    .where(and(
      inOrg(calendarEvents),
      gte(calendarEvents.startAt, new Date(Math.min(...times) - RECORDING_MEETING_WINDOW_MS)),
      lte(calendarEvents.startAt, new Date(Math.max(...times) + RECORDING_MEETING_WINDOW_MS)),
    ));
  return rows.map((row) => ({
    id: row.id,
    groupKey: row.icalUid ?? row.googleEventId,
    title: row.title,
    startAt: row.startAt,
    externalEmails: row.externalEmails,
    meetingUrl: row.meetingUrl,
    cancelled: row.status === "cancelled",
    allDay: row.allDay,
  }));
}

export type RecordingEventCheck = RecordingEventDecision & {
  /** Why it was not considered, when it was not. */
  skipped?: "already_linked" | "has_meeting" | "internal" | "no_time";
  /** The linked event's title (for the script's report). */
  eventTitle?: string | null;
};

/** What the rule says for one recording (nothing written). */
export async function checkRecordingEvent(recording: Pick<RecordingRow, "calendarEventId" | "crmMeetingId" | "externalEmails" | "scheduledStartAt" | "recordingStartAt" | "meetingUrl">): Promise<RecordingEventCheck> {
  if (recording.calendarEventId) return { kind: "none", skipped: "already_linked" };
  if (recording.crmMeetingId) return { kind: "none", skipped: "has_meeting" };
  if (!recording.externalEmails.length) return { kind: "none", skipped: "internal" };
  const instants = [recording.scheduledStartAt, recording.recordingStartAt].filter((at): at is Date => at !== null);
  if (!instants.length) return { kind: "none", skipped: "no_time" };
  const candidates = await candidatesAround(instants);
  const decision = pickRecordingEvent(recording, candidates);
  return decision.kind === "linked" ? { ...decision, eventTitle: candidates.find((candidate) => candidate.id === decision.eventId)?.title ?? null } : decision;
}

/** Writes the link, only while the recording still has neither an event nor a CRM meeting. True when written. */
export async function writeRecordingEvent(recordingId: string, eventId: string): Promise<boolean> {
  const rows = await db
    .update(callRecordings)
    .set({ calendarEventId: eventId, updatedAt: new Date() })
    .where(and(inOrg(callRecordings), eq(callRecordings.id, recordingId), isNull(callRecordings.calendarEventId), isNull(callRecordings.crmMeetingId)))
    .returning({ id: callRecordings.id });
  return rows.length > 0;
}

/** After a recording is processed: link it to its calendar event when one fits. */
export async function linkRecordingToCalendarEvent(recordingId: string): Promise<RecordingEventCheck> {
  const [recording] = await db.select().from(callRecordings)
    .where(and(inOrg(callRecordings), eq(callRecordings.id, recordingId))).limit(1);
  if (!recording) return { kind: "none" };
  const check = await checkRecordingEvent(recording);
  if (check.kind === "linked") await writeRecordingEvent(recording.id, check.eventId);
  return check;
}

/**
 * After a calendar event is synced: recordings around its start with no
 * event or meeting yet are checked by the same rule (so a recording that
 * fits another event better goes there, not here). Returns how many were
 * linked to some event.
 */
export async function attachRecordingsToEvent(eventId: string): Promise<number> {
  const [event] = await db.select({ startAt: calendarEvents.startAt, allDay: calendarEvents.allDay, externalEmails: calendarEvents.externalEmails })
    .from(calendarEvents).where(and(inOrg(calendarEvents), eq(calendarEvents.id, eventId))).limit(1);
  if (!event || event.allDay || !event.externalEmails.length) return 0;
  const from = new Date(event.startAt.getTime() - RECORDING_MEETING_WINDOW_MS);
  const to = new Date(event.startAt.getTime() + RECORDING_MEETING_WINDOW_MS);
  const recordings = await db.select({ id: callRecordings.id }).from(callRecordings).where(and(
    inOrg(callRecordings),
    isNull(callRecordings.calendarEventId),
    isNull(callRecordings.crmMeetingId),
    sql`cardinality(${callRecordings.externalEmails}) > 0`,
    or(
      and(gte(callRecordings.scheduledStartAt, from), lte(callRecordings.scheduledStartAt, to)),
      and(gte(callRecordings.recordingStartAt, from), lte(callRecordings.recordingStartAt, to)),
    ),
  ));
  let linked = 0;
  for (const recording of recordings) {
    if ((await linkRecordingToCalendarEvent(recording.id)).kind === "linked") linked++;
  }
  return linked;
}

/** The recordings the one-shot script looks at: with someone outside the team, no event and no CRM meeting. */
export async function unlinkedRecordings() {
  return db.select({
    id: callRecordings.id,
    title: callRecordings.title,
    calendarEventId: callRecordings.calendarEventId,
    crmMeetingId: callRecordings.crmMeetingId,
    externalEmails: callRecordings.externalEmails,
    scheduledStartAt: callRecordings.scheduledStartAt,
    recordingStartAt: callRecordings.recordingStartAt,
    meetingUrl: callRecordings.meetingUrl,
  }).from(callRecordings).where(and(
    inOrg(callRecordings),
    isNull(callRecordings.calendarEventId),
    isNull(callRecordings.crmMeetingId),
    sql`cardinality(${callRecordings.externalEmails}) > 0`,
  ));
}
