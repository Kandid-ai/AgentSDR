/**
 * Deal fields: the organization's registry (crm_record_fields) and the values
 * on its records (crm_records.custom). docs/crm/deal-fields-plan.md; the pure
 * rules are in dealFields.ts.
 *
 * Keys are generated (`x_<slug>`), never user-supplied, and a key reaches the
 * database only after matching this organization's registry — the same rule
 * as lead custom fields. Values are written as one bound jsonb parameter.
 */
import "server-only";

import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { channelRules } from "@/lib/channels/rules.server";
import { currentOrganizationId, inOrg } from "@/lib/tenancy/scope";
import { CrmConfigurationValidationError } from "./categories";
import {
  changedDealFieldValues,
  dealFieldAppliesTo,
  dealFieldKey,
  hasDealFieldValue,
  parseCreateDealField,
  parseDealFieldValue,
  parseUpdateDealField,
  todayInTimeZone,
  type DealField,
  type DealFieldValue,
  type DealFieldValues,
  type RecordFieldsResponse,
} from "./dealFields";
import { appendCrmEvent, type CrmEventActor } from "./events";
import { lockCrmRecord } from "./records";
import { CrmConflictError, CrmNotFoundError, type CrmTransaction, withCrmTransaction } from "./repository";
import { crmPipelines, crmRecordFields, crmRecords, crmSubcategories, type CrmRecordField } from "./schema";

export const RECORD_FIELDS_CHANGED_EVENT = "record.fields_changed";

type Executor = Pick<typeof db, "select">;

