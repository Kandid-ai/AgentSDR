import { describe, expect, test } from "bun:test";
import {
  calendarEventDecision,
  emailDomain,
  externalAttendees,
  hasLiveExternalAttendee,
  internalDomainsFrom,
  isFreeMailDomain,
  isHistoricalEvent,
  isInternalEmail,
  matchableDomains,
  meetingUrlOf,
  parseGoogleEvent,
  pickMatchedPerson,
  type LeadMeetingRow,
} from "./rules";
import type { CalendarEventAttendee } from "./schema";

const attendee = (email: string, overrides: Partial<CalendarEventAttendee> = {}): CalendarEventAttendee => ({
  email,
  name: null,
  responseStatus: "accepted",
  organizer: false,
  self: false,
  resource: false,
  ...overrides,
});

describe("free mail and internal domains", () => {
  test("free-mail providers match on the first label, with country suffixes", () => {
    for (const domain of ["gmail.com", "googlemail.com", "yahoo.co.in", "hotmail.co.uk", "outlook.com", "icloud.com", "rediffmail.com", "live.com", "me.com", "proton.me", "protonmail.com", "ymail.com", "aol.com"]) {
      expect(isFreeMailDomain(domain)).toBe(true);
    }
    for (const domain of ["kandid.ai", "acme.co.in", "mail.gmail.example.com", "gmail", ""]) {
      expect(isFreeMailDomain(domain)).toBe(false);
    }
  });

  test("the organization's domains are its members' non-free email domains", () => {
    const domains = internalDomainsFrom(["Pulkit@Kandid.ai", "someone@gmail.com", "ops@kandid.ai", "not-an-email"]);
    expect([...domains]).toEqual(["kandid.ai"]);
    expect(isInternalEmail("hardik@kandid.ai", domains)).toBe(true);
    expect(isInternalEmail("friend@gmail.com", domains)).toBe(false);
    expect(emailDomain(" A@B.CO ")).toBe("b.co");
  });

  test("external attendees leave out rooms, the calendar's own address, colleagues and duplicates", () => {
    const internal = new Set(["kandid.ai"]);
    const result = externalAttendees(
      [
        attendee("me@kandid.ai", { self: true }),
        attendee("colleague@kandid.ai"),
        attendee("room@resource.calendar.google.com", { resource: true }),
        attendee("Lead@Acme.com"),
        attendee("lead@acme.com"),
        attendee("founder@gmail.com"),
        attendee("owner@other.io"),
      ],
      internal,
      "owner@other.io",
    );
    expect(result.map((entry) => entry.email)).toEqual(["lead@acme.com", "founder@gmail.com"]);
  });

  test("a meeting is live while one outside attendee has not declined", () => {
    expect(hasLiveExternalAttendee([attendee("a@x.com", { responseStatus: "declined" }), attendee("b@x.com", { responseStatus: "needsAction" })])).toBe(true);
    expect(hasLiveExternalAttendee([attendee("a@x.com", { responseStatus: "declined" })])).toBe(false);
    expect(hasLiveExternalAttendee([])).toBe(false);
  });

  test("domain matching never uses free-mail domains", () => {
    expect(matchableDomains(["a@acme.com", "b@acme.com", "c@gmail.com", "d@yahoo.co.in"])).toEqual(["acme.com"]);
  });
});

