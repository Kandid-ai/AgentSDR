"use client";

import { useState } from "react";
import {
  RiDashboard3Line,
  RiDeleteBinLine,
  RiLinkM,
  RiLoader4Line,
  RiMoreLine,
  RiPauseCircleLine,
  RiPencilLine,
  RiPlayCircleLine,
  RiStarFill,
  RiStarLine,
} from "@remixicon/react";
import * as Badge from "@/components/alignui/badge";
import * as Button from "@/components/alignui/button";
import * as Dropdown from "@/components/alignui/dropdown";
import * as Modal from "@/components/alignui/modal";
import { Frame, FramePanel } from "@/components/analytics/kit/Frame";
import { timeAgo } from "@/components/crm/crm-utils";
import { hoursSummary } from "@/components/calling/ai/StationHoursEditor";
import type { StationAiSettings, StationAiSettingsResponse } from "@/lib/calls/aiCampaigns/api";
import type { CallingStation } from "@/lib/calls/stationContract";
import type { WhatsappAccountSummary } from "@/lib/whatsapp/contract";
import { cn } from "@/utils/cn";
import { LAUNCHER_LABEL, numberStatus, PURPOSE_LABEL } from "./numberWords";

/** One WhatsApp number AgentSDR runs itself (a calling station), with its actions. */
export function NumberCard({
  station,
  account,
  ai,
  aiRules,
  newChatsRule,
  busy,
  onLink,
  onLinkQr,
  onCancelLink,
  onToggle,
  onEdit,
  onDelete,
  onUseLinkedPhone,
  onMakeDefault,
  onEditNewChats,
}: {
  station: CallingStation;
  /** Its WhatsApp messaging account (outreach numbers, once linked); null otherwise. */
  account: WhatsappAccountSummary | null;
  /** This number's own AI calling limits (null fields: the organization's rule). */
  ai: StationAiSettings | null;
  aiRules: StationAiSettingsResponse["rules"] | null;
  /** The organization's new chats a day. */
  newChatsRule: number;
  busy: boolean;
  onLink: () => void;
  /** Link again showing WhatsApp Web's QR instead of a code. */
  onLinkQr?: () => void;
  onCancelLink: () => void;
  onToggle: () => void;
  onEdit: () => void;
  onDelete: () => void;
  /** Renumber it to the account WhatsApp Web is logged in as. */
  onUseLinkedPhone: () => void;
  onMakeDefault: () => void;
  onEditNewChats: () => void;
}) {
  const status = numberStatus(station);
  const linking = station.link !== null;
  const wrongAccount = station.linkedPhone !== null && station.linkedPhone !== station.phone;
  const pausable = station.status === "active" || station.status === "paused";
  const outreach = station.purpose === "outreach";
  const title = station.name && station.name !== station.phone ? station.name : station.phone;
  return (
    <Frame>
      <FramePanel className={cn("space-y-4", busy && "opacity-60")} aria-busy={busy || undefined}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="truncate text-label-md text-text-strong-950">{title}</h3>
              {account?.isDefault && (
                <Badge.Root size="medium" variant="lighter" color="gray" title="Sends go from this number when nothing else picks one">
                  <Badge.Icon as={RiStarFill} />
                  Default
                </Badge.Root>
              )}
            </div>
            {title !== station.phone && <p className="text-paragraph-sm tabular-nums text-text-sub-600">{station.phone}</p>}
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              <Badge.Root variant="lighter" size="medium" color={status.tone} title={station.openOn ? `Open on ${station.openOn}` : undefined}>
                <Badge.Dot />
                {status.label}
              </Badge.Root>
              <Badge.Root variant="light" size="medium" color={outreach ? "blue" : "purple"}>{PURPOSE_LABEL[station.purpose]}</Badge.Root>
              {station.busyCallId && (
                <Badge.Root variant="light" size="medium" color="blue">
                  <RiLoader4Line className="size-3 animate-spin" aria-hidden="true" />
                  On a call
                </Badge.Root>
              )}
            </div>
            {status.hint && <p className={cn("text-paragraph-xs", status.tone === "red" ? "text-error-base" : "text-text-sub-600")}>{status.hint}</p>}
            {wrongAccount && (
              <div>
                <Button.Root variant="neutral" mode="stroke" size="xxsmall" disabled={busy} onClick={onUseLinkedPhone}>
                  Use {station.linkedPhone} as this number
                </Button.Root>
              </div>
            )}
            {outreach && (
              <p className="text-paragraph-xs text-text-sub-600">
                {account ? `${account.newChatsPerDay ?? newChatsRule} new chats a day${account.newChatsPerDay !== null ? " (own limit)" : ""}` : `${newChatsRule} new chats a day once linked`}
                {aiRules && (
                  <>
                    {" · AI calls: "}
                    {ai?.callsPerDay != null ? `${ai.callsPerDay} a day` : `${aiRules.callsPerDay} a day (rule)`}
                    {", "}
                    {ai?.callingHours ? hoursSummary(ai.callingHours) : "organization's calling hours"}
                  </>
                )}
              </p>
            )}
            {!outreach && station.groupAdmins.length > 0 && (
              <p className="text-paragraph-xs text-text-sub-600">Group admins: {station.groupAdmins.map((admin) => admin.name).join(", ")}</p>
            )}
            <p className="text-paragraph-xs text-text-soft-400">
              {LAUNCHER_LABEL[station.launcher]}
              {station.gologinProfileId ? ` · profile ${station.gologinProfileId}${station.gologinProfileManaged ? " (created by AgentSDR)" : ""}` : ""}
              {station.proxyLabel ? ` · IP ${station.proxyLabel}` : ""}
              {station.lastSeenAt ? ` · worker seen ${timeAgo(station.lastSeenAt)}` : " · no worker has opened it yet"}
              {station.lastCallAt ? ` · last call ${timeAgo(station.lastCallAt)}` : ""}
            </p>
            {station.lastError && !wrongAccount && <p className="text-paragraph-xs text-error-base">{station.lastError}</p>}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {linking ? (
              <Button.Root variant="neutral" mode="stroke" size="xsmall" disabled={busy} onClick={onCancelLink}>Cancel linking</Button.Root>
            ) : (
              <Button.Root
                variant={station.status === "onboarding" || station.status === "logged_out" ? "primary" : "neutral"}
                mode={station.status === "onboarding" || station.status === "logged_out" ? "filled" : "stroke"}
                size="xsmall"
                disabled={busy || station.busyCallId !== null || station.status === "banned"}
                onClick={onLink}
              >
                <Button.Icon as={RiLinkM} />
                {station.status === "onboarding" ? "Link WhatsApp" : "Relink"}
              </Button.Root>
            )}
            <Button.Root variant="neutral" mode="stroke" size="xsmall" disabled={busy} onClick={onEdit}>
              <Button.Icon as={RiPencilLine} />
              Edit
            </Button.Root>
            <Dropdown.Root>
              <Dropdown.Trigger asChild>
                <Button.Root variant="neutral" mode="ghost" size="xsmall" disabled={busy} aria-label={`More actions for ${title}`}>
                  <Button.Icon as={busy ? RiLoader4Line : RiMoreLine} className={cn(busy && "animate-spin")} />
                </Button.Root>
              </Dropdown.Trigger>
              <Dropdown.Content align="end">
                {outreach && account && !account.isDefault && (
                  <Dropdown.Item onSelect={onMakeDefault}>
                    <Dropdown.ItemIcon as={RiStarLine} />
                    Make default
                  </Dropdown.Item>
                )}
                {outreach && account && (
                  <Dropdown.Item onSelect={onEditNewChats}>
                    <Dropdown.ItemIcon as={RiDashboard3Line} />
                    New chats a day
                  </Dropdown.Item>
                )}
                {pausable && (
                  <Dropdown.Item onSelect={onToggle}>
                    <Dropdown.ItemIcon as={station.status === "paused" ? RiPlayCircleLine : RiPauseCircleLine} />
                    {station.status === "paused" ? "Resume" : "Pause"}
                  </Dropdown.Item>
                )}
                <Dropdown.Item onSelect={onDelete} className="text-error-base">
                  <Dropdown.ItemIcon as={RiDeleteBinLine} />
                  Delete
                </Dropdown.Item>
              </Dropdown.Content>
            </Dropdown.Root>
          </div>
        </div>
        {station.link && <LinkPanel link={station.link} onQr={onLinkQr} />}
      </FramePanel>
    </Frame>
  );
}

