"use client";
/* eslint-disable react-hooks/set-state-in-effect */

import { useCallback, useEffect, useMemo, useState } from "react";
import { RiAddLine, RiArrowDownLine, RiArrowDownSLine, RiArrowUpLine, RiEyeOffLine, RiListSettingsLine, RiPencilLine, RiRefreshLine } from "@remixicon/react";

import * as Badge from "@/components/alignui/badge";
import * as Button from "@/components/alignui/button";
import * as Checkbox from "@/components/alignui/checkbox";
import * as Input from "@/components/alignui/input";
import * as Modal from "@/components/alignui/modal";
import * as Select from "@/components/alignui/select";
import { Frame, FramePanel } from "@/components/analytics/kit/Frame";
import { EmptyState } from "@/components/page/EmptyState";
import { Callout, Field } from "@/components/settings/SettingsKit";
import {
  DEAL_FIELD_OPTIONS_MAX,
  DEAL_FIELD_TYPES,
  DEAL_FIELD_TYPE_LABELS,
  DEFAULT_DEAL_CURRENCY,
  parseDealFieldConfig,
  parseDealFieldName,
  type DealField,
  type DealFieldType,
} from "@/lib/crm/dealFields";
import type { CrmPipelineSummary } from "@/lib/crm/pipelineTypes";
import { cn } from "@/utils/cn";
import { asList, asObject, crmFetch, errorMessage } from "./crm-utils";
import { invalidateDealFields } from "./useDealFields";

type Stage = { id: string; name: string };
type PipelineStages = { pipeline: CrmPipelineSummary; stages: Stage[] };

const NO_STAGE = "";

/** A field's pipelines as a person reads them. */
function pipelinesLabel(field: DealField, pipelines: CrmPipelineSummary[]): string {
  if (field.pipelineIds === null) return "All pipelines";
  const names = field.pipelineIds.map((id) => pipelines.find((item) => item.id === id)?.name ?? "Removed pipeline");
  return names.join(", ");
}

function optionsFromText(text: string): string[] {
  return text.split("\n").map((line) => line.trim()).filter(Boolean);
}

