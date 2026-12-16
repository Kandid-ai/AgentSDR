"use client";

/**
 * "When a lead finishes" (and, by channel, "When an email bounces" / "When the
 * invitation is not accepted"): where a campaign's leads go when they leave
 * it that way, and after how long. Shared by the email, LinkedIn and
 * WhatsApp campaign pages; each card loads and saves its own rule through
 * /api/campaigns/transfers. Rules: src/lib/campaigns/transfers.ts.
 */
import { useEffect, useMemo, useState } from "react";
import * as Button from "@/components/alignui/button";
import * as Select from "@/components/alignui/select";
import { Frame, FrameFooter, FrameHeader, FramePanel } from "@/components/analytics/kit/Frame";
import {
  CAMPAIGN_TRANSFER_CHANNELS,
  EMPTY_TRANSFER_COUNTS,
  TRANSFER_OUTCOMES_BY_CHANNEL,
  TRANSFER_OUTCOME_COPY,
  campaignChannelLabel,
  defaultTransferDelayHours,
  excludedTargetChannel,
  parseCampaignKey,
  transferDelayChoices,
  transferDelayLabel,
  campaignKey,
  type CampaignTransferChannel,
  type CampaignTransferOutcome,
  type CampaignTransferResponse,
  type CampaignTransferTargetsResponse,
} from "@/lib/campaigns/transfers";

const NOWHERE = "none";

async function readJson<T>(response: Response, fallback: string): Promise<T> {
  const body = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(body.error ?? fallback);
  return body;
}

function loadError(e: unknown): string {
  return e instanceof Error ? e.message : "Could not load where leads go next";
}

/** Every hand-off a campaign of this channel offers, one card per outcome. */
export function CampaignTransferCards({ channel, campaignId }: { channel: CampaignTransferChannel; campaignId: string }) {
  const [targets, setTargets] = useState<CampaignTransferTargetsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/campaigns/transfers/targets")
      .then((r) => readJson<CampaignTransferTargetsResponse>(r, "Could not load the campaigns"))
      .then((list) => !cancelled && setTargets(list))
      .catch((e: unknown) => !cancelled && setError(loadError(e)));
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="mt-6 space-y-6">
      {error && <p role="alert" className="text-paragraph-sm text-error-base">{error}</p>}
      {TRANSFER_OUTCOMES_BY_CHANNEL[channel].map((outcome) => (
        <CampaignTransferCard key={outcome} channel={channel} campaignId={campaignId} outcome={outcome} targets={targets} />
      ))}
    </div>
  );
}

