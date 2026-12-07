import { parseGroupResult } from "@/lib/calls/groups";
import { reportStationGroupResult } from "@/lib/calls/groups.server";
import { authorizeWorker } from "@/lib/calls/stations";
import { stationWorkerErrorResponse } from "@/lib/whatsapp/stationMessaging";

/** The call worker's report on a group job it was given: done (group id, each member's code, invite code), or why not. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    authorizeWorker(request);
    const body = parseGroupResult(await request.json().catch(() => null));
    await reportStationGroupResult((await params).id, body);
    return Response.json({ ok: true });
  } catch (error) {
    return stationWorkerErrorResponse(error);
  }
}
