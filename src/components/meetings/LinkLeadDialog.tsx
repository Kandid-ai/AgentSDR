"use client";

import { useEffect, useMemo, useState } from "react";
import { RiLinkM, RiLoader4Line, RiSearchLine, RiUserAddLine } from "@remixicon/react";
import * as Button from "@/components/alignui/button";
import * as Input from "@/components/alignui/input";
import * as Modal from "@/components/alignui/modal";
import { fieldClass } from "@/components/crm/CrmLayout";
import { cn } from "@/utils/cn";
import {
  entryTitle,
  externalAttendees,
  leadPrefill,
  optimisticLead,
  type MeetingLogEntry,
  type MeetingLogLead,
  type RecordSearchResult,
} from "./meetingLog";
import { searchRecords, type LinkBody } from "./meetingLogApi";

const SEARCH_DELAY_MS = 250;

/**
 * "Link to lead": find an existing lead (name, email or company), or create
 * one from an outside attendee. `onLink` does the request; the dialog closes
 * when it resolves true and shows its message when it fails.
 */
export function LinkLeadDialog({ entry, open, onOpenChange, onLink }: {
  entry: MeetingLogEntry | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** `lead` is what the row shows until the server answers (null when creating). */
  onLink: (body: LinkBody, lead: MeetingLogLead | null) => Promise<string | null>;
}) {
  return (
    // Portaled, but React still bubbles clicks into the row underneath: swallow them.
    <div className="contents" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
      <Modal.Root open={open} onOpenChange={onOpenChange}>
        <Modal.Content size="max-w-lg">
          {entry && <LinkLeadBody key={entry.id} entry={entry} onClose={() => onOpenChange(false)} onLink={onLink} />}
        </Modal.Content>
      </Modal.Root>
    </div>
  );
}