export function toDealField(row: CrmRecordField): DealField {
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    type: row.type,
    config: row.config ?? {},
    pipelineIds: row.pipelineIds ?? null,
    fillOnStageId: row.fillOnStageId ?? null,
    position: row.position,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** The organization's fields in order; archived ones only when asked. `pipelineId`: only those its records show. */
export async function listDealFields(
  options: { includeArchived?: boolean; pipelineId?: string } = {},
  executor: Executor = db,
): Promise<DealField[]> {
  const rows = await executor.select().from(crmRecordFields)
    .where(and(inOrg(crmRecordFields), options.includeArchived ? undefined : isNull(crmRecordFields.archivedAt)))
    .orderBy(asc(crmRecordFields.position), asc(crmRecordFields.createdAt));
  const fields = rows.map(toDealField);
  const { pipelineId } = options;
  return pipelineId ? fields.filter((field) => dealFieldAppliesTo(field, pipelineId)) : fields;
}

async function getFieldRow(executor: Executor, id: string): Promise<CrmRecordField> {
  const [row] = await executor.select().from(crmRecordFields)
    .where(and(inOrg(crmRecordFields), eq(crmRecordFields.id, id))).limit(1);
  if (!row) throw new CrmNotFoundError("Deal field", id);
  return row;
}

/** Every pipeline id is one of this organization's; the fill stage is in one of them (and among `pipelineIds` when set). */
async function assertScope(executor: Executor, pipelineIds: string[] | null, fillOnStageId: string | null) {
  if (pipelineIds) {
    const found = await executor.select({ id: crmPipelines.id }).from(crmPipelines)
      .where(and(inOrg(crmPipelines), inArray(crmPipelines.id, pipelineIds)));
    if (found.length !== pipelineIds.length) throw new CrmConfigurationValidationError("pipelineIds names a pipeline that does not exist");
  }
  if (fillOnStageId) {
    const [stage] = await executor.select({ pipelineId: crmSubcategories.pipelineId }).from(crmSubcategories)
      .innerJoin(crmPipelines, eq(crmPipelines.id, crmSubcategories.pipelineId))
      .where(and(inOrg(crmPipelines), eq(crmSubcategories.id, fillOnStageId))).limit(1);
    if (!stage) throw new CrmConfigurationValidationError("fillOnStageId names a stage that does not exist");
    if (pipelineIds && !pipelineIds.includes(stage.pipelineId)) {
      throw new CrmConfigurationValidationError("The fill stage must be in one of the field's pipelines");
    }
  }
}

async function assertNameFree(executor: Executor, name: string, exceptId?: string) {
  const rows = await executor.select({ id: crmRecordFields.id, name: crmRecordFields.name }).from(crmRecordFields)
    .where(inOrg(crmRecordFields));
  if (rows.some((row) => row.id !== exceptId && row.name.toLowerCase() === name.toLowerCase())) {
    throw new CrmConflictError(`A deal field named "${name}" already exists`);
  }
}

/** POST /api/crm/fields. The key is generated under an organization-wide advisory lock, so two adds never pick the same one. */
export async function createDealField(value: unknown): Promise<DealField> {
  const parsed = parseCreateDealField(value);
  if (!parsed.ok) throw new CrmConfigurationValidationError(parsed.error);
  const input = parsed.value;
  const organizationId = currentOrganizationId();
  return withCrmTransaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`crm_record_fields:${organizationId}`}, 0))`);
    await assertNameFree(tx, input.name);
    await assertScope(tx, input.pipelineIds, input.fillOnStageId);
    const existing = await tx.select({ key: crmRecordFields.key, position: crmRecordFields.position }).from(crmRecordFields)
      .where(inOrg(crmRecordFields));
    const key = dealFieldKey(input.name, new Set(existing.map((row) => row.key)));
    const position = existing.length ? Math.max(...existing.map((row) => row.position)) + 1 : 1;
    const [row] = await tx.insert(crmRecordFields).values({
      organizationId,
      key,
      name: input.name,
      type: input.type,
      config: input.config,
      pipelineIds: input.pipelineIds,
      fillOnStageId: input.fillOnStageId,
      position,
    }).returning();
    if (!row) throw new Error("Deal field insert did not return a row");
    return toDealField(row);
  });
}

/** PATCH /api/crm/fields/:id. The key and type never change; values on records are kept whatever changes. */
export async function updateDealField(id: string, value: unknown): Promise<DealField> {
  return withCrmTransaction(async (tx) => {
    const current = await getFieldRow(tx, id);
    const parsed = parseUpdateDealField(current.type, value);
    if (!parsed.ok) throw new CrmConfigurationValidationError(parsed.error);
    const input = parsed.value;
    if (input.name !== undefined) await assertNameFree(tx, input.name, id);
    const pipelineIds = input.pipelineIds !== undefined ? input.pipelineIds : current.pipelineIds ?? null;
    const fillOnStageId = input.fillOnStageId !== undefined ? input.fillOnStageId : current.fillOnStageId ?? null;
    if (input.pipelineIds !== undefined || input.fillOnStageId !== undefined) await assertScope(tx, pipelineIds, fillOnStageId);
    const [row] = await tx.update(crmRecordFields).set({
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.config !== undefined ? { config: input.config } : {}),
      ...(input.pipelineIds !== undefined ? { pipelineIds: input.pipelineIds } : {}),
      ...(input.fillOnStageId !== undefined ? { fillOnStageId: input.fillOnStageId } : {}),
      ...(input.position !== undefined ? { position: input.position } : {}),
      ...(input.archived !== undefined ? { archivedAt: input.archived ? current.archivedAt ?? new Date() : null } : {}),
      updatedAt: new Date(),
    }).where(and(inOrg(crmRecordFields), eq(crmRecordFields.id, id))).returning();
    if (!row) throw new CrmNotFoundError("Deal field", id);
    return toDealField(row);
  });
}

/** DELETE /api/crm/fields/:id: archives. The values stay on the records (restore brings them back). */
export function archiveDealField(id: string): Promise<DealField> {
  return updateDealField(id, { archived: true });
}

export type DealFieldActor = { actorRef?: string | null; actorType?: CrmEventActor };

/**
 * PATCH /api/crm/records/:id/fields: each key must be an active field of this
 * organization that applies to the record's pipeline, each value valid for
 * the field's type (null or "" clears it). Writes the record's whole `custom`
 * as one bound parameter and appends `record.fields_changed` with the keys
 * that changed (from → to). Not a context change: drafts do not read deal
 * fields, so context_version stays.
 */
export async function setRecordFieldValues(
  recordId: string,
  values: Record<string, unknown>,
  actor: DealFieldActor = {},
): Promise<RecordFieldsResponse> {
  return withCrmTransaction(async (tx) => {
    const record = await lockCrmRecord(tx, recordId);
    const keys = Object.keys(values);
    if (!keys.length) throw new CrmConfigurationValidationError("values must name at least one field");
    const fields = await tx.select().from(crmRecordFields)
      .where(and(inOrg(crmRecordFields), inArray(crmRecordFields.key, keys)));
    const byKey = new Map(fields.map((row) => [row.key, toDealField(row)]));
    const next: Record<string, DealFieldValue | null> = {};
    for (const key of keys) {
      const field = byKey.get(key);
      if (!field || field.archivedAt) throw new CrmConfigurationValidationError(`Unknown field: ${key}`);
      if (!dealFieldAppliesTo(field, record.pipelineId)) {
        throw new CrmConfigurationValidationError(`${field.name} is not a field of this record's pipeline`);
      }
      const parsed = parseDealFieldValue(field, values[key]);
      if (!parsed.ok) throw new CrmConfigurationValidationError(parsed.error);
      next[key] = parsed.value;
    }
    const current: DealFieldValues = { ...(record.custom ?? {}) };
    const { from, to } = changedDealFieldValues(current, next);
    if (!Object.keys(to).length) return { recordId: record.id, custom: current };
    const custom: DealFieldValues = { ...current };
    for (const [key, value] of Object.entries(to)) {
      if (value === null) delete custom[key];
      else custom[key] = value;
    }
    await tx.update(crmRecords).set({ custom, updatedAt: new Date() }).where(eq(crmRecords.id, record.id));
    await appendCrmEvent(tx, {
      personId: record.personId,
      crmRecordId: record.id,
      pipelineId: record.pipelineId,
      eventType: RECORD_FIELDS_CHANGED_EVENT,
      actorType: actor.actorType ?? "authenticated_operator",
      actorRef: actor.actorRef,
      fromData: from,
      toData: to,
      meta: { fields: Object.keys(to).map((key) => ({ key, name: byKey.get(key)?.name ?? key })) },
      contextVersion: record.contextVersion,
    });
    return { recordId: record.id, custom };
  });
}

