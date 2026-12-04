/**
 * Several CRM pipelines, owners and tasks — Phase 1 schema
 * (docs/crm/multi-pipeline-plan.md, the contract).
 *
 * Run with:  bun run scripts/add-crm-multi-pipeline.ts
 *
 * - crm_pipelines.position — order in the switcher (the default first);
 *   existing pipelines are numbered once, default = 0, the rest by age.
 * - crm_pipelines.default_owner_user_id — a record entering the pipeline gets
 *   this owner.
 * - crm_pipelines.ai_moves_stages — false = a human-run pipeline: the AI still
 *   classifies and drafts, but never changes the record's stage there.
 * - crm_subcategories.handoff_subcategory_id — reaching this stage moves the
 *   record into that stage of another pipeline (checked in code).
 * - crm_records.owner_user_id, crm_records.close_outcome
 *   ('lost' | 'churned' | 'discarded').
 * - crm_stage_tasks — task definitions per stage (inherited through
 *   crm_subcategories; still carries organization_id for queries).
 * - crm_record_tasks — task instances per record (scoped).
 * - DROP crm_events_record_pipeline_fk: a record now changes pipeline_id, and
 *   its events keep the pipeline they were written under (history).
 * - crm_classifications_validate_scope / crm_sequence_runs_validate_scope
 *   check every scoped column on INSERT, and on UPDATE only the columns that
 *   changed, so rows written before a move can still be acknowledged or
 *   cancelled after it.
 *
 * Additive and idempotent: re-running changes nothing (the position
 * backfill runs only when the column is first added). Run it before the code
 * that reads these columns is deployed.
 */
import { Client } from "pg";

