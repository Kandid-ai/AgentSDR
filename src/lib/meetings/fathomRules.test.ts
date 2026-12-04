import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import {
  callRecordedEventData,
  fathomWebhookUrl,
  isHistoricalRecording,
  isLocalOrigin,
  nameToFill,
  nextDayAtTen,
  normalizeMeetingUrl,
  parseFathomCredentials,
  parseFathomMeeting,
  pickRecordingMeeting,
  recordingEndedAt,
  recordingTaskTitle,
  retryAfterMs,
  taskActionItems,
  verifyStandardWebhook,
  type FathomMeeting,
  type RecordingMeetingCandidate,
} from "./fathomRules";

const INTERNAL = new Set(["kandid.ai"]);

const MEETING: FathomMeeting = {
  title: "Kandid <> Acme",
  meeting_title: "Acme demo",
  url: "https://fathom.video/calls/123",
  share_url: "https://fathom.video/share/abc",
  created_at: "2026-12-01T10:40:00Z",
  scheduled_start_time: "2026-12-01T10:00:00Z",
  scheduled_end_time: "2026-12-01T10:30:00Z",
  recording_id: 123456,
  recording_start_time: "2026-12-01T10:02:00Z",
  recording_end_time: "2026-12-01T10:33:00Z",
  meeting_url: "https://meet.google.com/abc-defg-hij?authuser=0",
  recorded_by: { name: "Pulkit", email: "Pulkit@kandid.ai", email_domain: "kandid.ai" },
  calendar_invitees: [
    { name: "Pulkit", email: "pulkit@kandid.ai", is_external: false },
    { name: "Hardik", email: "hardik@kandid.ai", is_external: true },
    { name: "Jane Doe", email: "Jane@Acme.com", is_external: true },
    { name: "Jane Doe", email: "jane@acme.com", is_external: true },
    { name: null, matched_speaker_display_name: "Bob", email: "bob@gmail.com", is_external: true },
    { name: "Nope", email: "not-an-email" },
  ],
  default_summary: { template_name: "General", markdown_formatted: "## Summary\n- They want a pilot" },
  action_items: [
    { description: "Send the proposal", completed: false, recording_playback_url: "https://fathom.video/share/abc?timestamp=60", assignee: { name: "Pulkit", email: "pulkit@kandid.ai" } },
    { description: "Share security docs", completed: false, assignee: { name: "Jane", email: "jane@acme.com" } },
    { description: "Book follow-up", completed: true, assignee: null },
    { description: "Loop in finance", completed: false, assignee: null },
    { description: "  ", completed: false },
  ],
};

