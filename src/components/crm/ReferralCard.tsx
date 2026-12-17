"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { RiAddLine, RiArrowRightUpLine, RiCheckLine, RiCloseCircleLine, RiMailLine, RiPhoneLine, RiLinkedinLine, RiPencilLine, RiSendPlaneLine, RiUserAddLine, RiUserSharedLine } from "@remixicon/react";
import { Frame, FrameHeader, FramePanel } from "@/components/analytics/kit/Frame";
import { cn } from "@/utils/cn";
import {
  REFERRAL_CHANNELS,
  REFERRAL_CHANNEL_LABELS,
  referralCanCreateLead,
  referralChannelAvailable,
  referralDefaultChannels,
  referralDefaultEmailChoice,
  referralKindHint,
  referralStartFor,
  type Referral,
  type ReferralChannel,
  type ReferralChannelResult,
  type ReferralCreateLeadResponse,
  type ReferralCreateRequest,
  type ReferralEmailChoice,
  type ReferralStartRequest,
  type ReferralStartResponse,
  type ReferralSummary,
  type ReferralTargetsResponse,
  type ReferralUpdateRequest,
} from "@/lib/crm/referralTypes";
import { crmFetch, errorMessage } from "./crm-utils";
import { dangerButtonClass, primaryButtonClass, secondaryButtonClass } from "./CrmLayout";
import type { RowMutation } from "./ActionRowTools";

const inputClass = "h-9 w-full min-w-0 rounded-lg bg-bg-white-0 px-3 text-paragraph-sm text-text-strong-950 shadow-regular-xs ring-1 ring-inset ring-stroke-soft-200 placeholder:text-text-soft-400 focus:outline-none focus:ring-primary-base";
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Fields = { name: string; email: string; phone: string; linkedinUrl: string; role: string; companyName: string; anonymous: boolean };

const fieldsOf = (referral?: Partial<Referral>): Fields => ({
  name: referral?.name ?? "", email: referral?.email ?? "", phone: referral?.phone ?? "", linkedinUrl: referral?.linkedinUrl ?? "",
  role: referral?.role ?? "", companyName: referral?.companyName ?? "", anonymous: referral?.anonymous ?? false,
});

const orNull = (value: string) => value.trim() || null;

/** At least one way to identify them, and a plausible email when one is given. Phone format never blocks. */
function validate(fields: Fields): string | null {
  if (!fields.name.trim() && !fields.email.trim() && !fields.phone.trim() && !fields.linkedinUrl.trim()) return "Add a name, email, phone or LinkedIn.";
  if (fields.email.trim() && !EMAIL_PATTERN.test(fields.email.trim())) return "That email does not look right.";
  return null;
}

export function referralLabel(referral: Pick<Referral, "name" | "email" | "phone" | "linkedinUrl">): string {
  return referral.name || referral.email || referral.phone || referral.linkedinUrl || "referred contact";
}

/** Email / phone / LinkedIn chips, shared by the card and the Action required row. */
export function ReferralChips({ referral }: { referral: Pick<Referral, "email" | "phone" | "linkedinUrl" | "role"> }) {
  const chip = "inline-flex max-w-full items-center gap-1 rounded-md bg-bg-weak-50 px-1.5 py-0.5 text-paragraph-xs text-text-sub-600 ring-1 ring-inset ring-stroke-soft-200";
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {referral.role && <span className={chip}>{referral.role}</span>}
      {referral.email && <span className={chip}><RiMailLine className="size-3 shrink-0" aria-hidden="true" /><span className="truncate">{referral.email}</span></span>}
      {referral.phone && <span className={chip}><RiPhoneLine className="size-3 shrink-0" aria-hidden="true" /><span className="truncate">{referral.phone}</span></span>}
      {referral.linkedinUrl && <span className={chip}><RiLinkedinLine className="size-3 shrink-0" aria-hidden="true" />LinkedIn</span>}
    </span>
  );
}

/** What kind of referral it is (team only, shared inbox, …); nothing for a plain person. */
export function ReferralKindHint({ referral }: { referral: Partial<Pick<Referral, "kind">> }) {
  const hint = referralKindHint(referral.kind);
  if (!hint) return null;
  return <span className="inline-flex items-center rounded-md bg-warning-lighter px-1.5 py-0.5 text-paragraph-xs text-warning-base">{hint}</span>;
}

