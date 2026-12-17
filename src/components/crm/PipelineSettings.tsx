"use client";
/* eslint-disable react-hooks/set-state-in-effect */

import { useCallback, useEffect, useState } from "react";
import { RiAddLine, RiArrowLeftLine, RiArrowRightLine, RiDeleteBinLine, RiPencilLine, RiRouteLine } from "@remixicon/react";
import * as Button from "@/components/alignui/button";
import * as Input from "@/components/alignui/input";
import * as Modal from "@/components/alignui/modal";
import * as Select from "@/components/alignui/select";
import * as Switch from "@/components/alignui/switch";
import { Frame, FramePanel } from "@/components/analytics/kit/Frame";
import { Callout, FieldRow } from "@/components/settings/SettingsKit";
import { useDialogs } from "@/components/DialogProvider";
import { cn } from "@/utils/cn";
import type { CrmMember, CrmPipelineSummary, CrmStageTask, CrmUpdatePipelineRequest } from "@/lib/crm/pipelineTypes";
import { asList, asObject, crmFetch, errorMessage } from "./crm-utils";
import { memberName } from "./PipelineControls";
import { parseStaleAfterDays, STALE_AFTER_DAYS_MAX } from "@/lib/crm/dealFields";

type Data = Record<string, unknown>;

const NO_OWNER = "";

/**
 * The pipeline tabs and the selected pipeline's own settings: its name and
 * place in the switcher, who owns records that enter it by default, and
 * whether the AI moves stages in it.
 */