/**
 * The stage hook's part (stageHooks.ts): date fields that fill on entering
 * `subcategoryId` and are empty on the record get today's date, in the
 * organization's time zone. Fields that do not apply to the record's
 * pipeline, or are archived, are left alone. Appends `record.fields_changed`
 * (actor: the stage write's) when something was filled.
 */
export async function fillDealFieldsOnStageInTransaction(
  tx: CrmTransaction,
  input: { recordId: string; subcategoryId: string; actorType?: CrmEventActor; actorRef?: string | null },
): Promise<void> {
  const rows = await tx.select().from(crmRecordFields).where(and(
    inOrg(crmRecordFields),
    eq(crmRecordFields.fillOnStageId, input.subcategoryId),
    eq(crmRecordFields.type, "date"),
    isNull(crmRecordFields.archivedAt),
  ));
  if (!rows.length) return;
  const record = await lockCrmRecord(tx, input.recordId);
  const current: DealFieldValues = { ...(record.custom ?? {}) };
  const fields = rows.map(toDealField).filter((field) => dealFieldAppliesTo(field, record.pipelineId) && !hasDealFieldValue(current[field.key]));
  if (!fields.length) return;
  const { timeZone } = await channelRules("general");
  const today = todayInTimeZone(timeZone ?? "UTC");
  const to: Record<string, DealFieldValue> = {};
  for (const field of fields) to[field.key] = today;
  await tx.update(crmRecords).set({ custom: { ...current, ...to }, updatedAt: new Date() }).where(eq(crmRecords.id, record.id));
  await appendCrmEvent(tx, {
    personId: record.personId,
    crmRecordId: record.id,
    pipelineId: record.pipelineId,
    eventType: RECORD_FIELDS_CHANGED_EVENT,
    actorType: input.actorType ?? "system",
    actorRef: input.actorRef,
    fromData: Object.fromEntries(fields.map((field) => [field.key, null])),
    toData: to,
    meta: { reason: "stage_entered", subcategoryId: input.subcategoryId, fields: fields.map((field) => ({ key: field.key, name: field.name })) },
    contextVersion: record.contextVersion,
  });
}
