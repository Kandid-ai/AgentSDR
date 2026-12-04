"use client";
/* eslint-disable react-hooks/set-state-in-effect */

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  RiCalendarEventLine,
  RiCheckboxBlankCircleLine,
  RiCheckboxCircleFill,
  RiCheckboxCircleLine,
  RiCloseLine,
  RiSearchLine,
  RiTaskLine,
  RiUserLine,
} from "@remixicon/react";
import * as Button from "@/components/alignui/button";
import * as Checkbox from "@/components/alignui/checkbox";
import * as Dropdown from "@/components/alignui/dropdown";
import * as Input from "@/components/alignui/input";
import * as Popover from "@/components/alignui/popover";
import * as Select from "@/components/alignui/select";
import { Frame, FramePanel } from "@/components/analytics/kit/Frame";
import { EmptyState } from "@/components/page/EmptyState";
import { PageHeader } from "@/components/page/PageHeader";
import { PageTabs, type PageTab } from "@/components/page/PageTabs";
import { useSession } from "@/lib/auth/client";
import { followUpDueIn, followUpDueOn, toDateInputValue } from "@/lib/crm/followUpDate";
import type { CrmBulkTasksRequest, CrmBulkTasksResponse, CrmTaskCounts, CrmTaskListItem, CrmTasksResponse } from "@/lib/crm/pipelineTypes";
import { defaultTaskAssignee, groupTasksByBucket, localDayStart, TASK_BUCKET_LABELS, TASK_LIST_LIMIT } from "@/lib/crm/taskView";
import { cn } from "@/utils/cn";
import { CompactSelect } from "./CrmActionsClient";
import { ErrorState, fieldClass, secondaryButtonClass } from "./CrmLayout";
import { RowsSkeleton } from "./CrmSkeletons";
import { crmFetch, errorMessage, formatDate } from "./crm-utils";
import { isOverdue, memberFirstName, memberName, OwnerAvatar, shortDueLabel, useMembers, usePipelines } from "./PipelineControls";

type Tab = "open" | "done";
/** "me" | "unassigned" | "all" | a member's user id. */
type Scope = string;

const EMPTY_COUNTS: CrmTaskCounts = { overdue: 0, today: 0, upcoming: 0, done7d: 0 };

/** What a task becomes under an action: used to show the change before the server answers. */
type Patch = { status?: "open" | "done"; assigneeUserId?: string | null; dueAt?: string };

function matchesScope(task: CrmTaskListItem, scope: Scope, meId: string | null): boolean {
  if (scope === "all") return true;
  if (scope === "unassigned") return task.assigneeUserId === null;
  return task.assigneeUserId === (scope === "me" ? meId : scope);
}