export function PipelineBar({ pipelines, selectedId, onSelect, members, onChanged, onError }: {
  pipelines: CrmPipelineSummary[];
  selectedId: string;
  onSelect: (id: string) => void;
  members: CrmMember[];
  /** Re-read the pipelines (after any change); `select` opens the given one. */
  onChanged: (select?: string) => Promise<void>;
  onError: (message: string) => void;
}) {
  const dialogs = useDialogs();
  const [busy, setBusy] = useState(false);
  const selected = pipelines.find((item) => item.id === selectedId) ?? null;
  const index = selected ? pipelines.findIndex((item) => item.id === selected.id) : -1;

  const run = async (work: () => Promise<string | void>) => {
    setBusy(true);
    onError("");
    try { const select = await work(); await onChanged(select || undefined); } catch (cause) { onError(errorMessage(cause)); } finally { setBusy(false); }
  };
  const patch = (id: string, body: CrmUpdatePipelineRequest) => crmFetch(`/pipelines/${id}`, { method: "PATCH", body: JSON.stringify(body) });

  const create = async () => {
    const name = await dialogs.prompt({ title: "New pipeline", label: "Name", placeholder: "e.g. Onboarding", confirmLabel: "Create pipeline", description: "It starts empty: add its stages below." });
    if (!name?.trim()) return;
    await run(async () => {
      const result = asObject(await crmFetch("/pipelines", { method: "POST", body: JSON.stringify({ name: name.trim() }) }));
      const pipeline = asObject(result.pipeline);
      return String(pipeline.id ?? result.id ?? "");
    });
  };
  const rename = async () => {
    if (!selected) return;
    const name = await dialogs.prompt({ title: "Rename pipeline", label: "Name", defaultValue: selected.name, confirmLabel: "Rename" });
    if (!name?.trim() || name.trim() === selected.name) return;
    await run(async () => { await patch(selected.id, { name: name.trim() }); });
  };
  // Positions are renumbered to the new order, so ties (every pipeline at 0) cannot make a move a no-op.
  const move = (by: -1 | 1) => {
    if (!selected || index < 0) return;
    const target = index + by;
    if (target < 0 || target >= pipelines.length) return;
    const order = pipelines.map((item) => item.id);
    [order[index], order[target]] = [order[target], order[index]];
    void run(async () => {
      for (const [position, id] of order.entries()) {
        if (pipelines.find((item) => item.id === id)?.position !== position) await patch(id, { position });
      }
    });
  };

  return <Frame>
    <FramePanel className="space-y-4 p-4 sm:p-4">
      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="Pipelines" className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          {pipelines.map((item) => <button key={item.id} type="button" role="tab" aria-selected={item.id === selectedId} onClick={() => onSelect(item.id)} className={cn("inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-label-sm ring-1 ring-inset transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-base", item.id === selectedId ? "bg-bg-soft-200 text-text-strong-950 ring-stroke-sub-300" : "bg-bg-white-0 text-text-sub-600 ring-stroke-soft-200 hover:bg-bg-weak-50")}>
            {item.name}
            <span className="tabular-nums text-text-soft-400">{item.openRecordCount}</span>
          </button>)}
        </div>
        <Button.Root variant="neutral" mode="stroke" size="xsmall" disabled={busy} onClick={() => void create()}><Button.Icon as={RiAddLine} />New pipeline</Button.Root>
      </div>

      {selected && <div className="divide-y divide-stroke-soft-200 border-t border-stroke-soft-200">
        <FieldRow label="Name and order" description="The order here is the order of the pipeline switcher; the first one is where replies land." className="pt-4 sm:pt-4">
          <div className="flex items-center gap-1.5">
            <span className="max-w-48 truncate text-label-sm text-text-strong-950" title={selected.name}>{selected.name}</span>
            <Button.Root variant="neutral" mode="ghost" size="xxsmall" disabled={busy} aria-label="Rename pipeline" title="Rename" onClick={() => void rename()}><Button.Icon as={RiPencilLine} /></Button.Root>
            <Button.Root variant="neutral" mode="ghost" size="xxsmall" disabled={busy || index <= 0} aria-label="Move earlier" title="Move earlier" onClick={() => move(-1)}><Button.Icon as={RiArrowLeftLine} /></Button.Root>
            <Button.Root variant="neutral" mode="ghost" size="xxsmall" disabled={busy || index >= pipelines.length - 1} aria-label="Move later" title="Move later" onClick={() => move(1)}><Button.Icon as={RiArrowRightLine} /></Button.Root>
          </div>
        </FieldRow>
        <FieldRow label="Default owner" description="A lead entering this pipeline is given to this person.">
          <Select.Root size="xsmall" value={selected.defaultOwnerUserId ?? NO_OWNER} disabled={busy} onValueChange={(value) => void run(async () => { await patch(selected.id, { defaultOwnerUserId: value || null }); })}>
            <Select.Trigger aria-label="Default owner" className="w-full sm:w-56"><Select.Value placeholder="Nobody" /></Select.Trigger>
            <Select.Content>
              <Select.Item value={NO_OWNER}>Nobody</Select.Item>
              {members.map((member) => <Select.Item key={member.userId} value={member.userId}>{memberName(members, member.userId)}</Select.Item>)}
            </Select.Content>
          </Select.Root>
        </FieldRow>
        <FieldRow label="AI moves stages" description="Off: the AI still drafts replies here, but a person moves stages.">
          <Switch.Root checked={selected.aiMovesStages} disabled={busy} aria-label="AI moves stages" onCheckedChange={(checked) => void run(async () => { await patch(selected.id, { aiMovesStages: checked }); })} />
        </FieldRow>
      </div>}
    </FramePanel>
  </Frame>;
}

type Unit = "days" | "hours" | "minutes";
const UNIT_MINUTES: Record<Unit, number> = { days: 1440, hours: 60, minutes: 1 };

function splitDue(minutes: number): { amount: number; unit: Unit } {
  if (minutes > 0 && minutes % 1440 === 0) return { amount: minutes / 1440, unit: "days" };
  if (minutes > 0 && minutes % 60 === 0) return { amount: minutes / 60, unit: "hours" };
  if (minutes === 0) return { amount: 0, unit: "days" };
  return { amount: minutes, unit: "minutes" };
}

function DueFields({ amount, unit, onAmount, onUnit, onAmountBlur, disabled }: { amount: string; unit: Unit; onAmount: (value: string) => void; onUnit: (value: Unit) => void; onAmountBlur?: () => void; disabled?: boolean }) {
  return <div className="flex shrink-0 items-center gap-1.5">
    <Input.Root size="xsmall" className="w-16">
      <Input.Wrapper><Input.Input type="number" min={0} step={1} value={amount} disabled={disabled} aria-label="Due after" onChange={(event) => onAmount(event.target.value)} onBlur={onAmountBlur} /></Input.Wrapper>
    </Input.Root>
    <Select.Root size="xsmall" value={unit} disabled={disabled} onValueChange={(value) => onUnit(value as Unit)}>
      <Select.Trigger aria-label="Unit" className="w-24"><Select.Value /></Select.Trigger>
      <Select.Content>
        <Select.Item value="days">days</Select.Item>
        <Select.Item value="hours">hours</Select.Item>
        <Select.Item value="minutes">minutes</Select.Item>
      </Select.Content>
    </Select.Root>
    <span className="hidden text-paragraph-xs text-text-soft-400 sm:inline">after entering</span>
  </div>;
}

