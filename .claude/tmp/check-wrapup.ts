import { db } from "@/lib/db";
import { and, eq } from "drizzle-orm";
import { callCampaigns } from "@/lib/calls/schema";
import { runInOrganization } from "@/lib/tenancy/scope";
import { pendingWrapUp } from "@/lib/calls/aiCampaigns/dialer.server";
await runInOrganization("af3d6002-2d0f-4c8b-9175-1f76f37122e0", async () => {
  const [campaign] = await db.select().from(callCampaigns).where(and(eq(callCampaigns.id, "a01caa9a-337e-4b7d-973e-3c760ffb715d")));
  const found = await pendingWrapUp(campaign!);
  console.log(found ? `${found.kind} ${found.callId} ${found.lead.name} · ${found.lead.company} · ${found.lead.stepLabel}` : "none");
});
process.exit(0);
