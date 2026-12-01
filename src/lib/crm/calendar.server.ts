import "server-only";

/**
 * The team's Cal.com calendar in CRM drafts (see calendar.ts for the design):
 * free times for the draft writer, and the booking, move or cancellation a
 * draft carries, made through Cal.com's API (v2) as the draft is sent.
 *
 * Needs the Cal.com integration WITH its optional API key, and the CRM's
 * booking page (crm_settings.booking_url) naming the event type to book.
 * Without them drafts are written as before. Reading the calendar never
 * breaks a draft: any failure means "no calendar". Booking failures do stop
 * the send, before anything goes out, so a message never claims a meeting
 * Cal.com did not take.
 */
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { getPlatformCredentials } from "@/lib/platform/credentials";
import { CALCOM_BOOKING_METADATA } from "@/lib/calls/aiCampaigns/engineRules";
import { people } from "@/lib/leads/schema";
import { currentOrganizationId, inOrg } from "@/lib/tenancy/scope";
import {
  calcomErrorMessage,
  calcomEventTypeRef,
  calendarFreeTimes,
  describeMeetingAction,
  localSlotKey,
  localWeekday,
  parseCalcomBooking,
  parseCalcomSlots,
  resolveDraftMeetingAction,
  type CalcomBooking,
  type CalcomEventTypeRef,
  type CalcomSlot,
  type CrmDraftMeetingAction,
  type DraftCalendar,
  type DraftMeetingOutput,
  type ResolvedMeetingAction,
} from "./calendar";
import { crmBookingCodeInTransaction, crmBookingUrl } from "./bookingLink";
import { appendCrmEvent } from "./events";
import { moveRecordAfterSentMeeting, openMeetingAheadInTransaction, recordOwnCalcomBooking } from "./meetings";
import { draftInOrg, lockCrmRecord } from "./records";
import { CrmConflictError, CrmNotFoundError, withCrmTransaction } from "./repository";
import { crmDrafts } from "./schema";

const CALCOM_API = "https://api.cal.com/v2";
/** Pinned per endpoint family, as Cal.com asks. */
const VERSION_EVENT_TYPES = "2024-06-14";
const VERSION_SLOTS = "2024-09-04";
const VERSION_BOOKINGS = "2024-08-13";
const REQUEST_TIMEOUT_MS = 10_000;
/** How far ahead the draft writer sees free times. */
const CALENDAR_DAYS = 10;
/** A send that claimed a meeting action this long ago and never finished may be taken over. */
const STALE_CLAIM_MS = 3 * 60_000;
const EVENT_TYPE_CACHE_MS = 5 * 60_000;

type CalendarAccess = {
  apiKey: string;
  ref: CalcomEventTypeRef;
  eventTypeId: number | null;
  meetingMinutes: number;
};

const eventTypeCache = new Map<string, { at: number; value: { id: number | null; minutes: number } | null }>();

