import { runInOrganization } from "@/lib/tenancy/scope";
import { getPlatformCredentials } from "@/lib/platform/credentials";
await runInOrganization("af3d6002-2d0f-4c8b-9175-1f76f37122e0", async () => {
  const c = (await getPlatformCredentials("calcom"))!;
  const headers = { Authorization: `Bearer ${c.apiKey}`, "cal-api-version": "2024-06-14" };
  const list: any = await (await fetch("https://api.cal.com/v2/webhooks", { headers })).json();
  for (const w of list.data ?? []) {
    console.log("payloadTemplate:", w.payloadTemplate === null || w.payloadTemplate === undefined || w.payloadTemplate === "" ? "default" : "CUSTOM", "| version:", w.version, "| customHeaders:", w.customHeaders ? Object.keys(w.customHeaders).length : 0);
    const one: any = await (await fetch(`https://api.cal.com/v2/webhooks/${w.id}`, { headers })).json();
    const secret = one?.data?.secret ?? w.secret;
    console.log("secret returned by Cal.com:", secret === undefined ? "not returned" : secret === null ? "none set" : secret === c.webhookSecret ? "MATCHES AgentSDR" : "DIFFERENT from AgentSDR");
  }
});
process.exit(0);
