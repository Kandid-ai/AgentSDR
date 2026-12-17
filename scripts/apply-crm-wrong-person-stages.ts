/**
 * The "wrong person" stages, split by what the person will do about it
 * (src/lib/crm/wrongPersonStages.ts), for an existing organization:
 *
 * - adds "Will Share Contact" (key will_share_contact, Other) to every pipeline
 *   that has Did Not Connect, with its follow-ups: the reply, a reminder two
 *   days later, a last one three days after that (follow-ups send on their own,
 *   the reply waits for a person, like the other Other stages), then the lead
 *   comes back to Action required after the stage's quiet days;
 * - renames "Did Not Connect to Different POC" to "Can't Help" (key unchanged)
 *   and rewrites its guidance, and Connected to Different POC's, so the
 *   classifier tells "I'll send it" from "no idea" from "talk to X";
 * - cuts Can't Help's sequence to one message (CANT_HELP_SEQUENCE): ask once,
 *   or only thank someone who already said they don't know.
 *
 * Run with:
 *   bun run --conditions=react-server scripts/apply-crm-wrong-person-stages.ts --org <organizationId> [--apply]
 *
 * Default is a DRY RUN. Re-runnable: the stage is found by key, the sequence by
 * the marker in its description; nothing is created twice.
 */
import { and, asc, eq, like } from "drizzle-orm";
import { db } from "../src/lib/db";
import { NO_REPLY_NEXT_STEP_DAYS } from "../src/lib/crm/actionGroups";
import { crmPipelines, crmSequenceSteps, crmSequences, crmSubcategories, crmSubcategorySequenceAssignments } from "../src/lib/crm/schema";
import { assignSubcategorySequence, createSequence, publishSequence, updateSequence } from "../src/lib/crm/sequences";
import {
  CANT_HELP_GUIDANCE,
  CANT_HELP_SEQUENCE,
  CONNECTED_TO_DIFFERENT_POC_GUIDANCE,
  WILL_SHARE_CONTACT_GUIDANCE,
  WILL_SHARE_CONTACT_SEQUENCE,
  WILL_SHARE_CONTACT_SEQUENCE_MARKER,
} from "../src/lib/crm/wrongPersonStages";
import { WILL_SHARE_CONTACT_KEY } from "../src/lib/crm/referralRules";
import { inOrg, runInOrganization } from "../src/lib/tenancy/scope";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const orgIndex = args.indexOf("--org");
const organizationId = orgIndex >= 0 ? args[orgIndex + 1] : undefined;
if (!organizationId) {
  console.error("Usage: --org <organizationId> [--apply]");
  process.exit(1);
}

const CANT_HELP = {
  name: "Can't Help",
  description: "Not the right person, and they have not given or offered a contact: they don't know who it is, or can't or won't share.",
};
const WILL_SHARE = {
  name: "Will Share Contact",
  description: "Not the right person, but they offered or promised to send who is, and have not sent it yet.",
};

