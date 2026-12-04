import { describe, expect, test } from "bun:test";
import {
  formatTranscript,
  mergeApplied,
  NEXT_STEPS_MAX,
  parseApplyRequest,
  parseNotesOutput,
  planApply,
  readStoredNotes,
  stageMoveAllowed,
  stageOptionsFor,
  stepDueAt,
  trimTranscript,
  validateMeetingNotes,
  type NotesCurrentStage,
  type NotesStageOption,
  type NotesValidationContext,
} from "./notesRules";

const SALES = "p-sales";
const ONBOARDING = "p-onboarding";
const OTHER = "p-other";

const stage = (id: string, rank: number | null, extra: Partial<NotesStageOption> = {}): NotesStageOption => ({
  id,
  name: id,
  pipelineId: SALES,
  pipelineName: "Sales",
  categoryKey: "interested",
  stageRank: rank,
  ...extra,
});

const STAGES = [
  stage("requested", 2),
  stage("booked", 3),
  stage("done", 4),
  stage("not_interested", null, { categoryKey: "not_interested" }),
  stage("kickoff", 1, { pipelineId: ONBOARDING, pipelineName: "Onboarding" }),
  stage("elsewhere", 1, { pipelineId: OTHER, pipelineName: "Other" }),
];

const atBooked: NotesCurrentStage = { pipelineId: SALES, subcategoryId: "booked", categoryKey: "interested", stageRank: 3, handoffPipelineIds: [ONBOARDING] };

describe("stages the notes may suggest", () => {
  test("forward and sideways in the pipeline, a hand-off pipeline, never backwards or to where it is", () => {
    expect(stageOptionsFor(atBooked, STAGES).map((option) => option.id)).toEqual(["done", "not_interested", "kickoff"]);
  });

  test("a record with no stage may go anywhere in its pipeline", () => {
    const fresh: NotesCurrentStage = { pipelineId: SALES, subcategoryId: null, categoryKey: null, stageRank: null, handoffPipelineIds: [] };
    expect(stageOptionsFor(fresh, STAGES).map((option) => option.id)).toEqual(["requested", "booked", "done", "not_interested"]);
  });

  test("a customer never leaves customer", () => {
    const customer: NotesCurrentStage = { ...atBooked, subcategoryId: "won", categoryKey: "customer", stageRank: 9 };
    expect(stageMoveAllowed(customer, stage("not_interested", null, { categoryKey: "not_interested" }))).toBe(false);
    expect(stageMoveAllowed(customer, stage("won_more", 10, { categoryKey: "customer" }))).toBe(true);
  });
});

const context: NotesValidationContext = {
  stageOptions: stageOptionsFor(atBooked, STAGES),
  fields: [
    { key: "x_plan", name: "Plan", type: "select", config: { options: ["Trial", "Custom"] } },
    { key: "x_value", name: "Monthly value", type: "money", config: { currency: "INR" } },
    { key: "x_trial_ends", name: "Trial ends", type: "date", config: {} },
  ],
  currentValues: { x_value: 5000 },
};

describe("validateMeetingNotes", () => {
  const raw = {
    summary: "  They want a trial.\n Agreed to start next week. ",
    needs: ["Faster replies", "faster replies", "", 3],
    objections: [],
    pricing: "₹5,000/month is fine",
    promises: ["Send the case study"],
    decisionMakers: ["Priya (founder)"],
    sentiment: "positive",
    nextSteps: Array.from({ length: 9 }, (_, index) => ({ title: `Step ${index + 1}`, owner: index === 1 ? "them" : "us", dueInDays: index === 0 ? 2.4 : null, why: "said so" })),
    suggestedStage: { subcategoryId: "done", why: "The demo happened" },
    suggestedFields: [
      { key: "x_plan", value: "trial", why: "chose the trial" },
      { key: "x_value", value: 5000, why: "same as now" },
      { key: "x_trial_ends", value: "2026-13-01", why: "bad date" },
      { key: "x_unknown", value: "x", why: "not a field" },
      { key: "x_plan", value: "Custom", why: "duplicate key" },
    ],
  };

  test("keeps what the call supports, within limits", () => {
    const notes = validateMeetingNotes(raw, context);
    expect(notes.summary).toBe("They want a trial. Agreed to start next week.");
    expect(notes.needs).toEqual(["Faster replies"]);
    expect(notes.sentiment).toBe("positive");
    expect(notes.nextSteps).toHaveLength(NEXT_STEPS_MAX);
    expect(notes.nextSteps.map((step) => step.id)).toEqual(["s1", "s2", "s3", "s4", "s5", "s6"]);
    expect(notes.nextSteps[0]!.dueInDays).toBe(2);
    expect(notes.nextSteps[1]!.owner).toBe("them");
    expect(notes.suggestedStage).toEqual({ subcategoryId: "done", name: "done", pipelineName: "Sales", why: "The demo happened" });
    expect(notes.suggestedFields).toEqual([{ key: "x_plan", name: "Plan", value: "Trial", why: "chose the trial" }]);
    expect(notes.applied).toEqual({ tasks: [], stage: false, fields: [] });
  });

  test("a stage that was not offered (backwards, or made up) is dropped", () => {
    expect(validateMeetingNotes({ ...raw, suggestedStage: { subcategoryId: "requested", why: "" } }, context).suggestedStage).toBeNull();
    expect(validateMeetingNotes({ ...raw, suggestedStage: { subcategoryId: "elsewhere", why: "" } }, context).suggestedStage).toBeNull();
    expect(validateMeetingNotes({ ...raw, suggestedStage: { subcategoryId: "invented-id", why: "" } }, context).suggestedStage).toBeNull();
  });

  test("without a lead there is nothing to suggest", () => {
    const notes = validateMeetingNotes(raw, { stageOptions: [], fields: [], currentValues: {} });
    expect(notes.suggestedStage).toBeNull();
    expect(notes.suggestedFields).toEqual([]);
  });

  test("an unknown sentiment is null; the output must be an object with a summary", () => {
    expect(validateMeetingNotes({ ...raw, sentiment: "ecstatic" }, context).sentiment).toBeNull();
    expect(() => parseNotesOutput("[]")).toThrow();
    expect(() => parseNotesOutput(JSON.stringify({ summary: " " }))).toThrow();
    expect(parseNotesOutput(JSON.stringify({ summary: "ok" })).summary).toBe("ok");
  });

  test("stored notes are read defensively", () => {
    expect(readStoredNotes(null)).toBeNull();
    expect(readStoredNotes({ summary: "s" })?.applied).toEqual({ tasks: [], stage: false, fields: [] });
  });
});

