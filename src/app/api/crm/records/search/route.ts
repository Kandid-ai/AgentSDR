import type { NextRequest } from "next/server";
import { withOrgContext } from "@/lib/auth/context";
import { crmOperationErrorResponse } from "@/lib/crm/api";
import { searchCrmRecords } from "@/lib/crm/recordSearch";

/**
 * GET /api/crm/records/search?q= → [{ recordId, name, company, stageName,
 * pipelineName }] (≤ 20): leads whose person or company matches `q`, for
 * linking a meeting to a lead. Fewer than 2 characters → [].
 */
export async function GET(request: NextRequest) {
  try {
    return await withOrgContext(request, async () => Response.json(await searchCrmRecords(request.nextUrl.searchParams.get("q") ?? "")));
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}
