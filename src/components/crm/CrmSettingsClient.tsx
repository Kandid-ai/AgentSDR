"use client";
/* eslint-disable react-hooks/set-state-in-effect */

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  RiAddLine,
  RiArrowDownSLine,
  RiArrowGoBackLine,
  RiDeleteBinLine,
  RiEditLine,
  RiMoreLine,
  RiPriceTag3Line,
  RiRouteLine,
} from "@remixicon/react";
import * as Badge from "@/components/alignui/badge";
import * as Button from "@/components/alignui/button";
import * as Dropdown from "@/components/alignui/dropdown";
import * as Input from "@/components/alignui/input";
import * as Modal from "@/components/alignui/modal";
import * as Select from "@/components/alignui/select";
import * as Table from "@/components/alignui/table";
import * as Textarea from "@/components/alignui/textarea";
import { Frame, FrameHeader, FramePanel } from "@/components/analytics/kit/Frame";
import { CRM_CATEGORY_COLOR } from "@/components/analytics/theme";
import { BookingLinkField } from "@/components/calling/ai/BookingLinkField";
import { EmptyState } from "@/components/page/EmptyState";
import { Callout, Field } from "@/components/settings/SettingsKit";
import { CategoriesSkeleton } from "@/components/settings/SettingsSkeletons";
import { cn } from "@/utils/cn";
import { useDialogs } from "@/components/DialogProvider";
import type { CrmPipelinesResponse, CrmPipelineSummary } from "@/lib/crm/pipelineTypes";
import { PipelineBar, StageAutomationDialog } from "./PipelineSettings";
import { SEQUENCE_GROUP_LABEL, SEQUENCE_GROUP_ORDER, sequenceGroupKey } from "./CrmSequencesClient";
import { parseStaleAfterDays, STALE_AFTER_DAYS_MAX } from "@/lib/crm/dealFields";
import { useMembers, usePipelineCategories } from "./PipelineControls";
import { BOOKING_LINK_TOKEN, parseBookingUrl } from "@/lib/crm/bookingLinkToken";
import { CASE_STUDY_LINK_TOKEN, parseCaseStudyUrl } from "@/lib/crm/caseStudyLinkToken";
import { TextField } from "@/components/calls/fields";
import {
  asList,
  asObject,
  CATEGORY_LABELS,
  crmFetch,
  errorMessage,
} from "./crm-utils";

type Category = Record<string, unknown>;
type Sequence = Record<string, unknown>;
type CategoryKey = "interested" | "not_interested" | "customer" | "other";

const categories: readonly CategoryKey[] = [
  "interested",
  "not_interested",
  "customer",
  "other",
];

function itemId(item: Category) {
  return String(item.id ?? "");
}

function categoryKey(item: Category) {
  return String(item.categoryKey ?? item.category_key ?? "");
}

function classificationDescription(item: Category) {
  return String(item.classificationGuidance ?? item.description ?? "");
}

function sequenceIsAssignable(sequence: Sequence) {
  return sequence.status === "active" && Boolean(
    sequence.latestPublishedVersionId ?? sequence.latest_published_version_id,
  );
}

