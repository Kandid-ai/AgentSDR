import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
const rows = await db.execute(sql`select c.id, p.full_name, c.ai_status, c.follow_up_at, c.ai_meeting_at, c.stage, r.finished_at link_at, camp.name campaign
  from call_campaign_contacts c join people p on p.id=c.person_id join call_campaigns camp on camp.id=c.campaign_id
  left join call_campaign_step_runs r on r.contact_id=c.id and r.step_key='booking-link'
  where c.ai_status in ('chasing','booked')`);
for (const r of rows as any[]) console.log(r.campaign, "|", r.full_name, r.ai_status, "| followUp", r.follow_up_at, "| meeting", r.ai_meeting_at, "| link", r.link_at, r.stage);
process.exit(0);
