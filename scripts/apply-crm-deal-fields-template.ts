/**
 * Give one organization Kandid's deal fields and stuck limits
 * (docs/crm/deal-fields-plan.md, "Kandid setup"), on the Onboarding and
 * Customers pipelines that scripts/apply-crm-pipeline-template.ts created.
 *
 * Run with:
 *   bun run --conditions=react-server scripts/apply-crm-deal-fields-template.ts --org <organizationId> [--apply]
 * (--conditions=react-server because src/lib/tenancy/scope imports server-only.)
 *
 * Needs scripts/add-crm-deal-fields.ts applied first.
 *
 * - Fields, for Onboarding and Customers: Store URL (url), Plan (select:
 *   Trial, ₹5,000/month, Custom), Monthly value (money, INR), Trial ends
 *   (date), App installed on (date, fills on entering App installed), First
 *   charge on (date, fills on entering First charge collected), What we
 *   promised (long_text).
 * - Stuck limits: Meeting done (demo_done) 3, App installed 2, Plan approved 3, Trial page
 *   live 4, First result 7, Needs attention 2 days.
 * - The Onboarding and Customers board views (a view filtered to that
 *   pipeline, or named like it) get the "In stage" list column.
 *
 * Default is a DRY RUN: fields and limits are read inside a READ ONLY
 * transaction, so the database refuses any write, and the intended changes are
 * printed; views are only read. --apply writes fields and limits in ONE
 * transaction, then updates the views. Safe to re-run: a field is found by
 * key or name and only created when missing; a stage limit is set only while
 * the stage has none (a different one is reported, not overwritten); a view
 * that already shows "In stage" is left alone.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "../src/lib/db";
import { listBoardViews, updateBoardView } from "../src/lib/crm/boardViews.server";
import { normalizeViewConfig, type BoardViewConfig } from "../src/lib/crm/boardViews";
import { dealFieldKey, parseCreateDealField, type DealFieldConfig, type DealFieldType } from "../src/lib/crm/dealFields";
import { crmBoardViews, crmPipelines, crmRecordFields, crmSubcategories } from "../src/lib/crm/schema";
import { inOrg, runInOrganization } from "../src/lib/tenancy/scope";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
function flag(name: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}
const organizationId = flag("--org");
if (!organizationId) {
  console.error("Usage: bun run --conditions=react-server scripts/apply-crm-deal-fields-template.ts --org <organizationId> [--apply]");
  process.exit(1);
}

const PIPELINE_NAMES = ["Onboarding", "Customers"] as const;

type FieldSpec = { name: string; type: DealFieldType; config?: DealFieldConfig; fillOnStageKey?: string };
const FIELDS: FieldSpec[] = [
  { name: "Store URL", type: "url" },
  { name: "Plan", type: "select", config: { options: ["Trial", "₹5,000/month", "Custom"] } },
  { name: "Monthly value", type: "money", config: { currency: "INR" } },
  { name: "Trial ends", type: "date" },
  { name: "App installed on", type: "date", fillOnStageKey: "app_installed" },
  { name: "First charge on", type: "date", fillOnStageKey: "first_charge" },
  { name: "What we promised", type: "long_text" },
];

/** Stage key → "Flag as stuck after N days". */
const STUCK_LIMITS: Record<string, number> = {
  // As scripts/reshape-onboarding-ladder.ts sets them (8 Dec 2026).
  demo_done: 3,
  app_installed: 2,
  trial_page_created: 2,
  trial_page_live: 3,
  plan_approved: 9,
  first_result: 4,
  needs_attention: 2,
};

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const log = (line: string) => console.log(`  ${line}`);

async function loadOrganization(): Promise<{ id: string; name: string }> {
  const rows = await db.execute<{ id: string; name: string }>(sql`select id, name from organizations where id = ${organizationId!}`);
  const row = (rows as unknown as Array<{ id: string; name: string }>)[0];
  if (!row) throw new Error(`No organization ${organizationId}`);
  return row;
}

