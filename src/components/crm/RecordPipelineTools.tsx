"use client";

import { useMemo, useState } from "react";
import { RiAddLine, RiArrowDownSLine, RiArrowRightLine, RiCalendarLine, RiCheckLine, RiDeleteBinLine, RiPencilLine } from "@remixicon/react";
import * as Button from "@/components/alignui/button";
import * as Dropdown from "@/components/alignui/dropdown";
import * as Popover from "@/components/alignui/popover";
import * as Select from "@/components/alignui/select";
import { Frame, FrameHeader, FramePanel } from "@/components/analytics/kit/Frame";
import { cn } from "@/utils/cn";
import { followUpDueIn, followUpDueOn, toDateInputValue } from "@/lib/crm/followUpDate";
import type { CrmMember, CrmPipelineSummary, CrmRecordTask } from "@/lib/crm/pipelineTypes";
import { fieldClass, primaryButtonClass, secondaryButtonClass } from "./CrmLayout";
import { asList, asObject, crmFetch, errorMessage, formatDate } from "./crm-utils";
import { OwnerAvatar, dueText, isOverdue, memberName, useMembers } from "./PipelineControls";

type Data = Record<string, unknown>;
/** The record page's action runner (CrmRecordClient's `mutate`). */
type RecordAction = (path: string, body?: Data, method?: string, success?: string, onError?: (message: string) => void) => Promise<boolean>;

/** The record's pipeline name, in a quiet chip beside its stage. */
export function PipelineName({ name }: { name: string }) {
  return <span className="inline-flex h-6 max-w-40 items-center truncate rounded-md bg-bg-weak-50 px-2 text-label-xs text-text-sub-600 ring-1 ring-inset ring-stroke-soft-200" title={`Pipeline: ${name}`}>{name}</span>;
}

/** Who owns the record: an organization member, or nobody. PATCH /records/:id/owner. */
export function OwnerPicker({ record, members, onAction }: { record: Data; members: CrmMember[]; onAction: RecordAction }) {
  const owner = record.ownerUserId ? String(record.ownerUserId) : "";
  const known = !owner || members.some((member) => member.userId === owner);
  return <Select.Root size="xsmall" value={owner} onValueChange={(next) => { if (next !== owner) void onAction(`/records/${String(record.id)}/owner`, { ownerUserId: next || null }, "PATCH", next ? `Owner set to ${memberName(members, next)}` : "Owner cleared"); }}>
    <Select.Trigger aria-label="Owner" title="Owner" className="h-6 w-auto min-w-28 max-w-48 text-text-sub-600">
      <span className="flex min-w-0 items-center gap-1.5">
        {owner ? <OwnerAvatar userId={owner} members={members} className="size-4 text-[9px]" /> : null}
        <Select.Value placeholder="Unassigned" />
      </span>
    </Select.Trigger>
    <Select.Content>
      <Select.Item value="">Unassigned</Select.Item>
      {!known && <Select.Item value={owner}>{memberName(members, owner)}</Select.Item>}
      {members.map((member) => <Select.Item key={member.userId} value={member.userId}>{memberName(members, member.userId)}</Select.Item>)}
    </Select.Content>
  </Select.Root>;
}

/**
 * "Move to pipeline": every other pipeline's stages, read when the menu first
 * opens. A pick posts POST /records/:id/pipeline; the server restarts the new
 * stage's tasks and sequence.
 */
export function MovePipelineMenu({ record, currentPipelineId, pipelines, onAction }: { record: Data; currentPipelineId: string | null; pipelines: CrmPipelineSummary[]; onAction: RecordAction }) {
  const others = pipelines.filter((item) => item.id !== currentPipelineId);
  const [stages, setStages] = useState<Map<string, Data[]> | null>(null);
  const [failure, setFailure] = useState("");
  if (!others.length) return null;
  const load = async () => {
    if (stages) return;
    try {
      const entries = await Promise.all(others.map(async (item) => {
        const config = asObject(await crmFetch(`/categories?pipelineId=${encodeURIComponent(item.id)}`));
        const subs = asList<Data>(config.categories).flatMap((category) => asList<Data>(category.subcategories)).filter((sub) => sub.active !== false);
        return [item.id, subs] as const;
      }));
      setStages(new Map(entries));
    } catch (cause) { setFailure(errorMessage(cause)); }
  };
  const move = (item: CrmPipelineSummary, sub: Data) => void onAction(`/records/${String(record.id)}/pipeline`, { subcategoryId: String(sub.id), expectedContextVersion: record.contextVersion }, "POST", `Moved to ${item.name} · ${String(sub.name)}`);
  return <Dropdown.Root onOpenChange={(open) => { if (open) void load(); }}>
    <Dropdown.Trigger asChild>
      <button type="button" title="Move this lead to a stage of another pipeline" className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-label-xs text-text-sub-600 transition hover:bg-bg-weak-50 hover:text-text-strong-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stroke-strong-950">
        <RiArrowRightLine className="size-3.5" aria-hidden="true" />Move to pipeline<RiArrowDownSLine className="size-3.5 opacity-70" aria-hidden="true" />
      </button>
    </Dropdown.Trigger>
    <Dropdown.Content align="start" className="max-h-80 min-w-56 overflow-y-auto">
      {failure ? <p className="px-2 py-1.5 text-paragraph-xs text-error-base">{failure}</p>
        : !stages ? <p className="px-2 py-1.5 text-paragraph-xs text-text-sub-600">Loading stages…</p>
        : others.map((item) => <div key={item.id}>
          <p className="px-2 pb-0.5 pt-1.5 text-subheading-2xs uppercase text-text-soft-400">{item.name}</p>
          {(stages.get(item.id) ?? []).length ? stages.get(item.id)!.map((sub) => <Dropdown.Item key={String(sub.id)} onSelect={() => move(item, sub)}>{String(sub.name)}</Dropdown.Item>)
            : <p className="px-2 py-1 text-paragraph-xs text-text-soft-400">No stages</p>}
        </div>)}
    </Dropdown.Content>
  </Dropdown.Root>;
}

