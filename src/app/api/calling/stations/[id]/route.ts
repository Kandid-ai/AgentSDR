import type { NextRequest } from "next/server";
import { readCrmJson } from "@/lib/crm/categories";
import { requireCrmMutationContext } from "@/lib/crm/http";
import { callApiErrorResponse } from "@/lib/calls/sessions";
import { deleteStation, parseUpdateStationRequest, updateStation } from "@/lib/calls/stations";
import type { DeleteStationResponse } from "@/lib/calls/stationContract";
import { organizationPhoneCountry } from "@/lib/calls/phone.server";
import { runInOrganization } from "@/lib/tenancy/scope";

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireCrmMutationContext(request);
    const id = (await params).id;
    const value = await readCrmJson(request);
    return await runInOrganization(ctx.organizationId, async () => {
      // Group admins' numbers typed without a + are read in the organization's default country.
      const body = parseUpdateStationRequest(value, await organizationPhoneCountry());
      return Response.json({ station: await updateStation(id, body) });
    });
  } catch (error) {
    return callApiErrorResponse(error);
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireCrmMutationContext(request);
    const id = (await params).id;
    return await runInOrganization(ctx.organizationId, async () => {
      const { warning } = await deleteStation(id);
      return Response.json({ ok: true, ...(warning ? { warning } : {}) } satisfies DeleteStationResponse);
    });
  } catch (error) {
    return callApiErrorResponse(error);
  }
}
