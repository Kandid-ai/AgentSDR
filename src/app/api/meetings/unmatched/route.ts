import type { NextRequest } from "next/server";
import { withOrgContext } from "@/lib/auth/context";
import { crmOperationErrorResponse } from "@/lib/crm/api";
import { listUnmatchedMeetings } from "@/lib/meetings/review";

/**
 * GET /api/meetings/unmatched — "Not in the CRM yet": calendar meetings with
 * someone outside the team who is not in AgentSDR, newest first.
 * `?includeHistorical=1` (or `?historical=1`) includes those from before
 * the calendar was connected.
 */
export async function GET(request: NextRequest) {
  try {
    return await withOrgContext(request, async () => {
      const params = request.nextUrl.searchParams;
      const historical = params.get("includeHistorical") ?? params.get("historical");
      const meetings = await listUnmatchedMeetings({ includeHistorical: historical === "1" || historical === "true" });
      return Response.json({ meetings });
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}
