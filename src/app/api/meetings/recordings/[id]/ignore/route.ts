import type { NextRequest } from "next/server";
import { crmOperationErrorResponse } from "@/lib/crm/api";
import { parseUuid } from "@/lib/crm/categories";
import { requireCrmMutationContext } from "@/lib/crm/http";
import { ignoreRecording } from "@/lib/meetings/recordings";
import { runInOrganization } from "@/lib/tenancy/scope";

/** POST /api/meetings/recordings/:id/ignore — takes a recorded call with no lead off Meetings → Not linked. 404 for another organization's recording. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireCrmMutationContext(request);
    return await runInOrganization(ctx.organizationId, async () => {
      await ignoreRecording(parseUuid((await params).id, "recording id"));
      return Response.json({ ok: true });
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}
