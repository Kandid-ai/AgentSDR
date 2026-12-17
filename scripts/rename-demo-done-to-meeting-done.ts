/**
 * One "Meeting done" stage, not two (17 Dec 2026).
 *
 * The pipeline template (scripts/apply-crm-pipeline-template.ts) left an
 * organization with two stages for the same step: Pre-demo "Meeting Done",
 * which only handed every lead off to Onboarding "Demo done" (so it never held
 * anyone), and "Demo done" itself. There is no separate demo: the meeting IS
 * the demo. So, for one organization:
 *
 *  1. Onboarding's `demo_done` stage is renamed "Meeting done" (its key stays
 *     `demo_done`: code, links and history refer to it). Its leads stay where
 *     they are: nothing moves, no sequence starts, no task changes.
 *  2. Pre-demo's `meeting_done` stage loses its hand-off and is archived
 *     (active = false, as Settings does), so nothing can be put there again.
 *     Refused while it holds a record.
 *  3. The sequence "Demo done: recap and next step" is renamed
 *     "Meeting done: recap and next step".
 *
 * Run with:
 *   bun run --conditions=react-server scripts/rename-demo-done-to-meeting-done.ts --org <organizationId> [--apply]
 *
 * Default is a DRY RUN inside a READ ONLY transaction. --apply writes in ONE
 * transaction. Safe to re-run: each step compares before writing.
 */
import postgres from "postgres";
import { and, count, eq, sql } from "drizzle-orm";
import { db } from "../src/lib/db";
import { crmPipelines, crmRecords, crmSequences, crmSubcategories } from "../src/lib/crm/schema";
import { inOrg, runInOrganization } from "../src/lib/tenancy/scope";

const ONBOARDING_KEY = "demo_done";
const NEW_NAME = "Meeting done";
const NEW_DESCRIPTION = "The meeting took place: recap what was agreed and get the next step done.";
const OLD_KEY = "meeting_done";
const OLD_SEQUENCE_NAME = "Demo done: recap and next step";
const NEW_SEQUENCE_NAME = "Meeting done: recap and next step";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const orgFlag = args.indexOf("--org");
const organizationId = orgFlag >= 0 ? args[orgFlag + 1] : undefined;
if (!organizationId) {
  console.error("Usage: bun run --conditions=react-server scripts/rename-demo-done-to-meeting-done.ts --org <organizationId> [--apply]");
  process.exit(1);
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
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

async function stagesByKey(tx: Tx, key: string) {
  return tx
    .select({ stage: crmSubcategories, pipelineName: crmPipelines.name })
    .from(crmSubcategories)
    .innerJoin(crmPipelines, eq(crmPipelines.id, crmSubcategories.pipelineId))
    .where(and(inOrg(crmPipelines), eq(crmSubcategories.key, key)));
}

async function recordsIn(tx: Tx, subcategoryId: string): Promise<number> {
  const [row] = await tx.select({ total: count() }).from(crmRecords)
    .where(and(inOrg(crmRecords), eq(crmRecords.subcategoryId, subcategoryId)));
  return Number(row?.total ?? 0);
}

async function run(tx: Tx): Promise<void> {
  // 1. Rename Onboarding's demo_done.
  console.log(`\n1. Stage "${ONBOARDING_KEY}" → "${NEW_NAME}"`);
  const onboarding = await stagesByKey(tx, ONBOARDING_KEY);
  if (!onboarding.length) log(`no stage with key ${ONBOARDING_KEY}; skipped`);
  for (const { stage, pipelineName } of onboarding) {
    const n = await recordsIn(tx, stage.id);
    if (stage.name === NEW_NAME) log(`${pipelineName}: already "${NEW_NAME}" (${n} leads)`);
    else {
      log(`${pipelineName}: "${stage.name}" → "${NEW_NAME}" (${n} leads stay where they are)`);
      if (apply) {
        await tx.update(crmSubcategories)
          .set({ name: NEW_NAME, description: stage.description ?? NEW_DESCRIPTION, updatedAt: new Date() })
          .where(eq(crmSubcategories.id, stage.id));
      }
    }
  }

  // 2. Archive Pre-demo's meeting_done, which only handed leads off.
  console.log(`\n2. Archive the old "${OLD_KEY}" stage`);
  const old = await stagesByKey(tx, OLD_KEY);
  if (!old.length) log(`no stage with key ${OLD_KEY}; skipped`);
  for (const { stage, pipelineName } of old) {
    const n = await recordsIn(tx, stage.id);
    if (n > 0) throw new Error(`${pipelineName} "${stage.name}" still holds ${n} lead(s); move them first. Nothing was written.`);
    if (!stage.active && !stage.handoffSubcategoryId) { log(`${pipelineName}: already archived, no hand-off`); continue; }
    log(`${pipelineName} "${stage.name}": ${stage.handoffSubcategoryId ? "hand-off removed, " : ""}archived (0 leads)`);
    if (apply) {
      await tx.update(crmSubcategories)
        .set({ active: false, handoffSubcategoryId: null, updatedAt: new Date() })
        .where(eq(crmSubcategories.id, stage.id));
    }
  }

  // 3. Rename the recap sequence.
  console.log(`\n3. Sequence "${OLD_SEQUENCE_NAME}" → "${NEW_SEQUENCE_NAME}"`);
  const sequences = await tx.select({ id: crmSequences.id, name: crmSequences.name }).from(crmSequences)
    .where(and(inOrg(crmSequences), eq(crmSequences.name, OLD_SEQUENCE_NAME)));
  if (!sequences.length) log("not found (already renamed, or never created); skipped");
  for (const sequence of sequences) {
    log(`${sequence.id}: renamed`);
    if (apply) await tx.update(crmSequences).set({ name: NEW_SEQUENCE_NAME, updatedAt: new Date() }).where(eq(crmSequences.id, sequence.id));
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
