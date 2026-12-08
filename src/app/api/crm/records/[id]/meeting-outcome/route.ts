import type { NextRequest } from "next/server";
import { withOrgContext } from "@/lib/auth/context";
import { crmOperationErrorResponse } from "@/lib/crm/api";
import { CrmConfigurationValidationError, parseUuid, readCrmJson } from "@/lib/crm/categories";
import { requireCrmMutationContext } from "@/lib/crm/http";
import { answerMeeting, getMeetingAnswerContext } from "@/lib/crm/meetingAnswer";
import { parseMeetingAnswerRequest } from "@/lib/crm/meetingAnswerRules";
import { runInOrganization } from "@/lib/tenancy/scope";

/** GET ?meetingId= — the answer form's meeting, recorded call and prefill (MeetingAnswerContext). */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    return await withOrgContext(request, async () => {
      const recordId = parseUuid((await params).id, "record id");
      const meetingId = parseUuid(request.nextUrl.searchParams.get("meetingId"), "meetingId");
      return Response.json(await getMeetingAnswerContext(recordId, meetingId));
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}

/**
 * "What happened in the meeting?" — a person answers for one of the record's
 * meetings (src/lib/crm/meetingAnswerRules.ts):
 * `{ meetingId, answer, notes?, tasks?: [{ title, dueAt }], followUpAt?, closeReason? }`.
 * The older `{ meetingId, outcome: "showed" | "no_show" }` still works.
 * Saves the answer, then moves or closes the lead and adds the tasks
 * (meetingAnswer.ts). 404 for another organization's record or meeting;
 * 409 once answered.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireCrmMutationContext(request);
    return await runInOrganization(ctx.organizationId, async () => {
      const parsed = parseMeetingAnswerRequest(await readCrmJson(request));
      if (!parsed.ok) throw new CrmConfigurationValidationError(parsed.error);
      const result = await answerMeeting({
        recordId: parseUuid((await params).id, "record id"),
        request: parsed.value,
        actorName: ctx.userName?.trim() || ctx.userEmail,
      });
      return Response.json(result);
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}