/** Shown beside "Create lead": what it does. */
const CREATE_LEAD_HINT = "Adds them as a lead with a call task";

function ReferralFields({ fields, onChange }: { fields: Fields; onChange: (next: Fields) => void }) {
  const set = (key: keyof Fields) => (event: React.ChangeEvent<HTMLInputElement>) => onChange({ ...fields, [key]: event.target.value });
  return (
    <div className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-2">
        <input className={inputClass} placeholder="Name" aria-label="Name" value={fields.name} onChange={set("name")} />
        <input className={inputClass} placeholder="Role" aria-label="Role" value={fields.role} onChange={set("role")} />
        <input className={inputClass} placeholder="Email" aria-label="Email" type="email" value={fields.email} onChange={set("email")} />
        <input className={inputClass} placeholder="Phone" aria-label="Phone" value={fields.phone} onChange={set("phone")} />
        <input className={inputClass} placeholder="LinkedIn URL" aria-label="LinkedIn URL" value={fields.linkedinUrl} onChange={set("linkedinUrl")} />
        <input className={inputClass} placeholder="Company" aria-label="Company" value={fields.companyName} onChange={set("companyName")} />
      </div>
      <label className="flex items-center gap-2 text-paragraph-sm text-text-sub-600">
        <input type="checkbox" checked={fields.anonymous} onChange={(event) => onChange({ ...fields, anonymous: event.target.checked })} />
        Don&apos;t name the referrer
      </label>
    </div>
  );
}

function ResultLine({ channel, result }: { channel: ReferralChannel; result: ReferralChannelResult }) {
  const tone = result.outcome === "enrolled" ? "text-success-base" : result.outcome === "failed" ? "text-error-base" : "text-text-sub-600";
  return (
    <li className="flex flex-wrap items-baseline gap-x-1.5 text-paragraph-xs">
      <span className="text-label-xs text-text-strong-950">{REFERRAL_CHANNEL_LABELS[channel]}</span>
      <span className={cn("capitalize", tone)}>{result.outcome}</span>
      <span className="text-text-sub-600">{result.campaignName}{result.message ? ` — ${result.message}` : ""}</span>
    </li>
  );
}

