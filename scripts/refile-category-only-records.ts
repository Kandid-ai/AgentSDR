/**
 * Give every record that has a category but no sub-stage its category's
 * fallback sub-stage (src/lib/crm/fallbackStage.ts: Interested › Other,
 * Not interested › Other, …), so it can come back to Action required when it
 * goes quiet (actionGroups.server.ts crmNoReplyNeedsNextStepSql needs a
 * sub-stage). Records written before Dec 2026 could be left with a category
 * alone; new stage writes always resolve the fallback.
 *
 * Run with:
 *   bun run --conditions=react-server scripts/refile-category-only-records.ts [--apply]
 *
 * - Every organization; open and closed records alike.
 * - Only the sub-stage (and stage_entered_at) changes: the workflow state,
 *   drafts, sequences and context version stay as they are, so nothing on a
 *   person's desk goes stale. Each change is logged as a
 *   `classification.changed` event (actor system, reason "refile_fallback_stage").
 * - A record whose pipeline has nothing to fall back to is reported and left.
 *
 * Default is a DRY RUN: it only prints what it would do.
 */
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { db } from "../src/lib/db";
import { appendCrmEvent } from "../src/lib/crm/events";
import { pickFallbackStage } from "../src/lib/crm/fallbackStage";
import { withCrmTransaction } from "../src/lib/crm/repository";
import { crmRecords, crmSubcategories, type CrmCategoryKey } from "../src/lib/crm/schema";
import { runInOrganization } from "../src/lib/tenancy/scope";

const apply = process.argv.includes("--apply");

async function main() {
  // A sweep across organizations: each record brings its own into its scope.
  const records = await db
    .select({
      id: crmRecords.id,
      organizationId: crmRecords.organizationId,
      personId: crmRecords.personId,
      pipelineId: crmRecords.pipelineId,
      categoryKey: crmRecords.categoryKey,
      workflowState: crmRecords.workflowState,
      contextVersion: crmRecords.contextVersion,
    })
    .from(crmRecords)
    .where(and(isNotNull(crmRecords.categoryKey), isNull(crmRecords.subcategoryId)));
  const stages = await db
    .select({ id: crmSubcategories.id, key: crmSubcategories.key, name: crmSubcategories.name, categoryKey: crmSubcategories.categoryKey, pipelineId: crmSubcategories.pipelineId })
    .from(crmSubcategories)
    .where(eq(crmSubcategories.active, true));

  const counts = new Map<string, number>();
  let refiled = 0;
  let left = 0;
  for (const record of records) {
    const categoryKey = record.categoryKey as CrmCategoryKey;
    const target = pickFallbackStage(stages.filter((stage) => stage.pipelineId === record.pipelineId), categoryKey);
    if (!target) {
      left += 1;
      console.log(`  left: ${record.id} (${categoryKey}) — nothing to fall back to in its pipeline`);
      continue;
    }
    const label = `${categoryKey} → ${target.name} (${target.key})${record.workflowState === "closed" ? ", closed" : ""}`;
    counts.set(label, (counts.get(label) ?? 0) + 1);
    if (!apply) continue;
    await runInOrganization(record.organizationId, () => withCrmTransaction(async (tx) => {
      const [updated] = await tx.update(crmRecords)
        .set({ subcategoryId: target.id, stageEnteredAt: new Date(), updatedAt: new Date() })
        .where(and(eq(crmRecords.id, record.id), isNull(crmRecords.subcategoryId), eq(crmRecords.categoryKey, categoryKey)))
        .returning({ id: crmRecords.id });
      if (!updated) return;
      await appendCrmEvent(tx, {
        personId: record.personId,
        crmRecordId: record.id,
        pipelineId: record.pipelineId,
        eventType: "classification.changed",
        actorType: "system",
        fromData: { categoryKey, subcategoryId: null },
        toData: { categoryKey, subcategoryId: target.id },
        meta: { reason: "refile_fallback_stage" },
        contextVersion: record.contextVersion,
      });
      refiled += 1;
    }));
  }
  for (const [label, count] of [...counts].sort((a, b) => b[1] - a[1])) console.log(`  ${count}  ${label}`);
  console.log(apply ? `Refiled ${refiled} of ${records.length}; left ${left}.` : `Dry run: ${records.length - left} to refile, ${left} left. Pass --apply to write.`);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
