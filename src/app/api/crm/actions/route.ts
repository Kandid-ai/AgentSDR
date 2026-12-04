import type { NextRequest } from "next/server";
import { crmOperationErrorResponse } from "@/lib/crm/api";
import { CRM_ACTION_GROUPS, isCrmActionGroup } from "@/lib/crm/actionGroups";
import { CRM_CHANNELS, isCrmChannel } from "@/lib/crm/channels";
import { CRM_PIPELINE_STAGES, listCrmActions, type CrmPipelineStage } from "@/lib/crm/queries";
import type { CrmCategoryKey, CrmWorkflowState } from "@/lib/crm/schema";
import { parseBoardFilterParams, resolveOwnerFilter } from "@/lib/crm/boardViews";
import { CrmConfigurationValidationError } from "@/lib/crm/categories";
import { withOrgContext } from "@/lib/auth/context";

export async function GET(request: NextRequest) {
  try {
    return await withOrgContext(request, async (ctx) => {
      const query = request.nextUrl.searchParams;
      const parseDate = (name: string) => {
        const raw = query.get(name);
        if (!raw) return undefined;
        const value = new Date(raw);
        if (Number.isNaN(value.getTime())) throw new Error(`${name} must be a valid ISO timestamp`);
        return value;
      };
      const stage = query.get("stage");
      if (stage && !CRM_PIPELINE_STAGES.includes(stage as CrmPipelineStage)) throw new Error(`stage must be one of ${CRM_PIPELINE_STAGES.join(", ")}`);
      const rawChannel = query.get("channel");
      const channel = rawChannel && isCrmChannel(rawChannel) ? rawChannel : undefined;
      if (rawChannel && !channel) throw new Error(`channel must be one of ${CRM_CHANNELS.join(", ")}`);
      const rawActionGroup = query.get("actionGroup");
      const actionGroup = rawActionGroup && isCrmActionGroup(rawActionGroup) ? rawActionGroup : undefined;
      if (rawActionGroup && !actionGroup) throw new Error(`actionGroup must be one of ${CRM_ACTION_GROUPS.join(", ")}`);
      const filters = parseBoardFilterParams(query);
      const rawPipelineId = query.get("pipelineId");
      if (rawPipelineId && !filters.pipelineId) throw new CrmConfigurationValidationError("pipelineId must be a UUID");
      const rawOwner = query.get("owner");
      if (rawOwner && !filters.owner) throw new CrmConfigurationValidationError("owner must be me, unassigned or a user id");
      return Response.json(await listCrmActions({
        recordId: query.get("recordId") ?? undefined,
        scope: query.get("scope") === "pipeline" ? "pipeline" : "actions",
        stage: (stage || undefined) as CrmPipelineStage | undefined,
        potentialOnly: query.get("potentialOnly") === "true" || undefined,
        categoryKey: (query.get("categoryKey") ?? query.get("category")) as CrmCategoryKey | "unclassified" | undefined,
        subcategoryId: query.get("subcategoryId") ?? undefined,
        groupCounts: query.get("groupCounts") === "true" || undefined,
        perGroupLimit: query.get("perGroupLimit") ? Number(query.get("perGroupLimit")) : undefined,
        channel,
        stages: filters.stages.length ? filters.stages : undefined,
        statuses: filters.statuses.length ? filters.statuses : undefined,
        channels: filters.channels.length ? filters.channels : undefined,
        lastContact: filters.lastContact,
        search: filters.search || undefined,
        workflowState: query.get("workflowState") as CrmWorkflowState | undefined,
        classificationReview: query.has("classificationReview") ? query.get("classificationReview") === "true" : undefined,
        sequenceId: query.get("sequenceId") ?? undefined,
        actionGroup,
        pipelineId: filters.pipelineId ?? undefined,
        // "me" is the signed-in person.
        owner: resolveOwnerFilter(filters.owner, ctx.userId),
        error: query.get("error") === "true" || undefined,
        overdue: query.get("overdue") === "true" || undefined,
        dueAfter: parseDate("dueAfter"),
        dueBefore: parseDate("dueBefore"),
        limit: query.get("limit") ? Number(query.get("limit")) : undefined,
        offset: query.get("offset") ? Number(query.get("offset")) : undefined,
      }));
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}
