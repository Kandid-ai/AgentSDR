"use client";

import Link from "next/link";
import { useState } from "react";
import { RiArrowDownSLine, RiLoader4Line, RiWhatsappLine } from "@remixicon/react";
import * as Button from "@/components/alignui/button";
import * as Modal from "@/components/alignui/modal";
import * as Select from "@/components/alignui/select";
import { FormError, TextField } from "@/components/calls/fields";
import { errorMessage } from "@/components/crm/crm-utils";
import { Callout } from "@/components/settings/SettingsKit";
import { cancelStationLink, createCallingStation, startStationLink } from "@/lib/calls/client";
import type { CallingProxy, CallingStation, StationGroupAdmin, StationPurpose } from "@/lib/calls/stationContract";
import { cn } from "@/utils/cn";
import { cleanGroupAdmins, GroupAdminsEditor } from "./GroupAdminsEditor";
import { LinkPanel } from "./NumberCard";
import { ADD_BROWSER_CHOICES, ADD_BROWSER_LABEL, launcherForChoice, PURPOSE_LABEL, type AddBrowserChoice } from "./numberWords";

/** Radix selects cannot hold an empty value, so "no IP" is this. */
export const NO_PROXY = "none";

type Draft = {
  phone: string;
  name: string;
  purpose: StationPurpose;
  groupAdmins: StationGroupAdmin[];
  browser: AddBrowserChoice;
  gologinProfileId: string;
  proxyId: string;
};

/**
 * Adding a number: phone, name, what it is for, Save — and the same dialog
 * goes straight on to linking it (the 8-character code to type on the
 * phone), following the number in `stations`, which the page polls.
 */
