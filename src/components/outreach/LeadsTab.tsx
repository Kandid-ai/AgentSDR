"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { RiAddLine, RiDeleteBinLine, RiSearchLine, RiUploadCloud2Line } from "@remixicon/react";

import * as Avatar from "@/components/alignui/avatar";
import * as Badge from "@/components/alignui/badge";
import * as Button from "@/components/alignui/button";
import * as Checkbox from "@/components/alignui/checkbox";
import * as Input from "@/components/alignui/input";
import * as Modal from "@/components/alignui/modal";
import * as SegmentedControl from "@/components/alignui/segmented-control";
import * as Table from "@/components/alignui/table";
import ImportCampaignLeadsModal from "./ImportCampaignLeadsModal";
import AddPeopleToCampaignModal from "@/components/leads/AddPeopleToCampaignModal";
import LeadActivityPanel from "./LeadActivityPanel";
import { Frame, FrameHeader, FramePanel } from "@/components/analytics/kit/Frame";
import { CHANNEL_META } from "@/components/analytics/theme";
import { cn } from "@/utils/cn";
import type { OutreachLeadStatus } from "@/lib/outreach/schema";
import type { LeadPage } from "@/lib/outreach/campaigns";
import type { RemoveLeadsResult } from "@/lib/outreach/removeLeads";

const STATUS_COLOR: Record<OutreachLeadStatus, React.ComponentProps<typeof Badge.Root>["color"]> = {
  pending: "gray",
  initial_sent: "blue",
  in_follow_up: "blue",
  reply_processing: "yellow",
  sequence_completed: "purple",
  reply_received: "green",
  bounced: "red",
  suppressed: "orange",
  failed: "red",
};
const STATUS_LABEL: Record<OutreachLeadStatus, string> = {
  pending: "Pending",
  initial_sent: "In sequence",
  in_follow_up: "In sequence",
  reply_processing: "Processing reply",
  sequence_completed: "Completed",
  reply_received: "Replied",
  bounced: "Bounced",
  suppressed: "Suppressed",
  failed: "Failed to send",
};

const FILTERS: { id: string; label: string }[] = [
  { id: "all", label: "All" },
  { id: "pending", label: "Pending" },
  { id: "in_sequence", label: "In sequence" },
  { id: "replied", label: "Replied" },
  { id: "completed", label: "Completed" },
  { id: "bounced", label: "Bounced" },
  { id: "suppressed", label: "Suppressed" },
  { id: "failed", label: "Failed" },
];

/** Avatar tint is derived from the email so a lead keeps the same colour. */
const AVATAR_COLORS = ["blue", "purple", "sky", "yellow", "red", "gray"] as const;
function avatarColor(seed: string) {
  let n = 0;
  for (let i = 0; i < seed.length; i++) n = (n + seed.charCodeAt(i)) % AVATAR_COLORS.length;
  return AVATAR_COLORS[n];
}

function initials(email: string, firstName: string | null, lastName: string | null) {
  const first = firstName?.trim()?.[0];
  const last = lastName?.trim()?.[0];
  if (first && last) return `${first}${last}`;
  if (first) return first;
  return email.slice(0, 2);
}

