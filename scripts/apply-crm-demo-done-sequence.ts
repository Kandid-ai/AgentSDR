/**
 * Give one organization's Onboarding "Demo done" stage its follow-ups: a recap
 * of the demo drafted right after it, then nudges on the next step agreed on
 * the call. Drafts are for a person to review and send (auto-send off), so
 * each one lands in Action required.
 *
 * Run with:
 *   bun run --conditions=react-server scripts/apply-crm-demo-done-sequence.ts --org <organizationId> [--apply]
 *     [--drop-stage-task] [--start <recordId,recordId>]
 * (--conditions=react-server because src/lib/tenancy/scope imports server-only.)
 *
 * - Creates and publishes "Demo done: recap and next step" (found again by the
 *   marker in its description, so a re-run creates nothing) and assigns it to
 *   the stage with key `demo_done` while that stage has no sequence (a
 *   different one is reported, never replaced).
 * - The recap reads the call through the record's recorded meetings, which
 *   every draft now gets (src/lib/crm/callHistory.ts).
 * - --drop-stage-task removes the stage's generic task definitions ("Get the
 *   app installed"): the recap and the call's own next steps replace them.
 *   Tasks already open on records stay.
 * - --start starts the sequence now for records already in Demo done (a lead
 *   that entered it before the sequence existed). Leads entering later start
 *   it on their own, through the stage hand-off.
 *
 * Default is a DRY RUN: it only prints what it would do.
 */
import { and, eq, inArray, like } from "drizzle-orm";
import { db } from "../src/lib/db";
import { lockCrmRecord } from "../src/lib/crm/records";
import { withCrmTransaction } from "../src/lib/crm/repository";
import {
  crmConversationMessages,
  crmConversations,
  crmPipelines,
  crmSequenceRuns,
  crmSequences,
  crmStageTasks,
  crmSubcategories,
  crmSubcategorySequenceAssignments,
} from "../src/lib/crm/schema";
import { assignSubcategorySequence, createSequence, publishSequence, startFollowUpsInTransaction } from "../src/lib/crm/sequences";
import { deleteStageTask } from "../src/lib/crm/tasks";
import { inOrg, runInOrganization } from "../src/lib/tenancy/scope";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const dropStageTask = args.includes("--drop-stage-task");
function flag(name: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}
const organizationId = flag("--org");
const startIds = (flag("--start") ?? "").split(",").map((id) => id.trim()).filter(Boolean);
if (!organizationId) {
  console.error("Usage: --org <organizationId> [--apply] [--drop-stage-task] [--start <recordId,…>]");
  process.exit(1);
}

const MARKER = "[AgentSDR demo done v1]";
const DAY = 24 * 60;
const step = (name: string, delayMinutes: number, aiInstructions: string) => ({
  name, delayMinutes, subjectTemplate: null, bodyTemplate: null, aiInstructions, knowledgeTags: [], timing: "after_previous", channel: "same",
});

const SEQUENCE = {
  name: "Meeting done: recap and next step",
  description: `A recap of the meeting drafted right after it, then nudges on the next step agreed on the call, for a person to review and send. ${MARKER}`,
  steps: [
    step("Reply", 0, "Answer what they wrote, using the thread and the recorded meeting summary in recentConversation. Keep it short and move toward the next step agreed on the call."),
    // Follow-ups need a positive delay; one minute is "right after".
    step("Recap of the call", 1, [
      "This goes out right after our call with them; the recorded meeting summary in recentConversation is what was said.",
      "Thank them for their time in one line (if a colleague named in the summary held the call, mention them naturally).",
      "Recap in three to five short bullet points what matters to them and what we agreed, including any price or offer exactly as stated on the call.",
      "Then the next steps agreed: what we will do, and clearly what we need from them; ask for it directly.",
      "Never add offers, prices, dates or promises the call summary does not show. If there is no call summary, write a short thank-you and ask what they need from us to take the next step.",
    ].join(" ")),
    step("Nudge on their next step", 2 * DAY, "Follow up on the one thing we are waiting for from them, as agreed on the call (for example something they promised to send, or a decision). One or two lines, friendly; make it easy for them. If we owed something, do not claim it is done unless the conversation shows it."),
    step("Relevant result", 3 * DAY, "Share one short, relevant result or case study from Knowledge close to their business, as written there and nothing more, then ask again for the next step agreed on the call. Two or three lines."),
    step("Still a priority?", 4 * DAY, "Ask lightly whether this is still a priority for them now, or whether to check back later. Make clear either answer is fine. One or two lines."),
  ],
};

