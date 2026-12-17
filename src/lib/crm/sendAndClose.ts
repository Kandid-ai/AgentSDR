import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { inOrg } from "@/lib/tenancy/scope";
import type { CrmCloseOutcome } from "./closeReasons";
import { closeCrmRecord } from "./operations";
import { crmDrafts, crmRecords, type CrmSendAttemptStatus } from "./schema";

export type SendCloseResult = { closed: boolean; error: string | null };

/**
 * "Send and close": once a person's reply has gone out, close the record so
 * none of its stage's follow-ups run (they were started by the send itself
 * and are stopped by the close). The person chose this; nothing here decides
 * it for them. Only a message that definitely went out closes the lead — a
 * send still settling or uncertain leaves it open to be dealt with first.
 * A close that fails after the send is reported, never thrown: the message
 * is already out and must not look unsent.
 */
export async function closeAfterSend(input: {
  draftId: string;
  attemptStatus: CrmSendAttemptStatus;
  outcome: CrmCloseOutcome;
  reason: string;
  actorRef?: string | null;
}): Promise<SendCloseResult> {
  if (input.attemptStatus !== "sent" && input.attemptStatus !== "reconciled") {
    return { closed: false, error: "The reply has not been confirmed as sent yet, so the lead was left open. Close it once the send settles." };
  }
  try {
    const [row] = await db.select({ recordId: crmRecords.id, workflowState: crmRecords.workflowState })
      .from(crmDrafts)
      .innerJoin(crmRecords, eq(crmRecords.id, crmDrafts.crmRecordId))
      .where(and(inOrg(crmRecords), eq(crmDrafts.id, input.draftId)))
      .limit(1);
    if (!row) return { closed: false, error: "The lead for this draft was not found." };
    // A retried "Send and close" replays the send; the lead is already closed.
    if (row.workflowState === "closed") return { closed: true, error: null };
    await closeCrmRecord({ recordId: row.recordId, outcome: input.outcome, reason: input.reason, actorRef: input.actorRef });
    return { closed: true, error: null };
  } catch (error) {
    console.error("[crm] send and close: close failed after the send", { draftId: input.draftId, error });
    return { closed: false, error: error instanceof Error ? error.message : "The lead could not be closed." };
  }
}
