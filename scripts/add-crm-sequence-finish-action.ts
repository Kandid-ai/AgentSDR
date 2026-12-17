/**
 * One rule for leads nobody is working on (Dec 2026): a lead comes back to
 * Action required when nothing is planned and nothing has happened for its
 * stage's N days (crm_subcategories.quiet_after_days). This migration:
 *
 * 1. crm_sequences.finish_action — what happens when a sequence's follow-ups
 *    run out and it does not continue with another sequence (then_sequence_id):
 *    'bring_back' (default: the lead returns to Action required after the
 *    stage's days) or 'close' (closed as "No response" once quiet,
 *    src/lib/crm/finishedClose.ts).
 * 2. "Flag as stuck after N days" folds into the one rule: each stage's
 *    stale_after_days becomes its quiet_after_days, and stale_after_days is
 *    cleared (the setting is gone from the UI).
 * 3. The agreed choices: the sequences on Left Company and Not a Fit close
 *    their leads; every other sequence keeps its loop or brings leads back.
 *
 * Matches src/lib/crm/schema.ts.
 *
 * Run with:  bun run scripts/add-crm-sequence-finish-action.ts
 *
 * Re-runnable: IF NOT EXISTS; steps 2 and 3 only touch rows not done yet.
 */
import { Client } from "pg";

const CLOSE_STAGE_KEYS = ["left_company", "not_a_fit"];

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set — check .env.local");
  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_SSL === "disable" ? false : { rejectUnauthorized: false },
  });
  await client.connect();
  try {
    await client.query("SET lock_timeout = '5s'");
    await client.query("SET statement_timeout = '2min'");
    await client.query("BEGIN");
    await client.query("ALTER TABLE crm_sequences ADD COLUMN IF NOT EXISTS finish_action text NOT NULL DEFAULT 'bring_back'");
    await client.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_sequences_finish_action_chk') THEN
        ALTER TABLE crm_sequences ADD CONSTRAINT crm_sequences_finish_action_chk CHECK (finish_action IN ('bring_back', 'close'));
      END IF;
    END $$`);

    const moved = await client.query<{ name: string; days: number }>(
      `UPDATE crm_subcategories SET quiet_after_days = stale_after_days, stale_after_days = NULL, updated_at = now()
        WHERE stale_after_days IS NOT NULL
        RETURNING name, quiet_after_days AS days`,
    );

    const closing = await client.query<{ name: string }>(
      `UPDATE crm_sequences q SET finish_action = 'close', updated_at = now()
        FROM crm_subcategory_sequence_assignments a
        JOIN crm_subcategories s ON s.id = a.subcategory_id
       WHERE a.sequence_id = q.id AND s.key = ANY($1) AND q.then_sequence_id IS NULL AND q.finish_action <> 'close'
       RETURNING q.name`,
      [CLOSE_STAGE_KEYS],
    );
    await client.query("COMMIT");
    console.log(`finish_action: present (default bring_back)`);
    console.log(`stuck days moved into reminder days: ${moved.rows.map((row) => `${row.name} ${row.days}`).join(", ") || "none"}`);
    console.log(`sequences set to close: ${closing.rows.map((row) => row.name).join(", ") || "none"}`);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
