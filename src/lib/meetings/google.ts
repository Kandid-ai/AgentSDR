import "server-only";

/**
 * Google OAuth for "Connect my Google Calendar" (docs/crm/meetings-integrations-plan.md),
 * with the app's own Google OAuth client — GOOGLE_CLIENT_ID / _SECRET in env,
 * platform infrastructure like Google sign-in. Exchanges the code, keeps one
 * OAuth2 client per connection in memory (it holds the access token until it
 * expires and refreshes it from the refresh token), and revokes on
 * disconnect. The pure half is googleOAuth.ts.
 */
import { createHash } from "node:crypto";
import { google } from "googleapis";
import { publicAppUrl } from "@/lib/http/publicAppUrl";
import { googleCalendarRedirectUri, idTokenEmail } from "./googleOAuth";

type OAuth2Client = InstanceType<typeof google.auth.OAuth2>;

export type GoogleOAuthConfig = { clientId: string; clientSecret: string };

/** The app's Google OAuth client, or null when this deployment has none. */
export function googleOAuthConfig(): GoogleOAuthConfig | null {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

export function currentGoogleRedirectUri(): string | null {
  return googleCalendarRedirectUri(publicAppUrl());
}

export class GoogleNotConfiguredError extends Error {
  readonly status = 409;
  readonly code = "GOOGLE_NOT_CONFIGURED";
  constructor() {
    super("Google sign-in isn't set up on this deployment: set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (Settings → Meetings & calls shows the steps).");
    this.name = "GoogleNotConfiguredError";
  }
}

function requireConfig(): GoogleOAuthConfig {
  const config = googleOAuthConfig();
  if (!config) throw new GoogleNotConfiguredError();
  return config;
}

function newClient(redirectUri?: string | null): OAuth2Client {
  const config = requireConfig();
  return new google.auth.OAuth2(config.clientId, config.clientSecret, redirectUri ?? undefined);
}

export type GoogleCodeExchange = {
  refreshToken: string | null;
  scope: string | null;
  accountEmail: string | null;
};

/** The authorization code for tokens. The redirect URI must be the one the authorize URL named. */
export async function exchangeGoogleCode(code: string, redirectUri: string): Promise<GoogleCodeExchange> {
  const client = newClient(redirectUri);
  const { tokens } = await client.getToken(code);
  let accountEmail = idTokenEmail(tokens.id_token);
  if (!accountEmail && tokens.access_token) {
    // No id_token (should not happen with the openid scope): ask userinfo.
    try {
      client.setCredentials(tokens);
      const info = await google.oauth2({ version: "v2", auth: client }).userinfo.get();
      accountEmail = info.data.email?.trim().toLowerCase() || null;
    } catch (error) {
      console.warn(`[meetings] Google userinfo failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { refreshToken: tokens.refresh_token ?? null, scope: tokens.scope ?? null, accountEmail };
}

/** One OAuth2 client per connection, re-made when its refresh token changes (a reconnect). */
const clients = new Map<string, { fingerprint: string; client: OAuth2Client }>();

function fingerprint(refreshToken: string): string {
  return createHash("sha256").update(refreshToken).digest("base64url");
}

/** An authorized client for the connection; it refreshes its access token by itself when it expires. */
export function googleClientForConnection(connectionId: string, refreshToken: string): OAuth2Client {
  const print = fingerprint(refreshToken);
  const cached = clients.get(connectionId);
  if (cached && cached.fingerprint === print) return cached.client;
  const client = newClient();
  client.setCredentials({ refresh_token: refreshToken });
  clients.set(connectionId, { fingerprint: print, client });
  return client;
}

export function forgetGoogleClient(connectionId: string): void {
  clients.delete(connectionId);
}

/** Revokes the grant at Google. Best effort: a failure is logged, never thrown. */
export async function revokeGoogleToken(refreshToken: string): Promise<void> {
  try {
    const response = await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(refreshToken)}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok && response.status !== 400) console.warn(`[meetings] Google revoke answered ${response.status}`);
  } catch (error) {
    console.warn(`[meetings] Google revoke failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** The HTTP status of a googleapis (gaxios) error, if it has one. */
export function googleErrorStatus(error: unknown): number | null {
  if (!error || typeof error !== "object") return null;
  const candidate = error as { status?: unknown; code?: unknown; response?: { status?: unknown } };
  const status = candidate.response?.status ?? candidate.status ?? candidate.code;
  const number = typeof status === "number" ? status : typeof status === "string" ? Number(status) : NaN;
  return Number.isInteger(number) ? number : null;
}

/** The refresh token no longer works (revoked, expired, password changed): the person must reconnect. */
export function isInvalidGrant(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const data = (error as { response?: { data?: unknown } }).response?.data;
  if (data && typeof data === "object" && (data as { error?: unknown }).error === "invalid_grant") return true;
  return error instanceof Error && /invalid_grant/i.test(error.message);
}
