"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useDialogs } from "@/components/DialogProvider";
import { createPortal } from "react-dom";
import {
  RiArrowLeftLine,
  RiCheckboxBlankLine,
  RiCheckboxLine,
  RiCloseLine,
  RiExternalLinkLine,
  RiFlashlightLine,
  RiLoader4Line,
  RiSearchLine,
} from "@remixicon/react";
import * as Select from "@/components/alignui/select";
import type { GridColumn } from "@/lib/grid/schema";
import type { EnrichmentConfig } from "@/lib/grid/types";
import { effectiveColumnType, inputAcceptsColumnType } from "@/lib/grid/value-types";
import IntegrationIcon from "./IntegrationIcon";
import {
  ACTION_CATEGORIES,
  INTEGRATIONS,
  getIntegration,
  getIntegrationAction,
} from "@/lib/integrations/catalog";
import type { ActionInputDefinition } from "@/lib/integrations/types";

type Step = "setup" | "outputs";

function ColumnMappingSelect({
  input,
  columns,
  value,
  onChange,
}: {
  input: ActionInputDefinition;
  columns: GridColumn[];
  value: string;
  onChange: (columnKey: string) => void;
}) {
  // The server's rule (a Text "domain" column can feed a URL input).
  const compatible = columns.filter((column) =>
    inputAcceptsColumnType(input.acceptedColumnTypes, effectiveColumnType(column)),
  );
  return (
    <>
      <Select.Root size="small" value={value} onValueChange={onChange}>
        <Select.Trigger aria-label="Table column" className="w-full">
          <Select.Value />
        </Select.Trigger>
        <Select.Content>
          <Select.Item value="">Select a table column</Select.Item>
          {compatible.map((column) => (
            <Select.Item key={column.key} value={column.key}>
              {column.name} · {effectiveColumnType(column)}
            </Select.Item>
          ))}
        </Select.Content>
      </Select.Root>
      {!compatible.length && (
        <span className="mt-1 block text-[11px] text-amber-700 dark:text-amber-400">
          No compatible {input.acceptedColumnTypes.join(" or ")} column exists.
        </span>
      )}
    </>
  );
}

