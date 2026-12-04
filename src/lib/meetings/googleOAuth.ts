/**
 * The pure half of "Connect my Google Calendar" (docs/crm/meetings-integrations-plan.md):
 * the authorize URL, the redirect URI and reading the account's email from
 * the id_token Google returned. The network half is google.ts.
 */

export const GOOGLE_CALENDAR_READONLY_SCOPE = "https://www.googleapis.com/auth/calendar.readonly";
export const GOOGLE_CALENDAR_SCOPES = ["openid", "email", GOOGLE_CALENDAR_READONLY_SCOPE] as const;
export const GOOGLE_CALENDAR_CALLBACK_PATH = "/api/integrations/google-calendar/callback";
const AUTHORIZE_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";

/** `${origin}/api/integrations/google-calendar/callback`, or null without a public origin. */
export function googleCalendarRedirectUri(origin: string | null): string | null {
  return origin ? `${origin.replace(/\/+$/, "")}${GOOGLE_CALENDAR_CALLBACK_PATH}` : null;
}

/** Google's consent screen: pick the account, read-only calendar, offline access (a refresh token), always asking. */
export function googleCalendarAuthorizeUrl(input: { clientId: string; redirectUri: string; state: string; loginHint?: string | null }): string {
  const params = new URLSearchParams({
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    response_type: "code",
    scope: GOOGLE_CALENDAR_SCOPES.join(" "),
    access_type: "offline",
    // The account chooser first: with several Google accounts signed in,
    // Google otherwise guesses one (authuser=N) and its consent page can 403.
    prompt: "select_account consent",
    include_granted_scopes: "true",
    state: input.state,
  });
  if (input.loginHint) params.set("login_hint", input.loginHint);
  return `${AUTHORIZE_ENDPOINT}?${params.toString()}`;
}

/**
 * The email in an id_token's payload. The token came straight from Google's
 * token endpoint over TLS (not through the browser), so its signature is not
 * re-checked here; only a verified email is taken.
 */
export function idTokenEmail(idToken: string | null | undefined): string | null {
  const payload = idToken?.split(".")[1];
  if (!payload) return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { email?: unknown; email_verified?: unknown };
    if (typeof claims.email !== "string" || claims.email_verified === false || claims.email_verified === "false") return null;
    return claims.email.trim().toLowerCase() || null;
  } catch {
    return null;
  }
}

/** Whether the granted scopes include reading the calendar (a person can untick it on Google's screen). */
export function grantsCalendarRead(scope: string | null | undefined): boolean {
  return (scope ?? "").split(/\s+/).includes(GOOGLE_CALENDAR_READONLY_SCOPE);
}
