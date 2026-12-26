import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
console.log((await db.execute(sql`select ai_status, ai_note, ai_booked_at, stage, follow_up_at, ai_next_at, ai_booking_code, updated_at from call_campaign_contacts where id='494e8d5e-4f48-401a-80a9-8e80943b8a5c'`))[0]);
console.log((await db.execute(sql`select r.workflow_state, r.next_action_at, r.active_channel, r.category_key from crm_records r join call_campaign_contacts c on c.person_id=r.person_id where c.id='494e8d5e-4f48-401a-80a9-8e80943b8a5c'`)));
process.exit(0);
