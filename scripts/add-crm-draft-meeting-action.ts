/**
 * A CRM draft can carry what sending it does on the team's Cal.com calendar:
 * book, move or cancel the meeting the person proposed, accepted or asked to
 * change (src/lib/crm/calendar.ts, calendar.server.ts).
 *
 * Run with:  bun run scripts/add-crm-draft-meeting-action.ts
 *
 * - crm_drafts.meeting_action — jsonb CrmDraftMeetingAction; NULL = nothing.
 *
 * Additive and idempotent: re-running changes nothing. Run it before the
 * code that reads this column is deployed.
 */
import { Client } from "pg";

const DDL = `
ALTER TABLE crm_drafts ADD COLUMN IF NOT EXISTS meeting_action jsonb;
`;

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
    await client.query("COMMIT");
    console.log("crm_drafts.meeting_action is in place.");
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