function StageTaskRow({ task, onChanged, onError }: { task: CrmStageTask; onChanged: () => Promise<void>; onError: (message: string) => void }) {
  const initial = splitDue(task.dueAfterMinutes);
  const [title, setTitle] = useState(task.title);
  const [amount, setAmount] = useState(String(initial.amount));
  const [unit, setUnit] = useState<Unit>(initial.unit);
  const [busy, setBusy] = useState(false);
  const minutes = Math.round(Number(amount) * UNIT_MINUTES[unit]);
  const validDue = amount.trim() !== "" && Number.isFinite(minutes) && minutes >= 0;
  const save = async (next: { title?: string; dueAfterMinutes?: number }) => {
    setBusy(true);
    onError("");
    try { await crmFetch(`/stage-tasks/${task.id}`, { method: "PATCH", body: JSON.stringify(next) }); await onChanged(); } catch (cause) { onError(errorMessage(cause)); } finally { setBusy(false); }
  };
  const saveDue = (nextAmount: string, nextUnit: Unit) => {
    const value = Math.round(Number(nextAmount) * UNIT_MINUTES[nextUnit]);
    if (nextAmount.trim() !== "" && Number.isFinite(value) && value >= 0 && value !== task.dueAfterMinutes) void save({ dueAfterMinutes: value });
  };
  const remove = async () => {
    setBusy(true);
    onError("");
    try { await crmFetch(`/stage-tasks/${task.id}`, { method: "DELETE" }); await onChanged(); } catch (cause) { onError(errorMessage(cause)); } finally { setBusy(false); }
  };
  return <li className={cn("flex flex-wrap items-center gap-2", busy && "opacity-60")}>
    <Input.Root size="xsmall" className="min-w-40 flex-1" hasError={!title.trim()}>
      <Input.Wrapper><Input.Input value={title} maxLength={200} disabled={busy} aria-label="Task title" onChange={(event) => setTitle(event.target.value)} onBlur={() => { const next = title.trim(); if (!next) setTitle(task.title); else if (next !== task.title) void save({ title: next }); }} /></Input.Wrapper>
    </Input.Root>
    <DueFields amount={amount} unit={unit} disabled={busy} onAmount={setAmount} onAmountBlur={() => saveDue(amount, unit)} onUnit={(value) => { setUnit(value); if (validDue) saveDue(amount, value); }} />
    <Button.Root variant="neutral" mode="ghost" size="xxsmall" disabled={busy} aria-label={`Delete task ${task.title}`} onClick={() => void remove()}><Button.Icon as={RiDeleteBinLine} /></Button.Root>
  </li>;
}

/**
 * One stage's automation: the stage of another pipeline it hands the lead to
 * on arrival, and the tasks it creates for the record (each due N days or
 * hours after the lead enters). Edits save as they are made.
 */
