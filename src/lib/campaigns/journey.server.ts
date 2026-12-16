import "server-only";

/**
 * Reads for the journey card on a lead's record and for the campaign map
 * (src/lib/campaigns/journey.ts shapes them). Called inside the
 * organization's scope by /api/campaigns/journey and the /campaign-map page.
 */
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { campaigns as linkedinCampaigns, leads as linkedinLeads } from "@/lib/linkedin/schema";
import { outreachCampaigns, outreachEmails, outreachLeads } from "@/lib/outreach/schema";
import { inOrg } from "@/lib/tenancy/scope";
import { whatsappCampaignLeads, whatsappCampaigns } from "@/lib/whatsapp/schema";
import { listCampaigns } from "./campaigns.server";
import { campaignTransferRuns, campaignTransfers } from "./schema";
import {
  buildJourney,
  emailJourneyState,
  linkedinJourneyState,
  whatsappJourneyState,
  type CampaignMapResponse,
  type JourneyCampaignRef,
  type JourneyEnrollment,
  type JourneyState,
  type JourneyTransfer,
  type PersonJourneyResponse,
} from "./journey";
import {
  CAMPAIGN_TRANSFER_CHANNELS,
  EMPTY_TRANSFER_COUNTS,
  campaignKey,
  type CampaignTransferChannel,
  type CampaignTransferCounts,
} from "./transfers";

function iso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** The names of the campaigns referenced, by campaignKey; a missing key means deleted (or archived, for WhatsApp). */
async function campaignNames(refs: { channel: CampaignTransferChannel; campaignId: string }[]): Promise<Map<string, string>> {
  const lists = await Promise.all(CAMPAIGN_TRANSFER_CHANNELS.map(async (channel) => {
    const ids = new Set(refs.filter((ref) => ref.channel === channel).map((ref) => ref.campaignId));
    return (await listCampaigns(channel, [...ids])).map(({ id, name }) => [campaignKey(channel, id), name] as const);
  }));
  return new Map(lists.flat());
}

function ref(names: Map<string, string>, channel: CampaignTransferChannel, campaignId: string): JourneyCampaignRef {
  return { channel, campaignId, name: names.get(campaignKey(channel, campaignId)) ?? null };
}

function enrollment(
  channel: CampaignTransferChannel,
  row: { leadId: string; campaignId: string; name: string; enrolledAt: unknown; lastMessageAt: unknown },
  state: JourneyState,
  detail: string | null = null,
): JourneyEnrollment {
  return { channel, campaignId: row.campaignId, name: row.name, leadId: row.leadId, state, detail, enrolledAt: iso(row.enrolledAt), lastMessageAt: iso(row.lastMessageAt) };
}

