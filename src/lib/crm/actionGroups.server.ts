import { sql, type SQL, type SQLWrapper } from "drizzle-orm";
import type { CrmActionGroup } from "./actionGroups";
import { FOLLOW_UP_EVENT } from "./followUpNote";
import { WHATSAPP_GROUP_RECENT_DEMO_DAYS } from "./whatsappGroupContract";

/** The crm_records columns the grouping reads — Drizzle columns, or raw `r.<column>` under an alias. */
export type CrmRecordColumns = { id: SQLWrapper; workflowState: SQLWrapper; nextActionAt: SQLWrapper; pipelineId: SQLWrapper };

/**
 * The Action required condition: a draft or classification to review, an
 * error to clear, a follow-up or a task that has come due, or a record of a
 * human-run pipeline with nothing next. Records mid-flight (classifying,
 * waiting on a future step) are not actionable yet.
 */
export function crmActionableSql(r: CrmRecordColumns): SQL {
  return sql`(${r.workflowState} in ('action_required', 'error')
    or (${r.workflowState} = 'waiting' and ${r.nextActionAt} <= now())
    or (${r.workflowState} <> 'closed' and (${crmMeetingOutcomeDueSql(r)} or ${crmReferralPendingSql(r)} or ${crmTaskDueSql(r)} or ${crmStuckSql(r)} or ${crmWhatsappGroupDueSql(r)}))
    or ${crmHumanRunNeedsNextStepSql(r)})`;
}

/**
 * When a person parked the record with "Follow up later" (scheduleFollowUpOn,
 * operations.ts), or NULL when it is not parked. Parked = still waiting for
 * that very date (next_action_at equals the event's dueAt and is ahead) with
 * nothing newer since: the event carries the record's current context
 * version, which a reply, a stage move or a close bumps.
 *
 * A parked record is off the queue until the date. Choosing "later" is a
 * decision about everything already on the desk, so what was waiting when the
 * person chose it (a pending referral, a meeting outcome, a task already due,
 * being stuck in the stage) comes back with the follow-up on the day, not
 * before. Something that comes due after the choice still reaches them.
 *
 * `recordId` is a column of the enclosing subquery (e.g. due_task.crm_record_id),
 * so the condition stays uncorrelated with the outer record.
 */
function followUpParkedAtSql(recordId: SQL): SQL {
  return sql`(select parked_event.created_at from crm_records parked
    join crm_events parked_event on parked_event.crm_record_id = parked.id
    where parked.id = ${recordId}
      and parked.workflow_state = 'waiting' and parked.next_action_at > now()
      and parked_event.event_type = '${sql.raw(FOLLOW_UP_EVENT)}'
      and parked_event.context_version = parked.context_version
      and (case when parked_event.to_data->>'dueAt' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
        then (parked_event.to_data->>'dueAt')::timestamptz end) = parked.next_action_at
    order by parked_event.created_at desc limit 1)`;
}

/** True when `at` came after the record was parked, or the record is not parked. */
function afterParkedSql(at: SQL, recordId: SQL): SQL {
  return sql`${at} > coalesce(${followUpParkedAtSql(recordId)}, '-infinity'::timestamptz)`;
}

/**
 * The record has an open task past its due time (crm_record_tasks,
 * src/lib/crm/tasks.ts) that came due after any "Follow up later" parking.
 * Reached through the record, which the caller scopes to the organization;
 * uncorrelated for the reason given below.
 */
export function crmTaskDueSql(r: Pick<CrmRecordColumns, "id">): SQL {
  return sql`${r.id} in (select due_task.crm_record_id from crm_record_tasks due_task
    where due_task.status = 'open' and due_task.due_at <= now()
      and ${afterParkedSql(sql.raw("due_task.due_at"), sql.raw("due_task.crm_record_id"))})`;
}

/**
 * The record has been in its stage longer than the stage's "Flag as stuck
 * after N days" limit (crm_subcategories.stale_after_days, counted from
 * crm_records.stage_entered_at; docs/crm/deal-fields-plan.md) and nothing is
 * scheduled: no open task due later than now. It stays until the record
 * moves (stage_entered_at resets), gets a task due later, is parked with
 * "Follow up later", or is closed (the caller excludes closed records). A task already past due puts the record
 * in `task` first.
 *
 * Uncorrelated, for the reason given at crmMeetingOutcomeDueSql: the stage
 * limit is read through the record's own row inside the subquery.
 */
