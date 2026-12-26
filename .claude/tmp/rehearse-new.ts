import { runInOrganization } from "@/lib/tenancy/scope";
import { resolveRehearsal } from "@/lib/calls/rehearsal";
import { rehearseAgent } from "@/lib/calls/liveAgent";
import { flushLangfuse } from "@/lib/observability/langfuse";
const org = "af3d6002-2d0f-4c8b-9175-1f76f37122e0";
const open = [
  { role: "lead", text: "Hello?" },
  { role: "agent", text: "Hi, is this Kavya?" },
  { role: "lead", text: "Yes, speaking." },
  { role: "agent", text: "Hi Kavya, this is Nisha from Kandid. We work with brands like Supply Six and Water Science on getting more sales from their website. I'm calling on behalf of Bhavya, our co-founder. Is this an okay moment for a quick chat?" },
];
const cases: [string, { role: string; text: string }[]][] = [
  ["opening", [{ role: "lead", text: "Hello?" }]],
  ["after ok", [...open, { role: "lead", text: "Yeah sure, go ahead." }]],
  ["hindi", [...open, { role: "lead", text: "Haan boliye, kya hai ye? Thoda jaldi bataiye." }]],
  ["explain simply", [...open, { role: "lead", text: "Okay, but I don't get it. What exactly do you do?" }]],
  ["send details", [...open, { role: "lead", text: "Just send me the details on WhatsApp, I'll have a look." }]],
  ["already ab test", [...open, { role: "lead", text: "We already do A/B testing with our agency, so we're fine." }]],
  ["woocommerce", [...open, { role: "lead", text: "We're on WooCommerce, not Shopify. Does it work?" }]],
  ["unsure / risk", [...open, { role: "lead", text: "Sounds interesting but I'm not sure it's worth the risk right now." }]],
  ["unclear time", [...open, { role: "lead", text: "Sure, a demo works." }, { role: "agent", text: "Great! Would Thursday around 3 PM suit you?" }, { role: "lead", text: "Hmm..." }]],
  ["busy", [...open, { role: "lead", text: "I'm driving right now, call me tomorrow at 6 PM." }]],
  ["where calling from", [...open, { role: "lead", text: "Where are you calling from? How did you find me?" }]],
];
const only = process.argv[2];
await runInOrganization(org, async () => {
  const { request, knowledge, context } = await resolveRehearsal({ campaignId: "e8caec99-4b02-400f-9f10-5098ced51a7b" });
  console.log("knowledge:", knowledge.map((k) => `${k.title} (${k.content.length})`).join(", "));
  await Promise.all(cases.filter(([n]) => !only || n === only).map(async ([name, turns]) => {
    try {
      const r = await rehearseAgent(request, knowledge, context, turns as any);
      console.log(`\n### ${name}\nLEAD: ${turns.at(-1)!.text}\nNISHA: ${r.reply}\nTOOLS: ${JSON.stringify(r.tools)}`);
    } catch (e) { console.log(`\n### ${name} ERROR`, e); }
  }));
});
await flushLangfuse();
process.exit(0);