await runInOrganization(organizationId, async () => {
  console.log(apply ? "APPLY" : "DRY RUN");

  // 1. The sequence, once per organization.
  let [sequence] = await db.select({ id: crmSequences.id }).from(crmSequences)
    .where(and(inOrg(crmSequences), like(crmSequences.description, `%${WILL_SHARE_CONTACT_SEQUENCE_MARKER}%`))).limit(1);
  if (sequence) console.log(`sequence: already present (${sequence.id})`);
  else if (apply) {
    const created = await createSequence({
      name: WILL_SHARE_CONTACT_SEQUENCE.name,
      description: WILL_SHARE_CONTACT_SEQUENCE.description,
      steps: WILL_SHARE_CONTACT_SEQUENCE.steps.map((step) => ({
        name: step.name,
        delayMinutes: step.delayMinutes,
        subjectTemplate: null,
        bodyTemplate: null,
        aiInstructions: step.aiInstructions,
        knowledgeTags: [],
        timing: "after_previous",
        channel: "same",
      })),
    });
    await updateSequence(created.id, { autoSendFollowUps: true });
    await publishSequence(created.id);
    sequence = { id: created.id };
    console.log(`sequence: created and published (${created.id}); follow-ups send on their own, the reply waits for a person`);
  } else console.log(`sequence: would create "${WILL_SHARE_CONTACT_SEQUENCE.name}" (${WILL_SHARE_CONTACT_SEQUENCE.steps.length} steps)`);

  // 2. Every pipeline with the wrong-person stages.
  const cantHelpStages = await db.select({
    id: crmSubcategories.id,
    name: crmSubcategories.name,
    pipelineId: crmSubcategories.pipelineId,
    pipeline: crmPipelines.name,
  }).from(crmSubcategories)
    .innerJoin(crmPipelines, eq(crmPipelines.id, crmSubcategories.pipelineId))
    .where(and(inOrg(crmPipelines), eq(crmSubcategories.key, "did_not_connect_to_different_poc")));
  if (!cantHelpStages.length) console.log("no pipeline has did_not_connect_to_different_poc; nothing to do");

  for (const cantHelp of cantHelpStages) {
    console.log(`\n${cantHelp.pipeline}:`);

    if (apply) {
      await db.update(crmSubcategories)
        .set({ name: CANT_HELP.name, description: CANT_HELP.description, classificationGuidance: CANT_HELP_GUIDANCE, updatedAt: new Date() })
        .where(eq(crmSubcategories.id, cantHelp.id));
      await db.update(crmSubcategories)
        .set({ classificationGuidance: CONNECTED_TO_DIFFERENT_POC_GUIDANCE, updatedAt: new Date() })
        .where(and(eq(crmSubcategories.pipelineId, cantHelp.pipelineId), eq(crmSubcategories.key, "connected_to_different_poc")));
    }
    console.log(`  "${cantHelp.name}" ${apply ? "renamed" : "would be renamed"} "${CANT_HELP.name}", guidance ${apply ? "rewritten" : "would be rewritten"} (and Connected to Different POC's)`);

    let [willShare] = await db.select({ id: crmSubcategories.id }).from(crmSubcategories)
      .where(and(eq(crmSubcategories.pipelineId, cantHelp.pipelineId), eq(crmSubcategories.key, WILL_SHARE_CONTACT_KEY))).limit(1);
    if (willShare) console.log("  Will Share Contact: already present");
    else if (apply) {
      [willShare] = await db.insert(crmSubcategories).values({
        pipelineId: cantHelp.pipelineId,
        categoryKey: "other",
        key: WILL_SHARE_CONTACT_KEY,
        name: WILL_SHARE.name,
        description: WILL_SHARE.description,
        classificationGuidance: WILL_SHARE_CONTACT_GUIDANCE,
        sortOrder: 15,
        stageRank: null,
        quietAfterDays: NO_REPLY_NEXT_STEP_DAYS,
      }).returning({ id: crmSubcategories.id });
      console.log("  Will Share Contact: added");
    } else console.log("  Will Share Contact: would be added");

    // Can't Help's own sequence: one message.
    const [cantHelpSequence] = await db.select({ id: crmSequences.id, name: crmSequences.name, published: crmSequences.latestPublishedVersionId })
      .from(crmSubcategorySequenceAssignments)
      .innerJoin(crmSequences, eq(crmSequences.id, crmSubcategorySequenceAssignments.sequenceId))
      .where(eq(crmSubcategorySequenceAssignments.subcategoryId, cantHelp.id)).limit(1);
    if (cantHelpSequence) {
      const published = cantHelpSequence.published
        ? await db.select({ aiInstructions: crmSequenceSteps.aiInstructions }).from(crmSequenceSteps)
          .where(eq(crmSequenceSteps.sequenceVersionId, cantHelpSequence.published)).orderBy(asc(crmSequenceSteps.position))
        : [];
      const wanted = CANT_HELP_SEQUENCE.steps.map((step) => step.aiInstructions);
      if (published.length === wanted.length && published.every((step, index) => step.aiInstructions === wanted[index])) {
        console.log(`  "${cantHelpSequence.name}" sequence: already one message`);
      } else if (apply) {
        await updateSequence(cantHelpSequence.id, {
          name: CANT_HELP_SEQUENCE.name,
          steps: CANT_HELP_SEQUENCE.steps.map((step) => ({
            name: step.name, delayMinutes: step.delayMinutes, subjectTemplate: null, bodyTemplate: null,
            aiInstructions: step.aiInstructions, knowledgeTags: [], timing: "after_previous", channel: "same",
          })),
        });
        await publishSequence(cantHelpSequence.id);
        console.log(`  "${cantHelpSequence.name}" sequence: now "${CANT_HELP_SEQUENCE.name}", one message (was ${published.length} steps)`);
      } else console.log(`  "${cantHelpSequence.name}" sequence: would become one message (now ${published.length} steps)`);
    } else console.log("  Can't Help has no sequence; left alone");

    if (!willShare || !sequence) { console.log("  assignment: would assign the sequence"); continue; }
    const [assigned] = await db.select({ sequenceId: crmSubcategorySequenceAssignments.sequenceId }).from(crmSubcategorySequenceAssignments)
      .where(eq(crmSubcategorySequenceAssignments.subcategoryId, willShare.id)).limit(1);
    if (assigned && assigned.sequenceId !== sequence.id) console.log(`  assignment: stage has another sequence (${assigned.sequenceId}); left alone`);
    else if (assigned) console.log("  assignment: already assigned");
    else if (apply) {
      await assignSubcategorySequence(willShare.id, { sequenceId: sequence.id });
      console.log("  assignment: assigned");
    } else console.log("  assignment: would assign");
  }
});
process.exit(0);
