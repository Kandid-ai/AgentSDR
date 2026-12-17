import { describe, expect, test } from "bun:test";
import {
  AUTO_FOLLOW_UP_HANDOFF_MS,
  AUTO_FOLLOW_UP_MAX_WAIT_MS,
  AUTO_REPLY_HOLD_MS,
  autoFollowUpVerdict,
  firstSendableAt,
  followUpGapPassed,
  handoffClockMayHaveRun,
  isAppliedClassificationStatus,
  oldestPerAccount,
  sequenceAutoSendFor,
  type AutoFollowUpCandidate,
} from "./autoFollowUpRules";
import { isWithinWorkingHours } from "@/lib/outreach/workingHours";
import type { WorkingHours } from "@/lib/outreach/schema";

const now = new Date("2026-10-26T10:00:00.000Z");
const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60_000);

function candidate(overrides: Partial<AutoFollowUpCandidate> = {}): AutoFollowUpCandidate {
  return {
    draftId: "draft-1",
    revision: 1,
    channel: "email",
    accountRef: "rep@example.com",
    autoSendAt: minutesAgo(10),
    stepType: "follow_up",
    sequenceAutoSend: true,
    workflowState: "waiting",
    runActive: true,
    stepAwaitingReview: true,
    contextCurrent: true,
    answersLatestInbound: true,
    classificationApplied: true,
    ...overrides,
  };
}

describe("autoFollowUpVerdict", () => {
  test("a due follow-up on a waiting record with a live run is sent", () => {
    expect(autoFollowUpVerdict(candidate(), now)).toEqual({ verdict: "send" });
  });

  test("switching the sequence off hands its drafts to a person", () => {
    expect(autoFollowUpVerdict(candidate({ sequenceAutoSend: false }), now))
      .toEqual({ verdict: "hand_to_rep", reason: "sequence_auto_send_off" });
  });

  test("a record already on a person's desk takes the draft with it", () => {
    expect(autoFollowUpVerdict(candidate({ workflowState: "action_required" }), now))
      .toEqual({ verdict: "hand_to_rep", reason: "record_needs_a_person" });
  });

  test("paused, closed and failed records are left alone, however old the draft", () => {
    for (const workflowState of ["paused", "closed", "error"] as const) {
      expect(autoFollowUpVerdict(candidate({ workflowState, autoSendAt: minutesAgo(60 * 72) }), now))
        .toEqual({ verdict: "wait" });
    }
  });

  test("a follow-up that could not go out within 48 hours goes to a person", () => {
    const old = new Date(now.getTime() - AUTO_FOLLOW_UP_HANDOFF_MS - 60_000);
    expect(autoFollowUpVerdict(candidate({ autoSendAt: old }), now))
      .toEqual({ verdict: "hand_to_rep", reason: "not_sent_in_48_hours" });
  });

  test("the 48 hours count from when the account could first send, not from when the draft fell due", () => {
    const dueLongAgo = new Date(now.getTime() - AUTO_FOLLOW_UP_HANDOFF_MS - 60 * 60_000);
    // Hours opened only an hour ago: 47 hours left, so it is still sent.
    expect(autoFollowUpVerdict(candidate({ autoSendAt: dueLongAgo, sendableSince: minutesAgo(60) }), now))
      .toEqual({ verdict: "send" });
    // Hours have not opened at all since it fell due: still waiting for its chance.
    expect(autoFollowUpVerdict(candidate({ autoSendAt: dueLongAgo, sendableSince: null }), now))
      .toEqual({ verdict: "send" });
    // 48 hours of chances went by.
    const opened = new Date(now.getTime() - AUTO_FOLLOW_UP_HANDOFF_MS - 60_000);
    expect(autoFollowUpVerdict(candidate({ autoSendAt: dueLongAgo, sendableSince: opened }), now))
      .toEqual({ verdict: "hand_to_rep", reason: "not_sent_in_48_hours" });
  });

  test("an account whose hours never open hands the draft over after a week", () => {
    const weekAgo = new Date(now.getTime() - AUTO_FOLLOW_UP_MAX_WAIT_MS - 60_000);
    expect(autoFollowUpVerdict(candidate({ autoSendAt: weekAgo, sendableSince: null }), now))
      .toEqual({ verdict: "hand_to_rep", reason: "not_sent_in_48_hours" });
  });

  test("a draft being retired (stale context, ended run, step moved on) is not sent", () => {
    expect(autoFollowUpVerdict(candidate({ contextCurrent: false }), now)).toEqual({ verdict: "wait" });
    expect(autoFollowUpVerdict(candidate({ runActive: false }), now)).toEqual({ verdict: "wait" });
    expect(autoFollowUpVerdict(candidate({ stepAwaitingReview: false }), now)).toEqual({ verdict: "wait" });
  });
});

