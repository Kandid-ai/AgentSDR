import { runInOrganization } from "@/lib/tenancy/scope";
import { saveChannelRules } from "@/lib/channels/rules.server";
await runInOrganization("af3d6002-2d0f-4c8b-9175-1f76f37122e0", async () => {
  const saved = await saveChannelRules("whatsapp", { callsPerDay: 50 }, null);
  console.log("callsPerDay =", saved.values.callsPerDay, "customized:", saved.customized.join(", "));
});
process.exit(0);
