import "server-only";

import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { inOrg } from "@/lib/tenancy/scope";
import { leadsInOrg } from "./orgScope";
import { outreachCampaigns, outreachEmails, outreachLeads, outreachMailboxQueue, type OutreachLeadStatus } from "./schema";

/** Statuses with a step still to send; a lead in any other has already ended. */
const STOPPABLE: OutreachLeadStatus[] = ["pending", "initial_sent", "in_follow_up"];

/** At most this many leads per request; the page sends what it has selected. */
export const MAX_REMOVE_LEADS = 1000;

export type RemoveLeadsResult = {
  /** Leads never emailed: deleted from the campaign (the Person stays in People). */
  removed: number;
  /** Leads already emailed whose sequence was still running: kept, and sent nothing more. */
  stopped: number;
  /** Leads already emailed whose sequence had already ended: left as they were. */
  kept: number;
};

/**
 * Takes leads out of a campaign, for leads added by mistake.
 *
 * A lead with no email row at all (never sent, never claimed for sending) is
 * deleted with its queue row; the Person is untouched and can be added again.
 * A lead with any email row keeps its row, because that row is the history the
 * inbox, analytics and CRM read: its sequence is ended instead
 * (`sequence_completed`, like `stopCampaignLeads`), so nothing more goes out.
 *
 * The leads are locked first. The sender's claim inserts an email row that
 * references the lead, so it either committed before the lock (and the lead
 * counts as emailed) or waits for this transaction and then fails on the
 * deleted lead without calling Gmail.
 *
 * Runs inside an organization scope; another organization's campaign is null.
 */
export async function removeCampaignLeads(campaignId: string, leadIds: string[]): Promise<RemoveLeadsResult | null> {
  const [campaign] = await db
    .select({ id: outreachCampaigns.id })
    .from(outreachCampaigns)
    .where(and(inOrg(outreachCampaigns), eq(outreachCampaigns.id, campaignId)))
    .limit(1);
  if (!campaign) return null;

  const wanted = [...new Set(leadIds)];
  if (wanted.length === 0) return { removed: 0, stopped: 0, kept: 0 };

  return db.transaction(async (tx) => {
    const leads = await tx
      .select({ id: outreachLeads.id, status: outreachLeads.sequenceStatus })
      .from(outreachLeads)
      .where(and(leadsInOrg(), eq(outreachLeads.campaignId, campaignId), inArray(outreachLeads.id, wanted)))
      .for("update");
    if (leads.length === 0) return { removed: 0, stopped: 0, kept: 0 };

    const ids = leads.map((lead) => lead.id);
    const emailed = new Set(
      (await tx.selectDistinct({ leadId: outreachEmails.leadId }).from(outreachEmails).where(inArray(outreachEmails.leadId, ids)))
        .map((row) => row.leadId),
    );

    const toRemove = leads.filter((lead) => !emailed.has(lead.id)).map((lead) => lead.id);
    const toStop = leads.filter((lead) => emailed.has(lead.id) && STOPPABLE.includes(lead.status)).map((lead) => lead.id);

    if (toRemove.length) {
      // The queue row cascades too; deleted explicitly so it is not left to the FK.
      await tx.delete(outreachMailboxQueue).where(inArray(outreachMailboxQueue.leadId, toRemove));
      await tx.delete(outreachLeads).where(inArray(outreachLeads.id, toRemove));
    }
    if (toStop.length) {
      await tx.delete(outreachMailboxQueue).where(inArray(outreachMailboxQueue.leadId, toStop));
      await tx
        .update(outreachLeads)
        .set({ sequenceStatus: "sequence_completed", nextSendAt: null, updatedAt: new Date() })
        .where(inArray(outreachLeads.id, toStop));
    }

    return { removed: toRemove.length, stopped: toStop.length, kept: leads.length - toRemove.length - toStop.length };
  });
}
