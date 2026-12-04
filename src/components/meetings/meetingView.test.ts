import { describe, expect, test } from "bun:test";
import {
  groupUpcoming,
  lacksRecording,
  matchesMeetingFilters,
  meetingTitle,
  parseMeetingItem,
  parseRecordCalls,
  parseRowLastMeeting,
  parseRowNextMeeting,
  parseUnmatched,
  relativeToday,
  safeUrl,
  splitMeetings,
  upcomingBucket,
  EMPTY_MEETING_FILTERS,
} from "./meetingView";

const local = (y: number, m: number, d: number, h = 10, min = 0) => new Date(y, m - 1, d, h, min);
const NOW = local(2026, 12, 4, 9, 0);

const base = { id: "m1", recordId: "r1", personId: "p1", personName: "Ada Lovelace", startAt: local(2026, 12, 4, 10).toISOString(), endAt: local(2026, 12, 4, 10, 30).toISOString() };

describe("parseMeetingItem", () => {
  test("an old agenda row (no calendar fields) parses with nulls and Cal.com", () => {
    const item = parseMeetingItem({ ...base, status: "booked", outcome: null, company: "Acme" })!;
    expect(item.provider).toBe("calcom");
    expect(item.title).toBeNull();
    expect(item.meetingUrl).toBeNull();
    expect(item.outcomeSource).toBeNull();
    expect(item.company).toBe("Acme");
  });

  test("the contract's fields are read; links must be http(s)", () => {
    const item = parseMeetingItem({ ...base, provider: "google_calendar", title: "Demo", meetingUrl: "https://meet.google.com/abc", calendarUrl: "javascript:alert(1)", recordingUrl: "https://fathom.video/share/x", outcomeSource: "fathom", pipelineName: "Sales" })!;
    expect(item.provider).toBe("google_calendar");
    expect(item.meetingUrl).toBe("https://meet.google.com/abc");
    expect(item.calendarUrl).toBeNull();
    expect(item.recordingUrl).toBe("https://fathom.video/share/x");
    expect(item.outcomeSource).toBe("fathom");
  });

  test("a row without id, record or start is dropped", () => {
    expect(parseMeetingItem({ ...base, id: undefined })).toBeNull();
    expect(parseMeetingItem({ ...base, startAt: "nope" })).toBeNull();
    expect(parseMeetingItem(null)).toBeNull();
  });
});

