import type { NextRequest } from "next/server";
import { crmOperationErrorResponse, requireParsed, routeActorRef } from "@/lib/crm/api";
import { parseUuid, readCrmJson } from "@/lib/crm/categories";
import { requireCrmMutationContext } from "@/lib/crm/http";
import { parseUpdateTask } from "@/lib/crm/taskRules";
import { deleteRecordTask, updateRecordTask } from "@/lib/crm/tasks";
import { runInOrganization } from "@/lib/tenancy/scope";

type Context = { params: Promise<{ id: string }> };

/** PATCH /api/crm/tasks/:id { status?: "open" | "done", title?, dueAt?, notes?, assigneeUserId? } → { task }. */
export async function PATCH(request: NextRequest, { params }: Context) {
  try {
    const ctx = await requireCrmMutationContext(request);
    return await runInOrganization(ctx.organizationId, async () => {
      const taskId = parseUuid((await params).id, "task id");
      const input = requireParsed(parseUpdateTask(await readCrmJson(request)));
      return Response.json({ task: await updateRecordTask(taskId, input, { actorRef: routeActorRef(ctx) }) });
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}

/** DELETE /api/crm/tasks/:id → { deleted: { id } }. */
export async function DELETE(request: NextRequest, { params }: Context) {
  try {
    const ctx = await requireCrmMutationContext(request);
    return await runInOrganization(ctx.organizationId, async () => {
      const taskId = parseUuid((await params).id, "task id");
      return Response.json({ deleted: await deleteRecordTask(taskId, { actorRef: routeActorRef(ctx) }) });
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}
