/**
 * A reply that names when to follow up ("let me get back to you mid next
 * week") — the classifier reads it as `suggestedNextActionAt`, the start of
 * that day — becomes the record's next action when we answer (send.ts).
 * Pure and client-safe; tested in leadNamedFollowUp.test.ts.
 */

/** A date further out than this is more likely a misreading than a plan. */
export const LEAD_NAMED_FOLLOW_UP_MAX_DAYS = 180;

/** The day to follow up on, or null when there is none worth keeping (past, or implausibly far). */
export function leadNamedFollowUpAt(suggested: Date | null | undefined, now: Date): Date | null {
  if (!suggested || Number.isNaN(suggested.getTime())) return null;
  if (suggested.getTime() <= now.getTime()) return null;
  if (suggested.getTime() - now.getTime() > LEAD_NAMED_FOLLOW_UP_MAX_DAYS * 86_400_000) return null;
  return suggested;
}