describe("tabs and grouping", () => {
  const at = (id: string, day: number, hour: number, extra: Record<string, unknown> = {}) => parseMeetingItem({ ...base, id, startAt: local(2026, 12, day, hour).toISOString(), endAt: local(2026, 12, day, hour, 30).toISOString(), status: "booked", outcome: null, ...extra })!;

  test("upcoming / needs an answer / past", () => {
    const tabs = splitMeetings([at("future", 5, 10), at("ended", 3, 10), at("answered", 2, 10, { outcome: "showed" }), at("cancelled", 6, 10, { status: "cancelled" })], NOW);
    expect(tabs.upcoming.map((m) => m.id)).toEqual(["future"]);
    expect(tabs.needsAnswer.map((m) => m.id)).toEqual(["ended"]);
    expect(tabs.past.map((m) => m.id)).toEqual(["cancelled", "answered"]);
  });

  test("buckets: today, tomorrow, this week, later", () => {
    expect(upcomingBucket(local(2026, 12, 4, 18).toISOString(), NOW)).toBe("today");
    expect(upcomingBucket(local(2026, 12, 5, 8).toISOString(), NOW)).toBe("tomorrow");
    expect(upcomingBucket(local(2026, 12, 10, 8).toISOString(), NOW)).toBe("this_week");
    expect(upcomingBucket(local(2026, 12, 11, 8).toISOString(), NOW)).toBe("later");
    const groups = groupUpcoming([at("a", 4, 12), at("b", 20, 9), at("c", 5, 9)], NOW);
    expect(groups.map((g) => g.bucket)).toEqual(["today", "tomorrow", "later"]);
  });

  test("relative time for today only", () => {
    expect(relativeToday(local(2026, 12, 4, 9, 25).toISOString(), local(2026, 12, 4, 10).toISOString(), NOW)).toBe("In 25 min");
    expect(relativeToday(local(2026, 12, 4, 8, 50).toISOString(), local(2026, 12, 4, 9, 30).toISOString(), NOW)).toBe("Started 10 min ago");
    expect(relativeToday(local(2026, 12, 4, 12).toISOString(), local(2026, 12, 4, 13).toISOString(), NOW)).toBe("In 3 h");
    expect(relativeToday(local(2026, 12, 5, 12).toISOString(), local(2026, 12, 5, 13).toISOString(), NOW)).toBeNull();
  });

  test("filters: search, pipeline, source", () => {
    const m = at("x", 5, 10, { company: "Acme", title: "Pilot review", pipelineName: "Sales", provider: "google_calendar" });
    expect(matchesMeetingFilters(m, { ...EMPTY_MEETING_FILTERS, search: "acme" })).toBe(true);
    expect(matchesMeetingFilters(m, { ...EMPTY_MEETING_FILTERS, search: "pilot" })).toBe(true);
    expect(matchesMeetingFilters(m, { ...EMPTY_MEETING_FILTERS, search: "zzz" })).toBe(false);
    expect(matchesMeetingFilters(m, { ...EMPTY_MEETING_FILTERS, pipeline: "Onboarding" })).toBe(false);
    expect(matchesMeetingFilters(m, { ...EMPTY_MEETING_FILTERS, source: "calcom" })).toBe(false);
  });

  test("title falls back to the lead", () => {
    expect(meetingTitle({ title: null, personName: "Ada" })).toBe("Meeting with Ada");
    expect(meetingTitle({ title: "Demo", personName: "Ada" })).toBe("Demo");
  });

  test("(no recording) only while Fathom is connected", () => {
    expect(lacksRecording({ recordingId: null, recordingUrl: null }, true)).toBe(true);
    expect(lacksRecording({ recordingId: null, recordingUrl: null }, false)).toBe(false);
    expect(lacksRecording({ recordingId: "r", recordingUrl: null }, true)).toBe(false);
  });
});

describe("other shapes", () => {
  test("unmatched meetings keep attendees with an email", () => {
    const [m] = parseUnmatched({ meetings: [{ id: "e1", startAt: base.startAt, endAt: base.endAt, historical: true, externalAttendees: [{ email: "a@x.com", name: "A" }, { name: "no email" }] }] });
    expect(m.historical).toBe(true);
    expect(m.externalAttendees).toEqual([{ email: "a@x.com", name: "A" }]);
  });

  test("record calls: newest first; htmlLink stands in for calendarUrl", () => {
    const body = parseRecordCalls({
      recordings: [
        { id: "old", startedAt: "2026-11-01T10:00:00Z", actionItems: [{ description: "Send deck", completed: true, playbackUrl: "https://fathom.video/x#t=10" }, { completed: false }] },
        { id: "new", startedAt: "2026-12-01T10:00:00Z" },
      ],
      earlierMeetings: [{ id: "e", startAt: "2026-06-01T10:00:00Z", htmlLink: "https://calendar.google.com/event?eid=1" }],
    });
    expect(body.recordings.map((r) => r.id)).toEqual(["new", "old"]);
    expect(body.recordings[1].actionItems).toHaveLength(1);
    expect(body.earlierMeetings[0].calendarUrl).toBe("https://calendar.google.com/event?eid=1");
    expect(parseRecordCalls(undefined)).toEqual({ recordings: [], earlierMeetings: [] });
  });

  test("row meetings", () => {
    expect(parseRowNextMeeting({ id: "m", startAt: base.startAt, endAt: base.endAt })).toMatchObject({ id: "m", meetingUrl: null });
    expect(parseRowNextMeeting(null)).toBeNull();
    expect(parseRowLastMeeting({ startAt: base.startAt, outcome: "no_show", recordingUrl: "https://fathom.video/s" })).toEqual({ startAt: base.startAt, outcome: "no_show", recordingUrl: "https://fathom.video/s" });
    expect(parseRowLastMeeting({ outcome: "showed" })).toBeNull();
  });

  test("safeUrl", () => {
    expect(safeUrl("http://x.com/a")).toBe("http://x.com/a");
    expect(safeUrl("data:text/html,hi")).toBeNull();
    expect(safeUrl("not a url")).toBeNull();
  });
});
