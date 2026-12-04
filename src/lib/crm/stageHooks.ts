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
 * It runs inside the caller's transaction, after the record row already
 * holds the new stage (and, for a pipeline move, the new pipeline and owner).
 * It is called only when the stage actually changed.
 */
import type { CrmTransaction } from "./repository";
import { applyStageTasksInTransaction } from "./tasks";

export type RecordStageEnteredInput = {
  recordId: string;
  /** The stage the record left (may belong to another pipeline after a move). */
  previousSubcategoryId: string | null;
  /** The stage it is in now. */
  subcategoryId: string | null;
  actorRef?: string | null;
};

export async function onRecordStageEnteredInTransaction(
  tx: CrmTransaction,
  input: RecordStageEnteredInput,
): Promise<void> {
  if (input.previousSubcategoryId === input.subcategoryId) return;
  await applyStageTasksInTransaction(tx, input.recordId);
}
