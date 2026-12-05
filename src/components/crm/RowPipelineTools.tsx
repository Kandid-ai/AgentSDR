"use client";

/**
 * Owner, next step and "Move to pipeline" for a row or card of the CRM lists
 * (Action required, the Funnel). They post through the row's own mutation
 * (`RowMutation`), so the row re-reads itself afterwards like every other
 * inline edit. The record page has its own versions in RecordPipelineTools.
 */

import { useEffect, useMemo, useState } from "react";
import { RiAddLine, RiArrowRightLine, RiCheckLine, RiTaskLine, RiUserLine } from "@remixicon/react";
import * as Dropdown from "@/components/alignui/dropdown";
import * as Modal from "@/components/alignui/modal";
import * as Popover from "@/components/alignui/popover";
import * as Select from "@/components/alignui/select";
import { cn } from "@/utils/cn";
import { followUpDueIn, followUpDueOn, toDateInputValue } from "@/lib/crm/followUpDate";
import { CategoryDot, type RowMutation } from "./ActionRowTools";
import { fieldClass, primaryButtonClass, secondaryButtonClass } from "./CrmLayout";
import { asList, asObject, crmFetch, errorMessage, formatDate } from "./crm-utils";
import { OwnerAvatar, isOverdue, memberFirstName, memberName, shortDueLabel, useRowMeta } from "./PipelineControls";

type Data = Record<string, unknown>;
export type NextTask = { id: string; title: string; dueAt: string };

/** Clicks inside a portaled popover or dialog still bubble to the table row in React: keep them there. */
function Contained({ children }: { children: React.ReactNode }) {
  return <div className="contents" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>{children}</div>;
}

