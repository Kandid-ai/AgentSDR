/**
 * What happens when a record enters a stage, on every path that changes it:
 * a person's move or correction, the meeting outcome, the AI's reading of a
 * reply, a stage set from Calling, an undo, and a move to another pipeline
 * (a person's, or a stage's hand-off). See operations.ts
 * afterStageWrittenInTransaction and moveRecordToPipelineInTransaction.
 *
 * Tasks (docs/crm/multi-pipeline-plan.md, "Tasks"; tasks.ts
 * applyStageTasksInTransaction): the record's open tasks that came from other
 * stages' definitions are cancelled (hand-made ones stay), and one task per
 * active definition of the new stage is created, due now + due_after_minutes,
 * assigned to the record's owner.
 *
 * Deal fields (dealFields.server.ts fillDealFieldsOnStageInTransaction): a
 * date field that fills on entering this stage gets today's date when the
 * record has none. (`stage_entered_at` itself is set by the stage write's own
 * UPDATE — records.ts stageEnteredAtOnWrite — so it is right even for a write
 * that never reaches this hook.)
 *
 * Call requested (callRequested.server.ts): after its tasks exist, the AI's
 * follow-ups stop, the number in their reply is saved and written into the
 * "Call them" task with their words, and a person is emailed.
 *
 * It runs inside the caller's transaction, after the record row already
 * holds the new stage (and, for a pipeline move, the new pipeline and owner).
 * It is called only when the stage actually changed.
 */
import { eq } from "drizzle-orm";
import { CALL_REQUESTED_STAGE_KEY } from "./callRequested";
import { onCallRequestedInTransaction } from "./callRequested.server";
import type { CrmEventActor } from "./events";
import type { CrmTransaction } from "./repository";
import { crmSubcategories } from "./schema";
import { applyStageTasksInTransaction } from "./tasks";
import { fillDealFieldsOnStageInTransaction } from "./dealFields.server";

export type RecordStageEnteredInput = {
  recordId: string;
  /** The stage the record left (may belong to another pipeline after a move). */
  previousSubcategoryId: string | null;
  /** The stage it is in now. */
  subcategoryId: string | null;
  actorRef?: string | null;
  /** Who changed the stage; a person's own move into Call requested sends no alert. */
  actorType?: CrmEventActor;
};

export async function onRecordStageEnteredInTransaction(
  tx: CrmTransaction,
  input: RecordStageEnteredInput,
): Promise<void> {
  if (input.previousSubcategoryId === input.subcategoryId) return;
  await applyStageTasksInTransaction(tx, input.recordId);
  if (!input.subcategoryId) return;
  await fillDealFieldsOnStageInTransaction(tx, {
    recordId: input.recordId,
    subcategoryId: input.subcategoryId,
    actorType: input.actorType,
    actorRef: input.actorRef,
  });
  // The record's own stage (its pipeline is in scope through the record).
  const [stage] = await tx.select({ key: crmSubcategories.key }).from(crmSubcategories)
    .where(eq(crmSubcategories.id, input.subcategoryId)).limit(1);
  if (stage?.key === CALL_REQUESTED_STAGE_KEY) {
    await onCallRequestedInTransaction(tx, { recordId: input.recordId, actorType: input.actorType, actorRef: input.actorRef });
  }
}
