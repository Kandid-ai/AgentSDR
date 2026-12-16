/**
 * crm_settings for a record's pipeline, falling back field by field to the
 * default pipeline's (pipelineRules.ts mergePipelineSettings): draft,
 * classification and calling instructions, the booking URL and the case study URL. A new
 * pipeline's row is all nulls, so it inherits until someone sets its own.
 * The Settings UI keeps editing the default pipeline's row.
 *
 * Every reader that works on a record — drafts, classification, booking
 * links, the calendar, calling — goes through here, with the record's
 * pipeline.
 */
import { and, eq, or } from "drizzle-orm";
import { inOrg } from "@/lib/tenancy/scope";
import { mergePipelineSettings } from "./pipelineRules";
import type { CrmExecutor } from "./repository";
import { crmPipelines, crmSettings } from "./schema";

export type CrmPipelineSettings = typeof crmSettings.$inferSelect;

/**
 * The settings that apply in `pipelineId`; null when neither it nor the
 * default pipeline has a row. crm_settings is reached through the scoped
 * crm_pipelines, so another organization's pipeline reads as null.
 */
export async function loadPipelineSettingsInTransaction(
  executor: CrmExecutor,
  pipelineId: string,
): Promise<CrmPipelineSettings | null> {
  const rows = await executor
    .select({ pipelineId: crmPipelines.id, isDefault: crmPipelines.isDefault, settings: crmSettings })
    .from(crmPipelines)
    .leftJoin(crmSettings, eq(crmSettings.pipelineId, crmPipelines.id))
    .where(and(inOrg(crmPipelines), or(eq(crmPipelines.id, pipelineId), eq(crmPipelines.isDefault, true))));
  const own = rows.find((row) => row.pipelineId === pipelineId)?.settings ?? null;
  const fallback = rows.find((row) => row.isDefault && row.pipelineId !== pipelineId)?.settings ?? null;
  return mergePipelineSettings(own, fallback);
}
