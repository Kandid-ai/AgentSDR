import { and, eq, inArray, ne } from "drizzle-orm";
import { afterStageWrittenInTransaction } from "./operations";
import { setPersonDoNotContactInTransaction } from "./policies";
import { resolveStageSubcategoryId, setRecordClassificationInTransaction, transitionWorkflowInTransaction, type CrmRecord } from "./records";
import type { CrmTransaction } from "./repository";
import { crmDrafts, type CrmCategoryKey } from "./schema";
import { interruptActiveSequenceRunInTransaction } from "./sequences";

/**
 * Sets the record's stage and leaves it idle — for a record with no reply to
 * continue from (a call-only record, src/lib/calls/leadStage.ts; a
 * meeting-only one, src/lib/meetings/). setRecordClassification is the one
 * CRM write that needs no inbound message (moveRecordStage and
 * applyHumanClassification both require one), and it always leaves the
 * record action_required; nothing here puts work on anyone's desk, so it goes
 * back to idle. The stage's hand-off still follows
 * (afterStageWrittenInTransaction). A "Do Not Contact" stage also sets the
 * person's global policy.
 */
export async function setStageWithoutReplyInTransaction(
  tx: CrmTransaction,
  record: CrmRecord,
  input: {
    categoryKey: CrmCategoryKey;
    subcategoryId: string | null;
    doNotContact: boolean;
    source: "human" | "integration";
    actorType: "integration" | "authenticated_operator" | "human";
    actorRef?: string | null;
    reason: string;
    doNotContactReason: string;
    eventMeta: Record<string, unknown>;
    /** Why the old stage's sequence ended (crm_sequence_runs). */
    interruptReason: string;
    /** The workflow event's reason, e.g. "Stage set from Calling". */
    workflowReason: string;
  },
): Promise<void> {
  // Only a category given: its fallback sub-stage ("Interested › Other").
  input = { ...input, subcategoryId: await resolveStageSubcategoryId(tx, { ...input, pipelineId: record.pipelineId }) };
  const changed = record.categoryKey !== input.categoryKey || record.subcategoryId !== input.subcategoryId;
  const updated = await setRecordClassificationInTransaction(tx, {
    recordId: record.id,
    categoryKey: input.categoryKey,
    subcategoryId: input.subcategoryId,
    source: input.source,
    actorType: input.actorType,
    actorRef: input.actorRef,
    expectedContextVersion: record.contextVersion,
    reason: input.reason,
    eventMeta: input.eventMeta,
  });
  // A stage that hands off moves the record to another pipeline, and that
  // move already ended this stage's work and restarted the target stage's
  // (see operations.ts afterStageWrittenInTransaction); it is not undone here.
  const handedOff = await afterStageWrittenInTransaction(tx, {
    record: updated,
    previousSubcategoryId: record.subcategoryId,
    actorType: input.actorType,
    actorRef: input.actorRef,
  });

  // The context moved on, so open drafts were written for a brief that no
  // longer applies (as operations.ts restartRecordWork does); a changed stage
  // also ends the old stage's sequence. Nothing new is started.
  if (!handedOff) {
    await tx.update(crmDrafts).set({ status: "stale", updatedAt: new Date() }).where(and(
      eq(crmDrafts.crmRecordId, updated.id),
      inArray(crmDrafts.status, ["generating", "awaiting_review", "failed"]),
      ne(crmDrafts.expectedContextVersion, updated.contextVersion),
    ));
    if (changed) {
      await interruptActiveSequenceRunInTransaction(tx, {
        recordId: updated.id,
        reason: input.interruptReason,
        contextVersion: updated.contextVersion,
      });
    }
  }

  if (input.doNotContact) {
    await setPersonDoNotContactInTransaction(tx, {
      personId: updated.personId,
      reason: input.doNotContactReason,
      source: input.source,
      actorType: input.actorType,
      actorRef: input.actorRef,
    });
  }

  // Follow-ups the hand-off's move scheduled keep the record waiting on them.
  if (handedOff?.record.workflowState === "waiting") return;
  await transitionWorkflowInTransaction(tx, {
    recordId: updated.id,
    to: "idle",
    actorType: input.actorType,
    actorRef: input.actorRef,
    reason: input.workflowReason,
  });
}
