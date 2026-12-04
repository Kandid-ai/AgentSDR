/**
 * The decisions behind Fathom recordings (docs/crm/meetings-integrations-plan.md,
 * "Fathom"), kept pure so they can be tested: what a Fathom meeting says, who
 * on it is outside the team, which CRM meeting it was, what it writes on the
 * lead, which action items become tasks, and the webhook's signature.
 * No database, no network.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { wallTime, wallTimeToInstant } from "@/lib/scheduler/slots";
import { isInternalEmail, normalizeMeetingEmail } from "./rules";
import type { CallRecordingActionItem, CallRecordingInvitee } from "./schema";

export const FATHOM_API_BASE = "https://api.fathom.ai/external/v1";

/** How far back a new connection imports recordings (history, reference only). */
export const FATHOM_BACKFILL_DAYS = 180;

/** A recording and a calendar meeting starting within this of each other are the same call. */
export const RECORDING_MEETING_WINDOW_MS = 30 * 60 * 1000;

/** The summary kept on the lead's history event. */
export const RECORDED_SUMMARY_MAX_CHARS = 4000;
export const RECORDING_TASK_TITLE_MAX = 200;

// --- Fathom's shapes (the fields this code reads) ---------------------------------

export type FathomInvitee = {
  name?: string | null;
  email?: string | null;
  email_domain?: string | null;
  is_external?: boolean | null;
  matched_speaker_display_name?: string | null;
};

export type FathomActionItem = {
  description?: string | null;
  user_generated?: boolean | null;
  completed?: boolean | null;
  recording_timestamp?: string | null;
  recording_playback_url?: string | null;
  assignee?: { name?: string | null; email?: string | null; team?: string | null } | null;
};

export type FathomMeeting = {
  title?: string | null;
  meeting_title?: string | null;
  url?: string | null;
  share_url?: string | null;
  created_at?: string | null;
  scheduled_start_time?: string | null;
  scheduled_end_time?: string | null;
  recording_id?: number | string | null;
  recording_start_time?: string | null;
  recording_end_time?: string | null;
  calendar_invitees_domains_type?: string | null;
  transcript_language?: string | null;
  meeting_url?: string | null;
  recorded_by?: { name?: string | null; email?: string | null; email_domain?: string | null; team?: string | null } | null;
  calendar_invitees?: FathomInvitee[] | null;
  default_summary?: { template_name?: string | null; markdown_formatted?: string | null } | null;
  action_items?: FathomActionItem[] | null;
};

export type FathomMeetingsPage = { items?: FathomMeeting[] | null; next_cursor?: string | null; limit?: number | null };

// --- a meeting as call_recordings keeps it ----------------------------------------

export type ParsedRecording = {
  providerRecordingId: string;
  title: string | null;
  scheduledStartAt: Date | null;
  scheduledEndAt: Date | null;
  recordingStartAt: Date | null;
  recordingEndAt: Date | null;
  url: string | null;
  shareUrl: string | null;
  meetingUrl: string | null;
  recordedByEmail: string | null;
  invitees: CallRecordingInvitee[];
  externalEmails: string[];
  summaryMarkdown: string | null;
  actionItems: CallRecordingActionItem[];
};

function date(value: string | null | undefined): Date | null {
  if (!value) return null;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at;
}

function trimmed(value: string | null | undefined): string | null {
  const text = value?.trim();
  return text ? text : null;
}

/**
 * Outside the team: Fathom does not call them internal (`is_external` is
 * Fathom's reading against the recorder's domain), they are not at one of
 * the organization's own domains, and they are not the recorder.
 */
export function isExternalInvitee(
  invitee: { email: string; isExternal: boolean | null | undefined },
  context: { internalDomains: ReadonlySet<string>; recorderEmail: string | null },
): boolean {
  if (invitee.isExternal === false) return false;
  if (context.recorderEmail && invitee.email === context.recorderEmail) return false;
  return !isInternalEmail(invitee.email, context.internalDomains);
}

