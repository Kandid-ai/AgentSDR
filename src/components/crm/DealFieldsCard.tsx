"use client";

import { useState } from "react";
import { RiPencilLine } from "@remixicon/react";
import { Frame, FrameHeader, FramePanel } from "@/components/analytics/kit/Frame";
import {
  DEFAULT_DEAL_CURRENCY,
  formatDealFieldValue,
  hasDealFieldValue,
  parseDealFieldValue,
  type DealField,
  type DealFieldValue,
  type DealFieldValues,
  type RecordFieldsResponse,
} from "@/lib/crm/dealFields";
import { cn } from "@/utils/cn";
import { crmFetch, errorMessage } from "./crm-utils";
import { fieldClass } from "./CrmLayout";

const CLEAR = "__clear__";

function currencySymbol(currency: string): string {
  try {
    return new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", { style: "currency", currency })
      .formatToParts(0).find((part) => part.type === "currency")?.value ?? currency;
  } catch {
    return currency;
  }
}

/** The record's deal fields (Store URL, Plan, Monthly value…), each edited in place. */
export function DealFieldsCard({ recordId, fields, values, onChange, onSaved }: {
  recordId: string;
  fields: DealField[];
  values: DealFieldValues;
  /** The record's full values after a change (optimistic first, then the server's). */
  onChange: (custom: DealFieldValues) => void;
  /** After the server accepted a write. */
  onSaved?: () => void;
}) {
  if (!fields.length) return null;

  const save = async (field: DealField, value: DealFieldValue | null): Promise<string | null> => {
    const before = values;
    const optimistic: DealFieldValues = { ...values };
    if (value === null) delete optimistic[field.key];
    else optimistic[field.key] = value;
    onChange(optimistic);
    try {
      const result = await crmFetch<RecordFieldsResponse>(`/records/${recordId}/fields`, {
        method: "PATCH",
        body: JSON.stringify({ values: { [field.key]: value } }),
      });
      onChange(result.custom);
      onSaved?.();
      return null;
    } catch (cause) {
      onChange(before);
      return errorMessage(cause);
    }
  };

  return <Frame>
    <FrameHeader title="Deal" description="Details of this customer's deal." />
    <FramePanel className="p-0 sm:p-0">
      <ul className="divide-y divide-stroke-soft-200">
        {fields.map((field) => <FieldRow key={field.key} field={field} value={values[field.key]} onSave={(value) => save(field, value)} />)}
      </ul>
    </FramePanel>
  </Frame>;
}

function FieldRow({ field, value, onSave }: {
  field: DealField;
  value: DealFieldValue | undefined;
  onSave: (value: DealFieldValue | null) => Promise<string | null>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const filled = hasDealFieldValue(value);
  const display = formatDealFieldValue(field, value);

  const start = () => {
    setDraft(filled ? String(value) : "");
    setError("");
    setEditing(true);
  };
  const cancel = () => { setEditing(false); setError(""); };

  const commit = (raw: string) => {
    const parsed = parseDealFieldValue(field, raw);
    if (!parsed.ok) { setError(parsed.error); return; }
    const unchanged = parsed.value === null ? !filled : parsed.value === value;
    setEditing(false);
    setError("");
    if (unchanged) return;
    void onSave(parsed.value).then((failure) => {
      if (failure) { setDraft(raw); setError(failure); setEditing(true); }
    });
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") { event.preventDefault(); cancel(); return; }
    if (field.type === "long_text") {
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); commit(draft); }
    } else if (event.key === "Enter") {
      event.preventDefault();
      commit(draft);
    }
  };

  const symbol = field.type === "money" ? currencySymbol(field.config.currency ?? DEFAULT_DEAL_CURRENCY) : null;
  const common = {
    autoFocus: true,
    value: draft,
    "aria-label": field.name,
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => { setDraft(event.target.value); if (error) setError(""); },
    onBlur: () => commit(draft),
    onKeyDown,
  };

  let editor: React.ReactNode;
  if (field.type === "select") {
    editor = <select
      autoFocus
      aria-label={field.name}
      value={draft}
      className={fieldClass}
      onChange={(event) => commit(event.target.value === CLEAR ? "" : event.target.value)}
      onBlur={cancel}
      onKeyDown={(event) => { if (event.key === "Escape") cancel(); }}
    >
      {!filled && <option value="" disabled>Choose…</option>}
      {(field.config.options ?? []).map((option) => <option key={option} value={option}>{option}</option>)}
      {filled && <option value={CLEAR}>Clear</option>}
    </select>;
  } else if (field.type === "long_text") {
    editor = <textarea {...common} rows={3} className={cn(fieldClass, "resize-y")} />;
  } else if (symbol !== null) {
    editor = <div className="flex items-center gap-2"><span className="text-paragraph-sm text-text-sub-600">{symbol}</span><input {...common} type="number" step="any" className={fieldClass} /></div>;
  } else {
    const type = field.type === "number" ? "number" : field.type === "date" ? "date" : field.type === "url" ? "url" : "text";
    editor = <input {...common} type={type} step={field.type === "number" ? "any" : undefined} className={fieldClass} />;
  }

  return <li className="px-4 py-2.5">
    <div className="flex items-start gap-3">
      <span className="w-32 shrink-0 pt-0.5 text-label-xs text-text-sub-600" title={field.name}><span className="line-clamp-2">{field.name}</span></span>
      <div className="min-w-0 flex-1">
        {editing ? editor : <div className="group flex items-start gap-2">
          {!filled
            ? <button type="button" onClick={start} className="text-paragraph-sm text-text-soft-400 hover:text-text-strong-950">— Add</button>
            : field.type === "url" && typeof value === "string"
            ? <a href={value} target="_blank" rel="noopener noreferrer" className="min-w-0 break-all text-paragraph-sm text-information-base underline-offset-2 hover:underline">{display}</a>
            : <button type="button" onClick={start} className="min-w-0 whitespace-pre-wrap break-words text-left text-paragraph-sm text-text-strong-950">{display}</button>}
          {filled && <button type="button" onClick={start} aria-label={`Edit ${field.name}`} className="mt-0.5 shrink-0 text-text-soft-400 opacity-0 transition hover:text-text-strong-950 focus:opacity-100 group-hover:opacity-100"><RiPencilLine className="size-3.5" aria-hidden="true" /></button>}
        </div>}
        {error && <p role="alert" className="mt-1 text-paragraph-xs text-error-base">{error}</p>}
      </div>
    </div>
  </li>;
}
