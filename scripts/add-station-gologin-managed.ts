/**
 * Cloud calling: adds calling_stations.gologin_profile_managed — true when
 * AgentSDR created the number's GoLogin profile itself, so deleting the
 * number deletes the profile. Matches src/lib/calls/schema.ts.
 *
 * Run with:  bun run scripts/add-station-gologin-managed.ts
 *
 * Additive and re-runnable.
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
    await client.query(`ALTER TABLE calling_stations ADD COLUMN IF NOT EXISTS gologin_profile_managed boolean NOT NULL DEFAULT false`);
    console.log("calling_stations.gologin_profile_managed ready");
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