/** A Fathom meeting as `call_recordings` keeps it; null without a recording id. */
export function parseFathomMeeting(meeting: FathomMeeting, context: { internalDomains: ReadonlySet<string> }): ParsedRecording | null {
  const recordingId = meeting.recording_id;
  if (recordingId === null || recordingId === undefined || String(recordingId).trim() === "") return null;
  const recorderEmail = normalizeMeetingEmail(meeting.recorded_by?.email);
  const seen = new Set<string>();
  const invitees: CallRecordingInvitee[] = [];
  for (const invitee of meeting.calendar_invitees ?? []) {
    const email = normalizeMeetingEmail(invitee.email);
    if (!email || seen.has(email)) continue;
    seen.add(email);
    invitees.push({
      email,
      name: trimmed(invitee.name) ?? trimmed(invitee.matched_speaker_display_name),
      external: isExternalInvitee({ email, isExternal: invitee.is_external }, { internalDomains: context.internalDomains, recorderEmail }),
    });
  }
  const actionItems: CallRecordingActionItem[] = [];
  for (const item of meeting.action_items ?? []) {
    const description = trimmed(item.description);
    if (!description) continue;
    actionItems.push({
      description,
      completed: Boolean(item.completed),
      assigneeEmail: normalizeMeetingEmail(item.assignee?.email),
      assigneeName: trimmed(item.assignee?.name),
      timestamp: trimmed(item.recording_timestamp),
      playbackUrl: trimmed(item.recording_playback_url),
    });
  }
  return {
    providerRecordingId: String(recordingId).trim(),
    title: trimmed(meeting.meeting_title) ?? trimmed(meeting.title),
    scheduledStartAt: date(meeting.scheduled_start_time),
    scheduledEndAt: date(meeting.scheduled_end_time),
    recordingStartAt: date(meeting.recording_start_time),
    recordingEndAt: date(meeting.recording_end_time),
    url: trimmed(meeting.url),
    shareUrl: trimmed(meeting.share_url),
    meetingUrl: trimmed(meeting.meeting_url),
    recordedByEmail: recorderEmail,
    invitees,
    externalEmails: invitees.filter((invitee) => invitee.external).map((invitee) => invitee.email),
    summaryMarkdown: trimmed(meeting.default_summary?.markdown_formatted),
    actionItems,
  };
}

/** When the call happened: the recording's start, else the scheduled start. */
export function recordingStartedAt(recording: Pick<ParsedRecording, "recordingStartAt" | "scheduledStartAt">): Date | null {
  return recording.recordingStartAt ?? recording.scheduledStartAt;
}

/** When the call ended, for "historical": the recording's end, else the scheduled end, else its start. */
export function recordingEndedAt(recording: Pick<ParsedRecording, "recordingEndAt" | "scheduledEndAt" | "recordingStartAt" | "scheduledStartAt">): Date | null {
  return recording.recordingEndAt ?? recording.scheduledEndAt ?? recordingStartedAt(recording);
}

/** Historical: it ended before Fathom was connected. Shown on the lead, moves nothing. */
export function isHistoricalRecording(endedAt: Date | null, connectedAt: Date): boolean {
  return endedAt !== null && endedAt.getTime() < connectedAt.getTime();
}

// --- which CRM meeting it was -----------------------------------------------------

/** A call link compared without its query, fragment, case or trailing slash. */
export function normalizeMeetingUrl(value: string | null | undefined): string | null {
  const text = value?.trim();
  if (!text) return null;
  try {
    const url = new URL(text);
    return `${url.host.toLowerCase()}${url.pathname.replace(/\/+$/, "").toLowerCase()}`;
  } catch {
    return null;
  }
}

export type RecordingMeetingCandidate = {
  /** The crm_meetings row. */
  meetingId: string;
  recordId: string;
  calendarEventId: string | null;
  startAt: Date;
  /** The calendar event's outside attendees (empty for a Cal.com meeting with no event). */
  externalEmails: readonly string[];
  meetingUrl: string | null;
  /** The meeting was cancelled. */
  cancelled: boolean;
};