const DDL = `
ALTER TABLE crm_pipelines ADD COLUMN IF NOT EXISTS position integer NOT NULL DEFAULT 0;
ALTER TABLE crm_pipelines ADD COLUMN IF NOT EXISTS default_owner_user_id uuid;
ALTER TABLE crm_pipelines ADD COLUMN IF NOT EXISTS ai_moves_stages boolean NOT NULL DEFAULT true;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_pipelines_default_owner_fk') THEN
    ALTER TABLE crm_pipelines ADD CONSTRAINT crm_pipelines_default_owner_fk
      FOREIGN KEY (default_owner_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END $$;
ALTER TABLE crm_pipelines DROP CONSTRAINT IF EXISTS crm_pipelines_position_chk;
ALTER TABLE crm_pipelines ADD CONSTRAINT crm_pipelines_position_chk CHECK (position >= 0);
CREATE INDEX IF NOT EXISTS crm_pipelines_org_position_idx ON crm_pipelines (organization_id, position);

ALTER TABLE crm_subcategories ADD COLUMN IF NOT EXISTS handoff_subcategory_id uuid;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_subcategories_handoff_fk') THEN
    ALTER TABLE crm_subcategories ADD CONSTRAINT crm_subcategories_handoff_fk
      FOREIGN KEY (handoff_subcategory_id) REFERENCES crm_subcategories(id) ON DELETE SET NULL;
  END IF;
END $$;
ALTER TABLE crm_subcategories DROP CONSTRAINT IF EXISTS crm_subcategories_handoff_not_self_chk;
ALTER TABLE crm_subcategories ADD CONSTRAINT crm_subcategories_handoff_not_self_chk
  CHECK (handoff_subcategory_id IS NULL OR handoff_subcategory_id <> id);

ALTER TABLE crm_records ADD COLUMN IF NOT EXISTS owner_user_id uuid;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_records_owner_fk') THEN
    ALTER TABLE crm_records ADD CONSTRAINT crm_records_owner_fk
      FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS crm_records_owner_idx
  ON crm_records (organization_id, owner_user_id) WHERE owner_user_id IS NOT NULL;
ALTER TABLE crm_records ADD COLUMN IF NOT EXISTS close_outcome text;
ALTER TABLE crm_records DROP CONSTRAINT IF EXISTS crm_records_close_outcome_chk;
ALTER TABLE crm_records ADD CONSTRAINT crm_records_close_outcome_chk
  CHECK (close_outcome IS NULL OR close_outcome IN ('lost', 'churned', 'discarded'));

CREATE TABLE IF NOT EXISTS crm_stage_tasks (
  organization_id uuid NOT NULL REFERENCES organizations(id),
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subcategory_id uuid NOT NULL,
  title text NOT NULL,
  due_after_minutes integer NOT NULL DEFAULT 0,
  position integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT crm_stage_tasks_subcategory_fk
    FOREIGN KEY (subcategory_id) REFERENCES crm_subcategories(id) ON DELETE CASCADE,
  CONSTRAINT crm_stage_tasks_title_chk CHECK (length(btrim(title)) > 0 AND length(title) <= 200),
  CONSTRAINT crm_stage_tasks_due_after_chk CHECK (due_after_minutes >= 0),
  CONSTRAINT crm_stage_tasks_position_chk CHECK (position >= 0)
);
CREATE INDEX IF NOT EXISTS crm_stage_tasks_organization_idx ON crm_stage_tasks (organization_id);
CREATE INDEX IF NOT EXISTS crm_stage_tasks_subcategory_idx ON crm_stage_tasks (subcategory_id, position);

CREATE TABLE IF NOT EXISTS crm_record_tasks (
  organization_id uuid NOT NULL REFERENCES organizations(id),
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  crm_record_id uuid NOT NULL,
  stage_task_id uuid,
  subcategory_id uuid,
  title text NOT NULL,
  notes text,
  assignee_user_id uuid,
  due_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'open',
  completed_at timestamptz,
  completed_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT crm_record_tasks_record_fk
    FOREIGN KEY (crm_record_id) REFERENCES crm_records(id) ON DELETE CASCADE,
  CONSTRAINT crm_record_tasks_stage_task_fk
    FOREIGN KEY (stage_task_id) REFERENCES crm_stage_tasks(id) ON DELETE SET NULL,
  CONSTRAINT crm_record_tasks_subcategory_fk
    FOREIGN KEY (subcategory_id) REFERENCES crm_subcategories(id) ON DELETE SET NULL,
  CONSTRAINT crm_record_tasks_assignee_fk
    FOREIGN KEY (assignee_user_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT crm_record_tasks_title_chk CHECK (length(btrim(title)) > 0 AND length(title) <= 200),
  CONSTRAINT crm_record_tasks_status_chk CHECK (status IN ('open', 'done', 'cancelled'))
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_record_tasks_open_stage_task_uq
  ON crm_record_tasks (crm_record_id, stage_task_id)
  WHERE status = 'open' AND stage_task_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS crm_record_tasks_org_status_due_idx
  ON crm_record_tasks (organization_id, status, due_at);
CREATE INDEX IF NOT EXISTS crm_record_tasks_record_idx ON crm_record_tasks (crm_record_id);

ALTER TABLE crm_events DROP CONSTRAINT IF EXISTS crm_events_record_pipeline_fk;

CREATE OR REPLACE FUNCTION crm_classifications_validate_scope()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  record_pipeline_id uuid;
  check_message boolean;
  check_previous boolean;
  check_proposed boolean;
  check_applied boolean;
BEGIN
  -- INSERT checks everything. UPDATE checks only what changed: a record may
  -- have moved pipeline since the row was written, and acknowledging or
  -- cancelling it must still work.
  IF TG_OP = 'INSERT' THEN
    check_message := true;
    check_previous := true;
    check_proposed := true;
    check_applied := true;
  ELSE
    check_message := NEW.message_id IS DISTINCT FROM OLD.message_id
      OR NEW.crm_record_id IS DISTINCT FROM OLD.crm_record_id;
    check_previous := NEW.previous_subcategory_id IS DISTINCT FROM OLD.previous_subcategory_id
      OR NEW.previous_category_key IS DISTINCT FROM OLD.previous_category_key
      OR NEW.crm_record_id IS DISTINCT FROM OLD.crm_record_id;
    check_proposed := NEW.proposed_subcategory_id IS DISTINCT FROM OLD.proposed_subcategory_id
      OR NEW.proposed_category_key IS DISTINCT FROM OLD.proposed_category_key
      OR NEW.crm_record_id IS DISTINCT FROM OLD.crm_record_id;
    check_applied := NEW.applied_subcategory_id IS DISTINCT FROM OLD.applied_subcategory_id
      OR NEW.applied_category_key IS DISTINCT FROM OLD.applied_category_key
      OR NEW.crm_record_id IS DISTINCT FROM OLD.crm_record_id;
  END IF;

  SELECT pipeline_id INTO record_pipeline_id
    FROM crm_records
   WHERE id = NEW.crm_record_id;

  IF check_message AND NOT EXISTS (
    SELECT 1
      FROM crm_conversation_messages message
      JOIN crm_conversations conversation ON conversation.id = message.conversation_id
     WHERE message.id = NEW.message_id
       AND message.direction = 'inbound'
       AND conversation.crm_record_id = NEW.crm_record_id
  ) THEN
    RAISE EXCEPTION 'classification message must be inbound and belong to its CRM record'
      USING ERRCODE = 'check_violation';
  END IF;

  IF check_previous AND NEW.previous_subcategory_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM crm_subcategories
     WHERE id = NEW.previous_subcategory_id
       AND pipeline_id = record_pipeline_id
       AND category_key = NEW.previous_category_key
  ) THEN
    RAISE EXCEPTION 'previous classification subcategory does not match its category and pipeline'
      USING ERRCODE = 'check_violation';
  END IF;
  IF check_proposed AND NEW.proposed_subcategory_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM crm_subcategories
     WHERE id = NEW.proposed_subcategory_id
       AND pipeline_id = record_pipeline_id
       AND category_key = NEW.proposed_category_key
  ) THEN
    RAISE EXCEPTION 'proposed classification subcategory does not match its category and pipeline'
      USING ERRCODE = 'check_violation';
  END IF;
  IF check_applied AND NEW.applied_subcategory_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM crm_subcategories
     WHERE id = NEW.applied_subcategory_id
       AND pipeline_id = record_pipeline_id
       AND category_key = NEW.applied_category_key
  ) THEN
    RAISE EXCEPTION 'applied classification subcategory does not match its category and pipeline'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION crm_sequence_runs_validate_scope()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  record_pipeline uuid;
  conversation_channel text;
  check_conversation boolean;
  check_version boolean;
  check_subcategory boolean;
  check_trigger boolean;
  check_start_step boolean;
  check_current_step boolean;
BEGIN
  -- INSERT checks everything. UPDATE checks only what changed: a record may
  -- have moved pipeline since the run started, and cancelling or completing
  -- the run must still work.
  IF TG_OP = 'INSERT' THEN
    check_conversation := true;
    check_version := true;
    check_subcategory := true;
    check_trigger := true;
    check_start_step := true;
    check_current_step := true;
  ELSE
    check_conversation := NEW.conversation_id IS DISTINCT FROM OLD.conversation_id
      OR NEW.crm_record_id IS DISTINCT FROM OLD.crm_record_id;
    check_version := NEW.sequence_version_id IS DISTINCT FROM OLD.sequence_version_id
      OR NEW.sequence_id IS DISTINCT FROM OLD.sequence_id;
    check_subcategory := NEW.subcategory_id IS DISTINCT FROM OLD.subcategory_id
      OR NEW.crm_record_id IS DISTINCT FROM OLD.crm_record_id;
    check_trigger := NEW.trigger_message_id IS DISTINCT FROM OLD.trigger_message_id
      OR NEW.conversation_id IS DISTINCT FROM OLD.conversation_id;
    check_start_step := NEW.sequence_version_id IS DISTINCT FROM OLD.sequence_version_id
      OR NEW.start_step_position IS DISTINCT FROM OLD.start_step_position;
    check_current_step := NEW.sequence_version_id IS DISTINCT FROM OLD.sequence_version_id
      OR NEW.current_step_position IS DISTINCT FROM OLD.current_step_position;
  END IF;

  IF check_conversation THEN
    SELECT channel INTO conversation_channel FROM crm_conversations
     WHERE id = NEW.conversation_id AND crm_record_id = NEW.crm_record_id;
    IF conversation_channel IS NULL THEN
      RAISE EXCEPTION 'sequence run conversation must belong to its CRM record'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF check_version AND NOT EXISTS (
    SELECT 1 FROM crm_sequence_versions
     WHERE id = NEW.sequence_version_id AND sequence_id = NEW.sequence_id AND status = 'published'
  ) THEN
    RAISE EXCEPTION 'sequence runs must pin a published version'
      USING ERRCODE = 'check_violation';
  END IF;
  IF check_subcategory THEN
    SELECT pipeline_id INTO record_pipeline FROM crm_records WHERE id = NEW.crm_record_id;
    IF NOT EXISTS (
      SELECT 1 FROM crm_subcategories WHERE id = NEW.subcategory_id AND pipeline_id = record_pipeline
    ) THEN
      RAISE EXCEPTION 'sequence run subcategory must belong to its record pipeline'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF check_trigger AND NOT EXISTS (
    SELECT 1 FROM crm_conversation_messages
     WHERE id = NEW.trigger_message_id AND conversation_id = NEW.conversation_id AND direction = 'inbound'
  ) THEN
    RAISE EXCEPTION 'sequence run trigger must be an inbound message in its conversation'
      USING ERRCODE = 'check_violation';
  END IF;
  IF check_start_step AND NOT EXISTS (
    SELECT 1 FROM crm_sequence_steps
     WHERE sequence_version_id = NEW.sequence_version_id AND position = NEW.start_step_position
  ) THEN
    RAISE EXCEPTION 'sequence run start step must exist in the pinned version'
      USING ERRCODE = 'check_violation';
  END IF;
  IF check_current_step AND NOT EXISTS (
    SELECT 1 FROM crm_sequence_steps
     WHERE sequence_version_id = NEW.sequence_version_id AND position = NEW.current_step_position
  ) THEN
    RAISE EXCEPTION 'sequence run current step must exist in the pinned version'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
`;

