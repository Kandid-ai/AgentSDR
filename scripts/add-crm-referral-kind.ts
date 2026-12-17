/**
 * Referral kinds and the referral follow-through (src/lib/crm/referralTypes.ts,
 * referralAsk.ts). Adds to crm_referrals:
 * - kind: what the reply pointed us to — a person, only a team ("speak to our
 *   marketing team"), a shared address (marketing@), someone who replaced a
 *   person who left, or a contact named in an out-of-office notice;
 * - last_message_id: the message that last named or completed the referral,
 *   so the reply to THAT message is told about it (a number sent in a later
 *   message fills in the earlier referral);
 * - lead_created_at: a phone-only referral turned into a lead with a call
 *   task instead of a campaign ("Create lead");
 * - reasked_at: when the referrer was asked once more for the number of a
 *   referred person who never answered the referral campaign.
 * A team-only referral has no name, so the contact check also accepts a role.
 * Matches src/lib/crm/schema.ts.
 *
 * Run with:  bun run scripts/add-crm-referral-kind.ts
 *
 * Re-runnable (IF NOT EXISTS / IF EXISTS); existing rows become kind 'person'
 * with last_message_id = source_message_id.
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
    await client.query("ALTER TABLE crm_referrals ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'person'");
    await client.query("ALTER TABLE crm_referrals DROP CONSTRAINT IF EXISTS crm_referrals_kind_chk");
    await client.query(
      `ALTER TABLE crm_referrals ADD CONSTRAINT crm_referrals_kind_chk
         CHECK (kind IN ('person', 'team', 'shared_address', 'replacement', 'out_of_office'))`,
    );
    await client.query(
      `ALTER TABLE crm_referrals ADD COLUMN IF NOT EXISTS last_message_id uuid
         REFERENCES crm_conversation_messages(id) ON DELETE SET NULL`,
    );
    await client.query("UPDATE crm_referrals SET last_message_id = source_message_id WHERE last_message_id IS NULL AND source_message_id IS NOT NULL");
    await client.query("CREATE INDEX IF NOT EXISTS crm_referrals_last_message_idx ON crm_referrals (last_message_id)");
    await client.query("ALTER TABLE crm_referrals ADD COLUMN IF NOT EXISTS lead_created_at timestamptz");
    await client.query("ALTER TABLE crm_referrals ADD COLUMN IF NOT EXISTS reasked_at timestamptz");
    await client.query("ALTER TABLE crm_referrals DROP CONSTRAINT IF EXISTS crm_referrals_contact_chk");
    await client.query(
      `ALTER TABLE crm_referrals ADD CONSTRAINT crm_referrals_contact_chk
         CHECK (name IS NOT NULL OR email IS NOT NULL OR phone IS NOT NULL OR linkedin_url IS NOT NULL OR role IS NOT NULL)`,
    );
    await client.query("COMMIT");
    const { rows } = await client.query<{ column_name: string; data_type: string }>(
      `SELECT column_name, data_type FROM information_schema.columns
        WHERE table_name = 'crm_referrals' AND column_name IN ('kind', 'last_message_id', 'lead_created_at', 'reasked_at')
        ORDER BY 1`,
    );
    for (const row of rows) console.log(`crm_referrals.${row.column_name} ${row.data_type}`);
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
