/**
 * Bring one organization's "Call requested" stage up to the stock setup
 * (src/lib/crm/callRequested.ts; docs/crm/action-required.mdx, "Call requested"):
 *
 *  1. its classification guidance — what tells the AI to pick it (set when
 *     empty; a different, customised text is shown and kept unless --force);
 *  2. Meeting Requested's guidance, only while it is still the old stock text
 *     ("… book, schedule, or arrange a call or meeting …"), so that phone
 *     requests point at Call requested instead;
 *  3. the stage task "Call them", due 15 minutes after entering (created when
 *     missing; an existing one with another delay is set to 15 minutes).
 *
 * Every pipeline of the organization that has a `call_requested` stage is
 * covered (the template puts it in the default "Pre-demo" one:
 * scripts/apply-crm-pipeline-template.ts). Nothing is created for a pipeline
 * without that stage.
 *
 * Run with:
 *   bun run --conditions=react-server scripts/set-call-requested-guidance.ts --org <organizationId> [--force] [--apply]
 * (--conditions=react-server because src/lib/tenancy/scope imports server-only.)
 *
 * Default is a DRY RUN inside a READ ONLY transaction: the intended changes are
 * printed and the database refuses any write. --apply writes in ONE
 * transaction. Safe to re-run: each step compares before writing.
 */
import postgres from "postgres";
import { and, asc, eq, max, sql } from "drizzle-orm";
import { db } from "../src/lib/db";
import {
  CALL_REQUESTED_GUIDANCE,
  CALL_REQUESTED_STAGE_KEY,
  CALL_TASK_DUE_MINUTES,
  CALL_TASK_TITLE,
  MEETING_REQUESTED_GUIDANCE,
  PREVIOUS_MEETING_REQUESTED_GUIDANCE,
} from "../src/lib/crm/callRequested";
import { crmPipelines, crmStageTasks, crmSubcategories } from "../src/lib/crm/schema";
import { inOrg, runInOrganization } from "../src/lib/tenancy/scope";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const force = args.includes("--force");
const orgFlag = args.indexOf("--org");
const organizationId = orgFlag >= 0 ? args[orgFlag + 1] : undefined;
if (!organizationId) {
  console.error("Usage: bun run --conditions=react-server scripts/set-call-requested-guidance.ts --org <organizationId> [--force] [--apply]");
  process.exit(1);
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const log = (line: string) => console.log(`  ${line}`);
const short = (text: string | null) => (text ? `"${text.length > 90 ? `${text.slice(0, 89)}…` : text}"` : "(empty)");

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

async function run(tx: Tx): Promise<void> {
  const pipelines = await tx.select().from(crmPipelines).where(inOrg(crmPipelines)).orderBy(asc(crmPipelines.position));
  let found = 0;
  for (const pipeline of pipelines) {
    const stages = await tx.select().from(crmSubcategories).where(eq(crmSubcategories.pipelineId, pipeline.id));
    const callRequested = stages.find((stage) => stage.key === CALL_REQUESTED_STAGE_KEY);
    if (!callRequested) continue;
    found += 1;
    console.log(`\nPipeline "${pipeline.name}" (${pipeline.id}), stage "${callRequested.name}" (${callRequested.id}, rank ${callRequested.stageRank ?? "none"}${callRequested.active ? "" : ", ARCHIVED"})`);

    // 1. Its guidance.
    const current = callRequested.classificationGuidance?.trim() || null;
    if (current === CALL_REQUESTED_GUIDANCE) log("guidance: already the stock text");
    else if (current && !force) {
      log(`guidance: customised, left alone (add --force to replace): ${short(current)}`);
    } else {
      log(`guidance: ${current ? "replace (--force)" : "set"}: ${short(current)} -> ${short(CALL_REQUESTED_GUIDANCE)}`);
      if (apply) {
        await tx.update(crmSubcategories).set({ classificationGuidance: CALL_REQUESTED_GUIDANCE, updatedAt: new Date() })
          .where(eq(crmSubcategories.id, callRequested.id));
      }
    }

    // 2. Meeting Requested's, while it still reads "a call or meeting".
    const meetingRequested = stages.find((stage) => stage.key === "meeting_requested");
    if (!meetingRequested) log("meeting_requested: no such stage");
    else if (meetingRequested.classificationGuidance?.trim() === MEETING_REQUESTED_GUIDANCE) log("meeting_requested guidance: already points phone requests at Call requested");
    else if (meetingRequested.classificationGuidance?.trim() === PREVIOUS_MEETING_REQUESTED_GUIDANCE) {
      log(`meeting_requested guidance: old stock text -> ${short(MEETING_REQUESTED_GUIDANCE)}`);
      if (apply) {
        await tx.update(crmSubcategories).set({ classificationGuidance: MEETING_REQUESTED_GUIDANCE, updatedAt: new Date() })
          .where(eq(crmSubcategories.id, meetingRequested.id));
      }
    } else log(`meeting_requested guidance: customised, left alone: ${short(meetingRequested.classificationGuidance)}`);

    // 3. The "Call them" task.
    const tasks = await tx.select().from(crmStageTasks)
      .where(and(inOrg(crmStageTasks), eq(crmStageTasks.subcategoryId, callRequested.id)));
    const task = tasks.find((row) => row.title.trim().toLowerCase() === CALL_TASK_TITLE.toLowerCase());
    if (!task) {
      log(`task: add "${CALL_TASK_TITLE}" due ${CALL_TASK_DUE_MINUTES} minutes after entering`);
      if (apply) {
        const [{ last } = { last: null }] = await tx.select({ last: max(crmStageTasks.position) }).from(crmStageTasks)
          .where(and(inOrg(crmStageTasks), eq(crmStageTasks.subcategoryId, callRequested.id)));
        await tx.insert(crmStageTasks).values({
          organizationId: organizationId!,
          subcategoryId: callRequested.id,
          title: CALL_TASK_TITLE,
          dueAfterMinutes: CALL_TASK_DUE_MINUTES,
          position: last === null ? 0 : Number(last) + 1,
        });
      }
    } else {
      const changes: Partial<typeof crmStageTasks.$inferInsert> = {};
      if (task.dueAfterMinutes !== CALL_TASK_DUE_MINUTES) changes.dueAfterMinutes = CALL_TASK_DUE_MINUTES;
      if (!task.active) changes.active = true;
      if (!Object.keys(changes).length) log(`task: "${task.title}" already due after ${CALL_TASK_DUE_MINUTES} minutes`);
      else {
        log(`task: "${task.title}" ${changes.dueAfterMinutes !== undefined ? `due ${task.dueAfterMinutes} -> ${CALL_TASK_DUE_MINUTES} minutes` : ""}${changes.active ? " reactivate" : ""}`);
        if (apply) await tx.update(crmStageTasks).set({ ...changes, updatedAt: new Date() }).where(eq(crmStageTasks.id, task.id));
      }
    }
    const others = tasks.filter((row) => row !== task && row.active);
    if (others.length) log(`other active tasks on this stage (left alone): ${others.map((row) => `"${row.title}"`).join(", ")}`);
  }
  if (!found) {
    console.log(`\nNo pipeline of this organization has a "${CALL_REQUESTED_STAGE_KEY}" stage. Run scripts/apply-crm-pipeline-template.ts first, or add the stage in Settings with that key.`);
  }
  const [{ count } = { count: 0 }] = await tx.select({ count: sql<number>`count(*)::int` }).from(crmPipelines).where(inOrg(crmPipelines));
  if (!count) console.log("This organization has no CRM pipeline yet (created lazily on first use); a new one starts with Call Requested already set up.");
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
