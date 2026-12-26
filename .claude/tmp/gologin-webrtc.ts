// Reads (and with --set <mode>, changes) the WebRTC setting of a station's GoLogin profile.
// Prints no secrets.
import { db } from "@/lib/db";
import { callingStations } from "@/lib/calls/schema";
import { eq } from "drizzle-orm";
import { getPlatformCredentials } from "@/lib/platform/credentials";
import { runInOrganization } from "@/lib/tenancy/scope";

const STATION_ID = "16be996e-d9c6-47ab-bc70-2f5a3ac36a78";
const setIndex = process.argv.indexOf("--set");
const newMode = setIndex > 0 ? process.argv[setIndex + 1] : null;

const [station] = await db.select().from(callingStations).where(eq(callingStations.id, STATION_ID));
await runInOrganization(station.organizationId, async () => {
  const creds = await getPlatformCredentials("gologin");
  if (!creds || !station.gologinProfileId) throw new Error("no GoLogin token or profile id");
  const url = `https://api.gologin.com/browser/${station.gologinProfileId}`;
  const headers = { Authorization: `Bearer ${creds.apiToken}`, "Content-Type": "application/json" };
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`GET ${res.status}`);
  const profile = (await res.json()) as Record<string, unknown> & { webRTC?: Record<string, unknown> };
  console.log("profile:", profile.name, "| webRTC:", JSON.stringify(profile.webRTC));
  if (!newMode) return;
  const before = profile.webRTC ?? {};
  profile.webRTC = newMode === "restore" ? { ...before, mode: "alerted", isEmptyIceList: true, enabled: true } : newMode === "allow-ice" ? { ...before, isEmptyIceList: false } : { ...before, mode: newMode, enabled: newMode !== "disabled" };
  const put = await fetch(url, { method: "PUT", headers, body: JSON.stringify(profile) });
  console.log("PUT", put.status, (await put.text()).slice(0, 200).replace(/"(token|password|username)":"[^"]*"/g, '"$1":"…"'));
  const again = (await (await fetch(url, { headers })).json()) as { webRTC?: unknown };
  console.log("now webRTC:", JSON.stringify(again.webRTC));
});
process.exit(0);
