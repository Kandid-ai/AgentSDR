/**
 * End-to-end check that a mailbox protects its reputation on its own:
 *
 *   - Gmail sending limit: a mailbox Gmail refuses for being over its sending
 *     limit rests until the limit lifts; the lead keeps its place and the
 *     refusal does not count as one of its attempts.
 *
 *   DATABASE_URL=postgres://postgres@127.0.0.1:55432/agentsdr_e2e DATABASE_SSL=disable \
 *     bun run --conditions=react-server scripts/e2e/mailbox-health.ts
 *
 * Runs the real scheduler against a disposable database with the live schema
 * (bun run db:setup). Gmail is a fake: nothing is sent anywhere. It creates
 * its own organization and refuses to run unless DATABASE_URL points at
 * localhost.
 */
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";

if (!/@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? "")) {
  console.error("Refusing to run: DATABASE_URL must point at a local, disposable database.");
  process.exit(1);
}
process.env.PAUSE_EMAIL_OUTBOUND = "false";

const { db } = await import("@/lib/db");
const { organizations } = await import("@/lib/auth/schema");
const { people } = await import("@/lib/leads/schema");
const { mailboxes, outreachCampaigns, outreachLeads, outreachMailboxQueue, outreachEmails } = await import("@/lib/outreach/schema");
const { runSchedulerTick } = await import("@/lib/outreach/scheduler");
const { EmailSendError } = await import("@/lib/outreach/sendErrors");
const { runInOrganization, currentOrganizationId } = await import("@/lib/tenancy/scope");
type SendEmail = typeof import("@/lib/outreach/gmail").sendEmail;

const token = crypto.randomUUID().slice(0, 8);
const ALWAYS = {
  timezone: "UTC",
  days: Object.fromEntries(["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"].map((day) => [day, { enabled: true, from: "00:00", to: "23:59" }])),
};
const SEQUENCE = [{ stepNumber: 1, subject: "Hello {{firstName}}", body: "First email for {{firstName}}", waitDays: 0 }];

let passed = 0;
async function check(name: string, fn: () => Promise<void>) {
  await fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

/** Gmail's own refusal, as the googleapis client raises it. */
function gmailRefusal(status: number, message: string) {
  return new EmailSendError("send", Object.assign(new Error(message), { response: { status } }));
}

async function mailboxWithQueuedLead(label: string) {
  const orgId = currentOrganizationId();
  const [mailbox] = await db.insert(mailboxes).values({
    organizationId: orgId, emailAddress: `${label}-${token}@send.test`, status: "connected", dailySendLimit: 30, workingHours: ALWAYS as never,
  }).returning();
  const [campaign] = await db.insert(outreachCampaigns).values({ organizationId: orgId, name: `${label} ${token}`, status: "active", sequence: SEQUENCE }).returning();
  const [person] = await db.insert(people).values({
    organizationId: orgId, email: `${label}-${crypto.randomUUID().slice(0, 6)}@lead.test`, firstName: label, fullName: label, source: "mailbox-health-e2e",
  }).returning();
  const [lead] = await db.insert(outreachLeads).values({ personId: person!.id, campaignId: campaign!.id, sequenceStatus: "pending" }).returning();
  await db.insert(outreachMailboxQueue).values({ mailboxId: mailbox!.id, leadId: lead!.id, position: 0 });
  return { mailbox: mailbox!, lead: lead! };
}

async function quotaScenario() {
  await check("a sending limit rests the mailbox until Gmail's time; the lead keeps its place and its attempts", async () => {
    const { mailbox, lead } = await mailboxWithQueuedLead("quota");
    const retryAt = new Date(Date.now() + 6 * 3600_000);
    let calls = 0;
    const refuse: SendEmail = async () => {
      calls += 1;
      throw gmailRefusal(429, `User-rate limit exceeded.  Retry after ${retryAt.toISOString()}`);
    };
    const first = await runSchedulerTick({ send: refuse, now: new Date() });
    assert.equal(calls, 1, JSON.stringify(first));

    const [after] = await db.select().from(mailboxes).where(eq(mailboxes.id, mailbox.id));
    assert.equal(after!.nextEmailTime?.toISOString(), retryAt.toISOString());
    assert.match(after!.lastError ?? "", /sending limit/i);
    assert.equal(after!.status, "connected");

    const queued = await db.select().from(outreachMailboxQueue).where(eq(outreachMailboxQueue.leadId, lead.id));
    assert.equal(queued.length, 1, "the lead is still queued");
    const [email] = await db.select().from(outreachEmails).where(eq(outreachEmails.leadId, lead.id));
    assert.equal(email!.attempts, 0, "the refusal is not one of the lead's attempts");
    const [leadAfter] = await db.select().from(outreachLeads).where(eq(outreachLeads.id, lead.id));
    assert.equal(leadAfter!.sequenceStatus, "pending");

    // Resting: the next tick does not knock on the limit again.
    await runSchedulerTick({ send: refuse, now: new Date() });
    assert.equal(calls, 1);
  });
}

const [org] = await db.insert(organizations).values({ name: `Mailbox health e2e ${token}`, slug: `mailbox-health-e2e-${token}` }).returning();
await runInOrganization(org!.id, async () => {
  await quotaScenario();
});
console.log(`\n${passed} checks passed.`);
process.exit(0);