/** Numbers existing pipelines once: the default 0, the rest 1… by age, per organization. */
const POSITION_BACKFILL = `
WITH ordered AS (
  SELECT id,
         row_number() OVER (
           PARTITION BY organization_id
           ORDER BY is_default DESC, created_at ASC, id ASC
         ) - 1 AS position
    FROM crm_pipelines
)
UPDATE crm_pipelines p
   SET position = ordered.position
  FROM ordered
 WHERE ordered.id = p.id AND p.position IS DISTINCT FROM ordered.position;
`;

const EXPECTED_TABLES = ["crm_stage_tasks", "crm_record_tasks"] as const;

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
    const { rowCount: hadPosition } = await client.query(
      `SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'crm_pipelines' AND column_name = 'position'`,
    );
    await client.query(DDL);
    if (!hadPosition) {
      const { rowCount } = await client.query(POSITION_BACKFILL);
      console.log(`Numbered ${rowCount ?? 0} existing pipeline(s).`);
    }
    const { rows } = await client.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
      [EXPECTED_TABLES],
    );
    const missing = EXPECTED_TABLES.filter((table) => !rows.some((row) => row.table_name === table));
    if (missing.length) throw new Error(`Missing after migration: ${missing.join(", ")}`);
    const { rowCount: oldFk } = await client.query(
      "SELECT 1 FROM pg_constraint WHERE conname = 'crm_events_record_pipeline_fk'",
    );
    if (oldFk) throw new Error("crm_events_record_pipeline_fk is still present");
    await client.query("COMMIT");
    console.log("CRM multi-pipeline schema is in place.");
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
