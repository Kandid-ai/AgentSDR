/**
 * Each stage says what happens when a lead in it has nothing left to do
 * (Dec 2026): after its quiet_after_days with nothing planned and nothing
 * happening → 'bring_back' (Action required), 'close' (lost / "No response")
 * or 'loop' (the Long-term loop starts). This replaces the per-sequence
 * "then" sequence and finish_action, which are cleared here so a finished
 * sequence no longer chains straight into the loop: the stage's rule decides,
 * after the stage's days.
 *
 * Choices carried over from what each stage's sequence did:
 *   continued with a sequence (the Long-term loop) → loop
 *   finish_action 'close' (Left Company, Not a Fit) → close
 *   everything else → bring_back
 * Do Not Contact closes; Out of Office brings back (a return day the notice
 * named counts as planned, so it waits for it). Every stage gets days: the
 * ones it had, else 3. The Long-term loop sequence's own stage choice is
 * irrelevant: a record in the loop keeps its stage, whose choice is 'loop'.
 *
 * Matches src/lib/crm/schema.ts.
 *
 * Run with:  bun run scripts/add-crm-stage-when-quiet.ts
 *
 * Re-runnable: the carry-over runs only when the column is first added.
 */
import { Client } from "pg";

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
    const { rows: existing } = await client.query(
      "SELECT 1 FROM information_schema.columns WHERE table_name = 'crm_subcategories' AND column_name = 'when_quiet'",
    );
    if (existing.length) {
      console.log("when_quiet already present; nothing to carry over.");
      await client.query("COMMIT");
      return;
    }
    await client.query("ALTER TABLE crm_subcategories ADD COLUMN when_quiet text NOT NULL DEFAULT 'bring_back'");
    await client.query("ALTER TABLE crm_subcategories ADD CONSTRAINT crm_subcategories_when_quiet_chk CHECK (when_quiet IN ('bring_back', 'close', 'loop'))");

    const loop = await client.query<{ name: string }>(
      `UPDATE crm_subcategories s SET when_quiet = 'loop', updated_at = now()
         FROM crm_subcategory_sequence_assignments a JOIN crm_sequences q ON q.id = a.sequence_id
        WHERE a.subcategory_id = s.id AND q.then_sequence_id IS NOT NULL
        RETURNING s.name`,
    );
    const close = await client.query<{ name: string }>(
      `UPDATE crm_subcategories s SET when_quiet = 'close', updated_at = now()
         FROM crm_subcategory_sequence_assignments a JOIN crm_sequences q ON q.id = a.sequence_id
        WHERE a.subcategory_id = s.id AND q.then_sequence_id IS NULL AND q.finish_action = 'close'
        RETURNING s.name`,
    );
    const dnc = await client.query<{ name: string }>(
      "UPDATE crm_subcategories SET when_quiet = 'close', updated_at = now() WHERE key = 'do_not_contact' RETURNING name",
    );
    const days = await client.query<{ name: string }>(
      `UPDATE crm_subcategories SET quiet_after_days = 3, updated_at = now()
        WHERE quiet_after_days IS NULL
        RETURNING name`,
    );
    const unchained = await client.query(
      "UPDATE crm_sequences SET then_sequence_id = NULL, finish_action = 'bring_back', updated_at = now() WHERE then_sequence_id IS NOT NULL OR finish_action <> 'bring_back'",
    );
    await client.query("COMMIT");
    console.log(`loop: ${loop.rows.map((row) => row.name).join(", ") || "none"}`);
    console.log(`close: ${[...close.rows, ...dnc.rows].map((row) => row.name).join(", ") || "none"}`);
    console.log(`3 days given to: ${days.rows.map((row) => row.name).join(", ") || "none"}`);
    console.log(`sequences no longer chaining or closing on their own: ${unchained.rowCount}`);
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
