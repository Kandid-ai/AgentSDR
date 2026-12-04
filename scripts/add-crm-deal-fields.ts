/**
 * Deal fields and days in stage (docs/crm/deal-fields-plan.md, the contract).
 *
 * Run with:  bun run scripts/add-crm-deal-fields.ts
 *
 * - crm_records.custom jsonb NOT NULL DEFAULT '{}' — deal field values by key.
 * - crm_records.stage_entered_at timestamptz — set to now whenever
 *   subcategory_id changes (src/lib/crm/records.ts stageEnteredAtOnWrite,
 *   operations.ts). Backfilled ONCE, when the column is first added: the
 *   newest of the record's stage events (`stage.moved`, a `classification.*`
 *   event that changed the stage, `record.pipeline_moved`), else the record's
 *   updated_at.
 * - crm_subcategories.stale_after_days integer NULL CHECK (> 0) — the stage's
 *   "Flag as stuck after N days" limit.
 * - crm_record_fields (scoped) — the organization's deal fields: key
 *   (`x_<slug>`, immutable, unique per organization), name, type, config,
 *   pipeline_ids (null = every pipeline), fill_on_stage_id (date fields: set
 *   to today on entering that stage when empty), position, archived_at.
 *
 * Additive, idempotent (DDL guarded; the backfill runs only when
 * stage_entered_at is first added) and in one transaction. Run it before the
 * code that reads these columns is deployed.
 */
import { Client } from "pg";

const DDL = `
ALTER TABLE crm_records ADD COLUMN IF NOT EXISTS custom jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE crm_records DROP CONSTRAINT IF EXISTS crm_records_custom_object_chk;
ALTER TABLE crm_records ADD CONSTRAINT crm_records_custom_object_chk CHECK (jsonb_typeof(custom) = 'object');
ALTER TABLE crm_records ADD COLUMN IF NOT EXISTS stage_entered_at timestamptz;

ALTER TABLE crm_subcategories ADD COLUMN IF NOT EXISTS stale_after_days integer;
ALTER TABLE crm_subcategories DROP CONSTRAINT IF EXISTS crm_subcategories_stale_after_days_chk;
ALTER TABLE crm_subcategories ADD CONSTRAINT crm_subcategories_stale_after_days_chk
  CHECK (stale_after_days IS NULL OR stale_after_days > 0);

CREATE TABLE IF NOT EXISTS crm_record_fields (
  organization_id uuid NOT NULL REFERENCES organizations(id),
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL,
  name text NOT NULL,
  type text NOT NULL,
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  pipeline_ids uuid[],
  fill_on_stage_id uuid,
  position double precision NOT NULL DEFAULT 0,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT crm_record_fields_fill_on_stage_fk
    FOREIGN KEY (fill_on_stage_id) REFERENCES crm_subcategories(id) ON DELETE SET NULL,
  CONSTRAINT crm_record_fields_key_chk CHECK (key ~ '^x_[a-z0-9_]{1,60}$'),
  CONSTRAINT crm_record_fields_name_chk CHECK (length(btrim(name)) > 0 AND length(name) <= 80),
  CONSTRAINT crm_record_fields_type_chk
    CHECK (type IN ('text', 'long_text', 'number', 'money', 'date', 'url', 'select')),
  CONSTRAINT crm_record_fields_config_chk CHECK (jsonb_typeof(config) = 'object'),
  CONSTRAINT crm_record_fields_pipelines_chk CHECK (pipeline_ids IS NULL OR cardinality(pipeline_ids) > 0),
  CONSTRAINT crm_record_fields_fill_on_stage_type_chk CHECK (fill_on_stage_id IS NULL OR type = 'date')
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_record_fields_org_key_uq ON crm_record_fields (organization_id, key);
CREATE INDEX IF NOT EXISTS crm_record_fields_org_position_idx ON crm_record_fields (organization_id, position);
CREATE INDEX IF NOT EXISTS crm_record_fields_fill_on_stage_idx
  ON crm_record_fields (fill_on_stage_id) WHERE fill_on_stage_id IS NOT NULL;
`;

/**
 * When each record entered its current stage, from its own history: the
 * newest event that put it in a stage — a stage move, a pipeline move, or a
 * classification event whose from/to stage differ — else updated_at.
 */
const STAGE_ENTERED_BACKFILL = `
UPDATE crm_records r
   SET stage_entered_at = coalesce((
         SELECT max(e.created_at) FROM crm_events e
          WHERE e.crm_record_id = r.id
            AND (
              e.event_type IN ('stage.moved', 'record.pipeline_moved')
              OR (e.event_type LIKE 'classification.%'
                  AND (e.to_data ->> 'subcategoryId') IS DISTINCT FROM (e.from_data ->> 'subcategoryId'))
            )
       ), r.updated_at)
 WHERE r.stage_entered_at IS NULL
`;

const EXPECTED_COLUMNS: Array<[string, string]> = [
  ["crm_records", "custom"],
  ["crm_records", "stage_entered_at"],
  ["crm_subcategories", "stale_after_days"],
  ["crm_record_fields", "fill_on_stage_id"],
];

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set — check .env.local");
  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_SSL === "disable" ? false : { rejectUnauthorized: false },
  });
  await client.connect();
  try {
    await client.query("SET lock_timeout = '5s'");
    await client.query("SET statement_timeout = '5min'");
    await client.query("BEGIN");
    const { rowCount: hadStageEnteredAt } = await client.query(
      `SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'crm_records' AND column_name = 'stage_entered_at'`,
    );
    await client.query(DDL);
    if (!hadStageEnteredAt) {
      const { rowCount } = await client.query(STAGE_ENTERED_BACKFILL);
      console.log(`Backfilled stage_entered_at on ${rowCount ?? 0} record(s).`);
    } else {
      console.log("stage_entered_at already existed; backfill skipped.");
    }
    for (const [table, column] of EXPECTED_COLUMNS) {
      const { rowCount } = await client.query(
        `SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2`,
        [table, column],
      );
      if (!rowCount) throw new Error(`Missing after migration: ${table}.${column}`);
    }
    await client.query("COMMIT");
    console.log("CRM deal fields schema is in place.");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
