import type { NextRequest } from "next/server";
import { withOrgContext } from "@/lib/auth/context";
import { crmOperationErrorResponse, requireParsed } from "@/lib/crm/api";
import { listMeetingLog } from "@/lib/meetings/log";
import { parseMeetingLogQuery } from "@/lib/meetings/logRules";

/**
 * GET /api/meetings/log?tab=upcoming|needs_answer|past|unlinked&q=&pipelineId=
 * &hasRecording=1&linked=1|0&userId=&from=&to=&cursor=
 * → { entries: MeetingLogEntry[], nextCursor, counts: { upcoming, needsAnswer, past, unlinked } }
 * (docs/crm/meetings-log-plan.md). 50 a page; counts under the same filters.
 */
export async function GET(request: NextRequest) {
  try {
    return await withOrgContext(request, async () => {
      const query = requireParsed(parseMeetingLogQuery(request.nextUrl.searchParams));
      return Response.json(await listMeetingLog(query));
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}
