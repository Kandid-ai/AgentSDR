import { db } from "@/lib/db";
import { sql } from "drizzle-orm";
import { runInOrganization } from "@/lib/tenancy/scope";
import { pickDueContact, pickDialerContact } from "@/lib/calls/aiCampaigns/engine";

const [row] = (await db.execute(sql`select c.organization_id, c.id campaign_id, s.station_id from call_campaigns c join call_campaign_stations s on s.campaign_id = c.id where c.name = 'Test' limit 1`)) as unknown as Array<{ organization_id: string; campaign_id: string; station_id: string }>;
if (!row) throw new Error("no campaign");
await runInOrganization(row.organization_id, async () => {
  const far = new Date(Date.now() + 365 * 86400_000);
  const engine = await pickDueContact(row.station_id, [row.campaign_id], far, []);
  console.log("engine pick (agent campaign, far future):", engine?.id ?? null, engine?.aiStatus, engine?.aiStep);
  const dialer = await pickDialerContact(row.station_id, row.campaign_id, far, [], null);
  console.log("dialer pick (call steps only):", dialer?.id ?? null, dialer?.aiStatus, dialer?.aiStep);
});
process.exit(0);
