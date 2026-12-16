import "server-only";

/**
 * The campaign-transfers job (docs/campaigns/transfers-plan.md): every run,
 * for each enabled rule, find the source campaign's leads that left it on
 * the rule's outcome (sequence ran out, email bounced, invitation never
 * accepted) and whose wait has passed, claim each in campaign_transfer_runs,
 * and enroll the person in the target campaign the way "Add to campaign"
 * does. Which leads left is read here, in SQL; what happens to each is
 * decided in transfers.ts.
 *
 * Platform-wide job, one organization at a time in runInOrganization.
 * PAUSE_CAMPAIGN_TRANSFERS (or PEOPLE_MIGRATION_MODE) stops it.
 */
import { and, eq, gte, inArray, lt, lte, max, ne, notExists, or, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { db } from "@/lib/db";
import { isPersonDoNotContact } from "@/lib/crm/policies";
import { crmClassifications, crmConversationMessages, crmConversations, crmSubcategories } from "@/lib/crm/schema";
import { OUT_OF_OFFICE_SUBCATEGORY_KEY } from "@/lib/crm/stateMachine";
import { addPeopleToEmailCampaign, addPeopleToLinkedinCampaign } from "@/lib/leads/campaignAssignments";
import { people } from "@/lib/leads/schema";
import { campaignCanInvitePerson } from "@/lib/linkedin/leadOutreachEligibility";
import { campaigns as linkedinCampaigns, leads as linkedinLeads } from "@/lib/linkedin/schema";
import { isMigrationControlPaused } from "@/lib/migration/controls";
import { outreachCampaigns, outreachEmails, outreachLeads, suppressionList } from "@/lib/outreach/schema";
import { currentOrganizationId, inOrg, runInOrganization } from "@/lib/tenancy/scope";
import { addPeopleToWhatsappCampaign } from "@/lib/whatsapp/campaigns/campaigns.server";
import { whatsappCampaignLeads, whatsappCampaigns } from "@/lib/whatsapp/schema";
import { findCampaign } from "./campaigns.server";
import { campaignTransferRuns, campaignTransfers } from "./schema";
import {
  IN_FLIGHT_TRANSFER_MS,
  TRANSFER_BATCH_SIZE,
  decideTransfer,
  nextTransferAttemptAt,
  type CampaignTransferChannel,
  type CampaignTransferRunStatus,
} from "./transfers";

export type CampaignTransferRunSummary = {
  organizations: number;
  rules: number;
  transferred: number;
  skipped: number;
  failed: number;
};

type Rule = typeof campaignTransfers.$inferSelect;

/** A source enrollment that left on the rule's outcome. `finishedAt` is its last outreach: the wait counts from it. */
type FinishedLead = {
  leadId: string;
  personId: string;
  enrolledAt: Date | null;
  finishedAt: Date | null;
};

/** A row of the ledger this run holds. */
type Claim = Pick<
  typeof campaignTransferRuns.$inferSelect,
  "id" | "attempts" | "personId" | "sourceLeadId" | "targetChannel" | "targetCampaignId"
>;

const CLAIM_COLUMNS = {
  id: campaignTransferRuns.id,
  attempts: campaignTransferRuns.attempts,
  personId: campaignTransferRuns.personId,
  sourceLeadId: campaignTransferRuns.sourceLeadId,
  targetChannel: campaignTransferRuns.targetChannel,
  targetCampaignId: campaignTransferRuns.targetCampaignId,
};

type EnrollOutcome = { status: Exclude<CampaignTransferRunStatus, "pending">; reason: string | null };

const TRANSFERRED: EnrollOutcome = { status: "transferred", reason: null };
const ALREADY_THERE: EnrollOutcome = { status: "skipped", reason: "Already in this campaign" };

function toDate(value: unknown): Date | null {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date;
}

/** What went wrong, for the log and the ledger: the database's own words, not the query Drizzle wraps them in. */
function errorMessage(error: unknown): string {
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
  return (cause instanceof Error ? cause.message : String(cause)).slice(0, 500);
}

// ── Reading finished enrollments ─────────────────────────────────────────────

/**
 * Which of a campaign's enrollments to read: new ones that are due (finished
 * after `applies_from` and at least `delay_hours` ago, not yet claimed), or
 * exactly the ones being retried.
 */
type Selection = {
  /** Filters on the enrollment id. */
  lead: (id: SQLWrapper) => SQL | undefined;
  /** Filters on when it finished. */
  finished: (at: SQLWrapper) => SQL | undefined;
  /** Nothing sent before this can matter: spares reading the emails of leads that finished before the rule. */
  sentSince: Date | null;
};

function dueSelection(rule: Rule, now: Date): Selection {
  // A Date in a raw fragment is not serialized by the driver, so it goes in as text.
  const instant = (date: Date) => sql`${date.toISOString()}::timestamptz`;
  const dueBefore = new Date(now.getTime() - rule.delayHours * 3_600_000);
  return {
    lead: (id) => notExists(
      db.select({ one: sql`1` }).from(campaignTransferRuns).where(and(
        inOrg(campaignTransferRuns),
        eq(campaignTransferRuns.sourceChannel, rule.sourceChannel),
        sql`${campaignTransferRuns.sourceLeadId} = ${id}::text`,
      )),
    ),
    finished: (at) => and(sql`${at} >= ${instant(rule.appliesFrom)}`, sql`${at} <= ${instant(dueBefore)}`),
    sentSince: rule.appliesFrom,
  };
}

function retrySelection(leadIds: string[]): Selection {
  return { lead: (id) => inArray(sql`${id}::text`, leadIds), finished: () => undefined, sentSince: null };
}

function finishedEmailLeads(rule: Rule, selection: Selection) {
  const finishedAt = sql<unknown>`max(${outreachEmails.sentAt})`;
  // A bounce overwrites "suppressed" on the enrollment, but the list keeps its first reason:
  // someone who unsubscribed before the address bounced is not written to on another channel.
  const askedToStop = db
    .select({ one: sql`1` })
    .from(suppressionList)
    .innerJoin(people, and(inOrg(people), eq(people.email, suppressionList.email)))
    .where(and(inOrg(suppressionList), eq(people.id, outreachLeads.personId), ne(suppressionList.reason, "bounced")));
  return db
    .select({ leadId: outreachLeads.id, personId: outreachLeads.personId, enrolledAt: outreachLeads.createdAt, finishedAt })
    .from(outreachLeads)
    .innerJoin(outreachCampaigns, eq(outreachCampaigns.id, outreachLeads.campaignId))
    .innerJoin(outreachEmails, and(
      eq(outreachEmails.leadId, outreachLeads.id),
      eq(outreachEmails.status, "sent"),
      selection.sentSince ? gte(outreachEmails.sentAt, selection.sentSince) : undefined,
    ))
    .where(and(
      inOrg(outreachCampaigns),
      eq(outreachCampaigns.id, rule.sourceCampaignId),
      rule.outcome === "bounced"
        ? and(eq(outreachLeads.sequenceStatus, "bounced"), notExists(askedToStop))
        : and(
            eq(outreachLeads.sequenceStatus, "sequence_completed"),
            // Ran out on its own: a stop or removal sets the same status without moving current_step.
            sql`${outreachLeads.currentStep} >= jsonb_array_length(${outreachCampaigns.sequence})`,
            sql`jsonb_array_length(${outreachCampaigns.sequence}) > 0`,
          ),
      selection.lead(outreachLeads.id),
    ))
    .groupBy(outreachLeads.id)
    .having(selection.finished(finishedAt))
    .limit(TRANSFER_BATCH_SIZE);
}

function finishedLinkedinLeads(rule: Rule, selection: Selection) {
  // Not accepted: nothing but the invitation went out, and it is still waiting.
  const notAccepted = rule.outcome === "not_accepted";
  // greatest() ignores nulls, so this is the latest message that went out.
  const lastSentAt = notAccepted
    ? linkedinLeads.requestSentAt
    : sql`greatest(${linkedinLeads.acceptMessageSentAt}, ${linkedinLeads.followUp1SentAt}, ${linkedinLeads.followUp2SentAt}, ${linkedinLeads.followUp3SentAt})`;
  // The columns hold UTC without a zone: name it, whatever zone the session is in.
  const finishedAt = sql<unknown>`(${lastSentAt} at time zone 'UTC')`;
  return db
    .select({ leadId: linkedinLeads.id, personId: linkedinLeads.personId, enrolledAt: linkedinLeads.createdAt, finishedAt })
    .from(linkedinLeads)
    .innerJoin(linkedinCampaigns, eq(linkedinCampaigns.id, linkedinLeads.campaignId))
    .where(and(
      inOrg(linkedinLeads),
      inOrg(linkedinCampaigns),
      eq(linkedinCampaigns.id, rule.sourceCampaignId),
      eq(linkedinLeads.status, notAccepted ? "REQUEST_SENT" : "COMPLETED"),
      selection.lead(linkedinLeads.id),
      selection.finished(finishedAt),
    ))
    .limit(TRANSFER_BATCH_SIZE);
}

function finishedWhatsappLeads(rule: Rule, selection: Selection) {
  return db
    .select({
      leadId: whatsappCampaignLeads.id,
      personId: whatsappCampaignLeads.personId,
      enrolledAt: whatsappCampaignLeads.createdAt,
      finishedAt: whatsappCampaignLeads.lastSentAt,
    })
    .from(whatsappCampaignLeads)
    .innerJoin(whatsappCampaigns, eq(whatsappCampaigns.id, whatsappCampaignLeads.campaignId))
    .where(and(
      inOrg(whatsappCampaigns),
      eq(whatsappCampaigns.id, rule.sourceCampaignId),
      eq(whatsappCampaignLeads.status, "completed"),
      selection.lead(whatsappCampaignLeads.id),
      selection.finished(whatsappCampaignLeads.lastSentAt),
    ))
    .limit(TRANSFER_BATCH_SIZE);
}

const FINISHED_LEADS = {
  email: finishedEmailLeads,
  linkedin: finishedLinkedinLeads,
  whatsapp: finishedWhatsappLeads,
} as const;

async function findFinished(rule: Rule, selection: Selection): Promise<FinishedLead[]> {
  const rows = await FINISHED_LEADS[rule.sourceChannel](rule, selection);
  return rows.map((row) => ({ ...row, finishedAt: toDate(row.finishedAt) }));
}

// ── The person ───────────────────────────────────────────────────────────────

async function loadPerson(personId: string) {
  const [row] = await db
    .select({ email: people.email, linkedinUrl: people.linkedinUrl, phone: people.phone })
    .from(people)
    .where(and(inOrg(people), eq(people.id, personId)))
    .limit(1);
  return row ?? null;
}

/**
 * When the person last wrote to us since `since`, on any channel: on their own
 * conversations, or by email on someone else's thread (a colleague copied in),
 * which the CRM files under that thread's person. An out-of-office notice is
 * not an answer: the campaign itself carries on after one (crm/outOfOffice.ts).
 */
async function lastReplyAt(personId: string, email: string | null, since: Date | null): Promise<Date | null> {
  const [row] = await db
    .select({ at: max(crmConversationMessages.sentAt) })
    .from(crmConversationMessages)
    .innerJoin(crmConversations, eq(crmConversations.id, crmConversationMessages.conversationId))
    .where(and(
      inOrg(crmConversations),
      eq(crmConversationMessages.direction, "inbound"),
      since ? gte(crmConversationMessages.sentAt, since) : undefined,
      or(
        eq(crmConversationMessages.personId, personId),
        email
          ? and(eq(crmConversationMessages.channel, "email"), sql`lower(${crmConversationMessages.raw}->>'fromEmail') = ${email.toLowerCase()}`)
          : undefined,
      ),
      notExists(
        db.select({ one: sql`1` })
          .from(crmClassifications)
          .innerJoin(crmSubcategories, sql`${crmSubcategories.id} = coalesce(${crmClassifications.appliedSubcategoryId}, ${crmClassifications.proposedSubcategoryId})`)
          .where(and(
            eq(crmClassifications.messageId, crmConversationMessages.id),
            eq(crmSubcategories.key, OUT_OF_OFFICE_SUBCATEGORY_KEY),
            // A person said it was not.
            ne(crmClassifications.status, "rejected"),
          )),
      ),
    ));
  return row?.at ?? null;
}

// ── Enrolling ────────────────────────────────────────────────────────────────

/** Adds the person to the target campaign the way "Add to campaign" does; duplicates and suppression are the entry point's own. */
async function enroll(channel: CampaignTransferChannel, campaignId: string, personId: string): Promise<EnrollOutcome> {
  if (channel === "email") {
    const result = await addPeopleToEmailCampaign(campaignId, [personId]);
    if (result.added > 0) return TRANSFERRED;
    if (result.skippedSuppressed > 0) return { status: "skipped", reason: "On the suppression list" };
    return result.skippedDuplicate > 0 ? ALREADY_THERE : { status: "skipped", reason: "No email address" };
  }
  if (channel === "whatsapp") {
    const result = await addPeopleToWhatsappCampaign(campaignId, [personId]);
    if (result.added > 0) return TRANSFERRED;
    return result.skippedDuplicate > 0 ? ALREADY_THERE : { status: "skipped", reason: "No usable phone number" };
  }
  if (!(await campaignCanInvitePerson(campaignId, personId))) {
    return { status: "skipped", reason: "That campaign's LinkedIn accounts have already contacted them" };
  }
  const result = await addPeopleToLinkedinCampaign(campaignId, [personId]);
  if (result.added > 0) return TRANSFERRED;
  return result.skippedDuplicate > 0 ? ALREADY_THERE : { status: "skipped", reason: "No LinkedIn profile" };
}

/** Whether the person is in the campaign already. */
async function isEnrolled(channel: CampaignTransferChannel, campaignId: string, personId: string): Promise<boolean> {
  if (channel === "email") {
    const rows = await db.select({ id: outreachLeads.id }).from(outreachLeads)
      .innerJoin(outreachCampaigns, eq(outreachCampaigns.id, outreachLeads.campaignId))
      .where(and(inOrg(outreachCampaigns), eq(outreachCampaigns.id, campaignId), eq(outreachLeads.personId, personId))).limit(1);
    return rows.length > 0;
  }
  if (channel === "whatsapp") {
    const rows = await db.select({ id: whatsappCampaignLeads.id }).from(whatsappCampaignLeads)
      .innerJoin(whatsappCampaigns, eq(whatsappCampaigns.id, whatsappCampaignLeads.campaignId))
      .where(and(inOrg(whatsappCampaigns), eq(whatsappCampaigns.id, campaignId), eq(whatsappCampaignLeads.personId, personId))).limit(1);
    return rows.length > 0;
  }
  const rows = await db.select({ id: linkedinLeads.id }).from(linkedinLeads)
    .where(and(inOrg(linkedinLeads), eq(linkedinLeads.campaignId, campaignId), eq(linkedinLeads.personId, personId))).limit(1);
  return rows.length > 0;
}

// ── Claims ───────────────────────────────────────────────────────────────────

/** A new claim, or null when another run holds this lead already. */
async function claim(rule: Rule, lead: FinishedLead, now: Date): Promise<Claim | null> {
  const [row] = await db
    .insert(campaignTransferRuns)
    .values({
      organizationId: currentOrganizationId(),
      transferId: rule.id,
      sourceChannel: rule.sourceChannel,
      sourceLeadId: lead.leadId,
      personId: lead.personId,
      targetChannel: rule.targetChannel,
      targetCampaignId: rule.targetCampaignId,
      status: "pending",
      attempts: 1,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing()
    .returning(CLAIM_COLUMNS);
  return row ?? null;
}

/** Failed claims whose back-off has passed, and pending claims abandoned by a crash: taken again, one attempt more. */
async function reclaimDue(rule: Rule, now: Date): Promise<Claim[]> {
  const staleBefore = new Date(now.getTime() - IN_FLIGHT_TRANSFER_MS);
  const due = and(
    inOrg(campaignTransferRuns),
    eq(campaignTransferRuns.transferId, rule.id),
    or(
      and(eq(campaignTransferRuns.status, "failed"), lte(campaignTransferRuns.nextAttemptAt, now)),
      and(eq(campaignTransferRuns.status, "pending"), lt(campaignTransferRuns.updatedAt, staleBefore)),
    ),
  );
  return db
    .update(campaignTransferRuns)
    .set({ status: "pending", attempts: sql`${campaignTransferRuns.attempts} + 1`, nextAttemptAt: null, updatedAt: now })
    .where(and(
      due,
      inArray(
        campaignTransferRuns.id,
        db.select({ id: campaignTransferRuns.id }).from(campaignTransferRuns)
          .where(due)
          .orderBy(campaignTransferRuns.updatedAt)
          .limit(TRANSFER_BATCH_SIZE),
      ),
    ))
    .returning(CLAIM_COLUMNS);
}

/** The rule may have been pointed at another campaign since the claim was made: the ledger names where the lead really goes. */
async function retarget(rule: Rule, held: Claim): Promise<void> {
  if (held.targetChannel === rule.targetChannel && held.targetCampaignId === rule.targetCampaignId) return;
  await db
    .update(campaignTransferRuns)
    .set({ targetChannel: rule.targetChannel, targetCampaignId: rule.targetCampaignId })
    .where(and(inOrg(campaignTransferRuns), eq(campaignTransferRuns.id, held.id)));
}

/** Gives a claim back: the lead is found again, as new, once it is due. */
async function release(held: Claim): Promise<void> {
  await db.delete(campaignTransferRuns).where(and(inOrg(campaignTransferRuns), eq(campaignTransferRuns.id, held.id)));
}

/**
 * Writes what became of the claim. A lead moved on for not accepting leaves
 * its LinkedIn campaign in the same transaction: CANCELLED, so an acceptance
 * that comes later sends no acceptance message (the connection-accepted
 * webhook only advances REQUEST_SENT leads). Only while still REQUEST_SENT, so
 * an acceptance that won the race is left alone.
 */
async function settle(rule: Rule, held: Claim, outcome: EnrollOutcome, now: Date, summary: CampaignTransferRunSummary): Promise<void> {
  await db.transaction(async (tx) => {
    if (outcome.status === "transferred" && rule.outcome === "not_accepted") {
      await tx.update(linkedinLeads)
        .set({ status: "CANCELLED", updatedAt: new Date() })
        .where(and(inOrg(linkedinLeads), eq(linkedinLeads.id, held.sourceLeadId), eq(linkedinLeads.status, "REQUEST_SENT")));
    }
    await tx
      .update(campaignTransferRuns)
      .set({
        status: outcome.status,
        reason: outcome.reason,
        nextAttemptAt: outcome.status === "failed" ? nextTransferAttemptAt(held.attempts, now) : null,
        updatedAt: now,
      })
      .where(and(inOrg(campaignTransferRuns), eq(campaignTransferRuns.id, held.id)));
  });
  summary[outcome.status] += 1;
}

// ── The run ──────────────────────────────────────────────────────────────────

/** What becomes of a claimed lead; null when it is not due after all. */
async function moveLead(rule: Rule, lead: FinishedLead, now: Date): Promise<EnrollOutcome | null> {
  const person = await loadPerson(lead.personId);
  if (!person) return { status: "skipped", reason: "The person is no longer in this organization" };
  const decision = decideTransfer(
    rule,
    {
      ...person,
      doNotContact: await isPersonDoNotContact(db, lead.personId),
      finishedAt: lead.finishedAt,
      enrolledAt: lead.enrolledAt,
      lastInboundAt: await lastReplyAt(lead.personId, person.email, lead.enrolledAt ?? lead.finishedAt),
    },
    now,
  );
  if (decision.action === "wait") return null;
  if (decision.action === "skip") return { status: "skipped", reason: decision.reason };
  return enroll(rule.targetChannel, rule.targetCampaignId, lead.personId);
}

async function transferOne(rule: Rule, lead: FinishedLead, held: Claim, now: Date, summary: CampaignTransferRunSummary): Promise<void> {
  let outcome: EnrollOutcome | null;
  try {
    outcome = await moveLead(rule, lead, now);
  } catch (error) {
    outcome = { status: "failed", reason: errorMessage(error) };
  }
  if (outcome) await settle(rule, held, outcome, now, summary);
  else await release(held);
}

/** Claims an earlier run left failed or unfinished. */
async function retryClaims(rule: Rule, now: Date, summary: CampaignTransferRunSummary): Promise<void> {
  const claims = new Map((await reclaimDue(rule, now)).map((held) => [held.sourceLeadId, held]));
  for (const held of [...claims.values()]) {
    // Enrolled just before the run stopped: the move is done, only the ledger did not say so.
    if (await isEnrolled(held.targetChannel, held.targetCampaignId, held.personId)) {
      await settle(rule, held, TRANSFERRED, now, summary);
      claims.delete(held.sourceLeadId);
    }
  }
  if (!claims.size) return;

  for (const lead of await findFinished(rule, retrySelection([...claims.keys()]))) {
    const held = claims.get(lead.leadId)!;
    claims.delete(lead.leadId);
    await retarget(rule, held);
    await transferOne(rule, lead, held, now, summary);
  }
  // No longer finished in the source campaign (stopped, reset, accepted, deleted): not moved.
  for (const held of claims.values()) {
    await settle(rule, held, { status: "skipped", reason: "No longer finished in the source campaign" }, now, summary);
  }
}

async function runRule(rule: Rule, now: Date, summary: CampaignTransferRunSummary): Promise<void> {
  if (!(await findCampaign(rule.targetChannel, rule.targetCampaignId))) {
    console.warn(`[campaigns/transfers] Rule ${rule.id}: target ${rule.targetChannel} campaign ${rule.targetCampaignId} not found; skipped.`);
    return;
  }
  summary.rules += 1;

  await retryClaims(rule, now, summary);
  for (const lead of await findFinished(rule, dueSelection(rule, now))) {
    const held = await claim(rule, lead, now);
    if (held) await transferOne(rule, lead, held, now, summary);
  }
}

async function runOrganization(now: Date, summary: CampaignTransferRunSummary): Promise<void> {
  const rules = await db.select().from(campaignTransfers)
    .where(and(inOrg(campaignTransfers), eq(campaignTransfers.enabled, true)))
    .orderBy(campaignTransfers.createdAt);
  for (const rule of rules) {
    try {
      await runRule(rule, now, summary);
    } catch (error) {
      console.error(`[campaigns/transfers] Rule ${rule.id} failed:`, errorMessage(error));
    }
  }
}

/** One pass over every organization with an enabled transfer. */
export async function runCampaignTransfers(options: { now?: Date } = {}): Promise<CampaignTransferRunSummary> {
  const summary: CampaignTransferRunSummary = { organizations: 0, rules: 0, transferred: 0, skipped: 0, failed: 0 };
  if (isMigrationControlPaused("campaignTransfers")) return summary;
  const now = options.now ?? new Date();
  // Platform-wide on purpose: this is how the job finds which organizations to visit.
  const organizations = await db
    .selectDistinct({ organizationId: campaignTransfers.organizationId })
    .from(campaignTransfers)
    .where(eq(campaignTransfers.enabled, true));
  for (const { organizationId } of organizations) {
    summary.organizations += 1;
    try {
      await runInOrganization(organizationId, () => runOrganization(now, summary));
    } catch (error) {
      console.error(`[campaigns/transfers] Organization ${organizationId} failed:`, errorMessage(error));
    }
  }
  return summary;
}
