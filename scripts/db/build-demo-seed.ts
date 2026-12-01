/**
 * Bundles the demo seed into one file the Docker image can run, so a public
 * demo rebuilds its own database when a deploy changes the schema or the
 * seed (scripts/db/demo-sync.ts, run by docker/entrypoint.sh when
 * DEMO_MODE=true).
 *
 *   bun scripts/db/build-demo-seed.ts [outdir]     # default: demo-seed/
 *
 * Writes:
 *   seed.js      scripts/db/seed-demo.ts with everything it imports (the
 *                app's lib code, Drizzle, Better Auth, postgres.js), built
 *                with the react-server condition the seed needs.
 *   fingerprint  sha256 of what decides the demo's data: db/schema.sql,
 *                db/seed.sql and the seed's own sources. demo-sync rebuilds
 *                when the database was built from a different one.
 *
 * Changes to app code the seed merely calls do not change the fingerprint,
 * on purpose: otherwise nearly every deploy would rebuild the demo.
 */
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const ROOT = join(import.meta.dir, "..", "..");
const outdir = resolve(ROOT, process.argv[2] ?? "demo-seed");

async function fingerprint(): Promise<string> {
  const demoDir = join(ROOT, "scripts", "db", "demo");
  const files = [
    "db/schema.sql",
    "db/seed.sql",
    "scripts/db/seed-demo.ts",
    ...(await readdir(demoDir)).filter((f) => f.endsWith(".ts")).sort().map((f) => `scripts/db/demo/${f}`),
  ];
  const hash = createHash("sha256");
  for (const file of files) {
    hash.update(`${file}\0`);
    hash.update(await readFile(join(ROOT, file)));
    hash.update("\0");
  }
  return hash.digest("hex");
}

async function main() {
  await mkdir(outdir, { recursive: true });
  const result = await Bun.build({
    entrypoints: [join(ROOT, "scripts", "db", "seed-demo.ts")],
    target: "bun",
    conditions: ["react-server"],
    // Whitespace and syntax only: identifiers keep their names, which some
    // libraries read at runtime.
    minify: { whitespace: true, syntax: true, identifiers: false },
    naming: "seed.js",
    outdir,
  });
  if (!result.success) {
    for (const log of result.logs) console.error(log);
    throw new Error("Bundling the demo seed failed");
  }
  const fp = await fingerprint();
  await writeFile(join(outdir, "fingerprint"), `${fp}\n`);
  console.log(`Demo seed bundled into ${outdir} (fingerprint ${fp.slice(0, 12)}).`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
