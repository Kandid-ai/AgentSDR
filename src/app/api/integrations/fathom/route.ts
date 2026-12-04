import type { NextRequest } from "next/server";
import { crmOperationErrorResponse } from "@/lib/crm/api";
import { requireCrmMutationContext } from "@/lib/crm/http";

/**
 * POST /api/integrations/fathom — "Connect my Fathom" with the person's API
 * key (docs/crm/meetings-integrations-plan.md, "Fathom"). Not built yet: the
 * next slice verifies the key, registers the webhook and stores both.
 */
export async function POST(request: NextRequest) {
  try {
    await requireCrmMutationContext(request);
    return Response.json(
      { error: "Fathom connections arrive in the next update; nothing was saved.", code: "NOT_IMPLEMENTED" },
      { status: 501 },
    );
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}
