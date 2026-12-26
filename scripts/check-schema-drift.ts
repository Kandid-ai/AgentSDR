/**
 * Checks that the database has every table and column the code declares, and
 * exits non-zero on any gap. Read-only.
 *
 *   bun run db:drift
 *
 * The Drizzle definitions (src/lib/**\/schema.ts) are kept in step with the
 * migrations in scripts/ by hand, and db/schema.sql, which fresh installs and
 * the public demo are built from, is a separate step again
 * (`bun run db:schema:dump`). When that step was forgotten, every new install
 * and the demo answered 500 on each page whose query selects the new column
 * (25 Nov, 30 Nov and Dec 2026). CI runs this against a database built from
 * db/schema.sql, so a migration cannot land without it any more.
 *
 * It checks one direction only: extra tables or columns in the database are
 * fine. It compares nullability too, since a column the code treats as
 * always present must not be able to hold NULL.
 */
import { Glob } from "bun";
import { is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { join } from "node:path";
import postgres from "postgres";

const SRC = join(import.meta.dir, "..", "src", "lib");

async function declaredTables(): Promise<Map<string, PgTable>> {
  const tables = new Map<string, PgTable>();
  for await (const file of new Glob("**/schema.ts").scan(SRC)) {
    const exported = (await import(join(SRC, file))) as Record<string, unknown>;
    for (const value of Object.values(exported)) {
      if (is(value, PgTable)) tables.set(getTableConfig(value).name, value);
    }
  }
  return tables;
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");
  const declared = await declaredTables();
  const sql = postgres(process.env.DATABASE_URL, {
    ssl: process.env.DATABASE_SSL === "disable" ? false : "require",
    max: 1,
  });
  const problems: string[] = [];
  try {
    const rows = await sql<{ table: string; column: string; nullable: boolean }[]>`
      select c.relname as table, a.attname as column, not a.attnotnull as nullable
        from pg_attribute a
        join pg_class c on c.oid = a.attrelid
        join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm')
         and a.attnum > 0 and not a.attisdropped`;
    const live = new Map<string, Map<string, boolean>>();
    for (const row of rows) {
      if (!live.has(row.table)) live.set(row.table, new Map());
      live.get(row.table)!.set(row.column, row.nullable);
    }
    for (const [name, table] of [...declared].sort(([a], [b]) => a.localeCompare(b))) {
      const columns = live.get(name);
      if (!columns) {
        problems.push(`table ${name} is missing`);
        continue;
      }
      for (const column of getTableConfig(table).columns) {
        const nullable = columns.get(column.name);
        if (nullable === undefined) problems.push(`column ${name}.${column.name} is missing`);
        else if (column.notNull && nullable) problems.push(`column ${name}.${column.name} is NOT NULL in the code but nullable in the database`);
      }
    }
  } finally {
    await sql.end();
  }
  if (problems.length) {
    console.error(`The database is behind the code (${problems.length}):`);
    for (const problem of problems) console.error(`  ${problem}`);
    console.error(
      "\nIf this database was built from db/schema.sql, that file is out of date: apply the migration to a local database, run `bun run db:schema:dump` and commit it.",
    );
    process.exit(1);
  }
  console.log(`Schema matches the code: ${declared.size} tables checked.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
