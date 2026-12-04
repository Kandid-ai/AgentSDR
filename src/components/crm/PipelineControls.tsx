"use client";

import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { RiAlarmWarningLine, RiTaskLine } from "@remixicon/react";
import * as Badge from "@/components/alignui/badge";
import { cn } from "@/utils/cn";
import type { CrmMember, CrmPipelineSummary } from "@/lib/crm/pipelineTypes";
import { asList, asObject, crmFetch, relativeDate } from "./crm-utils";

type Data = Record<string, unknown>;

/** Active pipelines, in switcher order (GET /api/crm/pipelines). */
export function usePipelines() {
  const [pipelines, setPipelines] = useState<CrmPipelineSummary[]>([]);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let live = true;
    crmFetch("/pipelines")
      .then((result) => { if (live) setPipelines(asList<CrmPipelineSummary>(result, ["pipelines"]).filter((item) => item.active !== false).sort((a, b) => a.position - b.position)); })
      .catch(() => { /* one pipeline is the old behaviour */ })
      .finally(() => { if (live) setLoaded(true); });
    return () => { live = false; };
  }, []);
  return { pipelines, loaded };
}

/** Organization members, for owner pickers and avatars (GET /api/crm/members). */
export function useMembers() {
  const [members, setMembers] = useState<CrmMember[]>([]);
  useEffect(() => {
    let live = true;
    crmFetch("/members")
      .then((result) => { if (live) setMembers(asList<CrmMember>(result, ["members"])); })
      .catch(() => { /* owners show as initials of nothing */ });
    return () => { live = false; };
  }, []);
  return members;
}

/** The categories with every pipeline's sub-stages together (categories are shared; sub-stages are per pipeline). */
export function mergeCategories(lists: Data[][]): Data[] {
  const byKey = new Map<string, Data>();
  for (const list of lists) {
    for (const category of list) {
      const key = String(category.key);
      const existing = byKey.get(key);
      const subs = asList<Data>(category.subcategories);
      byKey.set(key, existing ? { ...existing, subcategories: [...asList<Data>(existing.subcategories), ...subs] } : { ...category, subcategories: subs });
    }
  }
  return [...byKey.values()];
}

/**
 * Stages per pipeline. `base` is the default pipeline's (what GET /categories
 * returns) and is there first; `byPipeline` and `merged` follow once every
 * pipeline's own list (`?pipelineId=`) has been read.
 */
export function usePipelineCategories(pipelines: CrmPipelineSummary[]) {
  const [base, setBase] = useState<Data[]>([]);
  const [byPipeline, setByPipeline] = useState<ReadonlyMap<string, Data[]>>(new Map());
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    crmFetch("/categories").then((result) => { if (live) setBase(asList<Data>(asObject(result).categories)); }).catch((cause) => { if (live) setError(cause instanceof Error ? cause.message : "Could not load stages"); });
    return () => { live = false; };
  }, []);
  const ids = pipelines.map((item) => item.id).join(",");
  useEffect(() => {
    if (!ids) return;
    let live = true;
    void Promise.all(ids.split(",").map(async (id) => [id, asList<Data>(asObject(await crmFetch(`/categories?pipelineId=${encodeURIComponent(id)}`)).categories)] as const))
      .then((entries) => { if (live) setByPipeline(new Map(entries)); })
      .catch(() => { /* the default pipeline's stages stay */ });
    return () => { live = false; };
  }, [ids]);
  const merged = useMemo(() => byPipeline.size ? mergeCategories([...byPipeline.values()]) : base, [byPipeline, base]);
  return { base, byPipeline, merged, error };
}

/** What a row needs to know beyond its own data; the default is "one pipeline, nobody named". */
export type RowMeta = {
  pipelines: CrmPipelineSummary[];
  members: CrmMember[];
  /** Name the pipeline on each row ("All pipelines" is selected). */
  showPipeline: boolean;
  /** The stages a record in this pipeline can be moved between. */
  categoriesFor: (pipelineId: string | null) => Data[] | null;
};
export const RowMetaContext = createContext<RowMeta>({ pipelines: [], members: [], showPipeline: false, categoriesFor: () => null });
export function useRowMeta() { return useContext(RowMetaContext); }

