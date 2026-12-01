/**
 * Keeps a public demo's database in step with the code it runs: when the
 * deployed schema or demo seed differs from the one the database was built
 * from, it builds a fresh demo beside the live one and swaps it in.
 *
 *   bun scripts/db/demo-sync.ts [seed-dir]      # default: demo-seed/
 *
 * docker/entrypoint.sh runs it before the app starts when DEMO_MODE=true.
 * seed-dir holds what scripts/db/build-demo-seed.ts bundled into the image:
 * seed.js and its fingerprint.
 *
 * Why: no migrations run on a demo's database, so every deploy that changed
 * the schema left the demo's newer pages answering 500 until someone rebuilt
 * it by hand (25 and 30 Nov 2026). The demo's data is fictional and fully
 * reproducible, so rebuilding it is cheaper than migrating it.
 *
 * How: the fingerprint the database was built from is kept as the comment on
 * schema `public`. On a mismatch it creates schema `demo_next`, applies
 * db/schema.sql and db/seed.sql there, runs the bundled seed with
 * search_path=demo_next, then renames demo_next to public in one
 * transaction. The running app keeps serving the old data until that moment,
 * and a failure leaves the old data in place (the app still starts; the next
 * start tries again). An advisory lock keeps two starting containers from
 * building at once.
 *
 * Safety: it does nothing to a database holding any organization that is not
 * a seeded demo one (the same rule as the demo clock and the seed), and it
 * is only ever run with DEMO_MODE=true.
 *
 * Bun's built-in PostgreSQL client only, so it runs inside the Docker image.
 */
import { SQL } from "bun";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const ROOT = join(import.meta.dir, "..", "..");
const STAGE = "demo_next";
const OLD = "demo_old";
const MARK = "agentsdr-demo:";
const LOCK = "agentsdr:demo-rebuild";

const log = (message: string) => console.log(`agentsdr demo: ${message}`);

function isTrue(value: string | undefined): boolean {
  return ["1", "true", "yes", "on"].includes((value ?? "").trim().toLowerCase());
}

/** The same database, with every connection's search_path set to the staging schema. */
function stagingUrl(url: string): string {
  const u = new URL(url);
  u.searchParams.set("search_path", STAGE);
  return u.toString();
}

/** db/schema.sql and db/seed.sql name every object `public.<name>`; point them at the staging schema. */
export function retarget(dump: string, schema: string): string {
  return dump.replace(/^CREATE SCHEMA IF NOT EXISTS public;$/m, "").replace(/\bpublic\./g, `${schema}.`);
}

