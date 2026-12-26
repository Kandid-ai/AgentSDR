"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { RiCheckLine, RiFileCopyLine, RiWhatsappLine } from "@remixicon/react";
import { Frame, FrameHeader, FramePanel } from "@/components/analytics/kit/Frame";
import { cn } from "@/utils/cn";
import type { CrmWhatsappGroupMemberStatus } from "@/lib/calls/schema";
import type { RecordWhatsappGroupResponse, WhatsappGroupMutationResponse, WhatsappGroupView } from "@/lib/crm/whatsappGroupContract";
import { crmFetch, errorMessage } from "./crm-utils";
import { primaryButtonClass, secondaryButtonClass, subtleButtonClass } from "./CrmLayout";
import { AddGroupMembersDialog, CreateWhatsappGroupDialog } from "./WhatsappGroupBox";

const POLL_MS = 5_000;

const MEMBER_CHIPS: Record<CrmWhatsappGroupMemberStatus, { label: string; className: string }> = {
  pending: { label: "Adding…", className: "bg-bg-weak-50 text-text-sub-600" },
  added: { label: "Added", className: "bg-success-lighter text-success-dark" },
  invite_needed: { label: "Invite needed", className: "bg-warning-lighter text-warning-dark" },
  not_on_whatsapp: { label: "Not on WhatsApp", className: "bg-error-lighter text-error-base" },
  failed: { label: "Failed", className: "bg-error-lighter text-error-base" },
  left: { label: "Left", className: "bg-bg-weak-50 text-text-sub-600" },
  removed: { label: "Removed", className: "bg-bg-weak-50 text-text-sub-600" },
};

function Chip({ label, className }: { label: string; className: string }) {
  return <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-label-xs", className)}>{label}</span>;
}