describe("autoFollowUpVerdict for an immediate reply", () => {
  const reply = (overrides: Partial<AutoFollowUpCandidate> = {}) => candidate({ stepType: "reply", ...overrides });

  test("the hold is 15 minutes", () => {
    expect(AUTO_REPLY_HOLD_MS).toBe(15 * 60_000);
  });

  test("a reply to the latest inbound, on an applied stage, is sent", () => {
    expect(autoFollowUpVerdict(reply(), now)).toEqual({ verdict: "send" });
  });

  test("a reply on a stage still held for review goes to a person", () => {
    expect(autoFollowUpVerdict(reply({ classificationApplied: false }), now))
      .toEqual({ verdict: "hand_to_rep", reason: "record_needs_a_person" });
    expect(autoFollowUpVerdict(reply({ workflowState: "action_required" }), now))
      .toEqual({ verdict: "hand_to_rep", reason: "record_needs_a_person" });
  });

  test("a newer inbound stops the reply: it no longer answers the latest message", () => {
    expect(autoFollowUpVerdict(reply({ answersLatestInbound: false }), now)).toEqual({ verdict: "wait" });
    // The usual shape: the new inbound bumped the context and is being classified.
    expect(autoFollowUpVerdict(reply({ contextCurrent: false, classificationApplied: false, workflowState: "classifying" }), now))
      .toEqual({ verdict: "wait" });
  });

  test("the reply switch off hands it over", () => {
    expect(autoFollowUpVerdict(reply({ sequenceAutoSend: false }), now))
      .toEqual({ verdict: "hand_to_rep", reason: "sequence_auto_send_off" });
  });

  test("a follow-up does not depend on the reply checks", () => {
    expect(autoFollowUpVerdict(candidate({ answersLatestInbound: false, classificationApplied: false }), now))
      .toEqual({ verdict: "send" });
  });
});

describe("sequenceAutoSendFor", () => {
  test("each step type reads its own switch", () => {
    expect(sequenceAutoSendFor("reply", { autoSendReply: true, autoSendFollowUps: false })).toBe(true);
    expect(sequenceAutoSendFor("follow_up", { autoSendReply: true, autoSendFollowUps: false })).toBe(false);
    expect(sequenceAutoSendFor("follow_up", { autoSendReply: false, autoSendFollowUps: true })).toBe(true);
  });
});

describe("isAppliedClassificationStatus", () => {
  test("only applied readings count", () => {
    for (const status of ["auto_applied", "accepted", "overridden"] as const) expect(isAppliedClassificationStatus(status)).toBe(true);
    for (const status of ["proposed", "rejected", "stale", "failed", null] as const) expect(isAppliedClassificationStatus(status)).toBe(false);
  });
});

describe("oldestPerAccount", () => {
  test("keeps the first (oldest) follow-up of each sending account", () => {
    const picked = oldestPerAccount([
      candidate({ draftId: "a1", accountRef: "a@example.com" }),
      candidate({ draftId: "b1", accountRef: "b@example.com" }),
      candidate({ draftId: "a2", accountRef: "a@example.com" }),
      candidate({ draftId: "w1", channel: "whatsapp", accountRef: "a@example.com" }),
    ]);
    expect(picked.map((c) => c.draftId)).toEqual(["a1", "b1", "w1"]);
  });
});