/** A date button that opens a small date field: for a task's due day. */
function DueDate({ task, onChange }: { task: CrmRecordTask; onChange: (due: Date) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const overdue = task.status === "open" && isOverdue(task.dueAt);
  const [value, setValue] = useState(() => toDateInputValue(new Date(task.dueAt)));
  return <Popover.Root open={open} onOpenChange={(next) => { setOpen(next); if (next) setValue(toDateInputValue(new Date(task.dueAt))); }}>
    <Popover.Trigger asChild>
      <button type="button" title={`Due ${formatDate(task.dueAt)} — reschedule`} className={cn("inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-label-xs tabular-nums ring-1 ring-inset transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stroke-strong-950", overdue ? "bg-error-lighter text-error-dark ring-error-light" : "bg-bg-weak-50 text-text-sub-600 ring-stroke-soft-200")}>
        <RiCalendarLine className="size-3.5" aria-hidden="true" />{dueText(task.dueAt)}
      </button>
    </Popover.Trigger>
    <Popover.Content align="end" showArrow={false} sideOffset={6} className="w-64 p-3">
      <label className="block space-y-1">
        <span className="text-label-xs text-text-sub-600">Due on</span>
        <input type="date" value={value} onChange={(event) => setValue(event.target.value)} className={fieldClass} />
      </label>
      <div className="mt-3 flex justify-end gap-2">
        {[{ label: "Tomorrow", days: 1 }, { label: "Next week", days: 7 }].map((preset) => <button key={preset.label} type="button" onClick={() => setValue(toDateInputValue(followUpDueIn(preset.days)))} className="rounded-full bg-bg-weak-50 px-2.5 py-1 text-label-xs text-text-sub-600 ring-1 ring-inset ring-stroke-soft-200 hover:bg-bg-soft-200">{preset.label}</button>)}
        <button type="button" disabled={!followUpDueOn(value)} onClick={async () => { const due = followUpDueOn(value); if (due && await onChange(due)) setOpen(false); }} className={cn(primaryButtonClass, "h-7 px-2.5")}>Save</button>
      </div>
    </Popover.Content>
  </Popover.Root>;
}

function TaskRow({ task, members, onAction }: { task: CrmRecordTask; members: CrmMember[]; onAction: RecordAction }) {
  const done = task.status === "done";
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(task.title);
  const patch = (body: Data, success: string) => onAction(`/tasks/${task.id}`, body, "PATCH", success);
  const saveTitle = async () => {
    const next = title.trim();
    setEditing(false);
    if (next && next !== task.title) await patch({ title: next }, "Task renamed"); else setTitle(task.title);
  };
  return <li className="flex items-center gap-2.5 px-4 py-2.5">
    <button type="button" role="checkbox" aria-checked={done} aria-label={done ? `Reopen ${task.title}` : `Mark ${task.title} done`} onClick={() => void patch({ status: done ? "open" : "done" }, done ? "Task reopened" : "Task done")} className={cn("flex size-4.5 shrink-0 items-center justify-center rounded-md ring-1 ring-inset transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stroke-strong-950", done ? "bg-primary-base text-static-white ring-primary-base" : "bg-bg-white-0 ring-stroke-sub-300 hover:bg-bg-weak-50")}>
      {done && <RiCheckLine className="size-3.5" aria-hidden="true" />}
    </button>
    <div className="min-w-0 flex-1">
      {editing && !done
        ? <input autoFocus value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} onBlur={() => void saveTitle()} onKeyDown={(event) => { if (event.key === "Enter") void saveTitle(); if (event.key === "Escape") { setTitle(task.title); setEditing(false); } }} aria-label="Task title" className={cn(fieldClass, "h-7 py-0")} />
        : <p className={cn("truncate text-paragraph-sm", done ? "text-text-soft-400 line-through" : "text-text-strong-950")} title={task.title}>{task.title}</p>}
      {task.assigneeUserId && <p className="mt-0.5 flex items-center gap-1 text-paragraph-xs text-text-soft-400"><OwnerAvatar userId={task.assigneeUserId} members={members} className="size-4 text-[9px]" />{memberName(members, task.assigneeUserId)}</p>}
    </div>
    {done
      ? <span className="shrink-0 text-paragraph-xs text-text-soft-400" title={task.completedAt ? formatDate(task.completedAt) : undefined}>{task.completedAt ? formatDate(task.completedAt) : "Done"}</span>
      : <>
        <DueDate task={task} onChange={(due) => patch({ dueAt: due.toISOString() }, "Task rescheduled")} />
        <Button.Root variant="neutral" mode="ghost" size="xxsmall" aria-label={`Edit ${task.title}`} title="Edit title" onClick={() => setEditing(true)}><Button.Icon as={RiPencilLine} /></Button.Root>
      </>}
    <Button.Root variant="neutral" mode="ghost" size="xxsmall" aria-label={`Delete ${task.title}`} title="Delete task" onClick={() => void onAction(`/tasks/${task.id}`, {}, "DELETE", "Task deleted")}><Button.Icon as={RiDeleteBinLine} /></Button.Root>
  </li>;
}

