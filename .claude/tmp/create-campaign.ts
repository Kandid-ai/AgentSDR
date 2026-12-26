import { runInOrganization } from "@/lib/tenancy/scope";
import { createAiCampaign } from "@/lib/calls/aiCampaigns/campaigns.server";
const org = "af3d6002-2d0f-4c8b-9175-1f76f37122e0";
const created = await runInOrganization(org, () =>
  createAiCampaign({
    name: "Beauty D2C India — mid-size",
    description: "Indian beauty & personal-care D2C brands with ~$1–5M (₹8–42 Cr) yearly online sales (clean_domains). Founders, D2C / growth / performance-marketing heads, from RocketReach. Not launched.",
  }),
);
console.log(created.id, "|", created.name, "| launched:", (created as unknown as { launchedAt?: unknown }).launchedAt ?? null);
process.exit(0);
