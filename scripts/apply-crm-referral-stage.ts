/**
 * The "Referred Contact" stage and its sequence (30 Nov 2026): what a
 * referral's "Continue the thread" moves the referrer's record to
 * (src/lib/crm/referrals.ts). Its reply step is the first email to the
 * person the lead pointed us to — on the lead's own thread, from the same
 * mailbox, To that person with the lead in Cc (referralHandoff.ts) — and its
 * follow-ups keep chasing that person, the lead still in Cc
 * (draftRecipients.ts). Nothing sends on its own: the immediate reply and the
 * follow-ups all wait in Action required (the user's choice, 30 Nov 2026).
 *
 * "Connected to Different POC" stays what it is: chasing the lead for the
 * contact's details when they only gave a name.
 *
 * Run: bun run --conditions=react-server scripts/apply-crm-referral-stage.ts --org <id> [--apply]
 * Without --apply it only prints the plan. Safe to re-run: the stage and
 * sequence are created only when missing, steps republished only when they
 * differ, and both automatic-send switches are kept off.
 */
import { and, eq } from "drizzle-orm";
import { db } from "../src/lib/db";
import { createSubcategory } from "../src/lib/crm/categories";
import { crmPipelines, crmSequenceSteps, crmSequences, crmSubcategories, crmSubcategorySequenceAssignments } from "../src/lib/crm/schema";
import { assignSubcategorySequence, createSequence, publishSequence, updateSequence, type SequenceStepInput } from "../src/lib/crm/sequences";
import { REFERRED_CONTACT_STAGE_KEY } from "../src/lib/crm/referralTypes";
import { inOrg, runInOrganization } from "../src/lib/tenancy/scope";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const orgFlag = args.indexOf("--org");
const organizationId = orgFlag >= 0 ? args[orgFlag + 1] : undefined;
if (!organizationId) {
  console.error("Usage: --org <organization id> [--apply]");
  process.exit(1);
}

const DAY = 24 * 60;
const NAME = "Referred Contact";

const STAGE = {
  categoryKey: "other",
  name: NAME,
  description: "We are writing to the person a lead pointed us to, on the lead's own email thread.",
  classificationGuidance: "Only while the person the lead referred us to has not given an answer yet: the record moves here when we start writing to them. When they (or the lead) reply with an answer, use the stage that answer fits (Interested, Not Required Right Now, and so on).",
};

const STEPS = [
  {
    name: "Introduction",
    delayMinutes: 0,
    aiInstructions: [
      "This email goes to the person the lead referred us to, on the lead's own thread, with the lead in Cc (the note on this stage names both).",
      "If that person has already written back in this thread, answer what they said instead of introducing us again.",
      "Otherwise open with one short line thanking the lead by first name. Then write to the new contact: who we are in one sentence, why the lead thought of them, one concrete outcome from Knowledge, and one small ask (a 15-minute call, or the 2-minute before/after video).",
      "4 to 6 short sentences. Do not repeat back what the lead wrote.",
    ].join(" "),
  },
  {
    name: "Bump",
    delayMinutes: 2 * DAY,
    aiInstructions: "Follow up with the person the lead referred us to (they are the recipient; the lead stays in Cc). One or two lines: remind them the lead suggested we talk, and repeat the small ask. Do not pitch again.",
  },
  {
    name: "Proof",
    delayMinutes: 3 * DAY,
    aiInstructions: "Share one specific result from a case study in Knowledge that fits their brand, in one or two sentences, then ask whether it is worth 15 minutes.",
  },
  {
    name: "Last note",
    delayMinutes: 4 * DAY,
    aiInstructions: "Last note to the person the lead referred us to: if someone else on their team owns ads or landing pages, ask who; if the timing is off, say we will leave it there. One or two lines.",
  },
];

function sameSteps(current: Array<{ name: string; delayMinutes: number; aiInstructions: string | null }>) {
  return current.length === STEPS.length && current.every((step, index) => (
    step.name === STEPS[index]!.name && step.delayMinutes === STEPS[index]!.delayMinutes && step.aiInstructions === STEPS[index]!.aiInstructions
  ));
}

