import type { NextRequest } from "next/server";
import { crmOperationErrorResponse } from "@/lib/crm/api";
import { requireCrmMutationContext } from "@/lib/crm/http";
import { syncOrganizationCalendars } from "@/lib/meetings/calendarSync";
import type { MeetingSyncResponse } from "@/lib/meetings/types";
import { runInOrganization } from "@/lib/tenancy/scope";

/**
 * POST /api/integrations/sync — "Sync now": reads every active Google
 * Calendar connection of the current organization (any member may ask).
 * Works while PAUSE_MEETING_SYNC holds the scheduled job.
 */
export async function POST(request: NextRequest) {
  try {
    const ctx = await requireCrmMutationContext(request);
    return await runInOrganization(ctx.organizationId, async () => {
      const body: MeetingSyncResponse = await syncOrganizationCalendars();
      return Response.json(body);
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}
