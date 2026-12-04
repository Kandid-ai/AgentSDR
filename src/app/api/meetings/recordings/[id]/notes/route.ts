import type { NextRequest } from "next/server";
import { crmOperationErrorResponse } from "@/lib/crm/api";
import { parseUuid } from "@/lib/crm/categories";
import { requireCrmMutationContext } from "@/lib/crm/http";
import { getRecordingEntry } from "@/lib/meetings/log";
import { generateRecordingNotes } from "@/lib/meetings/notes";
import { runInOrganization } from "@/lib/tenancy/scope";

/**
 * POST /api/meetings/recordings/:id/notes — (re)writes the call's AI notes
 * now (Fathom transcript once, one model call) and returns the meeting's
 * MeetingLogEntry; a failure is in its recording's notesStatus / notesError.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireCrmMutationContext(request);
    return await runInOrganization(ctx.organizationId, async () => {
      const recordingId = parseUuid((await params).id, "recording id");
      await getRecordingEntry(recordingId);
      await generateRecordingNotes(recordingId);
      return Response.json(await getRecordingEntry(recordingId));
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}
