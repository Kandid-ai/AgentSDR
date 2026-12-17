import { describe, expect, test } from "bun:test";
import {
  emailEnrollmentState,
  linkedinEnrollmentState,
  referralNeedsReask,
  referralReaskNote,
  referrerRecordIsQuiet,
} from "./referralReaskRules";

describe("referral re-ask", () => {
  test("enrollment states", () => {
    expect(emailEnrollmentState("sequence_completed")).toBe("finished");
    expect(emailEnrollmentState("bounced")).toBe("finished");
    expect(emailEnrollmentState("in_follow_up")).toBe("active");
    expect(emailEnrollmentState("reply_received")).toBe("replied");
    expect(emailEnrollmentState("suppressed")).toBe("stopped");
    expect(linkedinEnrollmentState("COMPLETED")).toBe("finished");
    expect(linkedinEnrollmentState("REQUEST_SENT")).toBe("active");
    expect(linkedinEnrollmentState("REPLIED")).toBe("replied");
    expect(linkedinEnrollmentState("CANCELLED")).toBe("stopped");
  });

  test("asks only when every campaign finished unanswered and we have no phone", () => {
    expect(referralNeedsReask({ phone: null, enrollments: ["finished"], referredReplied: false })).toBe(true);
    expect(referralNeedsReask({ phone: null, enrollments: ["finished", "stopped"], referredReplied: false })).toBe(true);
    expect(referralNeedsReask({ phone: null, enrollments: ["finished", "active"], referredReplied: false })).toBe(false);
    expect(referralNeedsReask({ phone: null, enrollments: ["finished", "replied"], referredReplied: false })).toBe(false);
    expect(referralNeedsReask({ phone: null, enrollments: ["finished"], referredReplied: true })).toBe(false);
    expect(referralNeedsReask({ phone: "+919800000000", enrollments: ["finished"], referredReplied: false })).toBe(false);
    expect(referralNeedsReask({ phone: null, enrollments: ["stopped"], referredReplied: false })).toBe(false);
    expect(referralNeedsReask({ phone: null, enrollments: [], referredReplied: false })).toBe(false);
  });

  test("never disturbs a record with work in hand", () => {
    const now = new Date("2026-12-17T10:00:00Z");
    const base = { workflowState: "idle", nextActionAt: null, openDrafts: 0, activeRuns: 0, now };
    expect(referrerRecordIsQuiet(base)).toBe(true);
    expect(referrerRecordIsQuiet({ ...base, openDrafts: 1 })).toBe(false);
    expect(referrerRecordIsQuiet({ ...base, activeRuns: 1 })).toBe(false);
    expect(referrerRecordIsQuiet({ ...base, workflowState: "action_required" })).toBe(false);
    expect(referrerRecordIsQuiet({ ...base, workflowState: "closed" })).toBe(false);
    expect(referrerRecordIsQuiet({ ...base, workflowState: "waiting", nextActionAt: new Date("2026-12-20T00:00:00Z") })).toBe(false);
    expect(referrerRecordIsQuiet({ ...base, workflowState: "waiting", nextActionAt: new Date("2026-12-16T00:00:00Z") })).toBe(true);
  });

  test("the note names them and asks only for the number", () => {
    expect(referralReaskNote("Priya Sharma")).toContain("Priya Sharma's phone number");
    expect(referralReaskNote(null)).toContain("the person you pointed us to");
  });
});
