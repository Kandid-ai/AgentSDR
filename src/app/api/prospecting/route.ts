import { and, eq } from "drizzle-orm";
import { authContextErrorResponse, withOrgContext } from "@/lib/auth/context";
import { assertSameOriginMutation, crmRequestErrorResponse } from "@/lib/crm/http";
import { db } from "@/lib/db";
import { isDemoMode } from "@/lib/demo/mode";
import { TregError } from "@/lib/integrations/treg/client";
import { getPlatformCredentials } from "@/lib/platform/credentials";
import { addLeads, excludeKnown } from "@/lib/prospecting/leads";
import { reveal, search, searchFilters, suggest, validateSuggestions } from "@/lib/prospecting/prospeo";
import { prospectSearches } from "@/lib/prospecting/schema";
import { filterError } from "@/lib/prospecting/searchFilters";
import { addToTable, destinations } from "@/lib/prospecting/tables";
import { requestSchema, type ProspectRequest } from "@/lib/prospecting/types";
import { currentOrganizationId, inOrg } from "@/lib/tenancy/scope";

async function tregKey() {
  const credentials = await getPlatformCredentials("treg");
  if (!credentials) throw new TregError("Connect Treg in Settings.", 409);
  return credentials.apiKey;
}

async function execute(q: ProspectRequest, signal: AbortSignal) {
  const owned = (id: string) => and(inOrg(prospectSearches), eq(prospectSearches.id, id));
  switch (q.action) {
    case "save": {
      const { filters } = searchFilters(q.kind, q.filters);
      let key: Promise<string> | undefined;
      await validateSuggestions(q.kind, filters, async (type, term) =>
        suggest(await (key ??= tregKey()), { action: "suggest", type, term }, signal));
      const values = { kind: q.kind, name: q.name, filters };
      const [saved] = q.id
        ? await db.update(prospectSearches).set(values).where(owned(q.id)).returning()
        : await db.insert(prospectSearches).values({ ...values, organizationId: currentOrganizationId() }).returning();
      if (!saved) throw new TregError("Search not found.", 404);
      return saved;
    }
    case "delete":
      await db.delete(prospectSearches).where(owned(q.id));
      return { ok: true };
    case "destinations": return destinations();
    case "table": return addToTable(q);
    case "leads": return addLeads(q.kind, q.rows);
  }

  const key = await tregKey();
  switch (q.action) {
    case "suggest": return suggest(key, q, signal);
    case "reveal": return reveal(key, q.id, q.field, signal);
    case "search": return excludeKnown(q.kind, q.filters, await search(key, q, signal));
  }
}

export async function POST(request: Request) {
  try {
    assertSameOriginMutation(request);
    return await withOrgContext(request, async () => {
      if (isDemoMode()) return Response.json({ error: "Read only" }, { status: 403 });
      const parsed = requestSchema.safeParse(await request.json().catch(() => null));
      if (!parsed.success) {
        const [root, field] = parsed.error.issues[0].path;
        return Response.json({ error: filterError(root === "filters" ? field : undefined) }, { status: 400 });
      }
      return Response.json(await execute(parsed.data, request.signal), { headers: { "Cache-Control": "no-store" } });
    });
  } catch (error) {
    const denied = authContextErrorResponse(error) ?? crmRequestErrorResponse(error);
    if (denied) return denied;
    if (error instanceof TregError) return Response.json({ error: error.message }, { status: error.status });
    return Response.json({ error: "Could not complete the request." }, { status: 500 });
  }
}