/** Fields and stuck limits. Returns the two pipelines' ids by name (for the views). */
async function run(tx: Tx): Promise<Map<string, string>> {
  const pipelines = await tx.select({ id: crmPipelines.id, name: crmPipelines.name }).from(crmPipelines)
    .where(and(inOrg(crmPipelines), inArray(crmPipelines.name, [...PIPELINE_NAMES])));
  const pipelineIds = new Map(pipelines.map((row) => [row.name, row.id]));
  const missing = PIPELINE_NAMES.filter((name) => !pipelineIds.has(name));
  if (missing.length) {
    console.log(`Missing pipeline(s): ${missing.join(", ")}. Run scripts/apply-crm-pipeline-template.ts first. Nothing to do.`);
    return new Map();
  }
  const targetPipelineIds = PIPELINE_NAMES.map((name) => pipelineIds.get(name)!);
  const stages = await tx.select({
    id: crmSubcategories.id, key: crmSubcategories.key, name: crmSubcategories.name,
    pipelineId: crmSubcategories.pipelineId, staleAfterDays: crmSubcategories.staleAfterDays,
  }).from(crmSubcategories).where(inArray(crmSubcategories.pipelineId, targetPipelineIds));
  const stageByKey = new Map(stages.map((stage) => [stage.key, stage]));

  // ---- 1. Fields.
  console.log(`\nDeal fields (pipelines: ${PIPELINE_NAMES.join(", ")})`);
  const existing = await tx.select({ id: crmRecordFields.id, key: crmRecordFields.key, name: crmRecordFields.name, position: crmRecordFields.position })
    .from(crmRecordFields).where(inOrg(crmRecordFields));
  const takenKeys = new Set(existing.map((row) => row.key));
  let position = existing.length ? Math.max(...existing.map((row) => row.position)) + 1 : 1;
  for (const spec of FIELDS) {
    const plainKey = dealFieldKey(spec.name, new Set());
    const found = existing.find((row) => row.key === plainKey || row.name.toLowerCase() === spec.name.toLowerCase());
    if (found) {
      log(`${spec.name}: already present (${found.key}), left alone`);
      continue;
    }
    const fillStage = spec.fillOnStageKey ? stageByKey.get(spec.fillOnStageKey) ?? null : null;
    if (spec.fillOnStageKey && !fillStage) log(`WARNING: stage ${spec.fillOnStageKey} not found; ${spec.name} will not fill itself`);
    const parsed = parseCreateDealField({
      name: spec.name,
      type: spec.type,
      config: spec.config ?? {},
      pipelineIds: targetPipelineIds,
      fillOnStageId: fillStage?.id ?? null,
    });
    if (!parsed.ok) throw new Error(`${spec.name}: ${parsed.error}`);
    const key = dealFieldKey(spec.name, takenKeys);
    takenKeys.add(key);
    log(`add ${spec.name} (${key}, ${spec.type}${fillStage ? `, fills on entering "${fillStage.name}"` : ""})`);
    if (apply) {
      await tx.insert(crmRecordFields).values({
        organizationId: organizationId!,
        key,
        name: parsed.value.name,
        type: parsed.value.type,
        config: parsed.value.config,
        pipelineIds: parsed.value.pipelineIds,
        fillOnStageId: parsed.value.fillOnStageId,
        position,
      });
    }
    position += 1;
  }

  // ---- 2. Stuck limits.
  console.log("\nStuck limits");
  for (const [key, days] of Object.entries(STUCK_LIMITS)) {
    const stage = stageByKey.get(key);
    if (!stage) {
      log(`${key}: no such stage in ${PIPELINE_NAMES.join(" / ")}`);
      continue;
    }
    if (stage.staleAfterDays === days) log(`${stage.name}: already ${days} day(s)`);
    else if (stage.staleAfterDays !== null) log(`${stage.name}: has ${stage.staleAfterDays} day(s), template says ${days}; left alone`);
    else {
      log(`${stage.name}: flag as stuck after ${days} day(s)`);
      if (apply) {
        await tx.update(crmSubcategories).set({ staleAfterDays: days, updatedAt: new Date() }).where(eq(crmSubcategories.id, stage.id));
      }
    }
  }
  return pipelineIds;
}

/** A view is the pipeline's when it filters to it, or is named after it. */
function isPipelineView(view: { name: string; config: BoardViewConfig }, pipelineName: string, pipelineId: string): boolean {
  return view.config.filters.pipelineId === pipelineId || view.name.trim().toLowerCase() === pipelineName.toLowerCase();
}

async function updateViews(pipelineIds: Map<string, string>): Promise<void> {
  console.log("\nBoard views (list column \"In stage\")");
  // A dry run reads the rows itself: listBoardViews seeds default views for an organization with none.
  const views = apply
    ? await listBoardViews()
    : (await db.select().from(crmBoardViews).where(inOrg(crmBoardViews)))
      .map((row) => ({ id: row.id, name: row.name, config: normalizeViewConfig(row.config) }));
  for (const name of PIPELINE_NAMES) {
    const pipelineId = pipelineIds.get(name)!;
    const matching = views.filter((view) => isPipelineView(view, name, pipelineId));
    if (!matching.length) {
      log(`${name}: no view filtered to this pipeline or named "${name}" — add the column by hand when one exists`);
      continue;
    }
    for (const view of matching) {
      if (view.config.listColumns.includes("inStage")) {
        log(`view "${view.name}": already shows In stage`);
        continue;
      }
      const listColumns = [...view.config.listColumns];
      const afterStage = listColumns.indexOf("stage");
      listColumns.splice(afterStage >= 0 ? afterStage + 1 : 0, 0, "inStage");
      log(`view "${view.name}": add In stage (${listColumns.join(", ")})`);
      if (apply) await updateBoardView(view.id, { config: { ...view.config, listColumns } });
    }
  }
}

const organization = await loadOrganization();
console.log(apply ? `APPLY: writing to ${organization.name} (${organization.id}).` : `DRY RUN for ${organization.name} (${organization.id}): read-only transaction, nothing is written. Add --apply to write.`);
await runInOrganization(organization.id, async () => {
  const pipelineIds = await db.transaction(async (tx) => {
    if (!apply) await tx.execute(sql`SET TRANSACTION READ ONLY`);
    return run(tx);
  });
  if (pipelineIds.size) await updateViews(pipelineIds);
});
console.log(apply ? "\nDone." : "\nDry run complete.");
process.exit(0);
