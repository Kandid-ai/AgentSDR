/**
 * Every page and every plain GET API of the public demo answers.
 *
 *   BASE_URL=http://localhost:3000 bun scripts/e2e/demo-pages.ts
 *
 * Needs a server running with DEMO_MODE=true on a seeded demo database
 * (scripts/db/seed-demo.ts). Signs in through /demo like a visitor, then
 * fetches each route under src/app without a dynamic segment and fails on a
 * 5xx, or on a page whose server render threw (Next.js answers 200 and
 * streams the error). A 4xx is fine: an API may want a parameter.
 *
 * The demo is the first thing people from the website see. In December 2026
 * every page of it was broken for weeks because db/schema.sql had fallen
 * behind the code, and nothing said so.
 */
import { Glob } from "bun";

const BASE = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const APP = `${import.meta.dir}/../../src/app`;
/** Not something a visitor's browser loads: machine endpoints, and the door itself. */
const SKIP = /^\/(demo$|api\/(auth|cron|webhooks|v1|mcp|call-worker|call-recorder|debug-env|qualify)(\/|$)|api\/.*(\/cron|\/stream)$)/;
/** A server-render error in the streamed page, other than a redirect or a not-found. */
const RENDER_ERROR = /:E\{\\?"digest\\?":\\?"(?!NEXT_)/;

async function waitForServer(): Promise<void> {
  for (let i = 0; i < 60; i += 1) {
    if (await fetch(`${BASE}/demo`, { redirect: "manual" }).then((r) => r.status < 500, () => false)) return;
    await Bun.sleep(1000);
  }
  throw new Error(`${BASE}/demo did not answer within a minute`);
}

function routes(pattern: string): string[] {
  return [...new Glob(pattern).scanSync(APP)]
    .filter((file) => !file.includes("[") && !/(^|\/)(@|\(\.)/.test(file))
    .map((file) => `/${file.split("/").slice(0, -1).filter((part) => !part.startsWith("(")).join("/")}`)
    .filter((path) => !SKIP.test(path))
    .sort();
}

async function main() {
  await waitForServer();
  const door = await fetch(`${BASE}/demo`, { redirect: "manual" });
  const cookie = door.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  if (!cookie) throw new Error(`/demo did not sign in (${door.status}): was the demo seeded?`);

  const apis: string[] = [];
  for (const path of routes("api/**/route.ts")) {
    if (/export (const|async function|function) GET\b/.test(await Bun.file(`${APP}${path}/route.ts`).text())) apis.push(path);
  }
  const paths = [...routes("**/page.tsx"), ...apis];

  const failures: string[] = [];
  const check = async (path: string) => {
    try {
      const response = await fetch(`${BASE}${path}`, { headers: { cookie }, redirect: "manual", signal: AbortSignal.timeout(30_000) });
      const isPage = !path.startsWith("/api/");
      const body = await response.text();
      if (response.status >= 500 || (isPage && response.status >= 400)) failures.push(`${path}: ${response.status} ${isPage ? "" : body.slice(0, 200)}`.trim());
      else if (isPage && RENDER_ERROR.test(body)) failures.push(`${path}: the page failed while rendering`);
    } catch (error) {
      failures.push(`${path}: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  const queue = [...paths];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let path = queue.shift(); path; path = queue.shift()) await check(path);
  }));

  if (failures.length) {
    console.error(`${failures.length} of ${paths.length} demo routes failed:\n${failures.sort().map((f) => `  ${f}`).join("\n")}`);
    process.exit(1);
  }
  console.log(`All ${paths.length} demo routes answer (${paths.length - apis.length} pages, ${apis.length} APIs).`);
}

await main();