export function AddNumberDialog({
  open,
  onClose,
  gologinConnected,
  proxies,
  stations,
  onStation,
}: {
  open: boolean;
  onClose: () => void;
  gologinConnected: boolean;
  proxies: CallingProxy[];
  /** The page's list, kept fresh by its polling. */
  stations: CallingStation[];
  /** A number created or changed here, for the page's list. */
  onStation: (station: CallingStation) => void;
}) {
  const initial = (): Draft => ({
    phone: "",
    name: "",
    purpose: "outreach",
    groupAdmins: [],
    browser: gologinConnected ? "gologin_auto" : "cloak",
    gologinProfileId: "",
    proxyId: NO_PROXY,
  });
  const [draft, setDraft] = useState<Draft>(initial);
  const [advanced, setAdvanced] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  /** Set once the number exists: the dialog is then about linking it. */
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [linkError, setLinkError] = useState("");

  const station = createdId ? stations.find((item) => item.id === createdId) ?? null : null;

  const reset = () => {
    setDraft(initial());
    setAdvanced(false);
    setFormError("");
    setCreatedId(null);
    setLinkError("");
  };
  const close = () => {
    if (saving) return;
    onClose();
    reset();
  };

  const startLink = async (id: string) => {
    setLinkError("");
    try {
      onStation((await startStationLink(id)).station);
    } catch (cause) {
      setLinkError(errorMessage(cause));
    }
  };

  const save = async () => {
    const usesGologin = draft.browser === "gologin_auto" || draft.browser === "gologin_existing";
    if (usesGologin && !gologinConnected) return setFormError("Connect GoLogin first, or choose another browser under Advanced.");
    if (draft.browser === "gologin_existing" && !draft.gologinProfileId.trim()) return setFormError("Enter the GoLogin profile ID, or let AgentSDR create one.");
    const admins = draft.purpose === "customer" ? cleanGroupAdmins(draft.groupAdmins) : { admins: [], error: null };
    if (admins.error) return setFormError(admins.error);
    setSaving(true);
    setFormError("");
    try {
      const { station: created } = await createCallingStation({
        phone: draft.phone.trim(),
        ...(draft.name.trim() ? { name: draft.name.trim() } : {}),
        ...launcherForChoice(draft.browser, draft.gologinProfileId),
        proxyId: draft.proxyId === NO_PROXY ? null : draft.proxyId,
        purpose: draft.purpose,
        ...(draft.purpose === "customer" ? { groupAdmins: admins.admins } : {}),
      });
      onStation(created);
      setCreatedId(created.id);
      await startLink(created.id);
    } catch (cause) {
      setFormError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  };

  const cancelLink = async () => {
    if (!station) return;
    try {
      onStation((await cancelStationLink(station.id)).station);
    } catch (cause) {
      setLinkError(errorMessage(cause));
    }
  };

  const proxyChoices = proxies.filter((proxy) => proxy.stationId === null);
  const proxyLabel = proxies.find((proxy) => proxy.id === draft.proxyId)?.label ?? null;
  const linked = station !== null && station.link === null && station.status === "active";
  // Not while the create or link request is still out (the number exists but has no link yet).
  const stopped = station !== null && station.link === null && !linked && !saving && !linkError;

  return (
    <Modal.Root open={open} onOpenChange={(next) => { if (!next) close(); }}>
      <Modal.Content>
        <Modal.Header icon={RiWhatsappLine}>
          <Modal.Title>{createdId ? `Link ${station?.phone ?? "the number"}` : "Add a WhatsApp number"}</Modal.Title>
          <Modal.Description>
            {createdId
              ? "Type the code on the phone that has this number. This takes about a minute."
              : "AgentSDR runs its WhatsApp on the call worker. After saving, you link it with a code typed on the phone."}
          </Modal.Description>
        </Modal.Header>

        {createdId ? (
          <Modal.Body className="space-y-3">
            {linkError && <FormError>{linkError}</FormError>}
            {linked ? (
              <Callout tone="success" title="Linked">
                {station.phone} is linked{station.purpose === "outreach" ? " and ready to call and message" : " and ready to create customer groups"}.
              </Callout>
            ) : station?.link ? (
              <LinkPanel link={station.link} onQr={() => void startStationLink(station.id, { qr: true }).then(({ station: next }) => onStation(next))} />
            ) : stopped ? (
              <Callout tone="error" title="Not linked">
                {station.lastError ?? "Linking stopped before WhatsApp confirmed it."} Try again, or close this and use Link WhatsApp on the number later.
              </Callout>
            ) : !linkError ? (
              <p className="flex items-center gap-2 text-paragraph-sm text-text-sub-600">
                <RiLoader4Line className="size-4 animate-spin" aria-hidden="true" />
                Asking the call worker to open WhatsApp Web…
              </p>
            ) : null}
          </Modal.Body>
        ) : (
          <Modal.Body className="space-y-3">
            {formError && <FormError>{formError}</FormError>}
            <TextField label="Phone" autoFocus value={draft.phone} onChange={(phone) => setDraft((d) => ({ ...d, phone }))} placeholder="+91 98765 43210" disabled={saving} />
            <TextField label="Name (optional)" value={draft.name} onChange={(name) => setDraft((d) => ({ ...d, name }))} placeholder={draft.phone.trim() || "Defaults to the phone number"} disabled={saving} />
            <div>
              <label className="mb-1.5 block text-label-sm text-text-strong-950">Used for</label>
              <Select.Root size="small" value={draft.purpose} onValueChange={(purpose) => setDraft((d) => ({ ...d, purpose: purpose as StationPurpose }))} disabled={saving}>
                <Select.Trigger><Select.Value /></Select.Trigger>
                <Select.Content>
                  <Select.Item value="outreach">{PURPOSE_LABEL.outreach}</Select.Item>
                  <Select.Item value="customer">{PURPOSE_LABEL.customer}</Select.Item>
                </Select.Content>
              </Select.Root>
            </div>
            {draft.purpose === "customer" && (
              <GroupAdminsEditor value={draft.groupAdmins} onChange={(groupAdmins) => setDraft((d) => ({ ...d, groupAdmins }))} disabled={saving} />
            )}

            <div className="border-t border-stroke-soft-200 pt-3">
              <button
                type="button"
                aria-expanded={advanced}
                onClick={() => setAdvanced((value) => !value)}
                className="flex w-full items-center justify-between gap-3 text-left text-label-sm text-text-sub-600 hover:text-text-strong-950"
              >
                <span>
                  Advanced
                  {!advanced && (
                    <span className="ml-2 text-paragraph-xs text-text-soft-400">
                      {ADD_BROWSER_LABEL[draft.browser]} · {proxyLabel ? `IP ${proxyLabel}` : "worker's own IP"}
                    </span>
                  )}
                </span>
                <RiArrowDownSLine className={cn("size-4 transition-transform", advanced && "rotate-180")} aria-hidden="true" />
              </button>
              {advanced && (
                <div className="mt-3 space-y-3">
                  <div>
                    <label className="mb-1.5 block text-label-sm text-text-strong-950">Browser</label>
                    <Select.Root size="small" value={draft.browser} onValueChange={(browser) => setDraft((d) => ({ ...d, browser: browser as AddBrowserChoice }))} disabled={saving}>
                      <Select.Trigger><Select.Value /></Select.Trigger>
                      <Select.Content>
                        {ADD_BROWSER_CHOICES.map((choice) => (
                          <Select.Item key={choice} value={choice} disabled={!gologinConnected && choice.startsWith("gologin")}>
                            {ADD_BROWSER_LABEL[choice]}
                          </Select.Item>
                        ))}
                      </Select.Content>
                    </Select.Root>
                    {!gologinConnected && (
                      <p className="mt-1.5 text-paragraph-xs text-text-sub-600">
                        GoLogin profiles need the GoLogin integration:{" "}
                        <Link href="/settings/whatsapp-connection" className="underline">Settings → WhatsApp → Integrations</Link>.
                      </p>
                    )}
                  </div>
                  {draft.browser === "gologin_existing" && (
                    <TextField
                      label="GoLogin profile ID"
                      value={draft.gologinProfileId}
                      onChange={(gologinProfileId) => setDraft((d) => ({ ...d, gologinProfileId }))}
                      placeholder="The profile's ID from GoLogin"
                      disabled={saving}
                    />
                  )}
                  <div>
                    <label className="mb-1.5 block text-label-sm text-text-strong-950">IP</label>
                    <Select.Root size="small" value={draft.proxyId} onValueChange={(proxyId) => setDraft((d) => ({ ...d, proxyId }))} disabled={saving}>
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
          {createdId ? (
            <>
              {station?.link && (
                <Button.Root variant="neutral" mode="ghost" size="small" onClick={() => void cancelLink()}>Cancel linking</Button.Root>
              )}
              {(stopped || (linkError && !station?.link)) && (
                <Button.Root variant="neutral" mode="stroke" size="small" onClick={() => void startLink(createdId)}>Try again</Button.Root>
              )}
              <Button.Root variant={linked ? "primary" : "neutral"} mode={linked ? "filled" : "stroke"} size="small" onClick={close}>
                {linked ? "Done" : "Close"}
              </Button.Root>
            </>
          ) : (
            <>
              <Modal.Close asChild>
                <Button.Root variant="neutral" mode="stroke" size="small" disabled={saving}>Cancel</Button.Root>
              </Modal.Close>
              <Button.Root variant="primary" mode="filled" size="small" disabled={saving || !draft.phone.trim()} onClick={() => void save()}>
                {saving && <RiLoader4Line className="size-4 animate-spin" aria-hidden="true" />}
                {saving ? (draft.browser === "gologin_auto" ? "Creating its browser…" : "Saving…") : "Save and link"}
              </Button.Root>
            </>
          )}
        </Modal.Footer>
      </Modal.Content>
    </Modal.Root>
  );
}
