/**
 * Adds outreach_emails.attempts (integer, default 1): how many times a
 * campaign step was tried. A step that certainly never reached Gmail is tried
 * again up to MAX_SEND_ATTEMPTS before its lead is marked `failed`
 * (src/lib/outreach/sendErrors.ts). Matches src/lib/outreach/schema.ts.
 *
 * Run with:  bun run scripts/add-outreach-email-attempts.ts
 *
 * Additive with a default: existing rows count as one attempt, so a lead
 * stuck on an old failed send gets two more tries. Code that does not know
 * the column keeps working. Re-runnable. Run it BEFORE deploying the code
 * that reads the column.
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
    await client.query("ALTER TABLE outreach_emails ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 1");
    const { rows } = await client.query<{ column_name: string; data_type: string; column_default: string }>(
      "SELECT column_name, data_type, column_default FROM information_schema.columns WHERE table_name = 'outreach_emails' AND column_name = 'attempts'",
    );
    for (const row of rows) console.log(`  outreach_emails.${row.column_name}: ${row.data_type} default ${row.column_default}`);
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
