import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
const calls = await db.execute(sql`select c.id, c.created_at, c.status, c.mode, c.direction, c.agent_outcome, c.transcript_status, c.campaign_contact_id, p.full_name, c.error
  from call_sessions c join people p on p.id=c.person_id where c.created_at > now() - interval '18 hours' and c.mode='agent_cloud' order by c.created_at desc limit 5`);
for (const c of calls as any[]) {
  console.log("\nCALL", c.created_at, c.full_name, c.status, c.direction, c.transcript_status, JSON.stringify(c.agent_outcome), c.error ?? "");
  const cc = (await db.execute(sql`select ai_status, ai_step, ai_next_at, ai_note, stage, follow_up_at, ai_booked_at from call_campaign_contacts where id=${c.campaign_contact_id}`))[0];
  console.log("  lead:", JSON.stringify(cc));
  const runs = await db.execute(sql`select step_key, kind, status, result, error, created_at from call_campaign_step_runs where contact_id=${c.campaign_contact_id} order by created_at`);
  for (const r of runs as any[]) console.log("  run:", r.step_key, r.kind, r.status, r.result ?? "", r.error ?? "");
  const rec = await db.execute(sql`select r.workflow_state, r.next_action_at, r.active_channel, r.category_key, r.category_source from crm_records r where r.person_id=(select person_id from call_sessions where id=${c.id})`);
  console.log("  crm:", JSON.stringify(rec));
}
const cal = await db.execute(sql`select key from grid_providers where key like 'platform-%' and organization_id='af3d6002-2d0f-4c8b-9175-1f76f37122e0'`);
console.log("\nplatforms:", (cal as any[]).map((r) => r.key).join(", "));
process.exit(0);
