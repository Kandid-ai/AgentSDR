"use client";

import { RiAddLine } from "@remixicon/react";
import * as Button from "@/components/alignui/button";
import { fieldClass } from "@/components/crm/CrmLayout";
import type { StationGroupAdmin } from "@/lib/calls/stationContract";

export const MAX_GROUP_ADMINS = 5;

/** A customer number's "Added to every group as admin" rows: name + phone, at most five. */
export function GroupAdminsEditor({ value, onChange, disabled }: { value: StationGroupAdmin[]; onChange: (next: StationGroupAdmin[]) => void; disabled?: boolean }) {
  const set = (index: number, patch: Partial<StationGroupAdmin>) => onChange(value.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  return (
    <div>
      <p className="mb-1.5 text-label-sm text-text-strong-950">Added to every group as admin</p>
      <div className="space-y-1.5">
        {value.map((admin, index) => (
          <div key={index} className="flex items-center gap-1.5">
            <input className={fieldClass} aria-label="Admin name" value={admin.name} onChange={(event) => set(index, { name: event.target.value })} placeholder="Name" disabled={disabled} />
            <input className={fieldClass} aria-label="Admin phone" value={admin.phone} onChange={(event) => set(index, { phone: event.target.value })} placeholder="+91 98765 43210" disabled={disabled} />
            <Button.Root variant="neutral" mode="ghost" size="xsmall" disabled={disabled} aria-label="Remove admin" onClick={() => onChange(value.filter((_, i) => i !== index))}>×</Button.Root>
          </div>
        ))}
        {value.length < MAX_GROUP_ADMINS && (
          <Button.Root variant="neutral" mode="ghost" size="xsmall" disabled={disabled} onClick={() => onChange([...value, { name: "", phone: "" }])}>
            <Button.Icon as={RiAddLine} />Add an admin
          </Button.Root>
        )}
      </div>
      <p className="mt-1.5 text-paragraph-xs text-text-sub-600">A customer number only creates customers&apos; WhatsApp groups from a CRM record; it never calls or messages leads.</p>
    </div>
  );
}

/** Trimmed rows with a phone; null and a message when one has no name. */
export function cleanGroupAdmins(value: StationGroupAdmin[]): { admins: StationGroupAdmin[]; error: string | null } {
  const admins = value.map((admin) => ({ name: admin.name.trim(), phone: admin.phone.trim() })).filter((admin) => admin.phone || admin.name);
  if (admins.some((admin) => !admin.name || !admin.phone)) return { admins, error: "Give each admin a name and a phone number." };
  return { admins, error: null };
}
