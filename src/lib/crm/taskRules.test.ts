import { describe, expect, test } from "bun:test";
import {
  STAGE_TASK_MAX_DUE_AFTER_MINUTES,
  parseBulkTasks,
  parseCreateStageTask,
  parseCreateTask,
  parseUpdateStageTask,
  parseUpdateTask,
  recordTaskJson,
  sortRecordTasks,
  stageTaskTransition,
  taskDueAt,
} from "./taskRules";

const NOW = new Date("2026-12-04T10:00:00.000Z");
const OWNER = "11111111-1111-4111-8111-111111111111";
const OLD_STAGE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const NEW_STAGE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const definition = (id: string, overrides: Partial<{ title: string; dueAfterMinutes: number; position: number; active: boolean }> = {}) => ({
  id, title: `Task ${id}`, dueAfterMinutes: 60, position: 0, active: true, ...overrides,
});

describe("stageTaskTransition", () => {
  test("cancels the previous stage's tasks, keeps hand-made ones, creates the new stage's", () => {
    const plan = stageTaskTransition({
      openTasks: [
        { id: "t-old", stageTaskId: "d-old", subcategoryId: OLD_STAGE },
        { id: "t-hand", stageTaskId: null, subcategoryId: OLD_STAGE },
      ],
      subcategoryId: NEW_STAGE,
      definitions: [definition("d-2", { position: 1, dueAfterMinutes: 1440 }), definition("d-1", { position: 0, dueAfterMinutes: 0 })],
      ownerUserId: OWNER,
      now: NOW,
    });
    expect(plan.cancelIds).toEqual(["t-old"]);
    expect(plan.create.map((task) => task.stageTaskId)).toEqual(["d-1", "d-2"]);
    expect(plan.create[0]).toMatchObject({ dueAt: NOW, assigneeUserId: OWNER, title: "Task d-1" });
    expect(plan.create[1]!.dueAt.toISOString()).toBe("2026-12-05T10:00:00.000Z");
  });

  test("inactive definitions are skipped, and one already open is not created twice", () => {
    const plan = stageTaskTransition({
      openTasks: [{ id: "t-1", stageTaskId: "d-1", subcategoryId: NEW_STAGE }],
      subcategoryId: NEW_STAGE,
      definitions: [definition("d-1"), definition("d-2", { active: false }), definition("d-3")],
      ownerUserId: null,
      now: NOW,
    });
    expect(plan.cancelIds).toEqual([]);
    expect(plan.create.map((task) => task.stageTaskId)).toEqual(["d-3"]);
    expect(plan.create[0]!.assigneeUserId).toBeNull();
  });

  test("no stage: every stage task is cancelled and nothing created", () => {
    const plan = stageTaskTransition({
      openTasks: [{ id: "t-1", stageTaskId: "d-1", subcategoryId: OLD_STAGE }, { id: "t-2", stageTaskId: null, subcategoryId: null }],
      subcategoryId: null,
      definitions: [definition("d-9")],
      ownerUserId: OWNER,
      now: NOW,
    });
    expect(plan).toEqual({ cancelIds: ["t-1"], create: [] });
  });

  test("a move between pipelines cancels stage tasks from any older stage too", () => {
    const plan = stageTaskTransition({
      openTasks: [
        { id: "t-a", stageTaskId: "d-a", subcategoryId: OLD_STAGE },
        { id: "t-b", stageTaskId: "d-b", subcategoryId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" },
      ],
      subcategoryId: NEW_STAGE,
      definitions: [],
      ownerUserId: OWNER,
      now: NOW,
    });
    expect(plan.cancelIds.sort()).toEqual(["t-a", "t-b"]);
  });

  test("taskDueAt never goes before now", () => {
    expect(taskDueAt(NOW, -5)).toEqual(NOW);
    expect(taskDueAt(NOW, 30).toISOString()).toBe("2026-12-04T10:30:00.000Z");
  });
});

describe("parseCreateTask", () => {
  test("accepts title + dueAt, trims and collapses the title", () => {
    const result = parseCreateTask({ title: "  Call   them ", dueAt: "2026-12-05T09:00:00Z" });
    expect(result).toEqual({ ok: true, value: { title: "Call them", dueAt: new Date("2026-12-05T09:00:00Z"), notes: null } });
  });

  test("assignee omitted stays undefined (the record's owner); null means nobody", () => {
    const omitted = parseCreateTask({ title: "x", dueAt: "2026-12-05T09:00:00Z" });
    expect(omitted.ok && "assigneeUserId" in omitted.value).toBe(false);
    const nobody = parseCreateTask({ title: "x", dueAt: "2026-12-05T09:00:00Z", assigneeUserId: null });
    expect(nobody.ok && nobody.value.assigneeUserId).toBeNull();
  });

  test("refuses missing or bad fields and unknown keys", () => {
    expect(parseCreateTask({ dueAt: "2026-12-05T09:00:00Z" }).ok).toBe(false);
    expect(parseCreateTask({ title: "x", dueAt: "soon" }).ok).toBe(false);
    expect(parseCreateTask({ title: "x".repeat(201), dueAt: "2026-12-05T09:00:00Z" }).ok).toBe(false);
    expect(parseCreateTask({ title: "x", dueAt: "2026-12-05T09:00:00Z", assigneeUserId: "bob" }).ok).toBe(false);
    expect(parseCreateTask({ title: "x", dueAt: "2026-12-05T09:00:00Z", priority: 1 })).toEqual({ ok: false, error: "Unknown field: priority" });
    expect(parseCreateTask(null).ok).toBe(false);
  });
});

describe("parseUpdateTask", () => {
  test("status, title, dueAt, notes, assignee", () => {
    expect(parseUpdateTask({ status: "done" })).toEqual({ ok: true, value: { status: "done" } });
    expect(parseUpdateTask({ notes: "  " })).toEqual({ ok: true, value: { notes: null } });
    expect(parseUpdateTask({ assigneeUserId: OWNER, dueAt: "2026-12-06T00:00:00Z" })).toEqual({
      ok: true,
      value: { assigneeUserId: OWNER, dueAt: new Date("2026-12-06T00:00:00Z") },
    });
  });

  test("cancelled is not a status a person sets; an empty patch is refused", () => {
    expect(parseUpdateTask({ status: "cancelled" }).ok).toBe(false);
    expect(parseUpdateTask({}).ok).toBe(false);
  });
});

describe("stage task definitions", () => {
  test("create needs a title; dueAfterMinutes defaults to 0 and is bounded", () => {
    expect(parseCreateStageTask({ title: "Send onboarding guide" })).toEqual({ ok: true, value: { title: "Send onboarding guide", dueAfterMinutes: 0 } });
    expect(parseCreateStageTask({ title: "x", dueAfterMinutes: -1 }).ok).toBe(false);
    expect(parseCreateStageTask({ title: "x", dueAfterMinutes: 1.5 }).ok).toBe(false);
    expect(parseCreateStageTask({ title: "x", dueAfterMinutes: STAGE_TASK_MAX_DUE_AFTER_MINUTES + 1 }).ok).toBe(false);
    expect(parseCreateStageTask({ title: "" }).ok).toBe(false);
  });

  test("update takes any of title, dueAfterMinutes, position, active", () => {
    expect(parseUpdateStageTask({ active: false, position: 2 })).toEqual({ ok: true, value: { active: false, position: 2 } });
    expect(parseUpdateStageTask({ active: "no" }).ok).toBe(false);
    expect(parseUpdateStageTask({ position: -1 }).ok).toBe(false);
    expect(parseUpdateStageTask({}).ok).toBe(false);
  });
});

describe("shapes", () => {
  test("recordTaskJson gives ISO strings", () => {
    const json = recordTaskJson({
      id: "t", crmRecordId: "r", stageTaskId: null, subcategoryId: null, title: "Call", notes: null, assigneeUserId: null,
      dueAt: NOW, status: "done", completedAt: NOW, completedBy: "Ana", createdAt: NOW,
    });
    expect(json).toMatchObject({ dueAt: NOW.toISOString(), completedAt: NOW.toISOString(), createdAt: NOW.toISOString(), completedBy: "Ana" });
  });

  test("sortRecordTasks: open by due time first, then the rest newest first", () => {
    const at = (iso: string) => new Date(iso);
    const sorted = sortRecordTasks([
      { id: "done-old", status: "done", dueAt: at("2026-12-01T00:00:00Z"), createdAt: at("2026-11-01T00:00:00Z") },
      { id: "open-late", status: "open", dueAt: at("2026-12-09T00:00:00Z"), createdAt: at("2026-12-01T00:00:00Z") },
      { id: "done-new", status: "cancelled", dueAt: at("2026-12-01T00:00:00Z"), createdAt: at("2026-12-02T00:00:00Z") },
      { id: "open-soon", status: "open", dueAt: at("2026-12-05T00:00:00Z"), createdAt: at("2026-12-03T00:00:00Z") },
    ]);
    expect(sorted.map((task) => task.id)).toEqual(["open-soon", "open-late", "done-new", "done-old"]);
  });
});

describe("parseBulkTasks", () => {
  const a = "11111111-1111-4111-8111-111111111111";
  const b = "22222222-2222-4222-8222-222222222222";
  test("assign takes null to unassign and dedupes ids", () => {
    expect(parseBulkTasks({ ids: [a, a, b], action: "assign", assigneeUserId: null })).toEqual({ ok: true, value: { ids: [a, b], update: { assigneeUserId: null } } });
    expect(parseBulkTasks({ ids: [a], action: "assign", assigneeUserId: b })).toEqual({ ok: true, value: { ids: [a], update: { assigneeUserId: b } } });
  });
  test("assign needs an assignee, reschedule a date", () => {
    expect(parseBulkTasks({ ids: [a], action: "assign" }).ok).toBe(false);
    expect(parseBulkTasks({ ids: [a], action: "reschedule" }).ok).toBe(false);
    expect(parseBulkTasks({ ids: [a], action: "reschedule", dueAt: "nope" }).ok).toBe(false);
    const ok = parseBulkTasks({ ids: [a], action: "reschedule", dueAt: "2026-12-07T09:00:00.000Z" });
    expect(ok.ok && ok.value.update.dueAt?.toISOString()).toBe("2026-12-07T09:00:00.000Z");
  });
  test("done and reopen set the status and take nothing else", () => {
    expect(parseBulkTasks({ ids: [a], action: "done" })).toEqual({ ok: true, value: { ids: [a], update: { status: "done" } } });
    expect(parseBulkTasks({ ids: [a], action: "reopen" })).toEqual({ ok: true, value: { ids: [a], update: { status: "open" } } });
    expect(parseBulkTasks({ ids: [a], action: "done", dueAt: "2026-12-07T09:00:00.000Z" }).ok).toBe(false);
  });
  test("rejects empty, oversized, malformed ids and unknown actions or fields", () => {
    expect(parseBulkTasks({ ids: [], action: "done" }).ok).toBe(false);
    expect(parseBulkTasks({ ids: Array.from({ length: 501 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`), action: "done" }).ok).toBe(false);
    expect(parseBulkTasks({ ids: ["x"], action: "done" }).ok).toBe(false);
    expect(parseBulkTasks({ ids: [a], action: "delete" }).ok).toBe(false);
    expect(parseBulkTasks({ ids: [a], action: "done", extra: 1 }).ok).toBe(false);
    expect(parseBulkTasks(null).ok).toBe(false);
  });
});
