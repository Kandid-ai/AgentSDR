/**
 * Meetings log and AI call notes (docs/crm/meetings-log-plan.md, the contract).
 *
 * Run with:  bun run scripts/add-meeting-notes.ts
 *
 * On call_recordings (src/lib/meetings/schema.ts, kept in sync by hand):
 * - ai_notes jsonb — the AI notes (MeetingNotes, src/lib/meetings/types.ts).
 * - ai_notes_status text — 'pending' | 'ready' | 'failed' | 'skipped'; NULL =
 *   never generated.
 * - ai_notes_error text, ai_notes_at timestamptz, ai_notes_model text.
 * - ai_notes_record_id uuid — the CRM record whose context the notes were
 *   written with (NULL = without a lead); linking the meeting to a lead
 *   regenerates notes written without one.
 * - transcript_fetched boolean NOT NULL DEFAULT false — Fathom's transcript
 *   was asked for (once); transcript_text keeps it, trimmed (~40k chars).
 *
 * Indexes for the meetings log (src/lib/meetings/log.ts): recordings by the
 * calendar event / CRM meeting they fold into, calendar events by their
 * cross-calendar identity (iCalUID + start) and by the CRM meeting they
 * point at.
 *
 * Additive, idempotent (every DDL guarded) and in one transaction. Run it
 * before the code that reads these columns is deployed.
 */
import { Client } from "pg";

const DDL = `
ALTER TABLE call_recordings ADD COLUMN IF NOT EXISTS ai_notes jsonb;
ALTER TABLE call_recordings ADD COLUMN IF NOT EXISTS ai_notes_status text;
ALTER TABLE call_recordings ADD COLUMN IF NOT EXISTS ai_notes_error text;
ALTER TABLE call_recordings ADD COLUMN IF NOT EXISTS ai_notes_at timestamptz;
ALTER TABLE call_recordings ADD COLUMN IF NOT EXISTS ai_notes_model text;
ALTER TABLE call_recordings ADD COLUMN IF NOT EXISTS ai_notes_record_id uuid;
ALTER TABLE call_recordings ADD COLUMN IF NOT EXISTS transcript_fetched boolean NOT NULL DEFAULT false;
ALTER TABLE call_recordings ADD COLUMN IF NOT EXISTS transcript_text text;

ALTER TABLE call_recordings DROP CONSTRAINT IF EXISTS call_recordings_ai_notes_status_chk;
ALTER TABLE call_recordings ADD CONSTRAINT call_recordings_ai_notes_status_chk
  CHECK (ai_notes_status IS NULL OR ai_notes_status IN ('pending', 'ready', 'failed', 'skipped'));
ALTER TABLE call_recordings DROP CONSTRAINT IF EXISTS call_recordings_ai_notes_object_chk;
ALTER TABLE call_recordings ADD CONSTRAINT call_recordings_ai_notes_object_chk
  CHECK (ai_notes IS NULL OR jsonb_typeof(ai_notes) = 'object');

CREATE INDEX IF NOT EXISTS call_recordings_org_event_idx
  ON call_recordings (organization_id, calendar_event_id) WHERE calendar_event_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS call_recordings_org_meeting_idx
  ON call_recordings (organization_id, crm_meeting_id) WHERE crm_meeting_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS call_recordings_org_notes_status_idx
  ON call_recordings (organization_id, ai_notes_status);

CREATE INDEX IF NOT EXISTS calendar_events_org_identity_idx
  ON calendar_events (organization_id, (coalesce(ical_uid, google_event_id)), start_at);
CREATE INDEX IF NOT EXISTS calendar_events_org_meeting_idx
  ON calendar_events (organization_id, crm_meeting_id) WHERE crm_meeting_id IS NOT NULL;
`;

const EXPECTED_COLUMNS = [
  "ai_notes",
  "ai_notes_status",
  "ai_notes_error",
  "ai_notes_at",
  "ai_notes_model",
  "ai_notes_record_id",
  "transcript_fetched",
  "transcript_text",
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
    await client.query(DDL);
    for (const column of EXPECTED_COLUMNS) {
      const { rowCount } = await client.query(
        `SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'call_recordings' AND column_name = $1`,
        [column],
      );
      if (!rowCount) throw new Error(`Missing after migration: call_recordings.${column}`);
    }
    await client.query("COMMIT");
    console.log("Meeting notes schema is in place.");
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
