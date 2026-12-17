import { describe, expect, test } from "bun:test";
import { nothingLeftAction, type NothingLeftFacts } from "./finishedCloseRules";

const now = new Date("2026-12-20T12:00:00Z");
const base: NothingLeftFacts = {
  workflowState: "idle",
  nextActionAt: null,
  hasActiveRun: false,
  hasOpenTask: false,
  hasOpenDraft: false,
  hasOpenMeeting: false,
  stageKey: "interested_other",
  whenQuiet: "close",
  quietAfterDays: 3,
  lastInboundAt: new Date("2026-12-01T00:00:00Z"),
  lastOutboundAt: new Date("2026-12-10T00:00:00Z"),
  stageEnteredAt: new Date("2026-12-02T00:00:00Z"),
  lastCallAt: null,
  doNotContact: false,
  newestClassificationOutOfOffice: false,
  hasCategory: true,
};
const act = (patch: Partial<NothingLeftFacts>) => nothingLeftAction({ ...base, ...patch }, now);

describe("nothingLeftAction", () => {
  test("close and loop follow the stage", () => {
    expect(act({})).toBe("close");
    expect(act({ whenQuiet: "loop" })).toBe("loop");
  });
  test("bring_back is not this job's", () => expect(act({ whenQuiet: "bring_back" })).toBeNull());
  test("waits for the quiet days after the newest thing that happened", () => {
    expect(act({ lastOutboundAt: new Date("2026-12-19T00:00:00Z") })).toBeNull();
    expect(act({ stageEnteredAt: new Date("2026-12-19T00:00:00Z") })).toBeNull();
    expect(act({ lastCallAt: new Date("2026-12-19T00:00:00Z") })).toBeNull();
  });
  test("a stage with no quiet days never acts", () => expect(act({ quietAfterDays: null })).toBeNull());
  test("a reply nobody answered is never closed or looped", () => {
    expect(act({ lastInboundAt: new Date("2026-12-11T00:00:00Z") })).toBeNull();
    expect(act({ lastOutboundAt: null })).toBeNull();
  });
  test("out of office and do not contact are handled elsewhere", () => {
    expect(act({ stageKey: "out_of_office" })).toBeNull();
    expect(act({ stageKey: "do_not_contact" })).toBeNull();
    expect(act({ doNotContact: true })).toBeNull();
    expect(act({ newestClassificationOutOfOffice: true })).toBeNull();
  });
  test("anything open or scheduled blocks it", () => {
    for (const patch of [{ hasActiveRun: true }, { hasOpenTask: true }, { hasOpenDraft: true }, { hasOpenMeeting: true }, { nextActionAt: now }, { workflowState: "closed" }, { hasCategory: false }]) {
      expect(act(patch)).toBeNull();
    }
  });
});
