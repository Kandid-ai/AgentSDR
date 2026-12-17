import type { NextRequest } from "next/server";
import { crmOperationErrorResponse } from "@/lib/crm/api";
import { parseUuid } from "@/lib/crm/categories";
import { requireCrmMutationContext } from "@/lib/crm/http";
import { createLeadFromReferral } from "@/lib/crm/referrals";
import { runInOrganization } from "@/lib/tenancy/scope";

/**
 * Create lead (no body → ReferralCreateLeadResponse): a phone-only referral
 * becomes a lead with a "Call them" task due now on their record, instead of
 * a campaign. 400 when the referral has an email or LinkedIn (Start outreach)
 * or no phone, 404 unknown referral, 409 when already decided, Do Not Contact
 * or their lead is closed.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireCrmMutationContext(request);
    return await runInOrganization(ctx.organizationId, async () => {
      const result = await createLeadFromReferral(parseUuid((await params).id, "referral id"), ctx.userName?.trim() || ctx.userEmail);
      return Response.json(result);
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}
