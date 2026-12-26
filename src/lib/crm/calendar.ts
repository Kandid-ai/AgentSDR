/**
 * The team's real calendar in a CRM draft (client-safe, no I/O).
 *
 * When the organization's Cal.com integration has an API key and its CRM has
 * a booking page, the draft writer is shown the free times of that booking
 * page's event type (`DraftCalendar`). When the person proposes, accepts,
 * moves or cancels a time, the writer answers from those free times and says
 * what sending the message should do on the calendar (`meeting` in its
 * output). The server checks that against the free times it showed
 * (`resolveDraftMeetingAction`) and keeps it on the draft
 * (`crm_drafts.meeting_action`); the booking itself is made through Cal.com's
 * API only when a person (or the auto-sender) sends the draft
 * (calendar.server.ts), so a draft that is edited or discarded books nothing.
 */
import { formatShortDay } from "@/lib/shortDay";

/** The literal a draft writes where the booked meeting's join link goes. */
export const MEETING_LINK_TOKEN = "{{meeting_link}}";

export type MeetingActionKind = "book" | "reschedule" | "cancel";

/** What the draft writer returns: start is "YYYY-MM-DD HH:mm" in the calendar's time zone. */
export type DraftMeetingOutput = { action: MeetingActionKind; start: string | null };

/** The calendar as the draft writer sees it. */
export type DraftCalendar = {
  timeZone: string;
  meetingMinutes: number;
  /** Where Cal.com sends the invite; null when we have no address for them, so nothing can be booked yet. */
  bookingEmail: string | null;
  /** The person's open meeting with us, if any: what a reschedule or cancel acts on. */
  openMeeting: { start: string; weekday: string } | null;
  /** Free start times, per day, as ranges "HH:mm–HH:mm" (the end is when the last meeting in it ends). */
  freeTimes: { date: string; weekday: string; free: string[] }[];
};

/** What the server keeps with the draft and acts on when it is sent. */
export type CrmDraftMeetingAction = {
  action: MeetingActionKind;
  /** ISO; null for a cancel. */
  startAt: string | null;
  endAt: string | null;
  timeZone: string;
  attendeeEmail: string | null;
  /** The Cal.com booking a reschedule or cancel acts on. */
  fromBookingUid: string | null;
  status: "pending" | "working" | "done";
  /** When a send claimed it ("working"); a claim older than a few minutes may be taken over. */
  claimedAt?: string | null;
  bookingUid?: string | null;
  meetingUrl?: string | null;
  doneAt?: string | null;
};

export type CalcomSlot = { start: Date; end: Date };

export type CalcomEventTypeRef =
  | { kind: "user"; username: string; slug: string }
  | { kind: "team"; teamSlug: string; slug: string };

/** The event type a booking page URL names: cal.com/<user>/<slug> or cal.com/team/<team>/<slug>. */
export function calcomEventTypeRef(bookingUrl: string | null | undefined): CalcomEventTypeRef | null {
  if (!bookingUrl?.trim()) return null;
  let url: URL;
  try {
    url = new URL(bookingUrl.trim());
  } catch {
    return null;
  }
  const parts = url.pathname.split("/").filter(Boolean).map((part) => decodeURIComponent(part));
  if (parts[0] === "team" && parts.length >= 3) return { kind: "team", teamSlug: parts[1]!, slug: parts[2]! };
  if (parts.length >= 2 && parts[0] !== "team") return { kind: "user", username: parts[0]!, slug: parts[1]! };
  return null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function asDate(value: unknown): Date | null {
  if (typeof value !== "string") return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms) : null;
}

/** Cal.com's GET /v2/slots (format=range) body → slots, earliest first. */
export function parseCalcomSlots(body: unknown, meetingMinutes: number): CalcomSlot[] {
  const data = asRecord(asRecord(body)?.data);
  if (!data) return [];
  const slots: CalcomSlot[] = [];
  for (const day of Object.values(data)) {
    if (!Array.isArray(day)) continue;
    for (const item of day) {
      const slot = asRecord(item);
      const start = asDate(slot?.start ?? item);
      if (!start) continue;
      const end = asDate(slot?.end) ?? new Date(start.getTime() + meetingMinutes * 60_000);
      slots.push({ start, end });
    }
  }
  return slots.sort((a, b) => a.start.getTime() - b.start.getTime());
}

function localParts(at: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false, weekday: "long",
  }).formatToParts(at);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  // Some engines write midnight as 24:00.
  const hour = get("hour") === "24" ? "00" : get("hour");
  return { date: `${get("year")}-${get("month")}-${get("day")}`, time: `${hour}:${get("minute")}`, weekday: get("weekday") };
}

/** "YYYY-MM-DD HH:mm" for an instant in a time zone: the key a draft names a time by. */
export function localSlotKey(at: Date, timeZone: string): string {
  const { date, time } = localParts(at, timeZone);
  return `${date} ${time}`;
}

/** The weekday an instant falls on in a time zone. */
export function localWeekday(at: Date, timeZone: string): string {
  return localParts(at, timeZone).weekday;
}