export default function DealFieldSettings() {
  const [fields, setFields] = useState<DealField[] | null>(null);
  const [pipelines, setPipelines] = useState<CrmPipelineSummary[]>([]);
  const [stagesByPipeline, setStagesByPipeline] = useState<PipelineStages[]>([]);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editor, setEditor] = useState<{ mode: "add" } | { mode: "edit"; field: DealField } | null>(null);
  const [showRemoved, setShowRemoved] = useState(false);

  const load = useCallback(async () => {
    // Lists and pickers elsewhere read the fields again after a change made here.
    invalidateDealFields();
    try {
      const result = asObject(await crmFetch("/fields?includeArchived=1"));
      setFields(asList<DealField>(result.fields));
    } catch (cause) {
      setError(errorMessage(cause));
      setFields((current) => current ?? []);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const list = asList<CrmPipelineSummary>(asObject(await crmFetch("/pipelines")).pipelines).filter((item) => item.active !== false);
        if (live) setPipelines(list);
        const withStages = await Promise.all(list.map(async (pipeline) => {
          const config = asObject(await crmFetch(`/categories?pipelineId=${encodeURIComponent(pipeline.id)}`));
          const stages = asList<Record<string, unknown>>(config.categories)
            .flatMap((category) => asList<Record<string, unknown>>(category.subcategories))
            .filter((sub) => sub.active !== false)
            .map((sub) => ({ id: String(sub.id), name: String(sub.name ?? "Stage") }));
          return { pipeline, stages };
        }));
        if (live) setStagesByPipeline(withStages);
      } catch (cause) {
        if (live) setError(errorMessage(cause));
      }
    })();
    return () => { live = false; };
  }, []);

  const stageName = useMemo(() => {
    const names = new Map<string, string>();
    for (const { pipeline, stages } of stagesByPipeline) for (const stage of stages) names.set(stage.id, `${pipeline.name} · ${stage.name}`);
    return (id: string) => names.get(id) ?? "a removed stage";
  }, [stagesByPipeline]);

  const sorted = useMemo(() => [...(fields ?? [])].sort((a, b) => a.position - b.position), [fields]);
  const active = sorted.filter((field) => !field.archivedAt);
  const archived = sorted.filter((field) => field.archivedAt);

  async function mutate(id: string, path: string, init: RequestInit): Promise<boolean> {
    setError("");
    setBusyId(id);
    try {
      await crmFetch(path, init);
      await load();
      return true;
    } catch (cause) {
      setError(errorMessage(cause));
      return false;
    } finally {
      setBusyId(null);
    }
  }

  const patch = (field: DealField, body: Record<string, unknown>) =>
    mutate(field.id, `/fields/${field.id}`, { method: "PATCH", body: JSON.stringify(body) });

  /** Move between neighbours: the midpoint of the two positions (or one step past the end). */
  function move(field: DealField, by: -1 | 1) {
    const index = active.findIndex((item) => item.id === field.id);
    const target = index + by;
    if (index < 0 || target < 0 || target >= active.length) return;
    const other = active[target]!;
    const beyond = active[target + by];
    const position = beyond ? (other.position + beyond.position) / 2 : other.position + by;
    void patch(field, { position });
  }

  return (
    <div className="space-y-5">
      {error && <Callout tone="error">{error}</Callout>}

      <Frame>
        <header className="flex items-center justify-between gap-3 px-4 pb-3 pt-3">
          <div className="min-w-0">
            <h3 className="text-label-sm text-text-strong-950">Deal fields</h3>
            <p className="mt-0.5 text-paragraph-xs text-text-sub-600">Edited on a record&apos;s Deal card, in the order below.</p>
          </div>
          <Button.Root variant="primary" mode="filled" size="small" onClick={() => setEditor({ mode: "add" })}>
            <Button.Icon as={RiAddLine} />Add field
          </Button.Root>
        </header>

        <FramePanel className="p-0 sm:p-0">
          {fields === null ? (
            <p className="px-4 py-6 text-paragraph-sm text-text-sub-600">Loading…</p>
          ) : active.length ? (
            <ul className="divide-y divide-stroke-soft-200">
              {active.map((field, index) => (
                <li key={field.id} className={cn("flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5 sm:flex-nowrap sm:px-4", busyId === field.id && "opacity-60")} aria-busy={busyId === field.id || undefined}>
                  <div className="min-w-40 flex-1">
                    <p className="truncate text-label-sm text-text-strong-950">{field.name}</p>
                    <p className="truncate text-paragraph-xs text-text-sub-600">
                      {pipelinesLabel(field, pipelines)}
                      {field.type === "select" && field.config.options?.length ? ` · ${field.config.options.join(", ")}` : ""}
                      {field.type === "money" ? ` · ${field.config.currency ?? DEFAULT_DEAL_CURRENCY}` : ""}
                      {field.fillOnStageId ? ` · set to today on entering ${stageName(field.fillOnStageId)}` : ""}
                    </p>
                  </div>
                  <Badge.Root variant="lighter" color="gray" size="medium">{DEAL_FIELD_TYPE_LABELS[field.type]}</Badge.Root>
                  <div className="flex items-center gap-0.5">
                    <Button.Root variant="neutral" mode="ghost" size="xsmall" disabled={busyId !== null || index === 0} aria-label={`Move ${field.name} up`} title="Move up" onClick={() => move(field, -1)}><Button.Icon as={RiArrowUpLine} /></Button.Root>
                    <Button.Root variant="neutral" mode="ghost" size="xsmall" disabled={busyId !== null || index === active.length - 1} aria-label={`Move ${field.name} down`} title="Move down" onClick={() => move(field, 1)}><Button.Icon as={RiArrowDownLine} /></Button.Root>
                    <Button.Root variant="neutral" mode="ghost" size="xsmall" disabled={busyId !== null} aria-label={`Edit ${field.name}`} title="Edit" onClick={() => setEditor({ mode: "edit", field })}><Button.Icon as={RiPencilLine} /></Button.Root>
                    <Button.Root variant="neutral" mode="ghost" size="xsmall" disabled={busyId !== null} aria-label={`Remove ${field.name}`} title="Remove (keeps the values)" onClick={() => void patch(field, { archived: true })}><Button.Icon as={RiEyeOffLine} /></Button.Root>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState compact icon={RiListSettingsLine} title="No deal fields yet" description="Add one above, e.g. Store URL or Monthly value; it appears on the Deal card." />
          )}
        </FramePanel>
      </Frame>

      {archived.length > 0 && (
        <Frame>
          <button
            type="button"
            onClick={() => setShowRemoved((value) => !value)}
            aria-expanded={showRemoved}
            className="flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left outline-none transition hover:bg-bg-white-0 focus-visible:ring-2 focus-visible:ring-primary-base"
          >
            <RiArrowDownSLine className={cn("mt-0.5 size-5 shrink-0 text-text-soft-400 transition-transform duration-200", !showRemoved && "-rotate-90")} aria-hidden="true" />
            <span className="min-w-0">
              <span className="block text-label-sm text-text-strong-950">Removed fields ({archived.length})</span>
              <span className="mt-0.5 block text-paragraph-xs text-text-sub-600">Hidden from records and views; the values stay on the records. Restore brings them back.</span>
            </span>
          </button>
          {showRemoved && (
            <FramePanel className="p-0 sm:p-0">
              <ul className="divide-y divide-stroke-soft-200">
                {archived.map((field) => (
                  <li key={field.id} className={cn("flex flex-wrap items-center gap-3 px-4 py-3", busyId === field.id && "opacity-60")}>
                    <RiEyeOffLine className="size-4 shrink-0 text-text-soft-400" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-label-sm text-text-sub-600">{field.name}</p>
                      <p className="truncate text-paragraph-xs text-text-soft-400">{DEAL_FIELD_TYPE_LABELS[field.type]}</p>
                    </div>
                    <Button.Root variant="neutral" mode="stroke" size="xsmall" disabled={busyId !== null} onClick={() => void patch(field, { archived: false })}>
                      <Button.Icon as={RiRefreshLine} />Restore
                    </Button.Root>
                  </li>
                ))}
              </ul>
            </FramePanel>
          )}
        </Frame>
      )}

      {editor && (
        <FieldEditor
          key={editor.mode === "edit" ? editor.field.id : "add"}
          field={editor.mode === "edit" ? editor.field : null}
          pipelines={pipelines}
          stagesByPipeline={stagesByPipeline}
          onClose={() => setEditor(null)}
          onSaved={async () => { setEditor(null); await load(); }}
        />
      )}
    </div>
  );
}

function FieldEditor({ field, pipelines, stagesByPipeline, onClose, onSaved }: {
  field: DealField | null;
  pipelines: CrmPipelineSummary[];
  stagesByPipeline: PipelineStages[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [name, setName] = useState(field?.name ?? "");
  const [type, setType] = useState<DealFieldType>(field?.type ?? "text");
  const [optionsText, setOptionsText] = useState((field?.config.options ?? []).join("\n"));
  const [currency, setCurrency] = useState(field?.config.currency ?? DEFAULT_DEAL_CURRENCY);
  const [allPipelines, setAllPipelines] = useState(field ? field.pipelineIds === null : true);
  const [chosen, setChosen] = useState<string[]>(field?.pipelineIds ?? []);
  const [fillStage, setFillStage] = useState(field?.fillOnStageId ?? NO_STAGE);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const visibleStages = stagesByPipeline.filter(({ pipeline }) => allPipelines || chosen.includes(pipeline.id));
  const options = optionsFromText(optionsText);

  const submit = async () => {
    const parsedName = parseDealFieldName(name);
    if (!parsedName.ok) return setError(parsedName.error);
    const config = parseDealFieldConfig(type, type === "select" ? { options } : type === "money" ? { currency } : {});
    if (!config.ok) return setError(config.error);
    if (!allPipelines && chosen.length === 0) return setError("Choose at least one pipeline, or All pipelines.");
    const body = {
      name: parsedName.value,
      config: config.value,
      pipelineIds: allPipelines ? null : chosen,
      ...(type === "date" ? { fillOnStageId: fillStage || null } : {}),
    };
    setSaving(true);
    setError("");
    try {
      if (field) await crmFetch(`/fields/${field.id}`, { method: "PATCH", body: JSON.stringify(body) });
      else await crmFetch("/fields", { method: "POST", body: JSON.stringify({ ...body, type }) });
      await onSaved();
    } catch (cause) {
      setError(errorMessage(cause));
      setSaving(false);
    }
  };

  return (
    <Modal.Root open onOpenChange={(open) => { if (!open && !saving) onClose(); }}>
      <Modal.Content size="max-w-xl">
        <Modal.Header icon={RiListSettingsLine}>
          <Modal.Title>{field ? `Edit ${field.name}` : "Add a deal field"}</Modal.Title>
          <Modal.Description>{field ? "The type cannot change." : "It appears on the Deal card of records in the chosen pipelines."}</Modal.Description>
        </Modal.Header>
        <Modal.Body className="space-y-4">
          <Field label="Name" htmlFor="deal-field-name">
            <Input.Root size="small">
              <Input.Wrapper><Input.Input id="deal-field-name" value={name} maxLength={80} placeholder="e.g. Store URL" autoFocus onChange={(event) => setName(event.target.value)} /></Input.Wrapper>
            </Input.Root>
          </Field>

          <Field label="Type">
            {field ? (
              <p className="text-paragraph-sm text-text-sub-600">{DEAL_FIELD_TYPE_LABELS[field.type]}</p>
            ) : (
              <Select.Root size="small" value={type} onValueChange={(value) => setType(value as DealFieldType)}>
                <Select.Trigger aria-label="Field type"><Select.Value /></Select.Trigger>
                <Select.Content>
                  {DEAL_FIELD_TYPES.map((item) => <Select.Item key={item} value={item}>{DEAL_FIELD_TYPE_LABELS[item]}</Select.Item>)}
                </Select.Content>
              </Select.Root>
            )}
          </Field>

          {type === "select" && (
            <Field label="Options" htmlFor="deal-field-options" description={`One per line, up to ${DEAL_FIELD_OPTIONS_MAX}. ${options.length} so far.`}>
              <textarea
                id="deal-field-options"
                value={optionsText}
                rows={5}
                placeholder={"Trial\n₹5,000/month\nCustom"}
                onChange={(event) => setOptionsText(event.target.value)}
                className="w-full rounded-lg bg-bg-white-0 px-3 py-2 text-paragraph-sm text-text-strong-950 outline-none ring-1 ring-inset ring-stroke-soft-200 focus:ring-stroke-strong-950"
              />
            </Field>
          )}

          {type === "money" && (
            <Field label="Currency" htmlFor="deal-field-currency" description="A three-letter code, e.g. INR or USD.">
              <Input.Root size="small" className="w-28">
                <Input.Wrapper><Input.Input id="deal-field-currency" value={currency} maxLength={3} onChange={(event) => setCurrency(event.target.value.toUpperCase())} /></Input.Wrapper>
              </Input.Root>
            </Field>
          )}

          <Field label="Pipelines">
            <div className="space-y-2">
              <label className="flex items-center gap-2 text-paragraph-sm text-text-strong-950">
                <Checkbox.Root checked={allPipelines} onCheckedChange={(value) => setAllPipelines(value === true)} />
                All pipelines
              </label>
              {!allPipelines && pipelines.map((pipeline) => (
                <label key={pipeline.id} className="ml-6 flex items-center gap-2 text-paragraph-sm text-text-strong-950">
                  <Checkbox.Root
                    checked={chosen.includes(pipeline.id)}
                    onCheckedChange={(value) => setChosen((current) => value === true ? [...current, pipeline.id] : current.filter((id) => id !== pipeline.id))}
                  />
                  {pipeline.name}
                </label>
              ))}
            </div>
          </Field>

          {type === "date" && (
            <Field label="Fill on entering stage" optional description="Set to today when a record enters this stage and the date is empty.">
              <Select.Root size="small" value={fillStage} onValueChange={setFillStage}>
                <Select.Trigger aria-label="Fill on entering stage"><Select.Value placeholder="Never" /></Select.Trigger>
                <Select.Content>
                  <Select.Item value={NO_STAGE}>Never</Select.Item>
                  {visibleStages.map(({ pipeline, stages }) => (
                    <Select.Group key={pipeline.id}>
                      <Select.GroupLabel>{pipeline.name}</Select.GroupLabel>
                      {stages.map((stage) => <Select.Item key={stage.id} value={stage.id}>{pipeline.name} · {stage.name}</Select.Item>)}
                    </Select.Group>
                  ))}
                </Select.Content>
              </Select.Root>
            </Field>
          )}

          {error && <Callout tone="error">{error}</Callout>}
        </Modal.Body>
        <Modal.Footer>
          <Button.Root type="button" variant="neutral" mode="stroke" size="small" disabled={saving} onClick={onClose}>Cancel</Button.Root>
          <Button.Root type="button" variant="primary" mode="filled" size="small" disabled={saving || !name.trim()} onClick={() => void submit()}>
            {saving ? "Saving…" : field ? "Save" : "Add field"}
          </Button.Root>
        </Modal.Footer>
      </Modal.Content>
    </Modal.Root>
  );
}
