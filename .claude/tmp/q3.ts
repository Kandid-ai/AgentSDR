import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
const rows = await db.execute(sql`select p.full_name, c.ai_status, c.ai_booking_code from call_campaign_contacts c join people p on p.id=c.person_id where c.updated_at > now() - interval '30 minutes'`);
for (const r of rows as any[]) console.log(r.full_name, r.ai_status, r.ai_booking_code);
process.exit(0);
