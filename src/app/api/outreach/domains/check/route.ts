import { NextRequest, NextResponse } from "next/server";
import { checkSendingDomains } from "@/lib/outreach/domainCheck.server";
import { withOrgContext, authContextErrorResponse } from "@/lib/auth/context";

// GET /api/outreach/domains/check — SPF, DKIM, DMARC and MX for every domain
// the organization's mailboxes send from (src/lib/outreach/domainCheck.ts).
export async function GET(req: NextRequest) {
  try {
    return await withOrgContext(req, async () => NextResponse.json({
      // ?fresh=1 is the card's "Check again": look again instead of reusing a recent answer.
      domains: await checkSendingDomains({ fresh: req.nextUrl.searchParams.get("fresh") === "1" }),
    }));
  } catch (error) {
    const response = authContextErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