/** Strips merge tokens and collapses whitespace for the one-line preview. */
function snippet(text: string | null, max = 60): string {
  if (!text) return "—";
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

/** What the remove call did, in one line for the page. */
function removeSummary(result: RemoveLeadsResult): string {
  const parts: string[] = [];
  if (result.removed) parts.push(`Removed ${result.removed} ${result.removed === 1 ? "lead" : "leads"}.`);
  if (result.stopped) parts.push(`${result.stopped} already emailed ${result.stopped === 1 ? "stays" : "stay"} with ${result.stopped === 1 ? "its" : "their"} history and will get no more emails.`);
  if (result.kept) parts.push(`${result.kept} already emailed and finished ${result.kept === 1 ? "was" : "were"} left as ${result.kept === 1 ? "it was" : "they were"}.`);
  return parts.join(" ") || "Nothing to remove.";
}

function nextSend(date: Date | string | null): string {
  if (!date) return "—";
  return new Date(date).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export default function LeadsTab({
  campaignId,
  initialPage,
  onImported,
}: {
  campaignId: string;
  initialPage: LeadPage;
  onImported: () => void;
}) {
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [showImport, setShowImport] = useState(false);
  const [showPeople, setShowPeople] = useState(false);
  const [activeLeadId, setActiveLeadId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Rows accumulate across pages rather than being replaced, so the table grows
  // as you scroll. `meta` holds everything about the result set that isn't the
  // rows themselves — total, counts, and which page was last appended.
  const [leads, setLeads] = useState(initialPage.leads);
  const [meta, setMeta] = useState<Omit<LeadPage, "leads">>({
    total: initialPage.total,
    page: initialPage.page,
    pageSize: initialPage.pageSize,
    counts: initialPage.counts,
    sequenceLength: initialPage.sequenceLength,
  });
  const [loading, setLoading] = useState(false);
  const firstRender = useRef(true);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  // Guards the scroll handler against firing a second request for the same page
  // while the first is still in flight — a ref, not state, because the observer
  // callback closes over the value at registration time.
  const loadingRef = useRef(false);

  const load = useCallback(
    async (opts: { page?: number; append?: boolean } = {}) => {
      const page = opts.page ?? 1;
      if (loadingRef.current) return;
      loadingRef.current = true;
      setLoading(true);
      try {
        const qs = new URLSearchParams({
          page: String(page),
          pageSize: String(initialPage.pageSize),
        });
        if (filter !== "all") qs.set("filter", filter);
        if (search.trim()) qs.set("search", search.trim());
        const res = await fetch(`/api/outreach/campaigns/${campaignId}/leads?${qs}`);
        if (!res.ok) return;
        const next = (await res.json()) as LeadPage;
        if (!opts.append) setSelected(new Set());
        setLeads((prev) => {
          if (!opts.append) return next.leads;
          // De-dupe by id: a lead whose status changes between requests can
          // shift across the page boundary and arrive twice.
          const seen = new Set(prev.map((l) => l.id));
          return [...prev, ...next.leads.filter((l) => !seen.has(l.id))];
        });
        setMeta({
          total: next.total,
          page: next.page,
          pageSize: next.pageSize,
          counts: next.counts,
          sequenceLength: next.sequenceLength,
        });
      } finally {
        loadingRef.current = false;
        setLoading(false);
      }
    },
    [campaignId, filter, search, initialPage.pageSize],
  );

  // Debounce search so typing doesn't fire a query per keystroke. Skips the
  // first render, which already has server-rendered page 1. A filter or search
  // change restarts from page 1 and replaces the accumulated rows.
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    const t = setTimeout(() => void load({ page: 1 }), 300);
    return () => clearTimeout(t);
  }, [search, filter, load]);

  const counts = meta.counts;
  const steps = Math.max(1, meta.sequenceLength);
  const hasMore = leads.length < meta.total;

  // Infinite scroll: fetch the next page when the sentinel below the table
  // comes into view. rootMargin starts the request before it is actually
  // visible, so the rows are usually there by the time you reach them.
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && !loadingRef.current) {
          void load({ page: meta.page + 1, append: true });
        }
      },
      { rootMargin: "300px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, meta.page, load]);

  const filtering = Boolean(search.trim()) || filter !== "all";

  const allLoadedSelected = leads.length > 0 && leads.every((lead) => selected.has(lead.id));
  const someSelected = selected.size > 0;
  const selectedEmailed = leads.filter((lead) => selected.has(lead.id) && lead.sentCount > 0).length;

  function toggle(leadId: string, checked: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(leadId);
      else next.delete(leadId);
      return next;
    });
  }

  async function removeSelected() {
    setRemoving(true);
    setRemoveError(null);
    try {
      const res = await fetch(`/api/outreach/campaigns/${campaignId}/leads/remove`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ leadIds: [...selected] }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setRemoveError(data?.error ?? "Could not remove these leads.");
        return;
      }
      setNotice(removeSummary(data as RemoveLeadsResult));
      setConfirmRemove(false);
      setSelected(new Set());
      if (activeLeadId && selected.has(activeLeadId)) setActiveLeadId(null);
      await load({ page: 1 });
      onImported();
    } finally {
      setRemoving(false);
    }
  }

  return (
    <div>
      <Frame>
        <FrameHeader
          title="Leads"
          description={filtering ? `${meta.total.toLocaleString("en-US")} ${meta.total === 1 ? "lead matches" : "leads match"}. Select a lead to see its emails.` : "Select a lead to see its emails and replies."}
          actions={
            <>
              <Button.Root variant="neutral" mode="stroke" size="xsmall" onClick={() => setShowPeople(true)}>
                <Button.Icon as={RiAddLine} />
                Add from People
              </Button.Root>
              <Button.Root variant="primary" mode="filled" size="xsmall" onClick={() => setShowImport(true)}>
                <Button.Icon as={RiUploadCloud2Line} />
                Upload CSV
              </Button.Root>
            </>
          }
        />
        <FramePanel className="p-2 sm:p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1 pb-3">
            <div className="max-w-full overflow-x-auto">
              <SegmentedControl.Root value={filter} onValueChange={setFilter}>
                <SegmentedControl.List className="w-auto">
                  {FILTERS.map((f) => (
                    <SegmentedControl.Trigger key={f.id} value={f.id} className="gap-1.5 whitespace-nowrap px-3">
                      {f.label}
                      <span className="tabular-nums text-text-soft-400">{(counts[f.id] ?? 0).toLocaleString("en-US")}</span>
                    </SegmentedControl.Trigger>
                  ))}
                </SegmentedControl.List>
              </SegmentedControl.Root>
            </div>
            <Input.Root size="small" className="w-full sm:w-72">
              <Input.Wrapper>
                <Input.Icon as={RiSearchLine} />
                <Input.Input type="search" aria-label="Search leads" placeholder="Search name, email or company…" value={search} onChange={(e) => setSearch(e.target.value)} />
              </Input.Wrapper>
            </Input.Root>
          </div>

          {(someSelected || notice) && (
            <div className="mx-1 mb-3 flex flex-wrap items-center justify-between gap-2 rounded-10 bg-bg-weak-50 px-3 py-2">
              <p className="text-paragraph-sm text-text-sub-600">
                {someSelected ? `${selected.size.toLocaleString("en-US")} selected` : notice}
              </p>
              <div className="flex items-center gap-2">
                {someSelected ? (
                  <>
                    <Button.Root variant="neutral" mode="ghost" size="xsmall" onClick={() => setSelected(new Set())}>
                      Clear
                    </Button.Root>
                    <Button.Root variant="error" mode="stroke" size="xsmall" onClick={() => { setRemoveError(null); setNotice(null); setConfirmRemove(true); }}>
                      <Button.Icon as={RiDeleteBinLine} />
                      Remove from campaign
                    </Button.Root>
                  </>
                ) : (
                  <Button.Root variant="neutral" mode="ghost" size="xsmall" onClick={() => setNotice(null)}>
                    Dismiss
                  </Button.Root>
                )}
              </div>
            </div>
          )}

          {leads.length === 0 ? (
            <div className="px-6 py-16 text-center">
              <p className="text-label-sm text-text-strong-950">{meta.total === 0 && !filtering ? "No leads yet" : "No leads match"}</p>
              <p className="mt-1 text-paragraph-sm text-text-sub-600">{meta.total === 0 && !filtering ? "Upload a CSV or add people to get started." : "Try another status or search."}</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table.Root className="min-w-[880px]">
                <Table.Header>
                  <Table.Row>
                    <Table.Head scope="col" className="w-10 pl-4 pr-0">
                      <Checkbox.Root
                        aria-label="Select all loaded leads"
                        checked={allLoadedSelected ? true : someSelected ? "indeterminate" : false}
                        onCheckedChange={(checked) => setSelected(checked === true ? new Set(leads.map((lead) => lead.id)) : new Set())}
                      />
                    </Table.Head>
                    <Table.Head scope="col" className="px-4">Lead</Table.Head>
                    <Table.Head scope="col" className="w-72 px-4">Last message</Table.Head>
                    <Table.Head scope="col" className="w-48 px-4">Progress</Table.Head>
                    <Table.Head scope="col" className="w-40 px-4">Next send</Table.Head>
                    <Table.Head scope="col" className="w-40 px-4">Status</Table.Head>
                  </Table.Row>
                </Table.Header>

                <Table.Body spacing={4}>
                  {leads.map((lead) => {
                    const name = [lead.firstName, lead.lastName].filter(Boolean).join(" ") || lead.email;
                    const done = Math.min(lead.sentCount, steps);
                    const pct = Math.round((done / steps) * 100);
                    return (
                      <Table.Row
                        key={lead.id}
                        tabIndex={0}
                        onClick={() => setActiveLeadId(lead.id)}
                        onKeyDown={(e) => { if (e.target === e.currentTarget && e.key === "Enter") setActiveLeadId(lead.id); }}
                        className={cn("cursor-pointer outline-none focus-visible:[&>td]:bg-bg-weak-50", activeLeadId === lead.id && "[&>td]:bg-bg-weak-50")}
                      >
                        <Table.Cell className="h-14 w-10 pl-4 pr-0" onClick={(e) => e.stopPropagation()}>
                          <Checkbox.Root
                            aria-label={`Select ${name}`}
                            checked={selected.has(lead.id)}
                            onCheckedChange={(checked) => toggle(lead.id, checked === true)}
                          />
                        </Table.Cell>
                        <Table.Cell className="h-14 px-4">
                          <div className="flex min-w-0 items-center gap-3">
                            <Avatar.Root size="32" color={avatarColor(lead.email)}>
                              {initials(lead.email, lead.firstName, lead.lastName)}
                            </Avatar.Root>
                            <div className="min-w-0">
                              <p className="truncate text-label-sm text-text-strong-950">{name}</p>
                              <p className="truncate text-paragraph-xs text-text-sub-600">{lead.email}</p>
                            </div>
                          </div>
                        </Table.Cell>
                        <Table.Cell className="px-4">
                          <p className="line-clamp-2 text-paragraph-sm text-text-sub-600">{snippet(lead.lastMessageBody ?? lead.lastMessageSubject)}</p>
                        </Table.Cell>
                        <Table.Cell className="px-4">
                          <div className="flex items-center gap-2.5">
                            <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-bg-weak-50">
                              <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: CHANNEL_META.email.color }} />
                            </div>
                            <span className="shrink-0 text-paragraph-xs tabular-nums text-text-sub-600">{done}/{steps}</span>
                          </div>
                        </Table.Cell>
                        <Table.Cell className="whitespace-nowrap px-4 text-paragraph-sm text-text-sub-600">{nextSend(lead.nextSendAt)}</Table.Cell>
                        <Table.Cell className="px-4">
                          <Badge.Root size="medium" variant="lighter" color={STATUS_COLOR[lead.sequenceStatus]}>
                            <Badge.Dot />
                            {STATUS_LABEL[lead.sequenceStatus]}
                          </Badge.Root>
                        </Table.Cell>
                      </Table.Row>
                    );
                  })}
                </Table.Body>
              </Table.Root>
            </div>
          )}

          {meta.total > 0 && (
            <>
              {/* Watched by the observer above — crossing it pulls the next page. */}
              <div ref={sentinelRef} aria-hidden="true" className="h-px" />
              <div className="mt-2 flex items-center justify-center gap-3 border-t border-stroke-soft-200 pt-3">
                <p className="text-paragraph-xs text-text-sub-600">
                  {loading
                    ? "Loading more…"
                    : hasMore
                      ? `Showing ${leads.length.toLocaleString("en-US")} of ${meta.total.toLocaleString("en-US")}`
                      : `All ${meta.total.toLocaleString("en-US")} ${meta.total === 1 ? "lead" : "leads"} loaded`}
                </p>
                {/* Keyboard and no-JS-observer fallback for reaching the next page. */}
                {hasMore && !loading && (
                  <Button.Root variant="neutral" mode="stroke" size="xsmall" onClick={() => void load({ page: meta.page + 1, append: true })}>
                    Load more
                  </Button.Root>
                )}
              </div>
            </>
          )}
        </FramePanel>
      </Frame>

      {confirmRemove && (
        <Modal.Root open onOpenChange={(open) => !open && !removing && setConfirmRemove(false)}>
          <Modal.Content size="max-w-md">
            <Modal.Header icon={RiDeleteBinLine}>
              <Modal.Title>
                Remove {selected.size.toLocaleString("en-US")} {selected.size === 1 ? "lead" : "leads"} from this campaign?
              </Modal.Title>
              <Modal.Description>They stay in People and can be added again later.</Modal.Description>
            </Modal.Header>
            <Modal.Body className="space-y-2 text-paragraph-sm text-text-sub-600">
              <p>Leads that have not been emailed yet are taken out of the campaign.</p>
              {selectedEmailed > 0 && (
                <p>
                  {selectedEmailed} {selectedEmailed === 1 ? "has" : "have"} already been emailed. {selectedEmailed === 1 ? "It stays" : "They stay"} in
                  the campaign so the sent emails and any replies are kept, but {selectedEmailed === 1 ? "gets" : "get"} no more emails.
                </p>
              )}
              {removeError && <p className="text-error-base">{removeError}</p>}
            </Modal.Body>
            <Modal.Footer>
              <Button.Root variant="neutral" mode="stroke" size="small" disabled={removing} onClick={() => setConfirmRemove(false)}>
                Cancel
              </Button.Root>
              <Button.Root variant="error" mode="filled" size="small" disabled={removing} onClick={() => void removeSelected()}>
                {removing ? "Removing…" : "Remove"}
              </Button.Root>
            </Modal.Footer>
          </Modal.Content>
        </Modal.Root>
      )}

      {showImport && (
        <ImportCampaignLeadsModal
          campaignId={campaignId}
          onClose={() => setShowImport(false)}
          onImported={onImported}
        />
      )}

      {showPeople && (
        <AddPeopleToCampaignModal
          campaignId={campaignId}
          channel="email"
          onClose={() => setShowPeople(false)}
          onAdded={onImported}
        />
      )}

      {activeLeadId && (
        <LeadActivityPanel
          campaignId={campaignId}
          leadId={activeLeadId}
          onClose={() => setActiveLeadId(null)}
        />
      )}
    </div>
  );
}