export function crmStuckSql(r: Pick<CrmRecordColumns, "id">): SQL {
  return sql`${r.id} in (select stuck_record.id from crm_records stuck_record
    join crm_subcategories stuck_stage on stuck_stage.id = stuck_record.subcategory_id
    where stuck_stage.stale_after_days is not null
      and stuck_record.workflow_state <> 'closed'
      and stuck_record.stage_entered_at <= now() - make_interval(days => stuck_stage.stale_after_days)
      and ${followUpParkedAtSql(sql.raw("stuck_record.id"))} is null
      and stuck_record.id not in (select later_task.crm_record_id from crm_record_tasks later_task
        where later_task.status = 'open' and later_task.due_at > now()))`;
}

/**
 * Whole days the record has been in its stage, or NULL when it is not stuck
 * (crmStuckSql). For a select list where the record's columns are qualified.
 */
export function crmStuckDaysSql(r: Pick<CrmRecordColumns, "id"> & { stageEnteredAt: SQLWrapper }): SQL<number | null> {
  return sql<number | null>`case when ${crmStuckSql(r)}
    then floor(extract(epoch from (now() - ${r.stageEnteredAt})) / 86400)::int end`;
}

/**
 * A customer WhatsApp group is due (docs/crm/whatsapp-groups-plan.md): the
 * record is open, in the Demo done stage, with a demo that showed within
 * WHATSAPP_GROUP_RECENT_DEMO_DAYS days, nobody (Do Not Contact) has said stop,
 * no group exists (or "no group" was chosen: a failed one does not count, so
 * it is asked for again), and the organization has a customer number that is
 * not banned. Reached through the record (`id in (select …)`, uncorrelated,
 * as above); the organization comes from the record's own row, so no
 * `currentOrganizationId()` here.
 */
export function crmWhatsappGroupDueSql(r: Pick<CrmRecordColumns, "id">): SQL {
  return sql`${r.id} in (select wg_record.id from crm_records wg_record
    join crm_subcategories wg_stage on wg_stage.id = wg_record.subcategory_id
    where wg_record.workflow_state <> 'closed'
      and wg_stage.key = 'demo_done'
      and wg_record.person_id not in (select wg_policy.person_id from crm_person_contact_policies wg_policy where wg_policy.do_not_contact)
      and wg_record.id in (select wg_meeting.crm_record_id from crm_meetings wg_meeting
        where wg_meeting.outcome = 'showed'
          and wg_meeting.start_at >= now() - make_interval(days => ${sql.raw(String(WHATSAPP_GROUP_RECENT_DEMO_DAYS))}))
      and wg_record.id not in (select wg_group.crm_record_id from crm_whatsapp_groups wg_group where wg_group.status <> 'failed')
      and wg_record.organization_id in (select wg_station.organization_id from calling_stations wg_station
        where wg_station.purpose = 'customer' and wg_station.status <> 'banned'))`;
}

/**
 * A record of a human-run pipeline (crm_pipelines.ai_moves_stages = false)
 * that nothing will move on: open, not mid-flight or paused, no open task, no
 * open draft and no scheduled next action. There the AI never decides what
 * comes next, so a person must (docs/crm/multi-pipeline-plan.md, "Action
 * required"). Uncorrelated subqueries, for the same reason as below.
 */
export function crmHumanRunNeedsNextStepSql(r: CrmRecordColumns): SQL {
  return sql`(${r.workflowState} in ('idle', 'waiting', 'action_required')
    and ${r.nextActionAt} is null
    and ${r.pipelineId} in (select human_pipeline.id from crm_pipelines human_pipeline where human_pipeline.ai_moves_stages = false)
    and ${r.id} not in (select open_task.crm_record_id from crm_record_tasks open_task where open_task.status = 'open')
    and ${r.id} not in (select open_draft.crm_record_id from crm_drafts open_draft
      where open_draft.status in ('generating', 'awaiting_review', 'failed', 'delivery_uncertain')))`;
}

/**
 * The record has a meeting that is over (2 h over while Fathom is connected,
 * fathomWaitSql) and nobody has said whether they showed up (crm_meetings,
 * src/lib/crm/meetings.ts) — on a person's desk whatever the record is
 * otherwise waiting on, unless it ended before the record was parked with
 * "Follow up later" (followUpParkedAtSql). crm_meetings is reached
 * through the record, which the caller scopes to the organization.
 *
 * Written as `id in (…)` rather than a correlated EXISTS: in a single-table
 * select list Drizzle prints the record's column unqualified ("id"), which
 * inside the subquery would bind to the meeting's own id.
 */
export function crmMeetingOutcomeDueSql(r: Pick<CrmRecordColumns, "id">): SQL {
  return sql`${r.id} in (select due_meeting.crm_record_id from crm_meetings due_meeting
    where due_meeting.status = 'booked' and due_meeting.outcome is null
      and due_meeting.end_at <= now() - ${fathomWaitSql(sql`due_meeting.organization_id`)}
      and ${afterParkedSql(sql.raw("due_meeting.end_at"), sql.raw("due_meeting.crm_record_id"))})`;
}