/** Every campaign the person was enrolled in, on every channel, and every hand-off between them. */
export async function getPersonJourney(personId: string): Promise<PersonJourneyResponse> {
  const lastEmailAt = sql<Date | null>`(select max(${outreachEmails.sentAt}) from ${outreachEmails} where ${outreachEmails.leadId} = ${outreachLeads.id} and ${outreachEmails.status} = 'sent')`;
  // LinkedIn's columns hold UTC without a zone.
  const lastLinkedinAt = sql<Date | null>`(greatest(${linkedinLeads.requestSentAt}, ${linkedinLeads.acceptMessageSentAt}, ${linkedinLeads.followUp1SentAt}, ${linkedinLeads.followUp2SentAt}, ${linkedinLeads.followUp3SentAt}) at time zone 'UTC')`;

  const [emailRows, whatsappRows, linkedinRows, runRows] = await Promise.all([
    db.select({
      leadId: outreachLeads.id,
      campaignId: outreachCampaigns.id,
      name: outreachCampaigns.name,
      steps: sql<number>`jsonb_array_length(${outreachCampaigns.sequence})`,
      status: outreachLeads.sequenceStatus,
      currentStep: outreachLeads.currentStep,
      enrolledAt: outreachLeads.createdAt,
      lastMessageAt: lastEmailAt,
    })
      .from(outreachLeads)
      .innerJoin(outreachCampaigns, eq(outreachCampaigns.id, outreachLeads.campaignId))
      .where(and(inOrg(outreachCampaigns), eq(outreachLeads.personId, personId))),
    db.select({
      leadId: whatsappCampaignLeads.id,
      campaignId: whatsappCampaigns.id,
      name: whatsappCampaigns.name,
      status: whatsappCampaignLeads.status,
      enrolledAt: whatsappCampaignLeads.createdAt,
      lastMessageAt: whatsappCampaignLeads.lastSentAt,
    })
      .from(whatsappCampaignLeads)
      .innerJoin(whatsappCampaigns, eq(whatsappCampaigns.id, whatsappCampaignLeads.campaignId))
      .where(and(inOrg(whatsappCampaigns), eq(whatsappCampaignLeads.personId, personId))),
    db.select({
      leadId: linkedinLeads.id,
      campaignId: linkedinCampaigns.id,
      name: linkedinCampaigns.name,
      status: linkedinLeads.status,
      enrolledAt: linkedinLeads.createdAt,
      lastMessageAt: lastLinkedinAt,
    })
      .from(linkedinLeads)
      .innerJoin(linkedinCampaigns, eq(linkedinCampaigns.id, linkedinLeads.campaignId))
      .where(and(inOrg(linkedinLeads), inOrg(linkedinCampaigns), eq(linkedinLeads.personId, personId))),
    db.select({
      sourceChannel: campaignTransferRuns.sourceChannel,
      sourceLeadId: campaignTransferRuns.sourceLeadId,
      targetChannel: campaignTransferRuns.targetChannel,
      targetCampaignId: campaignTransferRuns.targetCampaignId,
      status: campaignTransferRuns.status,
      reason: campaignTransferRuns.reason,
      updatedAt: campaignTransferRuns.updatedAt,
      outcome: campaignTransfers.outcome,
    })
      .from(campaignTransferRuns)
      .innerJoin(campaignTransfers, eq(campaignTransfers.id, campaignTransferRuns.transferId))
      .where(and(inOrg(campaignTransferRuns), eq(campaignTransferRuns.personId, personId))),
  ]);

  const enrollments = [
    ...emailRows.map((row) => enrollment("email", row, emailJourneyState(row.status, row.currentStep, Number(row.steps)))),
    ...whatsappRows.map((row) => enrollment("whatsapp", row, whatsappJourneyState(row.status))),
    ...linkedinRows.map((row) =>
      enrollment("linkedin", row, linkedinJourneyState(row.status), row.status === "REQUEST_SENT" ? "Invitation sent, not accepted yet" : null)),
  ];

  const names = await campaignNames(runRows.map((row) => ({ channel: row.targetChannel, campaignId: row.targetCampaignId })));
  const transfers: JourneyTransfer[] = runRows.map((row) => ({
    sourceChannel: row.sourceChannel,
    sourceLeadId: row.sourceLeadId,
    outcome: row.outcome,
    to: ref(names, row.targetChannel, row.targetCampaignId),
    status: row.status,
    reason: row.reason,
    at: iso(row.updatedAt) ?? new Date(0).toISOString(),
  }));

  return { steps: buildJourney(enrollments, transfers) };
}

/** Every transfer rule of the organization, with both ends named and its ledger counted. */
export async function getCampaignMap(): Promise<CampaignMapResponse> {
  const [rules, countRows] = await Promise.all([
    db.select().from(campaignTransfers).where(inOrg(campaignTransfers)),
    db.select({ transferId: campaignTransferRuns.transferId, status: campaignTransferRuns.status, count: sql<number>`count(*)::int` })
      .from(campaignTransferRuns)
      .where(inOrg(campaignTransferRuns))
      .groupBy(campaignTransferRuns.transferId, campaignTransferRuns.status),
  ]);
  const names = await campaignNames(rules.flatMap((rule) => [
    { channel: rule.sourceChannel, campaignId: rule.sourceCampaignId },
    { channel: rule.targetChannel, campaignId: rule.targetCampaignId },
  ]));
  const counts = new Map<string, CampaignTransferCounts>();
  for (const row of countRows) {
    const current = counts.get(row.transferId) ?? { ...EMPTY_TRANSFER_COUNTS };
    current[row.status] = Number(row.count);
    counts.set(row.transferId, current);
  }
  return {
    rules: rules
      // A rule whose source campaign is gone moves nobody and has nowhere to be drawn from.
      .filter((rule) => names.has(campaignKey(rule.sourceChannel, rule.sourceCampaignId)))
      .map((rule) => ({
        id: rule.id,
        from: ref(names, rule.sourceChannel, rule.sourceCampaignId),
        to: ref(names, rule.targetChannel, rule.targetCampaignId),
        outcome: rule.outcome,
        delayHours: rule.delayHours,
        enabled: rule.enabled,
        counts: counts.get(rule.id) ?? { ...EMPTY_TRANSFER_COUNTS },
      })),
  };
}
