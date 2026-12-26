import { runInOrganization } from "@/lib/tenancy/scope";
import { getPlatformCredentials } from "@/lib/platform/credentials";
import { calcomWebhookUrl } from "@/lib/calls/aiCampaigns/booking";
const org = "af3d6002-2d0f-4c8b-9175-1f76f37122e0";
await runInOrganization(org, async () => {
  const c = await getPlatformCredentials("calcom");
  console.log("connected:", !!c, "| secret length:", c?.webhookSecret?.length ?? 0, "| api key:", c?.apiKey ? `${c.apiKey.slice(0, 8)}… (${c.apiKey.length})` : "none");
  console.log("webhook URL (from this env's public URL):", calcomWebhookUrl(org));
  if (c?.apiKey) {
    for (const [label, url, headers] of [
      ["v2", "https://api.cal.com/v2/webhooks", { Authorization: `Bearer ${c.apiKey}`, "cal-api-version": "2024-06-14" }],
      ["v1", `https://api.cal.com/v1/webhooks?apiKey=${encodeURIComponent(c.apiKey)}`, {}],
    ] as const) {
      const r = await fetch(url, { headers: headers as Record<string, string> });
      const body: any = await r.json().catch(() => null);
      const list = body?.data ?? body?.webhooks ?? [];
      console.log(`\n${label} ${r.status}`, Array.isArray(list) ? "" : JSON.stringify(body).slice(0, 200));
      if (Array.isArray(list)) for (const w of list) console.log(" -", w.subscriberUrl, "| active:", w.active, "| triggers:", (w.triggers ?? w.eventTriggers ?? []).join(","), "| has secret:", !!w.secret || w.secret === undefined ? "?" : "no");
      if (r.ok) break;
    }
  }
});
process.exit(0);
