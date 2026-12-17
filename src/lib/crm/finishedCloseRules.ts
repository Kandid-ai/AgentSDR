/**
 * Pure statement of the rule finishedClose.ts runs in SQL: a lead with nothing
 * left to do (nothing planned, nothing happened for its stage's quiet days,
 * and WE wrote last) is closed or put on the Long-term loop, as its stage's
 * `when_quiet` says. 'bring_back' is not this job's: those leads are in
 * Action required (actionGroups.server.ts crmNoReplyNeedsNextStepSql).
 */
export type NothingLeftFacts = {
  workflowState: string;
  nextActionAt: Date | null;
  hasActiveRun: boolean;
  hasOpenTask: boolean;
  hasOpenDraft: boolean;
  hasOpenMeeting: boolean;
  stageKey: string | null;
  whenQuiet: string | null;
  /** The stage's quiet days; null = the stage never acts. */
  quietAfterDays: number | null;
  lastInboundAt: Date | null;
  lastOutboundAt: Date | null;
  stageEnteredAt: Date | null;
  lastCallAt: Date | null;
  doNotContact: boolean;
  newestClassificationOutOfOffice: boolean;
  /** The newest classification's suggested_next_action_at (an out-of-office's return day): nothing applies before it. */
  namedDateAt: Date | null;
  hasCategory: boolean;
};

export type NothingLeftAction = "close" | "loop";

export function nothingLeftAction(facts: NothingLeftFacts, now: Date): NothingLeftAction | null {
  if (facts.whenQuiet !== "close" && facts.whenQuiet !== "loop") return null;
  if (facts.quietAfterDays === null || facts.quietAfterDays <= 0) return null;
  if (!facts.hasCategory) return null;
  // Closing a Do Not Contact person sends nothing; the Long-term loop would.
  if (facts.whenQuiet === "loop" && (facts.doNotContact || facts.stageKey === "do_not_contact")) return null;
  if (facts.workflowState !== "idle" && facts.workflowState !== "waiting") return null;
  if (facts.nextActionAt) return null;
  if (facts.hasActiveRun || facts.hasOpenTask || facts.hasOpenDraft || facts.hasOpenMeeting) return null;
  // They wrote last (a reply nobody answered): it comes back to a person, never closed or looped.
  // An out-of-office notice is an auto-reply and does not count as one.
  if (!facts.lastOutboundAt) return null;
  if (facts.lastInboundAt && facts.lastInboundAt >= facts.lastOutboundAt && !facts.newestClassificationOutOfOffice) return null;
  const since = Math.max(
    facts.lastOutboundAt.getTime(),
    facts.lastInboundAt?.getTime() ?? -Infinity,
    facts.stageEnteredAt?.getTime() ?? -Infinity,
    facts.namedDateAt?.getTime() ?? -Infinity,
  );
  const cutoff = now.getTime() - facts.quietAfterDays * 86_400_000;
  if (since > cutoff) return null;
  if (facts.lastCallAt && facts.lastCallAt.getTime() > cutoff) return null;
  return facts.whenQuiet;
}