async function calcomFetch(apiKey: string, path: string, version: string, init: { method?: string; body?: unknown } = {}) {
  const response = await fetch(`${CALCOM_API}${path}`, {
    method: init.method ?? "GET",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "cal-api-version": version,
      accept: "application/json",
      ...(init.body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    cache: "no-store",
  });
  const body = await response.json().catch(() => null);
  return { ok: response.ok, status: response.status, body };
}

/** The event type behind the booking page: its id (user pages) and length. Cached per organization and page. */
async function resolveEventType(apiKey: string, ref: CalcomEventTypeRef): Promise<{ id: number | null; minutes: number } | null> {
  const key = `${currentOrganizationId()}|${JSON.stringify(ref)}`;
  const cached = eventTypeCache.get(key);
  if (cached && Date.now() - cached.at < EVENT_TYPE_CACHE_MS) return cached.value;
  let value: { id: number | null; minutes: number } | null = null;
  if (ref.kind === "team") {
    // Team pages are addressed by slug on /slots and /bookings; the length is Cal.com's default.
    value = { id: null, minutes: 30 };
  } else {
    const query = new URLSearchParams({ username: ref.username, eventSlug: ref.slug });
    const result = await calcomFetch(apiKey, `/event-types?${query}`, VERSION_EVENT_TYPES);
    const data = (result.body as { data?: unknown } | null)?.data;
    const eventType = (Array.isArray(data) ? data[0] : data) as { id?: unknown; lengthInMinutes?: unknown; length?: unknown } | undefined;
    if (result.ok && typeof eventType?.id === "number") {
      const minutes = Number(eventType.lengthInMinutes ?? eventType.length);
      value = { id: eventType.id, minutes: Number.isFinite(minutes) && minutes > 0 ? minutes : 30 };
    }
  }
  eventTypeCache.set(key, { at: Date.now(), value });
  return value;
}

/** Cal.com access for this pipeline, or null when the organization cannot book through the API. */
async function loadCalendarAccess(pipelineId: string): Promise<CalendarAccess | null> {
  const credentials = await getPlatformCredentials("calcom");
  if (!credentials?.apiKey) return null;
  const ref = calcomEventTypeRef(await crmBookingUrl(db, pipelineId));
  if (!ref) return null;
  const eventType = await resolveEventType(credentials.apiKey, ref);
  if (!eventType) return null;
  return { apiKey: credentials.apiKey, ref, eventTypeId: eventType.id, meetingMinutes: eventType.minutes };
}

function eventTypeParams(access: CalendarAccess): Record<string, string | number> {
  if (access.eventTypeId !== null) return { eventTypeId: access.eventTypeId };
  return access.ref.kind === "team"
    ? { eventTypeSlug: access.ref.slug, teamSlug: access.ref.teamSlug }
    : { eventTypeSlug: access.ref.slug, username: access.ref.username };
}

async function freeSlots(access: CalendarAccess, timeZone: string, now: Date): Promise<CalcomSlot[]> {
  const query = new URLSearchParams({
    ...Object.fromEntries(Object.entries(eventTypeParams(access)).map(([key, value]) => [key, String(value)])),
    start: now.toISOString(),
    end: new Date(now.getTime() + CALENDAR_DAYS * 86_400_000).toISOString(),
    timeZone,
    format: "range",
  });
  const result = await calcomFetch(access.apiKey, `/slots?${query}`, VERSION_SLOTS);
  if (!result.ok) throw new Error(calcomErrorMessage(result.status, result.body));
  return parseCalcomSlots(result.body, access.meetingMinutes).filter((slot) => slot.start.getTime() > now.getTime());
}

/** What a draft is given about the calendar, plus what checking its answer needs. */
export type DraftCalendarContext = {
  calendar: DraftCalendar;
  slots: CalcomSlot[];
  openMeetingUid: string | null;
};

/**
 * The calendar for a draft: free times, the open meeting and who an invite
 * would go to. Null when the organization cannot book through Cal.com, or
 * Cal.com cannot be read right now (logged; the draft is written without it).
 * Call it outside any transaction: it waits on Cal.com.
 */
export async function loadDraftCalendar(input: {
  recordId: string;
  pipelineId: string;
  timeZone: string;
  /** The address the invite goes to: the draft's To when it is a new contact, else the person's. */
  attendeeEmail: string | null;
  now?: Date;
}): Promise<DraftCalendarContext | null> {
  try {
    const access = await loadCalendarAccess(input.pipelineId);
    if (!access) return null;
    const now = input.now ?? new Date();
    const [slots, open] = await Promise.all([
      freeSlots(access, input.timeZone, now),
      withCrmTransaction((tx) => openMeetingAheadInTransaction(tx, input.recordId, now)),
    ]);
    return {
      calendar: {
        timeZone: input.timeZone,
        meetingMinutes: access.meetingMinutes,
        bookingEmail: input.attendeeEmail?.trim() || null,
        openMeeting: open ? { start: localSlotKey(open.startAt, input.timeZone), weekday: localWeekday(open.startAt, input.timeZone) } : null,
        freeTimes: calendarFreeTimes(slots, input.timeZone),
      },
      slots,
      openMeetingUid: open?.providerBookingUid ?? null,
    };
  } catch (error) {
    console.warn(`[crm-calendar] record ${input.recordId}: calendar unavailable for the draft: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

/** The writer's `meeting` checked against the calendar it was shown (calendar.ts). */
export function resolveMeetingOutput(output: DraftMeetingOutput | null | undefined, context: DraftCalendarContext | null): ResolvedMeetingAction | null {
  return resolveDraftMeetingAction({
    output,
    calendar: context?.calendar ?? null,
    slots: context?.slots ?? [],
    openMeetingUid: context?.openMeetingUid ?? null,
  });
}

async function callCalcom(access: CalendarAccess, action: CrmDraftMeetingAction, input: { name: string; bookingCode: string }): Promise<CalcomBooking | null> {
  if (action.action === "cancel") {
    const result = await calcomFetch(access.apiKey, `/bookings/${encodeURIComponent(action.fromBookingUid ?? "")}/cancel`, VERSION_BOOKINGS, {
      method: "POST",
      body: { cancellationReason: "Cancelled in the conversation" },
    });
    if (!result.ok) throw new Error(calcomErrorMessage(result.status, result.body));
    return null;
  }
  const result = action.action === "reschedule"
    ? await calcomFetch(access.apiKey, `/bookings/${encodeURIComponent(action.fromBookingUid ?? "")}/reschedule`, VERSION_BOOKINGS, {
        method: "POST",
        body: { start: action.startAt, reschedulingReason: "Moved in the conversation" },
      })
    : await calcomFetch(access.apiKey, "/bookings", VERSION_BOOKINGS, {
        method: "POST",
        body: {
          start: action.startAt,
          ...eventTypeParams(access),
          attendee: { name: input.name, email: action.attendeeEmail, timeZone: action.timeZone, language: "en" },
          metadata: { [CALCOM_BOOKING_METADATA]: input.bookingCode },
        },
      });
  if (!result.ok) throw new Error(calcomErrorMessage(result.status, result.body));
  const booking = parseCalcomBooking(result.body);
  if (!booking) throw new Error("Cal.com answered without a booking");
  return booking;
}

/**
 * Makes the draft's meeting real on Cal.com, once, before the message goes
 * out. Returns the action as done (with the join link when Cal.com gives
 * one), or null when the draft carries none. The claim ("working") keeps two
 * sends of the same draft from booking twice; a booking already made (a send
 * retried after its message failed) is not made again.
 *
 * Throws CrmConflictError when Cal.com refuses — the slot was taken, the
 * booking is gone — and nothing is sent; the draft stays for a person, who
 * can rewrite it with fresh free times.
 */
export async function performDraftMeetingAction(draftId: string, revision: number): Promise<CrmDraftMeetingAction | null> {
  const claimed = await withCrmTransaction(async (tx) => {
    const [draft] = await tx.select().from(crmDrafts)
      .where(and(draftInOrg(), eq(crmDrafts.id, draftId))).limit(1).for("update");
    if (!draft) throw new CrmNotFoundError("CRM draft", draftId);
    const action = draft.meetingAction;
    if (!action || action.status === "done") return { action: action ?? null, draft, claim: false };
    if (draft.status !== "awaiting_review" || draft.revision !== revision) return { action: null, draft, claim: false };
    if (action.status === "working" && action.claimedAt && Date.now() - Date.parse(action.claimedAt) < STALE_CLAIM_MS) {
      throw new CrmConflictError("This draft's meeting is being booked on Cal.com right now");
    }
    const record = await lockCrmRecord(tx, draft.crmRecordId);
    const bookingCode = await crmBookingCodeInTransaction(tx, record.id);
    const working: CrmDraftMeetingAction = { ...action, status: "working", claimedAt: new Date().toISOString() };
    await tx.update(crmDrafts).set({ meetingAction: working }).where(eq(crmDrafts.id, draft.id));
    return { action: working, draft, record, bookingCode, claim: true };
  });
  if (!claimed.claim || !claimed.action) return claimed.action?.status === "done" ? claimed.action : null;
  const { draft, action } = claimed;
  const record = claimed.record!;

  const release = (status: CrmDraftMeetingAction["status"], extra: Partial<CrmDraftMeetingAction> = {}) =>
    db.update(crmDrafts).set({ meetingAction: { ...action, ...extra, status, claimedAt: null } })
      .where(and(eq(crmDrafts.id, draft.id), sql`${crmDrafts.meetingAction}->>'status' = 'working'`));

  let booking: CalcomBooking | null;
  try {
    const access = await loadCalendarAccess(record.pipelineId);
    if (!access) throw new Error("Cal.com is not connected with an API key, or the CRM has no booking page");
    const [person] = await db.select({ fullName: people.fullName, firstName: people.firstName, lastName: people.lastName })
      .from(people).where(and(inOrg(people), eq(people.id, record.personId))).limit(1);
    const name = person?.fullName?.trim() || [person?.firstName, person?.lastName].filter(Boolean).join(" ").trim();
    booking = await callCalcom(access, action, {
      name: name || action.attendeeEmail?.split("@")[0] || "Guest",
      bookingCode: claimed.bookingCode!,
    });
  } catch (error) {
    await release("pending");
    const reason = error instanceof Error ? error.message : String(error);
    throw new CrmConflictError(`${describeMeetingAction(action)} failed, so nothing was sent. ${reason}. Rewrite the draft to offer other times, or remove the meeting from it.`);
  }

  const done: CrmDraftMeetingAction = {
    ...action,
    status: "done",
    claimedAt: null,
    doneAt: new Date().toISOString(),
    bookingUid: booking?.uid ?? action.fromBookingUid,
    meetingUrl: booking?.meetingUrl ?? null,
    ...(booking ? { startAt: booking.start.toISOString(), endAt: booking.end.toISOString() } : {}),
  };
  await db.update(crmDrafts).set({ meetingAction: done }).where(eq(crmDrafts.id, draft.id));

  // The meeting row now, so Cal.com's own webhook for this booking finds it
  // done instead of drafting a second confirmation. Never fails the send.
  try {
    await recordOwnCalcomBooking(record.id, booking
      ? { kind: "booked", uid: booking.uid, startTime: booking.start, endTime: booking.end, rescheduleUid: action.fromBookingUid, bookingCode: claimed.bookingCode!, contactId: null, emails: [], phones: [] }
      : { kind: "cancelled", uid: action.fromBookingUid, startTime: null, endTime: null, rescheduleUid: null, bookingCode: null, contactId: null, emails: [], phones: [] });
    await withCrmTransaction(async (tx) => {
      const locked = await lockCrmRecord(tx, record.id);
      await appendCrmEvent(tx, {
        personId: locked.personId, crmRecordId: locked.id, pipelineId: locked.pipelineId,
        eventType: `meeting.${action.action === "cancel" ? "cancelled" : action.action === "reschedule" ? "rescheduled" : "booked"}`,
        actorType: "system", actorRef: "Cal.com",
        toData: { draftId: draft.id, bookingUid: done.bookingUid, startAt: done.startAt, endAt: done.endAt },
        meta: { via: "draft", summary: describeMeetingAction(done) },
        contextVersion: locked.contextVersion,
      });
    });
  } catch (error) {
    console.error(`[crm-calendar] draft ${draft.id}: Cal.com ${action.action} done but not recorded: ${error instanceof Error ? error.message : String(error)}`);
  }
  return done;
}

/** After the draft's message went out: the record moves for the meeting it booked or cancelled. Never throws. */
export async function finishSentMeetingAction(draftId: string): Promise<void> {
  try {
    const [draft] = await db.select({ recordId: crmDrafts.crmRecordId, action: crmDrafts.meetingAction }).from(crmDrafts)
      .where(and(draftInOrg(), eq(crmDrafts.id, draftId))).limit(1);
    const action = draft?.action;
    if (!draft || !action || action.status !== "done") return;
    await moveRecordAfterSentMeeting(draft.recordId, action.action === "cancel" ? "cancelled" : "booked", action.startAt ? new Date(action.startAt) : null);
  } catch (error) {
    console.error(`[crm-calendar] draft ${draftId}: stage not moved after its meeting was sent: ${error instanceof Error ? error.message : String(error)}`);
  }
}
