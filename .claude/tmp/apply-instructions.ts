/** Puts the post-persona-test instructions in place: knowledge fixes, calling instructions, Test campaign. Dry run unless --apply. */
import { sql } from "drizzle-orm";
import { readFileSync, writeFileSync } from "fs";
import { db } from "@/lib/db";
import { runInOrganization } from "@/lib/tenancy/scope";
import { getKnowledgeDocument, updateKnowledgeDocument } from "@/lib/crm/knowledge-service";
import { updateCrmAiInstructions } from "@/lib/crm/aiSettings";

const ORG = "af3d6002-2d0f-4c8b-9175-1f76f37122e0";
const CAMPAIGN = "e8caec99-4b02-400f-9f10-5098ced51a7b";
const DIR = "/private/tmp/claude-501/-Users-pulkitgarg-Desktop-Coding-GTM-tools-AgentSDR-v2/05d18cc9-2c45-4d68-a3e1-dc6dbcf8e760/scratchpad/new";
const apply = process.argv.includes("--apply");
const talkTrack = readFileSync(`${DIR}/talk-track.md`, "utf8");

type Edit = [old: string, replacement: string] | { from: string; to: string; replacement: string };
const DOCS: Record<string, { title: string; edits: Edit[] }> = {
  "75fb2df1-7df1-408a-8213-863dbb781c63": {
    title: "Short Description",
    edits: [
      ["Never introduce yourself as an AI agent. You are Nisha from Kandid, calling on behalf of Bhavya.", "You are Nisha from Kandid, calling on behalf of Bhavya."],
      ["## 3. How the Product Works", `${talkTrack}## 3. How the Product Works`],
      [
        `"I understand. Just to clarify, I reached out because I was looking at your ads and noticed an opportunity to make the landing page experience more relevant to the traffic you're already bringing in. Would you be open to hearing the idea briefly?"`,
        `"I understand. Just so you know why I called: we help brands get more sales from the ads they already run, by making the page people land on match the ad they clicked. Can I take twenty seconds to explain?"`,
      ],
      [
        `"Of course. I can share a short overview and an example. Would it also make sense to schedule a quick demo so Bhavya can show you how this could work for your brand?"`,
        `Only the demo booking link is sent after a call, so never promise an overview or an example. Say: "The easiest way to see it is a quick 15-minute look with Bhavya. If you'd like that, you'll get her booking link on WhatsApp right after this call." If they don't want a demo, offer to call back at a better time.`,
      ],
      [
        `The reason I called is that I was looking at your ads and genuinely felt there could be an opportunity to improve the website experience. I thought it was worth reaching out to share the idea."`,
        `I called because we've helped brands like yours get more sales from the same ads, and I genuinely thought it could be useful."`,
      ],
      [`"Would you be comfortable if I took 20 seconds to explain what I noticed?"`, `"Would you be comfortable if I took 20 seconds to explain the idea?"`],
      [
        `I can share his calendar link so you can pick a convenient time."`,
        `You'll get her booking link on WhatsApp right after this call, so you can pick a time that suits you."`,
      ],
      ["Share: [https://cal.com/bhavya-from-kandid/30min](https://cal.com/bhavya-from-kandid/30min)", "The link goes out on WhatsApp automatically after the call. Never read it out."],
      ["Do not invent discounts, limited slots or urgency.", "Do not invent discounts, limited slots or urgency.\n\n**Free trial:** anyone interested can start with a one-week free trial on five of their ads. Offer it when they're unsure or ask about risk or commitment."],
      [
        "You should sound like a knowledgeable, friendly person who has researched the prospect's brand.",
        "You should sound like a knowledgeable, friendly person who understands D2C brands and their ads.",
      ],
      [
        "When explaining why you called, make it clear that you noticed something specific about their ads or landing pages and genuinely thought Kandid could help.",
        "Only say you noticed something specific about their ads or pages when the call's brief gives you research on this brand. Without it, explain the general problem and ask about their setup.",
      ],
    ],
  },
  "0a6653d5-7a7f-4a68-ac4b-80231f05ec26": {
    title: "Playbook",
    edits: [
      {
        from: `Agent:\n\n"I was looking through [Brand Name]'s Meta Ad Library`,
        to: `reflected on the website."`,
        replacement: `Without brand research (the usual case), explain the general problem, then ask:\n\n"Most brands run different ads for the same product: one about ingredients, one about a result, one about a problem. But everyone who clicks lands on the same product page, so the promise in the ad gets lost. Is that how it works for you too?"\n\nOnly when the call's brief gives you research on this brand may you say "I was looking at your ads and noticed…", followed by the actual observation.`,
      },
      [
        `We've built an AI platform that analyses your Meta ads and automatically creates product page experiences based on the messaging of each ad."`,
        `We read each of your ads and automatically make a version of your product page that continues what that ad promised."`,
      ],
      [`"How are you currently approaching landing page optimisation for your different ad campaigns?"`, `"When someone clicks one of your ads, where do they land? Your regular product page?"`],
      [`"How does your team currently approach conversion rate optimisation?"`, `"Do you run different ads for the same product? Say one about ingredients and one about results?"`],
      [
        `"We've tested this across different brands and have seen some meaningful improvements in conversion and revenue."\n\nIf they want numbers, use the approved case studies in Section 5.`,
        `Give one number early; don't wait to be asked:\n\n"With a women's plant-protein brand, the matched pages brought in about fifty-seven percent more revenue from the same ads."\n\nMore numbers are in the case studies below.`,
      ],
      ["If interested, share the calendar link.", "If interested, tell them Bhavya's booking link comes to them on WhatsApp right after this call. If they're interested but unsure, offer the one-week free trial on five ads."],
      [
        `"Absolutely, I understand. Would it be better if Bhavya called you back at another time?"\n\nAsk for a specific day and time.`,
        `"Absolutely, I understand. When would be a better time for me to call you back?"\n\nAsk for a rough day and time, and say it back to check.`,
      ],
      [
        `I was looking at your ads and noticed a potential opportunity to improve the alignment between your ad messaging and landing pages."`,
        `The idea is simple: the page people land on should continue what the ad they clicked promised."`,
      ],
      [
        `"Absolutely. I can share a quick overview and an example."\n\nThen:\n\n"Would it also make sense to schedule a 15-minute demo if the idea looks relevant?"\n\nIf they only want WhatsApp information, respect that preference and record the request.`,
        `Only the demo booking link is sent on WhatsApp after a call. Never promise an overview, an example or a deck. Say:\n\n"The quickest way to see it is a 15-minute look with Bhavya. If you'd like that, you'll get her booking link on WhatsApp right after this call."\n\nIf they don't want a demo, give the key point in a sentence and offer to call back at a better time.`,
      ],
      [
        "Once the prospect agrees to a demo, share Bhavya's calendar link directly.",
        "Once the prospect agrees to a demo, the booking link goes to them on WhatsApp automatically after the call. Never read the link out.",
      ],
      [
        `"Perfect. I'll share Bhavya's calendar link with you. You can pick a convenient time for a quick 15-minute walkthrough."`,
        `"Perfect. You'll get Bhavya's booking link on WhatsApp right after this call. Pick any time that suits you for a quick 15-minute walkthrough."`,
      ],
      ["Introduce yourself as an AI calling assistant.\n\n", ""],
    ],
  },
  "19d8fdb4-955c-4f06-a660-49c3248e7e56": {
    title: "Objection handling",
    edits: [
      [
        `"I was looking at [Brand Name]'s Meta ads and noticed a potential opportunity around how the ad messaging carries through to your product pages. I genuinely felt our solution could be relevant."`,
        `"We help D2C brands get more sales from the ads they already run, by making the page people land on match the ad they clicked. I thought it could be relevant for [Brand Name]."\n\nOnly mention their actual ads if the call's brief gives you research on this brand.`,
      ],
      [
        `I was looking at your ads and genuinely felt there could be an opportunity to improve the website experience."`,
        `We've helped brands like yours get more sales from the same ads, and I genuinely thought it could be useful."`,
      ],
      [`"Would you be comfortable if I took 20 seconds to explain what I noticed?"`, `"Would you be comfortable if I took 20 seconds to explain the idea?"`],
      ["offer a demo or WhatsApp overview.", "offer a demo (the booking link comes on WhatsApp after the call) or a call-back at a better time."],
      [
        `"Understood. That's also why we're currently offering a relatively low-cost pilot."`,
        `"Understood. You can start with a one-week free trial on five of your ads, and after that the pilot is relatively low-cost."`,
      ],
      ["If appropriate, offer to share information on WhatsApp or arrange a follow-up.", "If appropriate, offer the one-week free trial on five ads, or a call-back at a better time."],
    ],
  },
};

