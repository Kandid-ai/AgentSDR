import type { NextRequest } from "next/server";
import { withOrgContext } from "@/lib/auth/context";
import { crmOperationErrorResponse } from "@/lib/crm/api";
import { parseUuid } from "@/lib/crm/categories";
import { listRecordCalls } from "@/lib/meetings/recordings";
import type { RecordCallsResponse } from "@/lib/meetings/types";

type Context = { params: Promise<{ id: string }> };

/**
 * GET /api/crm/records/:id/calls → RecordCallsResponse: the lead's recorded
 * calls (Fathom: summary, action items, share link) and calendar meetings
 * from before the calendar was connected (reference only). 404 for another
 * organization's record.
 */
export async function GET(request: NextRequest, { params }: Context) {
  try {
    return await withOrgContext(request, async () => {
      const body: RecordCallsResponse = await listRecordCalls(parseUuid((await params).id, "record id"));
      return Response.json(body);
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}
