"use client";
/* eslint-disable react-hooks/set-state-in-effect */

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { RiAddLine, RiArrowDownSLine, RiDeleteBinLine, RiGlobalLine, RiLinkM, RiLoader4Line, RiPencilLine, RiWhatsappLine } from "@remixicon/react";
import * as Badge from "@/components/alignui/badge";
import * as Button from "@/components/alignui/button";
import * as Modal from "@/components/alignui/modal";
import * as Select from "@/components/alignui/select";
import { Frame, FramePanel } from "@/components/analytics/kit/Frame";
import { FormError, TextField } from "@/components/calls/fields";
import { errorMessage } from "@/components/crm/crm-utils";
import { EmptyState } from "@/components/page/EmptyState";
import { AccountLimitDialog } from "@/components/settings/AccountLimitDialog";
import { Callout } from "@/components/settings/SettingsKit";
import { SettingsPage } from "@/components/settings/SettingsPage";
import { hoursInvalid, hoursSummary, StationHoursEditor } from "@/components/calling/ai/StationHoursEditor";
import {
  cancelStationLink,
  createCallingProxy,
  deleteCallingProxy,
  deleteCallingStation,
  listCallingProxies,
  listCallingStations,
  startStationLink,
  updateCallingProxy,
  updateCallingStation,
} from "@/lib/calls/client";
import {
  PROXY_PROTOCOLS,
  STATION_LAUNCHERS,
  usesGoLogin,
  type CallingProxy,
  type CallingStation,
  type ProxyProtocol,
  type StationGroupAdmin,
  type StationLauncher,
  type StationPurpose,
} from "@/lib/calls/stationContract";
import type { StationAiSettings, StationAiSettingsResponse } from "@/lib/calls/aiCampaigns/api";
import { listStationAiSettings, updateStationAiSettings } from "@/lib/calls/aiCampaigns/client";
import { numberRule, type WeeklyHours } from "@/lib/channels/rules";
import { listWhatsappAccounts, setDefaultWhatsappAccount, setWhatsappNewChatsPerDay } from "@/lib/whatsapp/client";
import type { WhatsappAccountSummary } from "@/lib/whatsapp/contract";
import { cn } from "@/utils/cn";
import { AddNumberDialog, NO_PROXY } from "./AddNumberDialog";
import { cleanGroupAdmins, GroupAdminsEditor } from "./GroupAdminsEditor";
import { NumberCard } from "./NumberCard";
import { LAUNCHER_LABEL, PURPOSE_LABEL, type WhatsappNumberRules } from "./numberWords";
import { UnipileNumbersSection } from "./UnipileNumbersSection";

/** Fast while something is happening (a link code to show, a call to follow), slow otherwise. */
const POLL_BUSY_MS = 3000;
const POLL_IDLE_MS = 15000;

type EditDraft = {
  name: string;
  launcher: StationLauncher;
  gologinProfileId: string;
  proxyId: string;
  /** AI calls a day from this number; blank = the organization's rule. */
  callsPerDay: string;
  /** Its own calling hours; null = the organization's rule. */
  callingHours: WeeklyHours | null;
  purpose: StationPurpose;
  groupAdmins: StationGroupAdmin[];
};
const FALLBACK_HOURS: WeeklyHours = { timezone: "Asia/Kolkata", days: [1, 2, 3, 4, 5, 6], start: "12:00", end: "19:00" };

type ProxyDraft = {
  label: string;
  protocol: ProxyProtocol;
  host: string;
  port: string;
  username: string;
  password: string;
  country: string;
  timezone: string;
  provider: string;
  notes: string;
};
const EMPTY_PROXY_DRAFT: ProxyDraft = {
  label: "",
  protocol: "http",
  host: "",
  port: "",
  username: "",
  password: "",
  country: "IN",
  timezone: "Asia/Kolkata",
  provider: "",
  notes: "",
};

/**
 * Settings → WhatsApp → Numbers: every WhatsApp number. Each one AgentSDR
 * runs itself is a calling station (WhatsApp Web in a browser profile on the
 * call worker), for outreach (calls and messages; it also has a mirrored
 * whatsapp_accounts row carrying "Default" and "New chats a day") or for
 * customers (WhatsApp groups only). Numbers still connected through Unipile
 * follow in their own section while any exist.
 */
