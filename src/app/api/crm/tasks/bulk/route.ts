import type { NextRequest } from "next/server";
import { crmOperationErrorResponse, requireParsed, routeActorRef } from "@/lib/crm/api";
import { readCrmJson } from "@/lib/crm/categories";
import { requireCrmMutationContext } from "@/lib/crm/http";
import type { CrmBulkTasksResponse } from "@/lib/crm/pipelineTypes";
import { parseBulkTasks } from "@/lib/crm/taskRules";
import { bulkUpdateTasks } from "@/lib/crm/tasks";
import { runInOrganization } from "@/lib/tenancy/scope";

/**
 * POST /api/crm/tasks/bulk { ids (≤ 500), action: "assign" | "reschedule" | "done" | "reopen",
 * assigneeUserId?: string | null, dueAt?: string } → { updated, failed: [{ id, error }] }.
 * Each task goes through the per-task update (events written, assignee checked).
 */
export async function POST(request: NextRequest) {
  try {
    const ctx = await requireCrmMutationContext(request);
    return await runInOrganization(ctx.organizationId, async () => {
      const input = requireParsed(parseBulkTasks(await readCrmJson(request)));
      const body: CrmBulkTasksResponse = await bulkUpdateTasks(input.ids, input.update, { actorRef: routeActorRef(ctx) });
      return Response.json(body);
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}
