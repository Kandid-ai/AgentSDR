import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { inOrg } from "@/lib/tenancy/scope";
import { authEmail, sendAuthEmail } from "@/lib/auth/email";
import { listOrgMembers } from "@/lib/auth/members";
import { publicAppUrl } from "@/lib/http/publicAppUrl";
import { mailboxes } from "./schema";
import { MAILBOX_FAILURE_BACKOFF_MS, type SendFailure } from "./sendErrors";
import { failedMailboxError, mailboxAlertRecipients, refusalVerdict } from "./mailboxHealth";

/**
 * Google refused to let this mailbox send (sendErrors.ts `mailbox`). Counts
 * the refusal and either rests the mailbox or, after
 * MAILBOX_REFUSALS_BEFORE_FAILED in a row, marks it Failed and alerts the
 * organization's owners and admins (mailboxHealth.ts). Runs in the
 * mailbox's organization scope.
 */
export async function recordMailboxRefusal(mailboxId: string, failure: SendFailure, now: Date): Promise<"rest" | "mark_failed"> {
  const [counted] = await db.update(mailboxes)
    .set({
      consecutiveRefusals: sql`${mailboxes.consecutiveRefusals} + 1`,
      lastError: `send failed: ${failure.message}`,
      nextEmailTime: new Date(now.getTime() + MAILBOX_FAILURE_BACKOFF_MS),
    })
    .where(and(inOrg(mailboxes), eq(mailboxes.id, mailboxId)))
    .returning({ refusals: mailboxes.consecutiveRefusals, emailAddress: mailboxes.emailAddress });
  if (!counted || refusalVerdict(counted.refusals) === "rest") return "rest";

  // Only the refusal that moves it from Connected to Failed alerts, so two
  // senders failing at once still send one email.
  const [marked] = await db.update(mailboxes)
    .set({ status: "failed", lastError: failedMailboxError(counted.refusals, failure.message), updatedAt: now })
    .where(and(inOrg(mailboxes), eq(mailboxes.id, mailboxId), eq(mailboxes.status, "connected")))
    .returning({ id: mailboxes.id });
  if (marked) await alertMailboxFailed(counted.emailAddress, failure.message);
  return "mark_failed";
}

/** Never fails the send path: a lost alert is logged, the mailbox row still says Failed. */
async function alertMailboxFailed(emailAddress: string, lastMessage: string): Promise<void> {
  try {
    const recipients = mailboxAlertRecipients(await listOrgMembers());
    if (!recipients.length) {
      console.warn(`[outreach/mailboxHealth] ${emailAddress} was marked Failed; no owner or admin with an email to tell`);
      return;
    }
    const url = `${publicAppUrl() ?? ""}/settings/email-accounts`;
    for (const to of recipients) {
      await sendAuthEmail(authEmail({
        to,
        subject: `${emailAddress} stopped sending`,
        intro: `Google refused to let ${emailAddress} send several times in a row, so AgentSDR stopped sending from it. Its campaign emails wait until it is fixed. Usually its domain-wide delegation was removed, the user was suspended, or Gmail was turned off for them. Last error: ${lastMessage}`,
        action: "Open the mailboxes and use Test connection once it is fixed",
        url,
        outro: "You receive this because you are an owner or admin of the organization.",
      })).catch((error) => console.error(`[outreach/mailboxHealth] alert to ${to} failed:`, error));
    }
  } catch (error) {
    console.error(`[outreach/mailboxHealth] alert for ${emailAddress} failed:`, error);
  }
}
