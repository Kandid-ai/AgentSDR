import { Client } from "pg";

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");

  const migration = await Bun.file(new URL("./migrate-data-to-treg.sql", import.meta.url)).text();
  const client = new Client({
    connectionString: url,
    ssl: process.env.DATABASE_SSL === "disable" ? false : { rejectUnauthorized: false },
  });
  await client.connect();
  try {
    await client.query(migration);
    console.log("Treg migration complete.");
  } finally {
    await client.end();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
