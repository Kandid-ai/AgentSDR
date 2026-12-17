import "server-only";

import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { currentOrganizationId } from "@/lib/tenancy/scope";
import type { AnalyticsRange, ConversionReport } from "./contract";
import { bookingFunnel, buildConversion, resolveStages, type CohortRow, type HeldStage, type StageSubcategory } from "./conversion";
import { STAGE_CHANGE_EVENTS } from "./crm.server";
import { inRange, localDay, num, type QueryLimiter } from "./server";

/**
 * The conversion report. Cohort = records whose FIRST move into the
 * `interested` category (a stage-change event) fell in the range; a record
 * that is interested now but has no such event (none exist today) falls back
 * to its created_at. "Reached" is worked out from every stage the record has
 * ever held (the events' to_data subcategory plus its current one), each with
 * its pipeline's position, since ranks restart in every pipeline.
 * Three statements through the caller's limiter.
 */
export async function getConversionReport(range: AnalyticsRange, limit: QueryLimiter): Promise<ConversionReport> {
  const org = currentOrganizationId();
  const [stageRows, cohortRows, [funnel]] = await Promise.all([
    limit(() =>
      db.execute<{ key: string; name: string; stage_rank: number | null; position: number; active: boolean }>(sql`
        SELECT s.key, s.name, s.stage_rank, p.position, (s.active AND p.active) AS active
        FROM crm_subcategories s JOIN crm_pipelines p ON p.id = s.pipeline_id
        WHERE p.organization_id = ${org}`)),
    limit(() =>
      db.execute<{ day: string; held: Array<{ p: number; r: number | null; k: string }> | null; ever_customer: boolean }>(sql`
        WITH moves AS (
          SELECT e.crm_record_id, e.created_at, e.to_data->>'categoryKey' AS category, (e.to_data->>'subcategoryId')::uuid AS subcategory_id
          FROM crm_events e
          WHERE e.organization_id = ${org} AND e.event_type IN ${STAGE_CHANGE_EVENTS}
        ), cohort AS (
          SELECT r.id, r.category_key, r.subcategory_id AS current_subcategory_id,
                 coalesce((SELECT min(m.created_at) FROM moves m WHERE m.crm_record_id = r.id AND m.category = 'interested'),
                          CASE WHEN r.category_key = 'interested' THEN r.created_at END) AS interested_at
          FROM crm_records r
          WHERE r.organization_id = ${org}
        )
        SELECT ${localDay(sql`c.interested_at`, range)} AS day,
               (SELECT json_agg(DISTINCT jsonb_build_object('p', hp.position, 'r', hs.stage_rank, 'k', hs.key))
                  FROM crm_subcategories hs JOIN crm_pipelines hp ON hp.id = hs.pipeline_id
                  WHERE hs.id = c.current_subcategory_id
                     OR hs.id IN (SELECT m.subcategory_id FROM moves m WHERE m.crm_record_id = c.id)) AS held,
               (c.category_key = 'customer' OR EXISTS (SELECT 1 FROM moves m WHERE m.crm_record_id = c.id AND m.category = 'customer')) AS ever_customer
        FROM cohort c
        WHERE c.interested_at IS NOT NULL AND ${inRange(sql`c.interested_at`, range)}`)),
    limit(() =>
      db.execute<{ sent: number; booked: number; showed: number }>(sql`
        SELECT count(*)::int AS sent,
               count(*) FILTER (WHERE EXISTS (SELECT 1 FROM crm_meetings mt WHERE mt.crm_record_id = r.id AND mt.organization_id = ${org}))::int AS booked,
               count(*) FILTER (WHERE EXISTS (SELECT 1 FROM crm_meetings mt WHERE mt.crm_record_id = r.id AND mt.organization_id = ${org} AND mt.outcome = 'showed'))::int AS showed
        FROM crm_records r
        WHERE r.organization_id = ${org} AND ${inRange(sql`r.booking_link_first_sent_at`, range)}`)),
  ]);

  const subcategories: StageSubcategory[] = stageRows.map((r) => ({
    key: r.key,
    name: r.name,
    stageRank: r.stage_rank === null ? null : num(r.stage_rank),
    pipelinePosition: num(r.position),
    active: Boolean(r.active),
  }));
  const rows: CohortRow[] = cohortRows.map((r) => ({
    cohortDay: r.day,
    held: (r.held ?? []).map((h): HeldStage => ({ pipelinePosition: num(h.p), rank: h.r === null ? null : num(h.r), key: h.k })),
    everCustomer: Boolean(r.ever_customer),
  }));
  return buildConversion(rows, resolveStages(subcategories), range, bookingFunnel(num(funnel?.sent), num(funnel?.booked), num(funnel?.showed)));
}
