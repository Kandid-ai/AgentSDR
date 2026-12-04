import { after, NextResponse, type NextRequest } from "next/server";
import { isAuthContextError, requireOrgContext } from "@/lib/auth/context";
import { publicAppUrl } from "@/lib/http/publicAppUrl";
import { syncGoogleConnection } from "@/lib/meetings/calendarSync";
import { saveGoogleConnection } from "@/lib/meetings/connections";
import { currentGoogleRedirectUri, exchangeGoogleCode, googleOAuthConfig } from "@/lib/meetings/google";
import { grantsCalendarRead } from "@/lib/meetings/googleOAuth";
import { OAUTH_NONCE_COOKIE, verifyOAuthState } from "@/lib/meetings/oauthState";
import type { GoogleConnectErrorCode } from "@/lib/meetings/types";
import { runInOrganization } from "@/lib/tenancy/scope";

const SETTINGS_PATH = "/settings/meetings";

/**
 * GET /api/integrations/google-calendar/callback — Google sends the person
 * back here (a signed-in session: this path is not public in proxy.ts). The
 * state must be ours, unexpired, started by this person in this organization
 * and bound to this browser's nonce cookie. The refresh token is stored
 * encrypted, the first sync starts after the response, and the person lands
 * on Settings → Meetings & calls with `?connected=google` or `?error=<code>`.
 */
export async function GET(request: NextRequest) {
  const base = publicAppUrl() ?? request.nextUrl.origin;
  const back = (query: { connected: "google" } | { error: GoogleConnectErrorCode }) => {
    const url = new URL(SETTINGS_PATH, base);
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
    const response = NextResponse.redirect(url);
    response.cookies.set(OAUTH_NONCE_COOKIE, "", { httpOnly: true, path: "/api/integrations/google-calendar", maxAge: 0 });
    return response;
  };

  let ctx;
  try {
    ctx = await requireOrgContext(request);
  } catch (error) {
    if (!isAuthContextError(error)) throw error;
    const signIn = new URL("/sign-in", base);
    signIn.searchParams.set("from", SETTINGS_PATH);
    return NextResponse.redirect(signIn);
  }

  const params = request.nextUrl.searchParams;
  const secret = process.env.BETTER_AUTH_SECRET;
  const redirectUri = currentGoogleRedirectUri();
  if (!googleOAuthConfig() || !secret || !redirectUri) return back({ error: "not_configured" });
  const state = verifyOAuthState(params.get("state"), {
    secret,
    cookieNonce: request.cookies.get(OAUTH_NONCE_COOKIE)?.value,
    organizationId: ctx.organizationId,
    userId: ctx.userId,
  });
  if (!state) return back({ error: "invalid_state" });
  if (params.get("error")) return back({ error: "access_denied" });
  const code = params.get("code");
  if (!code) return back({ error: "exchange_failed" });

  let exchange;
  try {
    exchange = await exchangeGoogleCode(code, redirectUri);
  } catch (error) {
    console.warn(`[meetings] Google code exchange failed: ${error instanceof Error ? error.message : String(error)}`);
    return back({ error: "exchange_failed" });
  }
  if (!grantsCalendarRead(exchange.scope)) return back({ error: "calendar_scope_missing" });
  if (!exchange.refreshToken) return back({ error: "no_refresh_token" });
  if (!exchange.accountEmail) return back({ error: "no_account_email" });

  const organizationId = ctx.organizationId;
  let connection;
  try {
    connection = await runInOrganization(organizationId, () =>
      saveGoogleConnection({
        userId: ctx.userId,
        accountEmail: exchange.accountEmail!,
        credentials: { refreshToken: exchange.refreshToken!, scope: exchange.scope },
      }),
    );
  } catch (error) {
    console.error("[meetings] saving the Google Calendar connection failed", error);
    return back({ error: "exchange_failed" });
  }
  // after() may not carry the request's async context, so the scope is opened inside it.
  after(() =>
    runInOrganization(organizationId, () => syncGoogleConnection(connection.id)).catch((error) => {
      console.warn(`[meetings] first sync of ${connection.id} failed: ${error instanceof Error ? error.message : String(error)}`);
    }),
  );
  return back({ connected: "google" });
}
