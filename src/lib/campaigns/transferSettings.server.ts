import "server-only";

/**
 * Reading and saving a campaign's transfer rules: "When a lead finishes (or
 * bounces, or never accepts the invitation), move them to <campaign> after
 * <n> hours", one rule per outcome. The routes under
 * src/app/api/campaigns/transfers call these inside the organization's
 * scope. The job that acts on the rules is transfers.server.ts.
 */
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { currentOrganizationId, inOrg } from "@/lib/tenancy/scope";
import { findCampaign, listCampaigns } from "./campaigns.server";
import { campaignTransferRuns, campaignTransfers } from "./schema";
import {
  EMPTY_TRANSFER_COUNTS,
  type CampaignTransferInput,
  type CampaignTransferResponse,
  type CampaignTransferRunStatus,
  type CampaignTransferTargetsResponse,
  type TransferSource,
} from "./transfers";

/** A refusal the route answers with its status and message. */
export class CampaignTransferError extends Error {
  constructor(readonly status: 400 | 404, message: string) {
    super(message);
    this.name = "CampaignTransferError";
  }
}

async function requireSource(source: TransferSource): Promise<void> {
  if (!(await findCampaign(source.channel, source.campaignId))) throw new CampaignTransferError(404, "Campaign not found");
}

function ruleOf(source: TransferSource) {
  return and(
    inOrg(campaignTransfers),
    eq(campaignTransfers.sourceChannel, source.channel),
    eq(campaignTransfers.sourceCampaignId, source.campaignId),
    eq(campaignTransfers.outcome, source.outcome),
  );
}

async function findRule(source: TransferSource) {
  const [row] = await db.select().from(campaignTransfers).where(ruleOf(source)).limit(1);
  return row ?? null;
}

/** The campaign's rule, or null, and how many leads it moved, skipped, failed or holds. 404 for a campaign that is not this organization's. */
export async function getCampaignTransfer(source: TransferSource): Promise<CampaignTransferResponse> {
  await requireSource(source);
  const rule = await findRule(source);
  if (!rule) return { transfer: null, counts: { ...EMPTY_TRANSFER_COUNTS } };

  const [target, countRows] = await Promise.all([
    findCampaign(rule.targetChannel, rule.targetCampaignId),
    db.select({ status: campaignTransferRuns.status, count: sql<number>`count(*)::int` })
      .from(campaignTransferRuns)
      .where(and(inOrg(campaignTransferRuns), eq(campaignTransferRuns.transferId, rule.id)))
      .groupBy(campaignTransferRuns.status),
  ]);
  const counts = { ...EMPTY_TRANSFER_COUNTS };
  for (const row of countRows) counts[row.status as CampaignTransferRunStatus] = Number(row.count);

  return {
    transfer: {
      id: rule.id,
      targetChannel: rule.targetChannel,
      targetCampaignId: rule.targetCampaignId,
      targetCampaignName: target?.name ?? null,
      delayHours: rule.delayHours,
      enabled: rule.enabled,
      appliesFrom: rule.appliesFrom.toISOString(),
      updatedAt: rule.updatedAt.toISOString(),
    },
    counts,
  };
}

/**
 * Saves the campaign's rule, replacing any earlier one. The leads it moves
 * are those finishing from the first save on: `applies_from` is kept when
 * the rule is changed, and starts again when a rule that was off is turned
 * on, so turning it on never sweeps up old leads.
 */
export async function saveCampaignTransfer(source: TransferSource, input: CampaignTransferInput, actorName: string): Promise<CampaignTransferResponse> {
  await requireSource(source);
  if (!(await findCampaign(input.targetChannel, input.targetCampaignId))) {
    throw new CampaignTransferError(400, "The campaign to move leads to was not found");
  }
  const now = new Date();
  await db
    .insert(campaignTransfers)
    .values({
      organizationId: currentOrganizationId(),
      sourceChannel: source.channel,
      sourceCampaignId: source.campaignId,
      outcome: source.outcome,
      targetChannel: input.targetChannel,
      targetCampaignId: input.targetCampaignId,
      delayHours: input.delayHours,
      enabled: input.enabled,
      appliesFrom: now,
      createdBy: actorName,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [campaignTransfers.organizationId, campaignTransfers.sourceChannel, campaignTransfers.sourceCampaignId, campaignTransfers.outcome],
      set: {
        targetChannel: input.targetChannel,
        targetCampaignId: input.targetCampaignId,
        delayHours: input.delayHours,
        enabled: input.enabled,
        ...(input.enabled
          ? { appliesFrom: sql`case when ${campaignTransfers.enabled} then ${campaignTransfers.appliesFrom} else excluded.applies_from end` }
          : {}),
        updatedAt: now,
      },
    });
  return getCampaignTransfer(source);
}

/** Removes the campaign's rule for that outcome, and its history. Leads already moved stay where they are. */
export async function deleteCampaignTransfer(source: TransferSource): Promise<void> {
  await requireSource(source);
  await db.delete(campaignTransfers).where(ruleOf(source));
}

/** Every campaign of the organization a rule may point at (archived WhatsApp campaigns left out). */
export async function listTransferTargets(): Promise<CampaignTransferTargetsResponse> {
  const [email, linkedin, whatsapp] = await Promise.all([listCampaigns("email"), listCampaigns("linkedin"), listCampaigns("whatsapp")]);
  return { email, linkedin, whatsapp };
}
