import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
console.log(await db.execute(sql`select ai_booking_url, ai_booking_message, ai_max_callbacks from call_campaigns where id='e8caec99-4b02-400f-9f10-5098ced51a7b'`).then((r: any) => r[0]));
process.exit(0);
