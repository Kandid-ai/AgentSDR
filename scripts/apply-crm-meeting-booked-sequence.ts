/**
 * Bring one organization's Meeting Booked sequence up to the template
 * (src/lib/crm/followUpTemplate.ts MEETING_BOOKED_STEPS): a confirmation with
 * the meeting's date, time and what it covers, sent on its own the moment the
 * meeting is booked, then one reminder 2 hours before it, also sent on its own.
 *
 * Run with:
 *   bun run --conditions=react-server scripts/apply-crm-meeting-booked-sequence.ts --org <organizationId> [--apply]
 *
 * - Finds the sequence assigned to the default pipeline's `meeting_booked`
 *   stage, replaces its draft steps with the template's, turns on
 *   "Send the immediate reply automatically" and "Send follow-ups
 *   automatically", and publishes the new version. Runs already under way
 *   keep the version they started with; bookings from now on get the new one.
 * - With no sequence on the stage it says so and changes nothing.
 *
 * Default is a DRY RUN: it only prints what it would do.
 */
import { and, eq } from "drizzle-orm";
import { db } from "../src/lib/db";
import { MEETING_BOOKED_STEPS } from "../src/lib/crm/followUpTemplate";
import { crmPipelines, crmSequences, crmSubcategories, crmSubcategorySequenceAssignments } from "../src/lib/crm/schema";
import { publishSequence, updateSequence } from "../src/lib/crm/sequences";
import { inOrg, runInOrganization } from "../src/lib/tenancy/scope";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const orgIndex = args.indexOf("--org");
const organizationId = orgIndex >= 0 ? args[orgIndex + 1] : undefined;
if (!organizationId) {
  console.error("Usage: --org <organizationId> [--apply]");
  process.exit(1);
}

const DESCRIPTION = "Sent on its own: confirms the booked meeting with its date, time and what it covers the moment it is booked, then reminds the person 2 hours before it. [AgentSDR follow-up template v2: meeting_booked]";

async function main(orgId: string) {
  await runInOrganization(orgId, async () => {
    const [assigned] = await db
      .select({ sequence: crmSequences, stageName: crmSubcategories.name })
      .from(crmSubcategories)
      .innerJoin(crmPipelines, eq(crmPipelines.id, crmSubcategories.pipelineId))
      .innerJoin(crmSubcategorySequenceAssignments, eq(crmSubcategorySequenceAssignments.subcategoryId, crmSubcategories.id))
      .innerJoin(crmSequences, eq(crmSequences.id, crmSubcategorySequenceAssignments.sequenceId))
      .where(and(inOrg(crmPipelines), inOrg(crmSequences), eq(crmPipelines.isDefault, true), eq(crmSubcategories.key, "meeting_booked")))
      .limit(1);
    if (!assigned) {
      console.log("The default pipeline's meeting_booked stage has no sequence; nothing to do.");
      return;
    }
    const { sequence } = assigned;
    console.log(`Sequence "${sequence.name}" (${sequence.id}) on stage "${assigned.stageName}"`);
    console.log(`  auto-send reply: ${sequence.autoSendReply} → true; auto-send follow-ups: ${sequence.autoSendFollowUps} → true`);
    for (const [index, step] of MEETING_BOOKED_STEPS.entries()) {
      const when = step.timing === "before_meeting" ? `${step.delayMinutes} min before the meeting` : "the moment it is booked";
      console.log(`  step ${index + 1}: ${step.name} (${when})`);
    }
    if (!apply) {
      console.log("Dry run: pass --apply to write.");
      return;
    }
    await updateSequence(sequence.id, {
      description: DESCRIPTION,
      autoSendReply: true,
      autoSendFollowUps: true,
      steps: MEETING_BOOKED_STEPS.map((step) => ({
        name: step.name,
        delayMinutes: step.delayMinutes,
        aiInstructions: step.aiInstructions,
        knowledgeTags: [...step.knowledgeTags],
        timing: step.timing,
        channel: step.channel,
      })),
    });
    const published = await publishSequence(sequence.id);
    console.log(`Published version ${published.publishedVersion}.`);
  });
}

main(organizationId)
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
