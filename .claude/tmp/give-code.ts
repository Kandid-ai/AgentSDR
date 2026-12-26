import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { bookingLinkFor, newBookingCode } from "@/lib/calls/aiCampaigns/engineRules";
const id = "494e8d5e-4f48-401a-80a9-8e80943b8a5c";
const [row] = (await db.execute(sql`update call_campaign_contacts set ai_booking_code = coalesce(ai_booking_code, ${newBookingCode()}) where id = ${id} returning ai_booking_code, ai_status`)) as any[];
console.log(row.ai_status, bookingLinkFor("https://cal.com/bhavya-from-kandid/30min", row.ai_booking_code));
process.exit(0);
