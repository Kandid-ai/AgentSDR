import { describe, expect, test } from "bun:test";
import {
  adjustUnlinked,
  appendEntries,
  attendeeChips,
  attendeeDomains,
  buildLogQuery,
  companyFromDomain,
  dateRangeBounds,
  dueLabel,
  EMPTY_LOG_FILTERS,
  entryTitle,
  eventIdOf,
  groupEntriesByDay,
  isFiltering,
  leadPrefill,
  logDayLabel,
  logPath,
  needsOutcome,
  notesBadge,
  notesPreview,
  notesStateOf,
  openOwnSteps,
  parseEntryResponse,
  parseMeetingLogEntry,
  parseMeetingLogPage,
  parseMeetingNotes,
  parseNotesState,
  parseRecordingNotesMap,
  parseRecordSearch,
  replaceEntry,
  showsEarlierBadge,
  withNotesState,
  type MeetingLogEntry,
} from "./meetingLog";

const local = (y: number, m: number, d: number, h = 10, min = 0) => new Date(y, m - 1, d, h, min);
const NOW = local(2026, 12, 4, 9, 0);

const NOTES = {
  summary: "They want a pilot in January.",
  needs: ["Faster onboarding"],
  objections: [],
  pricing: "₹50k a month discussed",
  promises: ["Send the case study"],
  decisionMakers: ["Priya (CTO)"],
  sentiment: "positive",
  nextSteps: [
    { id: "s1", title: "Send the case study", owner: "us", dueInDays: 1, why: "Promised on the call" },
    { id: "s2", title: "Share security questionnaire", owner: "them", dueInDays: null, why: "" },
    { id: "s3", title: "Book the pilot kickoff", owner: "us", dueInDays: 5, why: "" },
  ],
  suggestedStage: { subcategoryId: "sub-1", name: "Pilot", pipelineName: "Sales", why: "They agreed to a pilot" },
  suggestedFields: [{ key: "x_deal_value", name: "Deal value", value: 50000, why: "Quoted" }],
  applied: { tasks: ["s1"], stage: false, fields: [] },
};

const ENTRY = {
  id: "ev:abc",
  startAt: local(2026, 12, 3, 15).toISOString(),
  endAt: local(2026, 12, 3, 15, 30).toISOString(),
  title: null,
  source: "google_calendar",
  status: "booked",
  historical: false,
  attendees: [
    { email: "me@ours.com", name: "Me", external: false },
    { email: "ada@acme.io", name: "Ada", external: true },
    { email: "bob@acme.io", name: null, external: true },
    { email: "cy@acme.io", name: "Cy", external: true },
  ],
  connectionUser: { userId: "u1", name: "Pulkit" },
  lead: { recordId: "r1", personId: "p1", name: "Ada Lovelace", company: "Acme", companyDomain: "acme.io", stageName: "Interested", pipelineName: "Sales", ownerUserId: null },
  meetingId: "m1",
  outcome: null,
  outcomeSource: null,
  answer: null,
  answerNotes: null,
  reviewState: "none",
  meetingUrl: "https://meet.google.com/abc",
  calendarUrl: "javascript:alert(1)",
  recording: { id: "rec1", shareUrl: "https://fathom.video/x", summaryMarkdown: "## Hi", actionItems: [{ description: "Follow up", completed: false }], notesStatus: "ready", notes: NOTES, notesError: null },
};

const entry = (overrides: Record<string, unknown> = {}): MeetingLogEntry => parseMeetingLogEntry({ ...ENTRY, ...overrides })!;

describe("parseMeetingNotes", () => {
  test("reads the contract's shape", () => {
    const notes = parseMeetingNotes(NOTES)!;
    expect(notes.nextSteps.map((s) => s.owner)).toEqual(["us", "them", "us"]);
    expect(notes.suggestedStage?.name).toBe("Pilot");
    expect(notes.suggestedFields[0].value).toBe(50000);
    expect(notes.applied.tasks).toEqual(["s1"]);
    expect(notes.sentiment).toBe("positive");
  });

  test("drops what it cannot use and fills ids", () => {
    const notes = parseMeetingNotes({
      summary: "x",
      nextSteps: [{ title: "No id" }, { id: "s9" }, "junk"],
      suggestedStage: { name: "No id" },
      suggestedFields: [{ key: "k", value: null }, { key: "j", value: "yes" }],
      sentiment: "ecstatic",
    })!;
    expect(notes.nextSteps).toEqual([{ id: "step-0", title: "No id", owner: "us", dueInDays: null, why: "" }]);
    expect(notes.suggestedStage).toBeNull();
    expect(notes.suggestedFields.map((f) => f.key)).toEqual(["j"]);
    expect(notes.suggestedFields[0].name).toBe("j");
    expect(notes.sentiment).toBeNull();
    expect(notes.applied).toEqual({ tasks: [], stage: false, fields: [] });
  });

  test("nothing readable is null", () => {
    expect(parseMeetingNotes(null)).toBeNull();
    expect(parseMeetingNotes({})).toBeNull();
    expect(parseMeetingNotes([])).toBeNull();
  });
});