function PendingReferral({ referral, others, targets, targetsError, onChanged }: {
  referral: Referral;
  /** The record's other pending referrals (e.g. everyone a reply copied in): started with this one's choices when ticked. */
  others: Referral[];
  targets: ReferralTargetsResponse | null;
  targetsError: string;
  onChanged: (message: string) => void;
}) {
  const [withOthers, setWithOthers] = useState(true);
  const [editing, setEditing] = useState(false);
  const [fields, setFields] = useState<Fields>(() => fieldsOf(referral));
  const [chosen, setChosen] = useState<Partial<Record<ReferralChannel, string>>>({});
  // Only what the person changed; otherwise referralDefaultChannels decides (email / LinkedIn when the referral has them, never WhatsApp or AI call).
  const [off, setOff] = useState<Partial<Record<ReferralChannel, boolean>>>({});
  // Phone only: "Create lead" (a call task) instead of a campaign, unless the person asks for a campaign.
  const canCreateLead = referralCanCreateLead(referral);
  const [useCampaign, setUseCampaign] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // How the email goes out: every option the referral allows starts ticked, but a
  // shared inbox or a replacement gets a new thread (referralDefaultEmailChoice).
  const emailOptions = referral.emailOptions ?? null;
  const [emailChoice, setEmailChoice] = useState<ReferralEmailChoice>(() => referralDefaultEmailChoice(referral));
  const copyMode = emailChoice.ccReferrer ? "cc" : emailChoice.bccReferrer ? "bcc" : "none";
  const referrerFirst = emailOptions?.referrerName?.split(/\s+/)[0] ?? "the referrer";

  // Default each channel's campaign to the suggested one, once targets arrive.
  useEffect(() => {
    if (!targets) return;
    setChosen((current) => {
      const next = { ...current };
      for (const channel of REFERRAL_CHANNELS) {
        if (next[channel] === undefined) next[channel] = targets[channel]?.find((target) => target.suggested)?.id ?? "";
      }
      return next;
    });
  }, [targets]);

  const run = async (work: () => Promise<string>) => {
    setBusy(true);
    setError("");
    try { onChanged(await work()); }
    catch (cause) { setError(errorMessage(cause)); }
    finally { setBusy(false); }
  };

  const save = () => {
    const invalid = validate(fields);
    if (invalid) { setError(invalid); return; }
    const body: ReferralUpdateRequest = {
      name: orNull(fields.name), email: orNull(fields.email), phone: orNull(fields.phone), linkedinUrl: orNull(fields.linkedinUrl),
      role: orNull(fields.role), companyName: orNull(fields.companyName), anonymous: fields.anonymous,
    };
    void run(async () => {
      await crmFetch<Referral>(`/referrals/${referral.id}`, { method: "PATCH", body: JSON.stringify(body) });
      setEditing(false);
      return "Referral updated";
    });
  };

  const defaults = referralDefaultChannels(referral);
  const isOff = (channel: ReferralChannel) => off[channel] ?? !defaults.includes(channel);
  const selected = REFERRAL_CHANNELS.filter((channel) => referralChannelAvailable(referral, channel) && !isOff(channel) && chosen[channel]);
  // Only a name (e.g. "reach out to Harshini"): no channel can start until a detail is added, so ask for one in place.
  const reachable = REFERRAL_CHANNELS.some((channel) => referralChannelAvailable(referral, channel));
  const label = referralLabel(referral);
  const startEditing = () => { setFields(fieldsOf(referral)); setError(""); setEditing(true); };
  const setDetail = (key: "email" | "phone" | "linkedinUrl") => (event: React.ChangeEvent<HTMLInputElement>) => setFields((current) => ({ ...current, [key]: event.target.value }));
  const hasDetail = Boolean(fields.email.trim() || fields.phone.trim() || fields.linkedinUrl.trim());
  const channelsChosen: Partial<Record<ReferralChannel, string>> = {};
  for (const channel of selected) channelsChosen[channel] = chosen[channel];
  // The others these choices can reach; a name-only one waits for its own details.
  const alongside = others.filter((other) => referralStartFor(other, channelsChosen, emailChoice) !== null);
  const together = withOthers && alongside.length > 0;
  const start = () => void run(async () => {
    const body: ReferralStartRequest = channelsChosen.email ? { channels: channelsChosen, email: emailChoice } : { channels: channelsChosen };
    const response = await crmFetch<ReferralStartResponse>(`/referrals/${referral.id}/start`, { method: "POST", body: JSON.stringify(body) });
    let failed = Object.values(response.results).filter((result) => result?.outcome === "failed").length;
    if (!together) return failed ? `Outreach to ${label} started, ${failed} channel${failed === 1 ? "" : "s"} failed` : `Outreach to ${label} started`;
    // One at a time, each on its own: one refused never stops the rest.
    const refused: string[] = [];
    let started = 1;
    for (const other of alongside) {
      const otherBody = referralStartFor(other, channelsChosen, emailChoice);
      if (!otherBody) continue;
      try {
        const result = await crmFetch<ReferralStartResponse>(`/referrals/${other.id}/start`, { method: "POST", body: JSON.stringify(otherBody) });
        started += 1;
        failed += Object.values(result.results).filter((value) => value?.outcome === "failed").length;
      } catch (cause) {
        refused.push(`${referralLabel(other)}: ${errorMessage(cause)}`);
      }
    }
    const waiting = others.length - alongside.length;
    return [
      `Outreach started to ${started} referred ${started === 1 ? "person" : "people"}`,
      failed ? `${failed} channel${failed === 1 ? "" : "s"} failed` : "",
      refused.length ? `not started: ${refused.join("; ")}` : "",
      waiting ? `${waiting} still need${waiting === 1 ? "s" : ""} a contact detail` : "",
    ].filter(Boolean).join(", ");
  });
  const createLead = () => void run(async () => {
    const response = await crmFetch<ReferralCreateLeadResponse>(`/referrals/${referral.id}/create-lead`, { method: "POST", body: "{}" });
    return `${response.person.name ?? label} added as a lead with a call task`;
  });
  const showChannels = !canCreateLead || useCampaign;
  const dismiss = () => void run(async () => {
    await crmFetch<Referral>(`/referrals/${referral.id}/dismiss`, { method: "POST", body: "{}" });
    return "Referral dismissed";
  });

  return (
    <div className="space-y-3 px-4 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <p className="truncate text-label-sm text-text-strong-950">{label}{referral.companyName ? <span className="text-text-sub-600"> · {referral.companyName}</span> : null}</p>
          <ReferralChips referral={referral} />
          <ReferralKindHint referral={referral} />
          {referral.anonymous && <p className="text-paragraph-xs text-warning-base">Asked not to be named to them.</p>}
        </div>
        {!editing && <button type="button" className={cn(secondaryButtonClass, "h-7 px-2 text-label-xs")} onClick={startEditing}><RiPencilLine className="size-3.5" aria-hidden="true" />Edit</button>}
      </div>
      {referral.context && <p className="border-l-2 border-stroke-soft-200 pl-2.5 text-paragraph-xs italic text-text-sub-600">&ldquo;{referral.context}&rdquo;</p>}

      {editing ? (
        <>
          <ReferralFields fields={fields} onChange={setFields} />
          <div className="flex gap-2">
            <button type="button" disabled={busy} className={cn(primaryButtonClass, "h-8")} onClick={save}>Save</button>
            <button type="button" disabled={busy} className={cn(secondaryButtonClass, "h-8")} onClick={() => { setEditing(false); setError(""); }}>Cancel</button>
          </div>
        </>
      ) : !reachable ? (
        <div className="space-y-2 rounded-lg bg-bg-weak-50 p-2.5 ring-1 ring-inset ring-stroke-soft-200">
          <p className="text-paragraph-xs text-text-sub-600">No way to reach {label} yet. Add an email, phone or LinkedIn, or ask {referrerFirst} for one in your reply.</p>
          <div className="grid gap-2 sm:grid-cols-3">
            <input className={inputClass} placeholder="Email" aria-label="Email" type="email" value={fields.email} onChange={setDetail("email")} />
            <input className={inputClass} placeholder="Phone" aria-label="Phone" value={fields.phone} onChange={setDetail("phone")} />
            <input className={inputClass} placeholder="LinkedIn URL" aria-label="LinkedIn URL" value={fields.linkedinUrl} onChange={setDetail("linkedinUrl")} />
          </div>
        </div>
      ) : !showChannels ? (
        <div className="space-y-1 rounded-lg bg-bg-weak-50 p-2.5 ring-1 ring-inset ring-stroke-soft-200">
          <p className="text-paragraph-xs text-text-sub-600">Only a phone number for {label}: a person calls them. The call task is due now.</p>
          <button type="button" className="text-paragraph-xs text-text-sub-600 underline-offset-2 hover:text-text-strong-950 hover:underline" onClick={() => setUseCampaign(true)}>
            Use a WhatsApp or AI call campaign instead
          </button>
        </div>
      ) : (
        <div className="space-y-2 rounded-lg bg-bg-weak-50 p-2.5 ring-1 ring-inset ring-stroke-soft-200">
          {targetsError && <p className="text-paragraph-xs text-error-base">{targetsError}</p>}
          {REFERRAL_CHANNELS.map((channel) => {
            const available = referralChannelAvailable(referral, channel);
            const options = targets?.[channel] ?? [];
            const checked = available && !isOff(channel) && Boolean(chosen[channel]);
            return (
              <div key={channel} className={cn("grid grid-cols-[7rem_minmax(0,1fr)] items-center gap-2", !available && "opacity-50")}>
                <label className="flex items-center gap-2 text-label-sm text-text-strong-950">
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={!available || !chosen[channel]}
                    onChange={(event) => setOff((current) => ({ ...current, [channel]: !event.target.checked }))}
                  />
                  {REFERRAL_CHANNEL_LABELS[channel]}
                </label>
                {available ? (
                  <select
                    className={cn(inputClass, "h-8 text-paragraph-xs")}
                    aria-label={`${REFERRAL_CHANNEL_LABELS[channel]} campaign`}
                    value={chosen[channel] ?? ""}
                    disabled={!targets}
                    onChange={(event) => { setChosen((current) => ({ ...current, [channel]: event.target.value })); setOff((current) => ({ ...current, [channel]: false })); }}
                  >
                    <option value="">{!targets ? "Loading campaigns…" : options.length ? "No campaign" : "No campaigns available"}</option>
                    {options.map((target) => <option key={target.id} value={target.id}>{target.name}{target.status ? ` (${target.status})` : ""}</option>)}
                  </select>
                ) : (
                  <button type="button" className="justify-self-start text-paragraph-xs text-text-sub-600 underline-offset-2 hover:text-text-strong-950 hover:underline" onClick={startEditing}>
                    Add {channel === "email" ? "an email" : channel === "linkedin" ? "a LinkedIn URL" : "a phone number"}
                  </button>
                )}
                {checked && channel === "email" && emailOptions && (emailOptions.mailbox || emailOptions.threadSubject || emailOptions.referrerEmail) && (
                  <div className="col-start-2 space-y-1">
                    {emailOptions.mailbox && (
                      <label className="flex items-start gap-2 text-paragraph-xs text-text-strong-950">
                        <input
                          type="checkbox"
                          className="mt-0.5"
                          checked={emailChoice.sameMailbox || emailChoice.sameThread}
                          disabled={emailChoice.sameThread}
                          onChange={(event) => setEmailChoice((current) => ({ ...current, sameMailbox: event.target.checked }))}
                        />
                        <span>Send from {emailOptions.mailbox}<span className="text-text-sub-600">, the mailbox that emailed {referrerFirst}</span></span>
                      </label>
                    )}
                    {emailOptions.threadSubject && (
                      <label className="flex items-start gap-2 text-paragraph-xs text-text-strong-950">
                        <input
                          type="checkbox"
                          className="mt-0.5"
                          checked={emailChoice.sameThread}
                          onChange={(event) => setEmailChoice((current) => ({ ...current, sameThread: event.target.checked, sameMailbox: event.target.checked || current.sameMailbox }))}
                        />
                        <span>Reply on {referrerFirst}&apos;s thread <span className="text-text-sub-600">&ldquo;{emailOptions.threadSubject}&rdquo;</span></span>
                      </label>
                    )}
                    {emailOptions.referrerEmail && (
                      <label className="flex flex-wrap items-center gap-2 text-paragraph-xs text-text-strong-950">
                        <span>Copy {referrerFirst}</span>
                        <select
                          className={cn(inputClass, "h-7 w-auto py-0 text-paragraph-xs")}
                          aria-label={`Copy ${referrerFirst}`}
                          value={copyMode}
                          onChange={(event) => setEmailChoice((current) => ({ ...current, ccReferrer: event.target.value === "cc", bccReferrer: event.target.value === "bcc" }))}
                        >
                          <option value="cc">Cc</option>
                          <option value="bcc">Bcc</option>
                          <option value="none">Don&apos;t copy</option>
                        </select>
                        <span className="text-text-sub-600">({emailOptions.referrerEmail})</span>
                      </label>
                    )}
                    <p className="text-paragraph-xs text-text-sub-600">Every step of the campaign goes out this way, on its own.</p>
                  </div>
                )}
                {checked && (() => {
                  const status = options.find((target) => target.id === chosen[channel])?.status;
                  return status && status !== "active" ? (
                    <p className="col-start-2 text-paragraph-xs text-warning-base">This campaign is {status}: nothing sends until it is launched.</p>
                  ) : null;
                })()}
              </div>
            );
          })}
        </div>
      )}

      {error && <p role="alert" className="text-paragraph-xs text-error-base">{error}</p>}
      {!editing && (
        <div className="flex flex-wrap items-center gap-2">
          {canCreateLead && (
            <button type="button" disabled={busy} className={showChannels ? secondaryButtonClass : primaryButtonClass} onClick={createLead} title={CREATE_LEAD_HINT}>
              <RiUserAddLine className="size-4" aria-hidden="true" />Create lead
            </button>
          )}
          {reachable && showChannels ? (
            <button type="button" disabled={busy || !selected.length} className={primaryButtonClass} onClick={start}>
              <RiSendPlaneLine className="size-4" aria-hidden="true" />{together ? `Start outreach to all ${alongside.length + 1}` : `Start outreach to ${label}`}
            </button>
          ) : reachable ? null : (
            <button type="button" disabled={busy || !hasDetail} className={primaryButtonClass} onClick={save}>
              <RiCheckLine className="size-4" aria-hidden="true" />Save details
            </button>
          )}
          <button type="button" disabled={busy} className={dangerButtonClass} onClick={dismiss}><RiCloseCircleLine className="size-4" aria-hidden="true" />Dismiss</button>
          {canCreateLead && !showChannels && <span className="text-paragraph-xs text-text-sub-600">{CREATE_LEAD_HINT}.</span>}
          {reachable && showChannels && !selected.length && <span className="text-paragraph-xs text-text-sub-600">Pick a campaign for at least one channel.</span>}
        </div>
      )}
      {!editing && reachable && showChannels && alongside.length > 0 && (
        <label className="flex items-start gap-2 text-paragraph-xs text-text-strong-950">
          <input type="checkbox" className="mt-0.5" checked={withOthers} onChange={(event) => setWithOthers(event.target.checked)} />
          <span>Also start {alongside.map(referralLabel).join(", ")} <span className="text-text-sub-600">with these campaigns and email settings, each as their own lead</span></span>
        </label>
      )}
    </div>
  );
}

