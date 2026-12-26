import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
console.log(JSON.stringify((await db.execute(sql`select ai_chase_steps, ai_max_callbacks, ai_goal from call_campaigns where id='e8caec99-4b02-400f-9f10-5098ced51a7b'`))[0], null, 1));
console.log((await db.execute(sql`select j.status, left(m.body, 400) body from station_message_jobs j join whatsapp_messages m on m.id=j.whatsapp_message_id where j.created_at > now() - interval '12 hours' order by j.created_at desc limit 2`)));
process.exit(0);
