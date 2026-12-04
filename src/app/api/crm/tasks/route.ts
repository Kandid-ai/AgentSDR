import type { NextRequest } from "next/server";
import { withOrgContext } from "@/lib/auth/context";
import { crmOperationErrorResponse, requireParsed } from "@/lib/crm/api";
import type { CrmTasksResponse } from "@/lib/crm/pipelineTypes";
import { listTasksForView } from "@/lib/crm/tasks";
import { parseTaskListQuery } from "@/lib/crm/taskView";

export const dynamic = "force-dynamic";

/**
 * GET /api/crm/tasks?assignee=me|unassigned|all|<userId>&status=open|done&pipelineId=&q=&dayStart=&dayEnd=
 * → { tasks: [task + record], counts: { overdue, today, upcoming, done7d } }.
 * Open: next due first; done: completed in the last 7 days, latest first. At most 500.
 * `dayStart` / `dayEnd` are the caller's local midnights, which set what "today" means.
 */
export async function GET(request: NextRequest) {
  try {
    return await withOrgContext(request, async (ctx) => {
      const query = requireParsed(parseTaskListQuery(request.nextUrl.searchParams, ctx.userId));
      const body: CrmTasksResponse = await listTasksForView(query);
      return Response.json(body, { headers: { "Cache-Control": "no-store" } });
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}
