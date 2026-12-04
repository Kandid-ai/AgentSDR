/**
 * Which calendar event a Fathom recording is the call of
 * (docs/crm/meetings-log-plan.md): the meetings log folds a recording into
 * its event's row only through `call_recordings.calendar_event_id`, so
 * every recording that fits an event gets that link — history included —
 * not only those that matched a CRM meeting. Pure, so it can be tested.
 *
 * An event fits when it is a meeting the log shows (an outside attendee, not
 * all-day), starts within 30 minutes of the recording's scheduled start or
 * its recording start, and shares an outside attendee's email or the call
 * link with it. Teammates' copies of one meeting (same iCalUID, else Google
 * id, and start) count as one. A cancelled event is never it (the
 * recording shows the call happened; a moved meeting's live event or the
 * recording's own row stands for it). One sharing both email and link beats
 * one sharing either, then the closest start. Two different meetings that fit equally well (same rank, starts
 * within 5 minutes of each other's distance) are ambiguous: nothing is linked.
 */
import { normalizeMeetingUrl, RECORDING_MEETING_WINDOW_MS } from "./fathomRules";

/** Two fitting meetings whose distances differ by less than this are too close to call. */
export const RECORDING_EVENT_TIE_MS = 5 * 60 * 1000;

export type RecordingForEvent = {
  externalEmails: readonly string[];
  scheduledStartAt: Date | null;
  recordingStartAt: Date | null;
  meetingUrl: string | null;
};

export type RecordingEventCandidate = {
  id: string;
  /** coalesce(ical_uid, google_event_id): teammates' copies share it (with the start). */
  groupKey: string;
  startAt: Date;
  externalEmails: readonly string[];
  meetingUrl: string | null;
  cancelled: boolean;
  allDay: boolean;
};

export type RecordingEventDecision =
  | { kind: "linked"; eventId: string; groupKey: string; distanceMs: number }
  | { kind: "none" }
  | { kind: "ambiguous"; eventIds: string[] };

type Scored = { candidate: RecordingEventCandidate; strength: number; distanceMs: number };

function distanceFrom(recording: RecordingForEvent, startAt: Date): number | null {
  const starts = [recording.scheduledStartAt, recording.recordingStartAt].filter((at): at is Date => at !== null);
  if (!starts.length) return null;
  return Math.min(...starts.map((at) => Math.abs(at.getTime() - startAt.getTime())));
}

/** How well one event fits (0 = not at all). */
function scoreEvent(recording: RecordingForEvent, candidate: RecordingEventCandidate): Scored | null {
  if (candidate.allDay || candidate.cancelled || !candidate.externalEmails.length) return null;
  const distanceMs = distanceFrom(recording, candidate.startAt);
  if (distanceMs === null || distanceMs > RECORDING_MEETING_WINDOW_MS) return null;
  const emails = new Set(recording.externalEmails.map((email) => email.toLowerCase()));
  const sharesEmail = candidate.externalEmails.some((email) => emails.has(email.toLowerCase()));
  const link = normalizeMeetingUrl(recording.meetingUrl);
  const sameLink = link !== null && normalizeMeetingUrl(candidate.meetingUrl) === link;
  const strength = Number(sharesEmail) + Number(sameLink);
  return strength ? { candidate, strength, distanceMs } : null;
}

function better(a: Scored, b: Scored): number {
  return b.strength - a.strength
    || a.distanceMs - b.distanceMs;
}

export function pickRecordingEvent(recording: RecordingForEvent, candidates: readonly RecordingEventCandidate[]): RecordingEventDecision {
  // One entry per meeting: the best-fitting copy of each.
  const byMeeting = new Map<string, Scored>();
  for (const candidate of candidates) {
    const scored = scoreEvent(recording, candidate);
    if (!scored) continue;
    const key = `${candidate.groupKey}|${candidate.startAt.getTime()}`;
    const held = byMeeting.get(key);
    if (!held || better(scored, held) < 0 || (better(scored, held) === 0 && scored.candidate.id < held.candidate.id)) byMeeting.set(key, scored);
  }
  const ranked = [...byMeeting.values()].sort(better);
  const [best] = ranked;
  if (!best) return { kind: "none" };
  const tied = ranked.filter((scored) => scored.strength === best.strength
    && scored.distanceMs - best.distanceMs < RECORDING_EVENT_TIE_MS);
  if (tied.length > 1) return { kind: "ambiguous", eventIds: tied.map((scored) => scored.candidate.id) };
  return { kind: "linked", eventId: best.candidate.id, groupKey: best.candidate.groupKey, distanceMs: best.distanceMs };
}
