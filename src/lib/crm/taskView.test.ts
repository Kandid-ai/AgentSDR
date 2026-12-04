import { describe, expect, test } from "bun:test";
import {
  defaultTaskAssignee,
  escapeLike,
  groupTasksByBucket,
  parseTaskListQuery,
  resolveDayBounds,
  resolveDayEnd,
  taskBucket,
  utcDayBounds,
} from "./taskView";

const USER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
// Local-time dates, so the buckets hold in any time zone.
const now = new Date(2026, 11, 4, 14, 30); // Fri 4 Dec 2026, 14:30

describe("parseTaskListQuery", () => {
  const parse = (query: string) => parseTaskListQuery(new URLSearchParams(query), USER, new Date("2026-12-04T12:00:00Z"));
  test("defaults to everyone's open tasks", () => {
    const parsed = parse("");
    expect(parsed.ok && parsed.value).toMatchObject({ assignee: { kind: "all" }, status: "open", pipelineId: null, q: null });
  });
  test("me, unassigned and a user id", () => {
    expect(parse("assignee=me")).toMatchObject({ ok: true, value: { assignee: { kind: "user", userId: USER } } });
    expect(parse("assignee=unassigned")).toMatchObject({ ok: true, value: { assignee: { kind: "unassigned" } } });
    expect(parse(`assignee=${OTHER}`)).toMatchObject({ ok: true, value: { assignee: { kind: "user", userId: OTHER } } });
    expect(parse("assignee=bob").ok).toBe(false);
  });
  test("status, pipeline and search are checked and trimmed", () => {
    expect(parse("status=done")).toMatchObject({ ok: true, value: { status: "done" } });
    expect(parse("status=cancelled").ok).toBe(false);
    expect(parse("pipelineId=nope").ok).toBe(false);
    expect(parse(`pipelineId=${OTHER}&q=%20app%20`)).toMatchObject({ ok: true, value: { pipelineId: OTHER, q: "app" } });
    const long = parse(`q=${"x".repeat(300)}`);
    expect(long.ok && long.value.q?.length).toBe(100);
  });
});

describe("day bounds", () => {
  test("the caller's day is used when it surrounds now", () => {
    const at = new Date("2026-12-04T12:00:00Z");
    const bounds = resolveDayBounds("2026-12-03T18:30:00Z", "2026-12-04T18:30:00Z", at);
    expect(bounds.dayStart.toISOString()).toBe("2026-12-03T18:30:00.000Z");
  });
  test("nonsense falls back to the UTC day", () => {
    const at = new Date("2026-12-04T12:00:00Z");
    const utc = utcDayBounds(at);
    expect(utc.dayStart.toISOString()).toBe("2026-12-04T00:00:00.000Z");
    expect(resolveDayBounds("2026-12-04T00:00:00Z", "2026-12-09T00:00:00Z", at)).toEqual(utc);
    expect(resolveDayBounds("2026-12-01T00:00:00Z", "2026-12-02T00:00:00Z", at)).toEqual(utc);
    expect(resolveDayBounds("x", "y", at)).toEqual(utc);
    expect(resolveDayBounds(null, null, at)).toEqual(utc);
  });
});

test("a lone dayEnd must fall within the next 25 hours", () => {
  const at = new Date("2026-12-04T12:00:00Z");
  expect(resolveDayEnd("2026-12-04T18:30:00Z", at).toISOString()).toBe("2026-12-04T18:30:00.000Z");
  expect(resolveDayEnd("2026-12-09T00:00:00Z", at).toISOString()).toBe("2026-12-05T00:00:00.000Z");
  expect(resolveDayEnd("2026-12-03T00:00:00Z", at).toISOString()).toBe("2026-12-05T00:00:00.000Z");
  expect(resolveDayEnd(null, at).toISOString()).toBe("2026-12-05T00:00:00.000Z");
});

describe("buckets", () => {
  test("by local day", () => {
    expect(taskBucket(new Date(2026, 11, 3, 23, 59), now)).toBe("overdue");
    expect(taskBucket(new Date(2026, 11, 4, 9, 0), now)).toBe("today");
    expect(taskBucket(new Date(2026, 11, 5, 9, 0), now)).toBe("tomorrow");
    expect(taskBucket(new Date(2026, 11, 8, 9, 0), now)).toBe("this_week");
    expect(taskBucket(new Date(2026, 11, 11, 9, 0), now)).toBe("later");
  });
  test("grouping keeps bucket order and drops empty ones", () => {
    const tasks = [
      { id: "a", dueAt: new Date(2026, 11, 9, 9).toISOString() },
      { id: "b", dueAt: new Date(2026, 11, 1, 9).toISOString() },
      { id: "c", dueAt: new Date(2026, 11, 9, 10).toISOString() },
    ];
    const groups = groupTasksByBucket(tasks, now);
    expect(groups.map((g) => g.bucket)).toEqual(["overdue", "this_week"]);
    expect(groups[1]!.tasks.map((t) => t.id)).toEqual(["a", "c"]);
  });
});

test("search wildcards are escaped", () => {
  expect(escapeLike("100%_a\\b")).toBe("100\\%\\_a\\\\b");
});

test("default filter is Mine only with open tasks of one's own", () => {
  expect(defaultTaskAssignee(3)).toBe("me");
  expect(defaultTaskAssignee(0)).toBe("all");
});
