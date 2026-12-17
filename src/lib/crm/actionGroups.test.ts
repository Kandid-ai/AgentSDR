import { describe, expect, test } from "bun:test";
import { PgDialect } from "drizzle-orm/pg-core";
import { crmActionableSql, crmActionGroupSql } from "./actionGroups.server";
import { CRM_ACTION_GROUP_LABELS, CRM_ACTION_GROUPS, nextStepWhyLabel } from "./actionGroups";
import { ACTION_GROUP_LABELS } from "@/lib/mcp/format";
import { crmRecords } from "./schema";

describe("crmActionGroupSql", () => {
  test("correlated subqueries reference the record's qualified id", () => {
    const { sql } = new PgDialect().sqlToQuery(crmActionGroupSql(crmRecords));
    expect(sql).toContain('c.crm_record_id = "crm_records"."id"');
    expect(sql).toContain('d.crm_record_id = "crm_records"."id"');
  });

  test("a pending referral puts a record in the queue, as its own group right after the meeting outcome", () => {
    const { sql } = new PgDialect().sqlToQuery(crmActionGroupSql(crmRecords));
    expect(sql).toContain("from crm_referrals pending_referral");
    expect(sql).toContain("pending_referral.status = 'pending'");
    expect(sql).toContain('"crm_records"."id" in (select pending_referral.crm_record_id');
    expect(sql.indexOf("then 'meeting_outcome'")).toBeLessThan(sql.indexOf("then 'referral'"));
    expect(sql.indexOf("then 'referral'")).toBeLessThan(sql.indexOf("= 'proposed' then 'classification'"));
  });

  test("a task past due is its own group, after the open draft and before the schedule", () => {
    const { sql } = new PgDialect().sqlToQuery(crmActionGroupSql(crmRecords));
    expect(sql).toContain("from crm_record_tasks due_task");
    expect(sql).toContain("due_task.status = 'open' and due_task.due_at <= now()");
    const draft = sql.indexOf("from crm_drafts d");
    const task = sql.indexOf("then 'task'");
    const followUp = sql.lastIndexOf("then 'follow_up'");
    expect(draft).toBeGreaterThan(-1);
    expect(task).toBeGreaterThan(draft);
    expect(followUp).toBeGreaterThan(task);
    expect(sql.indexOf("else 'next_step'")).toBeGreaterThan(followUp);
  });

  test("a record stuck past its stage's limit is its own group, after a task and before the schedule", () => {
    const { sql } = new PgDialect().sqlToQuery(crmActionGroupSql(crmRecords));
    expect(sql).toContain("stuck_stage.stale_after_days is not null");
    expect(sql).toContain("stuck_record.stage_entered_at <= now() - make_interval(days => stuck_stage.stale_after_days)");
    expect(sql).toContain("later_task.status = 'open' and later_task.due_at > now()");
    const task = sql.indexOf("then 'task'");
    const stuck = sql.indexOf("then 'stuck'");
    expect(stuck).toBeGreaterThan(task);
    expect(sql.lastIndexOf("then 'follow_up'")).toBeGreaterThan(stuck);
    const actionable = new PgDialect().sqlToQuery(crmActionableSql(crmRecords)).sql;
    expect(actionable).toContain('"crm_records"."id" in (select stuck_record.id');
  });

  test("an onboarding record whose meeting took place and has no group is its own group, after the drafts and before a task", () => {
    const { sql } = new PgDialect().sqlToQuery(crmActionGroupSql(crmRecords));
    expect(sql).toContain("wg_onboarding.key = 'demo_done'");
    expect(sql).toContain("wg_meeting.outcome = 'showed'");
    expect(sql).toContain("wg_group.status <> 'failed'");
    expect(sql).toContain("wg_station.purpose = 'customer' and wg_station.status <> 'banned'");
    expect(sql.indexOf("from crm_drafts d")).toBeLessThan(sql.indexOf("then 'whatsapp_group'"));
    expect(sql.indexOf("then 'whatsapp_group'")).toBeLessThan(sql.indexOf("then 'task'"));
    expect(new PgDialect().sqlToQuery(crmActionableSql(crmRecords)).sql).toContain("wg_record.id");
  });

  test("a record parked with Follow up later sets aside what was already waiting until the date", () => {
    const { sql } = new PgDialect().sqlToQuery(crmActionableSql(crmRecords));
    expect(sql).toContain("parked_event.event_type = 'record.follow_up_scheduled'");
    expect(sql).toContain("parked_event.context_version = parked.context_version");
    expect(sql).toContain("parked.next_action_at > now()");
    for (const [at, recordId] of [
      ["due_task.due_at", "due_task.crm_record_id"],
      ["due_meeting.end_at", "due_meeting.crm_record_id"],
      ["pending_referral.created_at", "pending_referral.crm_record_id"],
    ]) {
      expect(sql).toContain(`${at} > coalesce((select parked_event.created_at from crm_records parked`);
      expect(sql).toContain(`where parked.id = ${recordId}`);
    }
    expect(sql).toContain("where parked.id = stuck_record.id");
  });
});

