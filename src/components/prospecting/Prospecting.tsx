"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { RiArrowLeftSLine, RiArrowRightSLine, RiBookmarkLine, RiDownloadLine, RiMore2Line, RiSearchLine, RiTable2 } from "@remixicon/react";
import * as Button from "@/components/alignui/button";
import * as Dropdown from "@/components/alignui/dropdown";
import * as Pagination from "@/components/alignui/pagination";
import { Frame, FrameHeader, FramePanel } from "@/components/analytics/kit/Frame";
import { useDialogs } from "@/components/DialogProvider";
import { EmptyState } from "@/components/page/EmptyState";
import { PageHeader } from "@/components/page/PageHeader";
import { serializeCsv, UTF8_BOM } from "@/lib/grid/csv";
import { getIntegrationAction } from "@/lib/integrations/catalog";
import { chooseSuggestionMessage } from "@/lib/prospecting/filters";
import { hasCriteria, prepareFilters, upgradeFilters } from "@/lib/prospecting/searchFilters";
import {
  labels, prospectChoices, searchPrice, spreadsheet,
  type Contact, type Destination, type Filters, type Kind, type Prospect, type Results, type Reveal, type SavedSearch,
} from "@/lib/prospecting/types";
import type { ProspectPicker, SuggestionDraft } from "./FilterInput";
import { request } from "./request";
import { ResultsTable } from "./ResultsTable";
import { SearchFilters } from "./SearchFilters";
import { TableDialog } from "./TableDialog";