function LinkLeadBody({ entry, onClose, onLink }: {
  entry: MeetingLogEntry;
  onClose: () => void;
  onLink: (body: LinkBody, lead: MeetingLogLead | null) => Promise<string | null>;
}) {
  const outside = useMemo(() => externalAttendees(entry), [entry]);
  const first = outside[0] ?? null;
  const [mode, setMode] = useState<"search" | "create">("search");
  const [query, setQuery] = useState(() => first?.name || first?.email || "");
  const [results, setResults] = useState<RecordSearchResult[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [form, setForm] = useState(() => (first ? leadPrefill(first) : { email: "", name: "", company: "" }));

  useEffect(() => {
    const q = query.trim();
    if (mode !== "search" || q.length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setSearching(true);
      setSearchError(null);
      searchRecords(q, controller.signal)
        .then((list) => setResults(list))
        .catch((e: unknown) => { if (!controller.signal.aborted) setSearchError(e instanceof Error ? e.message : "Search failed."); })
        .finally(() => { if (!controller.signal.aborted) setSearching(false); });
    }, SEARCH_DELAY_MS);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [query, mode]);

  const link = async (body: LinkBody, lead: MeetingLogLead | null) => {
    setWorking(true);
    setFailure(null);
    const error = await onLink(body, lead);
    setWorking(false);
    if (error) setFailure(error);
    else onClose();
  };

  const pickAttendee = (email: string) => {
    const attendee = outside.find((a) => a.email === email);
    if (attendee) setForm(leadPrefill(attendee));
  };

  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim());
  const create = () => {
    if (!emailValid || working) return;
    const body: LinkBody = { create: { email: form.email.trim(), ...(form.name.trim() ? { name: form.name.trim() } : {}), ...(form.company.trim() ? { company: form.company.trim() } : {}) } };
    void link(body, null);
  };

  const shown = query.trim().length >= 2 ? results : null;

  return (
    <>
      <Modal.Header icon={RiLinkM}>
        <Modal.Title>Link to a lead</Modal.Title>
        <Modal.Description className="truncate">{entryTitle(entry)}. The meeting{entry.recording ? " and its recording" : ""} will show on the lead.</Modal.Description>
      </Modal.Header>
      <Modal.Body className="space-y-4">
        <div role="tablist" aria-label="Link how" className="grid grid-cols-2 gap-1 rounded-lg bg-bg-weak-50 p-1">
          {(["search", "create"] as const).map((value) => (
            <button key={value} type="button" role="tab" aria-selected={mode === value} onClick={() => setMode(value)}
              className={cn("h-8 rounded-md text-label-sm transition", mode === value ? "bg-bg-white-0 text-text-strong-950 shadow-regular-xs" : "text-text-sub-600 hover:text-text-strong-950")}>
              {value === "search" ? "Existing lead" : "Create a lead"}
            </button>
          ))}
        </div>

        {mode === "search" ? (
          <div className="space-y-2">
            <Input.Root size="small">
              <Input.Wrapper>
                <Input.Icon as={searching ? RiLoader4Line : RiSearchLine} className={searching ? "animate-spin" : undefined} />
                <Input.Input type="search" autoFocus aria-label="Search leads" placeholder="Name, email or company…" value={query} onChange={(e) => setQuery(e.target.value)} />
              </Input.Wrapper>
            </Input.Root>
            {searchError && <p role="alert" className="text-paragraph-xs text-error-base">{searchError}</p>}
            {query.trim().length < 2 ? (
              <p className="text-paragraph-xs text-text-soft-400">Type at least two letters.</p>
            ) : shown && !shown.length && !searching ? (
              <div className="rounded-lg bg-bg-weak-50 px-3 py-3 text-paragraph-sm text-text-sub-600 ring-1 ring-inset ring-stroke-soft-200">
                No lead matches.{" "}
                {first && <button type="button" className="text-label-sm text-primary-base hover:underline" onClick={() => setMode("create")}>Create one from {first.name || first.email}</button>}
              </div>
            ) : shown ? (
              <ul className="max-h-72 divide-y divide-stroke-soft-200 overflow-y-auto rounded-lg ring-1 ring-inset ring-stroke-soft-200">
                {shown.map((result) => (
                  <li key={result.recordId}>
                    <button type="button" disabled={working} onClick={() => void link({ recordId: result.recordId }, optimisticLead(result))}
                      className="flex w-full items-center gap-3 px-3 py-2 text-left transition hover:bg-bg-weak-50 disabled:opacity-60">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-label-sm text-text-strong-950">{result.name}{result.company && <span className="font-normal text-text-sub-600"> · {result.company}</span>}</span>
                        {(result.stageName || result.pipelineName) && <span className="block truncate text-paragraph-xs text-text-soft-400">{[result.stageName, result.pipelineName].filter(Boolean).join(" · ")}</span>}
                      </span>
                      <span className="shrink-0 text-label-xs text-primary-base">Link</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : (
          <div className="space-y-3">
            {outside.length > 1 && (
              <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Attendee">
                {outside.map((attendee) => {
                  const selected = attendee.email === form.email;
                  return (
                    <button key={attendee.email} type="button" role="radio" aria-checked={selected} onClick={() => pickAttendee(attendee.email)}
                      className={cn("rounded-full px-2.5 py-1 text-label-xs ring-1 ring-inset transition", selected ? "bg-bg-soft-200 text-text-strong-950 ring-stroke-sub-300" : "bg-bg-weak-50 text-text-sub-600 ring-stroke-soft-200 hover:bg-bg-soft-200")}>
                      {attendee.name || attendee.email}
                    </button>
                  );
                })}
              </div>
            )}
            <label className="block space-y-1">
              <span className="text-label-xs text-text-sub-600">Email</span>
              <input type="email" value={form.email} disabled={working} onChange={(e) => setForm({ ...form, email: e.target.value })} className={fieldClass} placeholder="name@company.com" />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-label-xs text-text-sub-600">Name</span>
                <input value={form.name} disabled={working} onChange={(e) => setForm({ ...form, name: e.target.value })} className={fieldClass} placeholder="Their name" />
              </label>
              <label className="block space-y-1">
                <span className="text-label-xs text-text-sub-600">Company</span>
                <input value={form.company} disabled={working} onChange={(e) => setForm({ ...form, company: e.target.value })} className={fieldClass} placeholder="From their email domain" />
              </label>
            </div>
            <p className="text-paragraph-xs text-text-soft-400">Creates the person and a lead, with this meeting on it.</p>
          </div>
        )}
        {failure && <p role="alert" className="rounded-lg bg-error-lighter px-3 py-2 text-paragraph-sm text-error-dark">{failure}</p>}
      </Modal.Body>
      <Modal.Footer>
        <Modal.Close asChild><Button.Root variant="neutral" mode="stroke" size="small" disabled={working}>Cancel</Button.Root></Modal.Close>
        {mode === "create" && (
          <Button.Root variant="primary" mode="filled" size="small" disabled={!emailValid || working} onClick={create}>
            <Button.Icon as={working ? RiLoader4Line : RiUserAddLine} className={working ? "animate-spin" : undefined} />{working ? "Creating…" : "Create lead"}
          </Button.Root>
        )}
      </Modal.Footer>
    </>
  );
}
