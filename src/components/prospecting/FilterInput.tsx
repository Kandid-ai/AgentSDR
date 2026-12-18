"use client";

import { useEffect, useId, useState } from "react";
import { RiAddLine, RiCloseLine, RiSearchLine } from "@remixicon/react";
import * as Badge from "@/components/alignui/badge";
import * as Button from "@/components/alignui/button";
import * as Input from "@/components/alignui/input";
import * as Select from "@/components/alignui/select";
import * as Textarea from "@/components/alignui/textarea";
import { Check, Field } from "@/components/leads/LeadsFilterPopover";
import { CollapsibleMultiSelect } from "@/components/page/FilterDisclosure";
import {
  maxSuggestionLength, minSuggestionLength, requiresSuggestion,
  type FilterField, type Filters, type Headcount, type ProspectChoice, type Suggestion, type SuggestionType,
} from "@/lib/prospecting/filters";
import type { Kind } from "@/lib/prospecting/types";
import { request } from "./request";

const labels: Record<string, string> = {
  VERIFIED: "Verified", UNAVAILABLE: "No mobile number", CONTAINS: "Contains", EXACT: "Exact", SIMILAR: "Similar",
  contains: "Contains", exact: "Exact", NORMAL: "Normal", LOOSE: "Loose", STRICT: "Strict", SMART: "Smart",
  AND: "All", OR: "Any", any: "Any", all: "All", mba: "MBA", phd: "PhD", smb: "SMB", b2b: "B2B", b2c: "B2C",
  b2b2c: "B2B2C", d2c: "D2C", seo_description: "SEO description", ai_description: "AI description",
  bachelors: "Bachelor’s", masters: "Master’s", midmarket: "Mid-market", non_profit: "Nonprofit",
  products_services: "Products & services", "IT Recruitement": "IT recruitment",
  T1: "High", T2: "Medium", T3: "Broad", true: "Yes", false: "No",
};

function display(value: string | number) {
  const text = String(value);
  return labels[text] ?? (text.charAt(0).toUpperCase() + text.slice(1).replaceAll("_", " "));
}

function Choice({ label, value, options, change, placeholder = "Any", required }: {
  label: string; value?: string | number | boolean; options: readonly (string | number)[];
  change: (v: string) => void; placeholder?: string; required?: boolean;
}) {
  return (
    <Select.Root size="small" value={value == null ? "" : String(value)} onValueChange={change}>
      <Select.Trigger aria-label={label}><Select.Value placeholder={placeholder} /></Select.Trigger>
      <Select.Content>
        {!required && <Select.Item value="">{placeholder}</Select.Item>}
        {options.map(v => <Select.Item key={v} value={String(v)}>{display(v)}</Select.Item>)}
      </Select.Content>
    </Select.Root>
  );
}

function useSuggestions(type: SuggestionType | undefined, term: string, enabled = true) {
  const [result, setResult] = useState<{ type: SuggestionType; term: string; options: Suggestion[]; error?: string }>();
  useEffect(() => {
    if (!enabled || !type || term.length < minSuggestionLength || term.length > maxSuggestionLength) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      request<Suggestion[]>({ action: "suggest", type, term }, controller.signal)
        .then(options => { if (!controller.signal.aborted) setResult({ type, term, options }); })
        .catch(error => {
          if (!controller.signal.aborted) setResult({ type, term, options: [], error: error.message });
        });
    }, 350);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [enabled, term, type]);
  return result?.type === type && result?.term === term ? result : undefined;
}

