/**
 * Adds outreach_leads.reply_thread (jsonb), cc_emails and bcc_emails (text[];
 * bcc_emails added the same day, a re-run adds it): a campaign
 * lead whose emails go out as replies on an existing Gmail thread of its
 * mailbox, with people copied in — a referral continuing the referrer's
 * thread with the referrer in Cc (src/lib/crm/referrals.ts). Matches
 * src/lib/outreach/schema.ts.
 *
 * Run with:  bun run scripts/add-outreach-lead-reply-thread.ts
 *
 * Additive and nullable: existing leads are untouched, and code that does not
 * know the columns keeps working. Re-runnable.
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
    await client.query("ALTER TABLE outreach_leads ADD COLUMN IF NOT EXISTS reply_thread jsonb");
    await client.query("ALTER TABLE outreach_leads ADD COLUMN IF NOT EXISTS cc_emails text[]");
    await client.query("ALTER TABLE outreach_leads ADD COLUMN IF NOT EXISTS bcc_emails text[]");
    const { rows } = await client.query<{ column_name: string; data_type: string }>(
      "SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'outreach_leads' AND column_name IN ('reply_thread', 'cc_emails', 'bcc_emails') ORDER BY column_name",
    );
    for (const row of rows) console.log(`  outreach_leads.${row.column_name}: ${row.data_type}`);
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