export function StageAutomationDialog({ stage, pipelines, currentPipelineId, onClose, onChanged }: {
  stage: Data;
  pipelines: CrmPipelineSummary[];
  currentPipelineId: string;
  onClose: () => void;
  /** The handoff changed: the page re-reads its stages. */
  onChanged: () => Promise<void>;
}) {
  const stageId = String(stage.id);
  const [handoff, setHandoff] = useState(stage.handoffSubcategoryId ? String(stage.handoffSubcategoryId) : "");
  const [targets, setTargets] = useState<{ pipeline: CrmPipelineSummary; stages: Data[] }[] | null>(null);
  const [tasks, setTasks] = useState<CrmStageTask[] | null>(null);
  const [error, setError] = useState("");
  const savedStale = typeof stage.staleAfterDays === "number" ? stage.staleAfterDays : null;
  const [stale, setStale] = useState(savedStale === null ? "" : String(savedStale));
  const [staleSaved, setStaleSaved] = useState<number | null>(savedStale);
  const savedQuiet = typeof stage.quietAfterDays === "number" ? stage.quietAfterDays : null;
  const [quiet, setQuiet] = useState(savedQuiet === null ? "" : String(savedQuiet));
  const [quietSaved, setQuietSaved] = useState<number | null>(savedQuiet);
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("1");
  const [unit, setUnit] = useState<Unit>("days");

  const loadTasks = useCallback(async () => {
    try { setTasks(asList<CrmStageTask>(await crmFetch(`/subcategories/${stageId}/tasks`), ["tasks"]).filter((task) => task.active !== false).sort((a, b) => a.position - b.position)); }
    catch (cause) { setError(errorMessage(cause)); setTasks([]); }
  }, [stageId]);
  useEffect(() => { void loadTasks(); }, [loadTasks]);
  useEffect(() => {
    let live = true;
    const others = pipelines.filter((item) => item.id !== currentPipelineId);
    void Promise.all(others.map(async (pipeline) => {
      const config = asObject(await crmFetch(`/categories?pipelineId=${encodeURIComponent(pipeline.id)}`));
      return { pipeline, stages: asList<Data>(config.categories).flatMap((category) => asList<Data>(category.subcategories)).filter((sub) => sub.active !== false) };
    })).then((result) => { if (live) setTargets(result); }).catch((cause) => { if (live) { setError(errorMessage(cause)); setTargets([]); } });
    return () => { live = false; };
  }, [pipelines, currentPipelineId]);

  const saveHandoff = async (value: string) => {
    const previous = handoff;
    setHandoff(value);
    setError("");
    try {
      await crmFetch(`/subcategories/${stageId}`, { method: "PATCH", body: JSON.stringify({ handoffSubcategoryId: value || null }) });
      await onChanged();
    } catch (cause) { setHandoff(previous); setError(errorMessage(cause)); }
  };
  const staleParsed = stale.trim() === "" ? ({ ok: true, value: null } as const) : parseStaleAfterDays(Number(stale));
  const saveStale = async () => {
    if (!staleParsed.ok || staleParsed.value === staleSaved) return;
    setError("");
    try {
      await crmFetch(`/subcategories/${stageId}`, { method: "PATCH", body: JSON.stringify({ staleAfterDays: staleParsed.value }) });
      setStaleSaved(staleParsed.value);
      await onChanged();
    } catch (cause) { setError(errorMessage(cause)); }
  };
  const quietParsed = quiet.trim() === "" ? ({ ok: true, value: null } as const) : parseStaleAfterDays(Number(quiet));
  const saveQuiet = async () => {
    if (!quietParsed.ok || quietParsed.value === quietSaved) return;
    setError("");
    try {
      await crmFetch(`/subcategories/${stageId}`, { method: "PATCH", body: JSON.stringify({ quietAfterDays: quietParsed.value }) });
      setQuietSaved(quietParsed.value);
      await onChanged();
    } catch (cause) { setError(errorMessage(cause)); }
  };
  const minutes = Math.round(Number(amount) * UNIT_MINUTES[unit]);
  const canAdd = title.trim().length > 0 && amount.trim() !== "" && Number.isFinite(minutes) && minutes >= 0 && !busy;
  const add = async () => {
    if (!canAdd) return;
    setBusy(true);
    setError("");
    try {
      await crmFetch(`/subcategories/${stageId}/tasks`, { method: "POST", body: JSON.stringify({ title: title.trim(), dueAfterMinutes: minutes }) });
      setTitle("");
      await loadTasks();
    } catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); }
  };

  return <Modal.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
    <Modal.Content size="max-w-xl">
      <Modal.Header icon={RiRouteLine}>
        <Modal.Title>{String(stage.name ?? "Stage")}: hand-off and tasks</Modal.Title>
        <Modal.Description>What happens when a lead reaches this stage.</Modal.Description>
      </Modal.Header>
      <Modal.Body className="space-y-5">
        <div className="space-y-1.5">
          <p className="text-label-sm text-text-strong-950">Hands off to</p>
          <Select.Root size="small" value={handoff} onValueChange={(value) => void saveHandoff(value)} disabled={!targets || targets.length === 0}>
            <Select.Trigger aria-label="Hands off to" className="w-full"><Select.Value placeholder={targets && !targets.length ? "No other pipeline yet" : "Nowhere"} /></Select.Trigger>
            <Select.Content>
              <Select.Item value="">Nowhere</Select.Item>
              {(targets ?? []).map(({ pipeline, stages }) => <Select.Group key={pipeline.id}>
                <Select.GroupLabel>{pipeline.name}</Select.GroupLabel>
                {stages.map((sub) => <Select.Item key={String(sub.id)} value={String(sub.id)}>{pipeline.name} · {String(sub.name)}</Select.Item>)}
              </Select.Group>)}
            </Select.Content>
          </Select.Root>
          <p className="text-paragraph-xs text-text-sub-600">When a lead reaches this stage it moves on to that stage of the other pipeline.</p>
        </div>

        <div className="space-y-1.5">
          <p className="text-label-sm text-text-strong-950">Flag as stuck after</p>
          <div className="flex items-center gap-2">
            <Input.Root size="xsmall" className="w-20" hasError={!staleParsed.ok}>
              <Input.Wrapper><Input.Input type="number" min={1} max={STALE_AFTER_DAYS_MAX} step={1} value={stale} placeholder="Off" aria-label="Flag as stuck after days" onChange={(event) => setStale(event.target.value)} onBlur={() => void saveStale()} /></Input.Wrapper>
            </Input.Root>
            <span className="text-paragraph-sm text-text-sub-600">days</span>
          </div>
          <p className={cn("text-paragraph-xs", staleParsed.ok ? "text-text-sub-600" : "text-error-base")}>{staleParsed.ok ? "Past this, the record shows in Action required as \u201cStuck in this stage for N days\u201d until it moves, gets a task due later, or is closed. Empty = no limit." : staleParsed.error}</p>
        </div>

        <div className="space-y-1.5">
          <p className="text-label-sm text-text-strong-950">Bring back when they go quiet after</p>
          <div className="flex items-center gap-2">
            <Input.Root size="xsmall" className="w-20" hasError={!quietParsed.ok}>
              <Input.Wrapper><Input.Input type="number" min={1} max={STALE_AFTER_DAYS_MAX} step={1} value={quiet} placeholder="Off" aria-label="Bring back when they go quiet after days" onChange={(event) => setQuiet(event.target.value)} onBlur={() => void saveQuiet()} /></Input.Wrapper>
            </Input.Root>
            <span className="text-paragraph-sm text-text-sub-600">days</span>
          </div>
          <p className={cn("text-paragraph-xs", quietParsed.ok ? "text-text-sub-600" : "text-error-base")}>{quietParsed.ok ? "When we wrote last, they have not replied for this long and nothing is scheduled (no follow-up, task or meeting), the lead comes back to Action required as \u201cNo reply in N days: pick a next step\u201d. Empty = never." : quietParsed.error.replace("staleAfterDays", "Days")}</p>
        </div>

        <div className="space-y-2">
          <p className="text-label-sm text-text-strong-950">Tasks</p>
          <p className="text-paragraph-xs text-text-sub-600">Created for the lead&apos;s owner when it enters this stage.</p>
          {tasks === null ? <p className="text-paragraph-sm text-text-sub-600">Loading…</p>
            : tasks.length === 0 ? <p className="text-paragraph-sm text-text-soft-400">No tasks yet.</p>
            : <ul className="space-y-2">{tasks.map((task) => <StageTaskRow key={task.id} task={task} onChanged={loadTasks} onError={setError} />)}</ul>}
          <form className="flex flex-wrap items-center gap-2 border-t border-stroke-soft-200 pt-3" onSubmit={(event) => { event.preventDefault(); void add(); }}>
            <Input.Root size="xsmall" className="min-w-40 flex-1">
              <Input.Wrapper><Input.Input value={title} maxLength={200} placeholder="New task, e.g. Send setup guide" aria-label="New task title" onChange={(event) => setTitle(event.target.value)} /></Input.Wrapper>
            </Input.Root>
            <DueFields amount={amount} unit={unit} onAmount={setAmount} onUnit={setUnit} />
            <Button.Root type="submit" variant="neutral" mode="stroke" size="xsmall" disabled={!canAdd}><Button.Icon as={RiAddLine} />Add</Button.Root>
          </form>
        </div>
        {error && <Callout tone="error">{error}</Callout>}
      </Modal.Body>
      <Modal.Footer>
        <Button.Root type="button" variant="neutral" mode="stroke" size="small" onClick={onClose}>Done</Button.Root>
      </Modal.Footer>
    </Modal.Content>
  </Modal.Root>;
}