/**
 * How long after its end a meeting waits before "Did they show up?" is
 * asked: 2 hours while the organization has an active Fathom connection (a
 * recording usually answers it first, src/lib/meetings/recordings.ts),
 * else none. Uncorrelated (`… in (select …)`), so an unqualified column
 * Drizzle prints still binds to the meeting.
 */
export const FATHOM_OUTCOME_WAIT_HOURS = 2;
export function fathomWaitSql(organizationId: SQLWrapper): SQL {
  return sql`(case when ${organizationId} in (select fathom_connection.organization_id from member_connections fathom_connection
      where fathom_connection.provider = 'fathom' and fathom_connection.status = 'active')
    then interval '${sql.raw(String(FATHOM_OUTCOME_WAIT_HOURS))} hours' else interval '0 seconds' end)`;
}

/**
 * The record has a referral nobody has decided on yet (crm_referrals,
 * src/lib/crm/referrals.ts): a person it named to talk to. On a person's desk
 * whatever the record is otherwise waiting on, like a meeting outcome (and,
 * like it, set aside with the record when it was parked with "Follow up later").
 * crm_referrals is reached through the record, which the caller scopes to the
 * organization (a referral's record is always its own organization's), and
 * uncorrelated, for the same reason as above. No `currentOrganizationId()`
 * here: queries.ts builds this at import time, outside any scope.
 */
export function crmReferralPendingSql(r: Pick<CrmRecordColumns, "id">): SQL {
  return sql`${r.id} in (select pending_referral.crm_record_id from crm_referrals pending_referral
    where pending_referral.status = 'pending'
      and ${afterParkedSql(sql.raw("pending_referral.created_at"), sql.raw("pending_referral.crm_record_id"))})`;
}

/** A send of the record is waiting to be reconciled: that stays first, as 'problem'. Uncorrelated for the same reason. */
function deliveryUncertainSql(r: Pick<CrmRecordColumns, "id">): SQL {
  return sql`${r.id} in (select uncertain.crm_record_id from crm_drafts uncertain where uncertain.status = 'delivery_uncertain')`;
}

/**
 * The record's CrmActionGroup, or NULL when it is not in the queue. Mirrors the
 * precedence listCrmActions uses to name each row's action — error (or a
 * delivery to reconcile), then a meeting to answer "Did they show up?" for,
 * then a pending referral, then a proposed classification, then the newest open draft, then a task past
 * due, then a record stuck in its stage past the stage's limit, then the schedule (a follow-up past due, else "Needs a next step") — so
 * a count or filter on a group agrees with the labels the rows show. Only the
 * newest open draft counts, and a failed one falls through to the schedule.
 *
 * Follow-ups are the drafted ones awaiting approval plus those past their
 * time with nothing drafted. Counting only `waiting` records past due, as the
 * Follow-ups due figure once did, read 0 while 96 sat in the queue: a record
 * holding a follow-up draft is `action_required`, not `waiting`.
 */
export function crmActionGroupSql(r: CrmRecordColumns): SQL<CrmActionGroup | null> {
  return sql<CrmActionGroup | null>`case when ${crmActionableSql(r)} then
    case when ${r.workflowState} = 'error' then 'problem'
      when ${crmMeetingOutcomeDueSql(r)} and not (${deliveryUncertainSql(r)}) then 'meeting_outcome'
      when ${crmReferralPendingSql(r)} and not (${deliveryUncertainSql(r)}) then 'referral'
      when (select c.status from crm_classifications c where c.crm_record_id = ${r.id}
             order by c.created_at desc limit 1) = 'proposed' then 'classification'
      else coalesce(
        (select case when d.status = 'delivery_uncertain' then 'problem'
                     when d.status = 'awaiting_review' then case when st.step_type = 'follow_up' then 'follow_up' else 'reply' end
                end
           from crm_drafts d
           left join crm_sequence_step_runs sr on sr.id = d.sequence_step_run_id
           left join crm_sequence_steps st on st.id = sr.sequence_step_id
          where d.crm_record_id = ${r.id} and d.status in ('awaiting_review', 'failed', 'delivery_uncertain')
          order by d.updated_at desc limit 1),
        case when ${crmWhatsappGroupDueSql(r)} then 'whatsapp_group'
          when ${crmTaskDueSql(r)} then 'task'
          when ${crmStuckSql(r)} then 'stuck'
          when ${r.nextActionAt} <= now() then 'follow_up'
          else 'next_step' end)
    end
  end`;
}
