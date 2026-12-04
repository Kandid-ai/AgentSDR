/**
 * The Tasks view's pure rules (client-safe: no database): the list query's
 * parameters, which day-bucket a due time falls in, and how the page groups
 * and filters what the API returned. tasks.ts runs the query; the page draws.
 */
import { isUuid, type ParseResult } from "./taskRules";

export const TASK_LIST_LIMIT = 500;
export const TASK_SEARCH_MAX = 100;

export type TaskAssigneeFilter = { kind: "all" } | { kind: "unassigned" } | { kind: "user"; userId: string };

export type TaskListQuery = {
  assignee: TaskAssigneeFilter;
  status: "open" | "done";
  pipelineId: string | null;
  q: string | null;
  /** Start of "today" and of tomorrow, in the caller's day. */
  dayStart: Date;
  dayEnd: Date;
};

const DAY_MS = 86_400_000;

/** The UTC day containing `now`: the day bounds when the caller sends none. */
export function utcDayBounds(now: Date): { dayStart: Date; dayEnd: Date } {
  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return { dayStart, dayEnd: new Date(dayStart.getTime() + DAY_MS) };
}

/**
 * The caller's day, from the `dayStart` / `dayEnd` they sent (their local
 * midnights). Taken only if they form a day-long window around now (23–25 h,
 * for daylight saving); otherwise the UTC day.
 */
export function resolveDayBounds(dayStart: string | null, dayEnd: string | null, now: Date): { dayStart: Date; dayEnd: Date } {
  if (dayStart && dayEnd) {
    const start = new Date(dayStart);
    const end = new Date(dayEnd);
    const length = end.getTime() - start.getTime();
    if (!Number.isNaN(length) && length >= 23 * 3_600_000 && length <= 25 * 3_600_000
      && start.getTime() <= now.getTime() && now.getTime() < end.getTime()) {
      return { dayStart: start, dayEnd: end };
    }
  }
  return utcDayBounds(now);
}

/** The end of the caller's day, when all that is sent is that (the sidebar badge): within the next 25 h, else the UTC day's end. */
export function resolveDayEnd(dayEnd: string | null, now: Date): Date {
  const end = dayEnd ? new Date(dayEnd) : null;
  if (end && !Number.isNaN(end.getTime()) && end.getTime() > now.getTime() && end.getTime() <= now.getTime() + 25 * 3_600_000) return end;
  return utcDayBounds(now).dayEnd;
}

/**
 * GET /api/crm/tasks parameters. `me` is the signed-in person, `userId` is
 * their id (the caller resolves it). Default assignee is everyone.
 */
export function parseTaskListQuery(params: URLSearchParams, userId: string, now: Date = new Date()): ParseResult<TaskListQuery> {
  const raw = params.get("assignee")?.trim() || "all";
  let assignee: TaskAssigneeFilter;
  if (raw === "all") assignee = { kind: "all" };
  else if (raw === "unassigned") assignee = { kind: "unassigned" };
  else if (raw === "me") assignee = { kind: "user", userId };
  else if (isUuid(raw)) assignee = { kind: "user", userId: raw };
  else return { ok: false, error: "assignee must be me, unassigned, all or a user id" };
  const status = params.get("status")?.trim() || "open";
  if (status !== "open" && status !== "done") return { ok: false, error: "status must be open or done" };
  const pipelineId = params.get("pipelineId")?.trim() || null;
  if (pipelineId && !isUuid(pipelineId)) return { ok: false, error: "pipelineId must be a pipeline id" };
  const q = params.get("q")?.trim().slice(0, TASK_SEARCH_MAX) || null;
  return { ok: true, value: { assignee, status, pipelineId, q, ...resolveDayBounds(params.get("dayStart"), params.get("dayEnd"), now) } };
}

/** `%` and `_` in a search typed by a person are text, not wildcards. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

// --- the page ----------------------------------------------------------------------

export type TaskBucket = "overdue" | "today" | "tomorrow" | "this_week" | "later";
export const TASK_BUCKETS: readonly TaskBucket[] = ["overdue", "today", "tomorrow", "this_week", "later"];
export const TASK_BUCKET_LABELS: Record<TaskBucket, string> = {
  overdue: "Overdue",
  today: "Today",
  tomorrow: "Tomorrow",
  this_week: "This week",
  later: "Later",
};

/** Start of the local day `days` after `now`'s (a DST-safe calendar step). */
export function localDayStart(now: Date, days = 0): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
}

/** Before today = overdue; then today, tomorrow, the next 5 days ("this week"), later. Local time. */
export function taskBucket(dueAt: string | Date, now: Date): TaskBucket {
  const due = new Date(dueAt).getTime();
  if (due < localDayStart(now).getTime()) return "overdue";
  if (due < localDayStart(now, 1).getTime()) return "today";
  if (due < localDayStart(now, 2).getTime()) return "tomorrow";
  if (due < localDayStart(now, 7).getTime()) return "this_week";
  return "later";
}

export function groupTasksByBucket<T extends { dueAt: string }>(tasks: readonly T[], now: Date): Array<{ bucket: TaskBucket; tasks: T[] }> {
  const groups = new Map<TaskBucket, T[]>();
  for (const task of tasks) {
    const bucket = taskBucket(task.dueAt, now);
    groups.set(bucket, [...(groups.get(bucket) ?? []), task]);
  }
  return TASK_BUCKETS.flatMap((bucket) => (groups.has(bucket) ? [{ bucket, tasks: groups.get(bucket)! }] : []));
}

/** Mine if the person has any open task assigned to them, else Everyone. */
export function defaultTaskAssignee(myOpenTasks: number): "me" | "all" {
  return myOpenTasks > 0 ? "me" : "all";
}
