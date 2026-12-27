/**
 * A lead's journey across campaigns, and the map of how campaigns hand leads
 * to each other (docs/campaigns/transfers-plan.md, "Journey and map").
 *
 * Client-safe: no database imports. journey.server.ts reads the rows; the
 * shaping, labels and the chain-building are pure here, so the tests cover
 * them.
 */
import {
  CAMPAIGN_TRANSFER_OUTCOMES,
  campaignChannelLabel,
  campaignKey,
  emailSequenceRanOut,
  type CampaignTransferChannel,
  type CampaignTransferCounts,
  type CampaignTransferOutcome,
  type CampaignTransferRunStatus,
} from "./transfers";

// ── Enrollment states ────────────────────────────────────────────────────────

/** How an enrollment reads on the page, whatever its channel's own status words. */
export type JourneyState = "waiting" | "active" | "finished" | "replied" | "bounced" | "stopped" | "failed";

export const JOURNEY_STATE_LABELS: Record<JourneyState, string> = {
  waiting: "Not started",
  active: "In progress",
  finished: "Finished",
  replied: "Replied",
  bounced: "Bounced",
  stopped: "Stopped",
  failed: "Failed",
};

/** An email lead's state. `sequence_completed` is both "ran out" and "stopped by hand". */
export function emailJourneyState(sequenceStatus: string, currentStep: number, sequenceLength: number): JourneyState {
  switch (sequenceStatus) {
    case "pending":
      return "waiting";
    case "initial_sent":
    case "in_follow_up":
    case "reply_processing":
      return "active";
    case "reply_received":
      return "replied";
    case "bounced":
      return "bounced";
    case "sequence_completed":
      return emailSequenceRanOut({ sequenceStatus, currentStep }, sequenceLength) ? "finished" : "stopped";
    case "suppressed":
      return "stopped";
    default:
      return "failed";
  }
}

export function whatsappJourneyState(status: string): JourneyState {
  switch (status) {
    case "queued":
      return "waiting";
    case "in_sequence":
      return "active";
    case "completed":
      return "finished";
    case "replied":
      return "replied";
    case "stopped":
      return "stopped";
    default:
      return "failed";
  }
}

/** LinkedIn's statuses; CANCELLED is also what a lead moved on for not accepting becomes. */
export function linkedinJourneyState(status: string): JourneyState {
  switch (status) {
    case "PENDING":
      return "waiting";
    case "REQUEST_SENT":
    case "CONNECTED":
    case "ACCEPT_MESSAGE_SENT":
    case "FOLLOW_UP_1_SENT":
    case "FOLLOW_UP_2_SENT":
    case "FOLLOW_UP_3_SENT":
      return "active";
    case "COMPLETED":
      return "finished";
    case "REPLIED":
      return "replied";
    case "CANCELLED":
      return "stopped";
    default:
      return "failed";
  }
}

// ── A person's journey ───────────────────────────────────────────────────────

export type JourneyCampaignRef = {
  channel: CampaignTransferChannel;
  campaignId: string;
  /** Null when the campaign was deleted. */
  name: string | null;
};

export type JourneyEnrollment = JourneyCampaignRef & {
  /** The source enrollment id: outreach_leads.id, "Lead".id or whatsapp_campaign_leads.id. */
  leadId: string;
  state: JourneyState;
  /** A channel-specific detail, e.g. "Invitation sent" for a LinkedIn lead waiting on its invitation. */
  detail: string | null;
  enrolledAt: string | null;
  lastMessageAt: string | null;
};

export type JourneyTransfer = {
  sourceChannel: CampaignTransferChannel;
  sourceLeadId: string;
  outcome: CampaignTransferOutcome;
  to: JourneyCampaignRef;
  status: CampaignTransferRunStatus;
  reason: string | null;
  at: string;
};

/** One enrollment and, when it was handed on, what happened to the hand-off. */
export type JourneyStep = { enrollment: JourneyEnrollment; transfer: JourneyTransfer | null };

/** GET /api/campaigns/journey?personId= */
export type PersonJourneyResponse = { steps: JourneyStep[] };

function time(value: string | null): number {
  if (!value) return Number.POSITIVE_INFINITY;
  const t = new Date(value).getTime();
  return Number.isNaN(t) ? Number.POSITIVE_INFINITY : t;
}

/**
 * The journey, oldest enrollment first, each with the hand-off that left it
 * (matched on the source enrollment; one at most, the ledger is unique on it).
 */