describe("firstSendableAt and the weekend", () => {
  // A Monday–Friday, 09:00–18:00 IST mailbox.
  const weekdays = { enabled: true, from: "09:00", to: "18:00" };
  const mailbox: WorkingHours = {
    timezone: "Asia/Kolkata",
    days: {
      monday: weekdays, tuesday: weekdays, wednesday: weekdays, thursday: weekdays, friday: weekdays,
      saturday: { ...weekdays, enabled: false }, sunday: { ...weekdays, enabled: false },
    },
  };
  const isOpen = (at: Date) => isWithinWorkingHours(mailbox, at);
  // Friday 27 Nov 2026, 22:40 IST: after hours.
  const dueFridayNight = new Date("2026-11-27T17:10:00.000Z");
  const mondayNine = new Date("2026-11-30T03:30:00.000Z");

  test("finds Monday 09:00 for a follow-up due Friday night", () => {
    expect(firstSendableAt(dueFridayNight, new Date("2026-12-01T00:00:00.000Z"), isOpen)?.toISOString())
      .toBe(mondayNine.toISOString());
  });

  test("is null until the hours open", () => {
    expect(firstSendableAt(dueFridayNight, new Date("2026-11-29T17:15:00.000Z"), isOpen)).toBeNull();
  });

  test("the follow-up is no longer handed over on Sunday night, and is by Wednesday 09:00", () => {
    const at = (now: Date): AutoFollowUpCandidate => candidate({
      autoSendAt: dueFridayNight,
      sendableSince: handoffClockMayHaveRun({ autoSendAt: dueFridayNight }, now) ? firstSendableAt(dueFridayNight, now, isOpen) : undefined,
    });
    const sundayNight = new Date("2026-11-29T17:15:00.000Z");
    expect(autoFollowUpVerdict(at(sundayNight), sundayNight)).toEqual({ verdict: "send" });
    const tuesdayEvening = new Date("2026-12-01T12:00:00.000Z");
    expect(autoFollowUpVerdict(at(tuesdayEvening), tuesdayEvening)).toEqual({ verdict: "send" });
    const wednesdayAfterNine = new Date(mondayNine.getTime() + AUTO_FOLLOW_UP_HANDOFF_MS + 60_000);
    expect(autoFollowUpVerdict(at(wednesdayAfterNine), wednesdayAfterNine))
      .toEqual({ verdict: "hand_to_rep", reason: "not_sent_in_48_hours" });
  });

  test("a draft due inside hours starts its clock at once", () => {
    const tuesdayNoon = new Date("2026-12-01T06:30:00.000Z");
    expect(firstSendableAt(tuesdayNoon, new Date("2026-12-04T00:00:00.000Z"), isOpen)?.toISOString())
      .toBe(tuesdayNoon.toISOString());
  });
});

describe("followUpGapPassed", () => {
  test("an account that never sent one, or sent one long enough ago, may send", () => {
    expect(followUpGapPassed(null, 30, now)).toBe(true);
    expect(followUpGapPassed(minutesAgo(30), 30, now)).toBe(true);
    expect(followUpGapPassed(minutesAgo(29), 30, now)).toBe(false);
  });
});

describe("reminders for a meeting that has started", () => {
  const inMinutes = (minutes: number) => new Date(now.getTime() + minutes * 60_000);

  test("a reminder before its meeting still goes out", () => {
    expect(autoFollowUpVerdict(candidate({ stepTiming: "before_meeting", reminderMeetingStartAt: inMinutes(60) }), now))
      .toEqual({ verdict: "send" });
  });

  test("a reminder whose meeting has started is discarded, never sent", () => {
    expect(autoFollowUpVerdict(candidate({ stepTiming: "before_meeting", reminderMeetingStartAt: inMinutes(-1) }), now))
      .toEqual({ verdict: "discard_reminder" });
    expect(autoFollowUpVerdict(candidate({ stepTiming: "before_meeting", reminderMeetingStartAt: now }), now))
      .toEqual({ verdict: "discard_reminder" });
  });

  test("a reminder with no open meeting is discarded", () => {
    expect(autoFollowUpVerdict(candidate({ stepTiming: "before_meeting", reminderMeetingStartAt: null }), now))
      .toEqual({ verdict: "discard_reminder" });
  });

  test("an ordinary follow-up ignores the meeting", () => {
    expect(autoFollowUpVerdict(candidate({ stepTiming: "after_previous", reminderMeetingStartAt: inMinutes(-60) }), now))
      .toEqual({ verdict: "send" });
  });
});
