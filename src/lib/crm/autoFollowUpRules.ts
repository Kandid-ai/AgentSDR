/**
 * The decisions of the automatic sender (autoFollowUps.ts) — follow-ups, and
 * the immediate reply of a sequence that sends it on its own — kept pure so
 * they can be tested without a database or a send.
 */
import type { CrmChannel, CrmClassificationStatus, CrmSequenceStepTiming, CrmWorkflowState } from "./schema";

/**
 * How long an automatic immediate reply waits after it is drafted before the
 * sender may take it: the window in which a person can open it and "Review
 * before sending". Follow-ups have no hold (they already waited their delay).
 */
export const AUTO_REPLY_HOLD_MS = 15 * 60 * 1000;

export type AutoSendStepType = "reply" | "follow_up";

/** The sequence switch that governs a step: the reply's own, or the follow-ups'. */
export function sequenceAutoSendFor(
  stepType: AutoSendStepType,
  sequence: { autoSendReply: boolean; autoSendFollowUps: boolean },
): boolean {
  return stepType === "reply" ? sequence.autoSendReply : sequence.autoSendFollowUps;
}

/** A classification a person or the AI actually applied — not one still proposed, rejected or stale. */
export function isAppliedClassificationStatus(status: CrmClassificationStatus | null | undefined): boolean {
  return status === "auto_applied" || status === "accepted" || status === "overridden";
}

/**
 * A follow-up still unsent this long after its account could first have sent
 * it goes to a person: the account stayed disconnected or out of budget, and
 * by now the timing it was written for has passed.
 *
 * The clock starts when the account's sending hours first open after the
 * draft fell due (`sendableSince`), not when it fell due. A follow-up due on
 * Friday evening on a Monday–Friday mailbox gets its first chance on Monday
 * morning; counting from Friday gave it none and handed it over on Sunday
 * night (14 drafts in the last week of Nov 2026).
 */
export const AUTO_FOLLOW_UP_HANDOFF_MS = 48 * 60 * 60 * 1000;

/** An account whose hours never open for this long after the draft fell due hands it over anyway. */
export const AUTO_FOLLOW_UP_MAX_WAIT_MS = 7 * 24 * 60 * 60 * 1000;

/** Resolution of the search for the first open moment; finer than any sending window. */
const SENDABLE_SCAN_STEP_MS = 5 * 60 * 1000;

/**
 * The first moment in [from, now] at which `isOpen` (the account's sending
 * hours) is true, or null if none — searched no further than
 * AUTO_FOLLOW_UP_MAX_WAIT_MS past `from`, where the handoff happens anyway.
 */
export function firstSendableAt(from: Date, now: Date, isOpen: (at: Date) => boolean): Date | null {
  const end = Math.min(now.getTime(), from.getTime() + AUTO_FOLLOW_UP_MAX_WAIT_MS);
  for (let at = from.getTime(); at <= end; at += SENDABLE_SCAN_STEP_MS) {
    if (isOpen(new Date(at))) return new Date(at);
  }
  return null;
}

/**
 * Whether the handoff clock could have run out, so `sendableSince` is worth
 * looking up: never before 48 hours past due, since it starts no earlier.
 */
export function handoffClockMayHaveRun(candidate: Pick<AutoFollowUpCandidate, "autoSendAt">, now: Date): boolean {
  return now.getTime() - candidate.autoSendAt.getTime() > AUTO_FOLLOW_UP_HANDOFF_MS;
}

function handoffClockRanOut(candidate: AutoFollowUpCandidate, now: Date): boolean {
  if (now.getTime() - candidate.autoSendAt.getTime() > AUTO_FOLLOW_UP_MAX_WAIT_MS) return true;
  const start = candidate.sendableSince === undefined ? candidate.autoSendAt : candidate.sendableSince;
  return start !== null && now.getTime() - start.getTime() > AUTO_FOLLOW_UP_HANDOFF_MS;
}