/** The record's customer WhatsApp group: create it, watch it being made, see who is in. Give it key={recordId}. */
export function WhatsappGroupCard({ recordId, onChanged }: { recordId: string; onChanged?: () => void }) {
  const [data, setData] = useState<RecordWhatsappGroupResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [working, setWorking] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const changed = useRef(onChanged);
  useEffect(() => { changed.current = onChanged; });

  const load = useCallback(async () => {
    try {
      setData(await crmFetch<RecordWhatsappGroupResponse>(`/records/${recordId}/whatsapp-group`));
      setLoadError(null);
    } catch (cause) {
      setLoadError(errorMessage(cause));
    }
  }, [recordId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch on mount
    void load();
  }, [load]);

  const group = data?.group ?? null;
  const pending = Boolean(group?.pending);
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => { void load(); }, POLL_MS);
    return () => clearInterval(timer);
  }, [pending, load]);

  // When a group finishes being made, tell the page so its timeline refreshes.
  const wasPending = useRef(false);
  useEffect(() => {
    if (wasPending.current && !pending) changed.current?.();
    wasPending.current = pending;
  }, [pending]);

  const applied = (next: WhatsappGroupView) => {
    setData((current) => current ? { ...current, group: next } : current);
    changed.current?.();
  };

  const skip = async () => {
    setWorking(true);
    setActionError(null);
    try {
      const result = await crmFetch<WhatsappGroupMutationResponse>(`/records/${recordId}/whatsapp-group/skip`, { method: "POST", body: JSON.stringify({}) });
      applied(result.group);
    } catch (cause) {
      setActionError(errorMessage(cause));
    } finally {
      setWorking(false);
    }
  };

  const copy = async (link: string) => {
    try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* clipboard blocked */ }
  };

  if (!data) return loadError ? <Frame><FrameHeader title="WhatsApp group" description={loadError} /></Frame> : null;

  const noStations = data.stations.length === 0;
  const openCreate = () => { setActionError(null); setCreateOpen(true); };
  const station = group?.stationName ?? "the customer number";

  const body = (() => {
    if (!group) return <div className="space-y-2">
      {noStations
        ? <p className="text-paragraph-sm text-text-sub-600">Add a customer number in <Link href="/settings/whatsapp-accounts" className="text-primary-base underline-offset-2 hover:underline">Settings → WhatsApp → Numbers</Link> to create groups.</p>
        : <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={primaryButtonClass} onClick={openCreate}><RiWhatsappLine className="size-4" aria-hidden="true" />Create WhatsApp group</button>
          <button type="button" className="text-paragraph-xs text-text-sub-600 underline-offset-2 hover:text-text-strong-950 hover:underline disabled:opacity-60" disabled={working} onClick={() => void skip()}>No group for this lead</button>
        </div>}
    </div>;
    if (group.status === "skipped") return <div className="flex flex-wrap items-center gap-2">
      <p className="text-paragraph-sm text-text-sub-600">No group for this lead.</p>
      {!noStations && <button type="button" className={subtleButtonClass} onClick={openCreate}>Create anyway</button>}
    </div>;
    if (group.status === "queued" || group.status === "creating") return <p className="text-paragraph-sm text-text-sub-600">Creating “{group.name}” on {station}…</p>;
    if (group.status === "failed") return <div className="space-y-2">
      <p className="text-paragraph-sm text-error-base">{group.error || "The group could not be created."}</p>
      {!noStations && <button type="button" className={secondaryButtonClass} onClick={openCreate}>Try again</button>}
    </div>;
    if (group.status === "uncertain") return <div className="space-y-2">
      <p className="text-paragraph-sm text-warning-dark">May have been created — check WhatsApp on {station}.</p>
      {!noStations && <button type="button" className={secondaryButtonClass} onClick={openCreate}>Try again</button>}
    </div>;
    return <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 truncate text-label-sm text-text-strong-950" title={group.name}>{group.name}</p>
        <button type="button" className={subtleButtonClass} onClick={() => setAddOpen(true)}>Add people</button>
      </div>
      <ul className="space-y-1.5">
        {group.members.map((member) => {
          const adminChip = { label: "Admin", className: "bg-information-lighter text-information-dark" };
          const chips = member.admin ? (member.status === "added" ? [adminChip] : [MEMBER_CHIPS[member.status], adminChip]) : [MEMBER_CHIPS[member.status]];
          return <li key={member.id} className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate text-paragraph-sm text-text-strong-950">{member.name || member.phone}{member.name && <span className="ml-1.5 text-paragraph-xs text-text-sub-600">{member.phone}</span>}</span>
            <span className="flex shrink-0 gap-1">{chips.map((chip) => <Chip key={chip.label} {...chip} />)}</span>
          </li>;
        })}
      </ul>
      {group.members.some((member) => member.status === "invite_needed") && <p className="text-paragraph-xs text-text-sub-600">Send the invite link to anyone marked Invite needed.</p>}
      {group.inviteLink && <div className="flex items-center gap-2 rounded-lg bg-bg-weak-50 px-2.5 py-1.5">
        <span className="min-w-0 flex-1 truncate text-paragraph-xs text-text-sub-600">{group.inviteLink}</span>
        <button type="button" className={subtleButtonClass} onClick={() => void copy(group.inviteLink!)}>{copied ? <RiCheckLine className="size-4" aria-hidden="true" /> : <RiFileCopyLine className="size-4" aria-hidden="true" />}{copied ? "Copied" : "Copy"}</button>
      </div>}
    </div>;
  })();

  return <>
    <Frame>
      <FrameHeader title="WhatsApp group" description={group?.status === "active" ? `Made on ${station}.` : "A group with the customer, from a customer number."} />
      <FramePanel>
        {body}
        {actionError && <p role="alert" className="mt-2 text-paragraph-xs text-error-base">{actionError}</p>}
      </FramePanel>
    </Frame>
    <CreateWhatsappGroupDialog
      recordId={recordId}
      open={createOpen}
      onOpenChange={setCreateOpen}
      initial={data}
      onCreated={applied}
    />
    <AddGroupMembersDialog recordId={recordId} open={addOpen} onOpenChange={setAddOpen} onAdded={applied} />
  </>;
}
