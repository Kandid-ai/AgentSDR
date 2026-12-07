import { authorizeWorker, isCustomerStation } from "@/lib/calls/stations";
import { ingestStationMessages } from "@/lib/whatsapp/messages";
import { stationWorkerErrorResponse } from "@/lib/whatsapp/stationMessaging";
import { parseInboundRequest } from "@/lib/whatsapp/stationParse";

/**
 * What a station's WhatsApp Web showed arriving on its number (the leads'
 * messages, and what was sent from the phone), as the call worker read it
 * from the extension. Stored like Unipile's WhatsApp messages, CRM included.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    authorizeWorker(request);
    const body = parseInboundRequest(await request.json().catch(() => null));
    const id = (await params).id;
    // A customer number's chats are not leads' messages: nothing is stored for
    // it yet (its group messages come in phase 2, docs/crm/whatsapp-groups-plan.md).
    if (await isCustomerStation(id)) return Response.json({ stored: 0, skipped: body.messages.length });
    return Response.json(await ingestStationMessages(id, body.messages));
  } catch (error) {
    return stationWorkerErrorResponse(error);
  }
}
