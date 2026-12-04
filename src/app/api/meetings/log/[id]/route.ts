import type { NextRequest } from "next/server";
import { withOrgContext } from "@/lib/auth/context";
import { crmOperationErrorResponse } from "@/lib/crm/api";
import { CrmNotFoundError } from "@/lib/crm/repository";
import { getMeetingLogEntry } from "@/lib/meetings/log";
import { parseMeetingEntryId } from "@/lib/meetings/logRules";

/** GET /api/meetings/log/:id ('ev:<uuid>' | 'mt:<uuid>' | 'rec:<uuid>') → one MeetingLogEntry, with its full notes. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    return await withOrgContext(request, async () => {
      const raw = decodeURIComponent((await params).id);
      const ref = parseMeetingEntryId(raw);
      if (!ref) throw new CrmNotFoundError("Meeting", raw);
      return Response.json(await getMeetingLogEntry(ref));
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}