async function run() {
  const [pipeline] = await db.select({ id: crmPipelines.id }).from(crmPipelines)
    .where(and(inOrg(crmPipelines), eq(crmPipelines.isDefault, true))).limit(1);
  if (!pipeline) throw new Error("No default pipeline");
  const stages = await db.select().from(crmSubcategories).where(eq(crmSubcategories.pipelineId, pipeline.id));

  let stage = stages.find((row) => row.key === REFERRED_CONTACT_STAGE_KEY);
  if (stage) {
    console.log(`= stage "${stage.name}" exists`);
  } else {
    console.log(`+ stage "${NAME}" (${STAGE.categoryKey})`);
    if (apply) {
      const poc = stages.find((row) => row.key === "connected_to_different_poc");
      stage = await createSubcategory({ pipelineId: pipeline.id, ...STAGE, sortOrder: (poc?.sortOrder ?? 0) + 1 });
      if (stage.key !== REFERRED_CONTACT_STAGE_KEY) throw new Error(`Stage key came out as ${stage.key}, expected ${REFERRED_CONTACT_STAGE_KEY}`);
    }
  }

  let [sequence] = await db.select().from(crmSequences).where(and(inOrg(crmSequences), eq(crmSequences.name, NAME))).limit(1);
  if (!sequence) {
    console.log(`+ sequence "${NAME}"`);
    if (!apply) {
      for (const step of STEPS) console.log(`    ${step.name} (+${step.delayMinutes / DAY}d)`);
      console.log(`~ stage "${NAME}" → sequence "${NAME}"; nothing sends automatically`);
      return;
    }
    const created = await createSequence({ name: NAME, description: "The person a lead referred us to, on the lead's own thread. A person sends every step.", steps: [] });
    [sequence] = await db.select().from(crmSequences).where(and(inOrg(crmSequences), eq(crmSequences.id, created.id))).limit(1);
  }
  const published = sequence!.latestPublishedVersionId
    ? await db.select().from(crmSequenceSteps).where(eq(crmSequenceSteps.sequenceVersionId, sequence!.latestPublishedVersionId)).orderBy(crmSequenceSteps.position)
    : [];
  if (sameSteps(published)) {
    console.log(`= "${NAME}": steps already published`);
  } else {
    console.log(`~ "${NAME}": publish ${STEPS.length} steps (was ${published.length})`);
    for (const step of STEPS) console.log(`    ${step.name} (+${step.delayMinutes / DAY}d)`);
    if (apply) {
      const steps: SequenceStepInput[] = STEPS.map((step) => ({
        name: step.name,
        delayMinutes: step.delayMinutes,
        subjectTemplate: null,
        bodyTemplate: null,
        aiInstructions: step.aiInstructions,
        knowledgeTags: [],
        timing: "after_previous",
        channel: "same",
      }));
      await updateSequence(sequence!.id, { steps });
      await publishSequence(sequence!.id);
    }
  }
  if (sequence!.autoSendReply || sequence!.autoSendFollowUps || sequence!.thenSequenceId) {
    console.log(`~ "${NAME}": a person sends every step (automatic sending off, no then-sequence)`);
    if (apply) await updateSequence(sequence!.id, { autoSendReply: false, autoSendFollowUps: false, thenSequenceId: null });
  }
  if (stage) {
    const [assigned] = await db.select().from(crmSubcategorySequenceAssignments)
      .where(eq(crmSubcategorySequenceAssignments.subcategoryId, stage.id)).limit(1);
    if (assigned?.sequenceId === sequence!.id) {
      console.log(`= stage "${NAME}" → sequence "${NAME}"`);
    } else {
      console.log(`~ stage "${NAME}" → sequence "${NAME}"`);
      if (apply) await assignSubcategorySequence(stage.id, { sequenceId: sequence!.id });
    }
  }
}

console.log(apply ? "APPLY" : "DRY RUN (add --apply to write)");
await runInOrganization(organizationId, run);
process.exit(0);
