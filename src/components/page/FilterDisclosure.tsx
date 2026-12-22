"use client";

import { useId, useState, type ReactNode } from "react";
import { RiArrowDownSLine, RiCloseLine, RiSearchLine } from "@remixicon/react";
import * as Badge from "@/components/alignui/badge";
import * as Checkbox from "@/components/alignui/checkbox";
import * as Input from "@/components/alignui/input";
import { cn } from "@/utils/cn";

export function FilterDisclosure({ title, count, defaultOpen, clear, children }: {
  title: string; count: number; defaultOpen?: boolean; clear?: () => void; children: ReactNode;
}) {
  const [open, setOpen] = useState(!!defaultOpen);
  return (
    <div className="overflow-hidden rounded-lg ring-1 ring-inset ring-stroke-soft-200">
      <div className="flex items-center">
        <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open}
          className="flex min-h-9 min-w-0 flex-1 items-center justify-between gap-2 px-3 py-1 text-left outline-none transition hover:bg-bg-weak-50 focus-visible:bg-bg-weak-50">
          <span className="text-label-sm text-text-strong-950">{title}</span>
          <span className="flex shrink-0 items-center gap-2">
            {count > 0 && <Badge.Root asChild size="medium" variant="lighter" color="blue">
              <span>{count}{!clear && " selected"}</span>
            </Badge.Root>}
            <RiArrowDownSLine className={cn("size-4 text-text-soft-400 transition-transform", open && "rotate-180")} aria-hidden="true" />
          </span>
        </button>
        {count > 0 && clear && (
          <button type="button" aria-label={"Clear " + title} onClick={clear}
            className="flex size-9 items-center justify-center text-text-sub-600 hover:bg-bg-weak-50">
            <RiCloseLine className="size-4" />
          </button>
        )}
      </div>
      {open && <div className="border-t border-stroke-soft-200">{children}</div>}
    </div>
  );
}

/** A collapsible checklist: the section title with how many are ticked, the options when open. */
export function CollapsibleMultiSelect<T extends { id: string; label: string; subtitle?: string | null }>({
  title,
  options,
  selected,
  onToggle,
  searchable,
  searchValue,
  limit,
  onSearch,
  searchAction,
  showEmpty = true,
}: {
  title: string;
  options: T[];
  selected: string[];
  onToggle: (id: string) => void;
  searchable?: boolean;
  searchValue?: string;
  limit?: number;
  onSearch?: (q: string) => void;
  searchAction?: ReactNode;
  showEmpty?: boolean;
}) {
  const baseId = useId();
  return (
    <FilterDisclosure title={title} count={selected.length}>
      {searchable && (
        <div className="px-2 pt-2">
          <Input.Root size="xsmall">
            <Input.Wrapper>
              {!searchAction && <Input.Icon as={RiSearchLine} />}
              <Input.Input type="search" aria-label={`Search ${title.toLowerCase()}`} placeholder="Search…" value={searchValue} onChange={(e) => onSearch?.(e.target.value)} />
              {searchAction}
            </Input.Wrapper>
          </Input.Root>
        </div>
      )}
      <div className="max-h-44 overflow-y-auto p-1">
        {showEmpty && options.length === 0 && <p className="px-2 py-2 text-paragraph-xs text-text-soft-400">No results</p>}
        {options.map((opt, index) => {
          const id = `${baseId}-${index}`;
          return (
            <label key={opt.id} htmlFor={id} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 transition hover:bg-bg-weak-50">
              <Checkbox.Root id={id} checked={selected.includes(opt.id)}
                disabled={limit != null && selected.length >= limit && !selected.includes(opt.id)}
                onCheckedChange={() => onToggle(opt.id)} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-paragraph-sm text-text-strong-950">{opt.label}</span>
                {opt.subtitle && <span className="block truncate text-paragraph-xs text-text-soft-400">{opt.subtitle}</span>}
              </span>
            </label>
          );
        })}
      </div>
    </FilterDisclosure>
  );
}
