import { describe, expect, test } from "bun:test";
import {
  calcomErrorMessage,
  calcomEventTypeRef,
  calendarFreeTimes,
  describeMeetingAction,
  localSlotKey,
  parseCalcomBooking,
  parseCalcomSlots,
  replaceMeetingLinkToken,
  resolveDraftMeetingAction,
  type DraftCalendar,
} from "./calendar";

const TZ = "Asia/Kolkata";

// Shaped like Cal.com's GET /v2/slots?format=range (2024-09-04).
const SLOTS_BODY = {
  data: {
    "2026-12-02": [
      { start: "2026-12-02T10:00:00.000+05:30", end: "2026-12-02T10:30:00.000+05:30" },
      { start: "2026-12-02T10:30:00.000+05:30", end: "2026-12-02T11:00:00.000+05:30" },
      { start: "2026-12-02T11:00:00.000+05:30", end: "2026-12-02T11:30:00.000+05:30" },
      { start: "2026-12-02T16:30:00.000+05:30", end: "2026-12-02T17:00:00.000+05:30" },
    ],
    "2026-12-03": [{ start: "2026-12-03T09:00:00.000+05:30", end: "2026-12-03T09:30:00.000+05:30" }],
  },
};
const slots = parseCalcomSlots(SLOTS_BODY, 30);

const calendar = (overrides: Partial<DraftCalendar> = {}): DraftCalendar => ({
  timeZone: TZ,
  meetingMinutes: 30,
  bookingEmail: "lead@example.com",
  openMeeting: null,
  freeTimes: calendarFreeTimes(slots, TZ),
  ...overrides,
});