function StartedReferral({ referral }: { referral: Referral }) {
  // "Create lead" enrolled nobody: say so instead of per-channel results.
  const results = referral.leadCreatedAt ? [] : REFERRAL_CHANNELS.flatMap((channel) => { const result = referral.channels?.[channel]; return result ? [[channel, result] as const] : []; });
  return (
    <div className="space-y-1.5 px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <p className="flex min-w-0 items-center gap-1.5 truncate text-label-sm text-text-strong-950"><RiCheckLine className="size-4 shrink-0 text-success-base" aria-hidden="true" />{referralLabel(referral)} <span className="text-text-sub-600">· {referral.leadCreatedAt ? "Lead created" : "outreach started"}</span></p>
        {referral.referredPersonId && <Link href="/leads" className="inline-flex shrink-0 items-center gap-0.5 text-label-xs text-primary-base hover:underline">View lead<RiArrowRightUpLine className="size-3.5" aria-hidden="true" /></Link>}
      </div>
      {results.length > 0 && <ul className="space-y-0.5 pl-5.5">{results.map(([channel, result]) => <ResultLine key={channel} channel={channel} result={result} />)}</ul>}
    </div>
  );
}

function AddReferralForm({ recordId, onDone, onCancel }: { recordId: string; onDone: (message: string) => void; onCancel: () => void }) {
  const [fields, setFields] = useState<Fields>(() => fieldsOf());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async () => {
    const invalid = validate(fields);
    if (invalid) { setError(invalid); return; }
    setBusy(true);
    setError("");
    const body: ReferralCreateRequest = {
      name: orNull(fields.name), email: orNull(fields.email), phone: orNull(fields.phone), linkedinUrl: orNull(fields.linkedinUrl),
      role: orNull(fields.role), companyName: orNull(fields.companyName), anonymous: fields.anonymous,
    };
    try { await crmFetch<Referral>(`/records/${recordId}/referrals`, { method: "POST", body: JSON.stringify(body) }); onDone("Referral added"); }
    catch (cause) { setError(errorMessage(cause)); setBusy(false); }
  };
  return (
    <div className="space-y-3 px-4 py-3">
      <ReferralFields fields={fields} onChange={setFields} />
      {error && <p role="alert" className="text-paragraph-xs text-error-base">{error}</p>}
      <div className="flex gap-2">
        <button type="button" disabled={busy} className={cn(primaryButtonClass, "h-8")} onClick={() => void submit()}>Add referral</button>
        <button type="button" disabled={busy} className={cn(secondaryButtonClass, "h-8")} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

/**
 * The record's referrals: pending ones to act on, started ones with what
 * happened per channel, dismissed ones as a muted line. Shown when there are
 * referrals; with none, only a small "Add referral" button.
 * `onChanged` receives a success message and should reload the record.
 */
export function ReferralCard({ recordId, referrals, onChanged }: { recordId: string; referrals: Referral[]; onChanged: (message: string) => void }) {
  const [adding, setAdding] = useState(false);
  const [targets, setTargets] = useState<ReferralTargetsResponse | null>(null);
  const [targetsError, setTargetsError] = useState("");
  const hasPending = referrals.some((referral) => referral.status === "pending");

  useEffect(() => {
    if (!hasPending || targets) return;
    let cancelled = false;
    crmFetch<ReferralTargetsResponse>("/referrals/targets")
      .then((result) => { if (!cancelled) setTargets(result); })
      .catch((cause) => { if (!cancelled) setTargetsError(errorMessage(cause)); });
    return () => { cancelled = true; };
  }, [hasPending, targets]);

  const done = (message: string) => { setAdding(false); onChanged(message); };

  if (!referrals.length && !adding) {
    return <div><button type="button" className="inline-flex items-center gap-1 text-label-xs text-text-sub-600 hover:text-text-strong-950" onClick={() => setAdding(true)}><RiAddLine className="size-3.5" aria-hidden="true" />Add referral</button></div>;
  }
  return (
    <Frame>
      <FrameHeader
        title="Referrals"
        description={hasPending ? (referrals.filter((referral) => referral.status === "pending").length > 1 ? "People this lead pointed us to." : "Someone this lead pointed us to.") : undefined}
        actions={!adding ? <button type="button" className={cn(secondaryButtonClass, "h-7 px-2 text-label-xs")} onClick={() => setAdding(true)}><RiAddLine className="size-3.5" aria-hidden="true" />Add referral</button> : undefined}
      />
      <FramePanel className="divide-y divide-stroke-soft-200 p-0 sm:p-0">
        {adding && <AddReferralForm recordId={recordId} onDone={done} onCancel={() => setAdding(false)} />}
        {referrals.map((referral) => referral.status === "pending"
          ? <PendingReferral key={referral.id} referral={referral} others={referrals.filter((other) => other.status === "pending" && other.id !== referral.id)} targets={targets} targetsError={targetsError} onChanged={done} />
          : referral.status === "started"
            ? <StartedReferral key={referral.id} referral={referral} />
            : <p key={referral.id} className="flex items-center gap-1.5 px-4 py-2 text-paragraph-xs text-text-soft-400"><RiUserSharedLine className="size-3.5" aria-hidden="true" />{referralLabel(referral)} · referral dismissed</p>)}
      </FramePanel>
    </Frame>
  );
}

/**
 * The Action required row's version: who was referred and how to reach them,
 * Start outreach (opens the record, where campaigns are picked) and Dismiss;
 * for a referral with only a phone number, Create lead (a call task) instead.
 */
export function ReferralRowTools({ referral, href, busy, onMutate }: {
  referral: ReferralSummary;
  href: string;
  busy: boolean;
  onMutate: RowMutation;
}) {
  const label = referralLabel(referral);
  // A reply that copies in several people has a referral each; all start from the record.
  const others = Math.max(0, (referral.pendingCount ?? 1) - 1);
  // Only a phone number: make them a lead with a call task right here; several referrals start from the record.
  const createLead = others === 0 && referralCanCreateLead(referral);
  return (
    <div className="space-y-1.5">
      <div className="min-w-0">
        <p className="flex items-center gap-1.5 truncate text-label-sm text-text-strong-950"><RiUserSharedLine className="size-4 shrink-0 text-text-soft-400" aria-hidden="true" />{label}{others > 0 && <span className="shrink-0 text-text-sub-600">+{others} more</span>}</p>
        <div className="mt-1 flex flex-wrap items-center gap-1.5"><ReferralChips referral={referral} /><ReferralKindHint referral={referral} /></div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {createLead ? (
          <>
            <button type="button" disabled={busy} className={cn(primaryButtonClass, "h-8")} title={CREATE_LEAD_HINT} onClick={() => void onMutate(`/referrals/${referral.id}/create-lead`, {}, "POST", `${label} added as a lead with a call task`)}>Create lead</button>
            <Link href={href} className={cn(secondaryButtonClass, "h-8")}>Open</Link>
          </>
        ) : (
          <Link href={href} className={cn(primaryButtonClass, "h-8")}>{others > 0 ? `Start outreach (${others + 1})` : "Start outreach"}</Link>
        )}
        <button type="button" disabled={busy} className={dangerButtonClass} onClick={() => void onMutate(`/referrals/${referral.id}/dismiss`, {}, "POST", "Referral dismissed")}>Dismiss</button>
        {createLead && <span className="text-paragraph-xs text-text-sub-600">{CREATE_LEAD_HINT}.</span>}
      </div>
    </div>
  );
}