export function WhatsappNumbersSettings({ rules, gologinConnected }: { rules: WhatsappNumberRules; gologinConnected: boolean }) {
  const [stations, setStations] = useState<CallingStation[] | null>(null);
  const [accounts, setAccounts] = useState<WhatsappAccountSummary[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  /** The id of the number being edited. */
  const [editFor, setEditFor] = useState<string | null>(null);
  const [draft, setDraft] = useState<EditDraft | null>(null);
  const [editAdvanced, setEditAdvanced] = useState(false);
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<CallingStation | null>(null);
  /** Numbers whose wrong-account question the operator put off ("Decide later"), until the page reloads. */
  const [putOff, setPutOff] = useState<ReadonlySet<string>>(new Set());
  const [proxies, setProxies] = useState<CallingProxy[]>([]);
  /** Each number's own AI calls a day and calling hours, and the organization rules they fall back to. */
  const [aiSettings, setAiSettings] = useState<StationAiSettingsResponse | null>(null);
  const [limitAccount, setLimitAccount] = useState<WhatsappAccountSummary | null>(null);
  const [proxiesOpen, setProxiesOpen] = useState(false);
  /** "new", or the id of the IP being edited. */
  const [proxyFormFor, setProxyFormFor] = useState<string | null>(null);
  const [proxyDraft, setProxyDraft] = useState<ProxyDraft>(EMPTY_PROXY_DRAFT);
  const [proxyFormError, setProxyFormError] = useState("");
  const [deletingProxy, setDeletingProxy] = useState<CallingProxy | null>(null);

  const load = useCallback(async () => {
    try {
      const [stationList, proxyList, accountList, ai] = await Promise.all([
        listCallingStations(),
        listCallingProxies(),
        listWhatsappAccounts(),
        // Shown beside each number; the page works without it.
        listStationAiSettings().catch(() => null),
      ]);
      setStations(stationList.stations);
      setProxies(proxyList.proxies);
      setAccounts(accountList.accounts);
      if (ai) setAiSettings(ai);
      setError("");
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }, []);

  const hot = stations?.some((station) => station.link !== null || station.busyCallId !== null) ?? false;
  useEffect(() => {
    void load();
    const interval = setInterval(() => void load(), hot ? POLL_BUSY_MS : POLL_IDLE_MS);
    return () => clearInterval(interval);
  }, [load, hot]);

  const putStation = (next: CallingStation) =>
    setStations((current) => (current?.some((item) => item.id === next.id) ? current.map((item) => (item.id === next.id ? next : item)) : [...(current ?? []), next]));

  /** Runs one action on a number and swaps the number it returns into the list. */
  const act = async (station: CallingStation, run: () => Promise<{ station: CallingStation }>) => {
    setBusyId(station.id);
    setError("");
    setNotice("");
    try {
      putStation((await run()).station);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusyId(null);
    }
  };

  const makeDefault = async (station: CallingStation, account: WhatsappAccountSummary) => {
    setBusyId(station.id);
    setError("");
    try {
      await setDefaultWhatsappAccount(account.id);
      await load();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusyId(null);
    }
  };

  // A link that ended on another WhatsApp account than the number: ask which is right.
  const wrongAccount =
    stations?.find((station) => station.linkedPhone !== null && station.linkedPhone !== station.phone && station.link === null && !putOff.has(station.id)) ?? null;

  const aiOf = (stationId: string): StationAiSettings | null => aiSettings?.settings.find((item) => item.stationId === stationId) ?? null;
  const accountOf = (stationId: string): WhatsappAccountSummary | null => accounts.find((account) => account.stationId === stationId) ?? null;
  const unipileAccounts = accounts.filter((account) => account.provider === "unipile");

  const openEdit = (station: CallingStation) => {
    const own = aiOf(station.id);
    setDraft({
      name: station.name,
      launcher: station.launcher,
      gologinProfileId: station.gologinProfileId ?? "",
      proxyId: station.proxyId ?? NO_PROXY,
      callsPerDay: own?.callsPerDay != null ? String(own.callsPerDay) : "",
      callingHours: own?.callingHours ?? null,
      purpose: station.purpose,
      groupAdmins: station.groupAdmins,
    });
    setEditAdvanced(false);
    setFormError("");
    setEditFor(station.id);
  };

  const saveEdit = async () => {
    if (!draft || !editFor) return;
    const gologinProfileId = usesGoLogin(draft.launcher) ? draft.gologinProfileId.trim() || null : null;
    const proxyId = draft.proxyId === NO_PROXY ? null : draft.proxyId;
    const callsPerDay = draft.callsPerDay.trim() === "" ? null : Number(draft.callsPerDay);
    if (callsPerDay !== null && (!Number.isInteger(callsPerDay) || callsPerDay < 1 || callsPerDay > 100)) {
      return setFormError("AI calls a day must be a whole number from 1 to 100, or blank to use the organization's rule.");
    }
    if (draft.callingHours && hoursInvalid(draft.callingHours)) return setFormError("Calling hours need at least one day and an end after the start.");
    const admins = draft.purpose === "customer" ? cleanGroupAdmins(draft.groupAdmins) : { admins: [], error: null };
    if (admins.error) return setFormError(admins.error);
    setSaving(true);
    setFormError("");
    try {
      const { station } = await updateCallingStation(editFor, {
        name: draft.name.trim(),
        launcher: draft.launcher,
        gologinProfileId,
        proxyId,
        purpose: draft.purpose,
        groupAdmins: admins.admins,
      });
      putStation(station);
      // Only touched when it differs, so saving the other fields never rewrites a number's AI limits.
      const before = aiOf(editFor);
      if (draft.purpose === "outreach" && (callsPerDay !== (before?.callsPerDay ?? null) || JSON.stringify(draft.callingHours) !== JSON.stringify(before?.callingHours ?? null))) {
        await updateStationAiSettings(editFor, { callsPerDay, callingHours: draft.callingHours });
      }
      setEditFor(null);
      void load();
    } catch (cause) {
      setFormError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  };

  const openAddProxy = () => {
    setProxyDraft(EMPTY_PROXY_DRAFT);
    setProxyFormError("");
    setProxyFormFor("new");
  };
  const openEditProxy = (proxy: CallingProxy) => {
    setProxyDraft({
      label: proxy.label,
      protocol: proxy.protocol,
      host: proxy.host,
      port: String(proxy.port),
      username: proxy.username ?? "",
      password: "",
      country: proxy.country ?? "",
      timezone: proxy.timezone ?? "",
      provider: proxy.provider ?? "",
      notes: proxy.notes ?? "",
    });
    setProxyFormError("");
    setProxyFormFor(proxy.id);
  };

  const saveProxy = async () => {
    const port = Number(proxyDraft.port);
    if (!proxyDraft.host.trim()) return setProxyFormError("Host is required.");
    if (!Number.isInteger(port) || port < 1 || port > 65535) return setProxyFormError("Port must be a number from 1 to 65535.");
    setSaving(true);
    setProxyFormError("");
    const request = {
      label: proxyDraft.label.trim(),
      protocol: proxyDraft.protocol,
      host: proxyDraft.host.trim(),
      port,
      username: proxyDraft.username.trim() || null,
      country: proxyDraft.country.trim().toUpperCase() || null,
      timezone: proxyDraft.timezone.trim() || null,
      provider: proxyDraft.provider.trim() || null,
      notes: proxyDraft.notes.trim() || null,
      // Left out when blank, so an edit keeps the saved password.
      ...(proxyDraft.password ? { password: proxyDraft.password } : {}),
    };
    try {
      if (proxyFormFor === "new") await createCallingProxy(request);
      else if (proxyFormFor) await updateCallingProxy(proxyFormFor, request);
      setProxyFormFor(null);
      await load();
    } catch (cause) {
      setProxyFormError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  };

  const confirmDeleteProxy = async () => {
    if (!deletingProxy) return;
    setSaving(true);
    try {
      await deleteCallingProxy(deletingProxy.id);
      setDeletingProxy(null);
      await load();
    } catch (cause) {
      setError(errorMessage(cause));
      setDeletingProxy(null);
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    setSaving(true);
    setNotice("");
    try {
      const { warning } = await deleteCallingStation(deleting.id);
      setStations((current) => (current ?? []).filter((item) => item.id !== deleting.id));
      setDeleting(null);
      if (warning) setError(warning);
      void load();
    } catch (cause) {
      setError(errorMessage(cause));
      setDeleting(null);
    } finally {
      setSaving(false);
    }
  };

  const addButton = (
    <Button.Root variant="primary" mode="filled" size="small" onClick={() => setAdding(true)}>
      <Button.Icon as={RiAddLine} />
      Add number
    </Button.Root>
  );

  const editing = editFor ? stations?.find((station) => station.id === editFor) ?? null : null;
  const editingProxy = proxyFormFor && proxyFormFor !== "new" ? proxies.find((proxy) => proxy.id === proxyFormFor) : null;
  const canSaveProxy = proxyDraft.label.trim() && proxyDraft.host.trim() && proxyDraft.port.trim();
  /** An IP is offered to a number while it is free or already that number's. */
  const proxyChoices = proxies.filter((proxy) => proxy.stationId === null || proxy.stationId === editFor);
  const canSaveEdit = draft !== null && draft.name.trim() !== "" && (!usesGoLogin(draft.launcher) || draft.gologinProfileId.trim() !== "");

  return (
    <SettingsPage
      title="WhatsApp numbers"
      description="Every WhatsApp number AgentSDR uses. Each runs in its own browser on the call worker: outreach numbers call and message leads, customer numbers create customers' WhatsApp groups."
      actions={addButton}
    >
      <div className="space-y-5">
        {!gologinConnected && (
          <Callout tone="info" title="Connect GoLogin first">
            Each number runs in a GoLogin browser profile that AgentSDR creates for you. Add your GoLogin API token in{" "}
            <Link href="/settings/whatsapp-connection" className="underline">Settings → WhatsApp → Integrations</Link>.
          </Callout>
        )}
        {notice && <Callout tone="success">{notice}</Callout>}
        {error && <Callout tone="error">{error}</Callout>}

        {stations === null ? (
          !error && (
            <div className="flex justify-center py-12" aria-busy="true" aria-label="Loading WhatsApp numbers">
              <RiLoader4Line className="size-5 animate-spin text-text-soft-400" aria-hidden="true" />
            </div>
          )
        ) : stations.length === 0 ? (
          <Frame>
            <FramePanel>
              <EmptyState
                icon={RiWhatsappLine}
                title="No WhatsApp numbers yet"
                description="Add a number, then type the code AgentSDR shows on the phone that has it. That's all it takes."
                action={addButton}
              />
            </FramePanel>
          </Frame>
        ) : (
          <div className="space-y-3">
            {stations.map((station) => {
              const account = station.purpose === "outreach" ? accountOf(station.id) : null;
              return (
                <NumberCard
                  key={station.id}
                  station={station}
                  account={account}
                  ai={aiOf(station.id)}
                  aiRules={aiSettings?.rules ?? null}
                  newChatsRule={rules.newChatsPerDay}
                  busy={busyId === station.id}
                  // By QR: WhatsApp rate-limits phone-number codes ("Too many attempts", 8 Dec 2026).
                  // Relinking a number logged in as the wrong account starts it logged out.
                  onLink={() => void act(station, () => startStationLink(station.id, { qr: true, fresh: station.linkedPhone !== null && station.linkedPhone !== station.phone }))}
                  onLinkQr={() => void act(station, () => startStationLink(station.id, { qr: true }))}
                  onCancelLink={() => void act(station, () => cancelStationLink(station.id))}
                  onToggle={() => void act(station, () => updateCallingStation(station.id, { status: station.status === "paused" ? "active" : "paused" }))}
                  onEdit={() => openEdit(station)}
                  onDelete={() => setDeleting(station)}
                  onUseLinkedPhone={() => void act(station, () => updateCallingStation(station.id, { phone: station.linkedPhone! }))}
                  onMakeDefault={() => account && void makeDefault(station, account)}
                  onEditNewChats={() => account && setLimitAccount(account)}
                />
              );
            })}
          </div>
        )}

        {unipileAccounts.length > 0 && (
          <UnipileNumbersSection
            accounts={unipileAccounts}
            rules={rules}
            onAccounts={setAccounts}
            onReload={load}
            onEditLimit={setLimitAccount}
          />
        )}

        {stations !== null && (
          <section className="space-y-3">
            <button
              type="button"
              aria-expanded={proxiesOpen}
              onClick={() => setProxiesOpen((open) => !open)}
              className="flex w-full items-center justify-between gap-3 text-left"
            >
              <span className="space-y-0.5">
                <span className="block text-label-md text-text-strong-950">IPs</span>
                <span className="block text-paragraph-sm text-text-sub-600">
                  Optional: a static proxy per number, one number per IP. {proxies.length === 0 ? "None yet — numbers use the worker's own IP." : `${proxies.length} saved.`}
                </span>
              </span>
              <RiArrowDownSLine className={cn("size-5 shrink-0 text-text-sub-600 transition-transform", proxiesOpen && "rotate-180")} aria-hidden="true" />
            </button>
            {proxiesOpen && (
              <div className="space-y-3">
                <Button.Root variant="neutral" mode="stroke" size="small" onClick={openAddProxy}>
                  <Button.Icon as={RiAddLine} />
                  Add IP
                </Button.Root>
                {proxies.map((proxy) => (
                  <ProxyCard key={proxy.id} proxy={proxy} onEdit={() => openEditProxy(proxy)} onDelete={() => setDeletingProxy(proxy)} />
                ))}
              </div>
            )}
          </section>
        )}
      </div>

      <AddNumberDialog
        open={adding}
        onClose={() => {
          setAdding(false);
          void load();
        }}
        gologinConnected={gologinConnected}
        proxies={proxies}
        stations={stations ?? []}
        onStation={putStation}
      />

      <Modal.Root open={editFor !== null} onOpenChange={(open) => { if (!open && !saving) setEditFor(null); }}>
        <Modal.Content>
          <Modal.Header icon={RiWhatsappLine}>
            <Modal.Title>Edit {editing?.phone ?? "number"}</Modal.Title>
            <Modal.Description>The phone number itself can&apos;t be changed; delete it and add the new one instead.</Modal.Description>
          </Modal.Header>
          {draft && (
            <Modal.Body className="space-y-3">
              {formError && <FormError>{formError}</FormError>}
              <TextField label="Name" autoFocus value={draft.name} onChange={(name) => setDraft((d) => d && { ...d, name })} placeholder={editing?.phone} disabled={saving} />
              <div>
                <label className="mb-1.5 block text-label-sm text-text-strong-950">Used for</label>
                <Select.Root size="small" value={draft.purpose} onValueChange={(purpose) => setDraft((d) => d && { ...d, purpose: purpose as StationPurpose })} disabled={saving}>
                  <Select.Trigger><Select.Value /></Select.Trigger>
                  <Select.Content>
                    <Select.Item value="outreach">{PURPOSE_LABEL.outreach}</Select.Item>
                    <Select.Item value="customer">{PURPOSE_LABEL.customer}</Select.Item>
                  </Select.Content>
                </Select.Root>
              </div>
              {draft.purpose === "customer" && (
                <GroupAdminsEditor value={draft.groupAdmins} onChange={(groupAdmins) => setDraft((d) => d && { ...d, groupAdmins })} disabled={saving} />
              )}
              {draft.purpose === "outreach" && (
                <div className="border-t border-stroke-soft-200 pt-3">
                  <p className="mb-2 text-label-sm text-text-strong-950">AI calling</p>
                  <TextField
                    label="AI calls a day"
                    inputMode="numeric"
                    value={draft.callsPerDay}
                    onChange={(callsPerDay) => setDraft((d) => d && { ...d, callsPerDay })}
                    placeholder={aiSettings ? `Blank: the organization's rule (${aiSettings.rules.callsPerDay})` : "Blank: the organization's rule"}
                    disabled={saving}
                  />
                  <div className="mt-3">
                    <div className="mb-1.5 flex items-center justify-between gap-3">
                      <label className="text-label-sm text-text-strong-950">Calling hours</label>
                      {draft.callingHours ? (
                        <button type="button" disabled={saving} onClick={() => setDraft((d) => d && { ...d, callingHours: null })} className="text-paragraph-xs text-text-sub-600 underline-offset-2 hover:underline disabled:opacity-50">
                          Use the organization&apos;s hours
                        </button>
                      ) : (
                        <button type="button" disabled={saving} onClick={() => setDraft((d) => d && { ...d, callingHours: aiSettings?.rules.callingHours ?? FALLBACK_HOURS })} className="text-paragraph-xs text-text-sub-600 underline-offset-2 hover:underline disabled:opacity-50">
                          Set hours for this number
                        </button>
                      )}
                    </div>
                    {draft.callingHours ? (
                      <StationHoursEditor value={draft.callingHours} onChange={(callingHours) => setDraft((d) => d && { ...d, callingHours })} disabled={saving} />
                    ) : (
                      <p className="text-paragraph-xs text-text-sub-600">{aiSettings ? `The organization's hours: ${hoursSummary(aiSettings.rules.callingHours)}` : "The organization's calling hours (Settings → WhatsApp → Sending rules)."}</p>
                    )}
                  </div>
                </div>
              )}
              <div className="border-t border-stroke-soft-200 pt-3">
                <button
                  type="button"
                  aria-expanded={editAdvanced}
                  onClick={() => setEditAdvanced((value) => !value)}
                  className="flex w-full items-center justify-between gap-3 text-left text-label-sm text-text-sub-600 hover:text-text-strong-950"
                >
                  <span>
                    Advanced
                    {!editAdvanced && <span className="ml-2 text-paragraph-xs text-text-soft-400">{LAUNCHER_LABEL[draft.launcher]} · {editing?.proxyLabel ? `IP ${editing.proxyLabel}` : "worker's own IP"}</span>}
                  </span>
                  <RiArrowDownSLine className={cn("size-4 transition-transform", editAdvanced && "rotate-180")} aria-hidden="true" />
                </button>
                {editAdvanced && (
                  <div className="mt-3 space-y-3">
                    <div>
                      <label className="mb-1.5 block text-label-sm text-text-strong-950">Browser</label>
                      <Select.Root size="small" value={draft.launcher} onValueChange={(launcher) => setDraft((d) => d && { ...d, launcher: launcher as StationLauncher })} disabled={saving}>
                        <Select.Trigger><Select.Value /></Select.Trigger>
                        <Select.Content>
                          {STATION_LAUNCHERS.map((launcher) => (
                            <Select.Item key={launcher} value={launcher}>{LAUNCHER_LABEL[launcher]}</Select.Item>
                          ))}
                        </Select.Content>
                      </Select.Root>
                    </div>
                    {usesGoLogin(draft.launcher) && (
                      <TextField
                        label="GoLogin profile ID"
                        value={draft.gologinProfileId}
                        onChange={(gologinProfileId) => setDraft((d) => d && { ...d, gologinProfileId })}
                        placeholder="The profile's ID from GoLogin"
                        disabled={saving}
                      />
                    )}
                    {editing?.gologinProfileManaged && (
                      <p className="text-paragraph-xs text-text-sub-600">AgentSDR created this profile and deletes it with the number. Pointing the number at another profile or browser leaves it in GoLogin.</p>
                    )}
                    <div>
                      <label className="mb-1.5 block text-label-sm text-text-strong-950">IP</label>
                      <Select.Root size="small" value={draft.proxyId} onValueChange={(proxyId) => setDraft((d) => d && { ...d, proxyId })} disabled={saving}>
                        <Select.Trigger><Select.Value /></Select.Trigger>
                        <Select.Content>
                          <Select.Item value={NO_PROXY}>None (the worker&apos;s own IP)</Select.Item>
                          {proxyChoices.map((proxy) => (
                            <Select.Item key={proxy.id} value={proxy.id}>{proxy.label} · {proxy.host}</Select.Item>
                          ))}
                        </Select.Content>
                      </Select.Root>
                    </div>
                  </div>
                )}
              </div>
            </Modal.Body>
          )}
          <Modal.Footer>
            <Modal.Close asChild>
              <Button.Root variant="neutral" mode="stroke" size="small" disabled={saving}>Cancel</Button.Root>
            </Modal.Close>
            <Button.Root variant="primary" mode="filled" size="small" disabled={saving || !canSaveEdit} onClick={() => void saveEdit()}>
              {saving && <RiLoader4Line className="size-4 animate-spin" aria-hidden="true" />}
              Save
            </Button.Root>
          </Modal.Footer>
        </Modal.Content>
      </Modal.Root>

      <Modal.Root open={proxyFormFor !== null} onOpenChange={(open) => { if (!open && !saving) setProxyFormFor(null); }}>
        <Modal.Content>
          <Modal.Header icon={RiGlobalLine}>
            <Modal.Title>{proxyFormFor === "new" ? "Add an IP" : "Edit IP"}</Modal.Title>
            <Modal.Description>A proxy a number&apos;s browser goes out through. It can be assigned to one number.</Modal.Description>
          </Modal.Header>
          <Modal.Body className="space-y-3">
            {proxyFormError && <FormError>{proxyFormError}</FormError>}
            <TextField label="Label" autoFocus value={proxyDraft.label} onChange={(label) => setProxyDraft((d) => ({ ...d, label }))} placeholder="Mumbai ISP 1" disabled={saving} />
            <div className="grid grid-cols-[8rem_1fr_6rem] gap-3">
              <div>
                <label className="mb-1.5 block text-label-sm text-text-strong-950">Protocol</label>
                <Select.Root size="small" value={proxyDraft.protocol} onValueChange={(protocol) => setProxyDraft((d) => ({ ...d, protocol: protocol as ProxyProtocol }))} disabled={saving}>
                  <Select.Trigger><Select.Value /></Select.Trigger>
                  <Select.Content>
                    {PROXY_PROTOCOLS.map((protocol) => (
                      <Select.Item key={protocol} value={protocol}>{protocol}</Select.Item>
                    ))}
                  </Select.Content>
                </Select.Root>
              </div>
              <TextField label="Host" value={proxyDraft.host} onChange={(host) => setProxyDraft((d) => ({ ...d, host }))} placeholder="203.0.113.10" disabled={saving} />
              <TextField label="Port" inputMode="numeric" value={proxyDraft.port} onChange={(port) => setProxyDraft((d) => ({ ...d, port }))} placeholder="1080" disabled={saving} />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <TextField label="Username" autoComplete="off" value={proxyDraft.username} onChange={(username) => setProxyDraft((d) => ({ ...d, username }))} disabled={saving} />
              <TextField
                label="Password"
                type="password"
                autoComplete="new-password"
                value={proxyDraft.password}
                onChange={(password) => setProxyDraft((d) => ({ ...d, password }))}
                placeholder={editingProxy?.hasPassword ? "Saved — leave blank to keep" : ""}
                disabled={saving}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <TextField label="Country" value={proxyDraft.country} onChange={(country) => setProxyDraft((d) => ({ ...d, country }))} placeholder="IN" disabled={saving} />
              <TextField label="Time zone" value={proxyDraft.timezone} onChange={(timezone) => setProxyDraft((d) => ({ ...d, timezone }))} placeholder="Asia/Kolkata" disabled={saving} />
            </div>
            <TextField label="Provider" value={proxyDraft.provider} onChange={(provider) => setProxyDraft((d) => ({ ...d, provider }))} disabled={saving} />
            <TextField label="Notes" value={proxyDraft.notes} onChange={(notes) => setProxyDraft((d) => ({ ...d, notes }))} disabled={saving} />
          </Modal.Body>
          <Modal.Footer>
            <Modal.Close asChild>
              <Button.Root variant="neutral" mode="stroke" size="small" disabled={saving}>Cancel</Button.Root>
            </Modal.Close>
            <Button.Root variant="primary" mode="filled" size="small" disabled={saving || !canSaveProxy} onClick={() => void saveProxy()}>
              {saving && <RiLoader4Line className="size-4 animate-spin" aria-hidden="true" />}
              {proxyFormFor === "new" ? "Add IP" : "Save"}
            </Button.Root>
          </Modal.Footer>
        </Modal.Content>
      </Modal.Root>

      <Modal.Root open={deletingProxy !== null} onOpenChange={(open) => { if (!open && !saving) setDeletingProxy(null); }}>
        <Modal.Content>
          <Modal.Header icon={RiDeleteBinLine}>
            <Modal.Title>Delete {deletingProxy?.label}?</Modal.Title>
            <Modal.Description>The IP is removed from this list. The proxy itself is not cancelled with your provider.</Modal.Description>
          </Modal.Header>
          <Modal.Footer>
            <Modal.Close asChild>
              <Button.Root variant="neutral" mode="stroke" size="small" disabled={saving}>Cancel</Button.Root>
            </Modal.Close>
            <Button.Root variant="error" mode="filled" size="small" disabled={saving} onClick={() => void confirmDeleteProxy()}>
              {saving && <RiLoader4Line className="size-4 animate-spin" aria-hidden="true" />}
              Delete
            </Button.Root>
          </Modal.Footer>
        </Modal.Content>
      </Modal.Root>

      <Modal.Root open={wrongAccount !== null} onOpenChange={(open) => { if (!open && wrongAccount) setPutOff((current) => new Set(current).add(wrongAccount.id)); }}>
        <Modal.Content>
          <Modal.Header icon={RiLinkM}>
            <Modal.Title>Linked to a different WhatsApp number</Modal.Title>
            <Modal.Description>
              {wrongAccount
                ? `${wrongAccount.name}'s WhatsApp Web is logged in as ${wrongAccount.linkedPhone}, not ${wrongAccount.phone}. Calls and messages would go out from the logged-in number, so this number won't call until you choose.`
                : ""}
            </Modal.Description>
          </Modal.Header>
          {wrongAccount && (
            <Modal.Body className="space-y-2 text-paragraph-sm text-text-sub-600">
              <p>
                <span className="text-label-sm text-text-strong-950">Use {wrongAccount.linkedPhone}</span> — keep this login and make it this number.
              </p>
              <p>
                <span className="text-label-sm text-text-strong-950">Link {wrongAccount.phone} instead</span> — discard this login (the number keeps its browser) and link again from the phone with {wrongAccount.phone}. Afterwards, remove the extra device from {wrongAccount.linkedPhone}&apos;s WhatsApp → Linked devices.
              </p>
            </Modal.Body>
          )}
          <Modal.Footer>
            <Button.Root
              variant="neutral"
              mode="ghost"
              size="small"
              disabled={wrongAccount !== null && busyId === wrongAccount.id}
              onClick={() => wrongAccount && setPutOff((current) => new Set(current).add(wrongAccount.id))}
            >
              Decide later
            </Button.Root>
            <Button.Root
              variant="neutral"
              mode="stroke"
              size="small"
              disabled={wrongAccount !== null && busyId === wrongAccount.id}
              onClick={() => wrongAccount && void act(wrongAccount, () => startStationLink(wrongAccount.id, { fresh: true }))}
            >
              Link {wrongAccount?.phone} instead
            </Button.Root>
            <Button.Root
              variant="primary"
              mode="filled"
              size="small"
              disabled={wrongAccount !== null && busyId === wrongAccount.id}
              onClick={() => wrongAccount && void act(wrongAccount, () => updateCallingStation(wrongAccount.id, { phone: wrongAccount.linkedPhone! }))}
            >
              Use {wrongAccount?.linkedPhone}
            </Button.Root>
          </Modal.Footer>
        </Modal.Content>
      </Modal.Root>

      <Modal.Root open={deleting !== null} onOpenChange={(open) => { if (!open && !saving) setDeleting(null); }}>
        <Modal.Content>
          <Modal.Header icon={RiDeleteBinLine}>
            <Modal.Title>Delete {deleting?.name}?</Modal.Title>
            <Modal.Description>
              {deleting?.phone} stops calling and messaging from AgentSDR. Its chats, recordings and call history stay.
              {deleting?.gologinProfileManaged
                ? " The GoLogin profile AgentSDR created for it is deleted too."
                : deleting && usesGoLogin(deleting.launcher)
                  ? " Its GoLogin profile is kept."
                  : ""}
            </Modal.Description>
          </Modal.Header>
          <Modal.Footer>
            <Modal.Close asChild>
              <Button.Root variant="neutral" mode="stroke" size="small" disabled={saving}>Cancel</Button.Root>
            </Modal.Close>
            <Button.Root variant="error" mode="filled" size="small" disabled={saving} onClick={() => void confirmDelete()}>
              {saving && <RiLoader4Line className="size-4 animate-spin" aria-hidden="true" />}
              Delete
            </Button.Root>
          </Modal.Footer>
        </Modal.Content>
      </Modal.Root>

      {limitAccount && (
        <AccountLimitDialog
          key={limitAccount.id}
          title="New chats a day"
          accountLabel={limitAccount.name || limitAccount.phone || "this number"}
          rule={numberRule("whatsapp", "newChatsPerDay")}
          organizationValue={rules.newChatsPerDay}
          value={limitAccount.newChatsPerDay}
          onClose={() => setLimitAccount(null)}
          onSave={async (newChatsPerDay) => {
            const updated = await setWhatsappNewChatsPerDay(limitAccount.id, newChatsPerDay);
            setAccounts((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
          }}
        />
      )}
    </SettingsPage>
  );
}

function ProxyCard({ proxy, onEdit, onDelete }: { proxy: CallingProxy; onEdit: () => void; onDelete: () => void }) {
  const details = [proxy.country, proxy.timezone, proxy.provider].filter(Boolean).join(" · ");
  const assigned = proxy.stationId !== null;
  return (
    <Frame>
      <FramePanel>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="truncate text-label-md text-text-strong-950">{proxy.label}</h3>
              <Badge.Root variant="light" size="medium" color={assigned ? "blue" : "gray"}>
                {assigned ? `Used by ${proxy.stationName ?? "a number"}` : "Unassigned"}
              </Badge.Root>
            </div>
            <p className="font-mono text-paragraph-sm text-text-sub-600">{proxy.protocol}://{proxy.host}:{proxy.port}</p>
            {details && <p className="text-paragraph-xs text-text-soft-400">{details}</p>}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Button.Root variant="neutral" mode="stroke" size="xsmall" onClick={onEdit}>
              <Button.Icon as={RiPencilLine} />
              Edit
            </Button.Root>
            <Button.Root
              variant="error"
              mode="stroke"
              size="xsmall"
              disabled={assigned}
              title={assigned ? "Unassign it from its number first" : undefined}
              onClick={onDelete}
            >
              <Button.Icon as={RiDeleteBinLine} />
              Delete
            </Button.Root>
          </div>
        </div>
      </FramePanel>
    </Frame>
  );
}