describe("Google events", () => {
  const context = { internalDomains: new Set(["kandid.ai"]), ownEmail: "pulkit@kandid.ai" };

  test("a timed event with a Meet link and an outside attendee", () => {
    const parsed = parseGoogleEvent(
      {
        id: "evt1",
        iCalUID: "evt1@google.com",
        status: "confirmed",
        summary: " Demo ",
        start: { dateTime: "2026-12-10T10:00:00+05:30" },
        end: { dateTime: "2026-12-10T10:30:00+05:30" },
        organizer: { email: "Pulkit@kandid.ai" },
        attendees: [
          { email: "pulkit@kandid.ai", self: true, responseStatus: "accepted" },
          { email: "Lead@Acme.com", displayName: "Lea D", responseStatus: "needsAction" },
          { email: "room@resource.calendar.google.com", resource: true },
        ],
        hangoutLink: "https://meet.google.com/abc-defg-hij",
        htmlLink: "https://calendar.google.com/event?eid=1",
        updated: "2026-12-01T00:00:00Z",
      },
      context,
    );
    expect(parsed).not.toBeNull();
    expect(parsed!.title).toBe("Demo");
    expect(parsed!.startAt!.toISOString()).toBe("2026-12-10T04:30:00.000Z");
    expect(parsed!.endAt!.toISOString()).toBe("2026-12-10T05:00:00.000Z");
    expect(parsed!.allDay).toBe(false);
    expect(parsed!.organizerEmail).toBe("pulkit@kandid.ai");
    expect(parsed!.externalEmails).toEqual(["lead@acme.com"]);
    expect(parsed!.attendees.find((entry) => entry.email === "lead@acme.com")?.name).toBe("Lea D");
    expect(parsed!.meetingUrl).toBe("https://meet.google.com/abc-defg-hij");
  });

  test("a cancelled instance without times keeps null times; without an id it is skipped", () => {
    const parsed = parseGoogleEvent({ id: "evt2", status: "cancelled" }, context);
    expect(parsed?.status).toBe("cancelled");
    expect(parsed?.startAt).toBeNull();
    expect(parseGoogleEvent({ status: "confirmed" }, context)).toBeNull();
  });

  test("all-day events are flagged", () => {
    const parsed = parseGoogleEvent({ id: "evt3", start: { date: "2026-12-10" }, end: { date: "2026-12-11" } }, context);
    expect(parsed?.allDay).toBe(true);
    expect(parsed?.startAt?.toISOString()).toBe("2026-12-10T00:00:00.000Z");
  });

  test("the meeting link: Meet, else the conference's video entry, else a URL in the location", () => {
    expect(meetingUrlOf({ conferenceData: { entryPoints: [{ entryPointType: "phone", uri: "tel:+1" }, { entryPointType: "video", uri: "https://zoom.us/j/1" }] } })).toBe("https://zoom.us/j/1");
    expect(meetingUrlOf({ location: "Join at https://teams.microsoft.com/l/meetup-join/x please" })).toBe("https://teams.microsoft.com/l/meetup-join/x");
    expect(meetingUrlOf({ location: "Office, 3rd floor" })).toBeNull();
  });

  test("historical = ended before the calendar was connected", () => {
    const connectedAt = new Date("2026-12-04T10:00:00Z");
    expect(isHistoricalEvent(new Date("2026-12-04T09:59:00Z"), connectedAt)).toBe(true);
    expect(isHistoricalEvent(new Date("2026-12-04T10:30:00Z"), connectedAt)).toBe(false);
  });
});

describe("matching", () => {
  test("an email match wins over a domain match; a person with a record is preferred", () => {
    expect(pickMatchedPerson([{ personId: "e1", hasRecord: false }], [{ personId: "d1", hasRecord: true }])?.personId).toBe("e1");
    expect(pickMatchedPerson([{ personId: "e1", hasRecord: false }, { personId: "e2", hasRecord: true }], [])?.personId).toBe("e2");
    expect(pickMatchedPerson([], [{ personId: "d1", hasRecord: false }, { personId: "d2", hasRecord: true }])?.personId).toBe("d2");
    expect(pickMatchedPerson([], [{ personId: "d1", hasRecord: false }])?.personId).toBe("d1");
    expect(pickMatchedPerson([], [])).toBeNull();
  });
});

