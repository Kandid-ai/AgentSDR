/**
 * The organization's CRM pipelines (docs/crm/multi-pipeline-plan.md): list in
 * switcher order, create, rename / reorder / set the default owner / switch
 * "AI moves stages" / (de)activate. Scoped by crm_pipelines.organization_id.
 */
import { and, asc, count, eq, max, ne, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { currentOrganizationId, inOrg } from "@/lib/tenancy/scope";
import { isOrgMember } from "@/lib/auth/members";
import { ensureCrmDefaults } from "./defaults";
import { CrmConflictError, CrmNotFoundError, withCrmTransaction } from "./repository";
import { crmPipelines, crmRecords, crmSettings, crmSubcategories } from "./schema";
import { pipelineUpdateIssue, type UpdatePipelineInput } from "./pipelineRules";
import type { CrmPipelineSummary } from "./pipelineTypes";

function isUniqueViolation(error: unknown): boolean {
  const pgError = error as { code?: string; cause?: { code?: string } } | null;
  return (pgError?.code ?? pgError?.cause?.code) === "23505";
}

/** Every pipeline of the organization in scope, in switcher order (the default first on a tie), with counts. */
export async function listPipelines(): Promise<CrmPipelineSummary[]> {
  // A new organization gets its default pipeline on first use.
  await ensureCrmDefaults();
  const [pipelines, stageCounts, openCounts] = await Promise.all([
    db.select().from(crmPipelines).where(inOrg(crmPipelines))
      .orderBy(asc(crmPipelines.position), sql`${crmPipelines.isDefault} desc`, asc(crmPipelines.createdAt), asc(crmPipelines.id)),
    db.select({ pipelineId: crmSubcategories.pipelineId, total: count() }).from(crmSubcategories)
      .innerJoin(crmPipelines, eq(crmPipelines.id, crmSubcategories.pipelineId))
      .where(and(inOrg(crmPipelines), eq(crmSubcategories.active, true)))
      .groupBy(crmSubcategories.pipelineId),
    db.select({ pipelineId: crmRecords.pipelineId, total: count() }).from(crmRecords)
      .where(and(inOrg(crmRecords), ne(crmRecords.workflowState, "closed")))
      .groupBy(crmRecords.pipelineId),
  ]);
  const stagesBy = new Map(stageCounts.map((row) => [row.pipelineId, Number(row.total)]));
  const openBy = new Map(openCounts.map((row) => [row.pipelineId, Number(row.total)]));
  return pipelines.map((pipeline) => summary(pipeline, stagesBy.get(pipeline.id) ?? 0, openBy.get(pipeline.id) ?? 0));
}

function summary(pipeline: typeof crmPipelines.$inferSelect, stageCount: number, openRecordCount: number): CrmPipelineSummary {
  return {
    id: pipeline.id,
    name: pipeline.name,
    isDefault: pipeline.isDefault,
    active: pipeline.active,
    position: pipeline.position,
    defaultOwnerUserId: pipeline.defaultOwnerUserId,
    aiMovesStages: pipeline.aiMovesStages,
    stageCount,
    openRecordCount,
  };
}

async function pipelineSummary(id: string): Promise<CrmPipelineSummary> {
  const all = await listPipelines();
  const found = all.find((pipeline) => pipeline.id === id);
  if (!found) throw new CrmNotFoundError("CRM pipeline", id);
  return found;
}

/**
 * A new, empty pipeline, last in the switcher. Its crm_settings row holds
 * nulls, so it inherits the default pipeline's instructions and booking URL
 * field by field (pipelineSettings.ts). The name is unique per organization.
 */
export async function createPipeline(input: { name: string }): Promise<CrmPipelineSummary> {
  await ensureCrmDefaults();
  const created = await withCrmTransaction(async (tx) => {
    // Serialize creations in one organization so two get distinct positions.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`crm-pipelines:${currentOrganizationId()}`}, 0))`);
    const [duplicate] = await tx.select({ id: crmPipelines.id }).from(crmPipelines)
      .where(and(inOrg(crmPipelines), sql`lower(${crmPipelines.name}) = lower(${input.name})`)).limit(1);
    if (duplicate) throw new CrmConflictError("A pipeline with this name already exists");
    const [last] = await tx.select({ position: max(crmPipelines.position) }).from(crmPipelines).where(inOrg(crmPipelines));
    const position = last?.position === null || last?.position === undefined ? 0 : Number(last.position) + 1;
    const [pipeline] = await tx.insert(crmPipelines).values({
      organizationId: currentOrganizationId(),
      name: input.name,
      isDefault: false,
      active: true,
      position,
    }).returning();
    if (!pipeline) throw new Error("CRM pipeline insert did not return a row");
    await tx.insert(crmSettings).values({ pipelineId: pipeline.id }).onConflictDoNothing();
    return pipeline;
  }).catch((error: unknown) => {
    if (isUniqueViolation(error)) throw new CrmConflictError("A pipeline with this name already exists");
    throw error;
  });
  return summary(created, 0, 0);
}

export async function updatePipeline(id: string, input: UpdatePipelineInput): Promise<CrmPipelineSummary> {
  await withCrmTransaction(async (tx) => {
    const [pipeline] = await tx.select().from(crmPipelines)
      .where(and(inOrg(crmPipelines), eq(crmPipelines.id, id))).limit(1).for("update");
    if (!pipeline) throw new CrmNotFoundError("CRM pipeline", id);
    const issue = pipelineUpdateIssue(pipeline, input);
    if (issue) throw new CrmConflictError(issue);
    if (input.defaultOwnerUserId && !(await isOrgMember(input.defaultOwnerUserId, tx))) {
      throw new CrmConflictError("The default owner must be a member of this organization");
    }
    if (input.name !== undefined && input.name.toLowerCase() !== pipeline.name.toLowerCase()) {
      const [duplicate] = await tx.select({ id: crmPipelines.id }).from(crmPipelines)
        .where(and(inOrg(crmPipelines), ne(crmPipelines.id, id), sql`lower(${crmPipelines.name}) = lower(${input.name})`)).limit(1);
      if (duplicate) throw new CrmConflictError("A pipeline with this name already exists");
    }
    await tx.update(crmPipelines).set({ ...input, updatedAt: new Date() })
      .where(and(inOrg(crmPipelines), eq(crmPipelines.id, id)));
  }).catch((error: unknown) => {
    if (isUniqueViolation(error)) throw new CrmConflictError("A pipeline with this name already exists");
    throw error;
  });
  return pipelineSummary(id);
}