export function buildJourney(enrollments: JourneyEnrollment[], transfers: JourneyTransfer[]): JourneyStep[] {
  const leadKey = (channel: CampaignTransferChannel, leadId: string) => `${channel}:${leadId}`;
  const byLead = new Map(transfers.map((transfer) => [leadKey(transfer.sourceChannel, transfer.sourceLeadId), transfer]));
  return [...enrollments]
    .sort((a, b) => time(a.enrolledAt) - time(b.enrolledAt) || a.leadId.localeCompare(b.leadId))
    .map((enrollment) => ({ enrollment, transfer: byLead.get(leadKey(enrollment.channel, enrollment.leadId)) ?? null }));
}

export function campaignHref(ref: Pick<JourneyCampaignRef, "channel" | "campaignId">): string {
  const id = encodeURIComponent(ref.campaignId);
  if (ref.channel === "email") return `/outreach/campaigns/${id}`;
  if (ref.channel === "linkedin") return `/linkedin/campaigns/${id}`;
  return `/whatsapp/campaigns/${id}`;
}

export function campaignLabel(ref: JourneyCampaignRef): string {
  return ref.name ?? `Deleted ${campaignChannelLabel(ref.channel).toLowerCase()} campaign`;
}

// ── The campaign map ─────────────────────────────────────────────────────────

/** One rule, as the map reads it. */
export type CampaignMapRule = {
  id: string;
  from: JourneyCampaignRef;
  to: JourneyCampaignRef;
  outcome: CampaignTransferOutcome;
  delayHours: number;
  enabled: boolean;
  counts: CampaignTransferCounts;
};

/** What the /campaign-map page draws. */
export type CampaignMapResponse = { rules: CampaignMapRule[] };

export type CampaignMapEdge = Omit<CampaignMapRule, "to"> & {
  to: CampaignMapNode;
  /**
   * The target's own hand-offs are drawn elsewhere in this chain, and not
   * repeated here: `loop`, it is a campaign this one was reached through;
   * `shown`, another hand-off led to it already.
   */
  again: "loop" | "shown" | null;
};

export type CampaignMapNode = JourneyCampaignRef & { edges: CampaignMapEdge[] };

const key = (ref: Pick<JourneyCampaignRef, "channel" | "campaignId">) => campaignKey(ref.channel, ref.campaignId);

/**
 * The rules as chains, one tree per starting campaign. A chain starts at a
 * campaign no rule moves leads into; a loop (A → B → A) with no such start is
 * drawn from its first campaign by name. Each campaign's hand-offs are drawn
 * once per chain: a second visit is marked instead of repeating them, so
 * campaigns sharing targets do not multiply.
 */
export function buildCampaignChains(rules: CampaignMapRule[]): CampaignMapNode[] {
  const out = new Map<string, CampaignMapRule[]>();
  const refs = new Map<string, JourneyCampaignRef>();
  const targeted = new Set<string>();
  for (const rule of rules) {
    out.set(key(rule.from), [...(out.get(key(rule.from)) ?? []), rule]);
    refs.set(key(rule.from), rule.from);
    if (!refs.has(key(rule.to))) refs.set(key(rule.to), rule.to);
    targeted.add(key(rule.to));
  }
  for (const list of out.values()) list.sort((a, b) => CAMPAIGN_TRANSFER_OUTCOMES.indexOf(a.outcome) - CAMPAIGN_TRANSFER_OUTCOMES.indexOf(b.outcome));

  const byName = (a: string, b: string) => campaignLabel(refs.get(a)!).localeCompare(campaignLabel(refs.get(b)!)) || a.localeCompare(b);
  const drawn = new Set<string>();

  function chain(start: string): CampaignMapNode {
    const inChain = new Set<string>();
    function node(at: string, path: readonly string[]): CampaignMapNode {
      drawn.add(at);
      inChain.add(at);
      const here = [...path, at];
      const edges = (out.get(at) ?? []).map(({ to, ...rule }): CampaignMapEdge => {
        const target = key(to);
        // A campaign with no hand-offs of its own has nothing to repeat.
        const again = here.includes(target) ? "loop" : inChain.has(target) && out.has(target) ? "shown" : null;
        return { ...rule, again, to: again ? { ...refs.get(target)!, edges: [] } : node(target, here) };
      });
      return { ...refs.get(at)!, edges };
    }
    return node(start, []);
  }

  const starts = [...out.keys()].sort(byName);
  const chains = starts.filter((start) => !targeted.has(start)).map(chain);
  // Loops nobody enters from outside.
  for (const start of starts) if (!drawn.has(start)) chains.push(chain(start));
  return chains;
}
