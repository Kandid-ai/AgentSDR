import type { NextRequest } from "next/server";
import { crmOperationErrorResponse, routeActorRef } from "@/lib/crm/api";
import { parseUuid } from "@/lib/crm/categories";
import { requireCrmMutationContext } from "@/lib/crm/http";
import { addCalendarEventAttendeeAsLead } from "@/lib/meetings/matching";
import { runInOrganization } from "@/lib/tenancy/scope";

/**
 * POST /api/meetings/events/:id/add-lead — "Add as lead": the meeting's first
 * outside attendee becomes a person (with their company, unless free-mail)
 * and a CRM record, and the meeting is matched to them. 404 for another
 * organization's event.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireCrmMutationContext(request);
    return await runInOrganization(ctx.organizationId, async () => {
      const result = await addCalendarEventAttendeeAsLead(parseUuid((await params).id, "event id"), routeActorRef(ctx));
      return Response.json({ ok: true, ...result });
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}
