import "server-only";

/**
 * GET /api/crm/records/search?q= — leads to link a meeting to (the meetings
 * log's "Link to lead"): records whose person's name or email, or whose
 * company's name or domain, contains `q`. Open records first, then the most
 * recently active; at most 20. Scoped to the organization in scope.
 */
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { companies, people } from "@/lib/leads/schema";
import type { CrmRecordSearchResult } from "@/lib/meetings/types";
import { inOrg } from "@/lib/tenancy/scope";
import { crmPipelines, crmRecords, crmSubcategories } from "./schema";

export const RECORD_SEARCH_LIMIT = 20;
export const RECORD_SEARCH_MIN_CHARS = 2;

export async function searchCrmRecords(query: string): Promise<CrmRecordSearchResult[]> {
  const q = query.replace(/\s+/g, " ").trim().slice(0, 200);
  if (q.length < RECORD_SEARCH_MIN_CHARS) return [];
  const pattern = `%${q.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;
  const rows = await db
    .select({
      recordId: crmRecords.id,
      fullName: people.fullName,
      firstName: people.firstName,
      lastName: people.lastName,
      email: people.email,
      company: companies.name,
      stageName: crmSubcategories.name,
      pipelineName: crmPipelines.name,
    })
    .from(crmRecords)
    .innerJoin(people, and(eq(people.id, crmRecords.personId), inOrg(people)))
    .leftJoin(companies, and(eq(companies.id, people.companyId), inOrg(companies)))
    .leftJoin(crmSubcategories, eq(crmSubcategories.id, crmRecords.subcategoryId))
    .leftJoin(crmPipelines, and(eq(crmPipelines.id, crmRecords.pipelineId), inOrg(crmPipelines)))
    .where(and(
      inOrg(crmRecords),
      sql`(${people.fullName} ilike ${pattern}
        or ${people.email} ilike ${pattern}
        or concat_ws(' ', ${people.firstName}, ${people.lastName}) ilike ${pattern}
        or ${companies.name} ilike ${pattern}
        or ${companies.domain} ilike ${pattern})`,
    ))
    .orderBy(sql`(${crmRecords.workflowState} = 'closed') asc`, desc(crmRecords.updatedAt), asc(crmRecords.id))
    .limit(RECORD_SEARCH_LIMIT);
  return rows.map((row) => ({
    recordId: row.recordId,
    name: row.fullName?.trim() || [row.firstName, row.lastName].filter(Boolean).join(" ").trim() || row.email || "Unknown person",
    company: row.company ?? null,
    stageName: row.stageName ?? null,
    pipelineName: row.pipelineName ?? null,
  }));
}
