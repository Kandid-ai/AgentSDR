import "server-only";

import { requirePlatformCredentials } from "@/lib/platform/credentials";
import { CallApiError } from "./sessions";

const GOLOGIN_API = "https://api.gologin.com";
const TIMEOUT_MS = 20_000;

/**
 * A random device fingerprint from GoLogin (GET /browser/fingerprint?os=lin):
 * the parts a profile needs to look like one real machine. GoLogin requires
 * userAgent, resolution and platform whenever `navigator` is sent.
 */
export type GologinFingerprint = {
  navigator: { userAgent: string; resolution: string; platform: string; [key: string]: unknown };
  [key: string]: unknown;
};

/**
 * The body of a new profile for a WhatsApp number: GoLogin's random browser
 * identity (`fingerprint.navigator` — only that: the fingerprint's other parts
 * are not in the shape /browser/custom accepts, e.g. fonts, and GoLogin
 * randomises whatever is left out) with the settings copied from the live "AgentSDR - Pulkit -
 * Phone" profile (read 7 Dec 2026, known to work for WhatsApp calls) on top —
 * Linux, English (WhatsApp Web's labels are read in English), no proxy,
 * WebRTC real. No extension: the worker loads its own.
 */
export function gologinProfileBody(name: string, fingerprint: GologinFingerprint) {
  return {
    name: `AgentSDR - ${name}`,
    os: "lin",
    browserType: "chrome",
    navigator: { ...fingerprint.navigator, language: "en-US" },
    autoLang: false,
    proxy: { mode: "none" },
    webRTC: { mode: "real", enable: true },
    timezone: { fillBasedOnIp: true },
    geolocation: { mode: "prompt", fillBasedOnIp: true },
  };
}

export function isGologinFingerprint(value: unknown): value is GologinFingerprint {
  if (!value || typeof value !== "object") return false;
  const navigator = (value as { navigator?: unknown }).navigator;
  if (!navigator || typeof navigator !== "object") return false;
  const { userAgent, resolution, platform } = navigator as Record<string, unknown>;
  return typeof userAgent === "string" && !!userAgent && typeof resolution === "string" && /^\d+x\d+$/.test(resolution) && typeof platform === "string" && !!platform;
}

/** One line from GoLogin's validation errors: [{ property, constraints, children }] → "navigator.userAgent should not be empty". */
function validationLines(items: unknown[], prefix = ""): string[] {
  const lines: string[] = [];
  for (const item of items) {
    if (typeof item === "string") { lines.push(item); continue; }
    if (!item || typeof item !== "object") continue;
    const { property, constraints, children } = item as { property?: unknown; constraints?: unknown; children?: unknown };
    const path = typeof property === "string" ? `${prefix}${property}` : prefix.replace(/\.$/, "");
    if (constraints && typeof constraints === "object") {
      for (const text of Object.values(constraints)) if (typeof text === "string") lines.push(path && !text.startsWith(path) ? `${path}: ${text}` : text);
    }
    if (Array.isArray(children)) lines.push(...validationLines(children, path ? `${path}.` : ""));
  }
  return lines;
}

/** What to tell the person when GoLogin answered `status` with `bodyText`. */
export function gologinErrorMessage(status: number, bodyText: string, action = "create the browser profile"): string {
  if (status === 401 || status === 403) return "GoLogin refused the API token — check Settings → WhatsApp → Integrations";
  let detail = bodyText.trim();
  try {
    const parsed: unknown = JSON.parse(bodyText);
    if (parsed && typeof parsed === "object") {
      const { message, error } = parsed as { message?: unknown; error?: unknown };
      if (Array.isArray(message) && message.length > 0) detail = validationLines(message).join("; ") || detail;
      else if (typeof message === "string" && message.trim()) detail = message.trim();
      else if (typeof error === "string" && error.trim()) detail = error.trim();
    }
  } catch {
    // not JSON: the trimmed text stands
  }
  if (detail.length > 300) detail = `${detail.slice(0, 300)}…`;
  return `GoLogin could not ${action}: ${detail || `HTTP ${status}`}`;
}

async function gologinFetch(path: string, method: "GET" | "POST" | "DELETE", body?: unknown): Promise<Response> {
  const { apiToken } = await requirePlatformCredentials("gologin");
  try {
    return await fetch(`${GOLOGIN_API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${apiToken}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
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
  const fingerprintResponse = await gologinFetch("/browser/fingerprint?os=lin", "GET");
  const fingerprintText = await fingerprintResponse.text();
  if (!fingerprintResponse.ok) throw failure(fingerprintResponse, fingerprintText, "make a device fingerprint");
  let fingerprint: unknown;
  try {
    fingerprint = JSON.parse(fingerprintText);
  } catch {
    fingerprint = null;
  }
  if (!isGologinFingerprint(fingerprint)) throw new CallApiError(502, "GoLogin returned a device fingerprint without a user agent, screen size or platform");
  const response = await gologinFetch("/browser/custom", "POST", gologinProfileBody(name, fingerprint));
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
