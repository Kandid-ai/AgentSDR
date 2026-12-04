"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { RiCalendarLine, RiCheckLine, RiFileCopyLine, RiRefreshLine, RiVideoChatLine } from "@remixicon/react";

import * as Badge from "@/components/alignui/badge";
import * as Button from "@/components/alignui/button";
import * as Input from "@/components/alignui/input";
import { Frame, FrameHeader, FramePanel } from "@/components/analytics/kit/Frame";
import { useDialogs } from "@/components/DialogProvider";
import { Callout, Field } from "@/components/settings/SettingsKit";
import {
  GOOGLE_CONNECT_ERROR_MESSAGES,
  type FathomConnectResponse,
  type GoogleConnectErrorCode,
  type MeetingConnectionsResponse,
  type MeetingSyncResponse,
  type MemberConnectionProvider,
  type MemberConnectionView,
} from "@/lib/meetings/types";

const PROVIDER_LABEL: Record<MemberConnectionProvider, string> = { google_calendar: "Google Calendar", fathom: "Fathom" };
const GOOGLE_LOGO = "/Integrations - Icon/google.svg";
const LOCAL_REDIRECT = "http://localhost:3001/api/integrations/google-calendar/callback";

async function readError(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string };
    if (typeof body.error === "string" && body.error) return body.error;
  } catch {
    /* not JSON */
  }
  return fallback;
}

function relativeTime(iso: string | null): string {
  if (!iso) return "not yet";
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "not yet";
  const seconds = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

function StatusBadge({ connection }: { connection: MemberConnectionView }) {
  if (connection.status === "error") return <Badge.Root variant="light" size="medium" color="red">Needs attention</Badge.Root>;
  if (connection.status === "revoked") return <Badge.Root variant="light" size="medium" color="gray">Disconnected</Badge.Root>;
  return <Badge.Root variant="light" size="medium" color="green">Connected</Badge.Root>;
}

function Logo({ children }: { children: React.ReactNode }) {
  return (
    <span className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white p-2 ring-1 ring-inset ring-stroke-soft-200">
      {children}
    </span>
  );
}

function CopyLine({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 align-middle">
      <code className="min-w-0 break-all rounded bg-bg-weak-50 px-1.5 py-0.5 text-paragraph-xs text-text-strong-950">{value}</code>
      <button
        type="button"
        aria-label="Copy"
        className="shrink-0 text-text-sub-600 hover:text-text-strong-950"
        onClick={() => {
          void navigator.clipboard?.writeText(value).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          });
        }}
      >
        {copied ? <RiCheckLine className="size-4" aria-hidden="true" /> : <RiFileCopyLine className="size-4" aria-hidden="true" />}
      </button>
    </span>
  );
}