/** The pipeline's booking page: what `{{booking_link}}` in a CRM message becomes. */
function BookingLinkSection() {
  const [saved, setSaved] = useState<string | null>(null);
  const [value, setValue] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [justSaved, setJustSaved] = useState(false);

  useEffect(() => {
    let live = true;
    crmFetch<{ bookingUrl?: string | null }>("/settings/booking-link")
      .then((result) => {
        if (!live) return;
        const url = result.bookingUrl ?? null;
        setSaved(url);
        setValue(url ?? "");
        setLoaded(true);
      })
      .catch((cause) => { if (live) { setError(errorMessage(cause)); setLoaded(true); } });
    return () => { live = false; };
  }, []);

  const save = async () => {
    setError("");
    setJustSaved(false);
    const trimmed = value.trim();
    if (trimmed) {
      const parsed = parseBookingUrl(trimmed);
      if (!parsed.ok) { setError(parsed.error); return; }
    }
    setBusy(true);
    try {
      const result = await crmFetch<{ bookingUrl?: string | null }>("/settings/booking-link", {
        method: "PUT",
        body: JSON.stringify({ bookingUrl: trimmed || null }),
      });
      const url = result.bookingUrl ?? null;
      setSaved(url);
      setValue(url ?? "");
      setJustSaved(true);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const dirty = value.trim() !== (saved ?? "");

  return (
    <Frame>
      <FrameHeader
        title="Booking link"
        description={<>Write {BOOKING_LINK_TOKEN} in a CRM message (or let the AI draft do it) and it becomes this booking page with the lead&apos;s own code, so AgentSDR sees when they book. A link to this Cal.com page pasted by hand gets the code too.</>}
      />
      <FramePanel className="space-y-3 p-4 sm:p-4">
        {!loaded ? (
          <p className="text-paragraph-sm text-text-sub-600">Loading…</p>
        ) : (
          <>
            <BookingLinkField label="Booking page" value={value} onChange={(next) => { setValue(next); setJustSaved(false); }} />
            {!saved && (
              <Callout tone="warning">
                No booking link is set, so messages containing {BOOKING_LINK_TOKEN} cannot be sent until it is.
              </Callout>
            )}
            {error && <Callout tone="error">{error}</Callout>}
            <div className="flex items-center gap-3">
              <Button.Root variant="primary" mode="filled" size="small" onClick={() => void save()} disabled={busy || !dirty}>
                {busy ? "Saving…" : "Save"}
              </Button.Root>
              {justSaved && !error && <span role="status" className="text-paragraph-xs text-success-base">Saved</span>}
            </div>
          </>
        )}
      </FramePanel>
    </Frame>
  );
}

/** The pipeline's case study page: what `{{case_study_link}}` in a CRM message becomes. */
function CaseStudyLinkSection() {
  const [saved, setSaved] = useState<string | null>(null);
  const [value, setValue] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [justSaved, setJustSaved] = useState(false);

  useEffect(() => {
    let live = true;
    crmFetch<{ caseStudyUrl?: string | null }>("/settings/case-study-link")
      .then((result) => {
        if (!live) return;
        const url = result.caseStudyUrl ?? null;
        setSaved(url);
        setValue(url ?? "");
        setLoaded(true);
      })
      .catch((cause) => { if (live) { setError(errorMessage(cause)); setLoaded(true); } });
    return () => { live = false; };
  }, []);

  const save = async () => {
    setError("");
    setJustSaved(false);
    const trimmed = value.trim();
    if (trimmed) {
      const parsed = parseCaseStudyUrl(trimmed);
      if (!parsed.ok) { setError(parsed.error); return; }
    }
    setBusy(true);
    try {
      const result = await crmFetch<{ caseStudyUrl?: string | null }>("/settings/case-study-link", {
        method: "PUT",
        body: JSON.stringify({ caseStudyUrl: trimmed || null }),
      });
      const url = result.caseStudyUrl ?? null;
      setSaved(url);
      setValue(url ?? "");
      setJustSaved(true);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const dirty = value.trim() !== (saved ?? "");

  return (
    <Frame>
      <FrameHeader
        title="Case study page"
        description={<>Write {CASE_STUDY_LINK_TOKEN} in a CRM message (or let the AI draft do it) and it becomes this page with the lead&apos;s own code, so a booking made from the page shows up on their record.</>}
      />
      <FramePanel className="space-y-3 p-4 sm:p-4">
        {!loaded ? (
          <p className="text-paragraph-sm text-text-sub-600">Loading…</p>
        ) : (
          <>
            <TextField label="Case study page" value={value} placeholder="https://kandid.ai/dynamic-storefront" onChange={(next) => { setValue(next); setJustSaved(false); }} />
            {!saved && (
              <Callout tone="warning">
                No case study page is set, so messages containing {CASE_STUDY_LINK_TOKEN} cannot be sent until it is.
              </Callout>
            )}
            {error && <Callout tone="error">{error}</Callout>}
            <div className="flex items-center gap-3">
              <Button.Root variant="primary" mode="filled" size="small" onClick={() => void save()} disabled={busy || !dirty}>
                {busy ? "Saving…" : "Save"}
              </Button.Root>
              {justSaved && !error && <span role="status" className="text-paragraph-xs text-success-base">Saved</span>}
            </div>
          </>
        )}
      </FramePanel>
    </Frame>
  );
}

/** What the add/edit dialog is open for. */
type Editor =
  | { mode: "add"; category: CategoryKey }
  | { mode: "edit"; item: Category };

export default function CrmSettingsClient() {
  const dialogs = useDialogs();
  const [items, setItems] = useState<Category[]>([]);
  const [sequences, setSequences] = useState<Sequence[]>([]);
  const [pipelineId, setPipelineId] = useState("");
  const [pipelines, setPipelines] = useState<CrmPipelineSummary[]>([]);
  const [pipelinesLoaded, setPipelinesLoaded] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const [automationFor, setAutomationFor] = useState<Category | null>(null);
  const members = useMembers();
  const stageLists = usePipelineCategories(pipelines);
  const handoffNames = useMemo(() => {
    const names = new Map<string, string>();
    for (const pipeline of pipelines) {
      for (const category of stageLists.byPipeline.get(pipeline.id) ?? []) {
        for (const sub of asList<Category>(category.subcategories)) names.set(String(sub.id), `${pipeline.name} · ${String(sub.name)}`);
      }
    }
    return names;
  }, [pipelines, stageLists.byPipeline]);
  const handoffLabel = (item: Category) => item.handoffSubcategoryId ? handoffNames.get(String(item.handoffSubcategoryId)) ?? "Another pipeline" : null;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editor, setEditor] = useState<Editor | null>(null);
  // Each category is a collapsed section until clicked, so the page reads as
  // four rows rather than one long table.
  const [openCategories, setOpenCategories] = useState<ReadonlySet<CategoryKey>>(() => new Set());
  const toggleCategory = (category: CategoryKey) =>
    setOpenCategories((current) => {
      const next = new Set(current);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      return next;
    });
  const [busyKey, setBusyKey] = useState("");

  /** The pipeline tabs; `select` opens that one, else the open tab stays (or the default opens first). */
  const loadPipelines = useCallback(async (select?: string) => {
    try {
      const result = await crmFetch<CrmPipelinesResponse>("/pipelines");
      const list = asList<CrmPipelineSummary>(result, ["pipelines"]).filter((item) => item.active !== false).sort((a, b) => a.position - b.position);
      setPipelines(list);
      setSelectedId((current) => select && list.some((item) => item.id === select) ? select : current && list.some((item) => item.id === current) ? current : (list.find((item) => item.isDefault) ?? list[0])?.id ?? "");
    } catch { /* without pipelines the page shows the default one, as before */ } finally { setPipelinesLoaded(true); }
  }, []);
  useEffect(() => { void loadPipelines(); }, [loadPipelines]);

  const load = useCallback(async (showLoading = true) => {
    if (showLoading) setLoading(true);
    setError("");
    try {
      const [categoryResult, sequenceResult] = await Promise.all([
        crmFetch(selectedId ? `/categories?pipelineId=${encodeURIComponent(selectedId)}` : "/categories"),
        crmFetch("/sequences?includeArchived=true"),
      ]);
      const config = asObject(categoryResult);
      setPipelineId(String(config.pipelineId ?? ""));
      setItems(
        asList<Category>(config.categories).flatMap((category) =>
          asList<Category>(category.subcategories).map((item) => ({
            ...item,
            categoryKey: item.categoryKey ?? category.key,
          })),
        ),
      );
      setSequences(asList(sequenceResult, ["sequences"]));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      if (showLoading) setLoading(false);
    }
  }, [selectedId]);

  useEffect(() => {
    if (pipelinesLoaded) void load();
  }, [load, pipelinesLoaded]);

  const openAdd = (category: CategoryKey) => {
    setOpenCategories((current) => new Set(current).add(category));
    setEditor({ mode: "add", category });
    setError("");
  };

  /**
   * Creates or updates a subcategory. Returns an error for the dialog to show,
   * or null once saved. Empty stage means "not a funnel stage" (stageRank:
   * null), the same as a subcategory like Out of Office that the AI should
   * never treat as forward progress.
   */
  const submit = async (values: { name: string; description: string; stageRank: string }): Promise<string | null> => {
    if (!editor) return null;
    const description = values.description.trim() || null;
    const stageRank = values.stageRank.trim() ? Number(values.stageRank) : null;
    try {
      if (editor.mode === "add") {
        if (!pipelineId) return "No default CRM pipeline is configured yet.";
        setBusyKey(`create:${editor.category}`);
        await crmFetch("/subcategories", {
          method: "POST",
          body: JSON.stringify({
            pipelineId: selectedId || pipelineId,
            categoryKey: editor.category,
            name: values.name.trim(),
            description,
            classificationGuidance: description,
            reviewRequired: false,
            sortOrder: 0,
            stageRank,
          }),
        });
      } else {
        const id = itemId(editor.item);
        setBusyKey(`edit:${id}`);
        await crmFetch(`/subcategories/${id}`, {
          method: "PATCH",
          body: JSON.stringify({
            name: values.name.trim(),
            classificationGuidance: description,
            stageRank,
          }),
        });
      }
      setEditor(null);
      await load(false);
      return null;
    } catch (cause) {
      return errorMessage(cause);
    } finally {
      setBusyKey("");
    }
  };

  const setActive = async (item: Category, active: boolean) => {
    const id = itemId(item);
    setBusyKey(`active:${id}`);
    setError("");
    try {
      await crmFetch(`/subcategories/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ active }),
      });
      await load(false);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusyKey("");
    }
  };

  const remove = async (item: Category) => {
    const id = itemId(item);
    if (!id) return;
    const name = String(item.name ?? "This subcategory");
    const confirmed = await dialogs.confirm({
      title: "Delete subcategory?",
      description: `“${name}” will be permanently deleted along with its sequence assignment. Subcategories still holding CRM records or classification history cannot be deleted.`,
      confirmLabel: "Delete subcategory",
      variant: "error",
    });
    if (!confirmed) return;
    setBusyKey(`delete:${id}`);
    setError("");
    try {
      await crmFetch(`/subcategories/${id}`, { method: "DELETE" });
      await load(false);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusyKey("");
    }
  };

  const assign = async (item: Category, sequenceId: string) => {
    const id = itemId(item);
    setBusyKey(`sequence:${id}`);
    setError("");
    try {
      await crmFetch(`/subcategories/${id}/sequence`, {
        method: "PUT",
        body: JSON.stringify({ sequenceId: sequenceId || null }),
      });
      setItems((current) => current.map((entry) =>
        itemId(entry) === id ? { ...entry, sequenceId: sequenceId || null } : entry,
      ));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusyKey("");
    }
  };

  const allOpen = categories.every((c) => openCategories.has(c));

  return (
    <div className="space-y-4">
      <BookingLinkSection />
      <CaseStudyLinkSection />
      {pipelines.length > 0 && <PipelineBar
        pipelines={pipelines}
        selectedId={selectedId}
        onSelect={setSelectedId}
        members={members}
        onChanged={async (select) => { await loadPipelines(select); }}
        onError={setError}
      />}
      {error && (
        <Callout
          tone="error"
          action={<Button.Root variant="neutral" mode="stroke" size="xsmall" onClick={() => void load()}>Try again</Button.Root>}
        >
          {error}
        </Callout>
      )}
      {!pipelineId && !loading && !error && (
        <Callout tone="warning" title="No CRM pipeline yet">
          Subcategories belong to the default CRM pipeline, and none is configured yet.
        </Callout>
      )}

      {loading ? (
        <CategoriesSkeleton />
      ) : error && items.length === 0 ? null : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-paragraph-xs text-text-sub-600">
              {items.filter((i) => i.active !== false).length} active subcategories across {categories.length} categories
            </p>
            <Button.Root
              variant="neutral"
              mode="ghost"
              size="xsmall"
              onClick={() => setOpenCategories(allOpen ? new Set() : new Set(categories))}
            >
              {allOpen ? "Collapse all" : "Expand all"}
            </Button.Root>
          </div>
          {categories.map((category) => (
            <CategorySection
              key={category}
              category={category}
              items={items.filter((item) => categoryKey(item) === category)}
              sequences={sequences}
              pipelineReady={Boolean(pipelineId)}
              open={openCategories.has(category)}
              onToggle={() => toggleCategory(category)}
              busyKey={busyKey}
              onAdd={() => openAdd(category)}
              onEdit={(item) => setEditor({ mode: "edit", item })}
              onAutomation={setAutomationFor}
              handoffLabel={handoffLabel}
              onSetActive={setActive}
              onDelete={remove}
              onAssign={assign}
              onReload={() => load(false)}
            />
          ))}
        </>
      )}

      {automationFor && (
        <StageAutomationDialog
          key={itemId(automationFor)}
          stage={automationFor}
          pipelines={pipelines}
          currentPipelineId={selectedId || pipelineId}
          onClose={() => setAutomationFor(null)}
          onChanged={() => load(false)}
        />
      )}

      {editor && (
        <SubcategoryDialog
          key={editor.mode === "add" ? `add:${editor.category}` : `edit:${itemId(editor.item)}`}
          editor={editor}
          busy={Boolean(busyKey)}
          onClose={() => setEditor(null)}
          onSubmit={submit}
        />
      )}
    </div>
  );
}

function CategorySection({
  category,
  items,
  sequences,
  pipelineReady,
  open,
  onToggle,
  busyKey,
  onAdd,
  onEdit,
  onAutomation,
  handoffLabel,
  onSetActive,
  onDelete,
  onAssign,
  onReload,
}: {
  onAutomation: (item: Category) => void;
  handoffLabel: (item: Category) => string | null;
  /** A row saved a setting of its own (quiet days): re-read the stages. */
  onReload: () => void;
  category: CategoryKey;
  items: Category[];
  sequences: Sequence[];
  pipelineReady: boolean;
  open: boolean;
  onToggle: () => void;
  busyKey: string;
  onAdd: () => void;
  onEdit: (item: Category) => void;
  onSetActive: (item: Category, active: boolean) => Promise<void>;
  onDelete: (item: Category) => Promise<void>;
  onAssign: (item: Category, sequenceId: string) => Promise<void>;
}) {
  const activeCount = items.filter((item) => item.active !== false).length;
  const archivedCount = items.length - activeCount;
  const withSequence = items.filter((item) => item.active !== false && (item.sequenceId ?? item.sequence_id)).length;
  const panelId = `crm-category-${category}`;

  return (
    <Frame>
      <div className="flex items-center gap-2 py-1 pl-1 pr-3">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-controls={panelId}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-3 py-2.5 text-left outline-none transition hover:bg-bg-white-0 focus-visible:ring-2 focus-visible:ring-primary-base"
        >
          <RiArrowDownSLine
            aria-hidden="true"
            className={cn("size-5 shrink-0 text-text-soft-400 transition-transform duration-200", !open && "-rotate-90")}
          />
          <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: CRM_CATEGORY_COLOR[category] }} />
          <span className="min-w-0">
            <span className="block text-label-sm text-text-strong-950">{CATEGORY_LABELS[category]}</span>
            <span className="block truncate text-paragraph-xs text-text-sub-600">
              {activeCount} subcategor{activeCount === 1 ? "y" : "ies"}
              {activeCount > 0 && ` · ${withSequence} with a sequence`}
              {archivedCount > 0 && ` · ${archivedCount} archived`}
            </span>
          </span>
        </button>
        <Button.Root
          variant="neutral"
          mode="stroke"
          size="xsmall"
          className="shrink-0"
          disabled={!pipelineReady || Boolean(busyKey)}
          onClick={onAdd}
          aria-label={`Add a ${CATEGORY_LABELS[category]} subcategory`}
        >
          <Button.Icon as={RiAddLine} />
          <span className="hidden sm:inline">Add subcategory</span>
          <span className="sm:hidden">Add</span>
        </Button.Root>
      </div>

      {open && (
        <FramePanel id={panelId} className="overflow-x-auto p-2 sm:p-2">
          {items.length === 0 ? (
            <EmptyState
              compact
              icon={RiPriceTag3Line}
              title={`No ${CATEGORY_LABELS[category].toLowerCase()} subcategories yet`}
              description="Add one to define how replies are classified and which sequence follows."
            />
          ) : (
            <Table.Root className="min-w-200 [&>table]:table-fixed">
              <caption className="sr-only">{CATEGORY_LABELS[category]} subcategories and their sequences</caption>
              <Table.Header>
                <Table.Row>
                  <Table.Head scope="col" className="px-4">Subcategory</Table.Head>
                  <Table.Head scope="col" className="w-64 px-4">Sequence</Table.Head>
                  <Table.Head scope="col" className="w-32 px-4" title="If nothing is planned for a lead and nothing has happened for this many days, the Then choice applies. Empty = never.">After</Table.Head>
                  <Table.Head scope="col" className="w-48 px-4" title="What happens when those quiet days pass.">Then</Table.Head>
                  <Table.Head scope="col" className="w-14 px-4"><span className="sr-only">Actions</span></Table.Head>
                </Table.Row>
              </Table.Header>
              <Table.Body spacing={4}>
                {items.map((item) => (
                  <SubcategoryRow
                    key={itemId(item)}
                    item={item}
                    sequences={sequences}
                    busyKey={busyKey}
                    onEdit={onEdit}
                    onAutomation={onAutomation}
                    handoffLabel={handoffLabel(item)}
                    onSetActive={onSetActive}
                    onDelete={onDelete}
                    onAssign={onAssign}
                    onReload={onReload}
                  />
                ))}
              </Table.Body>
            </Table.Root>
          )}
        </FramePanel>
      )}
    </Frame>
  );
}

function SubcategoryRow({
  item,
  sequences,
  busyKey,
  onEdit,
  onAutomation,
  handoffLabel,
  onSetActive,
  onDelete,
  onAssign,
  onReload,
}: {
  onReload: () => void;
  onAutomation: (item: Category) => void;
  /** "Pipeline · Stage" this stage hands leads to, if any. */
  handoffLabel: string | null;
  item: Category;
  sequences: Sequence[];
  busyKey: string;
  onEdit: (item: Category) => void;
  onSetActive: (item: Category, active: boolean) => Promise<void>;
  onDelete: (item: Category) => Promise<void>;
  onAssign: (item: Category, sequenceId: string) => Promise<void>;
}) {
  const id = itemId(item);
  const archived = item.active === false;
  const sequenceId = String(item.sequenceId ?? item.sequence_id ?? "");
  const stageRank = item.stageRank == null ? null : Number(item.stageRank);
  const name = String(item.name ?? "Unnamed");
  const records = Number(item.activeRecordCount ?? item.recordCount ?? 0);
  const busy = busyKey.endsWith(`:${id}`);
  const stageKey = String(item.key ?? "");
  const automatic = stageKey === "out_of_office" || stageKey === "do_not_contact";

  return (
    <Table.Row className={cn(busy && "opacity-60")} aria-busy={busy || undefined}>
      <Table.Cell className="px-4 py-3 align-top">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className={cn("truncate text-label-sm", archived ? "text-text-sub-600" : "text-text-strong-950")} title={name}>{name}</span>
          {archived && <Badge.Root size="small" variant="lighter" color="gray">Archived</Badge.Root>}
        </div>
        <p className="mt-1 text-paragraph-xs text-text-sub-600">
          {records.toLocaleString("en-US")} active {records === 1 ? "record" : "records"} · {stageRank != null ? `Stage ${stageRank}` : "Not a funnel stage"}
        </p>
        <button type="button" onClick={() => onAutomation(item)} disabled={Boolean(busyKey)} className="mt-1 max-w-full truncate rounded text-paragraph-xs text-primary-base outline-none hover:underline focus-visible:ring-2 focus-visible:ring-primary-base">
          {handoffLabel ? `Tasks · hands off to ${handoffLabel}` : "Tasks"}
        </button>
      </Table.Cell>
      <Table.Cell className="px-4 py-3 align-top">
        <SequenceDropdown
          value={sequenceId}
          sequences={sequences}
          disabled={archived || Boolean(busyKey)}
          onChange={(value) => void onAssign(item, value)}
        />
      </Table.Cell>
      {automatic ? (
        <Table.Cell colSpan={2} className="px-4 py-3 align-top">
          <span className="text-paragraph-sm text-text-soft-400">Handled automatically</span>
        </Table.Cell>
      ) : (
        <>
          <Table.Cell className="px-4 py-3 align-top">
            <QuietDaysCell item={item} name={name} disabled={archived || Boolean(busyKey)} onSaved={onReload} />
          </Table.Cell>
          <Table.Cell className="px-4 py-3 align-top">
            <WhenQuietCell item={item} name={name} disabled={archived || Boolean(busyKey)} onSaved={onReload} />
          </Table.Cell>
        </>
      )}
      <Table.Cell className="px-4 py-3 align-top">
        <div className="flex justify-end">
          <Dropdown.Root>
            <Dropdown.Trigger asChild>
              <Button.Root variant="neutral" mode="ghost" size="xsmall" disabled={Boolean(busyKey)} aria-label={`Actions for ${name}`}>
                <Button.Icon as={RiMoreLine} />
              </Button.Root>
            </Dropdown.Trigger>
            <Dropdown.Content align="end" className="min-w-40">
              <Dropdown.Item onSelect={() => onEdit(item)}>
                <Dropdown.ItemIcon as={RiEditLine} />
                Edit
              </Dropdown.Item>
              <Dropdown.Item onSelect={() => onAutomation(item)}>
                <Dropdown.ItemIcon as={RiRouteLine} />
                Tasks…
              </Dropdown.Item>
              {/* Archiving is gone, but rows archived before it was removed
                  would otherwise have no way back. */}
              {archived && (
                <Dropdown.Item onSelect={() => void onSetActive(item, true)}>
                  <Dropdown.ItemIcon as={RiArrowGoBackLine} />
                  Restore
                </Dropdown.Item>
              )}
              <Dropdown.Separator />
              <Dropdown.Item destructive onSelect={() => void onDelete(item)}>
                <Dropdown.ItemIcon as={RiDeleteBinLine} />
                Delete
              </Dropdown.Item>
            </Dropdown.Content>
          </Dropdown.Root>
        </div>
      </Table.Cell>
    </Table.Row>
  );
}

/**
 * The stage's "Bring back after N quiet days" (crm_subcategories.quiet_after_days),
 * edited in place so every stage can be set from the list: saved on blur or
 * Enter; empty = never (actionGroups.server.ts crmNoReplyNeedsNextStepSql).
 */
function QuietDaysCell({ item, name, disabled, onSaved }: { item: Category; name: string; disabled: boolean; onSaved: () => void }) {
  const saved = typeof item.quietAfterDays === "number" ? item.quietAfterDays : null;
  const [value, setValue] = useState(saved === null ? "" : String(saved));
  const [state, setState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [error, setError] = useState("");
  useEffect(() => { setValue(saved === null ? "" : String(saved)); }, [saved]);
  const parsed = value.trim() === "" ? ({ ok: true, value: null } as const) : parseStaleAfterDays(Number(value));
  const save = async () => {
    if (!parsed.ok || parsed.value === saved) return;
    setState("saving");
    setError("");
    try {
      await crmFetch(`/subcategories/${itemId(item)}`, { method: "PATCH", body: JSON.stringify({ quietAfterDays: parsed.value }) });
      setState("saved");
      onSaved();
    } catch (cause) {
      setState("error");
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };
  return (
    <div>
      <div className="flex items-center gap-1.5">
        <Input.Root size="xsmall" className="w-16" hasError={!parsed.ok || state === "error"}>
          <Input.Wrapper>
            <Input.Input
              type="number"
              min={1}
              max={STALE_AFTER_DAYS_MAX}
              step={1}
              value={value}
              placeholder="Off"
              disabled={disabled || state === "saving"}
              aria-label={`${name}: remind me after this many days with nothing happening`}
              onChange={(event) => { setValue(event.target.value); setState("idle"); }}
              onBlur={() => void save()}
              onKeyDown={(event) => { if (event.key === "Enter") (event.target as HTMLInputElement).blur(); }}
            />
          </Input.Wrapper>
        </Input.Root>
        <span className="text-paragraph-xs text-text-sub-600">days</span>
      </div>
      {(!parsed.ok || state === "error") && <p className="mt-1 text-paragraph-xs text-error-base">{!parsed.ok ? "1 to 365, or empty" : error}</p>}
      {state === "saved" && <p className="mt-1 text-paragraph-xs text-text-sub-600">Saved</p>}
    </div>
  );
}

type WhenQuiet = "bring_back" | "close" | "loop";
const WHEN_QUIET_OPTIONS: { value: WhenQuiet; label: string; dot: string }[] = [
  { value: "close", label: "Close the lead", dot: "bg-error-base" },
  { value: "bring_back", label: "Bring back to me", dot: "bg-warning-base" },
  { value: "loop", label: "Long-term loop", dot: "bg-success-base" },
];

/** What a stage does once its quiet days pass (crm_subcategories.when_quiet); saves on change. */
function WhenQuietCell({ item, name, disabled, onSaved }: { item: Category; name: string; disabled: boolean; onSaved: () => void }) {
  const saved: WhenQuiet = item.whenQuiet === "close" || item.whenQuiet === "loop" ? item.whenQuiet : "bring_back";
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const change = async (value: string) => {
    if (value === saved) return;
    setSaving(true);
    setError("");
    try {
      await crmFetch(`/subcategories/${itemId(item)}`, { method: "PATCH", body: JSON.stringify({ whenQuiet: value }) });
      onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  };
  return (
    <div>
      <Select.Root size="xsmall" value={saved} disabled={disabled || saving} onValueChange={(value) => void change(value)}>
        <Select.Trigger aria-label={`${name}: what happens after the quiet days`} className="w-full"><Select.Value /></Select.Trigger>
        <Select.Content>
          {WHEN_QUIET_OPTIONS.map((option) => (
            <Select.Item key={option.value} value={option.value}>
              <span className="flex items-center gap-2">
                <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", option.dot)} />
                {option.label}
              </span>
            </Select.Item>
          ))}
        </Select.Content>
      </Select.Root>
      {error && <p className="mt-1 text-paragraph-xs text-error-base">{error}</p>}
    </div>
  );
}

function SequenceDropdown({
  value,
  sequences,
  disabled,
  onChange,
}: {
  value: string;
  sequences: Sequence[];
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const options = useMemo(() => {
    if (value && !sequences.some((sequence) => String(sequence.id) === value)) {
      return [{ id: value, name: "Unavailable sequence", status: "archived" }, ...sequences];
    }
    return sequences;
  }, [sequences, value]);
  const grouped = useMemo(() => SEQUENCE_GROUP_ORDER
    .map((group) => ({ group, rows: options.filter((sequence) => sequenceGroupKey(sequence) === group) }))
    .filter((entry) => entry.rows.length > 0), [options]);

  return (
    <Select.Root size="xsmall" value={value} disabled={disabled} onValueChange={onChange}>
      <Select.Trigger aria-label="Sequence" className="w-full"><Select.Value /></Select.Trigger>
      <Select.Content>
        <Select.Item value="">No sequence</Select.Item>
        {grouped.map(({ group, rows }) => (
          <Select.Group key={group}>
            <Select.GroupLabel>{SEQUENCE_GROUP_LABEL[group]}</Select.GroupLabel>
            {rows.map((sequence) => {
              const assignable = sequenceIsAssignable(sequence);
              const suffix = sequence.status !== "active"
                ? " — archived"
                : assignable
                  ? ""
                  : " — publish first";
              return (
                <Select.Item
                  key={String(sequence.id)}
                  value={String(sequence.id)}
                  disabled={!assignable && String(sequence.id) !== value}
                >
                  {String(sequence.name ?? "Unnamed sequence")}{suffix}
                </Select.Item>
              );
            })}
          </Select.Group>
        ))}
      </Select.Content>
    </Select.Root>
  );
}

/** Add or edit one subcategory: its name, when the AI should use it, and its funnel stage. */
function SubcategoryDialog({
  editor,
  busy,
  onClose,
  onSubmit,
}: {
  editor: Editor;
  busy: boolean;
  onClose: () => void;
  onSubmit: (values: { name: string; description: string; stageRank: string }) => Promise<string | null>;
}) {
  const item = editor.mode === "edit" ? editor.item : null;
  const category = (editor.mode === "add" ? editor.category : categoryKey(editor.item)) as CategoryKey;
  const [name, setName] = useState(item ? String(item.name ?? "") : "");
  const [description, setDescription] = useState(item ? classificationDescription(item) : "");
  const [stageRank, setStageRank] = useState(item && item.stageRank != null ? String(item.stageRank) : "");
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);

  const nameMissing = touched && !name.trim();
  const stageInvalid = stageRank.trim() !== "" && (!Number.isInteger(Number(stageRank)) || Number(stageRank) < 1);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (!name.trim() || stageInvalid) return;
    setError(null);
    const problem = await onSubmit({ name, description, stageRank });
    if (problem) setError(problem);
  };

  return (
    <Modal.Root open onOpenChange={(open) => !open && !busy && onClose()}>
      <Modal.Content size="max-w-lg">
        <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
          <Modal.Header icon={RiPriceTag3Line}>
            <Modal.Title>{item ? "Edit subcategory" : "Add subcategory"}</Modal.Title>
            <Modal.Description>
              In <span className="text-text-strong-950">{CATEGORY_LABELS[category] ?? category}</span>. The AI sorts replies into it using the description.
            </Modal.Description>
          </Modal.Header>
          <Modal.Body className="space-y-4">
            <Field label="Name" htmlFor="subcategory-name" required error={nameMissing ? "Give the subcategory a name." : undefined}>
              <Input.Root size="small" hasError={nameMissing}>
                <Input.Wrapper>
                  <Input.Input id="subcategory-name" autoFocus maxLength={120} value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Demo requested" />
                </Input.Wrapper>
              </Input.Root>
            </Field>
            <Field
              label="Classification description"
              htmlFor="subcategory-description"
              optional
              description="Explain when an inbound reply should be placed here."
            >
              <Textarea.Root
                id="subcategory-description"
                simple
                maxLength={2000}
                rows={4}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="e.g. The person explicitly asks for a product demo"
                className="resize-y"
              />
            </Field>
            <Field
              label="Funnel stage"
              htmlFor="subcategory-stage"
              optional
              error={stageInvalid ? "Use a whole number from 1, or leave it empty." : undefined}
              description="The AI can move a lead only to the same or a higher stage. Leave empty for outcomes that aren't funnel stages (Out of Office, Not Interested)."
            >
              <Input.Root size="small" className="w-32" hasError={stageInvalid}>
                <Input.Wrapper>
                  <Input.Input id="subcategory-stage" type="number" min={1} step={1} value={stageRank} onChange={(event) => setStageRank(event.target.value)} placeholder="e.g. 2" />
                </Input.Wrapper>
              </Input.Root>
            </Field>
            {error && <Callout tone="error">{error}</Callout>}
          </Modal.Body>
          <Modal.Footer>
            <Button.Root type="button" variant="neutral" mode="stroke" size="small" disabled={busy} onClick={onClose}>
              Cancel
            </Button.Root>
            <Button.Root type="submit" variant="primary" mode="filled" size="small" disabled={busy}>
              {busy ? (item ? "Saving…" : "Adding…") : item ? "Save changes" : "Add subcategory"}
            </Button.Root>
          </Modal.Footer>
        </form>
      </Modal.Content>
    </Modal.Root>
  );
}
