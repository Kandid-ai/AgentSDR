import type { NextRequest } from "next/server";
import { crmOperationErrorResponse, requireParsed, routeActorRef } from "@/lib/crm/api";
import { parseUuid, readCrmJson } from "@/lib/crm/categories";
import { parseRecordFieldsRequest, type RecordFieldsResponse } from "@/lib/crm/dealFields";
import { setRecordFieldValues } from "@/lib/crm/dealFields.server";
import { requireCrmMutationContext } from "@/lib/crm/http";
import { runInOrganization } from "@/lib/tenancy/scope";

/**
 * PATCH /api/crm/records/:id/fields { values: { <field key>: value | null } } → { recordId, custom }.
 * Each key must be an active deal field of the record's pipeline and each
 * value valid for its type (400 otherwise); null clears. Appends
 * `record.fields_changed` with what changed.
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireCrmMutationContext(request);
    return await runInOrganization(ctx.organizationId, async () => {
      const recordId = parseUuid((await params).id, "record id");
      const values = requireParsed(parseRecordFieldsRequest(await readCrmJson(request)));
      const body: RecordFieldsResponse = await setRecordFieldValues(recordId, values, { actorRef: routeActorRef(ctx) });
      return Response.json(body);
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}