/** `YYYY-MM-DDTHH:mm` in local time, for a datetime-local input. */
function toDateTimeInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${toDateInputValue(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Tomorrow at 10:00, local time: a new next step's default. */
function tomorrowAtTen(): Date {
  const date = followUpDueIn(1);
  date.setHours(10, 0, 0, 0);
  return date;
}

/** The due day as the list shows it, red once it has passed. */
export function NextStepDue({ dueAt, className }: { dueAt: string | null | undefined; className?: string }) {
  if (!dueAt) return <span className={cn("text-paragraph-sm text-text-soft-400", className)}>—</span>;
  const overdue = isOverdue(dueAt);
  return <span className={cn("whitespace-nowrap text-paragraph-sm tabular-nums", overdue ? "text-error-base" : "text-text-sub-600", className)} title={`${overdue ? "Overdue · " : ""}${formatDate(dueAt)}`}>{shortDueLabel(dueAt)}</span>;
}

/**
 * The next open task: its title, which opens Mark done and a date to move it
 * to; with no open task, "+ Add next step" (title and when).
 */
export function NextStepControl({ recordId, nextTask, openTaskCount, busy, onMutate, showDue = false, className }: {
  recordId: string;
  nextTask: NextTask | null;
  openTaskCount: number;
  busy: boolean;
  onMutate: RowMutation;
  /** Put the due day beside the title (cards; the list has its own Due column). */
  showDue?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [when, setWhen] = useState("");
  const [day, setDay] = useState("");
  const [outcome, setOutcome] = useState("");
  const [failure, setFailure] = useState("");
  const [working, setWorking] = useState(false);
  const reset = (next: boolean) => {
    setOpen(next);
    if (!next) return;
    setFailure("");
    setTitle("");
    setOutcome("");
    setWhen(toDateTimeInputValue(tomorrowAtTen()));
    setDay(nextTask ? toDateInputValue(new Date(nextTask.dueAt)) : "");
  };
  const run = async (path: string, body: Data, method: string, success: string) => {
    setWorking(true);
    setFailure("");
    const ok = await onMutate(path, body, method, success, setFailure);
    setWorking(false);
    if (ok) setOpen(false);
  };

  if (!nextTask) {
    const due = when ? new Date(when) : null;
    const canAdd = Boolean(title.trim()) && due !== null && !Number.isNaN(due.getTime()) && !working;
    return <Popover.Root open={open} onOpenChange={reset}>
      <Popover.Trigger asChild>
        <button type="button" disabled={busy} data-row-tools className={cn("inline-flex h-6 max-w-full items-center gap-1 rounded-md px-1 -mx-1 text-label-xs text-text-soft-400 transition hover:bg-bg-weak-50 hover:text-text-sub-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stroke-strong-950", className)}>
          <RiAddLine className="size-3.5 shrink-0" aria-hidden="true" /><span className="truncate">Add next step</span>
        </button>
      </Popover.Trigger>
      <Popover.Content align="start" showArrow={false} sideOffset={6} className="w-72 p-3">
        <Contained>
          <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); if (canAdd && due) void run(`/records/${recordId}/tasks`, { title: title.trim(), dueAt: due.toISOString() }, "POST", "Next step added"); }}>
            <p className="text-label-sm text-text-strong-950">Next step</p>
            <input autoFocus value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} placeholder="What needs doing?" aria-label="Next step" className={fieldClass} />
            <input type="datetime-local" value={when} onChange={(event) => setWhen(event.target.value)} aria-label="Due" className={fieldClass} />
            {failure && <p role="alert" className="text-paragraph-xs text-error-base">{failure}</p>}
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" className={cn(secondaryButtonClass, "h-8")} onClick={() => setOpen(false)}>Cancel</button>
              <button type="submit" className={cn(primaryButtonClass, "h-8")} disabled={!canAdd}>{working ? "Adding…" : "Add"}</button>
            </div>
          </form>
        </Contained>
      </Popover.Content>
    </Popover.Root>;
  }

  const overdue = isOverdue(nextTask.dueAt);
  // A new day keeps the task's time of day.
  const moved = (() => {
    const date = followUpDueOn(day);
    if (!date) return null;
    const old = new Date(nextTask.dueAt);
    date.setHours(old.getHours(), old.getMinutes(), 0, 0);
    return date;
  })();
  const more = openTaskCount > 1 ? ` · ${openTaskCount} open tasks` : "";
  return <Popover.Root open={open} onOpenChange={reset}>
    <Popover.Trigger asChild>
      <button type="button" disabled={busy} data-row-tools title={`${nextTask.title} · due ${formatDate(nextTask.dueAt)}${more}`} className={cn("-mx-1 inline-flex h-6 max-w-full items-center gap-1.5 rounded-md px-1 text-left text-paragraph-sm text-text-strong-950 transition hover:bg-bg-weak-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stroke-strong-950", className)}>
        <RiTaskLine className={cn("size-3.5 shrink-0", overdue ? "text-error-base" : "text-text-soft-400")} aria-hidden="true" />
        <span className="truncate">{nextTask.title}</span>
        {showDue && <NextStepDue dueAt={nextTask.dueAt} className="shrink-0 text-paragraph-xs" />}
        {openTaskCount > 1 && <span className="shrink-0 text-paragraph-xs tabular-nums text-text-soft-400">+{openTaskCount - 1}</span>}
      </button>
    </Popover.Trigger>
    <Popover.Content align="start" showArrow={false} sideOffset={6} className="w-72 p-3">
      <Contained>
        <p className="text-label-sm text-text-strong-950">{nextTask.title}</p>
        <p className={cn("mt-0.5 text-paragraph-xs", overdue ? "text-error-base" : "text-text-sub-600")}>{overdue ? "Overdue · " : "Due "}{formatDate(nextTask.dueAt)}{more}</p>
        {/* Done outside AgentSDR (a call, a demo page): what happened is kept on the lead's history. */}
        <textarea value={outcome} maxLength={2000} rows={3} onChange={(event) => setOutcome(event.target.value)} placeholder="What happened? (optional)" aria-label="What happened (optional)" className={cn(fieldClass, "mt-3 h-auto resize-none py-1.5")} />
        <button type="button" disabled={working || !nextTask.id} onClick={() => void run(`/tasks/${nextTask.id}`, { status: "done", ...(outcome.trim() ? { notes: outcome.trim() } : {}) }, "PATCH", "Next step done")} className={cn(primaryButtonClass, "mt-2 h-8 w-full")}>
          <RiCheckLine className="size-4" aria-hidden="true" />Mark done
        </button>
        <div className="mt-3 border-t border-stroke-soft-200 pt-3">
          <label className="block space-y-1">
            <span className="text-label-xs text-text-sub-600">Move to</span>
            <input type="date" value={day} onChange={(event) => setDay(event.target.value)} className={fieldClass} />
          </label>
          <div className="mt-2 flex justify-end gap-2">
            {[{ label: "Tomorrow", days: 1 }, { label: "Next week", days: 7 }].map((preset) => <button key={preset.label} type="button" onClick={() => setDay(toDateInputValue(followUpDueIn(preset.days)))} className="rounded-full bg-bg-weak-50 px-2.5 py-1 text-label-xs text-text-sub-600 ring-1 ring-inset ring-stroke-soft-200 hover:bg-bg-soft-200">{preset.label}</button>)}
            <button type="button" disabled={working || !moved || !nextTask.id} onClick={() => { if (moved) void run(`/tasks/${nextTask.id}`, { dueAt: moved.toISOString() }, "PATCH", "Next step moved"); }} className={cn(secondaryButtonClass, "h-7 px-2.5")}>Save</button>
          </div>
        </div>
        {failure && <p role="alert" className="mt-2 text-paragraph-xs text-error-base">{failure}</p>}
      </Contained>
    </Popover.Content>
  </Popover.Root>;
}

