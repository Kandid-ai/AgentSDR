import "server-only";

/**
 * A person moves a lead to a stage after a meeting — through the meeting's
 * answer (meetingAnswer.ts) or by applying the AI notes of its recording
 * (src/lib/meetings/notes.ts). One path for both: another pipeline is a
 * pipeline move, a lead with a reply changes stage with its follow-ups, and a
 * lead met only through meetings or calls (no reply to continue from) gets
 * the stage set (stageSet.ts). Each opens its own transaction.
 */
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import type { CrmCategoryKey } from "@/lib/crm/schema";
import { changeRecordStage, moveRecordToPipeline } from "@/lib/crm/operations";
import { lockCrmRecord } from "@/lib/crm/records";
import { CrmNotFoundError, withCrmTransaction } from "@/lib/crm/repository";
import { crmPipelines, crmRecords, crmSubcategories } from "@/lib/crm/schema";
import { setStageWithoutReplyInTransaction } from "@/lib/crm/stageSet";
import { inOrg } from "@/lib/tenancy/scope";

export type PersonStageTarget = { id: string; pipelineId: string; categoryKey: string };

export async function moveRecordToStageAsPerson(
  recordId: string,
  target: PersonStageTarget,
  input: { note: string; actorRef: string; via: string; interruptReason: string },
): Promise<void> {
  const [record] = await db.select().from(crmRecords).where(and(inOrg(crmRecords), eq(crmRecords.id, recordId))).limit(1);
  if (!record) throw new CrmNotFoundError("CRM record", recordId);
  if (record.subcategoryId === target.id) return;
  if (target.pipelineId !== record.pipelineId) {
    await moveRecordToPipeline({ recordId, targetSubcategoryId: target.id, expectedContextVersion: record.contextVersion, note: input.note, actorRef: input.actorRef });
    return;
  }
  if (record.latestInboundMessageId) {
    await changeRecordStage({
      recordId,
      categoryKey: target.categoryKey as CrmCategoryKey,
      subcategoryId: target.id,
      expectedContextVersion: record.contextVersion,
      next: "follow_up",
      note: input.note,
      actorRef: input.actorRef,
    });
    return;
  }
  await withCrmTransaction(async (tx) => {
    const locked = await lockCrmRecord(tx, recordId);
    await setStageWithoutReplyInTransaction(tx, locked, {
      categoryKey: target.categoryKey as CrmCategoryKey,
      subcategoryId: target.id,
      doNotContact: false,
      source: "human",
      actorType: "authenticated_operator",
      actorRef: input.actorRef,
      reason: input.note,
      doNotContactReason: "",
      eventMeta: { via: input.via },
      interruptReason: input.interruptReason,
      workflowReason: input.note,
    });
  });
}

export type StageByKey = PersonStageTarget & { name: string; pipelineName: string; pipelinePosition: number };

/**
 * The organization's active stage with this key: in the record's own pipeline
 * when it has one, else the first pipeline (by position) that does. Keys are
 * per pipeline, so "demo_done" finds Onboarding's from a Pre-demo lead.
 */
export async function findStageByKey(key: string, preferPipelineId: string | null): Promise<StageByKey | null> {
  const rows = await db
    .select({
      id: crmSubcategories.id,
      name: crmSubcategories.name,
      pipelineId: crmSubcategories.pipelineId,
      categoryKey: crmSubcategories.categoryKey,
      pipelineName: crmPipelines.name,
      pipelinePosition: crmPipelines.position,
    })
    .from(crmSubcategories)
    .innerJoin(crmPipelines, eq(crmPipelines.id, crmSubcategories.pipelineId))
    .where(and(inOrg(crmPipelines), eq(crmSubcategories.key, key), eq(crmSubcategories.active, true), eq(crmPipelines.active, true)));
  if (!rows.length) return null;
  return rows.find((row) => row.pipelineId === preferPipelineId) ?? [...rows].sort((a, b) => a.pipelinePosition - b.pipelinePosition)[0];
}

/**
 * The stage after the record's current one in its own pipeline: the active
 * stage with the lowest rank above it. Only for a pipeline that is not the
 * default one (Pre-demo has its own answers); null when there is none.
 */
export async function findNextStage(record: { pipelineId: string; subcategoryId: string | null }): Promise<StageByKey | null> {
  if (!record.subcategoryId) return null;
  const rows = await db
    .select({
      id: crmSubcategories.id,
      name: crmSubcategories.name,
      pipelineId: crmSubcategories.pipelineId,
      categoryKey: crmSubcategories.categoryKey,
      stageRank: crmSubcategories.stageRank,
      active: crmSubcategories.active,
      pipelineName: crmPipelines.name,
      pipelinePosition: crmPipelines.position,
      pipelineIsDefault: crmPipelines.isDefault,
    })
    .from(crmSubcategories)
    .innerJoin(crmPipelines, eq(crmPipelines.id, crmSubcategories.pipelineId))
    .where(and(inOrg(crmPipelines), eq(crmSubcategories.pipelineId, record.pipelineId)));
  const current = rows.find((row) => row.id === record.subcategoryId);
  if (!current || current.pipelineIsDefault || current.stageRank === null) return null;
  const next = rows
    .filter((row) => row.active && row.stageRank !== null && row.stageRank > current.stageRank!)
    .sort((a, b) => a.stageRank! - b.stageRank!)[0];
  return next
    ? { id: next.id, name: next.name, pipelineId: next.pipelineId, categoryKey: next.categoryKey, pipelineName: next.pipelineName, pipelinePosition: next.pipelinePosition }
    : null;
}

/** The position of a pipeline (0 when unknown), for "is this a step back?". */
export async function pipelinePositionOf(pipelineId: string): Promise<number> {
  const [row] = await db.select({ position: crmPipelines.position }).from(crmPipelines)
    .where(and(inOrg(crmPipelines), eq(crmPipelines.id, pipelineId))).limit(1);
  return row?.position ?? 0;
}
