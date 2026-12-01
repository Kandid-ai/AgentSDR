import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { retarget } from "./demo-sync";

const ROOT = join(import.meta.dir, "..", "..");

describe("retarget", () => {
  test("points every public.<name> at the staging schema and drops the CREATE SCHEMA public", () => {
    const dump = `CREATE SCHEMA IF NOT EXISTS public;\nCREATE TABLE public.a (id int DEFAULT nextval('public.a_seq'::regclass));\nCREATE TABLE public.b (public_key text);`;
    expect(retarget(dump, "demo_next")).toBe(
      `\nCREATE TABLE demo_next.a (id int DEFAULT nextval('demo_next.a_seq'::regclass));\nCREATE TABLE demo_next.b (public_key text);`,
    );
  });

  // The swap renames the staging schema to public, so anything that names a
  // schema as TEXT (not resolved to an object when created) would keep
  // pointing at the old name. Function bodies are such text.
  test("db/schema.sql function bodies never name a schema", () => {
    const schema = readFileSync(join(ROOT, "db", "schema.sql"), "utf8");
    const bodies = schema.match(/AS \$\$[\s\S]*?\$\$;/g) ?? [];
    expect(bodies.length).toBeGreaterThan(0);
    for (const body of bodies) expect(body).not.toMatch(/\bpublic\./);
  });
});
