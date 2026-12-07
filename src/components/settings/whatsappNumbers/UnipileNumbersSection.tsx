"use client";

import { useState } from "react";
import { RiDashboard3Line, RiDownloadLine, RiLoader4Line, RiMoreLine, RiRefreshLine, RiStarFill, RiStarLine } from "@remixicon/react";
import { WhatsappLogo } from "@/components/whatsapp/WhatsappLogo";
import * as Badge from "@/components/alignui/badge";
import * as Button from "@/components/alignui/button";
import * as Dropdown from "@/components/alignui/dropdown";
import * as Table from "@/components/alignui/table";
import { Frame, FrameHeader, FramePanel } from "@/components/analytics/kit/Frame";
import { errorMessage, formatDate } from "@/components/crm/crm-utils";
import { AccountIdentity, PresenceDot } from "@/components/settings/AccountsOverview";
import { Callout } from "@/components/settings/SettingsKit";
import { backfillWhatsappAccount, setDefaultWhatsappAccount, syncWhatsappAccounts } from "@/lib/whatsapp/client";
import type { WhatsappAccountStatus, WhatsappAccountSummary } from "@/lib/whatsapp/contract";
import { cn } from "@/utils/cn";
import type { WhatsappNumberRules } from "./numberWords";

const STATUS_LABEL: Record<WhatsappAccountStatus, string> = {
  connected: "Connected",
  credentials: "Needs credentials",
  disconnected: "Disconnected",
  error: "Error",
};
const STATUS_COLOR: Record<WhatsappAccountStatus, React.ComponentProps<typeof Badge.Root>["color"]> = {
  connected: "green",
  credentials: "orange",
  disconnected: "red",
  error: "red",
};

function isFuture(iso: string | null): boolean {
  return Boolean(iso) && new Date(iso as string).getTime() > Date.now();
}

/**
 * Numbers still connected through Unipile (whatsapp_accounts, provider
 * "unipile"). Shown only while any exist: every new number is one AgentSDR
 * runs itself. Keeps the actions these rows always had.
 */
export function UnipileNumbersSection({
  accounts,
  rules,
  onAccounts,
  onReload,
  onEditLimit,
}: {
  accounts: WhatsappAccountSummary[];
  rules: WhatsappNumberRules;
  /** The full account list after a sync (every provider). */
  onAccounts: (accounts: WhatsappAccountSummary[]) => void;
  onReload: () => Promise<void>;
  onEditLimit: (account: WhatsappAccountSummary) => void;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const sync = async () => {
    setSyncing(true);
    setNotice("");
    setError("");
    try {
      onAccounts((await syncWhatsappAccounts()).accounts);
      setNotice("Synced from Unipile.");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSyncing(false);
    }
  };

  const run = async (account: WhatsappAccountSummary, action: () => Promise<void>) => {
    setBusyId(account.id);
    setNotice("");
    setError("");
    try {
      await action();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="space-y-3">
      <Frame>
        <FrameHeader
          title="Connected through Unipile"
          description="To move it to AgentSDR, add the same number above and link it, then remove it from Unipile."
          actions={
            <Button.Root variant="neutral" mode="stroke" size="xsmall" disabled={syncing} onClick={() => void sync()}>
              <Button.Icon as={RiRefreshLine} className={cn(syncing && "animate-spin")} />
              {syncing ? "Syncing…" : "Sync from Unipile"}
            </Button.Root>
          }
        />
        <FramePanel className="overflow-x-auto p-2 sm:p-2">
        <Table.Root className="min-w-160 [&>table]:table-fixed">
          <Table.Header>
            <Table.Row>
              <Table.Head scope="col" className="px-4">Number</Table.Head>
              <Table.Head scope="col" className="w-56 px-4">Status</Table.Head>
              <Table.Head scope="col" className="w-36 px-4">New chats a day</Table.Head>
              <Table.Head scope="col" className="w-16 px-4"><span className="sr-only">Actions</span></Table.Head>
            </Table.Row>
          </Table.Header>
          <Table.Body spacing={4}>
            {accounts.map((account) => {
              const busy = busyId === account.id;
              const label = account.name || account.phone || "this number";
              return (
                <Table.Row key={account.id} className={cn(busy && "opacity-60")} aria-busy={busy || undefined}>
                  <Table.Cell className="h-14 px-4">
                    <AccountIdentity
                      media={
                        <>
                          <WhatsappLogo className="size-8" />
                          <PresenceDot ok={account.status === "connected"} />
                        </>
                      }
                      name={
                        <>
                          <span className="truncate text-label-sm text-text-strong-950">{account.name || account.phone || "WhatsApp number"}</span>
                          {account.isDefault && (
                            <Badge.Root size="small" variant="lighter" color="gray" className="shrink-0">
                              <Badge.Icon as={RiStarFill} />
                              Default
                            </Badge.Root>
                          )}
                        </>
                      }
                      detail={account.phone && account.name ? account.phone : undefined}
                    />
                  </Table.Cell>
                  <Table.Cell className="px-4">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge.Root size="medium" variant="lighter" color={STATUS_COLOR[account.status]}>
                        <Badge.Dot />
                        {STATUS_LABEL[account.status]}
                      </Badge.Root>
                      {isFuture(account.warmUpEndsAt) && (
                        <span className="text-paragraph-xs text-text-sub-600" suppressHydrationWarning>
                          Warming up until {formatDate(account.warmUpEndsAt)}
                        </span>
                      )}
                    </div>
                  </Table.Cell>
                  <Table.Cell className="px-4">
                    <p className="text-paragraph-sm tabular-nums text-text-strong-950">{account.newChatsPerDay ?? rules.newChatsPerDay}</p>
                    {account.newChatsPerDay !== null && <p className="text-paragraph-xs text-text-soft-400">Own limit</p>}
                  </Table.Cell>
                  <Table.Cell className="px-4">
                    <div className="flex justify-end">
                      <Dropdown.Root>
                        <Dropdown.Trigger asChild>
                          <Button.Root variant="neutral" mode="ghost" size="xsmall" disabled={busy} aria-label={`More actions for ${label}`}>
                            <Button.Icon as={busy ? RiLoader4Line : RiMoreLine} className={cn(busy && "animate-spin")} />
                          </Button.Root>
                        </Dropdown.Trigger>
                        <Dropdown.Content align="end">
                          {!account.isDefault && (
                            <Dropdown.Item onSelect={() => void run(account, async () => { await setDefaultWhatsappAccount(account.id); await onReload(); })}>
                              <Dropdown.ItemIcon as={RiStarLine} />
                              Make default
                            </Dropdown.Item>
                          )}
                          <Dropdown.Item
                            disabled={account.status !== "connected"}
                            onSelect={() => void run(account, async () => {
                              await backfillWhatsappAccount(account.id);
                              setNotice(`Importing recent chats for ${label}. They appear in Messages shortly.`);
                            })}
                          >
                            <Dropdown.ItemIcon as={RiDownloadLine} />
                            Import recent chats
                          </Dropdown.Item>
                          <Dropdown.Item onSelect={() => onEditLimit(account)}>
                            <Dropdown.ItemIcon as={RiDashboard3Line} />
                            New chats a day
                          </Dropdown.Item>
                        </Dropdown.Content>
                      </Dropdown.Root>
                    </div>
                  </Table.Cell>
                </Table.Row>
              );
            })}
          </Table.Body>
        </Table.Root>
        </FramePanel>
      </Frame>
      {notice && <Callout tone="success">{notice}</Callout>}
      {error && <Callout tone="error">{error}</Callout>}
    </section>
  );
}
