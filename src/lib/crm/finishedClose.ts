import "server-only";

import { and, desc, eq, ilike, like, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { enabled, isPeopleMigrationMode } from "@/lib/migration/controls";
import { inOrg, runInOrganization } from "@/lib/tenancy/scope";
import { cancelOpenRecordTasksInTransaction } from "./tasks";
import { lockCrmRecord, transitionWorkflowInTransaction } from "./records";
import { withCrmTransaction, type CrmTransaction } from "./repository";
import { crmConversations, crmRecords, crmSequenceRuns, crmSequences } from "./schema";
import { FOLLOW_UP_TEMPLATE_MARKER } from "./followUpTemplate";
import { DO_NOT_CONTACT_STAGE_KEY } from "./fallbackStage";
import { interruptActiveSequenceRunInTransaction, startSequenceFollowUpsInTransaction } from "./sequences";
import { appendCrmEvent } from "./events";

/**
 * "Nothing left to do". A lead with nothing planned (no next action, task,
 * draft, active sequence run or upcoming meeting), nothing happened for its
 * stage's quiet days (our last message, their last message, the day it
 * entered the stage; no call either) and where WE wrote last, gets what its
 * stage says (crm_subcategories.when_quiet): 'close' (lost, "No response") or
 * 'loop' (the organization's Long-term loop starts from its first follow-up).
 * 'bring_back' stages are not touched: those leads sit in Action required
 * (crmNoReplyNeedsNextStepSql), as does anyone whose reply is unanswered
 * (an out-of-office notice is not such a reply, and a return day it names
 * pushes the clock). Closing a Do Not Contact person sends nothing and is
 * allowed; the Long-term loop is never started for one.
 * The pure rule is finishedCloseRules.ts (documentation and tests); the SQL
 * below states the same rule and runs twice: to find candidates, and again
 * under the record's lock so a reply that just arrived is never acted on.
 */

export type FinishedCloseSummary = { organizations: number; closed: number; looped: number; skipped: number; failed: number };

const LONG_TERM_LOOP_KEY = "long_term_loop";

/** Candidate predicate over alias r (crm_records) and st (its stage). */
function candidateWhere(now: Date): SQL {
  const at = now.toISOString();
  // The day a reply named (an out-of-office's return day) counts as "something happens": nothing applies before it.
  const lastActivity = sql`greatest(r.last_outbound_at, coalesce(r.last_inbound_at, '-infinity'::timestamptz), coalesce(r.stage_entered_at, '-infinity'::timestamptz),
    coalesce((select cl.suggested_next_action_at from crm_classifications cl where cl.crm_record_id = r.id order by cl.created_at desc limit 1), '-infinity'::timestamptz))`;
  // An out-of-office notice is an auto-reply: it is not "they replied and nobody answered".
  const newestIsOutOfOffice = sql`coalesce((select ooo.key = 'out_of_office' from crm_classifications cl2
        join crm_subcategories ooo on ooo.id = coalesce(cl2.applied_subcategory_id, cl2.proposed_subcategory_id)
        where cl2.crm_record_id = r.id order by cl2.created_at desc limit 1), false)`;
  return sql`
    st.when_quiet in ('close', 'loop')
    and st.quiet_after_days is not null
    and r.category_key is not null
    and r.workflow_state in ('idle', 'waiting')
    and r.next_action_at is null
    and r.last_outbound_at is not null
    and (r.last_outbound_at > coalesce(r.last_inbound_at, '-infinity'::timestamptz) or ${newestIsOutOfOffice})
    and ${lastActivity} <= ${at}::timestamptz - make_interval(days => st.quiet_after_days)
    and r.person_id not in (select c.person_id from call_sessions c
      where c.person_id is not null and c.started_at > ${at}::timestamptz - make_interval(days => st.quiet_after_days))
    and (st.when_quiet <> 'loop' or (
      st.key <> '${sql.raw(DO_NOT_CONTACT_STAGE_KEY)}'
      and r.person_id not in (select p.person_id from crm_person_contact_policies p where p.do_not_contact and p.person_id is not null)))
    and not exists (select 1 from crm_sequence_runs a where a.crm_record_id = r.id and a.status in ('active', 'paused'))
    and not exists (select 1 from crm_record_tasks t where t.crm_record_id = r.id and t.status = 'open')
    and not exists (select 1 from crm_drafts d where d.crm_record_id = r.id
      and d.status in ('generating', 'awaiting_review', 'failed', 'delivery_uncertain'))
    and not exists (select 1 from crm_meetings m where m.crm_record_id = r.id
      and m.status = 'booked' and m.outcome is null and m.answer is null and m.start_at > ${at}::timestamptz)
    -- A referral still waiting for a person's decision is pending: never close
    -- (or loop) the referrer before someone has decided on the person they named.
    and not exists (select 1 from crm_referrals rf where rf.crm_record_id = r.id and rf.status = 'pending')`;
}

const FROM_SQL = sql`
  from crm_records r
  join crm_subcategories st on st.id = r.subcategory_id`;

type CandidateRow = { id: string; organization_id: string; stage_name: string; when_quiet: "close" | "loop"; quiet_after_days: number };

export async function closeFinishedQuietRecords(limit = 200, options: { now?: Date } = {}): Promise<FinishedCloseSummary> {
  const summary: FinishedCloseSummary = { organizations: 0, closed: 0, looped: 0, skipped: 0, failed: 0 };
  // PAUSE_CRM_AUTOCLOSE (not a MigrationControl: that registry is shared), plus the migration-wide pause.
  if (isPeopleMigrationMode() || enabled(process.env.PAUSE_CRM_AUTOCLOSE)) return summary;
  const now = options.now ?? new Date();
  // Platform-wide on purpose: this is how the job finds which organizations to visit.
  const rows = await db.execute<CandidateRow>(sql`
    select r.id, r.organization_id, st.name as stage_name, st.when_quiet, st.quiet_after_days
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
      let loopSequenceId: string | null | undefined;
      let warned = false;
      for (const item of items) {
        try {
          let done: "closed" | "looped" | null;
          if (item.when_quiet === "loop") {
            if (loopSequenceId === undefined) loopSequenceId = await findLongTermLoopSequenceId();
            if (!loopSequenceId) {
              if (!warned) console.warn(`[crm/nothingLeft] Organization ${organizationId} has no active, published Long-term loop; leads in loop stages are skipped`);
              warned = true;
              done = null;
            } else {
              done = (await loopOne(item, loopSequenceId, now)) ? "looped" : null;
            }
          } else {
            done = (await closeOne(item, now)) ? "closed" : null;
          }
          if (done === "closed") summary.closed += 1;
          else if (done === "looped") summary.looped += 1;
          else summary.skipped += 1;
        } catch (error) {
          summary.failed += 1;
          console.error(`[crm/nothingLeft] Record ${item.id} failed:`, error instanceof Error ? error.message : error);
        }
      }
    });
  }
  return summary;
}

/** The organization's Long-term loop: the template's own (by its marker), else one named so. Active and published only. */
async function findLongTermLoopSequenceId(): Promise<string | null> {
  const found = await db.select({ id: crmSequences.id, description: crmSequences.description, versionId: crmSequences.latestPublishedVersionId })
    .from(crmSequences)
    .where(and(
      inOrg(crmSequences),
      eq(crmSequences.status, "active"),
      or(like(crmSequences.description, `%${FOLLOW_UP_TEMPLATE_MARKER}: ${LONG_TERM_LOOP_KEY}]%`), ilike(crmSequences.name, "long-term loop")),
    ))
    .orderBy(desc(crmSequences.createdAt));
  const published = found.filter((row) => row.versionId);
  const marked = published.find((row) => row.description?.includes(`${FOLLOW_UP_TEMPLATE_MARKER}: ${LONG_TERM_LOOP_KEY}]`));
  return (marked ?? published[0])?.id ?? null;
}

async function stillCandidate(tx: CrmTransaction, recordId: string, now: Date): Promise<boolean> {
  const rows = await tx.execute<{ id: string }>(sql`
    select r.id ${FROM_SQL}
    where r.id = ${recordId} and ${candidateWhere(now)}`);
  return rows.length > 0;
}

async function loopOne(item: CandidateRow, sequenceId: string, now: Date): Promise<boolean> {
  return withCrmTransaction(async (tx) => {
    const record = await lockCrmRecord(tx, item.id);
    if (!(await stillCandidate(tx, record.id, now))) return false;
    const [newestRun] = await tx.select({ conversationId: crmSequenceRuns.conversationId }).from(crmSequenceRuns)
      .where(eq(crmSequenceRuns.crmRecordId, record.id)).orderBy(desc(crmSequenceRuns.createdAt)).limit(1);
    let conversationId = newestRun?.conversationId ?? null;
    if (!conversationId) {
      const conversations = await tx.select({ id: crmConversations.id, channel: crmConversations.channel }).from(crmConversations)
        .where(and(inOrg(crmConversations), eq(crmConversations.crmRecordId, record.id), eq(crmConversations.status, "active")))
        .orderBy(desc(crmConversations.updatedAt));
      conversationId = (conversations.find((row) => row.channel === record.activeChannel) ?? conversations[0])?.id ?? null;
    }
    if (!conversationId) return false;
    const started = await startSequenceFollowUpsInTransaction(tx, { recordId: record.id, sequenceId, conversationId });
    if (!started) return false;
    const updated = await tx.update(crmRecords).set({
      workflowState: "waiting",
      nextActionAt: started.nextActionAt,
      updatedAt: new Date(),
    }).where(eq(crmRecords.id, record.id)).returning({ contextVersion: crmRecords.contextVersion });
    await appendCrmEvent(tx, {
      personId: record.personId,
      crmRecordId: record.id,
      pipelineId: record.pipelineId,
      eventType: "sequence.loop_started",
      actorType: "system",
      actorRef: "system",
      toData: {
        sequenceId,
        sequenceRunId: started.run.id,
        nextActionAt: started.nextActionAt.toISOString(),
        note: `Nothing for ${item.quiet_after_days} days in ${item.stage_name}; Long-term loop started automatically`,
      },
      contextVersion: updated[0]?.contextVersion ?? record.contextVersion,
    });
    return true;
  });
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
      reason: "nothing_left_to_do",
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
      toData: { note: `Nothing for ${item.quiet_after_days} days in ${item.stage_name}; closed automatically` },
      contextVersion: closed.contextVersion,
    });
    return true;
  });
}
