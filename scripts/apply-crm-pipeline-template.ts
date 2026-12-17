/**
 * Give one organization the multi-pipeline CRM layout (docs/crm/multi-pipeline-plan.md,
 * "Template"): Pre-demo (the default pipeline, renamed) -> Onboarding -> Customers,
 * with hand-offs between them and the onboarding stage tasks. The default
 * pipeline's own "Meeting Done" is archived: Onboarding's first stage,
 * "Meeting done" (key demo_done), is that step.
 *
 * Run with:
 *   bun run --conditions=react-server scripts/apply-crm-pipeline-template.ts --org <organizationId> [--onboarding-owner <email>] [--apply]
 * (--conditions=react-server because src/lib/tenancy/scope imports server-only.)
 *
 * Needs scripts/add-crm-multi-pipeline.ts applied first.
 *
 * Default is a DRY RUN: everything is read inside a READ ONLY transaction, so the
 * database refuses any write, and the intended changes are printed. --apply
 * writes in ONE transaction. Safe to re-run: pipelines, stages, settings, hand-offs
 * and tasks are found by name / key / title and only created when missing; an
 * existing hand-off is never overwritten; records are reported, never moved.
 */
import postgres from "postgres";
import { and, asc, eq, ne, sql } from "drizzle-orm";
import { db } from "../src/lib/db";
import { DEFAULT_PIPELINE_NAME } from "../src/lib/crm/defaults";
import {
  CALL_REQUESTED_DESCRIPTION,
  CALL_REQUESTED_GUIDANCE,
  CALL_REQUESTED_STAGE_KEY,
  CALL_REQUESTED_STAGE_NAME,
  CALL_TASK_DUE_MINUTES,
  CALL_TASK_TITLE,
} from "../src/lib/crm/callRequested";
import {
  crmPipelines,
  crmRecords,
  crmSettings,
  crmStageTasks,
  crmSubcategories,
  type CrmCategoryKey,
} from "../src/lib/crm/schema";
import { runInOrganization, inOrg } from "../src/lib/tenancy/scope";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
function flag(name: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}
const organizationId = flag("--org");
const ownerEmail = flag("--onboarding-owner")?.trim().toLowerCase();
if (!organizationId) {
  console.error("Usage: bun run --conditions=react-server scripts/apply-crm-pipeline-template.ts --org <organizationId> [--onboarding-owner <email>] [--apply]");
  process.exit(1);
}

const DAY = 24 * 60;

type StageSpec = { key: string; name: string; categoryKey: CrmCategoryKey; rank: number | null; description?: string; classificationGuidance?: string };
type PipelineSpec = { name: string; position: number; stages: StageSpec[] };

const PRE_DEMO_NAME = "Pre-demo";
const CALL_REQUESTED: StageSpec = {
  key: CALL_REQUESTED_STAGE_KEY,
  name: CALL_REQUESTED_STAGE_NAME,
  categoryKey: "interested",
  rank: null, // decided from the pipeline's actual ranks
  description: CALL_REQUESTED_DESCRIPTION,
  classificationGuidance: CALL_REQUESTED_GUIDANCE,
};

const ONBOARDING: PipelineSpec = {
  name: "Onboarding",
  position: 1,
  stages: [
    // The ladder as it is worked (8 Dec 2026; scripts/reshape-onboarding-ladder.ts brings an existing organization to it).
    { key: "demo_done", name: "Meeting done", categoryKey: "interested", rank: 1 },
    { key: "app_installed", name: "App installed (Meta connected)", categoryKey: "interested", rank: 2 },
    { key: "trial_page_created", name: "Trial page created", categoryKey: "interested", rank: 3 },
    { key: "trial_page_live", name: "Trial page shared", categoryKey: "interested", rank: 4 },
    { key: "plan_approved", name: "Plan approved (trial)", categoryKey: "interested", rank: 5 },
    { key: "first_result", name: "One-week results shared", categoryKey: "interested", rank: 6 },
    { key: "first_charge", name: "Converted (paid plan)", categoryKey: "customer", rank: 7 },
  ],
};
const CUSTOMERS: PipelineSpec = {
  name: "Customers",
  position: 2,
  stages: [
    { key: "active", name: "Active", categoryKey: "customer", rank: 1 },
    { key: "needs_attention", name: "Needs attention", categoryKey: "customer", rank: null },
    { key: "advocate", name: "Advocate", categoryKey: "customer", rank: 2 },
    { key: "churned", name: "Churned", categoryKey: "not_interested", rank: null },
  ],
};

