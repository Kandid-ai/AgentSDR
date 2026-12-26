import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { runInOrganization } from "@/lib/tenancy/scope";
import { syncCallFollowUp } from "@/lib/calls/crmFollowUp";
const [row] = (await db.execute(sql`update call_campaign_contacts set follow_up_at = updated_at + interval '24 hours', stage = 'follow_up'
  where id='494e8d5e-4f48-401a-80a9-8e80943b8a5c' and ai_status='chasing' returning person_id, follow_up_at`)) as any[];
console.log("follow-up:", row?.follow_up_at);
await runInOrganization("af3d6002-2d0f-4c8b-9175-1f76f37122e0", () => syncCallFollowUp(row.person_id));
console.log((await db.execute(sql`select workflow_state, next_action_at from crm_records where person_id=${row.person_id}`))[0]);
process.exit(0);