function Term({ label, value, suggest, change, commit, max = 100, disabled }: {
  label: string; value: string; suggest?: SuggestionType; change: (v: string) => void;
  commit?: () => void; max?: number; disabled?: boolean;
}) {
  const id = useId();
  const [focused, setFocused] = useState(false);
  const term = value.trim();
  const result = useSuggestions(suggest, term, focused);

  return (
    <Input.Root size="small">
      <Input.Wrapper>
        <Input.Input aria-label={label} autoComplete="off" list={suggest ? id : undefined}
          value={value} maxLength={max} disabled={disabled}
          onFocus={() => setFocused(true)} onBlur={() => { setFocused(false); commit?.(); }}
          onKeyDown={e => {
            if (commit && e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              commit();
            }
          }}
          onChange={e => change(e.target.value)} />
        {suggest && <datalist id={id}>{result?.options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</datalist>}
        {commit && <button type="button" aria-label={"Add " + label} disabled={!term}
          className="text-text-sub-600 hover:text-text-strong-950 disabled:text-text-disabled-300"
          onMouseDown={e => e.preventDefault()} onClick={commit}>
          <RiAddLine className="size-4" />
        </button>}
      </Input.Wrapper>
    </Input.Root>
  );
}

function Chips({ values, remove }: { values: string[]; remove: (index: number) => void }) {
  if (!values.length) return null;
  return (
    <div className="flex max-h-32 flex-wrap gap-1 overflow-y-auto">
      {values.map((v, i) => (
        <Badge.Root asChild key={v + i} size="medium" color="gray" variant="lighter" className="max-w-full">
          <button type="button" aria-label={"Remove " + v} onClick={() => remove(i)}>
            <span className="truncate">{v}</span><RiCloseLine className="size-3 shrink-0" />
          </button>
        </Badge.Root>
      ))}
    </div>
  );
}

type ListProps = { field: FilterField; values: string[]; change: (values: string[]) => void };

export type SuggestionDraft = (id: string, section?: string) => void;

function SuggestionPicker({ field, type, values, change, section, draft, single }: ListProps & {
  type: SuggestionType; section: string; draft: SuggestionDraft; single?: boolean;
}) {
  const id = useId();
  const [query, setQuery] = useState("");
  const [names, setNames] = useState(() => new Map<string, string>());
  const result = useSuggestions(type, query.trim());
  useEffect(() => () => draft(id), [draft, id]);

  function toggle(value: string) {
    if (values.includes(value)) {
      change(values.filter(item => item !== value));
      return;
    }
    const option = result?.options.find(item => item.value === value);
    if (!option) return;
    setNames(current => new Map(current).set(value, option.label));
    change(single ? [value] : [...values, value]);
    draft(id);
  }

  return (
    <div className="space-y-1.5">
      <CollapsibleMultiSelect title={field.label} selected={values} onToggle={toggle} searchable
        options={result?.options.map(option => ({
          id: option.value, label: option.label, subtitle: option.label === option.value ? undefined : option.value,
        })) ?? []}
        limit={single ? undefined : field.limit} showEmpty={!!result && !result.error}
        searchValue={query} onSearch={value => {
          setQuery(value.slice(0, maxSuggestionLength));
          draft(id, value.trim() ? section : undefined);
        }} />
      {result?.error && <p role="status" className="text-paragraph-xs text-error-base">{result.error}</p>}
      <Chips values={values.map(value => names.get(value) ?? value)} remove={i => toggle(values[i])} />
    </div>
  );
}

function Terms({ field, values, change }: ListProps) {
  const [typing, setTyping] = useState(false);
  // Keep the last term in the search draft, even before Enter or blur.
  const draft = typing ? values.at(-1) ?? "" : "";
  const selected = typing ? values.slice(0, -1) : values;
  const bulk = field.key.startsWith("company.websites.");
  function commit() {
    if (!typing) return;
    setTyping(false);
    const added = bulk ? draft.split(/[\s,;]+/) : [draft.trim()];
    change([...new Set([...selected, ...added.filter(Boolean)])]);
  }
  return (
    <Field label={field.label}>
      <Term label={field.label} value={draft} max={bulk ? 260000 : field.max} suggest={field.suggest}
        disabled={selected.length >= (field.limit ?? 500)} commit={commit}
        change={v => { setTyping(!!v); change(v ? [...selected, v] : selected); }} />
      <Chips values={selected} remove={i => change(values.filter((_, index) => index !== i))} />
    </Field>
  );
}

export type ProspectPicker = {
  choices: Record<Kind, ProspectChoice[]>;
  search: (kind: Kind, term: string, done: () => void) => void;
};

function Records({ field, kind, values, change, picker }: {
  field: FilterField; kind: Kind; values: (ProspectChoice | string)[];
  change: (values: ProspectChoice[]) => void; picker: ProspectPicker;
}) {
  const [query, setQuery] = useState("");
  const [searched, setSearched] = useState(false);
  const term = query.trim();
  const choices = new Map(picker.choices[kind].map(choice => [choice.id, choice]));
  const selected = values.map((item, index) => {
    if (typeof item !== "string") return item;
    return choices.get(item) ?? { id: item, label: (kind === "people" ? "Person " : "Company ") + (index + 1) };
  });
  for (const choice of selected) choices.set(choice.id, choice);
  const options = [...choices.values()].filter(choice => choice.label.toLowerCase().includes(term.toLowerCase()));
  function toggle(id: string) {
    if (selected.some(item => item.id === id)) change(selected.filter(item => item.id !== id));
    else change([...selected, choices.get(id)!]);
  }
  return (
    <form className="space-y-1.5" onSubmit={event => {
      event.preventDefault();
      if (term) picker.search(kind, term, () => { setQuery(""); setSearched(true); });
    }}>
      <CollapsibleMultiSelect title={field.label} options={options} selected={selected.map(item => item.id)} onToggle={toggle}
        searchable searchValue={query} onSearch={setQuery} limit={field.limit} showEmpty={searched && !term}
        searchAction={
          <button type="submit" disabled={!term} aria-label={"Search " + kind}
            className="text-text-sub-600 hover:text-text-strong-950 disabled:text-text-disabled-300">
            <RiSearchLine className="size-4" />
          </button>
        } />
      <Chips values={selected.map(item => item.label)} remove={i => toggle(selected[i].id)} />
    </form>
  );
}

function Options({ field, values, change }: ListProps) {
  const id = useId();
  const [query, setQuery] = useState("");
  const options = field.options!.map(v => ({ id: String(v), label: display(v) }));
  function toggle(v: string) {
    change(values.includes(v) ? values.filter(item => item !== v) : [...values, v]);
  }
  if (options.length <= 5) return (
    <Field label={field.label}>
      {options.map(o => <Check key={o.id} id={id + o.id} label={o.label} checked={values.includes(o.id)} onChange={() => toggle(o.id)} />)}
    </Field>
  );
  return (
    <div className="space-y-1.5">
      <CollapsibleMultiSelect title={field.label} selected={values} onToggle={toggle}
        searchable={options.length > 10} onSearch={setQuery} searchValue={query} limit={field.limit}
        options={options.filter(o => o.label.toLowerCase().includes(query.trim().toLowerCase()))} />
      <Chips values={values.map(display)} remove={i => toggle(values[i])} />
    </div>
  );
}

function NumberInput({ label, value, change, min, max, decimal, placeholder }: {
  label: string; value?: number; change: (v?: number) => void; min?: number; max?: number; decimal?: boolean; placeholder?: string;
}) {
  return (
    <Input.Root size="small"><Input.Wrapper>
      <Input.Input type="number" aria-label={label} min={min} max={max} step={decimal ? "any" : 1}
        placeholder={placeholder} value={value ?? ""} onChange={e => change(e.target.value ? Number(e.target.value) : undefined)} />
    </Input.Wrapper></Input.Root>
  );
}

function Headcounts({ field, rows, change, section, draft }: {
  field: FilterField; rows: Headcount[]; change: (rows: Headcount[]) => void; section: string; draft: SuggestionDraft;
}) {
  function update(index: number, patch: Partial<Headcount>) {
    change(rows.map((row, i) => i === index ? { ...row, ...patch } : row));
  }
  return (
    <Field label={field.label}>
      {rows.map((row, i) => (
        <div key={i} className="space-y-2 pb-2">
          <div className="flex items-center gap-1">
            <div className="min-w-0 flex-1">
              {field.options
                ? <Choice label={field.label} options={field.options} value={row.name} change={name => update(i, { name })} placeholder="Select" />
                : requiresSuggestion(field.suggest)
                  ? <SuggestionPicker key={rows.length} field={field} type={field.suggest} section={section} draft={draft}
                      values={row.name ? [row.name] : []} change={([name = ""]) => update(i, { name })} single />
                  : <Term label={field.label} value={row.name} suggest={field.suggest} change={name => update(i, { name })} />}
            </div>
            <Button.Root type="button" variant="neutral" mode="ghost" size="xsmall" aria-label={"Remove " + field.label}
              onClick={() => change(rows.filter((_, index) => index !== i))}><Button.Icon as={RiCloseLine} /></Button.Root>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <NumberInput label="Min employees" value={row.min} min={0} max={field.max} placeholder="Min" change={min => update(i, { min })} />
            <NumberInput label="Max employees" value={row.max} min={0} max={field.max} placeholder="Max" change={max => update(i, { max })} />
          </div>
        </div>
      ))}
      {rows.length < 10 && <Button.Root type="button" variant="neutral" mode="stroke" size="xsmall" onClick={() => change([...rows, { name: "" }])}>
        <Button.Icon as={RiAddLine} />Add {field.label.toLowerCase()}
      </Button.Root>}
    </Field>
  );
}

export function FilterInput({ field, filters, change, picker, section, draft }: {
  field: FilterField; filters: Filters; change: (patch: Filters) => void; picker: ProspectPicker;
  section: string; draft: SuggestionDraft;
}) {
  const id = useId();
  const { key, end, label, type } = field;
  const value = filters[key];
  const set = (next: Filters[string]) => change({ [key]: next });
  if (type === "check") {
    const fallback = field.fallback ?? false;
    return <Check id={id} label={label} checked={Boolean(value ?? fallback)} onChange={v => set(v === fallback ? undefined : v)} />;
  }
  if (type === "flag") return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-paragraph-sm text-text-strong-950">{label}</span>
      <div className="w-24 shrink-0">
        <Choice label={label} value={value as boolean} options={["true", "false"]} change={v => set(v ? v === "true" : undefined)} />
      </div>
    </div>
  );
  if (type === "list") {
    if (field.reference) return (
      <Records field={field} kind={field.reference} values={(value ?? []) as (ProspectChoice | string)[]} picker={picker}
        change={items => set(items.length ? items : undefined)} />
    );
    const props: ListProps = { field, values: (value ?? []) as string[], change: values => set(values.length ? values : undefined) };
    if (requiresSuggestion(field.suggest)) return <SuggestionPicker {...props} type={field.suggest} section={section} draft={draft} />;
    const List = field.options ? Options : Terms;
    return <List {...props} />;
  }
  if (type === "headcount") return (
    <Headcounts field={field} rows={(value ?? []) as Headcount[]} section={section} draft={draft}
      change={rows => set(rows.length ? rows : undefined)} />
  );
  if (type === "expression") return (
    <Field label={label}><Textarea.Root rows={3} aria-label={label} maxLength={field.max} value={String(value ?? "")}
      onChange={e => set(e.target.value || undefined)} /></Field>
  );
  if (type === "text") return (
    <Field label={label}><Term label={label} value={String(value ?? "")} max={field.max} suggest={field.suggest} change={v => set(v || undefined)} /></Field>
  );

  function control(path: string, placeholder?: string) {
    const name = placeholder ? placeholder + " " + label.toLowerCase() : label;
    if (field.options) {
      const options = field.options;
      const selected = filters[path] ?? field.fallback;
      return <Choice label={name} value={selected as string | number} options={options}
        required={field.fallback != null} placeholder={placeholder}
        change={v => change({ [path]: options.find(o => String(o) === v && o !== field.fallback) })} />;
    }
    return <NumberInput label={name} value={filters[path] as number | undefined} min={field.min} max={field.max}
      decimal={field.decimal} placeholder={placeholder} change={v => change({ [path]: v })} />;
  }
  return (
    <Field label={label}>
      {end ? <div className="grid grid-cols-2 gap-2">{control(key, "Min")}{control(end, "Max")}</div> : control(key)}
    </Field>
  );
}
