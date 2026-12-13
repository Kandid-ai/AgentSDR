"use client";

import { useEffect, useState } from "react";
import * as Button from "@/components/alignui/button";
import * as Input from "@/components/alignui/input";
import * as SegmentedControl from "@/components/alignui/segmented-control";
import { CollapsibleMultiSelect } from "@/components/page/FilterDisclosure";
import { FilterField, FilterPopover } from "./shell/InboxShell";

export type InboxFilterState = {
  leadIds: string[];
  campaignIds: string[];
  accounts: string[];
  statusKeys: string[];
  statusGroups: string[];
  startDate: string | null;
  endDate: string | null;
};

export const EMPTY_FILTERS: InboxFilterState = {
  leadIds: [],
  campaignIds: [],
  accounts: [],
  statusKeys: [],
  statusGroups: [],
  startDate: null,
  endDate: null,
};

/** How many filter groups are set — the number on the Filter button. */
function activeFilterCount(f: InboxFilterState): number {
  return (
    [f.leadIds, f.campaignIds, f.accounts, f.statusKeys, f.statusGroups].filter((list) => list.length > 0).length +
    (f.startDate || f.endDate ? 1 : 0)
  );
}

function filtersActive(f: InboxFilterState): boolean {
  return activeFilterCount(f) > 0;
}

type LeadOption = { id: string; name: string; subtitle: string | null };
type CampaignOption = { id: string; name: string };
type StatusOption = { statusKey: string; label: string; statusGroup: string };

const LEAD_STATUS_GROUPS: { key: string; label: string }[] = [
  { key: "interested", label: "Interested" },
  { key: "not_interested", label: "Not interested" },
  { key: "wrong_poc", label: "Wrong POC" },
  { key: "other", label: "Other" },
];

type TimeMode = "all" | "today" | "yesterday" | "custom";
const TIME_MODES: { key: TimeMode; label: string }[] = [
  { key: "all", label: "All time" },
  { key: "today", label: "Today" },
  { key: "yesterday", label: "Yesterday" },
  { key: "custom", label: "Custom" },
];

/**
 * Master Inbox filters: a "Filter" button opening a popover of leads,
 * campaigns, mailboxes, lead status, status group and time. Changes are
 * staged and applied together with "Apply filters".
 */
