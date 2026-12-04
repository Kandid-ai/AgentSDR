import { describe, expect, test } from "bun:test";
import {
  decodeMeetingLogCursor,
  encodeMeetingLogCursor,
  meetingEntryId,
  parseMeetingEntryId,
  parseMeetingLinkRequest,
  parseMeetingLogQuery,
} from "./logRules";

const ID = "0f8e6f1e-6a43-4a4e-9a2d-5c1b2e3f4a5b";

describe("entry ids", () => {
  test("round-trip the three kinds; anything else is not an entry", () => {
    for (const kind of ["ev", "mt", "rec"] as const) {
      expect(parseMeetingEntryId(meetingEntryId({ kind, id: ID }))).toEqual({ kind, id: ID });
    }
    expect(parseMeetingEntryId(`xx:${ID}`)).toBeNull();
    expect(parseMeetingEntryId("ev:not-a-uuid")).toBeNull();
    expect(parseMeetingEntryId(ID)).toBeNull();
  });
});

describe("the cursor", () => {
  test("keeps microseconds and the entry id", () => {
    const cursor = { startAt: "2026-11-24T14:15:18.260628Z", id: `rec:${ID}` };
    expect(decodeMeetingLogCursor(encodeMeetingLogCursor(cursor))).toEqual(cursor);
    expect(decodeMeetingLogCursor("garbage")).toBeNull();
    expect(decodeMeetingLogCursor(Buffer.from("2026-01-01T00:00:00Z|nope").toString("base64url"))).toBeNull();
  });
});

describe("the list query", () => {
  test("defaults to Upcoming with no filters", () => {
    expect(parseMeetingLogQuery(new URLSearchParams())).toEqual({
      ok: true,
      value: { tab: "upcoming", q: null, pipelineId: null, hasRecording: false, linked: null, userId: null, from: null, to: null, cursor: null },
    });
  });

  test("reads every filter", () => {
    const parsed = parseMeetingLogQuery(new URLSearchParams(`tab=past&q=%20Acme%20%20Inc&pipelineId=${ID}&hasRecording=1&linked=0&userId=${ID}&from=2026-01-01&to=2026-02-01`));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.tab).toBe("past");
    expect(parsed.value.q).toBe("Acme Inc");
    expect(parsed.value.hasRecording).toBe(true);
    expect(parsed.value.linked).toBe(false);
    expect(parsed.value.from?.toISOString()).toBe("2026-01-01T00:00:00.000Z");
  });

  test("refuses a bad tab, id, date or cursor", () => {
    expect(parseMeetingLogQuery(new URLSearchParams("tab=later")).ok).toBe(false);
    expect(parseMeetingLogQuery(new URLSearchParams("pipelineId=1")).ok).toBe(false);
    expect(parseMeetingLogQuery(new URLSearchParams("from=yesterday")).ok).toBe(false);
    expect(parseMeetingLogQuery(new URLSearchParams("cursor=abc")).ok).toBe(false);
  });
});

describe("the link request", () => {
  test("a record, or a new lead from an attendee", () => {
    expect(parseMeetingLinkRequest({ recordId: ID.toUpperCase() })).toEqual({ ok: true, value: { recordId: ID } });
    expect(parseMeetingLinkRequest({ create: { email: " Jo@Acme.com ", name: " Jo  Lead " } })).toEqual({
      ok: true,
      value: { create: { email: "jo@acme.com", name: "Jo Lead", company: null } },
    });
  });

  test("exactly one of the two, well formed", () => {
    expect(parseMeetingLinkRequest({}).ok).toBe(false);
    expect(parseMeetingLinkRequest({ recordId: ID, create: { email: "a@b.co" } }).ok).toBe(false);
    expect(parseMeetingLinkRequest({ recordId: "nope" }).ok).toBe(false);
    expect(parseMeetingLinkRequest({ create: { email: "not-an-email" } }).ok).toBe(false);
    expect(parseMeetingLinkRequest({ create: { email: "a@b.co", phone: "1" } }).ok).toBe(false);
  });
});