function CampaignTransferCard({
  channel,
  campaignId,
  outcome,
  targets,
}: {
  channel: CampaignTransferChannel;
  campaignId: string;
  outcome: CampaignTransferOutcome;
  /** Null while they load. */
  targets: CampaignTransferTargetsResponse | null;
}) {
  const copy = TRANSFER_OUTCOME_COPY[outcome];
  const excluded = excludedTargetChannel(outcome);
  const url = `/api/campaigns/transfers?${new URLSearchParams({ channel, campaignId, outcome })}`;
  const [current, setCurrent] = useState<CampaignTransferResponse | null>(null);
  /** What the person changed and has not saved; null shows the saved rule. */
  const [edit, setEdit] = useState<{ target: string; delayHours: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(url)
      .then((r) => readJson<CampaignTransferResponse>(r, "Could not load where leads go next"))
      .then((rule) => !cancelled && setCurrent(rule))
      .catch((e: unknown) => !cancelled && setError(loadError(e)));
    return () => {
      cancelled = true;
    };
  }, [url]);

  const transfer = current?.transfer;
  const counts = current?.counts;
  const loading = !current || !targets;
  const saved = {
    target: transfer ? campaignKey(transfer.targetChannel, transfer.targetCampaignId) : NOWHERE,
    delayHours: transfer?.delayHours ?? defaultTransferDelayHours(outcome),
  };
  const { target, delayHours } = edit ?? saved;
  // Only the API can turn a rule off without removing it; saving it here turns it back on.
  const off = transfer?.enabled === false;
  const changed = target !== saved.target || (target !== NOWHERE && (off || delayHours !== saved.delayHours));
  const delayChoices = useMemo(
    () => [...new Set<number>([...transferDelayChoices(outcome), delayHours])].sort((a, b) => a - b),
    [delayHours, outcome],
  );

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const parsed = parseCampaignKey(target);
      if (!parsed) {
        await readJson(await fetch(url, { method: "DELETE" }), "Could not turn this off");
        setCurrent({ transfer: null, counts: EMPTY_TRANSFER_COUNTS });
      } else {
        const response = await fetch(url, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ targetChannel: parsed.channel, targetCampaignId: parsed.campaignId, delayHours, enabled: true }),
        });
        setCurrent(await readJson<CampaignTransferResponse>(response, "Could not save"));
      }
      setEdit(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Frame>
      <FrameHeader title={copy.title} description={copy.description} />
      <FramePanel>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto] sm:items-end">
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`transfer-target-${outcome}-${campaignId}`} className="text-label-sm text-text-strong-950">Move them to</label>
            <Select.Root size="small" value={target} onValueChange={(value) => setEdit({ target: value, delayHours })} disabled={loading || saving}>
              <Select.Trigger id={`transfer-target-${outcome}-${campaignId}`} aria-label="Move them to">
                <Select.Value placeholder={loading ? "Loading…" : "Nowhere"} />
              </Select.Trigger>
              <Select.Content>
                <Select.Item value={NOWHERE}>Nowhere: they stop here</Select.Item>
                {targets && CAMPAIGN_TRANSFER_CHANNELS.filter((group) => group !== excluded).map((group) => {
                  const options = targets[group].filter((c) => !(group === channel && c.id === campaignId));
                  if (!options.length) return null;
                  return (
                    <Select.Group key={group}>
                      <Select.GroupLabel>{campaignChannelLabel(group)}</Select.GroupLabel>
                      {options.map((c) => (
                        <Select.Item key={c.id} value={campaignKey(group, c.id)}>{c.name}</Select.Item>
                      ))}
                    </Select.Group>
                  );
                })}
              </Select.Content>
            </Select.Root>
          </div>

          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`transfer-delay-${outcome}-${campaignId}`} className="text-label-sm text-text-strong-950">{copy.delayLabel}</label>
            <Select.Root
              size="small"
              value={String(delayHours)}
              onValueChange={(value) => setEdit({ target, delayHours: Number(value) })}
              disabled={loading || saving || target === NOWHERE}
            >
              <Select.Trigger id={`transfer-delay-${outcome}-${campaignId}`} aria-label={copy.delayLabel}>
                <Select.Value />
              </Select.Trigger>
              <Select.Content>
                {delayChoices.map((hours) => (
                  <Select.Item key={hours} value={String(hours)}>{transferDelayLabel(hours)}</Select.Item>
                ))}
              </Select.Content>
            </Select.Root>
          </div>

          <Button.Root variant="primary" mode="filled" size="small" onClick={() => void save()} disabled={loading || saving || !changed}>
            {saving ? "Saving…" : "Save"}
          </Button.Root>
        </div>

        {transfer && transfer.targetCampaignName === null && (
          <p role="alert" className="mt-3 text-paragraph-sm text-error-base">
            The campaign leads were moving to no longer exists. Choose another one, or Nowhere.
          </p>
        )}
        {off && <p className="mt-3 text-paragraph-sm text-text-sub-600">This is turned off: no lead moves. Save to turn it on.</p>}
        {error && <p role="alert" className="mt-3 text-paragraph-sm text-error-base">{error}</p>}
      </FramePanel>
      {transfer && counts && (
        <FrameFooter>
          {`Moved ${counts.transferred.toLocaleString("en-US")} · Not moved ${counts.skipped.toLocaleString("en-US")} (replied, Do Not Contact, no address, or already there)`}
          {counts.failed > 0 ? ` · Failed ${counts.failed.toLocaleString("en-US")}` : ""}
          {` · Applies to leads ${outcome === "finished" ? "finishing" : "leaving this way"} since ${new Date(transfer.appliesFrom).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}.`}
        </FrameFooter>
      )}
    </Frame>
  );
}