export default function FilterPanel({
  value,
  onApply,
}: {
  value: InboxFilterState;
  onApply: (next: InboxFilterState) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<InboxFilterState>(value);
  const [loaded, setLoaded] = useState(false);
  const [leads, setLeads] = useState<LeadOption[]>([]);
  const [campaigns, setCampaigns] = useState<CampaignOption[]>([]);
  const [accounts, setAccounts] = useState<string[]>([]);
  const [statuses, setStatuses] = useState<StatusOption[]>([]);
  const [timeMode, setTimeMode] = useState<TimeMode>(value.startDate ? "custom" : "all");

  useEffect(() => {
    if (!open || loaded) return;
    fetch("/api/outreach/inbox/filter-options")
      .then((r) => r.json())
      .then((data) => {
        setLeads(data.leads);
        setCampaigns(data.campaigns);
        setAccounts(data.accounts);
        setStatuses(data.statuses);
        setLoaded(true);
      })
      .catch(() => {});
  }, [open, loaded]);

  function onOpenChange(next: boolean) {
    // Each opening starts from what is applied; closing without Apply discards.
    if (next) {
      setDraft(value);
      setTimeMode(value.startDate ? "custom" : "all");
    }
    setOpen(next);
  }

  function toggle(field: "leadIds" | "campaignIds" | "accounts" | "statusKeys" | "statusGroups", id: string) {
    setDraft((prev) => ({
      ...prev,
      [field]: prev[field].includes(id) ? prev[field].filter((x) => x !== id) : [...prev[field], id],
    }));
  }

  function searchLeads(q: string) {
    fetch(`/api/outreach/inbox/filter-options?leadQuery=${encodeURIComponent(q)}`)
      .then((r) => r.json())
      .then((data) => setLeads(data.leads))
      .catch(() => {});
  }

  function applyTimeMode(mode: TimeMode) {
    setTimeMode(mode);
    const now = new Date();
    if (mode === "today") {
      const start = new Date(now);
      start.setHours(0, 0, 0, 0);
      setDraft((p) => ({ ...p, startDate: start.toISOString(), endDate: now.toISOString() }));
    } else if (mode === "yesterday") {
      const start = new Date(now);
      start.setDate(now.getDate() - 1);
      start.setHours(0, 0, 0, 0);
      const end = new Date(start);
      end.setHours(23, 59, 59, 999);
      setDraft((p) => ({ ...p, startDate: start.toISOString(), endDate: end.toISOString() }));
    } else if (mode === "all") {
      setDraft((p) => ({ ...p, startDate: null, endDate: null }));
    }
  }

  const hasChanges = JSON.stringify(draft) !== JSON.stringify(value);

  return (
    <FilterPopover
      count={activeFilterCount(value)}
      open={open}
      onOpenChange={onOpenChange}
      onClear={() => {
        setDraft(EMPTY_FILTERS);
        setTimeMode("all");
      }}
      clearDisabled={!filtersActive(draft)}
      width="w-[min(34rem,calc(100vw-2rem))]"
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button.Root variant="neutral" mode="stroke" size="xsmall" onClick={() => setOpen(false)}>
            Cancel
          </Button.Root>
          <Button.Root
            variant="primary"
            mode="filled"
            size="xsmall"
            disabled={!hasChanges}
            onClick={() => {
              onApply(draft);
              setOpen(false);
            }}
          >
            Apply filters
          </Button.Root>
        </div>
      }
    >
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <CollapsibleMultiSelect
            title="Leads"
            searchable
            onSearch={searchLeads}
            options={leads.map((l) => ({ id: l.id, label: l.name, subtitle: l.subtitle }))}
            selected={draft.leadIds}
            onToggle={(id) => toggle("leadIds", id)}
          />
          <CollapsibleMultiSelect
            title="Campaigns"
            options={campaigns.map((c) => ({ id: c.id, label: c.name }))}
            selected={draft.campaignIds}
            onToggle={(id) => toggle("campaignIds", id)}
          />
          <CollapsibleMultiSelect
            title="Mailboxes"
            options={accounts.map((a) => ({ id: a, label: a }))}
            selected={draft.accounts}
            onToggle={(id) => toggle("accounts", id)}
          />
        </div>
        <div className="flex flex-col gap-2">
          <CollapsibleMultiSelect
            title="Lead status"
            options={statuses.map((s) => ({ id: s.statusKey, label: s.label }))}
            selected={draft.statusKeys}
            onToggle={(id) => toggle("statusKeys", id)}
          />
          <CollapsibleMultiSelect
            title="Status group"
            options={LEAD_STATUS_GROUPS.map((g) => ({ id: g.key, label: g.label }))}
            selected={draft.statusGroups}
            onToggle={(id) => toggle("statusGroups", id)}
          />
        </div>
      </div>

      <FilterField label="Time">
        <SegmentedControl.Root value={timeMode} onValueChange={(v) => applyTimeMode(v as TimeMode)}>
          <SegmentedControl.List>
            {TIME_MODES.map((mode) => (
              <SegmentedControl.Trigger key={mode.key} value={mode.key}>
                {mode.label}
              </SegmentedControl.Trigger>
            ))}
          </SegmentedControl.List>
        </SegmentedControl.Root>
        {timeMode === "custom" && (
          <div className="flex items-center gap-2 pt-1">
            <Input.Root size="xsmall" className="flex-1">
              <Input.Wrapper>
                <Input.Input
                  type="date"
                  aria-label="From date"
                  onChange={(e) => setDraft((p) => ({ ...p, startDate: e.target.value ? new Date(e.target.value).toISOString() : null }))}
                />
              </Input.Wrapper>
            </Input.Root>
            <span className="text-paragraph-xs text-text-soft-400">to</span>
            <Input.Root size="xsmall" className="flex-1">
              <Input.Wrapper>
                <Input.Input
                  type="date"
                  aria-label="To date"
                  onChange={(e) => setDraft((p) => ({ ...p, endDate: e.target.value ? new Date(e.target.value).toISOString() : null }))}
                />
              </Input.Wrapper>
            </Input.Root>
          </div>
        )}
      </FilterField>
    </FilterPopover>
  );
}

export { filtersActive };