describe("Cal.com calendar in drafts", () => {
  test("a booking page URL names its event type", () => {
    expect(calcomEventTypeRef("https://cal.com/bhavya-from-kandid/30min")).toEqual({ kind: "user", username: "bhavya-from-kandid", slug: "30min" });
    expect(calcomEventTypeRef("https://cal.com/team/kandid/demo?x=1")).toEqual({ kind: "team", teamSlug: "kandid", slug: "demo" });
    expect(calcomEventTypeRef("https://cal.com/bhavya")).toBeNull();
    expect(calcomEventTypeRef("not a url")).toBeNull();
    expect(calcomEventTypeRef(null)).toBeNull();
  });

  test("slots parse earliest first, with or without end times", () => {
    expect(slots).toHaveLength(5);
    expect(slots[0]!.start.toISOString()).toBe("2026-12-02T04:30:00.000Z");
    const startsOnly = parseCalcomSlots({ data: { "2026-12-02": [{ start: "2026-12-02T10:00:00.000+05:30" }] } }, 45);
    expect(startsOnly[0]!.end.getTime() - startsOnly[0]!.start.getTime()).toBe(45 * 60_000);
    expect(parseCalcomSlots({ data: {} }, 30)).toEqual([]);
    expect(parseCalcomSlots(null, 30)).toEqual([]);
  });

  test("free times merge back-to-back slots into ranges per day, in the calendar's time zone", () => {
    expect(calendarFreeTimes(slots, TZ)).toEqual([
      { date: "2026-12-02", weekday: "Wednesday", free: ["10:00–11:30", "16:30–17:00"] },
      { date: "2026-12-03", weekday: "Thursday", free: ["09:00–09:30"] },
    ]);
    expect(localSlotKey(slots[3]!.start, TZ)).toBe("2026-12-02 16:30");
  });

  test("a free time the person asked for becomes a booking", () => {
    const resolved = resolveDraftMeetingAction({ output: { action: "book", start: "2026-12-02 16:30" }, calendar: calendar(), slots, openMeetingUid: null });
    expect(resolved).toEqual({
      ok: true,
      action: {
        action: "book",
        startAt: "2026-12-02T11:00:00.000Z",
        endAt: "2026-12-02T11:30:00.000Z",
        timeZone: TZ,
        attendeeEmail: "lead@example.com",
        fromBookingUid: null,
        status: "pending",
      },
    });
  });

  test("a time that is not free, or no address for the invite, books nothing", () => {
    expect(resolveDraftMeetingAction({ output: { action: "book", start: "2026-12-02 16:00" }, calendar: calendar(), slots, openMeetingUid: null }))
      .toEqual({ ok: false, reason: "2026-12-02 16:00 is not one of the free times" });
    expect(resolveDraftMeetingAction({ output: { action: "book", start: "2026-12-02 16:30" }, calendar: calendar({ bookingEmail: null }), slots, openMeetingUid: null }))
      .toEqual({ ok: false, reason: "There is no email address to send the invite to" });
    expect(resolveDraftMeetingAction({ output: { action: "book", start: "2026-12-02 16:30" }, calendar: null, slots, openMeetingUid: null })?.ok).toBe(false);
    expect(resolveDraftMeetingAction({ output: null, calendar: calendar(), slots, openMeetingUid: null })).toBeNull();
  });

  test("with an open meeting a booking moves it; a cancel needs one", () => {
    const moved = resolveDraftMeetingAction({ output: { action: "book", start: "2026-12-03T09:00" }, calendar: calendar({ bookingEmail: null }), slots, openMeetingUid: "uid-1" });
    expect(moved?.ok && moved.action).toMatchObject({ action: "reschedule", fromBookingUid: "uid-1", startAt: "2026-12-03T03:30:00.000Z" });
    const rescheduleWithout = resolveDraftMeetingAction({ output: { action: "reschedule", start: "2026-12-03 09:00" }, calendar: calendar(), slots, openMeetingUid: null });
    expect(rescheduleWithout?.ok && rescheduleWithout.action.action).toBe("book");
    expect(resolveDraftMeetingAction({ output: { action: "cancel", start: null }, calendar: calendar(), slots, openMeetingUid: "uid-1" }))
      .toMatchObject({ ok: true, action: { action: "cancel", fromBookingUid: "uid-1", startAt: null } });
    expect(resolveDraftMeetingAction({ output: { action: "cancel", start: null }, calendar: calendar(), slots, openMeetingUid: null }))
      .toEqual({ ok: false, reason: "There is no Cal.com booking to cancel" });
  });

  test("bookings parse from create and reschedule responses", () => {
    expect(parseCalcomBooking({ status: "success", data: { uid: "abc", start: "2026-12-02T11:00:00.000Z", end: "2026-12-02T11:30:00.000Z", location: "https://meet.google.com/xyz-abcd-efg" } }))
      .toEqual({ uid: "abc", start: new Date("2026-12-02T11:00:00.000Z"), end: new Date("2026-12-02T11:30:00.000Z"), meetingUrl: "https://meet.google.com/xyz-abcd-efg" });
    expect(parseCalcomBooking({ data: { uid: "abc", start: "2026-12-02T11:00:00.000Z", end: "2026-12-02T11:30:00.000Z", location: "integrations:google:meet", meetingUrl: "https://meet.google.com/a" } })?.meetingUrl)
      .toBe("https://meet.google.com/a");
    expect(parseCalcomBooking({ data: { uid: "abc", start: "2026-12-02T11:00:00.000Z", end: "2026-12-02T11:30:00.000Z", location: "integrations:google:meet" } })?.meetingUrl).toBeNull();
    expect(parseCalcomBooking({ data: { start: "2026-12-02T11:00:00.000Z" } })).toBeNull();
  });

  test("the join link fills the token; errors and actions read plainly", () => {
    expect(replaceMeetingLinkToken("Join: {{meeting_link}} ({{meeting_link}})", "https://meet.google.com/a")).toBe("Join: https://meet.google.com/a (https://meet.google.com/a)");
    expect(calcomErrorMessage(400, { status: "error", error: { message: "User either already has booking at this time or is not available" } }))
      .toBe("Cal.com answered 400: User either already has booking at this time or is not available");
    expect(calcomErrorMessage(500, null)).toBe("Cal.com answered 500");
    expect(describeMeetingAction({ action: "book", startAt: "2026-12-02T11:00:00.000Z", timeZone: TZ })).toBe("Books Wed 2 Dec at 4:30 pm GMT+5:30");
    expect(describeMeetingAction({ action: "reschedule", startAt: "2026-12-02T11:00:00.000Z", timeZone: TZ })).toStartWith("Moves the meeting to Wed 2 Dec");
    expect(describeMeetingAction({ action: "cancel", startAt: null, timeZone: TZ })).toBe("Cancels the meeting on Cal.com");
  });
});