/** The linking code (or the login screen) and the steps to type it on the phone. */
export function LinkPanel({ link, onQr }: { link: NonNullable<CallingStation["link"]>; /** Ask for the QR instead of the code. */ onQr?: () => void }) {
  const [zoomed, setZoomed] = useState(false);
  return (
    <div className="space-y-4 rounded-xl bg-bg-weak-50 p-4 ring-1 ring-inset ring-stroke-soft-200">
      <div className="space-y-3">
        {link.code ? (
          <p
            aria-label={`Linking code ${link.code.split("").join(" ")}`}
            className="w-fit rounded-lg bg-bg-white-0 px-4 py-2 font-mono text-title-h4 tracking-[0.25em] text-text-strong-950 ring-1 ring-inset ring-stroke-soft-200"
          >
            {link.code}
          </p>
        ) : link.qr && link.screenshot ? null : (
          <p className="flex items-center gap-2 text-paragraph-sm text-text-sub-600">
            <RiLoader4Line className="size-4 animate-spin" aria-hidden="true" />
            {link.screenshot ? "Waiting for the code. If WhatsApp Web shows a QR code instead, scan it." : "Waiting for the call worker to open WhatsApp Web…"}
          </p>
        )}
        {link.qr ? (
          <p className="text-paragraph-sm text-text-sub-600">
            On the phone, in the WhatsApp that has this number: Settings → Linked devices → Link a device → scan the QR code below. It changes every few seconds; the picture keeps up.
          </p>
        ) : (
          <p className="text-paragraph-sm text-text-sub-600">
            On the phone, in the WhatsApp that has this number: Settings → Linked devices → Link a device → Link with phone number instead → type this code.
          </p>
        )}
        {!link.qr && onQr && (
          <button type="button" onClick={onQr} className="text-label-sm text-primary-base hover:underline">
            Code not accepted? Scan a QR code instead
          </button>
        )}
      </div>
      {link.screenshot && (
        <>
          {/* Full width, so a QR is scannable straight off the screen; click for full size. */}
          <button
            type="button"
            onClick={() => setZoomed(true)}
            aria-label="Open WhatsApp Web's login screen full size"
            className="block w-full cursor-zoom-in overflow-hidden rounded-lg bg-bg-white-0 ring-1 ring-inset ring-stroke-soft-200"
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- a data: URL screenshot from the worker */}
            <img src={link.screenshot} alt="WhatsApp Web's login screen in the number's browser" className="block w-full" />
          </button>
          <p className="text-paragraph-xs text-text-soft-400">The screenshot refreshes every few seconds. Click it to open it full size.</p>
          <Modal.Root open={zoomed} onOpenChange={setZoomed}>
            <Modal.Content className="max-w-[min(96vw,1400px)]">
              <Modal.Header>
                <Modal.Title>WhatsApp Web login screen</Modal.Title>
              </Modal.Header>
              <Modal.Body>
                {/* eslint-disable-next-line @next/next/no-img-element -- a data: URL screenshot from the worker */}
                <img src={link.screenshot} alt="WhatsApp Web's login screen in the number's browser, full size" className="block w-full rounded-lg" />
              </Modal.Body>
            </Modal.Content>
          </Modal.Root>
        </>
      )}
    </div>
  );
}