/** Stage key -> tasks (title, due after N minutes), in order. Keys are unique across Call requested, Onboarding and Customers. */
const TASKS: Record<string, Array<{ title: string; dueAfterMinutes: number }>> = {
  [CALL_REQUESTED_STAGE_KEY]: [{ title: CALL_TASK_TITLE, dueAfterMinutes: CALL_TASK_DUE_MINUTES }],
  // Meeting done (key demo_done) has none: the meeting's answer adds "Get the app installed" when they will install (meetingAnswerRules.ts).
  app_installed: [{ title: "Create their trial page", dueAfterMinutes: 1 * DAY }],
  trial_page_created: [{ title: "Share the trial page with them", dueAfterMinutes: 1 * DAY }],
  trial_page_live: [{ title: "Get the plan approved (trial starts)", dueAfterMinutes: 2 * DAY }],
  plan_approved: [{ title: "Share the one-week results", dueAfterMinutes: 7 * DAY }],
  first_result: [{ title: "Convert them to a paid plan", dueAfterMinutes: 3 * DAY }],
  needs_attention: [{ title: "Call them", dueAfterMinutes: 1 * DAY }],
};

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type PipelineRow = typeof crmPipelines.$inferSelect;
type StageRow = typeof crmSubcategories.$inferSelect;

const log = (line: string) => console.log(`  ${line}`);

async function loadOrganization(): Promise<{ id: string; name: string }> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const client = postgres(url, { ssl: process.env.DATABASE_SSL === "disable" ? false : "require", max: 1 });
  try {
    const rows = await client<Array<{ id: string; name: string }>>`select id, name from organizations where id = ${organizationId!}`;
    if (!rows[0]) throw new Error(`No organization ${organizationId}`);
    return rows[0];
  } finally {
    await client.end({ timeout: 5 });
  }
}

/** The member of this organization with that email, or null (with a warning). */
async function resolveOwner(tx: Tx): Promise<string | null> {
  if (!ownerEmail) {
    log("onboarding owner: none given, pipelines get no default owner");
    return null;
  }
  const result = await tx.execute<{ id: string }>(sql`
    select u.id from users u
    join members m on m.user_id = u.id
    where m.organization_id = ${organizationId!} and lower(u.email) = ${ownerEmail}
    limit 1`);
  const id = (result as unknown as Array<{ id: string }>)[0]?.id ?? null;
  if (id) log(`onboarding owner: ${ownerEmail} (${id})`);
  else log(`WARNING: ${ownerEmail} is not a member of this organization; default owner left empty`);
  return id;
}

async function stagesOf(tx: Tx, pipelineId: string): Promise<StageRow[]> {
  return tx.select().from(crmSubcategories).where(eq(crmSubcategories.pipelineId, pipelineId)).orderBy(asc(crmSubcategories.sortOrder));
}

