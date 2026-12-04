import type { NextRequest } from "next/server";
import { withOrgContext } from "@/lib/auth/context";
import { crmOperationErrorResponse } from "@/lib/crm/api";
import { listMemberConnections } from "@/lib/meetings/connections";
import { currentGoogleRedirectUri, googleOAuthConfig } from "@/lib/meetings/google";
import type { MeetingConnectionsResponse } from "@/lib/meetings/types";

/** GET /api/meetings/connections — the team's Google Calendar / Fathom connections, for Settings → Meetings & calls. */
export async function GET(request: NextRequest) {
  try {
    return await withOrgContext(request, async (ctx) => {
      const body: MeetingConnectionsResponse = {
        googleConfigured: googleOAuthConfig() !== null,
        googleRedirectUri: currentGoogleRedirectUri(),
        fathomAvailable: false,
        connections: await listMemberConnections(ctx.userId),
      };
      return Response.json(body);
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}
