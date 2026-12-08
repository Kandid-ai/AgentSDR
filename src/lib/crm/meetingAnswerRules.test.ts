import { describe, expect, test } from "bun:test";
import {
  MEETING_ANSWERS,
  MEETING_ANSWER_DEFINITIONS,
  NOT_NOW_FOLLOW_UP_TITLE,
  answerMovesStage,
  meetingAnswerLabel,
  parseMeetingAnswerRequest,
  plannedAnswerTasks,
} from "./meetingAnswerRules";

const MEETING = "0f8fad5b-d9cb-469f-a165-70867728950e";
const NOW = new Date("2026-12-08T10:00:00Z");

describe("parseMeetingAnswerRequest", () => {
  test("takes a full answer", () => {
    const parsed = parseMeetingAnswerRequest({
      meetingId: MEETING,
      answer: "undecided",
      notes: "  They want to see pricing  ",
      tasks: [{ title: "Send pricing", dueAt: "2026-12-10T04:30:00Z" }],
    });
    expect(parsed).toEqual({
      ok: true,
      value: {
        meetingId: MEETING,
        answer: "undecided",
        notes: "They want to see pricing",
        tasks: [{ title: "Send pricing", dueAt: new Date("2026-12-10T04:30:00Z") }],
        followUpAt: null,
        closeReason: null,
      },
    });
  });

  test("still takes the old showed / no-show body", () => {
    const showed = parseMeetingAnswerRequest({ meetingId: MEETING, outcome: "showed" });
    const noShow = parseMeetingAnswerRequest({ meetingId: MEETING, outcome: "no_show" });
    expect(showed.ok && showed.value.answer).toBe("undecided");
    expect(noShow.ok && noShow.value.answer).toBe("no_show");
  });

  test("refuses what it cannot act on", () => {
    expect(parseMeetingAnswerRequest({ meetingId: "x", answer: "no_show" }).ok).toBe(false);
    expect(parseMeetingAnswerRequest({ meetingId: MEETING }).ok).toBe(false);
    expect(parseMeetingAnswerRequest({ meetingId: MEETING, answer: "maybe" }).ok).toBe(false);
    expect(parseMeetingAnswerRequest({ meetingId: MEETING, answer: "no_show", extra: 1 }).ok).toBe(false);
    expect(parseMeetingAnswerRequest({ meetingId: MEETING, answer: "undecided", tasks: [{ title: "", dueAt: "2026-12-10" }] }).ok).toBe(false);
    expect(parseMeetingAnswerRequest({ meetingId: MEETING, answer: "undecided", tasks: [{ title: "Call", dueAt: "soon" }] }).ok).toBe(false);
  });

  test("not interested needs a reason and drops next steps", () => {
    expect(parseMeetingAnswerRequest({ meetingId: MEETING, answer: "not_interested" }).ok).toBe(false);
    const parsed = parseMeetingAnswerRequest({
      meetingId: MEETING,
      answer: "not_interested",
      closeReason: "Price",
      tasks: [{ title: "Call", dueAt: "2026-12-10T04:30:00Z" }],
    });
    expect(parsed.ok && parsed.value).toMatchObject({ closeReason: "Price", tasks: [] });
  });

  test("not right now needs a follow-up date", () => {
    expect(parseMeetingAnswerRequest({ meetingId: MEETING, answer: "not_now" }).ok).toBe(false);
    const parsed = parseMeetingAnswerRequest({ meetingId: MEETING, answer: "not_now", followUpAt: "2027-01-07T04:30:00Z" });
    expect(parsed.ok && parsed.value.followUpAt?.toISOString()).toBe("2027-01-07T04:30:00.000Z");
  });
});

describe("plannedAnswerTasks", () => {
  test("the answer's own task first, then the person's, without repeating a title", () => {
    const tasks = plannedAnswerTasks(
      {
        answer: "will_install",
        followUpAt: null,
        tasks: [
          { title: "get the app installed", dueAt: new Date("2026-12-12T04:30:00Z") },
          { title: "Share the case study", dueAt: new Date("2026-12-09T04:30:00Z") },
        ],
      },
      NOW,
    );
    expect(tasks.map((task) => task.title)).toEqual(["Get the app installed", "Share the case study"]);
    expect(tasks[0].dueAt.toISOString()).toBe("2026-12-09T10:00:00.000Z");
  });

  test("not right now follows up on the chosen day", () => {
    const followUpAt = new Date("2027-01-07T04:30:00Z");
    expect(plannedAnswerTasks({ answer: "not_now", followUpAt, tasks: [] }, NOW)).toEqual([{ title: NOT_NOW_FOLLOW_UP_TITLE, dueAt: followUpAt }]);
  });

  test("a no-show is asked to reschedule; a closed lead gets nothing", () => {
    expect(plannedAnswerTasks({ answer: "no_show", followUpAt: null, tasks: [] }, NOW).map((task) => task.title)).toEqual(["Reschedule the meeting"]);
    expect(plannedAnswerTasks({ answer: "not_interested", followUpAt: null, tasks: [{ title: "x", dueAt: NOW }] }, NOW)).toEqual([]);
  });
});

test("the next step adds no task of its own: the stage it reaches brings its tasks", () => {
  expect(plannedAnswerTasks({ answer: "next_step", followUpAt: null, tasks: [] }, NOW)).toEqual([]);
  const parsed = parseMeetingAnswerRequest({ meetingId: MEETING, answer: "next_step" });
  expect(parsed.ok && parsed.value.answer).toBe("next_step");
});

describe("answerMovesStage", () => {
  const preDemo = { pipelinePosition: 0, categoryKey: "interested" };
  const onboarding = { pipelinePosition: 1, categoryKey: "interested" };
  const customer = { pipelinePosition: 2, categoryKey: "customer" };

  test("forward always", () => {
    expect(answerMovesStage("app_installed", preDemo, onboarding)).toBe(true);
    expect(answerMovesStage("no_show", preDemo, preDemo)).toBe(true);
  });

  test("back to Pre-demo only when the answer says so", () => {
    expect(answerMovesStage("not_now", onboarding, preDemo)).toBe(true);
    expect(answerMovesStage("no_show", onboarding, preDemo)).toBe(false);
    expect(answerMovesStage("rescheduled", onboarding, preDemo)).toBe(false);
  });

  test("never out of customer", () => {
    expect(answerMovesStage("not_now", customer, preDemo)).toBe(false);
    expect(answerMovesStage("undecided", customer, onboarding)).toBe(false);
  });
});

test("every answer is defined and labelled", () => {
  for (const answer of MEETING_ANSWERS) {
    const definition = MEETING_ANSWER_DEFINITIONS[answer];
    expect(definition.label.length).toBeGreaterThan(0);
    expect(definition.closes ? definition.stageKey : definition.stageKey ?? "").not.toBeUndefined();
    expect(meetingAnswerLabel(answer)).toBe(definition.label);
  }
  expect(meetingAnswerLabel("showed")).toBeNull();
});