export function memberName(members: readonly CrmMember[], userId: string | null | undefined): string {
  if (!userId) return "Unassigned";
  const member = members.find((item) => item.userId === userId);
  return member?.name || member?.email || "Teammate";
}

function initialsOf(value: string): string {
  return value.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "?";
}

/** A member as their initials in a small disc. */
export function OwnerAvatar({ userId, members, className }: { userId: string | null | undefined; members: readonly CrmMember[]; className?: string }) {
  if (!userId) return null;
  const name = memberName(members, userId);
  return <span title={`Owner: ${name}`} className={cn("inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-bg-weak-50 text-[10px] leading-none text-text-sub-600 ring-1 ring-inset ring-stroke-soft-200", className)}>
    <span aria-hidden="true">{initialsOf(name)}</span><span className="sr-only">Owner: {name}</span>
  </span>;
}

export function isOverdue(dueAt: unknown, now: number = Date.now()): boolean {
  const time = new Date(String(dueAt ?? "")).getTime();
  return !Number.isNaN(time) && time <= now;
}

/** "in 3d" / "2d overdue" for a task due time. */
export function dueText(dueAt: unknown): string { return relativeDate(dueAt); }

/** One task as a chip: its title and when it is due, red once overdue. */
export function TaskChip({ title, dueAt, count, className }: { title: string; dueAt: string; count?: number; className?: string }) {
  const overdue = isOverdue(dueAt);
  return <Badge.Root variant="lighter" size="medium" color={overdue ? "red" : "gray"} className={cn("max-w-full gap-1 normal-case", className)} title={`${title} · ${dueText(dueAt)}${count && count > 1 ? ` · ${count} open tasks` : ""}`}>
    <Badge.Icon as={overdue ? RiAlarmWarningLine : RiTaskLine} />
    <span className="truncate">{title}</span>
    <span className="shrink-0 tabular-nums opacity-80">{dueText(dueAt)}</span>
  </Badge.Root>;
}

/**
 * The small extras a queue row or card carries: the pipeline's name (when the
 * list spans several), the owner, and the next open task. Renders nothing
 * when there is none of them.
 */
export function RowBadges({ pipelineId, ownerUserId, nextTask, openTaskCount, className }: {
  pipelineId: string | null;
  ownerUserId: string | null;
  nextTask: { title: string; dueAt: string } | null;
  openTaskCount: number;
  className?: string;
}) {
  const meta = useRowMeta();
  const pipelineName = meta.showPipeline && pipelineId ? meta.pipelines.find((item) => item.id === pipelineId)?.name : null;
  if (!pipelineName && !ownerUserId && !nextTask) return null;
  return <div className={cn("flex min-w-0 flex-wrap items-center gap-1.5", className)}>
    {pipelineName && <span className="max-w-full truncate rounded-md bg-bg-weak-50 px-1.5 py-0.5 text-label-xs text-text-sub-600 ring-1 ring-inset ring-stroke-soft-200" title={`Pipeline: ${pipelineName}`}>{pipelineName}</span>}
    <OwnerAvatar userId={ownerUserId} members={meta.members} />
    {nextTask && <TaskChip title={nextTask.title} dueAt={nextTask.dueAt} count={openTaskCount} />}
  </div>;
}

/** The row fields the pipelines work adds (see CrmActionRowPipelineFields), read defensively. */
export function pipelineFieldsOf(action: Data) {
  const record = asObject(action.record);
  const task = asObject(action.nextTask);
  return {
    pipelineId: action.pipelineId ? String(action.pipelineId) : record.pipelineId ? String(record.pipelineId) : null,
    ownerUserId: action.ownerUserId ? String(action.ownerUserId) : record.ownerUserId ? String(record.ownerUserId) : null,
    openTaskCount: Number(action.openTaskCount ?? 0),
    nextTask: task.title && task.dueAt ? { title: String(task.title), dueAt: String(task.dueAt) } : null,
  };
}

/** Select values for the owner filter: "" = everyone. */
export const OWNER_ME = "me";
export const OWNER_UNASSIGNED = "unassigned";