describe("parseNotesState", () => {
  test("the log's names", () => {
    expect(parseNotesState({ notesStatus: "failed", notesError: "Timeout" })).toEqual({ status: "failed", notes: null, error: "Timeout" });
  });
  test("the column names, and notes without a status read as ready", () => {
    const state = parseNotesState({ aiNotes: NOTES });
    expect(state.status).toBe("ready");
    expect(state.notes?.summary).toBe(NOTES.summary);
  });
  test("nothing is no notes", () => {
    expect(parseNotesState({})).toEqual({ status: null, notes: null, error: null });
  });
});

describe("parseMeetingLogEntry", () => {
  test("the full entry", () => {
    const e = entry();
    expect(e.source).toBe("google_calendar");
    expect(e.calendarUrl).toBeNull();
    expect(e.meetingUrl).toBe("https://meet.google.com/abc");
    expect(e.lead?.recordId).toBe("r1");
    expect(e.recording?.status).toBe("ready");
    expect(e.recording?.notes?.nextSteps).toHaveLength(3);
    expect(e.recording?.actionItems[0]).toEqual({ description: "Follow up", completed: false, assigneeEmail: null, assigneeName: null, playbackUrl: null });
  });

  test("a minimal entry", () => {
    const e = parseMeetingLogEntry({ id: "rec:1", startAt: "2026-12-01T10:00:00Z", attendees: [{ email: "x@y.com" }, { name: "no email" }] })!;
    expect(e.endAt).toBe(e.startAt);
    expect(e.source).toBe("calcom");
    expect(e.attendees).toEqual([{ email: "x@y.com", name: null, external: true }]);
    expect(e.lead).toBeNull();
    expect(e.recording).toBeNull();
    expect(e.connectionUser).toBeNull();
  });

  test("without an id or start it is no entry", () => {
    expect(parseMeetingLogEntry({ startAt: "2026-12-01T10:00:00Z" })).toBeNull();
    expect(parseMeetingLogEntry({ id: "x", startAt: "not a date" })).toBeNull();
  });

  test("a route's answer, bare or wrapped", () => {
    expect(parseEntryResponse(ENTRY)?.id).toBe("ev:abc");
    expect(parseEntryResponse({ entry: ENTRY })?.id).toBe("ev:abc");
    expect(parseEntryResponse({ ok: true })).toBeNull();
  });
});

describe("parseMeetingLogPage", () => {
  test("entries, cursor and counts", () => {
    const page = parseMeetingLogPage({ entries: [ENTRY, { bad: true }], nextCursor: "c2", counts: { upcoming: 3, needsAnswer: 1, past: 40, unlinked: -2 } });
    expect(page.entries).toHaveLength(1);
    expect(page.nextCursor).toBe("c2");
    expect(page.counts).toEqual({ upcoming: 3, needsAnswer: 1, past: 40, unlinked: 0 });
  });
  test("no counts is null, not zeros", () => {
    expect(parseMeetingLogPage({ entries: [] }).counts).toBeNull();
  });
});

describe("list helpers", () => {
  test("appendEntries keeps the first copy", () => {
    const a = entry({ id: "a" });
    const b = entry({ id: "b" });
    expect(appendEntries([a], [a, b]).map((e) => e.id)).toEqual(["a", "b"]);
  });
  test("replaceEntry", () => {
    const a = entry({ id: "a" });
    const changed = { ...a, title: "New" };
    expect(replaceEntry([a, entry({ id: "b" })], changed)[0].title).toBe("New");
  });
  test("attendeeChips shows two outsiders and counts the rest", () => {
    const chips = attendeeChips(entry().attendees);
    expect(chips.shown.map((a) => a.email)).toEqual(["ada@acme.io", "bob@acme.io"]);
    expect(chips.more).toBe(1);
  });
  test("entryTitle: the title, the lead, an attendee, or Meeting", () => {
    expect(entryTitle(entry({ title: " Demo " }))).toBe("Demo");
    expect(entryTitle(entry())).toBe("Meeting with Ada Lovelace");
    expect(entryTitle(entry({ lead: null }))).toBe("Meeting with Ada");
    expect(entryTitle(entry({ lead: null, attendees: [] }))).toBe("Meeting");
  });
  test("needsOutcome: ended, booked, unanswered, on a lead, not historical", () => {
    expect(needsOutcome(entry(), NOW)).toBe(true);
    expect(needsOutcome(entry({ outcome: "showed" }), NOW)).toBe(false);
    expect(needsOutcome(entry({ status: "cancelled" }), NOW)).toBe(false);
    expect(needsOutcome(entry({ meetingId: null }), NOW)).toBe(false);
    expect(needsOutcome(entry({ historical: true }), NOW)).toBe(false);
    expect(needsOutcome(entry({ endAt: local(2026, 12, 5).toISOString() }), NOW)).toBe(false);
  });
  test("notesBadge", () => {
    expect(notesBadge(entry().recording)).toBe("ready");
    expect(notesBadge(entry({ recording: { id: "r", notesStatus: "pending" } }).recording)).toBe("pending");
    expect(notesBadge(entry({ recording: { id: "r", notesStatus: "failed" } }).recording)).toBeNull();
    expect(notesBadge(null)).toBeNull();
  });
});

