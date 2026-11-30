/**
 * End-to-end check of a referral's "Continue the thread" (src/lib/crm/referrals.ts):
 *
 *   The lead (Priya) replies on our email thread naming Rahul → a person
 *   starts the referral → the first email to Rahul is drafted on Priya's own
 *   thread, from the same mailbox, To Rahul with Priya in Cc, and waits in
 *   Action required → sending it goes on that Gmail thread → the follow-ups
 *   go To Rahul, Cc Priya, and wait too → Rahul replies on the thread → it
 *   lands on Priya's record and stops Rahul's own outreach.
 *
 * Also: an anonymous referral cannot continue the thread and is pinned to the
 * referrer's mailbox in a campaign; a second thread hand-off on the same
 * record is refused.
 *
 *   DATABASE_URL=postgres://postgres@127.0.0.1:55432/agentsdr_e2e DATABASE_SSL=disable \
 *     bun run --conditions=react-server scripts/e2e/referral-thread.ts
 *
 * Real library code on a disposable database (bun run db:setup); the AI,
 * Gmail and Unipile are fakes. Refuses to run unless DATABASE_URL is local.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { and, asc, desc, eq } from "drizzle-orm";

if (!/@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? "")) {
  console.error("Refusing to run: DATABASE_URL must point at a local, disposable database.");
  process.exit(1);
}
for (const name of ["PAUSE_EMAIL_OUTBOUND", "PAUSE_LINKEDIN_OUTBOUND", "PAUSE_WHATSAPP_OUTBOUND", "PAUSE_CRM_AUTOSEND", "PEOPLE_MIGRATION_MODE"]) process.env[name] = "false";

const { db } = await import("@/lib/db");
const { organizations } = await import("@/lib/auth/schema");
const { upsertPerson, withLeadTransaction } = await import("@/lib/leads/records");
const { gridProviders, gridProviderCredentials } = await import("@/lib/grid/schema");
const { encryptIntegrationCredentials } = await import("@/lib/integrations/credentials");
const { mailboxes, outreachCampaigns, outreachLeads, outreachMailboxQueue } = await import("@/lib/outreach/schema");
const { buildMailboxQueues } = await import("@/lib/outreach/buildQueue");
const { ingestGmailReply } = await import("@/lib/outreach/replyBridge");
const { createStepLogger } = await import("@/lib/debugLog");
const { campaigns: linkedinCampaigns, leads: linkedinLeads } = await import("@/lib/linkedin/schema");
const { runInOrganization } = await import("@/lib/tenancy/scope");
const { ensureCrmDefaults } = await import("@/lib/crm/defaults");
const { ingestInboundReply } = await import("@/lib/crm/conversations");
const { handleClassificationJob } = await import("@/lib/crm/handlers");
const { generateDraftForStep, regenerateDraft } = await import("@/lib/crm/drafts");
const { sendDraft } = await import("@/lib/crm/send");
const { createManualReferral, startReferral, listRecordReferrals } = await import("@/lib/crm/referrals");
const { createSequence, publishSequence, assignSubcategorySequence } = await import("@/lib/crm/sequences");
const { crmDrafts, crmJobs, crmRecords, crmReferrals, crmSequenceRuns, crmSequenceStepRuns, crmSequenceSteps, crmSubcategories, crmConversationMessages } = await import("@/lib/crm/schema");
type CrmSendAdapter = import("@/lib/crm/send").CrmSendAdapter;
type CrmSendAdapterInput = import("@/lib/crm/send").CrmSendAdapterInput;
type ClassificationCompletion = import("@/lib/crm/ai/types").ClassificationCompletion;
type DraftCompletion = import("@/lib/crm/ai/draft").DraftCompletion;

const token = crypto.randomUUID().slice(0, 8);
const MAILBOX = `pulkit-${token}@send.test`;
const OTHER_MAILBOX = `other-${token}@send.test`;
const PRIYA = `priya-${token}@rb.test`;
const RAHUL = `rahul-${token}@rb.test`;
const THREAD = `gmail-thread-${token}`;
const PRIYA_MESSAGE_ID = `<priya-reply-${token}@rb.test>`;
const ALWAYS = {
  timezone: "UTC",
  days: Object.fromEntries(["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"].map((day) => [day, { enabled: true, from: "00:00", to: "23:59" }])),
};

let passed = 0;
async function check(name: string, fn: () => Promise<void>) {
  await fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

const classifyAs = (subcategoryKey: string): ClassificationCompletion => async () => ({
  text: JSON.stringify({ categoryKey: "other", subcategoryKey, confidence: 0.95, reasoning: "fixture", suggestedNextActionAt: null }),
  provider: "openrouter", model: "test/classifier", request: { fixture: true }, response: { fixture: true },
});
const prompts: string[] = [];
/** The AI names nobody (addressTo null): the referral alone must decide who the first email goes to. */
const draftCompletion: DraftCompletion = async (input) => {
  prompts.push(JSON.stringify(input));
  return {
    text: JSON.stringify({ subject: "Re: Ads for Durex", bodyText: `AI draft ${prompts.length}`, bodyHtml: null, addressTo: null }),
    provider: "openrouter", model: "test/drafter", request: { fixture: true }, response: { fixture: true },
  };
};
const sends: CrmSendAdapterInput[] = [];
const fakeSend: CrmSendAdapter = async (input) => {
  sends.push(input);
  return { provider: "gmail", providerMessageId: `gmail-${crypto.randomUUID()}`, providerThreadId: input.providerThreadId, rfcMessageId: `<${crypto.randomUUID()}@send.test>`, response: { fixture: true } };
};

