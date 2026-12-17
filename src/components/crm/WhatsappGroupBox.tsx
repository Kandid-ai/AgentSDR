"use client";

import { useCallback, useEffect, useState } from "react";
import { RiAddLine, RiCloseLine, RiWhatsappLine } from "@remixicon/react";
import * as Modal from "@/components/alignui/modal";
import { cn } from "@/utils/cn";
import type {
  AddWhatsappGroupMembersRequest,
  CreateRecordWhatsappGroupRequest,
  GroupStationOption,
  RecordWhatsappGroupResponse,
  WhatsappGroupMutationResponse,
  WhatsappGroupView,
} from "@/lib/crm/whatsappGroupContract";
import { crmFetch, errorMessage } from "./crm-utils";
import { fieldClass, primaryButtonClass, secondaryButtonClass, subtleButtonClass } from "./CrmLayout";

const MAX_OTHERS = 10;

type PersonRow = { phone: string; name: string };

/** Rows with a phone typed in, as the API takes them. */
function filled(rows: PersonRow[]): { phone: string; name?: string | null }[] {
  return rows.filter((row) => row.phone.trim()).map((row) => ({ phone: row.phone.trim(), ...(row.name.trim() ? { name: row.name.trim() } : {}) }));
}

function PersonRows({ rows, onChange, max, disabled }: { rows: PersonRow[]; onChange: (rows: PersonRow[]) => void; max: number; disabled?: boolean }) {
  const set = (index: number, patch: Partial<PersonRow>) => onChange(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  return <div className="space-y-1.5">
    {rows.map((row, index) => <div key={index} className="flex items-center gap-1.5">
      <input className={cn(fieldClass, "min-w-0 flex-[3]")} placeholder="+91 98765 43210" inputMode="tel" aria-label="Phone number" value={row.phone} disabled={disabled} onChange={(event) => set(index, { phone: event.target.value })} />
      <input className={cn(fieldClass, "min-w-0 flex-[2]")} placeholder="Name (optional)" aria-label="Name" value={row.name} disabled={disabled} onChange={(event) => set(index, { name: event.target.value })} />
      <button type="button" className={cn(subtleButtonClass, "px-1.5")} aria-label="Remove" disabled={disabled} onClick={() => onChange(rows.filter((_, i) => i !== index))}><RiCloseLine className="size-4" aria-hidden="true" /></button>
    </div>)}
    {rows.length < max && <button type="button" className={cn(subtleButtonClass, "-ml-1")} disabled={disabled} onClick={() => onChange([...rows, { phone: "", name: "" }])}><RiAddLine className="size-4" aria-hidden="true" />Add {rows.length ? "another" : "a colleague"}</button>}
  </div>;
}

function adminLine(station: GroupStationOption | undefined): string | null {
  if (!station?.groupAdmins.length) return null;
  return `Also added as admin: ${station.groupAdmins.map((admin) => `${admin.name} (${admin.phone})`).join(", ")}`;
}

/**
 * Create a customer WhatsApp group for a record: name, their number, optional
 * colleagues, and the customer number it is made from. Loads what it needs
 * itself (GET …/whatsapp-group) so a queue row can open it without preloading.
 */
export function CreateWhatsappGroupDialog({ recordId, open, onOpenChange, initial, onCreated }: {
  recordId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Already-loaded state (the record card has it); else read on open. */
  initial?: RecordWhatsappGroupResponse | null;
  onCreated: (group: WhatsappGroupView) => void;
}) {
  const [info, setInfo] = useState<RecordWhatsappGroupResponse | null>(initial ?? null);
  const [name, setName] = useState("");
  const [leadPhone, setLeadPhone] = useState("");
  const [others, setOthers] = useState<PersonRow[]>([]);
  const [stationId, setStationId] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const prefill = useCallback((data: RecordWhatsappGroupResponse) => {
    setInfo(data);
    setName(data.defaults.name);
    setLeadPhone(data.defaults.leadPhone ?? "");
    setOthers([]);
    setStationId((data.stations.find((station) => station.status === "active") ?? data.stations[0])?.id ?? "");
  }, []);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setWorking(false);
    if (initial) { prefill(initial); return; }
    let cancelled = false;
    crmFetch<RecordWhatsappGroupResponse>(`/records/${recordId}/whatsapp-group`)
      .then((data) => { if (!cancelled) prefill(data); })
      .catch((cause) => { if (!cancelled) setError(errorMessage(cause)); });
    return () => { cancelled = true; };
  }, [open, recordId, initial, prefill]);

  const stations = info?.stations ?? [];
  const station = stations.find((option) => option.id === stationId);
  const ready = Boolean(info && station && name.trim() && leadPhone.trim()) && !working;

  const submit = async () => {
    if (!ready) return;
    setWorking(true);
    setError(null);
    try {
      const body: CreateRecordWhatsappGroupRequest = { stationId, name: name.trim(), leadPhone: leadPhone.trim(), others: filled(others) };
      const result = await crmFetch<WhatsappGroupMutationResponse>(`/records/${recordId}/whatsapp-group`, { method: "POST", body: JSON.stringify(body) });
      onCreated(result.group);
      onOpenChange(false);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setWorking(false);
    }
  };

  const admins = adminLine(station);
  return (
    // Portaled, but React still bubbles clicks into a table row: swallow them.
    <div className="contents" onClick={(event) => event.stopPropagation()}>
      <Modal.Root open={open} onOpenChange={(next) => { if (!working) onOpenChange(next); }}>
        <Modal.Content size="max-w-md">
          <Modal.Header icon={RiWhatsappLine}>
            <Modal.Title>Create WhatsApp group</Modal.Title>
            <Modal.Description>Made from a customer number, a minute or so after you press Create.</Modal.Description>
          </Modal.Header>
          <Modal.Body className="space-y-3">
            {!info && !error && <p className="text-paragraph-sm text-text-sub-600">Loading…</p>}
            {info && <>
              <label className="block space-y-1">
                <span className="text-label-xs text-text-sub-600">Group name</span>
                <input className={fieldClass} value={name} maxLength={100} disabled={working} onChange={(event) => setName(event.target.value)} />
              </label>
              <label className="block space-y-1">
                <span className="text-label-xs text-text-sub-600">Their number{info.defaults.leadName ? ` (${info.defaults.leadName})` : ""}</span>
                <input className={fieldClass} placeholder="+91 98765 43210" inputMode="tel" value={leadPhone} disabled={working} onChange={(event) => setLeadPhone(event.target.value)} />
              </label>
              <div className="space-y-1">
                <span className="text-label-xs text-text-sub-600">Colleagues of theirs</span>
                <PersonRows rows={others} onChange={setOthers} max={MAX_OTHERS} disabled={working} />
              </div>
              <div className="space-y-1">
                <span className="text-label-xs text-text-sub-600">From</span>
                {stations.length > 1
                  ? <select className={fieldClass} value={stationId} disabled={working} onChange={(event) => setStationId(event.target.value)}>
                    {stations.map((option) => <option key={option.id} value={option.id}>{option.name} ({option.phone}){option.status === "active" ? "" : ` · ${option.status}`}</option>)}
                  </select>
                  : <p className="text-paragraph-sm text-text-strong-950">{station ? `${station.name} (${station.phone})` : "No customer number"}</p>}
                {admins && <p className="text-paragraph-xs text-text-sub-600">{admins}</p>}
              </div>
            </>}
            {error && <p role="alert" className="text-paragraph-sm text-error-base">{error}</p>}
          </Modal.Body>
          <Modal.Footer>
            <button type="button" className={secondaryButtonClass} disabled={working} onClick={() => onOpenChange(false)}>Cancel</button>
            <button type="button" className={primaryButtonClass} disabled={!ready} onClick={() => void submit()}>{working ? "Creating…" : "Create group"}</button>
          </Modal.Footer>
        </Modal.Content>
      </Modal.Root>
    </div>
  );
}