/**
 * The CRM meeting a recording was: one whose calendar event shares an
 * outside email and starts within 30 min of the recording's scheduled start
 * (else its recording start), or that has the same call link. A booked
 * meeting beats a cancelled one; then the closest start.
 */
export function pickRecordingMeeting(
  recording: Pick<ParsedRecording, "externalEmails" | "scheduledStartAt" | "recordingStartAt" | "meetingUrl">,
  candidates: readonly RecordingMeetingCandidate[],
): RecordingMeetingCandidate | null {
  const startAt = recording.scheduledStartAt ?? recording.recordingStartAt;
  const emails = new Set(recording.externalEmails);
  const link = normalizeMeetingUrl(recording.meetingUrl);
  const matches = candidates.filter((candidate) => {
    const near = startAt !== null && Math.abs(candidate.startAt.getTime() - startAt.getTime()) <= RECORDING_MEETING_WINDOW_MS;
    const sharesEmail = candidate.externalEmails.some((email) => emails.has(email));
    const sameLink = link !== null && normalizeMeetingUrl(candidate.meetingUrl) === link && (startAt === null || Math.abs(candidate.startAt.getTime() - startAt.getTime()) <= 12 * 60 * 60 * 1000);
    return (near && sharesEmail) || sameLink;
  });
  const distance = (candidate: RecordingMeetingCandidate) => (startAt ? Math.abs(candidate.startAt.getTime() - startAt.getTime()) : 0);
  return [...matches].sort((a, b) => Number(a.cancelled) - Number(b.cancelled) || distance(a) - distance(b))[0] ?? null;
}

// --- what it writes on the lead --------------------------------------------------

export const CALL_RECORDED_EVENT = "call.recorded";

export function truncateText(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

/** The `call.recorded` crm_events toData. */
export function callRecordedEventData(recording: {
  id: string;
  title: string | null;
  startedAt: Date | null;
  shareUrl: string | null;
  summaryMarkdown: string | null;
  actionItems: readonly CallRecordingActionItem[];
}): Record<string, unknown> {
  return {
    recordingId: recording.id,
    title: recording.title,
    startedAt: recording.startedAt?.toISOString() ?? null,
    shareUrl: recording.shareUrl,
    summary: recording.summaryMarkdown ? truncateText(recording.summaryMarkdown, RECORDED_SUMMARY_MAX_CHARS) : null,
    actionItems: recording.actionItems.map((item) => ({
      description: item.description,
      assigneeEmail: item.assigneeEmail,
      completed: item.completed,
    })),
  };
}

/** Open action items for our side (an internal assignee, or nobody): these become tasks. */
export function taskActionItems(items: readonly CallRecordingActionItem[], internalDomains: ReadonlySet<string>): CallRecordingActionItem[] {
  return items.filter((item) => !item.completed && (item.assigneeEmail === null || isInternalEmail(item.assigneeEmail, internalDomains)));
}

/** A task title from an action item: one line, at most 200 characters. */
export function recordingTaskTitle(description: string): string {
  return truncateText(description.replace(/\s+/g, " ").trim(), RECORDING_TASK_TITLE_MAX);
}

/** 10:00 the next day in the organization's time zone. */
export function nextDayAtTen(timeZone: string, now: Date): Date {
  let zone = timeZone;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
  } catch {
    zone = "UTC";
  }
  const today = wallTime(zone, now.getTime());
  const tomorrow = new Date(Date.UTC(today.year, today.month - 1, today.day + 1));
  return new Date(wallTimeToInstant(zone, tomorrow.getUTCFullYear(), tomorrow.getUTCMonth() + 1, tomorrow.getUTCDate(), 10, 0));
}

/**
 * A person's name to fill in from a meeting: only when the person has none
 * or only their email as a name, and the meeting gives a real one.
 */
