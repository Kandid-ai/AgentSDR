/**
 * Pure statement of the rule finishedClose.ts runs in SQL: should a record be
 * closed because its follow-ups ran out on a sequence set to "Close it"?
 */
export const FINISHED_CLOSE_DEFAULT_QUIET_DAYS = 3;

export type FinishedCloseFacts = {
  workflowState: string;
  nextActionAt: Date | null;
  hasActiveRun: boolean;
  hasOpenTask: boolean;
  hasOpenDraft: boolean;
  hasOpenMeeting: boolean;
  newestRunStatus: string | null;
  thenSequenceId: string | null;
  finishAction: string | null;
  lastInboundAt: Date | null;
  lastOutboundAt: Date | null;
  /** The stage's reminder days; undefined (no stage) or null (reminder off) close after 3 days. */
  quietAfterDays: number | null | undefined;
};

export function shouldCloseFinishedRecord(facts: FinishedCloseFacts, now: Date): boolean {
  if (facts.workflowState !== "idle" && facts.workflowState !== "waiting") return false;
  if (facts.nextActionAt) return false;
  if (facts.hasActiveRun || facts.hasOpenTask || facts.hasOpenDraft || facts.hasOpenMeeting) return false;
  if (facts.newestRunStatus !== "completed") return false;
  if (facts.thenSequenceId) return false;
  if (facts.finishAction !== "close") return false;
  if (!facts.lastOutboundAt) return false;
  if (facts.lastInboundAt && facts.lastInboundAt >= facts.lastOutboundAt) return false;
  // A stage with its reminder off (Left Company, Not a Fit) still closes, after the default days.
  const days = facts.quietAfterDays ?? FINISHED_CLOSE_DEFAULT_QUIET_DAYS;
  return facts.lastOutboundAt.getTime() <= now.getTime() - days * 86_400_000;
}