function ownerSuccess(members: Parameters<typeof memberName>[0], userId: string | null) {
  return userId ? `Owner set to ${memberName(members, userId)}` : "Owner cleared";
}

/** The owner as initials and first name; a click opens the member list. */
export function OwnerControl({ recordId, ownerUserId, busy, onMutate, className }: {
  recordId: string;
  ownerUserId: string | null;
  busy: boolean;
  onMutate: RowMutation;
  className?: string;
}) {
  const { members } = useRowMeta();
  const set = (userId: string | null) => {
    if (userId !== ownerUserId) void onMutate(`/records/${recordId}/owner`, { ownerUserId: userId }, "PATCH", ownerSuccess(members, userId));
  };
  return <Dropdown.Root>
    <Dropdown.Trigger asChild>
      <button type="button" disabled={busy} data-row-tools title={ownerUserId ? `Owner: ${memberName(members, ownerUserId)} — change` : "No owner — assign"} className={cn("-mx-1 inline-flex h-6 max-w-full items-center gap-1.5 rounded-md px-1 text-paragraph-sm transition hover:bg-bg-weak-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stroke-strong-950", ownerUserId ? "text-text-strong-950" : "text-text-soft-400", className)}>
        {ownerUserId ? <OwnerAvatar userId={ownerUserId} members={members} /> : <RiUserLine className="size-3.5 shrink-0" aria-hidden="true" />}
        <span className="truncate">{ownerUserId ? memberFirstName(members, ownerUserId) : "Unassigned"}</span>
      </button>
    </Dropdown.Trigger>
    <Dropdown.Content align="start" className="max-h-80 min-w-52 overflow-y-auto">
      <Dropdown.Item onSelect={() => set(null)}><span className="flex-1">Unassigned</span>{!ownerUserId && <RiCheckLine className="size-4 text-text-sub-600" aria-hidden="true" />}</Dropdown.Item>
      {members.map((member) => <Dropdown.Item key={member.userId} onSelect={() => set(member.userId)}>
        <OwnerAvatar userId={member.userId} members={members} />
        <span className="min-w-0 flex-1 truncate">{memberName(members, member.userId)}</span>
        {member.userId === ownerUserId && <RiCheckLine className="size-4 shrink-0 text-text-sub-600" aria-hidden="true" />}
      </Dropdown.Item>)}
    </Dropdown.Content>
  </Dropdown.Root>;
}

