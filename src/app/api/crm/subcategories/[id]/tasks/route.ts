import type { NextRequest } from "next/server";
import { withOrgContext } from "@/lib/auth/context";
import { crmOperationErrorResponse, requireParsed } from "@/lib/crm/api";
import { parseUuid, readCrmJson } from "@/lib/crm/categories";
import { requireCrmMutationContext } from "@/lib/crm/http";
import type { CrmStageTasksResponse } from "@/lib/crm/pipelineTypes";
import { parseCreateStageTask } from "@/lib/crm/taskRules";
import { createStageTask, listStageTasks } from "@/lib/crm/tasks";
import { runInOrganization } from "@/lib/tenancy/scope";

type Context = { params: Promise<{ id: string }> };

/** GET /api/crm/subcategories/:id/tasks → { tasks: CrmStageTask[] } in position order. */
export async function GET(request: NextRequest, { params }: Context) {
  try {
    return await withOrgContext(request, async () => {
      const body: CrmStageTasksResponse = { tasks: await listStageTasks(parseUuid((await params).id, "subcategory id")) };
      return Response.json(body);
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}

/** POST /api/crm/subcategories/:id/tasks { title, dueAfterMinutes } → 201 { task } (last in order). */
export async function POST(request: NextRequest, { params }: Context) {
  try {
    const ctx = await requireCrmMutationContext(request);
    return await runInOrganization(ctx.organizationId, async () => {
      const subcategoryId = parseUuid((await params).id, "subcategory id");
      const input = requireParsed(parseCreateStageTask(await readCrmJson(request)));
      return Response.json({ task: await createStageTask(subcategoryId, input) }, { status: 201 });
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}
