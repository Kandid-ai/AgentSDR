import type { NextRequest } from "next/server";
import { crmOperationErrorResponse, requireInteger, routeActorRef } from "@/lib/crm/api";
import { assertExactKeys, assertObject, parseOptionalText, parseUuid, readCrmJson } from "@/lib/crm/categories";
import { requireCrmMutationContext } from "@/lib/crm/http";
import { moveRecordToPipeline } from "@/lib/crm/operations";
import { runInOrganization } from "@/lib/tenancy/scope";

/**
 * POST /api/crm/records/:id/pipeline { subcategoryId, expectedContextVersion, note? }
 * Moves the record into a stage of another pipeline (the same row, its history
 * kept; the target stage's follow-ups start). → { record, sequenceRun }.
 * 409 STALE_CONTEXT when the record changed since it was read; 409 CONFLICT for
 * a stage of the same pipeline, an inactive pipeline or an archived stage.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireCrmMutationContext(request);
    return await runInOrganization(ctx.organizationId, async () => {
      const value = await readCrmJson(request);
      assertObject(value);
      assertExactKeys(value, ["subcategoryId", "expectedContextVersion", "note"]);
      const result = await moveRecordToPipeline({
        recordId: parseUuid((await params).id, "record id"),
        targetSubcategoryId: parseUuid(value.subcategoryId, "subcategoryId"),
        expectedContextVersion: requireInteger(value.expectedContextVersion, "expectedContextVersion"),
        note: parseOptionalText(value.note, "note", 4_000) ?? null,
        actorRef: routeActorRef(ctx),
      });
      return Response.json(result);
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}