async function record(id: string) {
  const [row] = await db.select().from(crmRecords).where(eq(crmRecords.id, id)).limit(1);
  assert(row);
  return row;
}
async function openDrafts(recordId: string) {
  return db.select().from(crmDrafts).where(and(eq(crmDrafts.crmRecordId, recordId), eq(crmDrafts.status, "awaiting_review")));
}
async function stepRunAt(recordId: string, position: number) {
  const [run] = await db.select().from(crmSequenceRuns).where(and(eq(crmSequenceRuns.crmRecordId, recordId), eq(crmSequenceRuns.status, "active"))).orderBy(desc(crmSequenceRuns.createdAt)).limit(1);
  assert(run, "an active sequence run");
  const rows = await db.select({ stepRun: crmSequenceStepRuns, step: crmSequenceSteps }).from(crmSequenceStepRuns)
    .innerJoin(crmSequenceSteps, eq(crmSequenceSteps.id, crmSequenceStepRuns.sequenceStepId))
    .where(eq(crmSequenceStepRuns.sequenceRunId, run.id)).orderBy(asc(crmSequenceSteps.position));
  const found = rows.find((row) => row.step.position === position);
  assert(found, `step ${position}`);
  return found;
}
async function send(draftId: string) {
  const [draft] = await db.select().from(crmDrafts).where(eq(crmDrafts.id, draftId)).limit(1);
  return sendDraft({ draftId, revision: draft!.revision, idempotencyKey: `op-${crypto.randomUUID()}`, requestId: `op-${crypto.randomUUID()}` }, { send: fakeSend });
}