export default function EnrichmentDialog({
  open,
  tableId,
  columns,
  prospectColumns,
  firstRowIds,
  column: columnProp,
  afterColumnId,
  beforeColumnId,
  onClose,
  onSaved,
}: {
  open: boolean;
  tableId: string;
  columns: GridColumn[];
  prospectColumns: ReadonlySet<string>;
  firstRowIds: string[];
  column?: GridColumn;
  afterColumnId?: string;
  beforeColumnId?: string;
  onClose: () => void;
  onSaved: (activeJobs?: number) => void | Promise<void>;
}) {
  // A column created by this dialog: if the run that follows is refused, the
  // dialog stays open on it and the next save updates it instead of adding another.
  const dialogs = useDialogs();
  const [created, setCreated] = useState<GridColumn | null>(null);
  const column = columnProp ?? created ?? undefined;
  const seededColumnId = useRef<string | null>(null);
  const [mounted, setMounted] = useState(false);
  const [search, setSearch] = useState("");
  const [outputSearch, setOutputSearch] = useState("");
  const [integrationKey, setIntegrationKey] = useState(INTEGRATIONS[0]?.key ?? "");
  const [actionKey, setActionKey] = useState<string | null>(null);
  const [step, setStep] = useState<Step>("setup");
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [outputs, setOutputs] = useState<Set<string>>(new Set());
  const [connection, setConnection] = useState<{ connected: boolean; canManage: boolean }>();
  const connected = connection?.connected;
  const [autoRun, setAutoRun] = useState(false);
  const [conditionEnabled, setConditionEnabled] = useState(false);
  const [runCondition, setRunCondition] = useState("");
  const [delayEnabled, setDelayEnabled] = useState(false);
  const [delaySeconds, setDelaySeconds] = useState(30);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // The portal target only exists after client hydration.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMounted(true);
  }, []);
  useEffect(() => {
    if (!open) {
      seededColumnId.current = null;
      // Closing the dialog resets its draft before the next open.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSearch("");
      setOutputSearch("");
      setActionKey(null);
      setStep("setup");
      setInputs({});
      setOutputs(new Set());
      setConnection(undefined);
      setAutoRun(false);
      setConditionEnabled(false);
      setDelayEnabled(false);
      setError(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open || !column || column.type !== "enrichment") return;
    // Seed once per column: a grid refresh hands over a new column object
    // while the form is being edited, and must not reset it.
    if (seededColumnId.current === column.id) return;
    seededColumnId.current = column.id;
    const config = column.config as EnrichmentConfig;
    // Synchronize the editable draft when a saved enrichment is opened.
    setIntegrationKey(config.integrationKey);
    setActionKey(config.actionKey);
    setStep("setup");
    const action = getIntegrationAction(config.integrationKey, config.actionKey);
    setInputs(Object.fromEntries(Object.entries(config.inputs).map(([key, binding]) => [key, binding.columnKey])));
    const catalogOutputKeys = new Set(action?.outputs.map((output) => output.key) ?? []);
    setOutputs(new Set(Object.keys(config.outputs).filter((key) => catalogOutputKeys.has(key))));
    setAutoRun(column.autoRun);
    setConditionEnabled(Boolean(config.runCondition));
    setRunCondition(config.runCondition ?? "");
    setDelayEnabled(Boolean(config.delaySeconds));
    setDelaySeconds(config.delaySeconds || 30);
  }, [column, open]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    fetch("/api/settings/integrations/treg", { signal: controller.signal, cache: "no-store" })
      .then((response) => response.ok ? response.json() : null)
      .then((status) => { if (!controller.signal.aborted) setConnection(status ?? { connected: false, canManage: false }); })
      .catch(() => { if (!controller.signal.aborted) setConnection({ connected: false, canManage: false }); });
    return () => controller.abort();
  }, [open]);

  function selectIntegration(key: string) {
    setIntegrationKey(key);
    setError(null);
  }

  // The column's own outputs (and the column itself) cannot be its inputs: that would be a cycle.
  const inputColumns = useMemo(() => columns.filter((candidate) =>
    candidate.id !== column?.id
    && !(column
      && candidate.type === "integration_output"
      && (candidate.config as { sourceColumnKey?: string }).sourceColumnKey === column.key)
  ), [columns, column]);

  const integration = getIntegration(integrationKey);
  const action = actionKey ? getIntegrationAction(integrationKey, actionKey) : null;
  const categoryName = action
    ? ACTION_CATEGORIES.find((category) => category.key === action.category)?.name
    : null;

  const filteredActions = useMemo(() => {
    if (!integration) return [];
    const query = search.trim().toLowerCase();
    return integration.actions.filter((candidate) => {
      if (!prospectColumns.size && candidate.inputs.some(input => input.valueType === "prospect")) return false;
      return [candidate.name, candidate.category, integration.name].join(" ").toLowerCase().includes(query);
    });
  }, [integration, search, prospectColumns]);

  const filteredOutputs = useMemo(() => {
    if (!action) return [];
    const query = outputSearch.trim().toLowerCase();
    return query
      ? action.outputs.filter((output) => `${output.name} ${output.key} ${output.columnType}`.toLowerCase().includes(query))
      : action.outputs;
  }, [action, outputSearch]);

  function chooseAction(nextActionKey: string) {
    setActionKey(nextActionKey);
    setStep("setup");
    setInputs({});
    setOutputs(new Set());
    setError(null);
  }

  function continueToOutputs() {
    if (!action) return;
    const missing = action.inputs.find((input) => input.required && !inputs[input.key]);
    if (missing) return setError(`Select a compatible column for ${missing.name}.`);
    setError(null);
    setStep("outputs");
  }

  function setInputColumn(inputKey: string, columnKey: string) {
    setError(null);
    setInputs((current) => {
      if (columnKey) return { ...current, [inputKey]: columnKey };
      const next = { ...current };
      delete next[inputKey];
      return next;
    });
  }

  async function save(runFirstTen: boolean) {
    if (!action || !connected) return;
    if (!outputs.size) return setError("Select at least one output column.");
    // The grid can hand over its coverage row, which is not a real row.
    const runRowIds = firstRowIds.filter((id) => id !== "__coverage").slice(0, 10);
    if (runFirstTen && runRowIds.length === 0) {
      return setError("There are no rows on this page to run. Use Save, then run once rows are loaded.");
    }
    if (runFirstTen && !await dialogs.confirm({
      title: "Run " + action.name + "?",
      description: "Estimated cost · $" + Number((action.price * runRowIds.length).toFixed(7)),
      confirmLabel: "Run",
    })) return;
    const mappedInputs = Object.fromEntries(
      Object.entries(inputs).filter(([, columnKey]) => Boolean(columnKey)),
    );
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/grid/tables/${tableId}/enrichments`, {
        method: column ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          integrationKey,
          actionKey: action.key,
          columnId: column?.id,
          inputs: mappedInputs,
          selectedOutputs: [...outputs],
          autoRun,
          runCondition: conditionEnabled ? runCondition : undefined,
          delaySeconds: delayEnabled ? delaySeconds : 0,
          afterColumnId,
          beforeColumnId,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) return setError(data.error ?? "Could not add enrichment");
      if (!column && Array.isArray(data.columns) && data.columns[0]) {
        // Already seeded from what is on screen; do not re-seed from the saved copy.
        seededColumnId.current = (data.columns[0] as GridColumn).id;
        setCreated(data.columns[0] as GridColumn);
      }

      let activeJobs: number | undefined;
      if (runFirstTen) {
        const runResponse = await fetch(`/api/grid/tables/${tableId}/run`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ columnKey: data.primaryColumnKey, rowIds: runRowIds }),
        });
        const runData = await runResponse.json().catch(() => ({}));
        if (!runResponse.ok) {
          // The columns exist now: refresh the grid and keep the dialog open on them.
          await onSaved();
          return setError(runData.error ?? "Columns saved, but the run could not start");
        }
        activeJobs = runData.activeJobs;
      }

      setError(null);
      await onSaved(activeJobs);
      onClose();
    } catch {
      setError("Could not save this enrichment");
    } finally {
      setBusy(false);
    }
  }

  if (!open || !mounted) return null;

  const missingInputs = !action
    || action.inputs.some((input) => input.required && !inputs[input.key])
    || !connected;
  const standardInputs = action?.inputs ?? [];

  return createPortal(
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 bg-slate-900/35 backdrop-blur-[1px]" onClick={busy ? undefined : onClose} />
      <div className={`absolute flex overflow-hidden bg-bg-white-0 shadow-2xl ring-1 ring-stroke-soft-200 ${action ? "inset-y-0 right-0 w-full max-w-[600px] flex-col" : "left-1/2 top-1/2 h-[min(760px,90vh)] w-[min(1000px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl"}`}>
        <div className="flex h-16 shrink-0 items-center justify-between border-b border-stroke-soft-200 px-5">
          <div className="flex min-w-0 items-center gap-2">
            {action && <button type="button" onClick={() => step === "outputs" ? setStep("setup") : column ? onClose() : setActionKey(null)} disabled={busy} className="rounded-lg border border-stroke-soft-200 p-2 text-text-sub-600 hover:bg-bg-weak-50"><RiArrowLeftLine className="size-5" /></button>}
            {action && integration && <IntegrationIcon integration={integration} size={32} />}
            <h2 className="truncate text-[18px] font-semibold text-text-strong-950">{action ? action.name : "Add enrichment"}</h2>
          </div>
          <button type="button" onClick={onClose} disabled={busy} className="rounded-lg p-1.5 text-text-sub-600 hover:bg-bg-weak-50 disabled:opacity-50"><RiCloseLine className="size-5" /></button>
        </div>

        {!action ? (
          <Catalog
            search={search}
            setSearch={setSearch}
            integrationKey={integrationKey}
            setIntegrationKey={selectIntegration}
            filteredActions={filteredActions}
            chooseAction={chooseAction}
            connected={connected}
            canManage={connection?.canManage}
            onClose={onClose}
          />
        ) : step === "setup" ? (
          <>
            <div className="min-h-0 flex-1 overflow-y-auto bg-bg-weak-50/50 p-5">
              <section className="mb-4">
                <h3 className="text-[13px] font-semibold text-text-strong-950">Action</h3>
                <div className="mt-2 rounded-xl border border-stroke-soft-200 bg-bg-white-0 p-4">
                  <p className="text-[14px] font-semibold text-text-strong-950">{integration?.name} <span className="mx-1 text-text-soft-400">›</span> {action.name}</p>
                  <a href={action.docsUrl} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-[12px] font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-400 hover:underline">View documentation <RiExternalLinkLine className="size-3.5" /></a>
                  <p className="mt-2 text-[11px] font-medium text-text-soft-400">{categoryName} · Enrichment</p>
                </div>
              </section>

              <section className="mb-4 overflow-hidden rounded-xl border border-stroke-soft-200 bg-bg-white-0">
                <h3 className="bg-bg-weak-50 px-4 py-3 text-[14px] font-semibold text-text-strong-950">Column mapping</h3>
                <div className="space-y-4 p-4">
                  {standardInputs.length > 0 && (
                    <div className="space-y-4">
                      <p className="text-[12px] font-semibold uppercase tracking-wide text-text-sub-600">Setup inputs</p>
                      {standardInputs.map((input) => (
                        <label key={input.key} className="block">
                          <span className="mb-1.5 block text-[13px] font-medium text-text-strong-950">
                            {input.name}{input.required && <span className="text-red-500"> *</span>}
                          </span>
                          <ColumnMappingSelect
                            input={input}
                            columns={input.valueType === "prospect"
                              ? inputColumns.filter(c => prospectColumns.has(c.key) || c.key === inputs[input.key])
                              : inputColumns}
                            value={inputs[input.key] ?? ""}
                            onChange={(columnKey) => setInputColumn(input.key, columnKey)}
                          />
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              </section>

              <section className="overflow-hidden rounded-xl border border-stroke-soft-200 bg-bg-white-0">
                <h3 className="bg-bg-weak-50 px-4 py-3 text-[14px] font-semibold text-text-strong-950">Run settings</h3>
                <div className="space-y-4 p-4 text-[13px]">
                  <Toggle label="Auto-run" checked={autoRun} onChange={setAutoRun} />
                  <label className="flex items-start gap-2"><input type="checkbox" checked={conditionEnabled} onChange={(event) => setConditionEnabled(event.target.checked)} className="mt-0.5 size-4" /><span><span className="font-medium text-text-strong-950">Add run condition</span><span className="block text-[12px] text-text-sub-600">Only run if this expression resolves to true.</span></span></label>
                  {conditionEnabled && <input value={runCondition} onChange={(event) => setRunCondition(event.target.value)} placeholder="Example: {{email}} != ''" className="w-full rounded-lg border border-stroke-soft-200 px-3 py-2 text-[13px] outline-none focus:border-blue-500" />}
                  <div><p className="font-medium text-text-strong-950">Delay run</p><label className="mt-2 flex items-center gap-2"><input type="radio" checked={!delayEnabled} onChange={() => setDelayEnabled(false)} />Run immediately</label><label className="mt-2 flex items-center gap-2"><input type="radio" checked={delayEnabled} onChange={() => setDelayEnabled(true)} />Run after delay</label>{delayEnabled && <label className="mt-2 flex items-center gap-2 pl-5"><input type="number" min={1} max={600} value={delaySeconds} onChange={(event) => setDelaySeconds(Math.max(1, Math.min(600, Number(event.target.value) || 1)))} className="w-20 rounded-lg border border-stroke-soft-200 px-2 py-1.5" />seconds</label>}</div>
                </div>
              </section>
            </div>
            {error && <p role="alert" className="mx-5 mb-3 mt-3 shrink-0 rounded-lg bg-red-50 dark:bg-red-500/10 px-3 py-2 text-[13px] text-red-700 dark:text-red-400">{error}</p>}
            <div className="flex shrink-0 items-center justify-between border-t border-stroke-soft-200 bg-bg-white-0 px-5 py-4"><span className="text-[12px] text-text-sub-600">{`~$${action.price} / row`}</span><button type="button" onClick={continueToOutputs} disabled={busy || missingInputs} className="rounded-lg bg-blue-600 px-4 py-2.5 text-[13px] font-semibold text-white disabled:bg-blue-300">Continue to add fields</button></div>
          </>
        ) : (
          <>
            <div className="min-h-0 flex-1 overflow-y-auto p-5">
              <div className="flex items-start justify-between gap-3"><div><h3 className="text-[18px] font-semibold text-text-strong-950">Add data as columns to your table</h3><p className="mt-2 text-[13px] leading-5 text-text-sub-600">Select the data points you want added as columns. The integration runs once per row.</p></div><span className="shrink-0 text-[13px] text-text-sub-600">{outputs.size} selected</span></div>
              <label className="mt-5 flex items-center gap-2 rounded-lg border border-stroke-soft-200 px-3 py-2.5"><RiSearchLine className="size-4 text-text-soft-400" /><input value={outputSearch} onChange={(event) => setOutputSearch(event.target.value)} placeholder="Search data columns" className="min-w-0 flex-1 text-[13px] outline-none" /></label>
              <div className="mt-4 space-y-2">{filteredOutputs.map((output) => { const selected = outputs.has(output.key); const alreadyAdded = column ? Object.prototype.hasOwnProperty.call((column.config as EnrichmentConfig).outputs, output.key) : false; return <button key={output.key} type="button" disabled={alreadyAdded} onClick={() => { setError(null); setOutputs((current) => { const next = new Set(current); if (selected) next.delete(output.key); else next.add(output.key); return next; }); }} className="flex w-full items-center gap-3 rounded-lg bg-bg-weak-50 px-3 py-3 text-left hover:bg-bg-weak-50 disabled:cursor-default">{selected ? <RiCheckboxLine className="size-5 text-blue-600 dark:text-blue-400" /> : <RiCheckboxBlankLine className="size-5 text-text-soft-400" />}<span className="min-w-0 flex-1"><span className="font-medium text-text-strong-950">{output.name}</span><span className="block text-[11px] text-text-soft-400">{output.columnType}{alreadyAdded ? " · already added" : ""}</span></span></button>; })}</div>
            </div>
            {error && <p role="alert" className="mx-5 mb-3 mt-3 shrink-0 rounded-lg bg-red-50 dark:bg-red-500/10 px-3 py-2 text-[13px] text-red-700 dark:text-red-400">{error}</p>}
            <div className="flex shrink-0 items-center justify-end gap-2 border-t border-stroke-soft-200 bg-bg-white-0 px-5 py-4"><button type="button" onClick={() => void save(false)} disabled={busy || !outputs.size} className="rounded-lg border border-stroke-soft-200 px-3 py-2.5 text-[13px] font-semibold text-text-strong-950 hover:bg-bg-weak-50 disabled:opacity-50">{column ? "Save changes" : "Save without running"}</button><button type="button" onClick={() => void save(true)} disabled={busy || !outputs.size} className="flex items-center gap-2 rounded-lg bg-blue-600 px-3 py-2.5 text-[13px] font-semibold text-white disabled:bg-blue-300">{busy && <RiLoader4Line className="size-4 animate-spin" />}Save &amp; run 10 rows</button></div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

function Catalog({
  search,
  setSearch,
  integrationKey,
  setIntegrationKey,
  filteredActions,
  chooseAction,
  connected,
  canManage,
  onClose,
}: {
  search: string;
  setSearch: (value: string) => void;
  integrationKey: string;
  setIntegrationKey: (value: string) => void;
  filteredActions: NonNullable<ReturnType<typeof getIntegration>>["actions"];
  chooseAction: (key: string) => void;
  connected?: boolean;
  canManage?: boolean;
  onClose: () => void;
}) {
  const integration = getIntegration(integrationKey);
  return (
    <>
      <label className="flex h-[58px] shrink-0 items-center gap-3 border-b border-stroke-soft-200 px-6">
        <RiSearchLine className="size-5 text-text-soft-400" />
        <input autoFocus value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search providers and enrichments…" className="min-w-0 flex-1 text-[15px] outline-none placeholder:text-text-soft-400" />
      </label>
      <div className="flex h-[54px] shrink-0 items-end gap-6 border-b border-stroke-soft-200 px-6">
        <span className="border-b-2 border-blue-600 px-1 pb-3 text-[14px] font-semibold text-blue-600 dark:text-blue-400">Integrations</span>
      </div>
      <div className="flex min-h-0 flex-1">
        <aside className="w-64 shrink-0 overflow-y-auto border-r border-stroke-soft-200 p-3">
          {INTEGRATIONS.map((candidate) => {
            return (
              <button key={candidate.key} type="button" onClick={() => setIntegrationKey(candidate.key)} className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-[14px] font-medium ${candidate.key === integrationKey ? "bg-bg-weak-50" : "hover:bg-bg-weak-50"}`}>
                <span className={connected ? "" : "grayscale opacity-50"}><IntegrationIcon integration={candidate} size={28} /></span>
                <span className={connected ? "text-text-strong-950" : "text-text-sub-600"}>{candidate.name}</span>
              </button>
            );
          })}
        </aside>
        <main className="min-w-0 flex-1 overflow-y-auto">
          <div className="flex items-start justify-between gap-4 border-b border-stroke-soft-200 px-6 py-4">
            <h3 className="text-[16px] font-semibold">{integration?.name}</h3>
            {connected === false && canManage && <Link onClick={onClose} href="/settings/data-connection" className="text-label-sm text-primary-base">Connect Treg</Link>}
          </div>
          {filteredActions.map((candidate) => (
            <div key={candidate.key} className={`flex items-start border-b border-stroke-soft-200 ${connected ? "hover:bg-bg-weak-50" : "bg-bg-weak-50/50 text-text-soft-400"}`}>
              <button type="button" disabled={!connected} aria-disabled={!connected} onClick={() => chooseAction(candidate.key)} className="flex min-w-0 flex-1 items-start gap-3 px-6 py-4 text-left disabled:cursor-not-allowed">
                {integration && <span className={connected ? "" : "grayscale opacity-50"}><IntegrationIcon integration={integration} size={28} /></span>}
                <span>
                  <span className={`block text-[14px] font-semibold ${connected ? "text-text-strong-950" : "text-text-sub-600"}`}>{candidate.name}</span>
                  <span className={`mt-1.5 block text-[12px] ${connected ? "text-text-sub-600" : "text-text-soft-400"}`}><RiFlashlightLine className="mr-1 inline size-3.5" />{`~$${candidate.price} / row`}</span>
                </span>
              </button>
              <a href={candidate.docsUrl} target="_blank" rel="noreferrer" aria-label={`Open documentation for ${candidate.name}`} title="View documentation" className="m-4 rounded-md p-2 text-text-soft-400 hover:bg-bg-white-0 hover:text-blue-600 dark:hover:text-blue-400"><RiExternalLinkLine className="size-4" /></a>
            </div>
          ))}
        </main>
      </div>
    </>
  );
}

function Toggle({ label, checked, onChange, disabled = false }: { label: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
  return <div className="flex items-center justify-between"><span><span className="font-medium text-text-strong-950">{label}</span>{disabled && <span className="ml-2 text-[11px] text-text-soft-400">Coming later</span>}</span><button type="button" disabled={disabled} aria-pressed={checked} onClick={() => onChange(!checked)} className={`relative h-6 w-11 rounded-full transition ${checked ? "bg-blue-600" : "bg-bg-sub-300"} disabled:opacity-50`}><span className={`absolute top-1 size-4 rounded-full bg-static-white transition ${checked ? "left-6" : "left-1"}`} /></button></div>;
}
