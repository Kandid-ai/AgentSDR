import { runInOrganization } from "@/lib/tenancy/scope";
import { getKnowledgeDocument, updateKnowledgeDocument } from "@/lib/crm/knowledge-service";
import { getCrmAiInstructions, updateCrmAiInstructions } from "@/lib/crm/aiSettings";
const swap = (text: string, old: string, next: string) => {
  if (text.split(old).length !== 2) throw new Error("no single match: " + old.slice(0, 60));
  return text.replace(old, () => next);
};
await runInOrganization("af3d6002-2d0f-4c8b-9175-1f76f37122e0", async () => {
  const id = "75fb2df1-7df1-408a-8213-863dbb781c63";
  const doc = await getKnowledgeDocument(id);
  const content = swap(
    doc.versions.at(-1)!.content,
    `"That's great. What we're doing is slightly different. We create product page experiences based on the specific ad someone clicks, rather than just testing general page variations."`,
    `"That's great. A normal A/B test picks one winning page for all your traffic, but your ads make different promises, so one page can't fit all of them. We make a matching page for every ad automatically, and still test each one against your current page, so you only keep what wins."`,
  );
  console.log("Short Description saved v" + (await updateKnowledgeDocument(id, { content })).latestVersion);
  const current = await getCrmAiInstructions();
  const blocks = current.callingInstructions.map((block) =>
    block.id !== "objections" ? block : {
      ...block,
      content: swap(block.content, "- First hesitation: explore it and offer an alternative.", "- First hesitation: explore it and offer an alternative.\n- Unsure, worried about risk, cost or commitment: offer the one-week free trial on five of their ads (\"if you don't see a difference, you haven't lost anything\")."),
    });
  await updateCrmAiInstructions({ callingInstructions: blocks });
  console.log("objections block updated");
});
process.exit(0);
