/**
 * When a mailbox that Google keeps refusing stops being treated as connected.
 * Pure: the server half is mailboxHealth.server.ts.
 *
 * A single refusal (`mailbox` in sendErrors.ts: delegation revoked, the user
 * suspended, Gmail turned off) only rests the mailbox for
 * MAILBOX_FAILURE_BACKOFF_MS, since Google sometimes refuses for a moment.
 * MAILBOX_REFUSALS_BEFORE_FAILED in a row mean it will not fix itself: the
 * mailbox is marked Failed, so nothing is queued on it and it stops trying,
 * and the organization's owners and admins are told once. A send that goes
 * through, or a passing connection test, starts the count again.
 */

export const MAILBOX_REFUSALS_BEFORE_FAILED = 3;

/** What one more refusal does, given the count it brings the mailbox to. */
export function refusalVerdict(refusalsInARow: number): "rest" | "mark_failed" {
  return refusalsInARow >= MAILBOX_REFUSALS_BEFORE_FAILED ? "mark_failed" : "rest";
}

/** The message stored on the mailbox and shown in its row. */
export function failedMailboxError(refusalsInARow: number, lastMessage: string): string {
  return `Google refused this mailbox ${refusalsInARow} times in a row, so it stopped sending. Fix its access in Google Workspace, then use Test connection. Last error: ${lastMessage}`;
}

export type MailboxAlertMember = { email: string | null; role: string | null };

/** Owners and admins with an email, each once. */
export function mailboxAlertRecipients(members: readonly MailboxAlertMember[]): string[] {
  const seen = new Set<string>();
  const emails: string[] = [];
  for (const member of members) {
    const roles = (member.role ?? "").split(",").map((role) => role.trim());
    if (!roles.includes("owner") && !roles.includes("admin")) continue;
    const email = member.email?.trim();
    if (!email || seen.has(email.toLowerCase())) continue;
    seen.add(email.toLowerCase());
    emails.push(email);
  }
  return emails;
}