/** Open tasks, a way to add one, and the recently done ones folded away. */
export function RecordTasksCard({ recordId, tasks, onAction }: { recordId: string; tasks: CrmRecordTask[]; onAction: RecordAction }) {
  const members = useMembers();
  const open = useMemo(() => tasks.filter((task) => task.status === "open").sort((a, b) => a.dueAt.localeCompare(b.dueAt)), [tasks]);
  const done = useMemo(() => tasks.filter((task) => task.status === "done").sort((a, b) => String(b.completedAt ?? "").localeCompare(String(a.completedAt ?? ""))).slice(0, 5), [tasks]);
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(() => toDateInputValue(followUpDueIn(1)));
  const [showDone, setShowDone] = useState(false);
  const [failure, setFailure] = useState("");
  const [working, setWorking] = useState(false);
  const due = followUpDueOn(date);
  const canAdd = Boolean(title.trim() && due) && !working;
  const add = async () => {
    if (!canAdd || !due) return;
    setWorking(true);
    setFailure("");
    const ok = await onAction(`/records/${recordId}/tasks`, { title: title.trim(), dueAt: due.toISOString() }, "POST", "Task added", setFailure);
    setWorking(false);
    if (ok) { setTitle(""); setAdding(false); }
  };
  return <Frame>
    <FrameHeader
      title="Tasks"
      description={open.length ? `${open.length} open` : "Nothing to do on this lead yet."}
      actions={!adding && <Button.Root variant="neutral" mode="stroke" size="xsmall" onClick={() => setAdding(true)}><Button.Icon as={RiAddLine} />Add task</Button.Root>}
    />
    <FramePanel className="p-0 sm:p-0">
      {open.length > 0 && <ul className="divide-y divide-stroke-soft-200">{open.map((task) => <TaskRow key={task.id} task={task} members={members} onAction={onAction} />)}</ul>}
      {adding && <form className={cn("flex flex-wrap items-center gap-2 px-4 py-3", open.length > 0 && "border-t border-stroke-soft-200")} onSubmit={(event) => { event.preventDefault(); void add(); }}>
        <input autoFocus value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} placeholder="What needs doing?" aria-label="Task title" className={cn(fieldClass, "min-w-40 flex-1")} />
        <input type="date" value={date} onChange={(event) => setDate(event.target.value)} aria-label="Due date" className={cn(fieldClass, "w-40")} />
        <button type="submit" className={primaryButtonClass} disabled={!canAdd}>{working ? "Adding…" : "Add"}</button>
        <button type="button" className={secondaryButtonClass} onClick={() => { setAdding(false); setFailure(""); }}>Cancel</button>
        {failure && <p role="alert" className="w-full text-paragraph-xs text-error-base">{failure}</p>}
      </form>}
      {done.length > 0 && <div className={cn((open.length > 0 || adding) && "border-t border-stroke-soft-200")}>
        <button type="button" aria-expanded={showDone} onClick={() => setShowDone((value) => !value)} className="flex w-full items-center gap-1.5 px-4 py-2 text-label-xs text-text-sub-600 hover:text-text-strong-950">
          <RiArrowDownSLine className={cn("size-4 transition-transform", !showDone && "-rotate-90")} aria-hidden="true" />Recently done ({done.length})
        </button>
        {showDone && <ul className="divide-y divide-stroke-soft-200 border-t border-stroke-soft-200">{done.map((task) => <TaskRow key={task.id} task={task} members={members} onAction={onAction} />)}</ul>}
      </div>}
    </FramePanel>
  </Frame>;
}