async function main(orgId: string) {
  const { pipelineId } = await ensureCrmDefaults();
  const runStageScript = () => spawnSync("bun", ["run", "--conditions=react-server", "scripts/apply-crm-referral-stage.ts", "--org", orgId, "--apply"], { env: process.env, encoding: "utf8" });

  await check("setup: the Referred Contact stage and its sequence are created once, sending nothing on their own", async () => {
    const first = runStageScript();
    assert.equal(first.status, 0, first.stderr + first.stdout);
    const second = runStageScript();
    assert.equal(second.status, 0, second.stderr);
    assert.match(second.stdout, /= stage "Referred Contact" exists/);
    assert.match(second.stdout, /= "Referred Contact": steps already published/);
    const [stage] = await db.select().from(crmSubcategories).where(and(eq(crmSubcategories.pipelineId, pipelineId), eq(crmSubcategories.key, "referred_contact")));
    assert.equal(stage?.categoryKey, "other");
  });

  // As in production: "Connected to Different POC" chases the lead for the contact's details.
  const poc = await createSequence({ name: `POC ${token}`, description: null, steps: [
    { name: "Referrer Shared Contact", delayMinutes: 0, subjectTemplate: null, bodyTemplate: null, aiInstructions: "Thank them; ask for the contact's details.", knowledgeTags: [] },
    { name: "Nudge", delayMinutes: 2 * 24 * 60, subjectTemplate: null, bodyTemplate: null, aiInstructions: "Nudge for the details.", knowledgeTags: [] },
  ] });
  await publishSequence(poc.id);
  const [pocStage] = await db.select().from(crmSubcategories).where(and(eq(crmSubcategories.pipelineId, pipelineId), eq(crmSubcategories.key, "connected_to_different_poc")));
  assert(pocStage, "the default pipeline has Connected to Different POC");
  await assignSubcategorySequence(pocStage.id, { sequenceId: poc.id });

  // Priya, emailed from MAILBOX, replies on that thread naming Rahul.
  const priya = await withLeadTransaction((tx) => upsertPerson(tx, {
    email: PRIYA, firstName: "Priya", lastName: "Shah", fullName: "Priya Shah", linkedinUrl: null, title: "CMO",
    company: { domain: `rb-${token}.test`, name: "RB" }, raw: { emailName: "Durex" }, source: "referral-thread-e2e",
  }));
  const inbound = await ingestInboundReply({
    personId: priya.id, channel: "email", accountRef: MAILBOX, providerThreadId: THREAD, providerContactId: PRIYA,
    idempotencyKey: `in-${token}`, providerMessageId: PRIYA_MESSAGE_ID, subject: "Re: Ads for Durex",
    bodyText: "Not my area. Please speak to Rahul, he runs growth.", sentAt: new Date(),
    raw: { from: PRIYA, to: [MAILBOX], cc: [] } as Record<string, unknown>,
  });
  const recordId = inbound.record.id;
  const [job] = await db.select().from(crmJobs).where(and(eq(crmJobs.kind, "classification"), eq(crmJobs.entityId, inbound.message.id))).limit(1);
  await handleClassificationJob(job!, { complete: classifyAs("connected_to_different_poc") });
  // The stage's own reply (to Priya) is drafted, as today.
  await generateDraftForStep((await stepRunAt(recordId, 1)).stepRun.id, { complete: draftCompletion });
  const [linkedinCampaign] = await db.insert(linkedinCampaigns).values({ organizationId: orgId, name: "Referral", status: "ACTIVE", priority: "urgent" }).returning();

  await check("the card offers Priya's thread: same mailbox, her address, not for anonymous referrals", async () => {
    await createManualReferral(recordId, { name: "Rahul Mehta", email: RAHUL, linkedinUrl: `https://www.linkedin.com/in/rahul-${token}`, role: "Head of Growth" }, "e2e");
    await createManualReferral(recordId, { name: "Anita Rao", email: `anita-${token}@rb.test`, anonymous: true }, "e2e");
    const listed = await listRecordReferrals(recordId);
    const rahul = listed.find((row) => row.name === "Rahul Mehta")!;
    const anita = listed.find((row) => row.name === "Anita Rao")!;
    assert.deepEqual(rahul.emailThread, { mailbox: MAILBOX, referrerName: "Priya Shah", referrerEmail: PRIYA, subject: "Re: Ads for Durex" });
    assert.equal(anita.emailThread, null);
  });

  const rahulReferral = (await listRecordReferrals(recordId)).find((row) => row.name === "Rahul Mehta")!;
  const anitaReferral = (await listRecordReferrals(recordId)).find((row) => row.name === "Anita Rao")!;
  let firstDraftId = "";
  await check("starting it moves Priya's record to Referred Contact, drops the reply to Priya, and drafts the first email", async () => {
    const started = await startReferral(rahulReferral.id, { channels: { email: "thread", linkedin: linkedinCampaign!.id } }, "Pulkit");
    assert.equal(started.results.email?.outcome, "drafted", started.results.email?.message ?? "");
    assert.equal(started.results.linkedin?.outcome, "enrolled", started.results.linkedin?.message ?? "");
    const after = await record(recordId);
    const [stage] = await db.select().from(crmSubcategories).where(eq(crmSubcategories.id, after.subcategoryId!));
    assert.equal(stage!.key, "referred_contact");
    assert.equal((await openDrafts(recordId)).length, 0, "the old reply to Priya is no longer waiting to be sent");
    const step = await stepRunAt(recordId, 1);
    assert.equal(step.step.name, "Introduction");
    await generateDraftForStep(step.stepRun.id, { complete: draftCompletion });
    const [draft] = await openDrafts(recordId);
    assert(draft, "the first email is drafted");
    firstDraftId = draft.id;
    assert.match(prompts.at(-1)!, /Priya Shah pointed us to Rahul Mehta \(Head of Growth\)/, "the writer was told who it is for");
  });

  await check("the first email goes To Rahul, Cc Priya, and waits in Action required (nothing automatic)", async () => {
    const [draft] = await db.select().from(crmDrafts).where(eq(crmDrafts.id, firstDraftId));
    assert.equal(draft!.toEmail, RAHUL);
    assert.deepEqual(draft!.ccEmails, [PRIYA]);
    assert.equal(draft!.autoSendAt, null);
    assert.equal((await record(recordId)).workflowState, "action_required");
    const [referral] = await db.select().from(crmReferrals).where(eq(crmReferrals.id, rahulReferral.id));
    assert.equal((referral!.channels as { email?: { draftId?: string } }).email?.draftId, firstDraftId);
  });

  await check("rewriting that draft keeps it addressed to Rahul", async () => {
    await regenerateDraft(firstDraftId, { complete: draftCompletion }, "Shorter please");
    const [draft] = await db.select().from(crmDrafts).where(eq(crmDrafts.id, firstDraftId));
    assert.equal(draft!.toEmail, RAHUL);
    assert.deepEqual(draft!.ccEmails, [PRIYA]);
    assert.equal(draft!.autoSendAt, null);
  });

  await check("sending it continues Priya's Gmail thread from the same mailbox, To Rahul, Cc Priya", async () => {
    await send(firstDraftId);
    const sent = sends.at(-1)!;
    assert.equal(sent.accountRef, MAILBOX);
    assert.equal(sent.providerThreadId, THREAD);
    assert.equal(sent.recipientEmail, RAHUL);
    assert.deepEqual(sent.ccEmails, [PRIYA]);
    assert.equal(sent.inReplyTo, PRIYA_MESSAGE_ID);
    assert.ok(sent.references?.includes(PRIYA_MESSAGE_ID));
    assert.match(sent.subject ?? "", /^Re: /);
  });

  let followUpId = "";
  await check("the follow-ups chase Rahul with Priya still in Cc, and wait for a person", async () => {
    const step = await stepRunAt(recordId, 2);
    assert.equal(step.step.name, "Bump");
    await db.update(crmSequenceStepRuns).set({ dueAt: new Date(Date.now() - 1_000) }).where(eq(crmSequenceStepRuns.id, step.stepRun.id));
    await generateDraftForStep(step.stepRun.id, { complete: draftCompletion });
    const [draft] = await db.select().from(crmDrafts).where(eq(crmDrafts.sequenceStepRunId, step.stepRun.id));
    assert.equal(draft!.toEmail, RAHUL);
    assert.deepEqual(draft!.ccEmails, [PRIYA]);
    assert.equal(draft!.autoSendAt, null, "no automatic sending");
    followUpId = draft!.id;
    await send(followUpId);
    assert.equal(sends.at(-1)!.recipientEmail, RAHUL);
    assert.deepEqual(sends.at(-1)!.ccEmails, [PRIYA]);
    assert.equal(sends.at(-1)!.providerThreadId, THREAD);
  });

  await check("a second thread hand-off on the same record is refused (use a campaign)", async () => {
    const other = await createManualReferral(recordId, { name: "Third Person", email: `third-${token}@rb.test` }, "e2e");
    const started = await startReferral(other.id, { channels: { email: "thread" } }, "Pulkit");
    assert.equal(started.results.email?.outcome, "failed");
    assert.match(started.results.email?.message ?? "", /already with another referred contact/);
  });

  await check("Rahul's reply on the thread lands on Priya's record and stops Rahul's own outreach", async () => {
    const before = await record(recordId);
    const result = await ingestGmailReply(MAILBOX, {
      gmailMessageId: `rahul-reply-${token}`, threadId: THREAD, fromEmail: RAHUL, fromName: "Rahul Mehta",
      toEmail: MAILBOX, to: [{ email: MAILBOX, name: null }], cc: [{ email: PRIYA, name: null }], replyTo: [], ccEmails: [PRIYA],
      subject: "Re: Ads for Durex", bodyText: "Sure, send the video.", messageId: `<rahul-${token}@rb.test>`, inReplyTo: null, internalDate: new Date(),
    } as never, createStepLogger());
    assert.equal(result.leadId, recordId);
    const after = await record(recordId);
    assert.notEqual(after.latestInboundMessageId, before.latestInboundMessageId);
    const [message] = await db.select().from(crmConversationMessages).where(eq(crmConversationMessages.id, after.latestInboundMessageId!));
    assert.equal(message!.bodyText, "Sure, send the video.");
    const rahulLeads = await db.select().from(linkedinLeads).where(eq(linkedinLeads.campaignId, linkedinCampaign!.id));
    assert.equal(rahulLeads.length, 1);
    assert.equal(rahulLeads[0]!.status, "REPLIED", "Rahul's LinkedIn outreach stopped");
  });

  await check("an anonymous referral cannot continue the thread", async () => {
    const started = await startReferral(anitaReferral.id, { channels: { email: "thread" } }, "Pulkit");
    assert.equal(started.results.email?.outcome, "failed");
    assert.match(started.results.email?.message ?? "", /asked not to be named/);
  });

  await check("by campaign, a referral sends from the referrer's mailbox, not the round robin's", async () => {
    const [campaign] = await db.insert(outreachCampaigns).values({
      organizationId: orgId, name: "Referral", status: "active", priority: "urgent",
      sequence: [{ stepNumber: 1, subject: "Hi {{firstName}}", body: "Hello", waitDays: 0 }], mailboxIds: null,
    }).returning();
    const anon = await createManualReferral(recordId, { name: "Vik Rao", email: `vik-${token}@rb.test`, anonymous: true }, "e2e");
    const started = await startReferral(anon.id, { channels: { email: campaign!.id } }, "Pulkit");
    assert.equal(started.results.email?.outcome, "enrolled", started.results.email?.message ?? "");
    assert.match(started.results.email?.message ?? "", new RegExp(`sends from ${MAILBOX}`));
    const [lead] = await db.select().from(outreachLeads).where(eq(outreachLeads.campaignId, campaign!.id));
    const [mailbox] = await db.select().from(mailboxes).where(eq(mailboxes.emailAddress, MAILBOX));
    assert.equal(lead!.mailboxId, mailbox!.id);
    assert.equal(lead!.sequenceStatus, "pending");
    await buildMailboxQueues({ organizationIds: [orgId] });
    const [queued] = await db.select().from(outreachMailboxQueue).where(eq(outreachMailboxQueue.leadId, lead!.id));
    assert.equal(queued?.mailboxId, mailbox!.id, "queued on the referrer's mailbox although the round robin starts with the other one");
  });
}

const [org] = await db.insert(organizations).values({ name: `Referral thread e2e ${token}`, slug: `referral-thread-e2e-${token}` }).returning();
assert(org);
await runInOrganization(org.id, async () => {
  const [provider] = await db.insert(gridProviders).values({ organizationId: org.id, key: "platform-google", name: "google", enabled: true }).returning();
  await db.insert(gridProviderCredentials).values({ providerId: provider!.id, encryptedPayload: encryptIntegrationCredentials({ serviceAccountJson: "{}", adminEmail: "admin@e2e.test" }) });
  // The other mailbox first, so the round robin would pick it: the pin must win.
  await db.insert(mailboxes).values({ organizationId: org.id, emailAddress: OTHER_MAILBOX, status: "connected", dailySendLimit: 30, workingHours: ALWAYS as never });
  await db.insert(mailboxes).values({ organizationId: org.id, emailAddress: MAILBOX, status: "connected", dailySendLimit: 30, workingHours: ALWAYS as never });
  await main(org.id);
}).then(() => {
  console.log(`\n${passed} checks passed. Fake AI, Gmail and Unipile only: nothing left this machine.`);
  process.exit(0);
}, (error) => {
  console.error(error);
  process.exit(1);
});
