import type { NextRequest } from "next/server";
import { crmOperationErrorResponse } from "@/lib/crm/api";
import { parseUuid } from "@/lib/crm/categories";
import { requireCrmMutationContext } from "@/lib/crm/http";
import { ignoreCalendarEvent } from "@/lib/meetings/matching";
import { runInOrganization } from "@/lib/tenancy/scope";

/** POST /api/meetings/events/:id/ignore — takes the meeting out of "Not in the CRM yet". 404 for another organization's event. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireCrmMutationContext(request);
    return await runInOrganization(ctx.organizationId, async () => {
      await ignoreCalendarEvent(parseUuid((await params).id, "event id"));
      return Response.json({ ok: true });
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}
