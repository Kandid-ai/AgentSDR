import { createHmac } from "node:crypto";
import { runInOrganization } from "@/lib/tenancy/scope";
import { getPlatformCredentials } from "@/lib/platform/credentials";
const org = "af3d6002-2d0f-4c8b-9175-1f76f37122e0";
const url = `https://app.agentsdr.ai/api/webhooks/calcom?org=${org}`;
await runInOrganization(org, async () => {
  const secret = (await getPlatformCredentials("calcom"))!.webhookSecret;
  const post = async (label: string, body: object, sign: string | null) => {
    const raw = JSON.stringify(body);
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (sign) headers["x-cal-signature-256"] = createHmac("sha256", sign).update(raw).digest("hex");
    const r = await fetch(url, { method: "POST", headers, body: raw });
    console.log(label.padEnd(44), r.status, await r.text());
  };
  await post("unsigned", { triggerEvent: "PING" }, null);
  await post("signed with a wrong secret", { triggerEvent: "PING" }, "wrong-secret");
  await post("signed PING (ignored event)", { triggerEvent: "PING", payload: {} }, secret);
  await post("signed booking, code that matches no lead", { triggerEvent: "BOOKING_CREATED", payload: { uid: "agentsdr-test", startTime: "2030-01-01T05:00:00Z", metadata: { c: "zzzz" } } }, secret);
});
process.exit(0);
