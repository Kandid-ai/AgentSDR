/**
 * The CRM case study link: `{{case_study_link}}` becomes the organization's
 * public case study page with the record's booking code as `?c=<code>`, which
 * the page passes to its Cal.com links as `metadata[c]` (src/lib/crm/caseStudyLink.ts).
 * Adds crm_settings.case_study_url and the record's send counters. Matches
 * src/lib/crm/schema.ts.
 *
 * Run with:  bun run scripts/add-crm-case-study-link.ts
 *
 * Re-runnable (IF NOT EXISTS); existing rows get no page and a zero count.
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
    await client.query("ALTER TABLE crm_settings ADD COLUMN IF NOT EXISTS case_study_url text");
    await client.query("ALTER TABLE crm_records ADD COLUMN IF NOT EXISTS case_study_link_sent_count integer NOT NULL DEFAULT 0");
    await client.query("ALTER TABLE crm_records ADD COLUMN IF NOT EXISTS case_study_link_first_sent_at timestamptz");
    await client.query("COMMIT");
    const { rows } = await client.query<{ table_name: string; column_name: string }>(
      `SELECT table_name, column_name FROM information_schema.columns
        WHERE (table_name = 'crm_settings' AND column_name = 'case_study_url')
           OR (table_name = 'crm_records' AND column_name LIKE 'case_study_link_%')
        ORDER BY 1, 2`,
    );
    for (const row of rows) console.log(`${row.table_name}.${row.column_name}`);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