const CAMPAIGN_INSTRUCTIONS = `You're calling D2C wellness brands in India. It's festive season, when most brands spend more on ads than usual, so every click that lands on a page that doesn't match the ad costs them more right now. Use that as the reason it's worth a look now.

Use the example that matches their category (Knowledge: "Examples by category").

Goal: a 15-minute demo with Bhavya.`;
const BOOKING_URL = "https://cal.com/bhavya-from-kandid/30min";

function edit(content: string, change: Edit): string {
  if (Array.isArray(change)) {
    const [old, replacement] = change;
    const count = content.split(old).length - 1;
    if (count !== 1) throw new Error(`expected 1 match, found ${count}: ${old.slice(0, 80)}`);
    return content.replace(old, () => replacement);
  }
  const start = content.indexOf(change.from);
  const end = content.indexOf(change.to, start);
  if (start < 0 || end < 0 || content.indexOf(change.from, start + 1) >= 0) throw new Error(`range not found once: ${change.from.slice(0, 60)}`);
  return content.slice(0, start) + change.replacement + content.slice(end + change.to.length);
}

await runInOrganization(ORG, async () => {
  for (const [id, { title, edits }] of Object.entries(DOCS)) {
    const doc = await getKnowledgeDocument(id);
    const current = doc.versions.at(-1)!.content;
    const next = edits.reduce(edit, current);
    writeFileSync(`${DIR}/kb-${title.replace(/\W+/g, "_")}.md`, next);
    console.log(`${title}: v${doc.latestVersion}, ${current.length} → ${next.length} chars`);
    if (apply) console.log("  saved v" + (await updateKnowledgeDocument(id, { content: next })).latestVersion);
  }
  const blocks = JSON.parse(readFileSync(`${DIR}/calling-instructions.json`, "utf8"));
  console.log(`calling instructions: ${blocks.length} blocks, ${blocks.reduce((n: number, b: any) => n + b.content.length, 0)} chars`);
  if (apply) {
    const saved = await updateCrmAiInstructions({ callingInstructions: blocks });
    console.log("  saved:", saved.callingInstructions.map((b) => b.title).join(" | "));
    await db.execute(sql`update call_campaigns set ai_instructions = ${CAMPAIGN_INSTRUCTIONS}, ai_booking_url = ${BOOKING_URL}, updated_at = now() where id = ${CAMPAIGN} and organization_id = ${ORG}`);
    console.log("  campaign updated");
  }
});
process.exit(0);
