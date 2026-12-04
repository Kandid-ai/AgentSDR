/**
 * Meetings & calls integrations — the schema for Google Calendar (slice 1)
 * and Fathom (slice 2), so slice 2 adds no schema
 * (docs/crm/meetings-integrations-plan.md, the contract).
 *
 * Run with:  bun run scripts/create-meeting-integrations.ts
 *
 * - member_connections — one person's connection per provider and
 *   organization ('google_calendar' | 'fathom'), credentials encrypted with
 *   src/lib/integrations/credential-crypto.ts.
 * - calendar_events — events read from a connected Google Calendar; the
 *   matched person, the crm_meetings row it drives, the review state of an
 *   unmatched one.
 * - call_recordings — Fathom recordings (written from slice 2).
 * - crm_meetings: provider may be 'google_calendar'; calendar_event_id
 *   (unique when set) and recording_id link the meeting to its calendar event
 *   and its recording; outcome_source says who answered "Did they show up?"
 *   ('person' | 'fathom').
 *
 * Additive and idempotent: re-running changes nothing. Run it before the
 * code that reads these tables is deployed. Drizzle: src/lib/meetings/schema.ts
 * and crmMeetings in src/lib/crm/schema.ts.
 */
import { Client } from "pg";

const DDL = `
CREATE TABLE IF NOT EXISTS member_connections (
  organization_id uuid NOT NULL REFERENCES organizations(id),
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider text NOT NULL,
  account_email text,
  credentials text NOT NULL,
  status text NOT NULL DEFAULT 'active',
  last_error text,
  connected_at timestamptz NOT NULL DEFAULT now(),
  last_synced_at timestamptz,
  sync_state jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT member_connections_provider_chk CHECK (provider IN ('google_calendar', 'fathom')),
  CONSTRAINT member_connections_status_chk CHECK (status IN ('active', 'error', 'revoked'))
);
CREATE UNIQUE INDEX IF NOT EXISTS member_connections_org_user_provider_uq
  ON member_connections (organization_id, user_id, provider);
CREATE INDEX IF NOT EXISTS member_connections_provider_status_idx
  ON member_connections (provider, status);

CREATE TABLE IF NOT EXISTS calendar_events (
  organization_id uuid NOT NULL REFERENCES organizations(id),
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id uuid NOT NULL REFERENCES member_connections(id) ON DELETE CASCADE,
  google_event_id text NOT NULL,
  ical_uid text,
  title text,
  start_at timestamptz NOT NULL,
  end_at timestamptz NOT NULL,
  all_day boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'confirmed',
  organizer_email text,
  attendees jsonb NOT NULL DEFAULT '[]'::jsonb,
  external_emails text[] NOT NULL DEFAULT '{}'::text[],
  meeting_url text,
  html_link text,
  google_updated_at timestamptz,
  person_id uuid REFERENCES people(id) ON DELETE SET NULL,
  crm_meeting_id uuid,
  review_state text NOT NULL DEFAULT 'none',
  historical boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT calendar_events_status_chk CHECK (status IN ('confirmed', 'tentative', 'cancelled')),
  CONSTRAINT calendar_events_review_state_chk CHECK (review_state IN ('none', 'pending', 'ignored', 'added'))
);
CREATE UNIQUE INDEX IF NOT EXISTS calendar_events_connection_event_uq
  ON calendar_events (connection_id, google_event_id);
CREATE INDEX IF NOT EXISTS calendar_events_org_start_idx
  ON calendar_events (organization_id, start_at);
CREATE INDEX IF NOT EXISTS calendar_events_org_pending_idx
  ON calendar_events (organization_id, start_at DESC) WHERE review_state = 'pending';

CREATE TABLE IF NOT EXISTS call_recordings (
  organization_id uuid NOT NULL REFERENCES organizations(id),
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id uuid REFERENCES member_connections(id) ON DELETE SET NULL,
  provider text NOT NULL DEFAULT 'fathom',
  provider_recording_id text NOT NULL,
  title text,
  scheduled_start_at timestamptz,
  scheduled_end_at timestamptz,
  recording_start_at timestamptz,
  recording_end_at timestamptz,
  url text,
  share_url text,
  meeting_url text,
  recorded_by_email text,
  invitees jsonb NOT NULL DEFAULT '[]'::jsonb,
  external_emails text[] NOT NULL DEFAULT '{}'::text[],
  summary_markdown text,
  action_items jsonb NOT NULL DEFAULT '[]'::jsonb,
  person_id uuid REFERENCES people(id) ON DELETE SET NULL,
  crm_record_id uuid REFERENCES crm_records(id) ON DELETE SET NULL,
  crm_meeting_id uuid REFERENCES crm_meetings(id) ON DELETE SET NULL,
  calendar_event_id uuid REFERENCES calendar_events(id) ON DELETE SET NULL,
  historical boolean NOT NULL DEFAULT false,
  processed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT call_recordings_provider_chk CHECK (provider IN ('fathom'))
);
CREATE UNIQUE INDEX IF NOT EXISTS call_recordings_org_provider_recording_uq
  ON call_recordings (organization_id, provider, provider_recording_id);

ALTER TABLE crm_meetings DROP CONSTRAINT IF EXISTS crm_meetings_provider_chk;
ALTER TABLE crm_meetings ADD CONSTRAINT crm_meetings_provider_chk
  CHECK (provider IN ('calcom', 'google_calendar'));
ALTER TABLE crm_meetings ADD COLUMN IF NOT EXISTS calendar_event_id uuid;
ALTER TABLE crm_meetings ADD COLUMN IF NOT EXISTS recording_id uuid;
ALTER TABLE crm_meetings ADD COLUMN IF NOT EXISTS outcome_source text;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_meetings_calendar_event_fk') THEN
    ALTER TABLE crm_meetings ADD CONSTRAINT crm_meetings_calendar_event_fk
      FOREIGN KEY (calendar_event_id) REFERENCES calendar_events(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_meetings_recording_fk') THEN
    ALTER TABLE crm_meetings ADD CONSTRAINT crm_meetings_recording_fk
      FOREIGN KEY (recording_id) REFERENCES call_recordings(id) ON DELETE SET NULL;
  END IF;
  -- calendar_events.crm_meeting_id is added here, once crm_meetings is known
  -- to exist, so the two tables can point at each other.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'calendar_events_crm_meeting_fk') THEN
    ALTER TABLE calendar_events ADD CONSTRAINT calendar_events_crm_meeting_fk
      FOREIGN KEY (crm_meeting_id) REFERENCES crm_meetings(id) ON DELETE SET NULL;
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS crm_meetings_calendar_event_uq
  ON crm_meetings (calendar_event_id) WHERE calendar_event_id IS NOT NULL;
ALTER TABLE crm_meetings DROP CONSTRAINT IF EXISTS crm_meetings_outcome_source_chk;
ALTER TABLE crm_meetings ADD CONSTRAINT crm_meetings_outcome_source_chk
  CHECK (outcome_source IS NULL OR outcome_source IN ('person', 'fathom'));
`;

const EXPECTED_TABLES = ["member_connections", "calendar_events", "call_recordings"] as const;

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
    await client.query(DDL);
    const { rows } = await client.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
      [EXPECTED_TABLES],
    );
    const missing = EXPECTED_TABLES.filter((table) => !rows.some((row) => row.table_name === table));
    if (missing.length) throw new Error(`Missing after migration: ${missing.join(", ")}`);
    await client.query("COMMIT");
    console.log("Meeting integrations schema is in place.");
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
