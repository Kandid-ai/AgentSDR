import type { NextRequest } from "next/server";
import { withOrgContext } from "@/lib/auth/context";
import { crmOperationErrorResponse } from "@/lib/crm/api";
import { listCrmMeetingsAgenda } from "@/lib/crm/meetingsAgenda";

function dateParam(value: string | null): Date | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

export async function GET(request: NextRequest) {
  try {
    return await withOrgContext(request, async () => {
      const params = request.nextUrl.searchParams;
      const meetings = await listCrmMeetingsAgenda({ from: dateParam(params.get("from")), to: dateParam(params.get("to")) });
      return Response.json({ meetings });
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}
