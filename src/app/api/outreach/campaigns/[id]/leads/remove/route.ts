import { NextRequest, NextResponse } from "next/server";
import { withOrgContext, authContextErrorResponse } from "@/lib/auth/context";
import { MAX_REMOVE_LEADS, removeCampaignLeads } from "@/lib/outreach/removeLeads";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// POST /api/outreach/campaigns/[id]/leads/remove: { leadIds: string[] }
// Leads never emailed are deleted from the campaign; leads already emailed
// keep their history and are sent nothing more (src/lib/outreach/removeLeads.ts).
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    return await withOrgContext(req, async () => {
      const { id } = await params;

      let body: { leadIds?: unknown };
      try {
        body = await req.json();
      } catch {
        return NextResponse.json({ error: "invalid JSON body" }, { status: 400 });
      }
      const leadIds = body.leadIds;
      if (!Array.isArray(leadIds) || leadIds.length === 0 || !leadIds.every((leadId) => typeof leadId === "string" && UUID.test(leadId))) {
        return NextResponse.json({ error: "leadIds must be a non-empty list of lead ids" }, { status: 400 });
      }
      if (leadIds.length > MAX_REMOVE_LEADS) {
        return NextResponse.json({ error: `at most ${MAX_REMOVE_LEADS} leads at a time` }, { status: 400 });
      }

      const result = await removeCampaignLeads(id, leadIds as string[]);
      if (!result) return NextResponse.json({ error: "not found" }, { status: 404 });
      return NextResponse.json(result);
    });
  } catch (error) {
    const response = authContextErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
