import type { NextRequest } from "next/server";
import { withOrgContext } from "@/lib/auth/context";
import { listOrgMembers } from "@/lib/auth/members";
import { crmOperationErrorResponse } from "@/lib/crm/api";
import type { CrmMembersResponse } from "@/lib/crm/pipelineTypes";

/** GET /api/crm/members → { members: [{ userId, name, email, role }] }: who a record or task may be assigned to. */
export async function GET(request: NextRequest) {
  try {
    return await withOrgContext(request, async () => {
      const body: CrmMembersResponse = { members: await listOrgMembers() };
      return Response.json(body);
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}
