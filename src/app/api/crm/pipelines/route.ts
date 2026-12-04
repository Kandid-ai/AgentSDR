import type { NextRequest } from "next/server";
import { withOrgContext } from "@/lib/auth/context";
import { crmOperationErrorResponse, requireParsed } from "@/lib/crm/api";
import { readCrmJson } from "@/lib/crm/categories";
import { requireCrmMutationContext } from "@/lib/crm/http";
import { parseCreatePipeline } from "@/lib/crm/pipelineRules";
import { createPipeline, listPipelines } from "@/lib/crm/pipelines";
import type { CrmPipelinesResponse } from "@/lib/crm/pipelineTypes";
import { runInOrganization } from "@/lib/tenancy/scope";

/** GET /api/crm/pipelines → { pipelines: CrmPipelineSummary[] }, in switcher order. */
export async function GET(request: NextRequest) {
  try {
    return await withOrgContext(request, async () => {
      const body: CrmPipelinesResponse = { pipelines: await listPipelines() };
      return Response.json(body);
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}

/** POST /api/crm/pipelines { name } → 201 { pipeline }; 409 when the name is taken. */
export async function POST(request: NextRequest) {
  try {
    const ctx = await requireCrmMutationContext(request);
    return await runInOrganization(ctx.organizationId, async () => {
      const input = requireParsed(parseCreatePipeline(await readCrmJson(request)));
      return Response.json({ pipeline: await createPipeline(input) }, { status: 201 });
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}