/** "Change owner…" from a row's ⋯ menu: the members as a list to pick from. */
export function ChangeOwnerDialog({ open, onOpenChange, recordId, ownerUserId, name, onMutate }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  recordId: string;
  ownerUserId: string | null;
  name?: string;
  onMutate: RowMutation;
}) {
  const { members } = useRowMeta();
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState("");
  const pick = async (userId: string | null) => {
    if (userId === ownerUserId) { onOpenChange(false); return; }
    setWorking(true);
    setFailure("");
    const ok = await onMutate(`/records/${recordId}/owner`, { ownerUserId: userId }, "PATCH", ownerSuccess(members, userId), setFailure);
    setWorking(false);
    if (ok) onOpenChange(false);
  };
  const options: Array<{ userId: string | null; label: string }> = [{ userId: null, label: "Unassigned" }, ...members.map((member) => ({ userId: member.userId, label: memberName(members, member.userId) }))];
  return <Contained>
    <Modal.Root open={open} onOpenChange={(next) => { if (!working) { onOpenChange(next); setFailure(""); } }}>
      <Modal.Content size="max-w-sm">
        <Modal.Header icon={RiUserLine}>
          <Modal.Title>Owner of {name?.trim() || "this lead"}</Modal.Title>
        </Modal.Header>
        <Modal.Body className="space-y-1">
          <div role="radiogroup" aria-label="Owner" className="max-h-72 space-y-0.5 overflow-y-auto">
            {options.map((option) => {
              const selected = option.userId === ownerUserId;
              return <button key={option.userId ?? "none"} type="button" role="radio" aria-checked={selected} disabled={working} onClick={() => void pick(option.userId)} className={cn("flex h-9 w-full items-center gap-2 rounded-lg px-2 text-left text-paragraph-sm transition hover:bg-bg-weak-50 disabled:opacity-60", selected ? "bg-bg-weak-50 text-text-strong-950" : "text-text-sub-600")}>
                {option.userId ? <OwnerAvatar userId={option.userId} members={members} /> : <RiUserLine className="size-4 text-text-soft-400" aria-hidden="true" />}
                <span className="min-w-0 flex-1 truncate">{option.label}</span>
                {selected && <RiCheckLine className="size-4 shrink-0" aria-hidden="true" />}
              </button>;
            })}
          </div>
          {failure && <p role="alert" className="pt-1 text-paragraph-xs text-error-base">{failure}</p>}
        </Modal.Body>
      </Modal.Content>
    </Modal.Root>
  </Contained>;
}

/**
 * "Move to pipeline…": another pipeline, then one of its active stages. The
 * server restarts the new stage's tasks and sequence. A refusal (the record
 * changed since the list read it) re-reads the row, so trying again works.
 */
