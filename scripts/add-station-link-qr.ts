/**
 * calling_stations.link_qr: a requested link shows WhatsApp Web's QR to scan
 * instead of a phone-number code (when the phone refuses the code).
 * Run: bun run --conditions=react-server scripts/add-station-link-qr.ts
 */
import { Client } from "pg";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set — check .env.local");
const client = new Client({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_SSL === "disable" ? false : { rejectUnauthorized: false },
});
await client.connect();
try {
  await client.query("SET lock_timeout = '5s'");
  await client.query("ALTER TABLE calling_stations ADD COLUMN IF NOT EXISTS link_qr boolean NOT NULL DEFAULT false");
  console.log("calling_stations.link_qr ready");
} finally {
  await client.end();
}