describe("nothing planned and nothing happening", () => {
  test("any record with nothing planned, quiet for its stage's days, is in the queue as next_step", () => {
    const { sql } = new PgDialect().sqlToQuery(crmActionableSql(crmRecords));
    expect(sql).not.toContain("ai_moves_stages");
    expect(sql).not.toContain("human_pipeline");
    expect(sql).not.toContain("quiet.last_outbound_at > coalesce");
    expect(sql).toContain("greatest(coalesce(quiet.last_outbound_at");
    expect(sql).toContain("coalesce(quiet.stage_entered_at");
    expect(sql).not.toContain("finish_action");
    expect(sql).toContain("quiet_stage.when_quiet = 'bring_back'");
    expect(sql).toContain("quiet.last_inbound_at >= coalesce(quiet.last_outbound_at");
    expect(sql).not.toContain("quiet_stage.key not in");
    expect(sql).toContain("quiet_named.suggested_next_action_at");
    expect(sql).toContain("quiet_task.status = 'open'");
    expect(sql).toContain("quiet_draft.status in");
    expect(sql).toContain("quiet_stage.quiet_after_days is not null");
    expect(sql).toContain("<= now() - make_interval(days => quiet_stage.quiet_after_days)");
    expect(sql).toContain("quiet.next_action_at is null");
    expect(sql).toContain("quiet_call.started_at > now() - make_interval(days => quiet_stage.quiet_after_days)");
    expect(sql).toContain("quiet_run.status = 'active'");
    expect(sql).toContain("ooo.key = 'out_of_office'");
    expect(sql).not.toContain("quiet_policy.do_not_contact");
    expect(sql).not.toContain("dnc_stage");
    const group = new PgDialect().sqlToQuery(crmActionGroupSql(crmRecords)).sql;
    expect(group.indexOf("else 'next_step'")).toBeGreaterThan(group.lastIndexOf("then 'follow_up'"));
  });
});

describe("action groups", () => {
  test("every group has a label, in the client list and the MCP list", () => {
    for (const group of CRM_ACTION_GROUPS) {
      expect(CRM_ACTION_GROUP_LABELS[group]).toBeTruthy();
      expect(ACTION_GROUP_LABELS[group] as string).toBe(CRM_ACTION_GROUP_LABELS[group]);
    }
    expect(CRM_ACTION_GROUP_LABELS.task).toBe("Task due");
    expect(CRM_ACTION_GROUPS.indexOf("stuck")).toBe(CRM_ACTION_GROUPS.indexOf("task") + 1);
  });
});

describe("nextStepWhyLabel", () => {
  const now = new Date("2026-12-17T12:00:00Z");
  const base = { now, stageName: "Interested", stageEnteredAt: new Date("2026-12-01T00:00:00Z"), lastInboundAt: null, lastOutboundAt: null, run: null };
  test("follow-ups ran out", () => {
    expect(nextStepWhyLabel({ ...base, lastOutboundAt: new Date("2026-12-12T10:00:00Z"), run: { status: "completed", followUpsSent: 3, followUpsLastSentAt: new Date("2026-12-12T10:00:00Z") } }))
      .toBe("All 3 follow-ups sent · last on 12 Dec · no reply");
  });
  test("they wrote last", () => {
    expect(nextStepWhyLabel({ ...base, lastInboundAt: new Date("2026-12-10T10:00:00Z"), lastOutboundAt: new Date("2026-12-05T10:00:00Z"), run: { status: "completed", followUpsSent: 2, followUpsLastSentAt: null } }))
      .toBe("They replied on 10 Dec · nobody answered");
  });
  test("we wrote last, nothing followed", () => {
    expect(nextStepWhyLabel({ ...base, lastOutboundAt: new Date("2026-12-12T10:00:00Z") })).toBe("No follow-ups for this stage · we wrote on 12 Dec");
  });
  test("out of office, with and without a return day", () => {
    const ooo = { ...base, stageName: "Out of Office", lastInboundAt: new Date("2026-12-10T10:00:00Z"), lastOutboundAt: new Date("2026-12-05T10:00:00Z"), outOfOffice: true };
    expect(nextStepWhyLabel({ ...ooo, namedDateAt: new Date("2027-01-05T00:00:00Z") })).toBe("Out of office · back on 5 Jan");
    expect(nextStepWhyLabel(ooo)).toBe("Out of office since 10 Dec");
  });
  test("otherwise the days in the stage", () => {
    expect(nextStepWhyLabel(base)).toBe("Nothing for 16 days in Interested");
  });
});
