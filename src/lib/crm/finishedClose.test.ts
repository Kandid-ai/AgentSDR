import { describe, expect, test } from "bun:test";
import { shouldCloseFinishedRecord, type FinishedCloseFacts } from "./finishedCloseRules";

const now = new Date("2026-12-20T12:00:00Z");
const base: FinishedCloseFacts = {
  workflowState: "idle",
  nextActionAt: null,
  hasActiveRun: false,
  hasOpenTask: false,
  hasOpenDraft: false,
  hasOpenMeeting: false,
  newestRunStatus: "completed",
  thenSequenceId: null,
  finishAction: "close",
  lastInboundAt: new Date("2026-12-01T00:00:00Z"),
  lastOutboundAt: new Date("2026-12-10T00:00:00Z"),
  quietAfterDays: 3,
};

describe("shouldCloseFinishedRecord", () => {
  test("closes a quiet finished lead", () => expect(shouldCloseFinishedRecord(base, now)).toBe(true));
  test("waits for the quiet days", () =>
    expect(shouldCloseFinishedRecord({ ...base, lastOutboundAt: new Date("2026-12-19T00:00:00Z") }, now)).toBe(false));
  test("no stage, or a stage with its reminder off, uses 3 days", () => {
    expect(shouldCloseFinishedRecord({ ...base, quietAfterDays: undefined, lastOutboundAt: new Date("2026-12-16T00:00:00Z") }, now)).toBe(true);
    expect(shouldCloseFinishedRecord({ ...base, quietAfterDays: null, lastOutboundAt: new Date("2026-12-16T00:00:00Z") }, now)).toBe(true);
  });
  test("a reply after our message blocks it", () =>
    expect(shouldCloseFinishedRecord({ ...base, lastInboundAt: new Date("2026-12-11T00:00:00Z") }, now)).toBe(false));
  test("continue wins over close", () =>
    expect(shouldCloseFinishedRecord({ ...base, thenSequenceId: "x" }, now)).toBe(false));
  test("only 'close' and a completed newest run", () => {
    expect(shouldCloseFinishedRecord({ ...base, finishAction: "bring_back" }, now)).toBe(false);
    expect(shouldCloseFinishedRecord({ ...base, newestRunStatus: "cancelled" }, now)).toBe(false);
  });
  test("anything open or scheduled blocks it", () => {
    for (const patch of [{ hasActiveRun: true }, { hasOpenTask: true }, { hasOpenDraft: true }, { hasOpenMeeting: true }, { nextActionAt: now }, { workflowState: "closed" }]) {
      expect(shouldCloseFinishedRecord({ ...base, ...patch }, now)).toBe(false);
    }
  });
});
