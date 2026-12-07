import type { NextRequest } from "next/server";
import { crmOperationErrorResponse, routeActorRef } from "@/lib/crm/api";
import { parseUuid } from "@/lib/crm/categories";
import { requireCrmMutationContext } from "@/lib/crm/http";
import { skipRecordWhatsappGroup } from "@/lib/calls/groups.server";
import { runInOrganization } from "@/lib/tenancy/scope";

/**
 * POST /api/crm/records/:id/whatsapp-group/skip (SkipRecordWhatsappGroupRequest,
 * body optional) → { group }: this lead gets no group, which clears the
 * "Create WhatsApp group" item. 409 when a live group already exists.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireCrmMutationContext(request);
    return await runInOrganization(ctx.organizationId, async () => {
      const recordId = parseUuid((await params).id, "record id");
      const text = await request.text();
      let body: unknown = null;
      if (text.trim()) {
        try {
          body = JSON.parse(text);
        } catch {
          return Response.json({ error: "Request body must contain valid JSON", code: "VALIDATION_ERROR" }, { status: 400 });
        }
      }
      return Response.json(await skipRecordWhatsappGroup(recordId, body, { userId: ctx.userId, actorRef: routeActorRef(ctx) }));
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}
