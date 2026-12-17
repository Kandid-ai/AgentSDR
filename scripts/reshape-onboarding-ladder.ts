/**
 * The Onboarding ladder as it is worked (decided 8 Dec 2026, see
 * docs/crm/meeting-answers-plan.md, "Onboarding"):
 *
 *   Demo done → App installed (Meta connected) → Trial page created →
 *   Trial page shared → Plan approved (trial) → One-week results shared →
 *   Converted (paid plan) [customer; hands off to Customers]
 *
 * Each stage's task is the step that takes the lead to the next one.
 * Stage keys are immutable (a trigger), so the existing keys keep their rows
 * and are renamed and re-ranked; only `trial_page_created` is new. Old stage
 * tasks that no longer fit are deactivated, never deleted.
 *
 * Run with:
 *   bun run --conditions=react-server scripts/reshape-onboarding-ladder.ts --org <organizationId> [--apply]
 *
 * Default is a DRY RUN (prints what it would change). --apply writes in one
 * transaction. Idempotent: a second run changes nothing. Records are never
 * moved. scripts/apply-crm-pipeline-template.ts gives new organizations the
 * same ladder.
 */
import { and, eq } from "drizzle-orm";
import { db } from "../src/lib/db";
import { crmPipelines, crmStageTasks, crmSubcategories, type CrmCategoryKey } from "../src/lib/crm/schema";
import { runInOrganization, inOrg } from "../src/lib/tenancy/scope";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const orgIndex = args.indexOf("--org");
const organizationId = orgIndex >= 0 ? args[orgIndex + 1] : undefined;
if (!organizationId) {
  console.error("Usage: bun run --conditions=react-server scripts/reshape-onboarding-ladder.ts --org <organizationId> [--apply]");
  process.exit(1);
}

const DAY = 24 * 60;

type StageSpec = {
  key: string;
  name: string;
  categoryKey: CrmCategoryKey;
  rank: number;
  staleAfterDays: number | null;
  tasks: Array<{ title: string; dueAfterMinutes: number }>;
};

export const ONBOARDING_LADDER: StageSpec[] = [
  { key: "demo_done", name: "Meeting done", categoryKey: "interested", rank: 1, staleAfterDays: 3, tasks: [] },
  { key: "app_installed", name: "App installed (Meta connected)", categoryKey: "interested", rank: 2, staleAfterDays: 2, tasks: [{ title: "Create their trial page", dueAfterMinutes: 1 * DAY }] },
  { key: "trial_page_created", name: "Trial page created", categoryKey: "interested", rank: 3, staleAfterDays: 2, tasks: [{ title: "Share the trial page with them", dueAfterMinutes: 1 * DAY }] },
  { key: "trial_page_live", name: "Trial page shared", categoryKey: "interested", rank: 4, staleAfterDays: 3, tasks: [{ title: "Get the plan approved (trial starts)", dueAfterMinutes: 2 * DAY }] },
  { key: "plan_approved", name: "Plan approved (trial)", categoryKey: "interested", rank: 5, staleAfterDays: 9, tasks: [{ title: "Share the one-week results", dueAfterMinutes: 7 * DAY }] },
  { key: "first_result", name: "One-week results shared", categoryKey: "interested", rank: 6, staleAfterDays: 4, tasks: [{ title: "Convert them to a paid plan", dueAfterMinutes: 3 * DAY }] },
  { key: "first_charge", name: "Converted (paid plan)", categoryKey: "customer", rank: 7, staleAfterDays: null, tasks: [] },
];

const log = (line: string) => console.log(`  ${line}`);

