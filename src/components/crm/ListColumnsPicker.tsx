"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";
import { RiArrowDownSLine, RiArrowUpSLine, RiLayoutColumnLine } from "@remixicon/react";
import * as Button from "@/components/alignui/button";
import * as Checkbox from "@/components/alignui/checkbox";
import * as Popover from "@/components/alignui/popover";
import { LIST_COLUMNS, normalizeListColumns, type ListColumnKey } from "@/lib/crm/boardViews";
import { DEAL_FIELD_TYPE_LABELS, dealFieldColumnKey } from "@/lib/crm/dealFields";
import { useDealFields } from "./useDealFields";
import { cn } from "@/utils/cn";

type ColumnOption = { key: ListColumnKey; label: string; detail: string };

/** Every pickable column: the fixed ones, then the organization's deal fields. */
export function useListColumnOptions(): ColumnOption[] {
  const { fields } = useDealFields();
  return useMemo(() => [
    ...LIST_COLUMNS.map((column): ColumnOption => ({ key: column.key, label: column.label, detail: column.detail })),
    ...fields.map((field): ColumnOption => ({ key: dealFieldColumnKey(field.key), label: field.name, detail: `Deal field · ${DEAL_FIELD_TYPE_LABELS[field.type]}` })),
  ], [fields]);
}

/**
 * The list's columns as a checklist: the shown ones first, in their order,
 * each with up and down; the hidden ones after, in the registry's order.
 */
export function ListColumnsChecklist({ value, onChange, className }: {
  value: readonly ListColumnKey[];
  onChange: (next: ListColumnKey[]) => void;
  className?: string;
}) {
  const options = useListColumnOptions();
  const shown = new Set(value);
  const rows = [
    ...value.map((key) => options.find((column) => column.key === key)).filter((column): column is ColumnOption => Boolean(column)),
    ...options.filter((column) => !shown.has(column.key)),
  ];
  const toggle = (key: ListColumnKey) => onChange(shown.has(key) ? value.filter((item) => item !== key) : [...value, key]);
  const shift = (key: ListColumnKey, by: -1 | 1) => {
    const from = value.indexOf(key);
    const to = from + by;
    if (from < 0 || to < 0 || to >= value.length) return;
    const next = [...value];
    [next[from], next[to]] = [next[to], next[from]];
    onChange(next);
  };
  const arrow = "flex size-6 shrink-0 items-center justify-center rounded-md text-text-soft-400 outline-none transition hover:bg-bg-soft-200 hover:text-text-sub-600 focus-visible:ring-2 focus-visible:ring-primary-base disabled:pointer-events-none disabled:opacity-30";
  return <ol className={cn("px-1.5", className)}>
    {rows.map((column) => {
      const on = shown.has(column.key);
      const index = value.indexOf(column.key);
      return <li key={column.key} className="group/item flex h-8 items-center gap-2 rounded-md px-1.5 hover:bg-bg-weak-50">
        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2" title={column.detail}>
          <Checkbox.Root checked={on} onCheckedChange={() => toggle(column.key)} />
          <span className={cn("min-w-0 flex-1 truncate text-paragraph-sm", on ? "text-text-strong-950" : "text-text-soft-400")}>{column.label}</span>
        </label>
        {on && <>
          <button type="button" className={arrow} disabled={index === 0} onClick={() => shift(column.key, -1)} aria-label={`Move ${column.label} up`} title="Move up (further left)"><RiArrowUpSLine className="size-4" /></button>
          <button type="button" className={arrow} disabled={index === value.length - 1} onClick={() => shift(column.key, 1)} aria-label={`Move ${column.label} down`} title="Move down (further right)"><RiArrowDownSLine className="size-4" /></button>
        </>}
      </li>;
    })}
  </ol>;
}

/** A "Columns" button opening the checklist (Action required's header). */
export function ListColumnsButton({ value, onChange }: { value: readonly ListColumnKey[]; onChange: (next: ListColumnKey[]) => void }) {
  const total = useListColumnOptions().length;
  return <Popover.Root>
    <Popover.Trigger asChild>
      <Button.Root variant="neutral" mode="stroke" size="xsmall"><Button.Icon as={RiLayoutColumnLine} />Columns</Button.Root>
    </Popover.Trigger>
    <Popover.Content align="end" showArrow={false} sideOffset={8} className="w-64 max-w-[calc(100vw-2rem)] p-0 pb-1.5 pt-3">
      <p className="mb-1 px-3 text-label-xs text-text-soft-400">Columns <span className="tabular-nums">· {value.length} of {total}</span></p>
      <ListColumnsChecklist value={value} onChange={onChange} />
    </Popover.Content>
  </Popover.Root>;
}

const CHANGE_EVENT = "crm-list-columns-change";

/**
 * A column list kept in this browser's localStorage under `key`. Read through
 * useSyncExternalStore so the server render (no storage) shows the default
 * and the stored choice follows without a hydration mismatch.
 */
export function useStoredListColumns(key: string, fallback: readonly ListColumnKey[]) {
  const subscribe = useCallback((notify: () => void) => {
    const onStorage = (event: Event) => { if (!(event instanceof StorageEvent) || event.key === key) notify(); };
    window.addEventListener("storage", onStorage);
    window.addEventListener(CHANGE_EVENT, onStorage);
    return () => { window.removeEventListener("storage", onStorage); window.removeEventListener(CHANGE_EVENT, onStorage); };
  }, [key]);
  const raw = useSyncExternalStore(subscribe, () => {
    try { return window.localStorage.getItem(key); } catch { return null; }
  }, () => null);
  const columns = useMemo(() => {
    if (raw === null) return [...fallback];
    try { return normalizeListColumns(JSON.parse(raw), fallback); } catch { return [...fallback]; }
  }, [raw, fallback]);
  const setColumns = useCallback((next: ListColumnKey[]) => {
    try { window.localStorage.setItem(key, JSON.stringify(next)); } catch { /* private mode: the choice lasts this render only */ }
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }, [key]);
  return [columns, setColumns] as const;
}
