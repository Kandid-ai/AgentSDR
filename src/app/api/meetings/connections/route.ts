import type { NextRequest } from "next/server";
import { withOrgContext } from "@/lib/auth/context";
import { crmOperationErrorResponse } from "@/lib/crm/api";
import { isDemoMode } from "@/lib/demo/mode";
import { listMemberConnections } from "@/lib/meetings/connections";
import { currentGoogleRedirectUri, googleOAuthConfig } from "@/lib/meetings/google";
import type { MeetingConnectionsResponse } from "@/lib/meetings/types";
import { isLocalOrigin } from "@/lib/meetings/fathomRules";
import { publicAppUrl } from "@/lib/http/publicAppUrl";

/** GET /api/meetings/connections — the team's Google Calendar / Fathom connections, for Settings → Meetings & calls. */
export async function GET(request: NextRequest) {
  try {
    return await withOrgContext(request, async (ctx) => {
      const body: MeetingConnectionsResponse = {
        // The demo shows its seeded connections, not the setup steps for whoever runs it.
        googleConfigured: isDemoMode() || googleOAuthConfig() !== null,
        googleRedirectUri: currentGoogleRedirectUri(),
        fathomAvailable: true,
        fathomWebhooksLocal: !isDemoMode() && isLocalOrigin(publicAppUrl()),
        connections: await listMemberConnections(ctx.userId),
      };
      return Response.json(body);
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}
