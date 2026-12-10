import { and, eq, exists, inArray, isNotNull, isNull, lt, lte, ne, notExists, notInArray, or, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { campaignAccounts, campaigns, leads, linkedInAccounts } from "@/lib/linkedin/schema";
import { inOrg } from "@/lib/tenancy/scope";
import { MAX_LEAD_RETRIES } from "./inviteRetry";

/**
 * LinkedIn URLs this account has already contacted (resolved or sent to) under
 * ANY campaign. The same account must never reach the same person twice, even
 * across campaigns — this is the exclusion list for that guard.
 */
const alreadyContactedPeopleByAccount = async (linkedinAccountId: string): Promise<string[]> => {
  const rows = await db
    .selectDistinct({ personId: leads.personId })
    .from(leads)
    .where(and(inOrg(leads), eq(leads.linkedinAccountId, linkedinAccountId), ne(leads.status, "PENDING")));
  return rows.flatMap((r) => r.personId ? [r.personId] : []);
};

/**
 * Whether the campaign has a sender left for this person: false once every
 * account that may work it (the assigned ones, or any of the organization's
 * when none is) has contacted them, since the lead would then stay PENDING for
 * good. A campaign whose accounts are not linked yet can still get one.
 */
export const campaignCanInvitePerson = async (campaignId: string, personId: string): Promise<boolean> => {
  const assigned = await db
    .select({ id: campaignAccounts.linkedinAccountId })
    .from(campaignAccounts)
    .innerJoin(campaigns, eq(campaigns.id, campaignAccounts.campaignId))
    .where(and(inOrg(campaigns), eq(campaigns.id, campaignId)));
  const senders = assigned.length
    ? assigned
    : await db.select({ id: linkedInAccounts.id }).from(linkedInAccounts).where(inOrg(linkedInAccounts));
  if (!senders.length) return true;
  const contacted = await db
    .selectDistinct({ id: leads.linkedinAccountId })
    .from(leads)
    .where(and(
      inOrg(leads),
      eq(leads.personId, personId),
      inArray(leads.linkedinAccountId, senders.map((sender) => sender.id)),
      ne(leads.status, "PENDING"),
    ));
  return contacted.length < senders.length;
};

/**
 * The campaign half of the eligibility rule, shared by both helpers below:
 * the lead has no campaign at all, or its campaign is ACTIVE and either has no
 * account assignments (open to any sender) or explicitly includes this sender.
 */
const campaignEligibility = (linkedinAccountId: string): SQL =>
  or(
    isNull(leads.campaignId),
    exists(
      db
        .select({ one: campaigns.id })
        .from(campaigns)
        .where(
          and(
            eq(campaigns.id, leads.campaignId),
            eq(campaigns.status, "ACTIVE"),
            notExists(
              db
                .select({ one: campaignAccounts.campaignId })
                .from(campaignAccounts)
                .where(eq(campaignAccounts.campaignId, campaigns.id))
            )
          )
        )
    ),
    exists(
      db
        .select({ one: campaigns.id })
        .from(campaigns)
        .where(
          and(
            eq(campaigns.id, leads.campaignId),
            eq(campaigns.status, "ACTIVE"),
            exists(
              db
                .select({ one: campaignAccounts.campaignId })
                .from(campaignAccounts)
                .where(
                  and(
                    eq(campaignAccounts.campaignId, campaigns.id),
                    eq(campaignAccounts.linkedinAccountId, linkedinAccountId)
                  )
                )
            )
          )
        )
    )
  )!;

/** Leads this sender may invite (campaign assignment + active campaign rules). */
export const pendingLeadsSendableByAccount = async (linkedinAccountId: string): Promise<SQL> => {
  const excludedPeople = await alreadyContactedPeopleByAccount(linkedinAccountId);
  return and(
    inOrg(leads),
    eq(leads.status, "PENDING"),
    lt(leads.inviteRetryCount, MAX_LEAD_RETRIES),
    isNotNull(leads.providerId),
    isNotNull(leads.personId),
    isNull(leads.sourceLinkedinIdentifier),
    ...(excludedPeople.length > 0 ? [notInArray(leads.personId, excludedPeople)] : []),
    campaignEligibility(linkedinAccountId)
  )!;
};

/** Leads this sender may resolve before inviting (same campaign rules, not yet resolved). */
export const pendingLeadsResolvableByAccount = async (linkedinAccountId: string): Promise<SQL> => {
  const excludedPeople = await alreadyContactedPeopleByAccount(linkedinAccountId);
  return and(
    inOrg(leads),
    eq(leads.status, "PENDING"),
    lt(leads.resolveRetryCount, MAX_LEAD_RETRIES),
    isNotNull(leads.sourceLinkedinIdentifier),
    or(isNull(leads.resolveNextAttemptAt), lte(leads.resolveNextAttemptAt, new Date())),
    ...(excludedPeople.length > 0 ? [notInArray(leads.personId, excludedPeople)] : []),
    campaignEligibility(linkedinAccountId)
  )!;
};
