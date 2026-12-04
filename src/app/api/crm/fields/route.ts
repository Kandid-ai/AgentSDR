import type { NextRequest } from "next/server";
import { withOrgContext } from "@/lib/auth/context";
import { crmOperationErrorResponse } from "@/lib/crm/api";
import { parseUuid, readCrmJson } from "@/lib/crm/categories";
import type { DealFieldResponse, DealFieldsResponse } from "@/lib/crm/dealFields";
import { createDealField, listDealFields } from "@/lib/crm/dealFields.server";
import { requireCrmMutationContext } from "@/lib/crm/http";
import { runInOrganization } from "@/lib/tenancy/scope";

/**
 * GET /api/crm/fields[?includeArchived=1][&pipelineId=<id>] → { fields } — the
 * organization's deal fields in order (docs/crm/deal-fields-plan.md).
 * `pipelineId`: only the fields that pipeline's records show.
 */
export async function GET(request: NextRequest) {
  try {
    return await withOrgContext(request, async () => {
      const params = request.nextUrl.searchParams;
      const pipelineId = params.get("pipelineId");
      const body: DealFieldsResponse = {
        fields: await listDealFields({
          includeArchived: params.get("includeArchived") === "1" || params.get("includeArchived") === "true",
          ...(pipelineId ? { pipelineId: parseUuid(pipelineId, "pipelineId") } : {}),
        }),
      };
      return Response.json(body);
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}

/** POST /api/crm/fields { name, type, config?, pipelineIds?, fillOnStageId? } → 201 { field }. The key is generated. */
export async function POST(request: NextRequest) {
  try {
    const ctx = await requireCrmMutationContext(request);
    return await runInOrganization(ctx.organizationId, async () => {
      const body: DealFieldResponse = { field: await createDealField(await readCrmJson(request)) };
      return Response.json(body, { status: 201 });
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}
