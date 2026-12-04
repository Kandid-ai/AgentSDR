import type { NextRequest } from "next/server";
import { crmOperationErrorResponse } from "@/lib/crm/api";
import { parseUuid, readCrmJson } from "@/lib/crm/categories";
import type { DealFieldResponse } from "@/lib/crm/dealFields";
import { archiveDealField, updateDealField } from "@/lib/crm/dealFields.server";
import { requireCrmMutationContext } from "@/lib/crm/http";
import { runInOrganization } from "@/lib/tenancy/scope";

type Context = { params: Promise<{ id: string }> };

/**
 * PATCH /api/crm/fields/:id { name?, config?, pipelineIds?, fillOnStageId?, position?, archived? } → { field }.
 * The key and type never change; `archived: false` restores.
 */
export async function PATCH(request: NextRequest, { params }: Context) {
  try {
    const ctx = await requireCrmMutationContext(request);
    return await runInOrganization(ctx.organizationId, async () => {
      const id = parseUuid((await params).id, "field id");
      const body: DealFieldResponse = { field: await updateDealField(id, await readCrmJson(request)) };
      return Response.json(body);
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}

/** DELETE /api/crm/fields/:id → { field }: archives it; the values stay on the records. */
export async function DELETE(request: NextRequest, { params }: Context) {
  try {
    const ctx = await requireCrmMutationContext(request);
    return await runInOrganization(ctx.organizationId, async () => {
      const id = parseUuid((await params).id, "field id");
      const body: DealFieldResponse = { field: await archiveDealField(id) };
      return Response.json(body);
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}
