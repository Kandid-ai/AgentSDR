import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { writeFileSync } from "node:fs";
const rows = await db.execute(sql`
  select p.full_name, cs.id, cs.created_at, cs.status, cs.direction, cs.agent_name, cs.agent_voice, cs.started_at, cs.ended_at,
         cs.duration_ms, cs.timeline, cs.agent_outcome, cs.transcript, cs.transcript_status, cs.error, cs.live_phase
  from call_sessions cs join people p on p.id = cs.person_id
  where p.email like '%.example' and cs.created_at > '2026-11-04T13:00:00Z'
  order by cs.created_at`).catch(async (e) => { console.error(String(e).slice(0, 300)); return [] as any; });
writeFileSync(process.argv[2], JSON.stringify(rows, null, 1));
for (const r of rows as any[]) console.log(r.created_at, r.full_name, r.status, Math.round(r.duration_ms/1000)+"s", r.agent_voice, r.transcript_status, r.agent_outcome?.outcome, (r.transcript?.utterances ?? []).length, r.transcript?.language, r.error ?? "");
process.exit(0);
