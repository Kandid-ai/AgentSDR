// Usage: bun --env-file=.env.local --conditions=react-server run .claude/tmp/add-leads.ts <leads.json> <campaignId>
import { readFileSync } from "node:fs";
import { runInOrganization } from "@/lib/tenancy/scope";
import { upsertManualPerson } from "@/lib/leads/manualImport";
import { addPeopleToAiCampaign } from "@/lib/calls/aiCampaigns/campaigns.server";
const [file, campaignId] = process.argv.slice(2);
const org = "af3d6002-2d0f-4c8b-9175-1f76f37122e0";
const leads = JSON.parse(readFileSync(file, "utf8")) as Array<Record<string, string | null>>;
await runInOrganization(org, async () => {
  const ids: string[] = [];
  for (const lead of leads) {
    const { personId, created } = await upsertManualPerson({ ...lead, notes: process.env.LEAD_NOTES ?? "Source: RocketReach (Nov 2026)" });
    ids.push(personId);
    console.log(created ? "created" : "updated", lead.fullName, "·", lead.companyName);
  }
  console.log(JSON.stringify(await addPeopleToAiCampaign(campaignId, ids)));
});
process.exit(0);
