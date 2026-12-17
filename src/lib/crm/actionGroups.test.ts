import { describe, expect, test } from "bun:test";
import { PgDialect } from "drizzle-orm/pg-core";
import { crmActionableSql, crmActionGroupSql } from "./actionGroups.server";
import { CRM_ACTION_GROUP_LABELS, CRM_ACTION_GROUPS } from "./actionGroups";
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

  test("a human-run pipeline's record with nothing next is in the queue", () => {
    const { sql } = new PgDialect().sqlToQuery(crmActionableSql(crmRecords));
    expect(sql).toContain("human_pipeline.ai_moves_stages = false");
    expect(sql).toContain('"crm_records"."pipeline_id" in (select human_pipeline.id');
    expect(sql).toContain("open_task.status = 'open'");
    expect(sql).toContain('"crm_records"."next_action_at" is null');
  });
});

describe("no reply after our message", () => {
  test("an AI-run record we wrote to last, quiet for its stage's days with nothing scheduled, is in the queue as next_step", () => {
    const { sql } = new PgDialect().sqlToQuery(crmActionableSql(crmRecords));
    expect(sql).toContain("ai_pipeline.ai_moves_stages = true");
    expect(sql).toContain("quiet.last_outbound_at > coalesce(quiet.last_inbound_at, '-infinity'::timestamptz)");
    expect(sql).toContain("quiet_stage.quiet_after_days is not null");
    expect(sql).toContain("quiet.last_outbound_at <= now() - make_interval(days => quiet_stage.quiet_after_days)");
    expect(sql).toContain("quiet.next_action_at is null");
    expect(sql).toContain("quiet_call.started_at > now() - make_interval(days => quiet_stage.quiet_after_days)");
    expect(sql).toContain("quiet_run.status = 'active'");
    expect(sql).toContain("ooo.key = 'out_of_office'");
    expect(sql).toContain("quiet_policy.do_not_contact");
    expect(sql).toContain("dnc_stage.key = 'do_not_contact'");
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