export default function MeetingsSettings() {
  const router = useRouter();
  const dialogs = useDialogs();
  const [data, setData] = useState<MeetingConnectionsResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState<"disconnect" | "sync" | "fathom" | "fathom-disconnect" | null>(null);
  const [fathomKey, setFathomKey] = useState("");
  const [fathomMessage, setFathomMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/meetings/connections", { cache: "no-store" });
      if (!res.ok) throw new Error(await readError(res, "Could not load the connections."));
      setData((await res.json()) as MeetingConnectionsResponse);
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Could not load the connections.");
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch on mount
    void load();
  }, [load]);

  // The Google callback comes back with ?connected=google or ?error=<code>.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const connected = params.get("connected");
    const error = params.get("error");
    if (!connected && !error) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the OAuth callback result once, then clears the URL
    if (connected === "google") setNotice({ tone: "success", text: "Google Calendar connected. Your meetings sync on the next run, or press Sync now." });
    else if (error) {
      const message = GOOGLE_CONNECT_ERROR_MESSAGES[error as GoogleConnectErrorCode];
      setNotice({ tone: "error", text: message ?? "Google Calendar could not be connected. Try again." });
    }
    router.replace("/settings/meetings");
  }, [router]);

  function connectGoogle() {
    // A full-page navigation: the route redirects to Google, not a Next.js page.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = "/api/integrations/google-calendar/connect";
  }

  async function disconnectGoogle() {
    const confirmed = await dialogs.confirm({
      title: "Disconnect Google Calendar?",
      description: "Your meetings stop reaching the CRM until you connect again. Meetings already on leads stay.",
      confirmLabel: "Disconnect",
      variant: "error",
    });
    if (!confirmed) return;
    setBusy("disconnect");
    try {
      const res = await fetch("/api/integrations/google-calendar/disconnect", { method: "POST" });
      if (!res.ok) throw new Error(await readError(res, "Could not disconnect."));
      setNotice(null);
      await load();
    } catch (e) {
      await dialogs.alert({ title: "Could not disconnect", description: e instanceof Error ? e.message : "Something went wrong.", variant: "error" });
    } finally {
      setBusy(null);
    }
  }

  async function disconnectFathom() {
    const confirmed = await dialogs.confirm({
      title: "Disconnect Fathom?",
      description: "New recordings stop reaching the CRM until you connect again. Recordings already on leads stay.",
      confirmLabel: "Disconnect",
      variant: "error",
    });
    if (!confirmed) return;
    setBusy("fathom-disconnect");
    try {
      const res = await fetch("/api/integrations/fathom", { method: "DELETE" });
      if (!res.ok) throw new Error(await readError(res, "Could not disconnect."));
      setFathomMessage(null);
      await load();
    } catch (e) {
      await dialogs.alert({ title: "Could not disconnect", description: e instanceof Error ? e.message : "Something went wrong.", variant: "error" });
    } finally {
      setBusy(null);
    }
  }

  async function syncNow() {
    setBusy("sync");
    setNotice(null);
    try {
      const res = await fetch("/api/integrations/sync", { method: "POST" });
      if (!res.ok) throw new Error(await readError(res, "Could not sync."));
      const r = (await res.json()) as MeetingSyncResponse;
      const text =
        `Synced: ${r.events} calendar event${r.events === 1 ? "" : "s"}, ${r.recordings} recording${r.recordings === 1 ? "" : "s"}` +
        (r.failed > 0 ? `; ${r.failed} connection${r.failed === 1 ? "" : "s"} failed (see the status below).` : ".");
      setNotice({ tone: r.failed > 0 ? "error" : "success", text });
      await load();
    } catch (e) {
      setNotice({ tone: "error", text: e instanceof Error ? e.message : "Could not sync." });
    } finally {
      setBusy(null);
    }
  }

  async function saveFathom(e: React.FormEvent) {
    e.preventDefault();
    if (!fathomKey.trim()) return;
    setBusy("fathom");
    setFathomMessage(null);
    try {
      const res = await fetch("/api/integrations/fathom", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: fathomKey.trim() }),
      });
      if (!res.ok) throw new Error(await readError(res, "Could not save the Fathom key."));
      setFathomKey("");
      const body = (await res.json().catch(() => null)) as FathomConnectResponse | null;
      setFathomMessage({ tone: "success", text: body?.note || "Fathom connected. Your recordings from the last 180 days are being imported." });
      await load();
    } catch (err) {
      setFathomMessage({ tone: "error", text: err instanceof Error ? err.message : "Could not save the Fathom key." });
    } finally {
      setBusy(null);
    }
  }

  if (loadError && !data) return <Callout tone="error" title="Could not load Meetings & calls">{loadError}</Callout>;
  if (!data) {
    return (
      <div className="flex flex-col gap-4" aria-busy="true">
        <div className="h-44 animate-pulse rounded-2xl bg-bg-weak-50" />
        <div className="h-44 animate-pulse rounded-2xl bg-bg-weak-50" />
      </div>
    );
  }

  const redirectUri = data.googleRedirectUri ?? "https://<your app>/api/integrations/google-calendar/callback";
  const myGoogle = data.connections.find((c) => c.provider === "google_calendar" && c.mine && c.status !== "revoked");
  const myFathom = data.connections.find((c) => c.provider === "fathom" && c.mine && c.status !== "revoked");
  const syncing = busy === "sync";

  return (
    <div className="flex flex-col gap-5">
      {loadError && <Callout tone="error">{loadError}</Callout>}
      {notice && <Callout tone={notice.tone}>{notice.text}</Callout>}

      <Frame>
        <FramePanel className="flex flex-col gap-4">
          <div className="flex items-start gap-3">
            <Logo>
              {/* eslint-disable-next-line @next/next/no-img-element -- a static brand asset from public/ */}
              <img src={GOOGLE_LOGO} alt="" className="size-full object-contain" />
            </Logo>
            <div className="min-w-0 flex-1">
              <h2 className="text-label-md text-text-strong-950">Google Calendar</h2>
              <p className="mt-0.5 text-paragraph-sm text-text-sub-600">
                Read-only. Meetings with people outside your team become meetings on the lead; cancelled ones are cancelled.
              </p>
            </div>
          </div>

          {!data.googleConfigured ? (
            <Callout tone="warning" title="One-time setup (an admin does this)">
              <ol className="mt-1 list-decimal space-y-1 pl-4">
                <li>In the Google Cloud project of the app&apos;s OAuth client, enable the Google Calendar API.</li>
                <li>
                  OAuth consent screen: add the scope <code className="break-all">https://www.googleapis.com/auth/calendar.readonly</code>.
                </li>
                <li>Set the publishing status to In production. In Testing, Google ends access after 7 days; an unverified app shows a warning and is capped at 100 users.</li>
                <li>
                  Add the redirect URI <CopyLine value={redirectUri} /> and <CopyLine value={LOCAL_REDIRECT} /> for local development.
                </li>
                <li>Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET where the app runs.</li>
              </ol>
            </Callout>
          ) : myGoogle ? (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge connection={myGoogle} />
                  <span className="truncate text-label-sm text-text-strong-950">{myGoogle.accountEmail ?? myGoogle.userEmail}</span>
                </div>
                <p className="text-paragraph-xs text-text-sub-600">Last synced {relativeTime(myGoogle.lastSyncedAt)}</p>
                {myGoogle.status === "error" && myGoogle.lastError && <p className="text-paragraph-xs text-error-base">{myGoogle.lastError}</p>}
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                <Button.Root variant={myGoogle.status === "error" ? "primary" : "neutral"} mode={myGoogle.status === "error" ? "filled" : "stroke"} size="small" onClick={connectGoogle}>
                  Reconnect
                </Button.Root>
                <Button.Root variant="error" mode="stroke" size="small" disabled={busy === "disconnect"} onClick={() => void disconnectGoogle()}>
                  Disconnect
                </Button.Root>
              </div>
            </div>
          ) : (
            <div>
              <Button.Root variant="primary" mode="filled" size="small" onClick={connectGoogle}>
                <RiCalendarLine className="size-4" aria-hidden="true" />
                Connect my Google Calendar
              </Button.Root>
            </div>
          )}

          {data.googleConfigured && (
            <p className="text-paragraph-xs text-text-soft-400">
              Admins: the redirect URI registered in Google is <CopyLine value={redirectUri} />
            </p>
          )}
        </FramePanel>
      </Frame>

      <Frame>
        <FramePanel className="flex flex-col gap-4">
          <div className="flex items-start gap-3">
            <Logo>
              <RiVideoChatLine className="size-full text-text-sub-600" aria-hidden="true" />
            </Logo>
            <div className="min-w-0 flex-1">
              <h2 className="text-label-md text-text-strong-950">Fathom</h2>
              <p className="mt-0.5 text-paragraph-sm text-text-sub-600">
                Recorded calls with leads count as attended, their summary and action items go on the lead&apos;s history.
              </p>
            </div>
          </div>

          {myFathom && (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <StatusBadge connection={myFathom} />
                <span className="truncate text-label-sm text-text-strong-950">{myFathom.accountEmail ?? myFathom.userEmail}</span>
                <span className="text-paragraph-xs text-text-sub-600">Last synced {relativeTime(myFathom.lastSyncedAt)}</span>
                {myFathom.status === "error" && myFathom.lastError && <span className="text-paragraph-xs text-error-base">{myFathom.lastError}</span>}
              </div>
              <Button.Root variant="error" mode="stroke" size="small" disabled={busy === "fathom-disconnect"} onClick={() => void disconnectFathom()}>
                Disconnect
              </Button.Root>
            </div>
          )}

          {data.fathomWebhooksLocal && (
            <Callout tone="warning">
              Running on localhost: Fathom can&apos;t reach this address, so new recordings arrive once deployed (or with Sync now). Imported history works.
            </Callout>
          )}

          <form onSubmit={saveFathom} className="flex flex-col gap-3">
            <Field
              label="Fathom API key"
              htmlFor="fathom-api-key"
              description={
                <>
                  Create a key in{" "}
                  <a href="https://fathom.video/customize#api-access-header" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
                    Fathom → Settings → API Access
                  </a>
                  .
                </>
              }
            >
              <Input.Root size="medium">
                <Input.Wrapper>
                  <Input.Input
                    id="fathom-api-key"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    value={fathomKey}
                    onChange={(e) => setFathomKey(e.target.value)}
                    placeholder="Paste your key"
                  />
                </Input.Wrapper>
              </Input.Root>
            </Field>
            <div>
              <Button.Root type="submit" variant="primary" mode="filled" size="small" disabled={!data.fathomAvailable || busy === "fathom" || !fathomKey.trim()}>
                {myFathom ? "Replace key" : "Save"}
              </Button.Root>
            </div>
            {fathomMessage && <Callout tone={fathomMessage.tone}>{fathomMessage.text}</Callout>}
          </form>
        </FramePanel>
      </Frame>

      <Frame>
        <FrameHeader
          title="Team"
          description="Everyone's connections in this organization."
          actions={
            <Button.Root variant="neutral" mode="stroke" size="xsmall" disabled={syncing} onClick={() => void syncNow()}>
              <RiRefreshLine className={syncing ? "size-4 animate-spin" : "size-4"} aria-hidden="true" />
              {syncing ? "Syncing" : "Sync now"}
            </Button.Root>
          }
        />
        <FramePanel className="p-0 sm:p-0">
          {data.connections.length === 0 ? (
            <p className="px-4 py-6 text-center text-paragraph-sm text-text-sub-600">Nobody on the team has connected yet.</p>
          ) : (
            <ul className="divide-y divide-stroke-soft-200">
              {data.connections.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-label-sm text-text-strong-950">{c.userName}{c.mine ? " (you)" : ""}</p>
                    <p className="truncate text-paragraph-xs text-text-sub-600">
                      {PROVIDER_LABEL[c.provider]}
                      {c.accountEmail ? ` · ${c.accountEmail}` : ""}
                    </p>
                  </div>
                  <span className="text-paragraph-xs text-text-sub-600">Synced {relativeTime(c.lastSyncedAt)}</span>
                  <StatusBadge connection={c} />
                </li>
              ))}
            </ul>
          )}
        </FramePanel>
      </Frame>
    </div>
  );
}
