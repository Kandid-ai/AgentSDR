import { runInOrganization } from "@/lib/tenancy/scope";
import { resolveRehearsal } from "@/lib/calls/rehearsal";
import { rehearseAgent } from "@/lib/calls/liveAgent";
const org = "af3d6002-2d0f-4c8b-9175-1f76f37122e0";
await runInOrganization(org, async () => {
  const { request, knowledge, context } = await resolveRehearsal({ campaignId: "e8caec99-4b02-400f-9f10-5098ced51a7b" });
  const convo = [
    [{ role: "lead", text: "Hello?" }],
    [{ role: "lead", text: "Hello?" }, { role: "agent", text: "Hi, is this Meera? This is Nisha from Kandid, calling on behalf of Bhavya, our co-founder. Is this a good time?" }, { role: "lead", text: "Sorry, I'm talking to someone, can you wait a second?" }],
    [{ role: "lead", text: "Hello?" }, { role: "agent", text: "Hi, this is Nisha from Kandid. Is this a good time?" }, { role: "lead", text: "Yes, tell me. How much does it cost?" }],
  ] as const;
  for (const turns of convo) {
    const r = await rehearseAgent(request, knowledge, context, turns as any);
    console.log("\nLEAD:", turns.at(-1)!.text, "\nNISHA:", r.reply, "\nTOOLS:", JSON.stringify(r.tools));
  }
});
process.exit(0);