function exportCsv(kind: Kind, selected: Prospect[]) {
  const sheet = spreadsheet(kind, selected);
  const csv = serializeCsv([sheet.headers, ...sheet.rows]);
  const url = URL.createObjectURL(new Blob([UTF8_BOM, csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = kind + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function Prospecting({ kind, initial, domains }: { kind: Kind; initial?: SavedSearch; domains?: string }) {
  const dialogs = useDialogs();
  const router = useRouter();
  const [saved, setSaved] = useState(initial);
  const [filters, setFilters] = useState<Filters>(() => upgradeFilters(initial?.filters ?? (domains ? { domains } : {})));
  const [results, setResults] = useState<Results>();
  const [selected, select] = useState(new Set<string>());
  const [busy, setBusy] = useState(false);
  const [choices, setChoices] = useState<ProspectPicker["choices"]>({ people: [], companies: [] });
  const [tables, setTables] = useState<Destination[]>();
  const active = useRef<AbortController | null>(null);
  const pages = useRef(new Map<number, Results>());
  const revealed = useRef(new Map<string, Partial<Prospect>>());
  const pendingSuggestions = useRef(new Map<string, string>());
  const draft: SuggestionDraft = useCallback((id, section) => {
    if (section) pendingSuggestions.current.set(id, section);
    else pendingSuggestions.current.delete(id);
  }, []);
  const picked = results?.rows.filter(row => selected.has(row.id)) ?? [];
  const searchable = hasCriteria(filters);
  const people = kind === "people";
  useEffect(() => () => active.current?.abort(), []);

  async function run(work: (signal: AbortSignal) => Promise<void>) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    try {
      await work(controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) {
        setTables(undefined);
        await dialogs.alert({ title: error instanceof Error ? error.message : "Could not complete the request.", variant: "error" });
      }
    } finally {
      active.current = null;
      setBusy(false);
    }
  }

  function edit(next: Filters) {
    setFilters(next);
    pages.current.clear();
    setResults(undefined);
    select(new Set());
  }

  function requireSelectedSuggestions() {
    const section = pendingSuggestions.current.values().next().value;
    if (section) throw new Error(chooseSuggestionMessage(section));
  }

  async function searchPage(target: Kind, criteria: Filters, page: number, signal: AbortSignal) {
    const checked = prepareFilters(target, criteria);
    if (!checked.ok) throw new Error(checked.message);
    if (!await dialogs.confirm({
      title: "Search " + target + "?", description: "Estimated cost · $" + searchPrice, confirmLabel: "Search",
    }) || signal.aborted) return;
    return request<Results>({ action: "search", kind: target, filters: checked.filters, page }, signal);
  }

  const picker: ProspectPicker = {
    choices,
    search(target, term, done) {
      void run(async signal => {
        const filter = target === "companies" ? "company.names.include" : "person_name.include";
        const data = await searchPage(target, { [filter]: [term] }, 1, signal);
        if (!data) return;
        setChoices(prev => ({ ...prev, [target]: prospectChoices(target, data.rows) }));
        done();
      });
    },
  };

  function search(page = 1, refresh = false) {
    void run(async signal => {
      requireSelectedSuggestions();
      const cached = refresh ? undefined : pages.current.get(page);
      const data = cached ?? await searchPage(kind, filters, page, signal);
      if (!data) return;
      setChoices({
        people: people ? prospectChoices("people", data.rows) : [],
        companies: prospectChoices("companies", data.rows),
      });
      if (refresh) pages.current.clear();
      pages.current.set(page, data);
      setResults({ ...data, rows: data.rows.map(row => ({ ...row, ...revealed.current.get(row.id) })) });
      select(new Set());
    });
  }

  function save() {
    void run(async signal => {
      requireSelectedSuggestions();
      const checked = prepareFilters(kind, filters);
      if (!checked.ok) throw new Error(checked.message);
      const name = await dialogs.prompt({ title: "Save search", label: "Name", defaultValue: saved?.name, confirmLabel: "Save" });
      if (!name || signal.aborted) return;
      const data = await request<SavedSearch>({ action: "save", id: saved?.id, kind, filters: checked.filters, name }, signal);
      setSaved(data);
      router.refresh();
    });
  }

  function reveal(rows: Prospect[], field: Reveal) {
    void run(async signal => {
      const targets = rows.filter(r => !r[field] && (field === "email" ? r.hasEmail : r.hasPhone));
      if (!targets.length) return;
      const price = getIntegrationAction("prospeo", "people." + field + ".person_id")!.price;
      if (!await dialogs.confirm({
        title: "Reveal " + (field === "email" ? "email" : "phone") + " (" + targets.length + ")?",
        description: "Estimated cost · $" + Number((price * targets.length).toFixed(4)), confirmLabel: "Reveal",
      })) return;
      for (const row of targets) {
        if (signal.aborted) return;
        const result = await request<Contact>({ action: "reveal", field, id: row.id }, signal);
        const patch = {
          ...revealed.current.get(row.id),
          ...(result.email && { email: result.email }),
          ...(result.phone && { phone: result.phone }),
          ...(!result[field] && (field === "email" ? { hasEmail: false } : { hasPhone: false })),
        };
        revealed.current.set(row.id, patch);
        setResults(prev => prev && { ...prev, rows: prev.rows.map(r => r.id === row.id ? { ...r, ...patch } : r) });
      }
    });
  }

  function addTable(destination: { id: string } | { name: string }) {
    void run(async signal => {
      const { count, href } = await request<{ count: number; href: string }>({ action: "table", destination, rows: picked, kind }, signal);
      setTables(undefined);
      if (await dialogs.confirm({
        title: count ? count + (count === 1 ? " row added" : " rows added") : "Already in this table",
        confirmLabel: "Open table", cancelLabel: "Done",
      })) router.push(href);
    });
  }

  function addLeads() {
    void run(async signal => {
      const { count } = await request<{ count: number }>({ action: "leads", kind, rows: picked }, signal);
      pages.current.clear();
      if (await dialogs.confirm({
        title: count + " of " + picked.length + " saved to Leads", confirmLabel: "Open Leads", cancelLabel: "Done",
      })) router.push("/leads?tab=" + kind);
    });
  }

  const actions = (
    <>
      {!people && <Button.Root size="small" variant="neutral" mode="stroke" disabled={busy || !picked.some(p => p.domain)}
        onClick={() => router.push("/prospecting/people?domains=" + encodeURIComponent(picked.map(p => p.domain).filter(Boolean).join(", ")))}>
        Find people
      </Button.Root>}
      <Button.Root size="small" disabled={busy} onClick={() => run(async signal => setTables(await request<Destination[]>({ action: "destinations" }, signal)))}>
        <Button.Icon as={RiTable2} />Add to table
      </Button.Root>
      <Dropdown.Root>
        <Dropdown.Trigger asChild>
          <Button.Root aria-label="More actions" variant="neutral" mode="stroke" size="small" disabled={busy}><Button.Icon as={RiMore2Line} /></Button.Root>
        </Dropdown.Trigger>
        <Dropdown.Content align="end">
          {people && <>
            <Dropdown.Item disabled={!picked.some(r => r.hasEmail && !r.email)} onSelect={() => reveal(picked, "email")}>Reveal email</Dropdown.Item>
            <Dropdown.Item disabled={!picked.some(r => r.hasPhone && !r.phone)} onSelect={() => reveal(picked, "phone")}>Reveal phone</Dropdown.Item>
          </>}
          <Dropdown.Item onSelect={addLeads}>Add to Leads</Dropdown.Item>
          <Dropdown.Item onSelect={() => exportCsv(kind, picked)}><Dropdown.ItemIcon as={RiDownloadLine} />Export CSV</Dropdown.Item>
        </Dropdown.Content>
      </Dropdown.Root>
    </>
  );

  return (
    <>
      <div className="grid grid-cols-1 gap-y-4 px-4 py-5 sm:p-6 lg:h-full lg:grid-cols-[16rem_minmax(0,1fr)] lg:grid-rows-[auto_minmax(0,1fr)] lg:gap-0 lg:bg-bg-weak-50 lg:p-0">
        <div className="mb-1 min-w-0 lg:col-start-2 lg:mb-0 lg:px-6 lg:pt-5">
          <PageHeader title={labels[kind]} actions={
            <Button.Root size="small" mode="stroke" variant="neutral" disabled={busy || !searchable} onClick={save}>
              <Button.Icon as={RiBookmarkLine} />{saved ? "Update search" : "Save search"}
            </Button.Root>
          } />
        </div>
        <SearchFilters kind={kind} filters={filters} picker={picker} draft={draft} disabled={busy} change={edit} search={() => search(1, true)} />
        <Frame className="min-h-0 min-w-0 lg:col-start-2 lg:mx-6 lg:my-5">
          <FrameHeader title={picked.length ? picked.length + " selected" : saved?.name ?? "Results"}
            actions={picked.length ? actions : undefined} />
          <FramePanel className="min-h-0 overflow-auto p-0 sm:p-0" aria-busy={busy}>
            {results?.rows.length
              ? <ResultsTable kind={kind} rows={results.rows} selected={selected} select={select} disabled={busy} reveal={reveal} />
              : <EmptyState className="lg:h-full" icon={RiSearchLine} title={busy ? "Loading…" : results ? "No matches" : "Search " + kind} />}
          </FramePanel>
          {results && (
            <nav aria-label="Pagination" className="flex flex-wrap items-center justify-between gap-2 px-3 pb-1 pt-2.5">
              <p className="text-paragraph-sm tabular-nums text-text-sub-600">
                {results.total.toLocaleString("en-US")} results{results.excluded ? " · " + results.excluded + " excluded" : ""}
              </p>
              {results.pages > 1 && <Pagination.Root variant="basic" className="gap-1">
                <Pagination.NavButton aria-label="Previous page" disabled={busy || results.page <= 1} onClick={() => search(results.page - 1)}>
                  <Pagination.NavIcon as={RiArrowLeftSLine} />
                </Pagination.NavButton>
                <span className="px-2 text-paragraph-sm tabular-nums text-text-sub-600">{results.page} / {results.pages}</span>
                <Pagination.NavButton aria-label="Next page" disabled={busy || results.page >= results.pages} onClick={() => search(results.page + 1)}>
                  <Pagination.NavIcon as={RiArrowRightSLine} />
                </Pagination.NavButton>
              </Pagination.Root>}
            </nav>
          )}
        </Frame>
      </div>
      {tables && <TableDialog tables={tables} busy={busy} close={() => setTables(undefined)} add={addTable} />}
    </>
  );
}
