import "server-only";

import { requirePlatformCredentials } from "@/lib/platform/credentials";
import { CallApiError } from "./sessions";

const GOLOGIN_API = "https://api.gologin.com";
const TIMEOUT_MS = 20_000;

/**
 * The body of a new profile for a WhatsApp number. Copied from the live
 * "AgentSDR - Pulkit - Phone" profile read 7 Dec 2026, known to work for
 * WhatsApp calls; unspecified fingerprint fields are randomised by GoLogin.
 */
export function gologinProfileBody(name: string) {
  return {
    name: `AgentSDR - ${name}`,
    os: "lin",
    browserType: "chrome",
    navigator: { language: "en-US" },
    autoLang: false,
    proxy: { mode: "none" },
    webRTC: { mode: "real", enable: true },
    timezone: { fillBasedOnIp: true },
    geolocation: { mode: "prompt", fillBasedOnIp: true },
  };
}

/** What to tell the person when GoLogin answered `status` with `bodyText`. */
export function gologinErrorMessage(status: number, bodyText: string, action = "create the browser profile"): string {
  if (status === 401 || status === 403) return "GoLogin refused the API token — check Settings → WhatsApp → Integrations";
  let detail = bodyText.trim();
  try {
    const parsed: unknown = JSON.parse(bodyText);
    if (parsed && typeof parsed === "object") {
      const { message, error } = parsed as { message?: unknown; error?: unknown };
      if (Array.isArray(message) && message.length > 0) detail = message.join("; ");
      else if (typeof message === "string" && message.trim()) detail = message.trim();
      else if (typeof error === "string" && error.trim()) detail = error.trim();
    }
  } catch {
    // not JSON: the trimmed text stands
  }
  if (detail.length > 300) detail = `${detail.slice(0, 300)}…`;
  return `GoLogin could not ${action}: ${detail || `HTTP ${status}`}`;
}

async function gologinFetch(path: string, method: "POST" | "DELETE", body: unknown): Promise<Response> {
  const { apiToken } = await requirePlatformCredentials("gologin");
  try {
    return await fetch(`${GOLOGIN_API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${apiToken}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new CallApiError(502, `Could not reach GoLogin (${reason}) — try again in a moment`);
  }
}

function failure(response: Response, text: string, action: string): CallApiError {
  const refused = response.status === 401 || response.status === 403;
  return new CallApiError(refused ? 409 : 502, gologinErrorMessage(response.status, text, action));
}

/** Creates the GoLogin browser profile for a new number and returns its id. */
export async function createGologinProfile(name: string): Promise<string> {
  const response = await gologinFetch("/browser/custom", "POST", gologinProfileBody(name));
  const text = await response.text();
  if (!response.ok) throw failure(response, text, "create the browser profile");
  let id: unknown;
  try {
    id = (JSON.parse(text) as { id?: unknown }).id;
  } catch {
    id = undefined;
  }
  if (typeof id !== "string" || !id) throw new CallApiError(502, "GoLogin created the browser profile but did not return its id");
  return id;
}

/** Deletes a GoLogin browser profile (204 on success). */
export async function deleteGologinProfile(id: string): Promise<void> {
  const response = await gologinFetch("/browser", "DELETE", { profilesToDelete: [id] });
  if (!response.ok) throw failure(response, await response.text(), "delete the browser profile");
}