/** "Add people" to an active group. */
export function AddGroupMembersDialog({ recordId, open, onOpenChange, onAdded }: {
  recordId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdded: (group: WhatsappGroupView) => void;
}) {
  const [rows, setRows] = useState<PersonRow[]>([{ phone: "", name: "" }]);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (open) { setRows([{ phone: "", name: "" }]); setWorking(false); setError(null); } }, [open]);
  const members = filled(rows);
  const submit = async () => {
    if (!members.length || working) return;
    setWorking(true);
    setError(null);
    try {
      const body: AddWhatsappGroupMembersRequest = { members };
      const result = await crmFetch<WhatsappGroupMutationResponse>(`/records/${recordId}/whatsapp-group/members`, { method: "POST", body: JSON.stringify(body) });
      onAdded(result.group);
      onOpenChange(false);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setWorking(false);
    }
  };
  return (
    <div className="contents" onClick={(event) => event.stopPropagation()}>
      <Modal.Root open={open} onOpenChange={(next) => { if (!working) onOpenChange(next); }}>
        <Modal.Content size="max-w-md">
          <Modal.Header icon={RiWhatsappLine}>
            <Modal.Title>Add people to the group</Modal.Title>
            <Modal.Description>They are added the next time the customer number is free.</Modal.Description>
          </Modal.Header>
          <Modal.Body className="space-y-3">
            <PersonRows rows={rows} onChange={setRows} max={MAX_OTHERS} disabled={working} />
            {error && <p role="alert" className="text-paragraph-sm text-error-base">{error}</p>}
          </Modal.Body>
          <Modal.Footer>
            <button type="button" className={secondaryButtonClass} disabled={working} onClick={() => onOpenChange(false)}>Cancel</button>
            <button type="button" className={primaryButtonClass} disabled={!members.length || working} onClick={() => void submit()}>{working ? "Adding…" : "Add"}</button>
          </Modal.Footer>
        </Modal.Content>
      </Modal.Root>
    </div>
  );
}

/** Action required: the row's tools for a Meeting done (or later) record that should get a group. */
export function WhatsappGroupRowTools({ recordId, name, busy, onMutate, onDone }: {
  recordId: string;
  name: string;
  busy: boolean;
  /** The row's own mutation (the skip), which refreshes the row afterwards. */
  onMutate: (path: string, body: Record<string, unknown>, method: string, success: string, onError?: (message: string) => void) => Promise<boolean> | void;
  /** After the group was queued: refresh the row so it leaves the list. */
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="min-w-0 space-y-1.5">
      <p className="truncate text-label-sm text-text-strong-950">Meeting done — make a WhatsApp group with {name}</p>
      <div className="flex flex-wrap items-center gap-1.5" onClick={(event) => event.stopPropagation()}>
        <button type="button" className={cn(primaryButtonClass, "h-8 px-2.5")} disabled={busy} onClick={() => setOpen(true)}><RiWhatsappLine className="size-4" aria-hidden="true" />Create group</button>
        <button type="button" className={subtleButtonClass} disabled={busy} onClick={() => void onMutate(`/records/${recordId}/whatsapp-group/skip`, {}, "POST", "No group for this lead")}>No group</button>
      </div>
      <CreateWhatsappGroupDialog recordId={recordId} open={open} onOpenChange={setOpen} onCreated={onDone} />
    </div>
  );
}