async function run(tx: Tx): Promise<void> {
  const pipelines = await tx.select().from(crmPipelines).where(inOrg(crmPipelines));
  const defaultPipeline = pipelines.find((row) => row.isDefault);
  if (!defaultPipeline) {
    console.log("This organization has no default pipeline yet (created lazily on first use). Nothing to do.");
    return;
  }
  const ownerId = await resolveOwner(tx);

  // ---- 1. The default pipeline.
  console.log(`\nPipeline "${defaultPipeline.name}" (default, ${defaultPipeline.id})`);
  const updates: Partial<typeof crmPipelines.$inferInsert> = {};
  if (defaultPipeline.name === DEFAULT_PIPELINE_NAME) {
    if (pipelines.some((row) => row.name === PRE_DEMO_NAME)) log(`WARNING: a pipeline named "${PRE_DEMO_NAME}" already exists; not renaming`);
    else {
      log(`rename "${DEFAULT_PIPELINE_NAME}" -> "${PRE_DEMO_NAME}"`);
      updates.name = PRE_DEMO_NAME;
    }
  } else log(`name "${defaultPipeline.name}" is not the stock name, left alone`);
  if (defaultPipeline.position !== 0) {
    log(`position ${defaultPipeline.position} -> 0`);
    updates.position = 0;
  }
  if (!defaultPipeline.aiMovesStages) log("WARNING: ai_moves_stages is off on the default pipeline (left as is)");
  if (Object.keys(updates).length && apply) {
    await tx.update(crmPipelines).set({ ...updates, updatedAt: new Date() }).where(eq(crmPipelines.id, defaultPipeline.id));
  }
  if (!Object.keys(updates).length) log("pipeline row already as intended");

  // ---- 2. "Call requested".
  const defaultStages = await stagesOf(tx, defaultPipeline.id);
  const defaultByKey = new Map(defaultStages.map((stage) => [stage.key, stage]));
  let callRequestedStage: StageRow | null = defaultByKey.get(CALL_REQUESTED.key) ?? null;
  if (callRequestedStage) log(`stage ${CALL_REQUESTED.key}: already present (guidance: scripts/set-call-requested-guidance.ts)`);
  else {
    const interestedRanks = defaultStages
      .filter((stage) => stage.categoryKey === "interested" && stage.stageRank !== null)
      .map((stage) => stage.stageRank as number);
    const baseRank = interestedRanks.length ? Math.min(...interestedRanks) : 1;
    const bookedRank = defaultByKey.get("meeting_booked")?.stageRank ?? null;
    // Strictly between interested and meeting booked when there is a gap; otherwise share the interested rank.
    const rank = bookedRank !== null && bookedRank - baseRank >= 2 ? baseRank + 1 : baseRank;
    const bookedSort = defaultByKey.get("meeting_booked")?.sortOrder;
    const requestedSort = defaultByKey.get("meeting_requested")?.sortOrder;
    const sortOrder = requestedSort !== undefined && bookedSort !== undefined && bookedSort - requestedSort >= 2
      ? requestedSort + 1
      : (requestedSort ?? 30) + 1;
    log(`add stage ${CALL_REQUESTED.key} "${CALL_REQUESTED.name}" (interested, rank ${rank}, sort ${sortOrder}; interested rank ${baseRank}, meeting booked rank ${bookedRank ?? "n/a"})`);
    if (apply) {
      [callRequestedStage = null] = await tx.insert(crmSubcategories).values({
        pipelineId: defaultPipeline.id,
        categoryKey: CALL_REQUESTED.categoryKey,
        key: CALL_REQUESTED.key,
        name: CALL_REQUESTED.name,
        description: CALL_REQUESTED.description,
        classificationGuidance: CALL_REQUESTED.classificationGuidance,
        sortOrder,
        stageRank: rank,
      }).onConflictDoNothing().returning();
    }
  }

  // ---- 3 and 4. Onboarding and Customers.
  const created: Record<string, { pipeline: PipelineRow | null; stages: Map<string, StageRow | null> }> = {};
  for (const spec of [ONBOARDING, CUSTOMERS]) {
    console.log(`\nPipeline "${spec.name}"`);
    let pipeline = pipelines.find((row) => row.name === spec.name) ?? null;
    if (pipeline) {
      log(`exists (${pipeline.id}); position/owner/AI setting left alone`);
      if (ownerId && !pipeline.defaultOwnerUserId) {
        log("set default owner (it had none)");
        if (apply) await tx.update(crmPipelines).set({ defaultOwnerUserId: ownerId, updatedAt: new Date() }).where(eq(crmPipelines.id, pipeline.id));
      }
    } else {
      log(`create (position ${spec.position}, ai_moves_stages false, default owner ${ownerId ?? "none"})`);
      if (apply) {
        [pipeline] = await tx.insert(crmPipelines).values({
          organizationId: organizationId!,
          name: spec.name,
          isDefault: false,
          active: true,
          position: spec.position,
          aiMovesStages: false,
          defaultOwnerUserId: ownerId,
        }).returning();
      }
    }

    if (pipeline) {
      const [settings] = await tx.select({ id: crmSettings.pipelineId }).from(crmSettings).where(eq(crmSettings.pipelineId, pipeline.id)).limit(1);
      if (settings) log("settings row: present");
      else {
        log("create settings row (nulls)");
        if (apply) await tx.insert(crmSettings).values({ pipelineId: pipeline.id }).onConflictDoNothing();
      }
    } else log("create settings row (nulls)");

    const existing = pipeline ? new Map((await stagesOf(tx, pipeline.id)).map((stage) => [stage.key, stage])) : new Map<string, StageRow>();
    const stageMap = new Map<string, StageRow | null>();
    for (const [index, stage] of spec.stages.entries()) {
      const found = existing.get(stage.key);
      if (found) {
        log(`stage ${stage.key}: present`);
        stageMap.set(stage.key, found);
        continue;
      }
      log(`add stage ${stage.key} "${stage.name}" (${stage.categoryKey}, rank ${stage.rank ?? "none"})`);
      if (apply && pipeline) {
        const [row] = await tx.insert(crmSubcategories).values({
          pipelineId: pipeline.id,
          categoryKey: stage.categoryKey,
          key: stage.key,
          name: stage.name,
          description: stage.description ?? null,
          sortOrder: (index + 1) * 10,
          stageRank: stage.rank,
        }).returning();
        stageMap.set(stage.key, row);
      } else stageMap.set(stage.key, null);
    }
    created[spec.name] = { pipeline, stages: stageMap };
  }

  // ---- 5. Hand-offs.
  console.log("\nHand-offs");
  const links: Array<{ label: string; from: StageRow | null; to: StageRow | null }> = [
    { label: "first_charge (Onboarding) -> active (Customers)", from: created[ONBOARDING.name].stages.get("first_charge") ?? null, to: created[CUSTOMERS.name].stages.get("active") ?? null },
  ];
  for (const link of links) {
    if (link.from && link.to) {
      if (link.from.handoffSubcategoryId === link.to.id) log(`${link.label}: already set`);
      else if (link.from.handoffSubcategoryId) log(`${link.label}: WARNING the source already hands off elsewhere (${link.from.handoffSubcategoryId}); left alone`);
      else {
        log(`${link.label}: set`);
        if (apply) await tx.update(crmSubcategories).set({ handoffSubcategoryId: link.to.id, updatedAt: new Date() }).where(eq(crmSubcategories.id, link.from.id));
      }
    } else if (!link.from && !link.to) log(`${link.label}: set (both stages are new or missing)`);
    else log(`${link.label}: set once the new stages exist`);
  }

  // One "Meeting done" (17 Dec 2026): Onboarding's demo_done stage IS the
  // meeting done, so the default pipeline's own meeting_done is archived
  // rather than handing off to it (scripts/rename-demo-done-to-meeting-done.ts
  // did the same for an existing organization). Kept while it holds records.
  const meetingDone = defaultByKey.get("meeting_done") ?? null;
  if (meetingDone?.active) {
    const [held] = await tx.select({ count: sql<number>`count(*)::int` }).from(crmRecords)
      .where(and(inOrg(crmRecords), eq(crmRecords.subcategoryId, meetingDone.id)));
    if (held?.count) log(`meeting_done (Pre-demo): WARNING holds ${held.count} record(s); left active (move them to Onboarding → Meeting done, then re-run)`);
    else {
      log("meeting_done (Pre-demo): archived (Onboarding's Meeting done replaces it)");
      if (apply) await tx.update(crmSubcategories).set({ active: false, handoffSubcategoryId: null, updatedAt: new Date() }).where(eq(crmSubcategories.id, meetingDone.id));
    }
  }

  // ---- 6. Stage tasks.
  console.log("\nStage tasks");
  const stageByKey = new Map<string, StageRow | null>([
    [CALL_REQUESTED.key, callRequestedStage],
    ...created[ONBOARDING.name].stages,
    ...created[CUSTOMERS.name].stages,
  ]);
  for (const [stageKey, tasks] of Object.entries(TASKS)) {
    const stage = stageByKey.get(stageKey) ?? null;
    const existingTitles = stage
      ? new Set((await tx.select({ title: crmStageTasks.title }).from(crmStageTasks).where(and(inOrg(crmStageTasks), eq(crmStageTasks.subcategoryId, stage.id)))).map((row) => row.title))
      : new Set<string>();
    for (const [index, task] of tasks.entries()) {
      if (existingTitles.has(task.title)) {
        log(`${stageKey}: "${task.title}" already there`);
        continue;
      }
      log(`${stageKey}: add "${task.title}" due after ${task.dueAfterMinutes >= DAY ? `${task.dueAfterMinutes / DAY} day(s)` : `${task.dueAfterMinutes} minutes`}`);
      if (apply && stage) {
        await tx.insert(crmStageTasks).values({
          organizationId: organizationId!,
          subcategoryId: stage.id,
          title: task.title,
          dueAfterMinutes: task.dueAfterMinutes,
          position: index,
        });
      }
    }
  }

  // ---- 7. Records to move by hand.
  console.log("\nOpen records in the default pipeline's later stages (reported, never moved)");
  const watched = ["meeting_done", "pilot", "customer"];
  for (const key of watched) {
    const stage = defaultByKey.get(key);
    if (!stage) {
      log(`${key}: no such stage`);
      continue;
    }
    const [row] = await tx.select({ count: sql<number>`count(*)::int` }).from(crmRecords).where(and(
      inOrg(crmRecords),
      eq(crmRecords.pipelineId, defaultPipeline.id),
      eq(crmRecords.subcategoryId, stage.id),
      ne(crmRecords.workflowState, "closed"),
    ));
    log(`${key} (${stage.name}): ${row?.count ?? 0} open record(s)`);
  }
}

const organization = await loadOrganization();
console.log(apply ? `APPLY: writing to ${organization.name} (${organization.id}).` : `DRY RUN for ${organization.name} (${organization.id}): read-only transaction, nothing is written. Add --apply to write.`);
await runInOrganization(organization.id, async () => {
  await db.transaction(async (tx) => {
    if (!apply) await tx.execute(sql`SET TRANSACTION READ ONLY`);
    await run(tx);
  });
});
console.log(apply ? "\nDone." : "\nDry run complete.");
process.exit(0);
