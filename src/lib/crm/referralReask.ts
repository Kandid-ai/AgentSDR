import "server-only";

/**
 * Asking the referrer once more for the number of a referred person who never
 * answered the referral campaign (rules: referralReaskRules.ts).
 *
 * Runs with the platform job `crm-nothing-left` (every 15 min, production
 * only; PAUSE_CRM_AUTOCLOSE stops it too). For each started referral with no
 * phone, not made a lead, not asked again yet, whose referrer's record is
 * open: when every campaign the referred person was put in has finished
 * without an answer, and they never wrote to us, it schedules a "Follow up
 * later" on the referrer's record due in two minutes with the ask as its
 * note. The existing `crm-due-follow-up-drafts` job then drafts it and the
 * record comes to Action required as a follow-up for a person to send —
 * nothing is sent on its own. Only when the referrer's record is quiet (no
 * open draft, no running sequence, no other date set), so nothing a person or
 * a sequence has in hand is discarded; otherwise it waits for a later run.
 */
import { and, count, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { enabled, isPeopleMigrationMode } from "@/lib/migration/controls";
import { outreachLeads } from "@/lib/outreach/schema";
import { leads as linkedinLeads } from "@/lib/linkedin/schema";
import { inOrg, runInOrganization } from "@/lib/tenancy/scope";
import { appendCrmEvent } from "./events";
import { scheduleFollowUpOn } from "./operations";
import { lockCrmRecord } from "./records";
import { withCrmTransaction } from "./repository";
import { crmDrafts, crmRecords, crmReferrals, crmSequenceRuns } from "./schema";
import {
  emailEnrollmentState,
  linkedinEnrollmentState,
  referralNeedsReask,
  referralReaskNote,
  referrerRecordIsQuiet,
  type ReferralEnrollmentState,
} from "./referralReaskRules";

export type ReferralReaskSummary = { organizations: number; asked: number; waiting: number; failed: number };

/** Asked this long after the follow-up is scheduled, so the drafting job picks it up on its next run. */
const DUE_IN_MS = 2 * 60_000;
/** Never before the referral is this old: a campaign needs days to run. */
const MIN_AGE_DAYS = 3;
export const REFERRAL_REASKED_EVENT = "referral.reasked";

type Candidate = { id: string; organization_id: string };

function campaignIdOf(channels: Record<string, unknown> | null, channel: "email" | "linkedin"): string | null {
  const entry = channels?.[channel];
  if (!entry || typeof entry !== "object") return null;
  const id = (entry as { campaignId?: unknown }).campaignId;
  return typeof id === "string" && id ? id : null;
}

async function enrollmentStates(personId: string, channels: Record<string, unknown> | null): Promise<ReferralEnrollmentState[]> {
  const states: ReferralEnrollmentState[] = [];
  const emailCampaign = campaignIdOf(channels, "email");
  if (emailCampaign) {
    const rows = await db.select({ status: outreachLeads.sequenceStatus }).from(outreachLeads)
      .where(and(eq(outreachLeads.personId, personId), eq(outreachLeads.campaignId, emailCampaign)));
    states.push(...rows.map((row) => emailEnrollmentState(row.status)));
  }
  const linkedinCampaign = campaignIdOf(channels, "linkedin");
  if (linkedinCampaign) {
    const rows = await db.select({ status: linkedinLeads.status }).from(linkedinLeads)
      .where(and(eq(linkedinLeads.personId, personId), eq(linkedinLeads.campaignId, linkedinCampaign)));
    states.push(...rows.map((row) => linkedinEnrollmentState(row.status)));
  }
  return states;
}

/** One referral, inside its organization. Returns what happened. */
async function reaskOne(referralId: string, now: Date): Promise<"asked" | "waiting"> {
  const [referral] = await db.select().from(crmReferrals)
    .where(and(inOrg(crmReferrals), eq(crmReferrals.id, referralId))).limit(1);
  if (!referral || referral.status !== "started" || referral.reaskedAt || referral.leadCreatedAt || !referral.referredPersonId) return "waiting";

  const [replied] = await db.select({ n: count() }).from(crmRecords)
    .where(and(inOrg(crmRecords), eq(crmRecords.personId, referral.referredPersonId), isNotNull(crmRecords.latestInboundMessageId)));
  const enrollments = await enrollmentStates(referral.referredPersonId, referral.channels);
  if (!referralNeedsReask({ phone: referral.phone, enrollments, referredReplied: (replied?.n ?? 0) > 0 })) return "waiting";

  const [record] = await db.select().from(crmRecords)
    .where(and(inOrg(crmRecords), eq(crmRecords.id, referral.crmRecordId))).limit(1);
  if (!record) return "waiting";
  const [[drafts], [runs]] = await Promise.all([
    db.select({ n: count() }).from(crmDrafts)
      .where(and(eq(crmDrafts.crmRecordId, record.id), inArray(crmDrafts.status, ["generating", "awaiting_review", "failed", "delivery_uncertain"]))),
    db.select({ n: count() }).from(crmSequenceRuns)
      .where(and(eq(crmSequenceRuns.crmRecordId, record.id), inArray(crmSequenceRuns.status, ["active", "paused", "interrupted"]))),
  ]);
  if (!referrerRecordIsQuiet({
    workflowState: record.workflowState,
    nextActionAt: record.nextActionAt,
    openDrafts: drafts?.n ?? 0,
    activeRuns: runs?.n ?? 0,
    now,
  })) return "waiting";

  await scheduleFollowUpOn({
    recordId: record.id,
    at: new Date(now.getTime() + DUE_IN_MS),
    note: referralReaskNote(referral.name),
    actorRef: "AgentSDR (referral)",
  });
  await withCrmTransaction(async (tx) => {
    const locked = await lockCrmRecord(tx, record.id);
    await tx.update(crmReferrals).set({ reaskedAt: now, updatedAt: now })
      .where(and(inOrg(crmReferrals), eq(crmReferrals.id, referral.id)));
    await appendCrmEvent(tx, {
      personId: locked.personId,
      crmRecordId: locked.id,
      pipelineId: locked.pipelineId,
      eventType: REFERRAL_REASKED_EVENT,
      actorType: "system",
      actorRef: "AgentSDR (referral)",
      toData: { referralId: referral.id, referredPersonId: referral.referredPersonId },
      contextVersion: locked.contextVersion,
    });
  });
  return "asked";
}

export async function runReferralReasks(limit = 100, options: { now?: Date } = {}): Promise<ReferralReaskSummary> {
  const summary: ReferralReaskSummary = { organizations: 0, asked: 0, waiting: 0, failed: 0 };
  if (isPeopleMigrationMode() || enabled(process.env.PAUSE_CRM_AUTOCLOSE)) return summary;
  const now = options.now ?? new Date();
  // Platform-wide on purpose: this is how the job finds which organizations to visit.
  const rows = await db.execute<Candidate>(sql`
    select rf.id, rf.organization_id
      from crm_referrals rf
      join crm_records r on r.id = rf.crm_record_id and r.organization_id = rf.organization_id
     where rf.status = 'started'
       and rf.lead_created_at is null
       and rf.reasked_at is null
       and rf.phone is null
       and rf.referred_person_id is not null
       and rf.decided_at < ${new Date(now.getTime() - MIN_AGE_DAYS * 86_400_000).toISOString()}::timestamptz
       and r.workflow_state <> 'closed'
     order by rf.decided_at
     limit ${limit}`);
  const byOrganization = new Map<string, string[]>();
  for (const row of rows) {
    const list = byOrganization.get(row.organization_id) ?? [];
    list.push(row.id);
    byOrganization.set(row.organization_id, list);
  }
  for (const [organizationId, ids] of byOrganization) {
    summary.organizations += 1;
    await runInOrganization(organizationId, async () => {
      for (const id of ids) {
        try {
          const done = await reaskOne(id, now);
          if (done === "asked") summary.asked += 1;
          else summary.waiting += 1;
        } catch (error) {
          summary.failed += 1;
          console.error(`[crm/referralReask] Referral ${id} failed:`, error instanceof Error ? error.message : error);
        }
      }
    });
  }
  return summary;
}