await runInOrganization(organizationId, async () => {
  const [stage] = await db.select({ id: crmSubcategories.id, name: crmSubcategories.name, pipeline: crmPipelines.name })
    .from(crmSubcategories)
    .innerJoin(crmPipelines, eq(crmPipelines.id, crmSubcategories.pipelineId))
    .where(and(inOrg(crmPipelines), eq(crmSubcategories.key, "demo_done"), eq(crmSubcategories.active, true)))
    .limit(1);
  if (!stage) throw new Error("No active stage with key demo_done (run scripts/apply-crm-pipeline-template.ts first)");
  console.log(`${apply ? "APPLY" : "DRY RUN"}: ${stage.pipeline} / ${stage.name} (${stage.id})`);

  // 1. The sequence.
  let [sequence] = await db.select({ id: crmSequences.id, latest: crmSequences.latestPublishedVersionId }).from(crmSequences)
    .where(and(inOrg(crmSequences), like(crmSequences.description, `%${MARKER}%`))).limit(1);
  if (sequence) console.log(`  sequence: already present (${sequence.id})`);
  else if (apply) {
    const created = await createSequence(SEQUENCE);
    await publishSequence(created.id);
    sequence = { id: created.id, latest: null };
    console.log(`  sequence: created and published (${created.id}), auto-send off`);
  } else console.log(`  sequence: would create "${SEQUENCE.name}" with ${SEQUENCE.steps.length} steps`);

  // 2. The assignment.
  const [assigned] = await db.select({ sequenceId: crmSubcategorySequenceAssignments.sequenceId }).from(crmSubcategorySequenceAssignments)
    .where(eq(crmSubcategorySequenceAssignments.subcategoryId, stage.id)).limit(1);
  if (assigned && assigned.sequenceId !== sequence?.id) console.log(`  assignment: stage already has another sequence (${assigned.sequenceId}); left alone`);
  else if (assigned) console.log("  assignment: already assigned");
  else if (apply && sequence) {
    await assignSubcategorySequence(stage.id, { sequenceId: sequence.id });
    console.log("  assignment: assigned to the stage");
  } else console.log("  assignment: would assign to the stage");

  // 3. The stage's generic tasks.
  const stageTasks = await db.select({ id: crmStageTasks.id, title: crmStageTasks.title }).from(crmStageTasks)
    .where(and(inOrg(crmStageTasks), eq(crmStageTasks.subcategoryId, stage.id)));
  if (!dropStageTask) console.log(`  stage tasks kept: ${stageTasks.map((task) => task.title).join("; ") || "none"}`);
  else for (const task of stageTasks) {
    if (apply) await deleteStageTask(task.id);
    console.log(`  stage task ${apply ? "removed" : "would be removed"}: ${task.title}`);
  }

  // 4. Records already in the stage, on request.
  for (const recordId of startIds) {
    if (!apply || !sequence) { console.log(`  would start for record ${recordId}`); continue; }
    const result = await withCrmTransaction(async (tx) => {
      const record = await lockCrmRecord(tx, recordId);
      if (record.subcategoryId !== stage.id) return `not in ${stage.name}; skipped`;
      if (!record.latestInboundMessageId) return "has no reply to follow up on; skipped";
      const [active] = await tx.select({ id: crmSequenceRuns.id }).from(crmSequenceRuns)
        .where(and(eq(crmSequenceRuns.crmRecordId, record.id), inArray(crmSequenceRuns.status, ["active", "paused"]))).limit(1);
      if (active) return "already has a running sequence; skipped";
      const [conversation] = await tx.select({ id: crmConversations.id }).from(crmConversationMessages)
        .innerJoin(crmConversations, eq(crmConversations.id, crmConversationMessages.conversationId))
        .where(and(eq(crmConversationMessages.id, record.latestInboundMessageId), eq(crmConversations.crmRecordId, record.id))).limit(1);
      if (!conversation) return "latest reply's conversation not found; skipped";
      const started = await startFollowUpsInTransaction(tx, {
        recordId: record.id,
        conversationId: conversation.id,
        triggerMessageId: record.latestInboundMessageId,
        expectedContextVersion: record.contextVersion,
        actorType: "authenticated_operator",
        actorRef: "Demo done follow-ups (script)",
      });
      return `started; next step due ${started.record.nextActionAt?.toISOString() ?? "never"}`;
    });
    console.log(`  record ${recordId}: ${result}`);
  }
});
process.exit(0);