describe("Fathom meetings", () => {
  test("a meeting becomes a recording row, outside invitees picked by is_external and the org's domains", () => {
    const parsed = parseFathomMeeting(MEETING, { internalDomains: INTERNAL })!;
    expect(parsed.providerRecordingId).toBe("123456");
    expect(parsed.title).toBe("Acme demo");
    expect(parsed.recordedByEmail).toBe("pulkit@kandid.ai");
    expect(parsed.invitees.map((i) => [i.email, i.external])).toEqual([
      ["pulkit@kandid.ai", false],
      ["hardik@kandid.ai", false], // Fathom says external, but it is the organization's domain
      ["jane@acme.com", true],
      ["bob@gmail.com", true],
    ]);
    expect(parsed.invitees[3].name).toBe("Bob");
    expect(parsed.externalEmails).toEqual(["jane@acme.com", "bob@gmail.com"]);
    expect(parsed.summaryMarkdown).toContain("pilot");
    expect(parsed.actionItems).toHaveLength(4);
    expect(parsed.actionItems[0]).toEqual({
      description: "Send the proposal",
      completed: false,
      assigneeEmail: "pulkit@kandid.ai",
      assigneeName: "Pulkit",
      timestamp: null,
      playbackUrl: "https://fathom.video/share/abc?timestamp=60",
    });
  });

  test("no recording id, no row", () => {
    expect(parseFathomMeeting({ ...MEETING, recording_id: null }, { internalDomains: INTERNAL })).toBeNull();
  });

  test("historical: ended before the connection", () => {
    const parsed = parseFathomMeeting(MEETING, { internalDomains: INTERNAL })!;
    const ended = recordingEndedAt(parsed)!;
    expect(ended.toISOString()).toBe("2026-12-01T10:33:00.000Z");
    expect(isHistoricalRecording(ended, new Date("2026-12-02T00:00:00Z"))).toBe(true);
    expect(isHistoricalRecording(ended, new Date("2026-11-30T00:00:00Z"))).toBe(false);
    expect(isHistoricalRecording(null, new Date())).toBe(false);
  });

  test("only open items for our side become tasks", () => {
    const parsed = parseFathomMeeting(MEETING, { internalDomains: INTERNAL })!;
    expect(taskActionItems(parsed.actionItems, INTERNAL).map((item) => item.description)).toEqual(["Send the proposal", "Loop in finance"]);
    expect(recordingTaskTitle("  a\n  b ")).toBe("a b");
    expect(recordingTaskTitle("x".repeat(300))).toHaveLength(200);
  });

  test("the history event keeps a capped summary and the action items", () => {
    const data = callRecordedEventData({
      id: "rec-1",
      title: "Acme demo",
      startedAt: new Date("2026-12-01T10:02:00Z"),
      shareUrl: "https://fathom.video/share/abc",
      summaryMarkdown: "y".repeat(5000),
      actionItems: [{ description: "Send", completed: false, assigneeEmail: null, assigneeName: null, timestamp: null, playbackUrl: null }],
    });
    expect(data.recordingId).toBe("rec-1");
    expect((data.summary as string).length).toBe(4000);
    expect(data.actionItems).toEqual([{ description: "Send", assigneeEmail: null, completed: false }]);
  });

  test("due 10:00 the next day in the organization's time zone", () => {
    expect(nextDayAtTen("Asia/Kolkata", new Date("2026-12-01T20:00:00Z")).toISOString()).toBe("2026-12-03T04:30:00.000Z");
    expect(nextDayAtTen("UTC", new Date("2026-12-31T23:00:00Z")).toISOString()).toBe("2027-01-01T10:00:00.000Z");
    expect(nextDayAtTen("Not/AZone", new Date("2026-12-01T08:00:00Z")).toISOString()).toBe("2026-12-02T10:00:00.000Z");
  });
});

describe("which meeting a recording was", () => {
  const recording = {
    externalEmails: ["jane@acme.com"],
    scheduledStartAt: new Date("2026-12-01T10:00:00Z"),
    recordingStartAt: new Date("2026-12-01T10:02:00Z"),
    meetingUrl: "https://meet.google.com/abc-defg-hij",
  };
  const candidate = (over: Partial<RecordingMeetingCandidate>): RecordingMeetingCandidate => ({
    meetingId: "m",
    recordId: "r",
    calendarEventId: null,
    startAt: new Date("2026-12-01T10:00:00Z"),
    externalEmails: [],
    meetingUrl: null,
    cancelled: false,
    ...over,
  });

  test("a shared outside email within 30 minutes", () => {
    expect(pickRecordingMeeting(recording, [candidate({ meetingId: "a", externalEmails: ["jane@acme.com"], startAt: new Date("2026-12-01T10:25:00Z") })])?.meetingId).toBe("a");
    expect(pickRecordingMeeting(recording, [candidate({ meetingId: "a", externalEmails: ["jane@acme.com"], startAt: new Date("2026-12-01T10:31:00Z") })])).toBeNull();
    expect(pickRecordingMeeting(recording, [candidate({ meetingId: "a", externalEmails: ["bob@acme.com"] })])).toBeNull();
  });

  test("or the same call link", () => {
    expect(pickRecordingMeeting(recording, [candidate({ meetingId: "b", meetingUrl: "https://Meet.google.com/abc-defg-hij/?pli=1", startAt: new Date("2026-12-01T11:30:00Z") })])?.meetingId).toBe("b");
    expect(normalizeMeetingUrl("not a url")).toBeNull();
  });

  test("booked before cancelled, then the closest", () => {
    const picked = pickRecordingMeeting(recording, [
      candidate({ meetingId: "cancelled", externalEmails: ["jane@acme.com"], cancelled: true }),
      candidate({ meetingId: "far", externalEmails: ["jane@acme.com"], startAt: new Date("2026-12-01T10:20:00Z") }),
      candidate({ meetingId: "near", externalEmails: ["jane@acme.com"], startAt: new Date("2026-12-01T10:05:00Z") }),
    ]);
    expect(picked?.meetingId).toBe("near");
  });
});

