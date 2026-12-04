import { describe, expect, test } from "bun:test";
import { pickRecordingEvent, type RecordingEventCandidate, type RecordingForEvent } from "./recordingEventRules";

const at = (time: string) => new Date(`2026-12-03T${time}:00Z`);

const recording: RecordingForEvent = {
  externalEmails: ["jo@mono.io"],
  scheduledStartAt: null,
  recordingStartAt: at("14:04"),
  meetingUrl: "https://meet.google.com/abc-defg-hij?authuser=0",
};

const event = (id: string, start: string, extra: Partial<RecordingEventCandidate> = {}): RecordingEventCandidate => ({
  id,
  groupKey: `ical-${id}`,
  startAt: at(start),
  externalEmails: ["jo@mono.io"],
  meetingUrl: null,
  cancelled: false,
  allDay: false,
  ...extra,
});

describe("pickRecordingEvent", () => {
  test("the event sharing an outside email within 30 minutes (Mono 14:00 vs recording 14:04)", () => {
    expect(pickRecordingEvent(recording, [event("mono", "14:00")])).toMatchObject({ kind: "linked", eventId: "mono" });
  });

  test("the same call link counts like a shared email", () => {
    const viaLink = event("link", "12:00", { externalEmails: ["someone@else.io"], meetingUrl: "https://meet.google.com/abc-defg-hij" });
    expect(pickRecordingEvent({ ...recording, recordingStartAt: at("12:01") }, [viaLink])).toMatchObject({ kind: "linked", eventId: "link" });
  });

  test("the scheduled start is used as well as the recording start", () => {
    const late = { ...recording, scheduledStartAt: at("16:00"), recordingStartAt: at("16:45") };
    expect(pickRecordingEvent(late, [event("planned", "16:00")])).toMatchObject({ kind: "linked", eventId: "planned" });
  });

  test("nothing past 30 minutes, without a shared email or link, all-day, or with no outside attendee", () => {
    expect(pickRecordingEvent(recording, [event("late", "14:40")])).toEqual({ kind: "none" });
    expect(pickRecordingEvent(recording, [event("stranger", "14:00", { externalEmails: ["x@y.io"] })])).toEqual({ kind: "none" });
    expect(pickRecordingEvent(recording, [event("allday", "14:00", { allDay: true })])).toEqual({ kind: "none" });
    expect(pickRecordingEvent(recording, [event("internal", "14:00", { externalEmails: [], meetingUrl: recording.meetingUrl })])).toEqual({ kind: "none" });
  });

  test("teammates' copies of one meeting are one match", () => {
    const copies = [event("b-copy", "14:00", { groupKey: "ical-1" }), event("a-copy", "14:00", { groupKey: "ical-1" })];
    expect(pickRecordingEvent(recording, copies)).toMatchObject({ kind: "linked", eventId: "a-copy" });
  });

  test("never a cancelled event; email and link beat either; then the closest", () => {
    expect(pickRecordingEvent(recording, [event("cancelled", "14:03", { cancelled: true }), event("live", "14:25")])).toMatchObject({ eventId: "live" });
    expect(pickRecordingEvent(recording, [event("cancelled", "14:03", { cancelled: true })])).toEqual({ kind: "none" });
    const both = event("both", "14:30", { meetingUrl: "https://meet.google.com/abc-defg-hij/" });
    expect(pickRecordingEvent(recording, [event("email-only", "14:00"), both])).toMatchObject({ eventId: "both" });
    expect(pickRecordingEvent(recording, [event("far", "13:40"), event("near", "14:10")])).toMatchObject({ eventId: "near" });
  });

  test("two different meetings fitting equally well are ambiguous", () => {
    const decision = pickRecordingEvent(recording, [event("one", "14:00"), event("two", "14:05")]);
    expect(decision.kind).toBe("ambiguous");
    expect(decision.kind === "ambiguous" && decision.eventIds.sort()).toEqual(["one", "two"]);
  });
});
