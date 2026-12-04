import type { NextRequest } from "next/server";
import { crmOperationErrorResponse, requireParsed } from "@/lib/crm/api";
import { parseUuid, readCrmJson } from "@/lib/crm/categories";
import { requireCrmMutationContext } from "@/lib/crm/http";
import { parseUpdateStageTask } from "@/lib/crm/taskRules";
import { deleteStageTask, updateStageTask } from "@/lib/crm/tasks";
import { runInOrganization } from "@/lib/tenancy/scope";

type Context = { params: Promise<{ id: string }> };

/** PATCH /api/crm/stage-tasks/:id { title?, dueAfterMinutes?, position?, active? } → { task }. */
export async function PATCH(request: NextRequest, { params }: Context) {
  try {
    const ctx = await requireCrmMutationContext(request);
    return await runInOrganization(ctx.organizationId, async () => {
      const id = parseUuid((await params).id, "stage task id");
      const input = requireParsed(parseUpdateStageTask(await readCrmJson(request)));
      return Response.json({ task: await updateStageTask(id, input) });
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}

/** DELETE /api/crm/stage-tasks/:id → { deleted: { id } }; tasks already created from it stay as hand-made ones. */
export async function DELETE(request: NextRequest, { params }: Context) {
  try {
    const ctx = await requireCrmMutationContext(request);
    return await runInOrganization(ctx.organizationId, async () => {
      const id = parseUuid((await params).id, "stage task id");
      return Response.json({ deleted: await deleteStageTask(id) });
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}
