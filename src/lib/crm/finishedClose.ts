import "server-only";

import { and, eq, sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { enabled, isPeopleMigrationMode } from "@/lib/migration/controls";
import { runInOrganization } from "@/lib/tenancy/scope";
import { cancelOpenRecordTasksInTransaction } from "./tasks";
import { lockCrmRecord, transitionWorkflowInTransaction } from "./records";
import { withCrmTransaction, type CrmTransaction } from "./repository";
import { crmSequenceRuns } from "./schema";
import { interruptActiveSequenceRunInTransaction } from "./sequences";
import { appendCrmEvent } from "./events";

/**
 * "When the follow-ups run out: Close it". A lead whose newest sequence run
 * completed on a sequence with no continuation and finish_action = 'close' is
 * closed (lost, "No response") once it has been quiet for its stage's quiet
 * days. The pure rule is finishedCloseRules.ts (documentation and tests); the SQL below states the same
 * rule and runs twice: to find candidates, and again under the record's lock so
 * a reply that just arrived is never closed.
 */

export type FinishedCloseSummary = { organizations: number; closed: number; skipped: number; failed: number };

const DAY_FALLBACK = 3;

/** Candidate predicate over alias r (crm_records), run (newest run), s (its sequence), st (stage, left join). */
function candidateWhere(now: Date): SQL {
  const at = now.toISOString();
  return sql`
    r.workflow_state in ('idle', 'waiting')
    and r.next_action_at is null
    and r.last_outbound_at is not null
    and r.last_outbound_at > coalesce(r.last_inbound_at, '-infinity'::timestamptz)
    and run.status = 'completed'
    and s.then_sequence_id is null
    and s.finish_action = 'close'
    and r.last_outbound_at <= ${at}::timestamptz - make_interval(days => coalesce(st.quiet_after_days, ${DAY_FALLBACK}))
    and not exists (select 1 from crm_sequence_runs a where a.crm_record_id = r.id and a.status in ('active', 'paused'))
    and not exists (select 1 from crm_record_tasks t where t.crm_record_id = r.id and t.status = 'open')
    and not exists (select 1 from crm_drafts d where d.crm_record_id = r.id
      and d.status in ('generating', 'awaiting_review', 'failed', 'delivery_uncertain'))
    and not exists (select 1 from crm_meetings m where m.crm_record_id = r.id
      and m.status = 'booked' and m.outcome is null and m.answer is null)`;
}

const FROM_SQL = sql`
  from crm_records r
  join lateral (
    select sr.status, sr.sequence_id from crm_sequence_runs sr
    where sr.crm_record_id = r.id order by sr.created_at desc limit 1
  ) run on true
  join crm_sequences s on s.id = run.sequence_id
  left join crm_subcategories st on st.id = r.subcategory_id`;

type CandidateRow = { id: string; organization_id: string; sequence_name: string };

export async function closeFinishedQuietRecords(limit = 200, options: { now?: Date } = {}): Promise<FinishedCloseSummary> {
  const summary: FinishedCloseSummary = { organizations: 0, closed: 0, skipped: 0, failed: 0 };
  // PAUSE_CRM_AUTOCLOSE (not a MigrationControl: that registry is shared), plus the migration-wide pause.
  if (isPeopleMigrationMode() || enabled(process.env.PAUSE_CRM_AUTOCLOSE)) return summary;
  const now = options.now ?? new Date();
  // Platform-wide on purpose: this is how the job finds which organizations to visit.
  const rows = await db.execute<CandidateRow>(sql`
    select r.id, r.organization_id, s.name as sequence_name
    ${FROM_SQL}
    where ${candidateWhere(now)}
    order by r.last_outbound_at
    limit ${limit}`);
  const byOrganization = new Map<string, CandidateRow[]>();
  for (const row of rows) {
    const list = byOrganization.get(row.organization_id) ?? [];
    list.push(row);
    byOrganization.set(row.organization_id, list);
  }
  for (const [organizationId, items] of byOrganization) {
    summary.organizations += 1;
    await runInOrganization(organizationId, async () => {
      for (const item of items) {
        try {
          const closed = await closeOne(item, now);
          if (closed) summary.closed += 1;
          else summary.skipped += 1;
        } catch (error) {
          summary.failed += 1;
          console.error(`[crm/finishedClose] Record ${item.id} failed:`, error instanceof Error ? error.message : error);
        }
      }
    });
  }
  return summary;
}

async function stillCandidate(tx: CrmTransaction, recordId: string, now: Date): Promise<boolean> {
  const rows = await tx.execute<{ id: string }>(sql`
    select r.id ${FROM_SQL}
    where r.id = ${recordId} and ${candidateWhere(now)}`);
  return rows.length > 0;
}

async function closeOne(item: CandidateRow, now: Date): Promise<boolean> {
  return withCrmTransaction(async (tx) => {
    const record = await lockCrmRecord(tx, item.id);
    // Re-check under the lock: a reply, a task or a draft may have arrived since the scan.
    if (!(await stillCandidate(tx, record.id, now))) return false;
    await cancelOpenRecordTasksInTransaction(tx, record.id);
    await interruptActiveSequenceRunInTransaction(tx, {
      recordId: record.id,
      reason: "record_closed",
      contextVersion: record.contextVersion,
    });
    await tx.update(crmSequenceRuns).set({ status: "cancelled", updatedAt: new Date() })
      .where(and(eq(crmSequenceRuns.crmRecordId, record.id), eq(crmSequenceRuns.status, "interrupted")));
    const closed = await transitionWorkflowInTransaction(tx, {
      recordId: record.id,
      to: "closed",
      actorType: "system",
      actorRef: "system",
      reason: "follow_ups_finished",
      closedReason: "No response",
      closeOutcome: "lost",
    });
    await appendCrmEvent(tx, {
      personId: record.personId,
      crmRecordId: record.id,
      pipelineId: record.pipelineId,
      eventType: "record.auto_closed",
      actorType: "system",
      actorRef: "system",
      toData: { note: `Follow-ups finished (${item.sequence_name}); closed automatically` },
      contextVersion: closed.contextVersion,
    });
    return true;
  });
}
