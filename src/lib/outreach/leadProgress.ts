/**
 * Moving a campaign lead on once one of its steps is out — shared by the send
 * tick (scheduler.ts) and the reconciler that settles sends found in Sent
 * after the fact (sendReconcile.ts), so the two cannot drift.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { outreachLeads, type OutreachLeadStatus, type SequenceStep } from "./schema";
import { leadsInOrg } from "./orgScope";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Statuses in which the sequence is still running and the sender may move it on. */
export const SENDING_LEAD_STATUSES: OutreachLeadStatus[] = ["pending", "initial_sent", "in_follow_up"];

/**
 * Step `lead.currentStep` went out at `sentAt` from `mailboxId`. Advances the
 * lead only while it is still on that step (so a second settle is a no-op),
 * and changes its status and next send only while it is still sending: a reply,
 * bounce or stop that landed during the send keeps the lead stopped.
 */
export async function advanceLeadAfterSend(
  lead: { id: string; currentStep: number },
  sequence: SequenceStep[],
  mailboxId: string,
  sentAt: Date,
) {
  const nextStep = sequence[lead.currentStep + 1];
  const waitDays = Number(nextStep?.waitDays);
  const nextSendAt = nextStep ? new Date(sentAt.getTime() + (Number.isFinite(waitDays) ? Math.max(0, waitDays) : 0) * DAY_MS) : null;
  const status: OutreachLeadStatus = nextStep ? (lead.currentStep === 0 ? "initial_sent" : "in_follow_up") : "sequence_completed";
  const sending = sql`${outreachLeads.sequenceStatus} in ('pending', 'initial_sent', 'in_follow_up')`;

  await db
    .update(outreachLeads)
    .set({
      mailboxId,
      currentStep: lead.currentStep + 1,
      sequenceStatus: sql`case when ${sending} then ${status} else ${outreachLeads.sequenceStatus} end`,
      nextSendAt: sql`case when ${sending} then ${nextSendAt?.toISOString() ?? null}::timestamptz else ${outreachLeads.nextSendAt} end`,
      updatedAt: new Date(),
    })
    .where(and(leadsInOrg(), eq(outreachLeads.id, lead.id), eq(outreachLeads.currentStep, lead.currentStep)));
}

/** The lead's step could not be sent and will not be tried again. */
export async function failLead(leadId: string, currentStep: number) {
  await db
    .update(outreachLeads)
    .set({ sequenceStatus: "failed", nextSendAt: null, updatedAt: new Date() })
    .where(and(
      leadsInOrg(),
      eq(outreachLeads.id, leadId),
      eq(outreachLeads.currentStep, currentStep),
      inArray(outreachLeads.sequenceStatus, SENDING_LEAD_STATUSES),
    ));
}
