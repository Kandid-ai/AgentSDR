import { runInOrganization } from "@/lib/tenancy/scope";
import { resolveRehearsal } from "@/lib/calls/rehearsal";
import { rehearseAgent } from "@/lib/calls/liveAgent";
import { flushLangfuse } from "@/lib/observability/langfuse";
await runInOrganization("af3d6002-2d0f-4c8b-9175-1f76f37122e0", async () => {
  const { request, knowledge, context } = await resolveRehearsal({ campaignId: "e8caec99-4b02-400f-9f10-5098ced51a7b" });
  const r = await rehearseAgent(request, knowledge, context, [{ role: "lead", text: "Hello?" }] as any);
  console.log("NISHA:", r.reply);
});
await flushLangfuse();
process.exit(0);