describe("names from meetings", () => {
  test("fills only a missing name or one that is the email", () => {
    expect(nameToFill({ fullName: null, email: "jane@acme.com" }, "Jane Doe")).toBe("Jane Doe");
    expect(nameToFill({ fullName: "jane@acme.com", email: "Jane@acme.com" }, "Jane Doe")).toBe("Jane Doe");
    expect(nameToFill({ fullName: "Jane D.", email: "jane@acme.com" }, "Jane Doe")).toBeNull();
    expect(nameToFill({ fullName: null, email: "jane@acme.com" }, "jane@acme.com")).toBeNull();
    expect(nameToFill({ fullName: null, email: "jane@acme.com" }, "  ")).toBeNull();
  });
});

describe("the Fathom webhook", () => {
  const secretBytes = Buffer.from("a-test-secret-of-some-length!!");
  const secret = `whsec_${secretBytes.toString("base64")}`;
  const body = JSON.stringify({ recording_id: 1 });
  const now = new Date("2026-12-04T12:00:00Z");
  const timestamp = String(Math.floor(now.getTime() / 1000));
  const sign = (id: string, ts: string, payload: string) => createHmac("sha256", secretBytes).update(`${id}.${ts}.${payload}`).digest("base64");

  test("a Standard Webhooks signature verifies", () => {
    const signature = `v1,${sign("msg_1", timestamp, body)}`;
    expect(verifyStandardWebhook({ secret, id: "msg_1", timestamp, signature, body, now })).toEqual({ ok: true });
    // Several signatures (a rotated secret): any one may match.
    expect(verifyStandardWebhook({ secret, id: "msg_1", timestamp, signature: `v1,AAAA ${signature}`, body, now }).ok).toBe(true);
  });

  test("tampering, a stale timestamp or missing headers are refused", () => {
    const signature = `v1,${sign("msg_1", timestamp, body)}`;
    expect(verifyStandardWebhook({ secret, id: "msg_1", timestamp, signature, body: body + " ", now }).ok).toBe(false);
    expect(verifyStandardWebhook({ secret, id: "msg_2", timestamp, signature, body, now }).ok).toBe(false);
    const old = String(Number(timestamp) - 6 * 60);
    expect(verifyStandardWebhook({ secret, id: "msg_1", timestamp: old, signature: `v1,${sign("msg_1", old, body)}`, body, now }).ok).toBe(false);
    expect(verifyStandardWebhook({ secret, id: null, timestamp, signature, body, now }).ok).toBe(false);
    expect(verifyStandardWebhook({ secret, id: "msg_1", timestamp, signature: `v2,${sign("msg_1", timestamp, body)}`, body, now }).ok).toBe(false);
  });

  test("its URL names the connection; localhost gets none", () => {
    expect(fathomWebhookUrl("https://app.agentsdr.ai/", "c-1")).toBe("https://app.agentsdr.ai/api/webhooks/fathom?c=c-1");
    expect(isLocalOrigin("http://localhost:3001")).toBe(true);
    expect(isLocalOrigin("http://127.0.0.1:3000")).toBe(true);
    expect(isLocalOrigin(null)).toBe(true);
    expect(isLocalOrigin("https://app.agentsdr.ai")).toBe(false);
  });
});

describe("Fathom credentials and limits", () => {
  test("credentials need a key", () => {
    expect(parseFathomCredentials(JSON.stringify({ apiKey: "k", webhookId: 42, webhookSecret: "whsec_x" }))).toEqual({ apiKey: "k", webhookId: "42", webhookSecret: "whsec_x" });
    expect(parseFathomCredentials(JSON.stringify({ apiKey: "k" }))).toEqual({ apiKey: "k", webhookId: null, webhookSecret: null });
    expect(parseFathomCredentials("{}")).toBeNull();
    expect(parseFathomCredentials("nope")).toBeNull();
  });

  test("Retry-After in seconds or as a date, capped", () => {
    const now = new Date("2026-12-04T12:00:00Z");
    expect(retryAfterMs("7", 1000, now)).toBe(7000);
    expect(retryAfterMs(null, 1000, now)).toBe(1000);
    expect(retryAfterMs("Fri, 04 Dec 2026 12:00:30 GMT", 1000, now)).toBe(30_000);
    expect(retryAfterMs("9999", 1000, now)).toBe(120_000);
  });
});
