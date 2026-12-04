import type { NextRequest } from "next/server";
import { crmOperationErrorResponse, requireParsed } from "@/lib/crm/api";
import { parseUuid, readCrmJson } from "@/lib/crm/categories";
import { requireCrmMutationContext } from "@/lib/crm/http";
import { parseUpdatePipeline } from "@/lib/crm/pipelineRules";
import { updatePipeline } from "@/lib/crm/pipelines";
import { runInOrganization } from "@/lib/tenancy/scope";

/**
 * PATCH /api/crm/pipelines/:id { name?, position?, defaultOwnerUserId?, aiMovesStages?, active? }
 * → { pipeline }. 409: the default pipeline cannot be deactivated; a name already taken;
 * a default owner who is not a member.
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireCrmMutationContext(request);
    return await runInOrganization(ctx.organizationId, async () => {
      const id = parseUuid((await params).id, "pipeline id");
      const input = requireParsed(parseUpdatePipeline(await readCrmJson(request)));
      return Response.json({ pipeline: await updatePipeline(id, input) });
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}
