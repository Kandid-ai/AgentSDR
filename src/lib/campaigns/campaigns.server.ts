import "server-only";

/**
 * An organization's campaigns by channel, for transfers: which exist, and
 * what they are called. Email, LinkedIn and WhatsApp campaigns live in three
 * tables; an archived WhatsApp campaign does not count. Called inside the
 * organization's scope.
 */
import { and, asc, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { campaigns as linkedinCampaigns } from "@/lib/linkedin/schema";
import { outreachCampaigns } from "@/lib/outreach/schema";
import { inOrg } from "@/lib/tenancy/scope";
import { whatsappCampaigns } from "@/lib/whatsapp/schema";
import type { CampaignTransferChannel } from "./transfers";

export type CampaignName = { id: string; name: string };

/** The channel's campaigns by name; only `ids` when given. An id that is not one (another channel's) is simply not found. */
export async function listCampaigns(channel: CampaignTransferChannel, ids?: string[]): Promise<CampaignName[]> {
  if (ids && !ids.length) return [];
  if (channel === "email") {
    return db.select({ id: outreachCampaigns.id, name: outreachCampaigns.name }).from(outreachCampaigns)
      .where(and(inOrg(outreachCampaigns), ids && inArray(sql`${outreachCampaigns.id}::text`, ids)))
      .orderBy(asc(outreachCampaigns.name));
  }
  if (channel === "whatsapp") {
    return db.select({ id: whatsappCampaigns.id, name: whatsappCampaigns.name }).from(whatsappCampaigns)
      .where(and(inOrg(whatsappCampaigns), isNull(whatsappCampaigns.archivedAt), ids && inArray(sql`${whatsappCampaigns.id}::text`, ids)))
      .orderBy(asc(whatsappCampaigns.name));
  }
  return db.select({ id: linkedinCampaigns.id, name: linkedinCampaigns.name }).from(linkedinCampaigns)
    .where(and(inOrg(linkedinCampaigns), ids && inArray(linkedinCampaigns.id, ids)))
    .orderBy(asc(linkedinCampaigns.name));
}

/** One campaign, or null when it is gone, archived or another organization's. */
export async function findCampaign(channel: CampaignTransferChannel, campaignId: string): Promise<CampaignName | null> {
  const [campaign] = await listCampaigns(channel, [campaignId]);
  return campaign ?? null;
}
