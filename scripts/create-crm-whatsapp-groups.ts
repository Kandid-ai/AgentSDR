/**
 * Customer WhatsApp groups — the schema for phase 1 of
 * docs/crm/whatsapp-groups-plan.md (the "Decided (7 Dec 2026)" section).
 *
 * Run with:  bun run --conditions=react-server scripts/create-crm-whatsapp-groups.ts
 *
 * - calling_stations.purpose ('outreach' | 'customer', default 'outreach') and
 *   group_admins (our people added to every group a customer number creates,
 *   made admin). A customer number never calls or does outreach.
 * - crm_whatsapp_groups — one customer's group per CRM record (a live one, or
 *   the "no group" decision; failed ones may be retried).
 * - crm_whatsapp_group_members — who is (meant to be) in it, and what
 *   WhatsApp answered for each.
 * - station_group_jobs — the call worker's queue of group actions (create,
 *   add), claimed like station_message_jobs.
 *
 * Additive and idempotent: re-running changes nothing. Run it before the code
 * that reads these columns is deployed (the station claims filter on
 * calling_stations.purpose). Drizzle: src/lib/calls/schema.ts (callingStations,
 * crmWhatsappGroups, crmWhatsappGroupMembers, stationGroupJobs); tenancy:
 * src/lib/tenancy/registry.ts; drizzle.config.ts OWNED_TABLES.
 */
import { Client } from "pg";

/** ADD CONSTRAINT has no IF NOT EXISTS: guard it on pg_constraint. */
function constraint(table: string, name: string, definition: string): string {
  return `DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = '${name}') THEN
      ALTER TABLE ${table} ADD CONSTRAINT ${name} ${definition};
    END IF;
  END $$`;
}

const STATEMENTS = [
  // --- calling_stations -----------------------------------------------------
  `ALTER TABLE calling_stations ADD COLUMN IF NOT EXISTS purpose text NOT NULL DEFAULT 'outreach'`,
  `ALTER TABLE calling_stations ADD COLUMN IF NOT EXISTS group_admins jsonb NOT NULL DEFAULT '[]'::jsonb`,
  constraint("calling_stations", "calling_stations_purpose_chk", `CHECK (purpose IN ('outreach', 'customer'))`),

  // --- crm_whatsapp_groups --------------------------------------------------
  `CREATE TABLE IF NOT EXISTS crm_whatsapp_groups (
     organization_id uuid NOT NULL REFERENCES organizations(id),
     id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
     crm_record_id uuid NOT NULL REFERENCES crm_records(id) ON DELETE CASCADE,
     station_id uuid REFERENCES calling_stations(id) ON DELETE SET NULL,
     name text NOT NULL,
     provider_chat_id text,
     invite_code text,
     status text NOT NULL DEFAULT 'queued',
     error text,
     created_by_user_id text,
     created_at timestamptz NOT NULL DEFAULT now(),
     updated_at timestamptz NOT NULL DEFAULT now(),
     CONSTRAINT crm_whatsapp_groups_status_chk
       CHECK (status IN ('queued', 'creating', 'active', 'failed', 'uncertain', 'skipped'))
   )`,
  `CREATE INDEX IF NOT EXISTS crm_whatsapp_groups_organization_idx ON crm_whatsapp_groups (organization_id)`,
  `CREATE INDEX IF NOT EXISTS crm_whatsapp_groups_record_idx ON crm_whatsapp_groups (crm_record_id)`,
  // WhatsApp's group id is a provider identity: unique across organizations.
  `CREATE UNIQUE INDEX IF NOT EXISTS crm_whatsapp_groups_provider_chat_uq
     ON crm_whatsapp_groups (provider_chat_id) WHERE provider_chat_id IS NOT NULL`,
  // One live group (or a "no group") per record; failed ones may be retried.
  `CREATE UNIQUE INDEX IF NOT EXISTS crm_whatsapp_groups_record_live_uq
     ON crm_whatsapp_groups (crm_record_id) WHERE status <> 'failed'`,

  // --- crm_whatsapp_group_members -------------------------------------------
  `CREATE TABLE IF NOT EXISTS crm_whatsapp_group_members (
     organization_id uuid NOT NULL REFERENCES organizations(id),
     id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
     group_id uuid NOT NULL REFERENCES crm_whatsapp_groups(id) ON DELETE CASCADE,
     phone text NOT NULL,
     name text,
     person_id uuid REFERENCES people(id) ON DELETE SET NULL,
     side text NOT NULL,
     admin boolean NOT NULL DEFAULT false,
     status text NOT NULL DEFAULT 'pending',
     code integer,
     created_at timestamptz NOT NULL DEFAULT now(),
     updated_at timestamptz NOT NULL DEFAULT now(),
     CONSTRAINT crm_whatsapp_group_members_group_phone_uq UNIQUE (group_id, phone),
     CONSTRAINT crm_whatsapp_group_members_side_chk CHECK (side IN ('ours', 'theirs')),
     CONSTRAINT crm_whatsapp_group_members_status_chk
       CHECK (status IN ('pending', 'added', 'invite_needed', 'not_on_whatsapp', 'failed', 'left', 'removed'))
   )`,
  `CREATE INDEX IF NOT EXISTS crm_whatsapp_group_members_organization_idx ON crm_whatsapp_group_members (organization_id)`,

  // --- station_group_jobs ---------------------------------------------------
  `CREATE TABLE IF NOT EXISTS station_group_jobs (
     organization_id uuid NOT NULL REFERENCES organizations(id),
     id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
     station_id uuid NOT NULL,
     group_id uuid NOT NULL REFERENCES crm_whatsapp_groups(id) ON DELETE CASCADE,
     kind text NOT NULL,
     payload jsonb NOT NULL,
     status text NOT NULL DEFAULT 'queued',
     attempts integer NOT NULL DEFAULT 0,
     claimed_by text,
     claimed_at timestamptz,
     done_at timestamptz,
     error text,
     created_at timestamptz NOT NULL DEFAULT now(),
     CONSTRAINT station_group_jobs_station_fk FOREIGN KEY (station_id) REFERENCES calling_stations(id) ON DELETE CASCADE,
     CONSTRAINT station_group_jobs_kind_chk CHECK (kind IN ('create', 'add')),
     CONSTRAINT station_group_jobs_status_chk CHECK (status IN ('queued', 'claimed', 'done', 'failed'))
   )`,
  `CREATE INDEX IF NOT EXISTS station_group_jobs_organization_idx ON station_group_jobs (organization_id)`,
  `CREATE INDEX IF NOT EXISTS station_group_jobs_queue_idx
     ON station_group_jobs (station_id, created_at) WHERE status IN ('queued', 'claimed')`,
];

const EXPECTED_TABLES = ["crm_whatsapp_groups", "crm_whatsapp_group_members", "station_group_jobs"] as const;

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
    for (const statement of STATEMENTS) await client.query(statement);
    const { rows } = await client.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
      [EXPECTED_TABLES],
    );
    const missing = EXPECTED_TABLES.filter((table) => !rows.some((row) => row.table_name === table));
    if (missing.length) throw new Error(`Missing after migration: ${missing.join(", ")}`);
    await client.query("COMMIT");
    console.log(`Customer WhatsApp groups: ${STATEMENTS.length} statements applied`);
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