export function CrmTasksClient() {
  const members = useMembers();
  const { pipelines } = usePipelines();
  const [tab, setTab] = useState<Tab>("open");
  const [scope, setScope] = useState<Scope>("me");
  const [pipelineId, setPipelineId] = useState("");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [tasks, setTasks] = useState<CrmTaskListItem[] | null>(null);
  const [counts, setCounts] = useState<CrmTaskCounts>(EMPTY_COUNTS);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [now, setNow] = useState(() => new Date());
  const meId = useSession().data?.user?.id ?? null;
  const defaulted = useRef(false);
  const requestSeq = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const load = useCallback(async (silent = false) => {
    const seq = ++requestSeq.current;
    if (!silent) setLoading(true);
    try {
      const day = localDayStart(new Date());
      const params = new URLSearchParams({
        assignee: scope,
        status: tab,
        dayStart: day.toISOString(),
        dayEnd: localDayStart(new Date(), 1).toISOString(),
      });
      if (pipelineId) params.set("pipelineId", pipelineId);
      if (query) params.set("q", query);
      const body = await crmFetch<CrmTasksResponse>(`/tasks?${params}`);
      if (seq !== requestSeq.current) return;
      // First look: Mine if the person has any open task, else Everyone.
      if (!defaulted.current) {
        defaulted.current = true;
        const mine = body.counts.overdue + body.counts.today + body.counts.upcoming;
        if (scope === "me" && tab === "open" && !query && !pipelineId && defaultTaskAssignee(mine) === "all") {
          setScope("all");
          return;
        }
      }
      setTasks(body.tasks);
      setCounts(body.counts);
      setNow(new Date());
      setError(null);
      setSelected((old) => new Set(body.tasks.filter((task) => old.has(task.id)).map((task) => task.id)));
    } catch (e) {
      if (seq === requestSeq.current) setError(errorMessage(e));
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, [scope, tab, pipelineId, query]);
  useEffect(() => { void load(); }, [load]);

  const groups = useMemo(() => (tab === "open" ? groupTasksByBucket(tasks ?? [], now) : []), [tasks, tab, now]);
  const filtering = Boolean(query || pipelineId);
  const openTotal = counts.overdue + counts.today + counts.upcoming;
  const tabList: PageTab<Tab>[] = [
    { value: "open", label: "Open", icon: RiTaskLine, count: openTotal },
    { value: "done", label: "Done", icon: RiCheckboxCircleLine, count: counts.done7d },
  ];

  /** Optimistic change for `ids`; the server decides, a refusal puts everything back. */
  const apply = async (ids: string[], patch: Patch, request: CrmBulkTasksRequest | { single: string; body: Record<string, unknown> }, success?: string) => {
    if (!tasks) return;
    const snapshot = { tasks, counts };
    const idSet = new Set(ids);
    setNotice(null);
    setBusy((old) => new Set([...old, ...ids]));
    setTasks(tasks.flatMap((task) => {
      if (!idSet.has(task.id)) return [task];
      const next: CrmTaskListItem = {
        ...task,
        ...(patch.status ? { status: patch.status } : {}),
        ...(patch.assigneeUserId !== undefined ? { assigneeUserId: patch.assigneeUserId } : {}),
        ...(patch.dueAt ? { dueAt: patch.dueAt } : {}),
      };
      // A task that no longer belongs on this tab or this person's list leaves it.
      if (patch.status && patch.status !== (tab === "open" ? "open" : "done")) return [];
      if (!matchesScope(next, scope, meId)) return [];
      return [next];
    }).sort((a, b) => (tab === "open" ? new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime() : 0)));
    setSelected((old) => new Set([...old].filter((id) => !idSet.has(id))));
    try {
      if ("single" in request) {
        await crmFetch(`/tasks/${request.single}`, { method: "PATCH", body: JSON.stringify(request.body) });
      } else {
        const result = await crmFetch<CrmBulkTasksResponse>("/tasks/bulk", { method: "POST", body: JSON.stringify(request) });
        if (result.failed.length) {
          setError(`${result.failed.length} of ${ids.length} tasks could not be changed: ${result.failed[0]!.error}`);
          void load(true);
          return;
        }
      }
      if (success) setNotice(success);
      void load(true);
    } catch (e) {
      setTasks(snapshot.tasks);
      setCounts(snapshot.counts);
      setError(errorMessage(e));
    } finally {
      setBusy((old) => new Set([...old].filter((id) => !idSet.has(id))));
    }
  };

  const setDone = (task: CrmTaskListItem, done: boolean) => void apply([task.id], { status: done ? "done" : "open" }, { single: task.id, body: { status: done ? "done" : "open" } }, done ? "Task done." : "Task reopened.");
  const setAssignee = (task: CrmTaskListItem, userId: string | null) => {
    if (userId !== task.assigneeUserId) void apply([task.id], { assigneeUserId: userId }, { single: task.id, body: { assigneeUserId: userId } });
  };
  const setDue = (task: CrmTaskListItem, due: Date) => void apply([task.id], { dueAt: due.toISOString() }, { single: task.id, body: { dueAt: due.toISOString() } }, "Task moved.");

  const ids = [...selected];
  const bulkAssign = (userId: string | null) => void apply(ids, { assigneeUserId: userId }, { ids, action: "assign", assigneeUserId: userId }, userId ? `${ids.length} assigned to ${memberName(members, userId)}.` : `${ids.length} unassigned.`);
  const bulkMove = (due: Date) => void apply(ids, { dueAt: due.toISOString() }, { ids, action: "reschedule", dueAt: due.toISOString() }, `${ids.length} moved to ${formatDate(due.toISOString())}.`);
  const bulkDone = () => void apply(ids, { status: tab === "open" ? "done" : "open" }, { ids, action: tab === "open" ? "done" : "reopen" }, tab === "open" ? `${ids.length} marked done.` : `${ids.length} reopened.`);

  const toggle = (id: string) => setSelected((old) => { const next = new Set(old); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const toggleMany = (list: CrmTaskListItem[], on: boolean) => setSelected((old) => { const next = new Set(old); for (const task of list) { if (on) next.add(task.id); else next.delete(task.id); } return next; });

  const segment = (value: Scope, label: string) => (
    <Button.Root key={value} variant={scope === value ? "primary" : "neutral"} mode={scope === value ? "lighter" : "stroke"} size="xsmall" aria-pressed={scope === value} onClick={() => setScope(value)}>{label}</Button.Root>
  );
  const memberScope = scope !== "me" && scope !== "all" && scope !== "unassigned" ? scope : "";
  const clearFilters = () => { setSearch(""); setPipelineId(""); };

  return (
    <div className="space-y-5">
      <PageHeader title="Tasks" description="Your to-dos on leads, by when they're due." />
      <PageTabs tabs={tabList} value={tab} onChange={(next) => { setTab(next); setSelected(new Set()); }} label="Tasks" />

      {notice && (
        <div role="status" className="flex items-center gap-2 rounded-xl bg-success-lighter px-4 py-2.5 text-paragraph-sm text-success-dark ring-1 ring-inset ring-success-light">
          <span className="min-w-0 flex-1">{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-label-xs opacity-70 hover:opacity-100">Dismiss</button>
        </div>
      )}

      <Frame>
        <header className="flex flex-wrap items-center gap-2 px-4 pb-3 pt-3">
          <div className="flex items-center gap-1.5" role="group" aria-label="Whose tasks">
            {segment("me", "Mine")}{segment("unassigned", "Unassigned")}{segment("all", "Everyone")}
          </div>
          {members.length > 1 && (
            <CompactSelect label="Teammate" placeholder="Teammate" value={memberScope} onChange={(value) => setScope(value || "all")}>
              <Select.Item value="">Anyone</Select.Item>
              {members.map((member) => <Select.Item key={member.userId} value={member.userId}>{memberName(members, member.userId)}</Select.Item>)}
            </CompactSelect>
          )}
          {pipelines.length > 1 && (
            <CompactSelect label="Pipeline" placeholder="All pipelines" value={pipelineId} onChange={setPipelineId}>
              <Select.Item value="">All pipelines</Select.Item>
              {pipelines.map((pipeline) => <Select.Item key={pipeline.id} value={pipeline.id}>{pipeline.name}</Select.Item>)}
            </CompactSelect>
          )}
          <Input.Root size="small" className="w-full sm:ml-auto sm:w-60">
            <Input.Wrapper>
              <Input.Icon as={RiSearchLine} />
              <Input.Input type="search" aria-label="Search tasks" placeholder="Search task, lead or company…" value={search} onChange={(e) => setSearch(e.target.value)} />
            </Input.Wrapper>
          </Input.Root>
          {filtering && <Button.Root variant="neutral" mode="ghost" size="xsmall" onClick={clearFilters}><Button.Icon as={RiCloseLine} />Clear</Button.Root>}
        </header>

        {selected.size > 0 && (
          <div role="toolbar" aria-label="Bulk actions" className="mx-4 mb-3 flex flex-wrap items-center gap-2 rounded-xl bg-bg-weak-50 px-3 py-2 ring-1 ring-inset ring-stroke-soft-200">
            <span className="mr-1 text-label-sm text-text-strong-950">{selected.size} selected</span>
            <AssigneeMenu members={members} current={undefined} onPick={bulkAssign} includeUnassigned>
              <button type="button" className={cn(secondaryButtonClass, "h-8")}><RiUserLine className="size-4" aria-hidden="true" />Assign to…</button>
            </AssigneeMenu>
            <DatePopover label="Move to date" onPick={bulkMove}>
              <button type="button" className={cn(secondaryButtonClass, "h-8")}><RiCalendarEventLine className="size-4" aria-hidden="true" />Move to date…</button>
            </DatePopover>
            <button type="button" onClick={bulkDone} className={cn(secondaryButtonClass, "h-8")}><RiCheckboxCircleLine className="size-4" aria-hidden="true" />{tab === "open" ? "Mark done" : "Reopen"}</button>
            <Button.Root variant="neutral" mode="ghost" size="xsmall" onClick={() => setSelected(new Set())}>Clear</Button.Root>
          </div>
        )}

        <FramePanel className={cn("p-0 sm:p-0 transition-opacity", loading && tasks && "opacity-60")} aria-busy={loading || undefined}>
          {error && !tasks ? (
            <div className="p-4"><ErrorState message={error} onRetry={() => void load()} /></div>
          ) : !tasks ? (
            <RowsSkeleton rows={6} />
          ) : (
            <>
              {error && <div className="p-4 pb-0"><ErrorState message={error} onRetry={() => { setError(null); void load(); }} /></div>}
              {!tasks.length ? (
                <TasksEmpty tab={tab} scope={scope} filtering={filtering} onClear={clearFilters} />
              ) : tab === "open" ? (
                <div className="divide-y divide-stroke-soft-200">
                  {groups.map((group) => {
                    const allOn = group.tasks.every((task) => selected.has(task.id));
                    return (
                      <section key={group.bucket} aria-label={TASK_BUCKET_LABELS[group.bucket]}>
                        <h3 className="flex items-center gap-3 bg-bg-weak-50 px-4 py-1.5 text-label-xs text-text-sub-600">
                          <Checkbox.Root checked={allOn} onCheckedChange={(on) => toggleMany(group.tasks, on === true)} aria-label={`Select all ${TASK_BUCKET_LABELS[group.bucket].toLowerCase()}`} />
                          <span className={cn(group.bucket === "overdue" && "text-error-base")}>{TASK_BUCKET_LABELS[group.bucket]}</span>
                          <span className="tabular-nums text-text-soft-400">{group.tasks.length}</span>
                        </h3>
                        <ul className="divide-y divide-stroke-soft-200">
                          {group.tasks.map((task) => <TaskRow key={task.id} task={task} members={members} showPipeline={pipelines.length > 1} selected={selected.has(task.id)} busy={busy.has(task.id)} onSelect={() => toggle(task.id)} onDone={setDone} onAssign={setAssignee} onDue={setDue} />)}
                        </ul>
                      </section>
                    );
                  })}
                  {tasks.length >= TASK_LIST_LIMIT && <p className="px-4 py-2 text-paragraph-xs text-text-sub-600">Showing the first {TASK_LIST_LIMIT} by due date. Narrow the filters to see the rest.</p>}
                </div>
              ) : (
                <ul className="divide-y divide-stroke-soft-200">
                  {tasks.map((task) => <TaskRow key={task.id} task={task} members={members} showPipeline={pipelines.length > 1} selected={selected.has(task.id)} busy={busy.has(task.id)} onSelect={() => toggle(task.id)} onDone={setDone} onAssign={setAssignee} onDue={setDue} />)}
                </ul>
              )}
            </>
          )}
        </FramePanel>
      </Frame>
    </div>
  );
}

function TasksEmpty({ tab, scope, filtering, onClear }: { tab: Tab; scope: Scope; filtering: boolean; onClear: () => void }) {
  if (filtering) return <EmptyState compact icon={RiSearchLine} title="No tasks match" description="Try another search, or clear the filters." action={<Button.Root variant="neutral" mode="stroke" size="xsmall" onClick={onClear}>Clear filters</Button.Root>} />;
  if (tab === "done") return <EmptyState compact icon={RiCheckboxCircleLine} title="Nothing finished in the last 7 days" description="Tasks you mark done show up here for a week." />;
  if (scope === "unassigned") return <EmptyState compact icon={RiCheckboxCircleLine} title="Every task has an owner" description="New tasks without one will wait here." />;
  return <EmptyState compact icon={RiCheckboxCircleLine} title="Nothing due — enjoy it" description="Stage tasks and next steps on your leads show up here when they're due." />;
}

function TaskRow({ task, members, showPipeline, selected, busy, onSelect, onDone, onAssign, onDue }: {
  task: CrmTaskListItem;
  members: ReturnType<typeof useMembers>;
  showPipeline: boolean;
  selected: boolean;
  busy: boolean;
  onSelect: () => void;
  onDone: (task: CrmTaskListItem, done: boolean) => void;
  onAssign: (task: CrmTaskListItem, userId: string | null) => void;
  onDue: (task: CrmTaskListItem, due: Date) => void;
}) {
  const done = task.status === "done";
  const overdue = !done && isOverdue(task.dueAt);
  const href = `/crm/records/${task.record.id}`;
  const context = [task.record.stageName, showPipeline ? task.record.pipelineName : null].filter(Boolean).join(" · ");
  const keepTime = (day: string) => {
    const date = followUpDueOn(day);
    if (!date) return null;
    const old = new Date(task.dueAt);
    date.setHours(old.getHours(), old.getMinutes(), 0, 0);
    return date;
  };
  return (
    <li className={cn("flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-4", selected && "bg-bg-weak-50", busy && "pointer-events-none opacity-60")} aria-busy={busy || undefined}>
      <div className="flex min-w-0 flex-1 items-start gap-3 sm:items-center">
        <Checkbox.Root checked={selected} onCheckedChange={onSelect} aria-label={`Select ${task.title}`} className="mt-0.5 sm:mt-0" />
        <button type="button" onClick={() => onDone(task, !done)} aria-label={done ? "Reopen task" : "Mark done"} title={done ? "Reopen" : "Mark done"} className="group mt-px shrink-0 text-text-soft-400 hover:text-success-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stroke-strong-950 sm:mt-0">
          {done ? <RiCheckboxCircleFill className="size-5 text-success-base" aria-hidden="true" /> : <RiCheckboxBlankCircleLine className="size-5" aria-hidden="true" />}
        </button>
        <div className="min-w-0 flex-1">
          <p className={cn("truncate text-label-sm text-text-strong-950", done && "text-text-sub-600 line-through")} title={task.notes ? `${task.title}\n\n${task.notes}` : task.title}>{task.title}</p>
          <p className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1.5 text-paragraph-xs text-text-sub-600">
            <Link href={href} className="truncate text-text-strong-950 hover:text-primary-base">{task.record.name}</Link>
            {task.record.company && <><span aria-hidden="true">·</span><span className="truncate">{task.record.company}</span></>}
            {context && <><span aria-hidden="true" className="text-text-disabled-300">|</span><span className="truncate text-text-soft-400">{context}</span></>}
          </p>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-3 pl-8 sm:justify-end sm:pl-0">
        {done ? (
          <span className="whitespace-nowrap text-paragraph-sm text-text-sub-600" title={task.completedAt ? `Done ${formatDate(task.completedAt)}` : undefined}>{task.completedAt ? `Done ${shortDueLabel(task.completedAt)}` : "Done"}</span>
        ) : (
          <DatePopover label="Move to" initial={toDateInputValue(new Date(task.dueAt))} resolve={keepTime} onPick={(due) => onDue(task, due)}>
            <button type="button" title={`${overdue ? "Overdue · " : "Due "}${formatDate(task.dueAt)} — move`} className={cn("-mx-1 h-6 whitespace-nowrap rounded-md px-1 text-paragraph-sm tabular-nums hover:bg-bg-weak-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stroke-strong-950", overdue ? "text-error-base" : "text-text-sub-600")}>{shortDueLabel(task.dueAt)}</button>
          </DatePopover>
        )}
        <AssigneeMenu members={members} current={task.assigneeUserId} onPick={(userId) => onAssign(task, userId)} includeUnassigned>
          <button type="button" title={task.assigneeUserId ? `Assigned to ${memberName(members, task.assigneeUserId)} — change` : "Unassigned — assign"} className={cn("-mx-1 inline-flex h-6 min-w-24 items-center gap-1.5 rounded-md px-1 text-paragraph-sm hover:bg-bg-weak-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stroke-strong-950", task.assigneeUserId ? "text-text-strong-950" : "text-text-soft-400")}>
            {task.assigneeUserId ? <OwnerAvatar userId={task.assigneeUserId} members={members} /> : <RiUserLine className="size-3.5 shrink-0" aria-hidden="true" />}
            <span className="truncate">{task.assigneeUserId ? memberFirstName(members, task.assigneeUserId) : "Unassigned"}</span>
          </button>
        </AssigneeMenu>
      </div>
    </li>
  );
}

/** A member list under any trigger: Unassigned, then each teammate. */
function AssigneeMenu({ members, current, onPick, includeUnassigned, children }: {
  members: ReturnType<typeof useMembers>;
  current: string | null | undefined;
  onPick: (userId: string | null) => void;
  includeUnassigned?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Dropdown.Root>
      <Dropdown.Trigger asChild>{children}</Dropdown.Trigger>
      <Dropdown.Content align="start" className="max-h-80 min-w-52 overflow-y-auto">
        {includeUnassigned && <Dropdown.Item onSelect={() => onPick(null)}><span className="flex-1">Unassigned</span></Dropdown.Item>}
        {members.map((member) => (
          <Dropdown.Item key={member.userId} onSelect={() => onPick(member.userId)}>
            <OwnerAvatar userId={member.userId} members={members} />
            <span className="min-w-0 flex-1 truncate">{memberName(members, member.userId)}</span>
            {current === member.userId && <span className="text-paragraph-xs text-text-soft-400">current</span>}
          </Dropdown.Item>
        ))}
      </Dropdown.Content>
    </Dropdown.Root>
  );
}

/**
 * A date to move to, as the lead's own next-step popover offers it: a day and
 * Tomorrow / Next week. `resolve` turns the day into the moment (a task keeps
 * its time of day; by default 9:00).
 */
function DatePopover({ label, initial, resolve = followUpDueOn, onPick, children }: {
  label: string;
  initial?: string;
  resolve?: (day: string) => Date | null;
  onPick: (due: Date) => void;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState(initial ?? "");
  const picked = resolve(day);
  const choose = (due: Date | null) => { if (due) { onPick(due); setOpen(false); } };
  return (
    <Popover.Root open={open} onOpenChange={(next) => { setOpen(next); if (next) setDay(initial ?? ""); }}>
      <Popover.Trigger asChild>{children}</Popover.Trigger>
      <Popover.Content align="end" showArrow={false} sideOffset={6} className="w-64 p-3">
        <label className="block space-y-1">
          <span className="text-label-xs text-text-sub-600">{label}</span>
          <input type="date" value={day} onChange={(event) => setDay(event.target.value)} className={fieldClass} />
        </label>
        <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
          {[{ name: "Tomorrow", days: 1 }, { name: "Next week", days: 7 }].map((preset) => (
            <button key={preset.name} type="button" onClick={() => choose(resolve(toDateInputValue(followUpDueIn(preset.days))))} className="rounded-full bg-bg-weak-50 px-2.5 py-1 text-label-xs text-text-sub-600 ring-1 ring-inset ring-stroke-soft-200 hover:bg-bg-soft-200">{preset.name}</button>
          ))}
          <button type="button" disabled={!picked} onClick={() => choose(picked)} className={cn(secondaryButtonClass, "h-7 px-2.5")}>Save</button>
        </div>
      </Popover.Content>
    </Popover.Root>
  );
}
