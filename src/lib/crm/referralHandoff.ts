/**
 * The first email of a referral's "Continue the thread" (referrals.ts):
 * whoever the draft writer named, that draft goes To the referred contact
 * with the referrer (the record's Person) in Cc.
 *
 * The draft writer is told the same by the stage-move note, but its choice is
 * only believed for an address the conversation shows (draftRecipients.ts),
 * and a person may have typed the referred contact's address into the
 * referral card. Starting the referral is the person's confirmation, so the
 * address is used as given. Only the draft written for that start: the
 * referral remembers it (channels.email.draftId), so a rewrite of the same
 * draft keeps it and nothing later is redirected. Once the email is sent, the
 * follow-ups go where it went (draftRecipients.threadDefault) with the Person
 * in Cc, as for any hand-off.
 */
import { and, desc, eq, sql } from "drizzle-orm";
import { inOrg } from "@/lib/tenancy/scope";
import type { CrmTransaction } from "./repository";
import { crmReferrals } from "./schema";
import { REFERRAL_EMAIL_THREAD } from "./referralTypes";

export async function referralHandoffForDraftInTransaction(
  tx: CrmTransaction,
  draft: { recordId: string; conversationId: string; draftId: string },
): Promise<{ toEmail: string } | null> {
  const email = sql`${crmReferrals.channels} -> 'email'`;
  const [row] = await tx.select({ id: crmReferrals.id, toEmail: sql<string | null>`${email} ->> 'toEmail'` })
    .from(crmReferrals)
    .where(and(
      inOrg(crmReferrals),
      eq(crmReferrals.crmRecordId, draft.recordId),
      eq(crmReferrals.status, "started"),
      sql`${email} ->> 'campaignId' = ${REFERRAL_EMAIL_THREAD}`,
      sql`${email} ->> 'outcome' = 'drafted'`,
      sql`${email} ->> 'conversationId' = ${draft.conversationId}`,
      sql`(${email} ->> 'draftId' is null or ${email} ->> 'draftId' = ${draft.draftId})`,
    ))
    .orderBy(desc(crmReferrals.decidedAt))
    .limit(1)
    .for("update");
  if (!row?.toEmail) return null;
  await tx.update(crmReferrals)
    .set({ channels: sql`jsonb_set(${crmReferrals.channels}, '{email,draftId}', to_jsonb(${draft.draftId}::text))`, updatedAt: new Date() })
    .where(eq(crmReferrals.id, row.id));
  return { toEmail: row.toEmail };
}