describe("days", () => {
  test("logDayLabel", () => {
    expect(logDayLabel("2026-12-04", NOW)).toBe("Today");
    expect(logDayLabel("2026-12-05", NOW)).toBe("Tomorrow");
    expect(logDayLabel("2026-12-03", NOW)).toBe("Yesterday");
    expect(logDayLabel("2026-12-01", NOW)).toBe("Tue 1 Dec");
    expect(logDayLabel("2025-11-28", NOW)).toBe("Fri 28 Nov 2025");
  });
  test("groupEntriesByDay keeps the server's order", () => {
    const days = groupEntriesByDay([
      entry({ id: "a", startAt: local(2026, 12, 4, 15).toISOString() }),
      entry({ id: "b", startAt: local(2026, 12, 4, 9).toISOString() }),
      entry({ id: "c", startAt: local(2026, 12, 2, 9).toISOString() }),
    ]);
    expect(days.map((d) => [d.key, d.entries.map((e) => e.id)])).toEqual([["2026-12-04", ["a", "b"]], ["2026-12-02", ["c"]]]);
  });
});

describe("filters and the query", () => {
  test("dateRangeBounds", () => {
    expect(dateRangeBounds({ range: "all", customFrom: "", customTo: "" }, NOW)).toEqual({ from: null, to: null });
    expect(dateRangeBounds({ range: "30d", customFrom: "", customTo: "" }, NOW)).toEqual({ from: new Date(NOW.getTime() - 30 * 86_400_000).toISOString(), to: null });
    expect(dateRangeBounds({ range: "custom", customFrom: "2026-11-01", customTo: "2026-11-30" }, NOW)).toEqual({
      from: local(2026, 11, 1, 0).toISOString(),
      to: new Date(2026, 10, 30, 23, 59, 59, 999).toISOString(),
    });
    expect(dateRangeBounds({ range: "custom", customFrom: "garbage", customTo: "" }, NOW)).toEqual({ from: null, to: null });
  });
  test("buildLogQuery sends only what is set", () => {
    expect(buildLogQuery("past", EMPTY_LOG_FILTERS, NOW)).toBe("?tab=past");
    const query = new URLSearchParams(buildLogQuery("unlinked", { ...EMPTY_LOG_FILTERS, q: " acme ", pipelineId: "p1", hasRecording: true, userId: "u1", range: "90d" }, NOW, "c2"));
    expect(query.get("tab")).toBe("unlinked");
    expect(query.get("q")).toBe("acme");
    expect(query.get("pipelineId")).toBe("p1");
    expect(query.get("hasRecording")).toBe("1");
    expect(query.get("userId")).toBe("u1");
    expect(query.get("from")).toBe(new Date(NOW.getTime() - 90 * 86_400_000).toISOString());
    expect(query.has("to")).toBe(false);
    expect(query.get("cursor")).toBe("c2");
  });
  test("isFiltering", () => {
    expect(isFiltering(EMPTY_LOG_FILTERS)).toBe(false);
    expect(isFiltering({ ...EMPTY_LOG_FILTERS, hasRecording: true })).toBe(true);
    expect(isFiltering({ ...EMPTY_LOG_FILTERS, q: "  " })).toBe(false);
  });
  test("logPath and eventIdOf", () => {
    expect(logPath("ev:1234")).toBe("/api/meetings/log/ev:1234");
    expect(logPath("rec:a/b", "/link")).toBe("/api/meetings/log/rec:a%2Fb/link");
    expect(eventIdOf("ev:1234")).toBe("1234");
    expect(eventIdOf("mt:1234")).toBeNull();
    expect(eventIdOf("ev:")).toBeNull();
  });
});