export type AutoFollowUpCandidate = {
  draftId: string;
  revision: number;
  channel: CrmChannel;
  /** The sending account: mailbox address, LinkedIn or WhatsApp Unipile account id. */
  accountRef: string;
  autoSendAt: Date;
  /**
   * The first moment at or after `autoSendAt` that the account was inside its
   * sending hours (firstSendableAt); null if it has not been yet. Left out,
   * the handoff clock starts at `autoSendAt`.
   */
  sendableSince?: Date | null;
  stepType: AutoSendStepType;
  /** The sequence's switch for this step type (sequenceAutoSendFor). */
  sequenceAutoSend: boolean;
  workflowState: CrmWorkflowState;
  runActive: boolean;
  stepAwaitingReview: boolean;
  /** The draft was written for the record's current context. */
  contextCurrent: boolean;
  /**
   * Reply steps only (true for follow-ups): the draft answers the record's
   * latest inbound message, whose classification was applied.
   */
  answersLatestInbound: boolean;
  classificationApplied: boolean;
  /** The step's timing; only 'before_meeting' (a reminder) is judged against the meeting. */
  stepTiming?: CrmSequenceStepTiming;
  /** A reminder's record: the start of its open booked meeting, null when it has none. */
  reminderMeetingStartAt?: Date | null;
};

/**
 * A reminder ('before_meeting' step) whose meeting has started or is gone:
 * sending it now would remind someone of a meeting already under way (or
 * cancelled). It is never sent, and never handed to a person either — it is
 * discarded and the run moves on.
 */
export function reminderIsPast(
  candidate: Pick<AutoFollowUpCandidate, "stepTiming" | "reminderMeetingStartAt">,
  now: Date,
): boolean {
  if (candidate.stepTiming !== "before_meeting") return false;
  const start = candidate.reminderMeetingStartAt;
  return !start || start.getTime() <= now.getTime();
}

export type AutoFollowUpHandoffReason =
  | "sequence_auto_send_off"
  | "record_needs_a_person"
  | "not_sent_in_48_hours"
  /** sendDraft refused before anything was sent (e.g. Do Not Contact). */
  | "send_refused";

export type AutoFollowUpVerdict =
  | { verdict: "send" }
  | { verdict: "wait" }
  /** A reminder for a meeting that has started (or was cancelled): drop it, never send. */
  | { verdict: "discard_reminder" }
  | { verdict: "hand_to_rep"; reason: AutoFollowUpHandoffReason };

export function autoFollowUpVerdict(candidate: AutoFollowUpCandidate, now: Date): AutoFollowUpVerdict {
  if (reminderIsPast(candidate, now)) return { verdict: "discard_reminder" };
  // Switched off after it was drafted: it becomes an ordinary draft to review.
  if (!candidate.sequenceAutoSend) return { verdict: "hand_to_rep", reason: "sequence_auto_send_off" };
  // Something else put the record on a person's desk (a classification held
  // for review among them); they send it with the rest.
  if (candidate.workflowState === "action_required") return { verdict: "hand_to_rep", reason: "record_needs_a_person" };
  // Paused or closed by a person, or failed: theirs to pick up, not ours.
  if (["paused", "closed", "error"].includes(candidate.workflowState)) return { verdict: "wait" };
  // An immediate reply goes out on its own only on a stage that was applied:
  // a proposed (or rejected) reading of the reply is a person's to judge.
  if (candidate.stepType === "reply" && !candidate.classificationApplied && candidate.contextCurrent) {
    return { verdict: "hand_to_rep", reason: "record_needs_a_person" };
  }
  if (handoffClockRanOut(candidate, now)) {
    return { verdict: "hand_to_rep", reason: "not_sent_in_48_hours" };
  }
  if (
    candidate.workflowState === "waiting"
    && candidate.runActive
    && candidate.stepAwaitingReview
    && candidate.contextCurrent
    && (candidate.stepType === "follow_up" || (candidate.answersLatestInbound && candidate.classificationApplied))
  ) {
    return { verdict: "send" };
  }
  // Mid-change (a reply or a stage move is retiring this draft): leave it.
  return { verdict: "wait" };
}

export function sendingAccountKey(candidate: Pick<AutoFollowUpCandidate, "channel" | "accountRef">): string {
  return `${candidate.channel}:${candidate.accountRef}`;
}

/**
 * At most one follow-up per sending account per run: the oldest. `candidates`
 * must already be ordered oldest first.
 */
export function oldestPerAccount<T extends Pick<AutoFollowUpCandidate, "channel" | "accountRef">>(
  candidates: readonly T[],
): T[] {
  const picked = new Map<string, T>();
  for (const candidate of candidates) {
    const key = sendingAccountKey(candidate);
    if (!picked.has(key)) picked.set(key, candidate);
  }
  return [...picked.values()];
}

/** True when the account's last automatic follow-up is at least `gapMinutes` old. */
export function followUpGapPassed(lastAutoSendAt: Date | null, gapMinutes: number, now: Date): boolean {
  if (!lastAutoSendAt) return true;
  return now.getTime() - lastAutoSendAt.getTime() >= gapMinutes * 60_000;
}
