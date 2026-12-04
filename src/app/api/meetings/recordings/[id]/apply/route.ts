import type { NextRequest } from "next/server";
import { crmOperationErrorResponse, requireParsed, routeActorRef } from "@/lib/crm/api";
import { parseUuid, readCrmJson } from "@/lib/crm/categories";
import { requireCrmMutationContext } from "@/lib/crm/http";
import { getRecordingEntry } from "@/lib/meetings/log";
import { applyRecordingNotes } from "@/lib/meetings/notes";
import { parseApplyRequest } from "@/lib/meetings/notesRules";
import { runInOrganization } from "@/lib/tenancy/scope";

/**
 * POST /api/meetings/recordings/:id/apply { tasks?: string[], stage?: boolean, fields?: string[] }
 * Applies the AI notes' suggestions to the meeting's lead: our next steps as
 * tasks, the stage (the person's stage-change path), deal fields. Records
 * what was applied in the notes and returns the MeetingLogEntry. 409 when
 * the notes are not ready, the meeting has no lead, or the stage would now
 * move the lead backwards.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireCrmMutationContext(request);
    return await runInOrganization(ctx.organizationId, async () => {
      const recordingId = parseUuid((await params).id, "recording id");
      const body = requireParsed(parseApplyRequest(await readCrmJson(request)));
      await applyRecordingNotes(recordingId, body, { actorRef: routeActorRef(ctx) });
      return Response.json(await getRecordingEntry(recordingId));
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}
