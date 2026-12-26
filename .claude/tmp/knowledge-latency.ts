// Usage: bun --env-file=.env.local --conditions=react-server run .claude/tmp/knowledge-latency.ts [rounds]
// How long Gemini Live takes to start speaking with the Test campaign's full knowledge, the old 12k cut, and none.
import { runInOrganization } from "@/lib/tenancy/scope";
import { resolveRehearsal } from "@/lib/calls/rehearsal";
import { liveSetup, agentInstructions, type KnowledgeDocument } from "@/lib/calls/liveAgent";
const org = "af3d6002-2d0f-4c8b-9175-1f76f37122e0";
const URL_ = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";
const rounds = Number(process.argv[2] ?? 5);
const { request, knowledge, context } = await runInOrganization(org, () => resolveRehearsal({ campaignId: "e8caec99-4b02-400f-9f10-5098ced51a7b" }));

function oldCut(docs: KnowledgeDocument[]) {
  let left = 12_000; const out: KnowledgeDocument[] = [];
  for (const d of docs) { if (left <= 200) continue; const take = Math.min(d.content.length, 5_000, left); out.push({ title: d.title, content: d.content.slice(0, take) }); left -= take; }
  return out;
}
const variants: Record<string, KnowledgeDocument[]> = { full: knowledge, cut12k: oldCut(knowledge), none: [] };
for (const [k, v] of Object.entries(variants)) console.log(k.padEnd(7), "prompt", agentInstructions(request, v, context).length, "chars");

const LEAD_TURNS = ["Yes, speaking.", "How does it actually work?", "What does it cost?"];
function run(docs: KnowledgeDocument[]): Promise<number[]> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${URL_}?key=${encodeURIComponent(process.env.GEMINI_API_KEY!)}`);
    const t0 = performance.now(); const times: number[] = []; let sentAt = 0; let gotAudio = false; let turn = -1;
    const timer = setTimeout(() => { ws.close(); reject(new Error("timeout")); }, 60_000);
    const send = (text: string) => { sentAt = performance.now(); gotAudio = false; ws.send(JSON.stringify({ clientContent: { turns: [{ role: "user", parts: [{ text }] }], turnComplete: true } })); };
    ws.onopen = () => ws.send(JSON.stringify({ setup: liveSetup(request, docs, context) }));
    ws.onerror = (e) => { clearTimeout(timer); reject(e); };
    ws.onmessage = async (event) => {
      const raw = typeof event.data === "string" ? event.data : new TextDecoder().decode(event.data instanceof Blob ? await event.data.arrayBuffer() : event.data);
      const m = JSON.parse(raw);
      if (m.setupComplete) { times.push(performance.now() - t0); turn = 0; send("[Call note: the call has just connected and the person is on the line. Open the call now.]"); return; }
      if (m.toolCall) ws.send(JSON.stringify({ toolResponse: { functionResponses: m.toolCall.functionCalls.map((c: any) => ({ id: c.id, name: c.name, response: { ok: true } })) } }));
      const parts = m.serverContent?.modelTurn?.parts ?? [];
      if (!gotAudio && parts.some((p: any) => p.inlineData)) { gotAudio = true; times.push(performance.now() - sentAt); }
      if (m.serverContent?.turnComplete && gotAudio) {
        if (turn < LEAD_TURNS.length) send(LEAD_TURNS[turn++]);
        else { clearTimeout(timer); ws.close(); resolve(times); }
      }
    };
  });
}
const results: Record<string, number[][]> = { full: [], cut12k: [], none: [] };
for (let r = 0; r < rounds; r++) for (const k of Object.keys(variants)) {
  try { const t = await run(variants[k]); results[k].push(t); console.log(`round ${r + 1} ${k.padEnd(7)} setup ${t[0].toFixed(0)} ms | first words after: ${t.slice(1).map((x) => x.toFixed(0)).join(", ")} ms`); }
  catch (e) { console.log(`round ${r + 1} ${k} failed: ${e}`); }
}
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : NaN; };
console.log("\nmedians (ms):  setup | greeting | reply 1 | reply 2 | reply 3");
for (const [k, rs] of Object.entries(results)) console.log(k.padEnd(7), [0, 1, 2, 3, 4].map((i) => median(rs.map((t) => t[i]).filter((x) => x !== undefined)).toFixed(0).padStart(6)).join(" |"));
process.exit(0);