async function main(): Promise<number> {
  if (!isTrue(process.env.DEMO_MODE)) {
    log("DEMO_MODE is not on; nothing to do.");
    return 0;
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const seedDir = resolve(ROOT, process.argv[2] ?? "demo-seed");

  let fingerprint: string;
  try {
    fingerprint = (await readFile(join(seedDir, "fingerprint"), "utf8")).trim();
  } catch {
    log(`no bundled seed in ${seedDir}; the database is left as it is.`);
    return 0;
  }

  const tls = process.env.DATABASE_SSL === "disable" ? false : { rejectUnauthorized: false };
  const pool = new SQL(url, { max: 1, tls });
  const sql = await pool.reserve();
  let publicHasTables = false;
  try {
    await sql`select pg_advisory_lock(hashtext(${LOCK}))`;

    const tables: { name: string }[] = await sql`
      select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind in ('r', 'p')`;
    publicHasTables = tables.length > 0;

    if (tables.some((t) => t.name === "organizations")) {
      const orgs: { name: string; metadata: string | null }[] = await sql`select name, metadata from public.organizations`;
      const real = orgs.filter((o) => {
        try {
          return JSON.parse(o.metadata ?? "{}").demo !== true;
        } catch {
          return true;
        }
      });
      if (real.length) {
        log(`the database holds organizations that are not seeded demo ones (${real.map((o) => o.name).join(", ")}); not rebuilding.`);
        return 0;
      }
    }

    const [{ comment }] = await sql`select obj_description('public'::regnamespace, 'pg_namespace') as comment`;
    if (publicHasTables && comment === `${MARK}${fingerprint}`) {
      log(`database is current (${fingerprint.slice(0, 12)}).`);
      return 0;
    }
    log(
      publicHasTables
        ? `database was built from ${typeof comment === "string" && comment.startsWith(MARK) ? comment.slice(MARK.length, MARK.length + 12) : "an unknown version"}, the code is ${fingerprint.slice(0, 12)}; rebuilding.`
        : "database is empty; building the demo.",
    );
    const started = Date.now();

    // 1. A fresh schema beside the live one (left over from a failed attempt? start again).
    await sql.unsafe(`drop schema if exists ${STAGE} cascade; drop schema if exists ${OLD} cascade; create schema ${STAGE}`).simple();
    const [schemaSql, seedSql] = await Promise.all([
      readFile(join(ROOT, "db", "schema.sql"), "utf8"),
      readFile(join(ROOT, "db", "seed.sql"), "utf8"),
    ]);
    await sql.unsafe(`begin`);
    try {
      await sql.unsafe(retarget(schemaSql, STAGE)).simple();
      await sql.unsafe(`set local search_path = ${STAGE}`).simple();
      await sql.unsafe(retarget(seedSql, STAGE)).simple();
      await sql.unsafe(`commit`);
    } catch (error) {
      await sql.unsafe(`rollback`).catch(() => {});
      throw error;
    }
    // The dump clears search_path for the session; put it back.
    await sql.unsafe(`reset search_path`);

    // 2. The seed, through the app's own code, writing into the staging schema.
    const seed = Bun.spawn([process.execPath, join(seedDir, "seed.js")], {
      cwd: ROOT,
      env: { ...process.env, DATABASE_URL: stagingUrl(url), DEMO_MODE: "true" },
      stdout: "inherit",
      stderr: "inherit",
    });
    if ((await seed.exited) !== 0) throw new Error(`the seed failed (exit ${seed.exitCode})`);
    const [{ seeded }] = await sql.unsafe(
      `select count(*)::int as seeded from ${STAGE}.organizations where (metadata::jsonb ->> 'demo') = 'true'`,
    );
    if (!seeded) throw new Error("the seed finished without creating the demo organization");

    // 3. The swap: one transaction, so visitors see the old demo or the new one, never neither.
    await sql.unsafe(`begin`);
    try {
      await sql.unsafe(
        `create schema if not exists public; alter schema public rename to ${OLD}; alter schema ${STAGE} rename to public; comment on schema public is '${MARK}${fingerprint}'`,
      ).simple();
      await sql.unsafe(`commit`);
    } catch (error) {
      await sql.unsafe(`rollback`).catch(() => {});
      throw error;
    }
    await sql.unsafe(`drop schema if exists ${OLD} cascade`);
    log(`rebuilt in ${Math.round((Date.now() - started) / 1000)} s; visitors are signed straight back in.`);
    return 0;
  } catch (error) {
    console.error(`agentsdr demo: rebuild failed: ${error instanceof Error ? error.message : error}`);
    await sql.unsafe(`drop schema if exists ${STAGE} cascade`).catch(() => {});
    // An old demo still works for most pages; an empty database cannot work at all.
    if (publicHasTables) {
      log("starting on the existing data; the next start tries again.");
      return 0;
    }
    return 1;
  } finally {
    await sql`select pg_advisory_unlock(hashtext(${LOCK}))`.catch(() => {});
    sql.release();
    await pool.close();
  }
}

if (import.meta.main) {
  main().then(
    (code) => process.exit(code),
    (error) => {
      console.error(`agentsdr demo: ${error instanceof Error ? error.message : error}`);
      process.exit(1);
    },
  );
}