describe("what an event does to the lead's meetings", () => {
  const HOUR = 3_600_000;
  const start = new Date("2026-12-10T10:00:00Z");
  const end = new Date(start.getTime() + HOUR / 2);
  const event = (overrides: Partial<{ id: string; live: boolean; startAt: Date; endAt: Date }> = {}) => ({ id: "ce1", live: true, startAt: start, endAt: end, ...overrides });
  const meeting = (overrides: Partial<LeadMeetingRow> = {}): LeadMeetingRow => ({
    id: "m1",
    provider: "google_calendar",
    calendarEventId: "ce1",
    status: "booked",
    startAt: start,
    endAt: end,
    outcome: null,
    ...overrides,
  });

  test("a new event is a new meeting", () => {
    expect(calendarEventDecision(event(), [])).toEqual({ action: "insert" });
  });

  test("a Cal.com booking within 30 minutes is linked instead of doubled", () => {
    const calcom = meeting({ id: "cal", provider: "calcom", calendarEventId: null, startAt: new Date(start.getTime() + 20 * 60_000) });
    expect(calendarEventDecision(event(), [calcom])).toEqual({ action: "link", meetingId: "cal" });
    const far = meeting({ id: "cal", provider: "calcom", calendarEventId: null, startAt: new Date(start.getTime() + 2 * HOUR) });
    expect(calendarEventDecision(event(), [far])).toEqual({ action: "insert" });
  });

  test("a meeting made from a recording is linked like a booking, not doubled", () => {
    const fathom = meeting({ id: "rec", provider: "fathom", calendarEventId: null, startAt: new Date(start.getTime() + 5 * 60_000) });
    expect(calendarEventDecision(event(), [fathom])).toEqual({ action: "link", meetingId: "rec" });
  });

  test("a meeting answered Rescheduled opens again when its event moves, and stays closed when it does not", () => {
    const moved = meeting({ status: "cancelled", answer: "rescheduled" });
    expect(calendarEventDecision(event({ startAt: new Date(start.getTime() + 24 * HOUR), endAt: new Date(end.getTime() + 24 * HOUR) }), [moved]))
      .toEqual({ action: "reopen", meetingId: "m1" });
    expect(calendarEventDecision(event(), [moved]).action).toBe("none");
    expect(calendarEventDecision(event({ startAt: new Date(start.getTime() + HOUR) }), [meeting({ status: "cancelled" })]).action).toBe("none");
  });

  test("a linked Cal.com meeting stays Cal.com's: no update, and a cancelled event only unlinks", () => {
    const calcom = meeting({ provider: "calcom", startAt: new Date(start.getTime() + HOUR) });
    expect(calendarEventDecision(event(), [calcom]).action).toBe("none");
    expect(calendarEventDecision(event({ live: false }), [calcom])).toEqual({ action: "unlink", meetingId: "m1" });
  });

  test("the same times change nothing; new times reschedule", () => {
    expect(calendarEventDecision(event(), [meeting()]).action).toBe("none");
    const later = new Date(start.getTime() + HOUR);
    expect(calendarEventDecision(event({ startAt: later, endAt: new Date(later.getTime() + HOUR / 2) }), [meeting()])).toEqual({ action: "update", meetingId: "m1", startChanged: true });
    expect(calendarEventDecision(event({ endAt: new Date(start.getTime() + HOUR) }), [meeting()])).toEqual({ action: "update", meetingId: "m1", startChanged: false });
  });

  test("a cancelled event cancels its open meeting, once", () => {
    expect(calendarEventDecision(event({ live: false }), [meeting()])).toEqual({ action: "cancel", meetingId: "m1" });
    expect(calendarEventDecision(event({ live: false }), [meeting({ status: "cancelled" })]).action).toBe("none");
    expect(calendarEventDecision(event({ live: false }), [meeting({ outcome: "showed" })]).action).toBe("none");
    expect(calendarEventDecision(event({ live: false }), []).action).toBe("none");
  });

  test("an answered or cancelled meeting is not moved", () => {
    const later = new Date(start.getTime() + HOUR);
    expect(calendarEventDecision(event({ startAt: later, endAt: later }), [meeting({ outcome: "no_show" })]).action).toBe("none");
    expect(calendarEventDecision(event({ startAt: later, endAt: later }), [meeting({ status: "cancelled" })]).action).toBe("none");
  });
});
