import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { writeFileSync } from "fs";
const out = process.argv[2]!;
const camp = (await db.execute(sql`select organization_id, ai_instructions, ai_steps, ai_knowledge_ids, ai_goal, ai_booking_url, ai_booking_message from call_campaigns where id='e8caec99-4b02-400f-9f10-5098ced51a7b'`))[0] as any;
writeFileSync(`${out}/campaign.json`, JSON.stringify(camp, null, 2));
writeFileSync(`${out}/campaign-instructions.md`, camp.ai_instructions ?? "");
const s = await db.execute(sql`select * from crm_settings`);
for (const r of s as any[]) console.log(Object.keys(r).join(","), "| org?", r.id);
const settings = (s as any[]).find((r) => r.calling_instructions);
writeFileSync(`${out}/calling-instructions.md`, JSON.stringify(settings?.calling_instructions ?? null, null, 2));
const ids: string[] = camp.ai_knowledge_ids ?? [];
const docs = await db.execute(sql`select d.id, d.title, d.always_include, d.active, length(v.content) len, v.content from crm_knowledge_documents d join crm_knowledge_document_versions v on v.document_id=d.id and v.version=d.latest_version where d.organization_id=${camp.organization_id}`);
for (const d of docs as any[]) {
  console.log(d.id, d.title, d.always_include, d.len, ids.includes(d.id) ? "SELECTED" : "");
  writeFileSync(`${out}/kb-${d.title.replace(/[^\w]+/g, "_")}.md`, d.content ?? "");
}
process.exit(0);
