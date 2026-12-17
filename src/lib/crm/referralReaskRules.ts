/**
 * Asking the referrer once more (pure half; server half: referralReask.ts).
 *
 * A started referral whose referred person went through the whole referral
 * campaign without answering, and for whom we have no phone number, gets one
 * more message to the person who referred us: "<name> hasn't replied — could
 * you share their number?". It is drafted like any "Follow up later" (a
 * person reviews and sends it), once per referral (`crm_referrals.reasked_at`).
 */

export type ReferralEnrollmentState =
  /** Still sending, or waiting on an invitation. */
  | "active"
  /** Every step went out (or it ended unreached: bounced, failed). */
  | "finished"
  /** They answered. */
  | "replied"
  /** Taken out by hand or by a rule; says nothing either way. */
  | "stopped";

/** An email campaign lead's sequence_status. */
export function emailEnrollmentState(status: string): ReferralEnrollmentState {
  switch (status) {
    case "reply_received":
    case "reply_processing":
      return "replied";
    case "sequence_completed":
    case "bounced":
    case "failed":
      return "finished";
    case "suppressed":
      return "stopped";
    default:
      return "active";
  }
}

/** A LinkedIn campaign lead's LeadStatus. */
export function linkedinEnrollmentState(status: string): ReferralEnrollmentState {
  switch (status) {
    case "REPLIED":
      return "replied";
    case "COMPLETED":
    case "FAILED":
      return "finished";
    case "CANCELLED":
      return "stopped";
    default:
      return "active";
  }
}

/** Whether the referrer should be asked once more for the referred person's number. */
export function referralNeedsReask(input: {
  phone: string | null;
  enrollments: readonly ReferralEnrollmentState[];
  /** The referred person has written to us on any channel. */
  referredReplied: boolean;
}): boolean {
  if (input.phone?.trim() || input.referredReplied) return false;
  if (input.enrollments.some((state) => state === "active" || state === "replied")) return false;
  return input.enrollments.includes("finished");
}

/** The brief the follow-up is drafted from (the "Follow up later" note). */
export function referralReaskNote(name: string | null): string {
  const who = name?.trim() || "the person you pointed us to";
  return `${who} has not replied to our messages. Thank them again briefly and ask once for ${name?.trim() ? `${who}'s` : "their"} phone number, so we can reach them directly. Ask for nothing else.`;
}

/** The referrer's record can take the follow-up now without disturbing anything a person or a sequence has open. */
export function referrerRecordIsQuiet(input: {
  workflowState: string;
  nextActionAt: Date | null;
  openDrafts: number;
  activeRuns: number;
  now: Date;
}): boolean {
  if (input.openDrafts > 0 || input.activeRuns > 0) return false;
  if (input.workflowState === "idle") return true;
  if (input.workflowState !== "waiting") return false;
  return !input.nextActionAt || input.nextActionAt.getTime() <= input.now.getTime();
}
