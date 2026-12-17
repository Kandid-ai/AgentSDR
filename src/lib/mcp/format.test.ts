import { describe, expect, test } from "bun:test";
import { compact, meetingNeedsAnswer, pickMeetings, referralMissing, sortReferrals, whyInQueueText, draftBody, draftNextSteps, errorResult, iso, jsonResult, personName, recordUrl, stageLabel, truncate } from "./format";

describe("truncate", () => {
  test("keeps short text, trimmed", () => {
    expect(truncate("  hello  ", 10)).toBe("hello");
  });
  test("says how much it cut", () => {
    expect(truncate("abcdefghij", 4)).toBe("abcd…[truncated 6 chars]");
  });
  test("null stays null", () => {
    expect(truncate(null, 5)).toBeNull();
    expect(truncate(undefined, 5)).toBeNull();
  });
});

describe("personName", () => {
  test("prefers the full name", () => {
    expect(personName({ fullName: "Priya Shah", firstName: "P", email: "p@x.com" })).toBe("Priya Shah");
  });
  test("falls back to first + last, then the import's name, then email", () => {
    expect(personName({ firstName: "Priya", lastName: "Shah" })).toBe("Priya Shah");
    expect(personName({ raw: { full_name: "From Import" } })).toBe("From Import");
    expect(personName({ email: "p@x.com" })).toBe("p@x.com");
    expect(personName(null)).toBe("Unknown person");
  });
});

describe("stageLabel", () => {
  test("names category and sub-stage", () => {
    expect(stageLabel("interested", "Meeting Requested")).toBe("Interested › Meeting Requested");
    expect(stageLabel("not_interested", null)).toBe("Not interested");
    expect(stageLabel(null, null)).toBe("Unclassified");
  });
});

describe("drafts", () => {
  test("the rep's edit wins over the AI's text", () => {
    expect(draftBody({ aiBodyText: "ai", editedBodyText: " mine " })).toBe("mine");
    expect(draftBody({ aiBodyText: "ai", editedBodyText: null })).toBe("ai");
  });
  test("every status says what to do next", () => {
    for (const status of ["awaiting_review", "failed", "generating", "delivery_uncertain", "sent"]) {
      expect(draftNextSteps(status).length).toBeGreaterThan(10);
    }
    expect(draftNextSteps("awaiting_review")).toContain("crm_send_draft");
  });
});

describe("results", () => {
  test("json results carry the same object as text and structured content", () => {
    const result = jsonResult({ a: 1 });
    expect(result.structuredContent).toEqual({ a: 1 });
    expect(JSON.parse(result.content[0].text)).toEqual({ a: 1 });
  });
  test("errors are tool results, not throws", () => {
    expect(errorResult("nope")).toEqual({ content: [{ type: "text", text: "nope" }], isError: true });
  });
  test("iso and urls", () => {
    expect(iso(new Date("2026-01-02T03:04:05Z"))).toBe("2026-01-02T03:04:05.000Z");
    expect(iso("not a date")).toBeNull();
    expect(recordUrl("https://app.agentsdr.ai", "abc")).toBe("https://app.agentsdr.ai/crm/records/abc");
  });
});

describe("compact", () => {
  test("drops null, undefined, empty string and empty array only", () => {
    expect(compact({ a: null, b: undefined, c: "", d: [], e: 0, f: false, g: [1], h: "x" })).toEqual({ e: 0, f: false, g: [1], h: "x" });
  });
});

describe("whyInQueueText", () => {
  test("explains a group whose label is only a name", () => {
    expect(whyInQueueText({ group: "task", actionType: "Task due: Call them" })).toContain("Task due: Call them — ");
  });
  test("next_step labels stand alone", () => {
    expect(whyInQueueText({ group: "next_step", actionType: "All 3 follow-ups sent" })).toBe("All 3 follow-ups sent");
  });
  test("no group (open/closed view) is just the label; a named date is appended", () => {
    expect(whyInQueueText({ group: null, actionType: "Awaiting their reply", namedDate: "2026-12-24T00:00:00.000Z" })).toBe("Awaiting their reply · they named 2026-12-24");
  });
});

describe("meetings", () => {
  const now = new Date("2026-12-17T12:00:00Z");
  test("needs an answer only when booked, over and unanswered", () => {
    const base = { status: "booked", outcome: null, answer: null, endAt: "2026-12-17T11:00:00Z" };
    expect(meetingNeedsAnswer(base, now)).toBe(true);
    expect(meetingNeedsAnswer({ ...base, endAt: "2026-12-17T13:00:00Z" }, now)).toBe(false);
    expect(meetingNeedsAnswer({ ...base, answer: "no_show" }, now)).toBe(false);
    expect(meetingNeedsAnswer({ ...base, status: "cancelled" }, now)).toBe(false);
  });
  test("pickMeetings: upcoming soonest first, then newest past, capped", () => {
    const m = (id: string, start: string, end: string, status = "booked") => ({ id, startAt: start, endAt: end, status });
    const picked = pickMeetings([
      m("old", "2026-12-01T10:00:00Z", "2026-12-01T11:00:00Z"),
      m("later", "2026-12-30T10:00:00Z", "2026-12-30T11:00:00Z"),
      m("recent", "2026-12-16T10:00:00Z", "2026-12-16T11:00:00Z"),
      m("soon", "2026-12-18T10:00:00Z", "2026-12-18T11:00:00Z"),
    ], now, 3);
    expect(picked.map((x) => x.id)).toEqual(["soon", "later", "recent"]);
  });
});

describe("referrals", () => {
  test("missing email / phone", () => {
    expect(referralMissing({ email: null, phone: " " })).toEqual(["email", "phone"]);
    expect(referralMissing({ email: "a@b.c", phone: "+91" })).toEqual([]);
  });
  test("pending first, order otherwise kept", () => {
    const sorted = sortReferrals([{ status: "dismissed", n: 1 }, { status: "pending", n: 2 }, { status: "started", n: 3 }, { status: "pending", n: 4 }]);
    expect(sorted.map((x) => x.n)).toEqual([2, 4, 3, 1]);
  });
});
