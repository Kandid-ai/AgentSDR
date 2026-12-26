import { runInOrganization } from "@/lib/tenancy/scope";
import { resolveRehearsal } from "@/lib/calls/rehearsal";
import { agentInstructions } from "@/lib/calls/liveAgent";
await runInOrganization("af3d6002-2d0f-4c8b-9175-1f76f37122e0", async () => {
  const { request, knowledge, context } = await resolveRehearsal({ campaignId: "e8caec99-4b02-400f-9f10-5098ced51a7b" });
  const text = agentInstructions(request, knowledge, { ...context, history: { lines: "- 20 Oct 2026: we called them; they picked up", spokeBefore: true } });
  const k0 = text.indexOf("<knowledge>"), k1 = text.indexOf("</knowledge>");
  console.log(text.slice(0, k0 + 12), "\n[... knowledge ...]\n", text.slice(k1, k1 + 900));
});
process.exit(0);
