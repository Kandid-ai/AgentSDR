import type { NextRequest } from "next/server";
import { crmOperationErrorResponse, requireParsed, routeActorRef } from "@/lib/crm/api";
import { readCrmJson } from "@/lib/crm/categories";
import { requireCrmMutationContext } from "@/lib/crm/http";
import { CrmNotFoundError } from "@/lib/crm/repository";
import { linkMeetingEntry } from "@/lib/meetings/logLinks";
import { parseMeetingEntryId, parseMeetingLinkRequest } from "@/lib/meetings/logRules";
import { runInOrganization } from "@/lib/tenancy/scope";

/**
 * POST /api/meetings/log/:id/link { recordId } | { create: { email, name?, company? } }
 * Links the meeting (every teammate's copy) and its recordings to the lead;
 * a meeting not in the past history becomes the lead's CRM meeting.
 * → the MeetingLogEntry. 404 for another organization's meeting or record;
 * 409 for a Cal.com booking (it stays on its lead).
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireCrmMutationContext(request);
    return await runInOrganization(ctx.organizationId, async () => {
      const raw = decodeURIComponent((await params).id);
      const ref = parseMeetingEntryId(raw);
      if (!ref) throw new CrmNotFoundError("Meeting", raw);
      const body = requireParsed(parseMeetingLinkRequest(await readCrmJson(request)));
      return Response.json(await linkMeetingEntry(ref, body, { actorRef: routeActorRef(ctx) }));
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}
