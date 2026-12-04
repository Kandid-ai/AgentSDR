import type { NextRequest } from "next/server";
import { crmOperationErrorResponse, routeActorRef } from "@/lib/crm/api";
import { assertExactKeys, assertObject, CrmConfigurationValidationError, parseUuid, readCrmJson } from "@/lib/crm/categories";
import { requireCrmMutationContext } from "@/lib/crm/http";
import { setRecordOwner } from "@/lib/crm/operations";
import { runInOrganization } from "@/lib/tenancy/scope";

/**
 * PATCH /api/crm/records/:id/owner { ownerUserId: string | null } → { record }.
 * 409 when the user is not a member of the organization.
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireCrmMutationContext(request);
    return await runInOrganization(ctx.organizationId, async () => {
      const value = await readCrmJson(request);
      assertObject(value);
      assertExactKeys(value, ["ownerUserId"]);
      if (value.ownerUserId === undefined) throw new CrmConfigurationValidationError("ownerUserId is required (a user id or null)");
      const record = await setRecordOwner({
        recordId: parseUuid((await params).id, "record id"),
        ownerUserId: value.ownerUserId === null ? null : parseUuid(value.ownerUserId, "ownerUserId"),
        actorRef: routeActorRef(ctx),
      });
      return Response.json({ record });
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}
