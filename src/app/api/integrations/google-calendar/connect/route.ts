import { NextResponse, type NextRequest } from "next/server";
import { withOrgContext } from "@/lib/auth/context";
import { crmOperationErrorResponse } from "@/lib/crm/api";
import { isDemoMode } from "@/lib/demo/mode";
import { currentGoogleRedirectUri, googleOAuthConfig } from "@/lib/meetings/google";
import { googleCalendarAuthorizeUrl } from "@/lib/meetings/googleOAuth";
import { newOAuthNonce, OAUTH_NONCE_COOKIE, OAUTH_STATE_TTL_MS, signOAuthState } from "@/lib/meetings/oauthState";

/**
 * GET /api/integrations/google-calendar/connect — "Connect my Google
 * Calendar": sends the signed-in person to Google's consent screen
 * (read-only calendar, offline access). The state names the organization and
 * the person and carries a nonce that must come back with this browser's
 * cookie (callback/route.ts). 409 when this deployment has no Google OAuth
 * client.
 */
export async function GET(request: NextRequest) {
  // The demo connects nothing. A relative Location: behind a proxy the request's own origin is the container's.
  if (isDemoMode()) return new Response(null, { status: 303, headers: { Location: "/settings/meetings?error=demo_read_only" } });
  try {
    return await withOrgContext(request, async (ctx) => {
      const config = googleOAuthConfig();
      const secret = process.env.BETTER_AUTH_SECRET;
      if (!config || !secret) {
        return Response.json(
          { error: "Google sign-in isn't set up on this deployment: set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (see Settings → Meetings & calls).", code: "GOOGLE_NOT_CONFIGURED" },
          { status: 409 },
        );
      }
      const redirectUri = currentGoogleRedirectUri();
      if (!redirectUri) {
        return Response.json({ error: "This deployment has no public URL (BETTER_AUTH_URL) to receive Google's answer.", code: "NO_PUBLIC_URL" }, { status: 409 });
      }
      const nonce = newOAuthNonce();
      const state = signOAuthState({ organizationId: ctx.organizationId, userId: ctx.userId, nonce }, secret);
      const response = NextResponse.redirect(googleCalendarAuthorizeUrl({ clientId: config.clientId, redirectUri, state, loginHint: ctx.userEmail }));
      response.cookies.set(OAUTH_NONCE_COOKIE, nonce, {
        httpOnly: true,
        sameSite: "lax",
        secure: redirectUri.startsWith("https://"),
        path: "/api/integrations/google-calendar",
        maxAge: Math.floor(OAUTH_STATE_TTL_MS / 1000),
      });
      return response;
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}
