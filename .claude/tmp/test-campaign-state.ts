import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
const camps = await db.execute(sql`select id, name, status, ai_launched_at, ai_agent_name, ai_agent_voice, ai_goal, ai_knowledge_ids, left(ai_instructions, 300) instr, jsonb_array_length(ai_steps) steps from call_campaigns where run_by='ai' and archived_at is null and name ilike '%test%'`);
console.log(camps);
for (const c of camps as any[]) {
  console.log(await db.execute(sql`select p.full_name, p.phone, cc.ai_status, cc.ai_next_at from call_campaign_contacts cc join people p on p.id=cc.person_id where cc.campaign_id=${c.id}`));
}
console.log(await db.execute(sql`select id, full_name, email, phone, created_at from people where regexp_replace(phone,'[^0-9]','','g') like '%9654932639'`));
process.exit(0);