describe("the transcript", () => {
  test("formats speakers and timestamps, dropping empty lines", () => {
    expect(formatTranscript([
      { speaker: { display_name: "Alice" }, text: " Hello  there ", timestamp: "00:00:05" },
      { speaker: null, text: "" },
      { speaker: { display_name: null, matched_calendar_invitee_email: "bob@acme.com" }, text: "Hi" },
    ])).toBe("[00:00:05] Alice: Hello there\nbob@acme.com: Hi");
  });

  test("a long transcript keeps its start and end within the limit", () => {
    const lines = Array.from({ length: 2_000 }, (_, index) => `[00:${index}] Speaker: line ${index} ${"x".repeat(40)}`);
    const text = lines.join("\n");
    const trimmed = trimTranscript(text, 10_000);
    expect(trimmed.length).toBeLessThanOrEqual(10_000);
    expect(trimmed.startsWith("[00:0] Speaker: line 0 ")).toBe(true);
    expect(trimmed.endsWith(lines.at(-1)!)).toBe(true);
    expect(trimmed).toContain("characters of the middle of the call cut");
    expect(trimTranscript("short", 10_000)).toBe("short");
  });
});

describe("Apply", () => {
  const notes = validateMeetingNotes({
    summary: "s",
    nextSteps: [{ title: "Send proposal", owner: "us", dueInDays: 1, why: "" }, { title: "Share data", owner: "them", dueInDays: null, why: "" }],
    suggestedStage: { subcategoryId: "done", why: "" },
    suggestedFields: [{ key: "x_plan", value: "Custom", why: "" }],
  }, context);

  test("parses the request", () => {
    expect(parseApplyRequest({ tasks: ["s1", "s1"], stage: true })).toEqual({ ok: true, value: { tasks: ["s1"], stage: true } });
    expect(parseApplyRequest({}).ok).toBe(false);
    expect(parseApplyRequest({ stage: false }).ok).toBe(false);
    expect(parseApplyRequest({ tasks: "s1" }).ok).toBe(false);
    expect(parseApplyRequest({ other: 1 }).ok).toBe(false);
  });

  test("plans only our steps, the suggested stage and fields; applied parts are skipped", () => {
    const plan = planApply(notes, { tasks: ["s1"], stage: true, fields: ["x_plan"] });
    expect(plan.ok && plan.value.tasks.map((step) => step.id)).toEqual(["s1"]);
    expect(plan.ok && plan.value.stage?.subcategoryId).toBe("done");
    expect(plan.ok && plan.value.fields.map((field) => field.key)).toEqual(["x_plan"]);
    expect(planApply(notes, { tasks: ["s2"] }).ok).toBe(false);
    expect(planApply(notes, { tasks: ["s9"] }).ok).toBe(false);
    expect(planApply(notes, { fields: ["x_value"] }).ok).toBe(false);

    const applied = mergeApplied(notes, { tasks: ["s1"], stage: true, fields: [] });
    const again = planApply(applied, { tasks: ["s1"], stage: true });
    expect(again.ok && again.value).toEqual({ tasks: [], stage: null, fields: [] });
    expect(mergeApplied(applied, { tasks: ["s1"], stage: false, fields: ["x_plan"] }).applied).toEqual({ tasks: ["s1"], stage: true, fields: ["x_plan"] });
  });

  test("a step is due today + its days at 10:00 in the organization's time zone (default 2 days)", () => {
    const now = new Date("2026-12-04T20:00:00Z"); // 5 Dec 01:30 in Kolkata
    expect(stepDueAt(1, "Asia/Kolkata", now).toISOString()).toBe("2026-12-06T04:30:00.000Z");
    expect(stepDueAt(null, "UTC", now).toISOString()).toBe("2026-12-06T10:00:00.000Z");
    expect(stepDueAt(0, "Not/AZone", now).toISOString()).toBe("2026-12-04T10:00:00.000Z");
  });
});
