import type { NextRequest } from "next/server";
import { crmOperationErrorResponse } from "@/lib/crm/api";
import { requireCrmMutationContext } from "@/lib/crm/http";
import { CrmNotFoundError } from "@/lib/crm/repository";
import { unlinkMeetingEntry } from "@/lib/meetings/logLinks";
import { parseMeetingEntryId } from "@/lib/meetings/logRules";
import { runInOrganization } from "@/lib/tenancy/scope";

/**
 * POST /api/meetings/log/:id/unlink — the meeting leaves its lead (back in
 * "Not in the CRM yet"; a Google meeting made from it is cancelled).
 * → the MeetingLogEntry. 409 once "Did they show up?" is answered, or for a
 * Cal.com booking.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireCrmMutationContext(request);
    return await runInOrganization(ctx.organizationId, async () => {
      const raw = decodeURIComponent((await params).id);
      const ref = parseMeetingEntryId(raw);
      if (!ref) throw new CrmNotFoundError("Meeting", raw);
      return Response.json(await unlinkMeetingEntry(ref));
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}
