import type { NextRequest } from "next/server";
import { withOrgContext } from "@/lib/auth/context";
import { crmOperationErrorResponse, requireParsed, routeActorRef } from "@/lib/crm/api";
import { parseUuid, readCrmJson } from "@/lib/crm/categories";
import { requireCrmMutationContext } from "@/lib/crm/http";
import type { CrmRecordTasksResponse } from "@/lib/crm/pipelineTypes";
import { parseCreateTask } from "@/lib/crm/taskRules";
import { createRecordTask, listTasksForRecord } from "@/lib/crm/tasks";
import { runInOrganization } from "@/lib/tenancy/scope";

type Context = { params: Promise<{ id: string }> };

/** GET /api/crm/records/:id/tasks → { tasks: CrmRecordTask[] } (open first by due time, then done/cancelled). */
export async function GET(request: NextRequest, { params }: Context) {
  try {
    return await withOrgContext(request, async () => {
      const body: CrmRecordTasksResponse = { tasks: await listTasksForRecord(parseUuid((await params).id, "record id")) };
      return Response.json(body);
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}

/**
 * POST /api/crm/records/:id/tasks { title, dueAt, notes?, assigneeUserId? } → 201 { task }.
 * Assigned to the record's owner unless assigneeUserId says otherwise (null = nobody).
 */
export async function POST(request: NextRequest, { params }: Context) {
  try {
    const ctx = await requireCrmMutationContext(request);
    return await runInOrganization(ctx.organizationId, async () => {
      const recordId = parseUuid((await params).id, "record id");
      const input = requireParsed(parseCreateTask(await readCrmJson(request)));
      const task = await createRecordTask(recordId, input, { actorRef: routeActorRef(ctx) });
      return Response.json({ task }, { status: 201 });
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}
