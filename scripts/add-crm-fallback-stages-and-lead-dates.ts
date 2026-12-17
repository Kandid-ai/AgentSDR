/**
 * No lead without a sub-stage, and the follow-up date a lead names is kept.
 *
 * 1. crm_classifications.suggested_next_action_at — the day the reply asked us
 *    to follow up on ("let me get back to you mid next week"), as the
 *    classifier read it; the send makes it the record's next action
 *    (src/lib/crm/send.ts, leadNamedFollowUp.ts). Backfilled from each
 *    classification's raw model response, where it was the only copy.
 * 2. The fallback sub-stages "Interested › Other" (interested_other, held for
 *    review) and "Not interested › Other" (not_interested_other) in every
 *    organization's default pipeline (src/lib/crm/fallbackStage.ts,
 *    defaults.ts). No sequence: a lead left there after we answer comes back
 *    to Action required after its quiet days (3).
 * 3. crm_subcategories.quiet_after_days — each stage's "Bring back after N
 *    quiet days" (actionGroups.server.ts crmNoReplyNeedsNextStepSql): 3 for
 *    every stage, off (NULL) for Out of Office, Do Not Contact, Not a Fit and
 *    Left Company. Set only when the column is first added, so a re-run never
 *    undoes what someone chose in Settings.
 *
 * Matches src/lib/crm/schema.ts and src/lib/crm/defaults.ts.
 *
 * Run with:  bun run scripts/add-crm-fallback-stages-and-lead-dates.ts
 *
 * Re-runnable: IF NOT EXISTS, ON CONFLICT DO NOTHING, and the backfill only
 * fills empty dates.
 */
import { Client } from "pg";
import { DEFAULT_SUBCATEGORIES, defaultSubcategoryKey } from "../src/lib/crm/defaults";
import { FALLBACK_STAGE_KEYS } from "../src/lib/crm/fallbackStage";
import { NO_REPLY_NEXT_STEP_DAYS, QUIET_RULE_OFF_STAGE_KEYS } from "../src/lib/crm/actionGroups";

const FALLBACK_KEYS = new Set([FALLBACK_STAGE_KEYS.interested[0], FALLBACK_STAGE_KEYS.not_interested[0]]);
const FALLBACK_STAGES = DEFAULT_SUBCATEGORIES.filter((entry) => FALLBACK_KEYS.has(defaultSubcategoryKey(entry)));

/** The classifier's suggestedNextActionAt from a stored OpenRouter response, if any. */
function suggestedFrom(response: unknown): string | null {
  const message = (response as { choices?: Array<{ message?: { content?: unknown; tool_calls?: Array<{ function?: { arguments?: unknown } }> } }> })
    ?.choices?.[0]?.message;
  const candidates = [message?.tool_calls?.[0]?.function?.arguments, message?.content];
  for (const candidate of candidates) {
    if (typeof candidate !== "string") continue;
    try {
      const value = (JSON.parse(candidate) as { suggestedNextActionAt?: unknown }).suggestedNextActionAt;
      if (typeof value === "string" && !Number.isNaN(Date.parse(value))) return value;
    } catch {
      // Not JSON: nothing to read.
    }
  }
  return null;
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set — check .env.local");
  if (FALLBACK_STAGES.length !== 2) throw new Error("defaults.ts must define interested_other and not_interested_other");
  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_SSL === "disable" ? false : { rejectUnauthorized: false },
  });
  await client.connect();
  try {
    await client.query("SET lock_timeout = '5s'");
    await client.query("SET statement_timeout = '5min'");
    await client.query("BEGIN");
    await client.query("ALTER TABLE crm_classifications ADD COLUMN IF NOT EXISTS suggested_next_action_at timestamptz");

    const { rows: quietColumn } = await client.query(
      "SELECT 1 FROM information_schema.columns WHERE table_name = 'crm_subcategories' AND column_name = 'quiet_after_days'",
    );
    let quietOff = 0;
    if (!quietColumn.length) {
      await client.query(`ALTER TABLE crm_subcategories ADD COLUMN quiet_after_days integer DEFAULT ${NO_REPLY_NEXT_STEP_DAYS}`);
      await client.query(
        "ALTER TABLE crm_subcategories ADD CONSTRAINT crm_subcategories_quiet_after_days_chk CHECK (quiet_after_days IS NULL OR quiet_after_days > 0)",
      );
      const off = await client.query("UPDATE crm_subcategories SET quiet_after_days = NULL WHERE key = ANY($1)", [QUIET_RULE_OFF_STAGE_KEYS]);
      quietOff = off.rowCount ?? 0;
    }

    const { rows: pipelines } = await client.query<{ id: string }>("SELECT id FROM crm_pipelines WHERE is_default");
    let stagesAdded = 0;
    for (const pipeline of pipelines) {
      for (const entry of FALLBACK_STAGES) {
        const result = await client.query(
          `INSERT INTO crm_subcategories
             (pipeline_id, category_key, key, name, description, classification_guidance, sort_order, stage_rank, review_required, active, quiet_after_days)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, true, ${NO_REPLY_NEXT_STEP_DAYS})
           ON CONFLICT DO NOTHING`,
          [pipeline.id, entry.categoryKey, defaultSubcategoryKey(entry), entry.name, entry.description,
            entry.classificationGuidance, entry.sortOrder, entry.stageRank, entry.reviewRequired ?? false],
        );
        stagesAdded += result.rowCount ?? 0;
      }
    }

    const { rows: readings } = await client.query<{ id: string; response: unknown }>(
      "SELECT id, response FROM crm_classifications WHERE suggested_next_action_at IS NULL AND response IS NOT NULL",
    );
    let datesFilled = 0;
    for (const reading of readings) {
      const suggested = suggestedFrom(reading.response);
      if (!suggested) continue;
      await client.query("UPDATE crm_classifications SET suggested_next_action_at = $2 WHERE id = $1", [reading.id, suggested]);
      datesFilled += 1;
    }
    await client.query("COMMIT");
    console.log(`fallback stages added: ${stagesAdded} (default pipelines: ${pipelines.length})`);
    console.log(`classification dates filled: ${datesFilled} of ${readings.length} read`);
    console.log(quietColumn.length ? "quiet_after_days: already present, left as it is" : `quiet_after_days: added (default ${NO_REPLY_NEXT_STEP_DAYS}), off for ${quietOff} stages`);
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