async function main() {
  await runInOrganization(organizationId!, async () => {
    await db.transaction(async (tx) => {
      const [pipeline] = await tx
        .select({ id: crmPipelines.id, name: crmPipelines.name })
        .from(crmPipelines)
        .innerJoin(crmSubcategories, eq(crmSubcategories.pipelineId, crmPipelines.id))
        .where(and(inOrg(crmPipelines), eq(crmSubcategories.key, "demo_done")))
        .limit(1);
      if (!pipeline) throw new Error("No pipeline with a demo_done stage: run scripts/apply-crm-pipeline-template.ts first");
      console.log(`${apply ? "APPLY" : "DRY RUN"} — pipeline "${pipeline.name}" (${pipeline.id})`);

      const existing = await tx.select().from(crmSubcategories).where(eq(crmSubcategories.pipelineId, pipeline.id));
      const byKey = new Map(existing.map((stage) => [stage.key, stage]));
      let changes = 0;

      for (const [index, spec] of ONBOARDING_LADDER.entries()) {
        const sortOrder = (index + 1) * 10;
        let stage = byKey.get(spec.key);
        if (!stage) {
          log(`add stage ${spec.key} "${spec.name}" (rank ${spec.rank}, sort ${sortOrder})`);
          changes++;
          if (apply) {
            [stage] = await tx.insert(crmSubcategories).values({
              pipelineId: pipeline.id,
              categoryKey: spec.categoryKey,
              key: spec.key,
              name: spec.name,
              stageRank: spec.rank,
              sortOrder,
              staleAfterDays: spec.staleAfterDays,
              active: true,
            }).returning();
          }
        } else {
          if (stage.categoryKey !== spec.categoryKey) throw new Error(`${spec.key} is ${stage.categoryKey}, expected ${spec.categoryKey} (category is immutable)`);
          const patch: Partial<typeof crmSubcategories.$inferInsert> = {};
          if (stage.name !== spec.name) patch.name = spec.name;
          if (stage.stageRank !== spec.rank) patch.stageRank = spec.rank;
          if (stage.sortOrder !== sortOrder) patch.sortOrder = sortOrder;
          if (stage.staleAfterDays !== spec.staleAfterDays) patch.staleAfterDays = spec.staleAfterDays;
          if (!stage.active) patch.active = true;
          if (Object.keys(patch).length) {
            log(`update ${spec.key}: ${JSON.stringify(patch)}`);
            changes++;
            if (apply) await tx.update(crmSubcategories).set({ ...patch, updatedAt: new Date() }).where(eq(crmSubcategories.id, stage.id));
          }
        }
        if (!stage) continue; // dry run of a new stage: its tasks are listed below
        const tasks = await tx.select().from(crmStageTasks).where(and(inOrg(crmStageTasks), eq(crmStageTasks.subcategoryId, stage.id)));
        const wanted = new Map(spec.tasks.map((task, position) => [task.title, { ...task, position }]));
        for (const task of tasks) {
          const want = wanted.get(task.title);
          if (!want) {
            if (task.active) {
              log(`  ${spec.key}: deactivate task "${task.title}"`);
              changes++;
              if (apply) await tx.update(crmStageTasks).set({ active: false, updatedAt: new Date() }).where(eq(crmStageTasks.id, task.id));
            }
            continue;
          }
          wanted.delete(task.title);
          if (!task.active || task.dueAfterMinutes !== want.dueAfterMinutes || task.position !== want.position) {
            log(`  ${spec.key}: update task "${task.title}" (due +${want.dueAfterMinutes / DAY}d)`);
            changes++;
            if (apply) await tx.update(crmStageTasks).set({ active: true, dueAfterMinutes: want.dueAfterMinutes, position: want.position, updatedAt: new Date() }).where(eq(crmStageTasks.id, task.id));
          }
        }
        for (const [title, want] of wanted) {
          log(`  ${spec.key}: add task "${title}" (due +${want.dueAfterMinutes / DAY}d)`);
          changes++;
          if (apply) {
            await tx.insert(crmStageTasks).values({
              organizationId: organizationId!,
              subcategoryId: stage.id,
              title,
              dueAfterMinutes: want.dueAfterMinutes,
              position: want.position,
              active: true,
            });
          }
        }
      }
      for (const spec of ONBOARDING_LADDER) {
        if (!byKey.has(spec.key) && !apply) for (const task of spec.tasks) log(`  ${spec.key}: add task "${task.title}" (due +${task.dueAfterMinutes / DAY}d)`);
      }
      console.log(changes ? `${changes} change(s)${apply ? " written" : " — run again with --apply to write"}` : "Already in shape: nothing to change");
    });
  });
}

main().then(() => process.exit(0)).catch((error) => {
  console.error(error);
  process.exit(1);
});