export function MovePipelineDialog({ open, onOpenChange, recordId, pipelineId, contextVersion, name, onMutate, onRefresh }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  recordId: string;
  pipelineId: string | null;
  contextVersion: unknown;
  name?: string;
  onMutate: RowMutation;
  onRefresh?: () => void;
}) {
  const meta = useRowMeta();
  const others = useMemo(() => meta.pipelines.filter((item) => item.id !== pipelineId), [meta.pipelines, pipelineId]);
  const [target, setTarget] = useState("");
  const [stageId, setStageId] = useState("");
  const [fetched, setFetched] = useState<ReadonlyMap<string, Data[]>>(new Map());
  const [failure, setFailure] = useState("");
  const [working, setWorking] = useState(false);
  const targetId = target || others[0]?.id || "";
  const known = targetId ? meta.categoriesFor(targetId) ?? fetched.get(targetId) ?? null : null;
  // The board already read every pipeline's stages; a page that did not reads them here.
  useEffect(() => {
    if (!open || !targetId || known) return;
    let live = true;
    crmFetch(`/categories?pipelineId=${encodeURIComponent(targetId)}`)
      .then((result) => { if (live) setFetched((old) => new Map(old).set(targetId, asList<Data>(asObject(result).categories))); })
      .catch((cause) => { if (live) setFailure(errorMessage(cause)); });
    return () => { live = false; };
  }, [open, targetId, known]);
  const stages = useMemo(() => (known ?? []).flatMap((category) => asList<Data>(category.subcategories)
    .filter((sub) => sub.active !== false)
    .map((sub) => ({ id: String(sub.id), name: String(sub.name ?? ""), categoryKey: String(sub.categoryKey ?? category.key ?? "") }))), [known]);
  const pipelineName = others.find((item) => item.id === targetId)?.name ?? "";
  const stage = stages.find((item) => item.id === stageId) ?? null;
  const close = (next: boolean) => {
    if (working) return;
    onOpenChange(next);
    if (!next) { setTarget(""); setStageId(""); setFailure(""); }
  };
  const move = async () => {
    if (!stage || working) return;
    setWorking(true);
    setFailure("");
    const ok = await onMutate(`/records/${recordId}/pipeline`, { subcategoryId: stage.id, expectedContextVersion: Number(contextVersion) }, "POST", `Moved to ${pipelineName} · ${stage.name}`, (message) => {
      setFailure(`${message} The row has been re-read; try again.`);
      onRefresh?.();
    });
    setWorking(false);
    if (ok) close(false);
  };
  return <Contained>
    <Modal.Root open={open} onOpenChange={close}>
      <Modal.Content size="max-w-md">
        <Modal.Header icon={RiArrowRightLine}>
          <Modal.Title>Move {name?.trim() || "this lead"} to another pipeline</Modal.Title>
          <Modal.Description>The lead keeps its history. The new stage&apos;s tasks and follow-ups start.</Modal.Description>
        </Modal.Header>
        <Modal.Body className="space-y-3">
          {!others.length ? <p className="text-paragraph-sm text-text-sub-600">There is no other pipeline to move to.</p> : <>
            <div>
              <p className="mb-1 text-label-xs text-text-sub-600">Pipeline</p>
              <Select.Root size="small" value={targetId} onValueChange={(value) => { setTarget(value); setStageId(""); setFailure(""); }}>
                <Select.Trigger aria-label="Pipeline"><Select.Value /></Select.Trigger>
                <Select.Content>{others.map((item) => <Select.Item key={item.id} value={item.id}>{item.name}</Select.Item>)}</Select.Content>
              </Select.Root>
            </div>
            <div>
              <p className="mb-1 text-label-xs text-text-sub-600">Stage</p>
              {!known ? <p className="text-paragraph-xs text-text-soft-400">{failure ? "" : "Loading stages…"}</p>
                : !stages.length ? <p className="text-paragraph-xs text-text-soft-400">This pipeline has no stages.</p>
                : <div role="radiogroup" aria-label="Stage" className="max-h-64 space-y-0.5 overflow-y-auto">
                  {stages.map((item) => {
                    const selected = item.id === stageId;
                    return <button key={item.id} type="button" role="radio" aria-checked={selected} disabled={working} onClick={() => setStageId(item.id)} className={cn("flex h-8 w-full items-center gap-2 rounded-lg px-2 text-left text-paragraph-sm ring-inset transition hover:bg-bg-weak-50 disabled:opacity-60", selected ? "bg-bg-weak-50 text-text-strong-950 ring-1 ring-stroke-sub-300" : "text-text-sub-600")}>
                      <CategoryDot categoryKey={item.categoryKey} className="size-2" />
                      <span className="min-w-0 flex-1 truncate">{item.name}</span>
                      {selected && <RiCheckLine className="size-4 shrink-0" aria-hidden="true" />}
                    </button>;
                  })}
                </div>}
            </div>
          </>}
          {failure && <p role="alert" className="text-paragraph-xs text-error-base">{failure}</p>}
        </Modal.Body>
        <Modal.Footer>
          <Modal.Close asChild><button type="button" className={secondaryButtonClass} disabled={working}>Cancel</button></Modal.Close>
          <button type="button" className={primaryButtonClass} disabled={working || !stage} onClick={() => void move()}>
            <RiArrowRightLine className="size-4" aria-hidden="true" />{working ? "Moving…" : "Move"}
          </button>
        </Modal.Footer>
      </Modal.Content>
    </Modal.Root>
  </Contained>;
}
