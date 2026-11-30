/**
 * One CRM conversation per PERSON on a provider thread, instead of one per
 * thread: replaces crm_conversations_provider_thread_uq (channel,
 * account_ref, provider_thread_id) with crm_conversations_provider_thread_
 * person_uq (… , person_id). Matches src/lib/crm/schema.ts.
 *
 * Why (30 Nov 2026): a referral's campaign can write to the referred contact
 * as replies on the referrer's own Gmail thread. Their reply belongs on their
 * own record, not the referrer's, so the same thread needs a conversation
 * for each of them (src/lib/outreach/replyBridge.ts). A colleague merely
 * copied in still joins the lead's conversation, as before.
 *
 * Run with:  bun run scripts/crm-conversation-thread-per-person.ts
 *
 * Every existing row already satisfies the new, looser index. Built
 * CONCURRENTLY (no write lock), the new index first, then the old one dropped.
 * Re-runnable.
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
    await client.query("SET statement_timeout = '10min'");
    // A half-built index from an interrupted run is INVALID and would be kept by IF NOT EXISTS.
    const { rows: invalid } = await client.query<{ valid: boolean }>(`
      SELECT i.indisvalid AS valid FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
      WHERE c.relname = 'crm_conversations_provider_thread_person_uq'`);
    if (invalid[0] && !invalid[0].valid) await client.query("DROP INDEX CONCURRENTLY IF EXISTS crm_conversations_provider_thread_person_uq");
    await client.query(`
      CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS crm_conversations_provider_thread_person_uq
      ON crm_conversations (channel, account_ref, provider_thread_id, person_id)
      WHERE provider_thread_id IS NOT NULL`);
    await client.query("DROP INDEX CONCURRENTLY IF EXISTS crm_conversations_provider_thread_uq");
    const { rows } = await client.query<{ indexname: string }>(
      "SELECT indexname FROM pg_indexes WHERE tablename = 'crm_conversations' AND indexname LIKE 'crm_conversations_provider_thread%'",
    );
    console.log(`  ${rows.map((row) => row.indexname).join(", ")}`);
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
