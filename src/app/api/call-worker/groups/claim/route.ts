import { claimStationGroupJob } from "@/lib/calls/groups.server";
import { authorizeWorker } from "@/lib/calls/stations";
import { stationWorkerErrorResponse } from "@/lib/whatsapp/stationMessaging";
import { parseMessageClaim } from "@/lib/whatsapp/stationParse";

/**
 * The call worker asks for the next WhatsApp group job (create a customer's
 * group, add people to it) on one of the customer numbers it holds open
 * (src/lib/calls/groups.server.ts). Same body as a message claim. Public in
 * proxy.ts under /api/call-worker/; authorizeWorker is the auth check.
 */
export async function POST(request: Request) {
  try {
    authorizeWorker(request);
    const body = parseMessageClaim(await request.json().catch(() => null));
    return Response.json({ job: await claimStationGroupJob(body) });
  } catch (error) {
    return stationWorkerErrorResponse(error);
  }
}