/** Free slots as the draft writer sees them: one entry per day, back-to-back slots merged into ranges. */
export function calendarFreeTimes(slots: readonly CalcomSlot[], timeZone: string): DraftCalendar["freeTimes"] {
  const days: DraftCalendar["freeTimes"] = [];
  let range: { date: string; from: string; to: string; endMs: number } | null = null;
  const close = () => {
    if (!range) return;
    const day = days.find((entry) => entry.date === range!.date);
    day?.free.push(`${range.from}–${range.to}`);
    range = null;
  };
  for (const slot of slots) {
    const start = localParts(slot.start, timeZone);
    const end = localParts(slot.end, timeZone);
    if (!days.some((entry) => entry.date === start.date)) days.push({ date: start.date, weekday: start.weekday, free: [] });
    if (range && range.date === start.date && slot.start.getTime() <= range.endMs) {
      range.to = end.time;
      range.endMs = Math.max(range.endMs, slot.end.getTime());
      continue;
    }
    close();
    range = { date: start.date, from: start.time, to: end.time, endMs: slot.end.getTime() };
  }
  close();
  return days;
}

export type ResolvedMeetingAction =
  | { ok: true; action: CrmDraftMeetingAction }
  | { ok: false; reason: string };

/**
 * The writer's `meeting` checked against what it was shown: a book or
 * reschedule must name one of the free start times (and have someone to send
 * the invite to); a reschedule or cancel needs the open meeting's booking.
 * Anything else is dropped — the message still stands, it just books nothing.
 */
export function resolveDraftMeetingAction(input: {
  output: DraftMeetingOutput | null | undefined;
  calendar: DraftCalendar | null | undefined;
  slots: readonly CalcomSlot[];
  openMeetingUid: string | null;
}): ResolvedMeetingAction | null {
  const { output, calendar } = input;
  if (!output) return null;
  if (!calendar) return { ok: false, reason: "No calendar was available to this draft" };
  const base = { timeZone: calendar.timeZone, attendeeEmail: calendar.bookingEmail, status: "pending" as const };
  if (output.action === "cancel") {
    if (!input.openMeetingUid) return { ok: false, reason: "There is no Cal.com booking to cancel" };
    return { ok: true, action: { ...base, action: "cancel", startAt: null, endAt: null, fromBookingUid: input.openMeetingUid } };
  }
  const key = output.start?.trim().replace("T", " ").slice(0, 16) ?? "";
  const slot = input.slots.find((candidate) => localSlotKey(candidate.start, calendar.timeZone) === key);
  if (!slot) return { ok: false, reason: `${key || "No time"} is not one of the free times` };
  const action: MeetingActionKind = input.openMeetingUid ? "reschedule" : output.action === "reschedule" ? "book" : output.action;
  if (action === "book" && !calendar.bookingEmail) return { ok: false, reason: "There is no email address to send the invite to" };
  return {
    ok: true,
    action: {
      ...base,
      action,
      startAt: slot.start.toISOString(),
      endAt: slot.end.toISOString(),
      fromBookingUid: action === "reschedule" ? input.openMeetingUid : null,
    },
  };
}

/** Puts the booked meeting's join link where the draft wrote the token. */
export function replaceMeetingLinkToken(text: string, meetingUrl: string): string {
  return text.split(MEETING_LINK_TOKEN).join(meetingUrl);
}

export function hasMeetingLinkToken(text: string | null | undefined): boolean {
  return Boolean(text?.includes(MEETING_LINK_TOKEN));
}

export type CalcomBooking = { uid: string; start: Date; end: Date; meetingUrl: string | null };

/** Cal.com's booking response (create or reschedule) → what we keep. */
export function parseCalcomBooking(body: unknown): CalcomBooking | null {
  const root = asRecord(body);
  const raw = root?.data;
  const data = asRecord(Array.isArray(raw) ? raw[0] : raw);
  if (!data) return null;
  const uid = typeof data.uid === "string" && data.uid.trim() ? data.uid.trim() : null;
  const start = asDate(data.start ?? data.startTime);
  const end = asDate(data.end ?? data.endTime);
  if (!uid || !start || !end) return null;
  const candidates = [data.meetingUrl, data.location, asRecord(data.metadata)?.videoCallUrl];
  const meetingUrl = candidates.find((value): value is string => typeof value === "string" && /^https?:\/\//i.test(value.trim()))?.trim() ?? null;
  return { uid, start, end, meetingUrl };
}

/** A readable reason from a Cal.com error body. */
export function calcomErrorMessage(status: number, body: unknown): string {
  const root = asRecord(body);
  const error = asRecord(root?.error);
  const message = [error?.message, error?.details, root?.message].find((value): value is string => typeof value === "string" && value.trim().length > 0);
  return message ? `Cal.com answered ${status}: ${message.trim().slice(0, 300)}` : `Cal.com answered ${status}`;
}

/** How a sent meeting action reads in the record's history and on the draft. */
export function describeMeetingAction(action: Pick<CrmDraftMeetingAction, "action" | "startAt" | "timeZone">): string {
  if (action.action === "cancel" || !action.startAt) return "Cancels the meeting on Cal.com";
  const at = new Date(action.startAt);
  let when: string;
  try {
    const time = new Intl.DateTimeFormat("en-GB", { timeZone: action.timeZone, hour: "numeric", minute: "2-digit", hour12: true, timeZoneName: "short" }).format(at);
    when = `${formatShortDay(at, action.timeZone)} at ${time}`;
  } catch {
    when = at.toISOString();
  }
  return `${action.action === "reschedule" ? "Moves the meeting to" : "Books"} ${when}`;
}