export function nameToFill(current: { fullName: string | null; email: string | null }, offered: string | null | undefined): string | null {
  const name = offered?.trim();
  if (!name || name.includes("@")) return null;
  const existing = current.fullName?.trim() ?? "";
  if (existing && existing.toLowerCase() !== (current.email ?? "").trim().toLowerCase()) return null;
  return name;
}

// --- the webhook ------------------------------------------------------------------

/** Fathom cannot call these. */
const LOCAL_ORIGIN = /^https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?$/i;

export function isLocalOrigin(origin: string | null): boolean {
  return origin === null || LOCAL_ORIGIN.test(origin.replace(/\/+$/, ""));
}

export function fathomWebhookUrl(origin: string, connectionId: string): string {
  return `${origin.replace(/\/+$/, "")}/api/webhooks/fathom?c=${encodeURIComponent(connectionId)}`;
}

export const WEBHOOK_TOLERANCE_SECONDS = 5 * 60;

export type WebhookVerification = { ok: true } | { ok: false; reason: string };

/**
 * Standard Webhooks: `webhook-signature` holds space-separated `v1,<base64>`
 * HMAC-SHA256 signatures of `${id}.${timestamp}.${body}`, keyed with the
 * base64 secret after `whsec_`; the timestamp (seconds) must be within 5
 * minutes. Compared in constant time.
 */
export function verifyStandardWebhook(input: {
  secret: string;
  id: string | null;
  timestamp: string | null;
  signature: string | null;
  body: string;
  now?: Date;
}): WebhookVerification {
  if (!input.id || !input.timestamp || !input.signature) return { ok: false, reason: "Missing webhook headers" };
  const seconds = Number(input.timestamp);
  if (!Number.isFinite(seconds)) return { ok: false, reason: "Invalid webhook timestamp" };
  const now = (input.now ?? new Date()).getTime() / 1000;
  if (Math.abs(now - seconds) > WEBHOOK_TOLERANCE_SECONDS) return { ok: false, reason: "Webhook timestamp too far from now" };
  const encoded = input.secret.startsWith("whsec_") ? input.secret.slice("whsec_".length) : input.secret;
  const key = Buffer.from(encoded, "base64");
  if (!key.length) return { ok: false, reason: "No webhook secret" };
  const expected = createHmac("sha256", key).update(`${input.id}.${input.timestamp}.${input.body}`).digest();
  for (const part of input.signature.split(" ")) {
    const [version, value] = part.split(",", 2);
    if (version !== "v1" || !value) continue;
    const given = Buffer.from(value, "base64");
    if (given.length === expected.length && timingSafeEqual(given, expected)) return { ok: true };
  }
  return { ok: false, reason: "Signature does not match" };
}

// --- credentials ------------------------------------------------------------------

/** What a Fathom connection keeps, encrypted. */
export type FathomCredentials = { apiKey: string; webhookId: string | null; webhookSecret: string | null };

export function parseFathomCredentials(text: string): FathomCredentials | null {
  try {
    const value = JSON.parse(text) as { apiKey?: unknown; webhookId?: unknown; webhookSecret?: unknown };
    if (typeof value?.apiKey !== "string" || !value.apiKey) return null;
    return {
      apiKey: value.apiKey,
      webhookId: typeof value.webhookId === "string" || typeof value.webhookId === "number" ? String(value.webhookId) : null,
      webhookSecret: typeof value.webhookSecret === "string" && value.webhookSecret ? value.webhookSecret : null,
    };
  } catch {
    return null;
  }
}

/** Seconds to wait from a 429's Retry-After (seconds or an HTTP date); `fallback` when absent. */
export function retryAfterMs(header: string | null, fallbackMs: number, now: Date = new Date()): number {
  if (!header) return fallbackMs;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, Math.min(seconds * 1000, 120_000));
  const at = Date.parse(header);
  if (Number.isNaN(at)) return fallbackMs;
  return Math.max(0, Math.min(at - now.getTime(), 120_000));
}