describe("linking", () => {
  test("parseRecordSearch takes a list or a wrapper", () => {
    const row = { recordId: "r1", name: "Ada", company: "Acme", stageName: null, pipelineName: "Sales" };
    expect(parseRecordSearch([row])).toEqual([row]);
    expect(parseRecordSearch({ results: [row] })).toEqual([row]);
    expect(parseRecordSearch({ records: [{ id: "r2" }] })).toEqual([{ recordId: "r2", name: "Unnamed lead", company: null, stageName: null, pipelineName: null }]);
    expect(parseRecordSearch({})).toEqual([]);
  });
  test("companyFromDomain", () => {
    expect(companyFromDomain("acme-labs.co.uk")).toBe("Acme Labs");
    expect(companyFromDomain("www.Stripe.com")).toBe("Stripe");
    expect(companyFromDomain("mail.bigcorp.io")).toBe("Bigcorp");
    expect(companyFromDomain("gmail.com")).toBeNull();
    expect(companyFromDomain("localhost")).toBeNull();
    expect(companyFromDomain(null)).toBeNull();
  });
  test("leadPrefill", () => {
    expect(leadPrefill({ email: "ada@acme.io", name: "Ada" })).toEqual({ email: "ada@acme.io", name: "Ada", company: "Acme" });
    expect(leadPrefill({ email: "bob@gmail.com", name: null })).toEqual({ email: "bob@gmail.com", name: "", company: "" });
  });
  test("adjustUnlinked never goes below zero", () => {
    const counts = { upcoming: 0, needsAnswer: 0, past: 0, unlinked: 1 };
    expect(adjustUnlinked(counts, -1)?.unlinked).toBe(0);
    expect(adjustUnlinked(counts, -5)?.unlinked).toBe(0);
    expect(adjustUnlinked(null, 1)).toBeNull();
  });
});

describe("notes helpers", () => {
  const notes = parseMeetingNotes(NOTES)!;
  test("openOwnSteps: ours, not yet a task", () => {
    expect(openOwnSteps(notes).map((s) => s.id)).toEqual(["s3"]);
  });
  test("dueLabel", () => {
    expect(dueLabel(null)).toBeNull();
    expect(dueLabel(0)).toBe("Due today");
    expect(dueLabel(1)).toBe("Due tomorrow");
    expect(dueLabel(4)).toBe("Due in 4 days");
  });
  test("notesStateOf and withNotesState match the recording", () => {
    const e = entry();
    expect(notesStateOf(e, "rec1")?.status).toBe("ready");
    expect(notesStateOf(e, "other")).toBeNull();
    const pending = withNotesState(e, "rec1", { status: "pending", notes: null, error: null });
    expect(pending.recording?.status).toBe("pending");
    expect(pending.recording?.shareUrl).toBe("https://fathom.video/x");
    expect(withNotesState(e, "other", { status: "pending", notes: null, error: null })).toBe(e);
  });
  test("parseRecordingNotesMap keeps recordings that carry notes", () => {
    const map = parseRecordingNotesMap({ recordings: [{ id: "a", notesStatus: "pending" }, { id: "b" }, { id: "c", notes: NOTES }] });
    expect([...map.keys()]).toEqual(["a", "c"]);
    expect(map.get("c")?.status).toBe("ready");
  });
});

describe("row extras", () => {
  test("attendeeDomains: outsiders' company domains, no free mail, no repeats", () => {
    expect(attendeeDomains(entry().attendees)).toEqual(["acme.io"]);
    expect(attendeeDomains([
      { email: "a@gmail.com", name: null, external: true },
      { email: "b@www.Beta.co", name: null, external: true },
      { email: "c@ours.com", name: null, external: false },
      { email: "d@gamma.dev", name: null, external: true },
    ])).toEqual(["beta.co", "gamma.dev"]);
    expect(attendeeDomains([{ email: "broken", name: null, external: true }])).toEqual([]);
  });
  test("showsEarlierBadge only in Not linked", () => {
    expect(showsEarlierBadge({ historical: true }, "unlinked")).toBe(true);
    expect(showsEarlierBadge({ historical: true }, "past")).toBe(false);
    expect(showsEarlierBadge({ historical: true }, "needs_answer")).toBe(false);
    expect(showsEarlierBadge({ historical: false }, "unlinked")).toBe(false);
  });
  test("notesPreview: the summary of ready notes", () => {
    expect(notesPreview(entry().recording)).toBe(NOTES.summary);
    expect(notesPreview(entry({ recording: { id: "r", notesStatus: "pending", notes: NOTES } }).recording)).toBeNull();
    expect(notesPreview(null)).toBeNull();
  });
});
