"use client";

import { useMemo, useState } from "react";
import { RiSearchLine } from "@remixicon/react";
import * as Button from "@/components/alignui/button";
import * as Input from "@/components/alignui/input";
import { Frame, FrameHeader, FramePanel } from "@/components/analytics/kit/Frame";
import { FilterDisclosure } from "@/components/page/FilterDisclosure";
import { editFilters, fieldKeys, filterSections, type Filters } from "@/lib/prospecting/filters";
import { hasCriteria } from "@/lib/prospecting/searchFilters";
import type { Kind } from "@/lib/prospecting/types";
import { FilterInput, type ProspectPicker, type SuggestionDraft } from "./FilterInput";

type Props = {
  kind: Kind; filters: Filters; disabled: boolean; picker: ProspectPicker;
  draft: SuggestionDraft;
  change: (filters: Filters) => void; search: () => void;
};

export function SearchFilters({ kind, filters, change, disabled, search, picker, draft }: Props) {
  const [query, setQuery] = useState("");
  const [clears, setClears] = useState<Record<string, number>>({});
  const sections = useMemo(() => filterSections(kind), [kind]);
  const fields = sections.flatMap(section => section.fields);
  const term = query.toLowerCase().trim();
  const matches = sections.filter(section => !term ||
    [section.group, section.label, ...section.fields.map(f => f.label)].some(v => v.toLowerCase().includes(term)));

  function patch(values: Filters) {
    if (!disabled) change(editFilters(filters, fields, values));
  }

  function clear(section?: string) {
    if (!section) {
      setQuery("");
      change({});
    }
    const key = section ?? "*";
    setClears(current => ({ ...current, [key]: (current[key] ?? 0) + 1 }));
  }

  return (
    <aside aria-label="Filters" className="min-h-0 min-w-0 lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:flex lg:flex-col lg:border-r lg:border-stroke-soft-200 lg:bg-bg-white-0">
      <Frame className="lg:contents">
        <FrameHeader title="Filters" actions={
          <>
            {Object.keys(filters).length > 0 && <button type="button" disabled={disabled}
              onClick={() => clear()} className="text-label-sm text-primary-base hover:underline">Clear all</button>}
            <Button.Root type="button" size="small" disabled={disabled || !hasCriteria(filters)} onClick={search}>Search</Button.Root>
          </>
        } />
        <FramePanel className="min-w-0 p-3 sm:p-3 lg:flex lg:min-h-0 lg:flex-col lg:rounded-none lg:border-t lg:border-stroke-soft-200 lg:shadow-none" inert={disabled}>
          <Input.Root size="small" className="shrink-0">
            <Input.Wrapper>
              <Input.Icon as={RiSearchLine} />
              <Input.Input type="search" aria-label="Search filters" placeholder="Search filters" value={query}
                onChange={event => setQuery(event.target.value)} />
            </Input.Wrapper>
          </Input.Root>
          <div className="mt-2 max-h-[42dvh] space-y-2 overflow-y-auto overscroll-contain p-0.5 lg:max-h-none lg:flex-1 lg:wrap-anywhere">
            {!matches.length && <p className="p-2 text-paragraph-sm text-text-sub-600">No results</p>}
            {matches.map((section, index) => {
              const keys = section.fields.flatMap(fieldKeys);
              const count = keys.reduce((total, key) => {
                const value = filters[key];
                return total + (Array.isArray(value) ? value.length : Number(value != null));
              }, 0);
              return (
                <div key={section.label}>
                  {section.group && section.group !== matches[index - 1]?.group &&
                    <h3 className="px-1 pb-2 pt-1 text-label-xs text-text-sub-600">{section.group}</h3>}
                  <FilterDisclosure title={section.label} count={count} defaultOpen={!!count || section === sections[0]}
                    clear={() => {
                      clear(section.label);
                      patch(Object.fromEntries(keys.map(key => [key, undefined])));
                    }}>
                    <div className="space-y-3 p-3">
                      {section.fields.map(field => (!field.when || field.when(filters)) &&
                        <FilterInput key={[field.key, clears["*"], clears[section.label]].join("/")}
                          field={field} filters={filters} change={patch} picker={picker} section={section.label} draft={draft} />)}
                    </div>
                  </FilterDisclosure>
                </div>
              );
            })}
          </div>
        </FramePanel>
      </Frame>
    </aside>
  );
}
