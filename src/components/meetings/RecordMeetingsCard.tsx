"use client";
/* eslint-disable react-hooks/set-state-in-effect */

import { useEffect, useMemo, useState } from "react";
import {
  RiArrowDownSLine,
  RiCheckboxBlankCircleLine,
  RiCheckboxCircleFill,
  RiPlayCircleLine,
  RiVideoOnLine,
} from "@remixicon/react";
import * as Button from "@/components/alignui/button";
import { Frame, FrameHeader, FramePanel } from "@/components/analytics/kit/Frame";
import { formatMeetingRange, MeetingOutcomeButtons } from "@/components/crm/ActionRowTools";
import { crmFetch, formatDate } from "@/components/crm/crm-utils";
import { cn } from "@/utils/cn";
import { MeetingLinks, MeetingOutcomeChip, MeetingSourceIcon } from "./MeetingBits";
import { parseRecordCalls, safeUrl, type EarlierMeetingItem, type RecordedCallItem } from "./meetingView";
import { SimpleMarkdown } from "./SimpleMarkdown";
import { useMeetingConnections } from "./useMeetingConnections";

type Data = Record<string, unknown>;
/** The record page's action runner: resolves false when it failed. */
type RecordAction = (path: string, body?: Data, method?: string, success?: string) => Promise<boolean>;

type RecordMeeting = {
  id: string;
  provider: "calcom" | "google_calendar";
  status: "booked" | "cancelled";
  startAt: string;
  endAt: string;
  outcome: "showed" | "no_show" | null;
  outcomeBy: string | null;
  outcomeSource: "person" | "fathom" | null;
  title: string | null;
  meetingUrl: string | null;
  calendarUrl: string | null;
  recordingId: string | null;
  recordingUrl: string | null;
};

const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);

/** The workspace's `meetings` (src/lib/crm/queries.ts), read tolerantly: the calendar fields are optional. */
function parseRecordMeetings(list: Data[]): RecordMeeting[] {
  return list.flatMap((raw) => {
    const id = text(raw.id);
    const startAt = text(raw.startAt);
    if (!id || !startAt || Number.isNaN(new Date(startAt).getTime())) return [];
    return [{
      id,
      provider: raw.provider === "google_calendar" ? "google_calendar" : "calcom",
      status: raw.status === "cancelled" ? "cancelled" : "booked",
      startAt,
      endAt: text(raw.endAt) ?? startAt,
      outcome: raw.outcome === "showed" || raw.outcome === "no_show" ? raw.outcome : null,
      outcomeBy: text(raw.outcomeBy),
      outcomeSource: raw.outcomeSource === "fathom" || raw.outcomeSource === "person" ? raw.outcomeSource : null,
      title: text(raw.title),
      meetingUrl: safeUrl(raw.meetingUrl),
      calendarUrl: safeUrl(raw.calendarUrl),
      recordingId: text(raw.recordingId),
      recordingUrl: safeUrl(raw.recordingUrl),
    }];
  });
}

/**
 * "Meetings & calls" on the record: the next meeting (Join), the meetings
 * before it with how they went ("Did they show up?" while unanswered), the
 * calls Fathom recorded (summary, action items, recording) and, folded, the
 * calendar meetings from before the calendar was connected. Hidden until
 * there is something to show.
 */
export function RecordMeetingsCard({ recordId, meetings: rawMeetings, linkSentCount, linkFirstSentAt, onAction }: {
  recordId: string;
  meetings: Data[];
  linkSentCount: number;
  linkFirstSentAt: unknown;
  onAction: RecordAction;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [now] = useState(() => Date.now());
  const [calls, setCalls] = useState<{ recordings: RecordedCallItem[]; earlierMeetings: EarlierMeetingItem[] } | null>(null);
  const [callsError, setCallsError] = useState(false);

  useEffect(() => {
    let live = true;
    setCalls(null);
    setCallsError(false);
    crmFetch<unknown>(`/records/${recordId}/calls`)
      .then((body) => { if (live) setCalls(parseRecordCalls(body)); })
      .catch(() => { if (live) setCallsError(true); });
    return () => { live = false; };
  }, [recordId]);

  const meetings = useMemo(() => parseRecordMeetings(rawMeetings), [rawMeetings]);
  const recordings = useMemo(() => calls?.recordings ?? [], [calls]);
  const earlier = calls?.earlierMeetings ?? [];
  const recordingByMeeting = useMemo(() => new Map(recordings.filter((r) => r.crmMeetingId).map((r) => [r.crmMeetingId as string, r])), [recordings]);

  const upcoming = meetings
    .filter((m) => m.status === "booked" && new Date(m.endAt).getTime() > now)
    .sort((a, b) => a.startAt.localeCompare(b.startAt));
  const next = upcoming[0] ?? null;
  const others = meetings.filter((m) => m.id !== next?.id).sort((a, b) => b.startAt.localeCompare(a.startAt));
  const needsAnswer = others.some((m) => m.status === "booked" && !m.outcome && new Date(m.endAt).getTime() <= now);
  const { fathomConnected } = useMeetingConnections(needsAnswer);

  if (!meetings.length && !(linkSentCount > 0) && !recordings.length && !earlier.length) return null;

  const answer = async (meetingId: string, outcome: "showed" | "no_show") => {
    setBusyId(meetingId);
    try { await onAction(`/records/${recordId}/meeting-outcome`, { meetingId, outcome }, "POST", outcome === "showed" ? "Marked as showed up" : "Marked as no-show"); }
    finally { setBusyId(null); }
  };

  const recordingUrlOf = (m: RecordMeeting) => m.recordingUrl ?? recordingByMeeting.get(m.id)?.shareUrl ?? null;

  return (
    <Frame>
      <FrameHeader
        title="Meetings & calls"
        description={linkSentCount > 0 ? `Booking link sent ${linkSentCount} ${linkSentCount === 1 ? "time" : "times"}${linkFirstSentAt ? `, first on ${formatDate(linkFirstSentAt)}` : ""}.` : undefined}
      />
      <FramePanel className="divide-y divide-stroke-soft-200 p-0 sm:p-0">
        {next && (
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0">
              <p className="text-label-xs text-primary-base">Next meeting</p>
              <p className="mt-0.5 flex min-w-0 items-center gap-2 text-label-sm text-text-strong-950">
                <MeetingSourceIcon provider={next.provider} />
                <span className="truncate">{formatMeetingRange(next.startAt, next.endAt)}</span>
              </p>
              {next.title && <p className="mt-0.5 truncate text-paragraph-xs text-text-sub-600" title={next.title}>{next.title}</p>}
            </div>
            <MeetingLinks meetingUrl={next.meetingUrl} calendarUrl={next.calendarUrl} />
          </div>
        )}

        {others.map((m) => {
          const cancelled = m.status === "cancelled";
          const ended = new Date(m.endAt).getTime() <= now;
          const unanswered = !cancelled && !m.outcome && ended;
          const recordingUrl = recordingUrlOf(m);
          const byFathom = m.outcomeSource === "fathom";
          const noRecording = fathomConnected && !m.recordingId && !recordingUrl && !recordingByMeeting.has(m.id);
          return (
            <div key={m.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="flex min-w-0 items-center gap-2 text-label-sm text-text-strong-950">
                  <MeetingSourceIcon provider={m.provider} />
                  <span className={cn("truncate", cancelled && "text-text-sub-600 line-through")}>{formatMeetingRange(m.startAt, m.endAt)}</span>
                </p>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-paragraph-xs text-text-sub-600">
                  {m.title && <span className="max-w-[16rem] truncate" title={m.title}>{m.title}</span>}
                  {!ended && !cancelled && <span>Booked</span>}
                  {unanswered && <span>Did they show up?{noRecording && <span className="text-text-soft-400"> (no recording)</span>}</span>}
                  {m.outcome && m.outcomeBy && !byFathom && <span className="text-text-soft-400">answered by {m.outcomeBy}</span>}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {(cancelled || m.outcome) && <MeetingOutcomeChip outcome={m.outcome} cancelled={cancelled} byFathom={byFathom} />}
                {unanswered && <MeetingOutcomeButtons busy={busyId === m.id} onAnswer={(value) => void answer(m.id, value)} />}
                <MeetingLinks meetingUrl={m.meetingUrl} calendarUrl={m.calendarUrl} recordingUrl={recordingUrl} join={!ended && !cancelled} iconOnly />
              </div>
            </div>
          );
        })}

        {recordings.length > 0 && (
          <div>
            <h3 className="bg-bg-weak-50 px-4 py-1.5 text-label-xs text-text-sub-600">Recorded calls</h3>
            <ul className="divide-y divide-stroke-soft-200">
              {recordings.map((recording) => <RecordedCall key={recording.id} recording={recording} />)}
            </ul>
          </div>
        )}

        {earlier.length > 0 && <EarlierMeetings meetings={earlier} />}

        {callsError && (
          <p className="px-4 py-2 text-paragraph-xs text-text-soft-400">Recorded calls couldn&apos;t be loaded.</p>
        )}
      </FramePanel>
    </Frame>
  );
}

function RecordedCall({ recording: r }: { recording: RecordedCallItem }) {
  const [open, setOpen] = useState(false);
  const when = r.startedAt ? formatMeetingRange(r.startedAt, r.endedAt ?? r.startedAt) : null;
  const done = r.actionItems.filter((item) => item.completed).length;
  return (
    <li className="px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex min-w-0 items-center gap-2 text-label-sm text-text-strong-950">
            <RiVideoOnLine className="size-4 shrink-0 text-text-soft-400" aria-hidden="true" />
            <span className="truncate" title={r.title ?? undefined}>{r.title || "Recorded call"}</span>
          </p>
          <p className="mt-0.5 text-paragraph-xs text-text-sub-600">
            {when ?? "Date unknown"}
            {r.historical && <span className="text-text-soft-400"> · before Fathom was connected</span>}
          </p>
        </div>
        {r.shareUrl && (
          <Button.Root asChild size="xxsmall" variant="neutral" mode="stroke">
            <a href={r.shareUrl} target="_blank" rel="noreferrer"><Button.Icon as={RiPlayCircleLine} />Open recording</a>
          </Button.Root>
        )}
      </div>

      {r.summaryMarkdown && (
        <div className="mt-2">
          <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="inline-flex items-center gap-1 text-label-xs text-text-sub-600 hover:text-text-strong-950">
            <RiArrowDownSLine className={cn("size-4 transition-transform", open && "rotate-180")} aria-hidden="true" />
            {open ? "Hide summary" : "Show summary"}
          </button>
          {open && <SimpleMarkdown source={r.summaryMarkdown} className="mt-2 space-y-2 rounded-lg bg-bg-weak-50 p-3 text-paragraph-sm text-text-sub-600 ring-1 ring-inset ring-stroke-soft-200" />}
        </div>
      )}

      {r.actionItems.length > 0 && (
        <div className="mt-2">
          <p className="text-label-xs text-text-sub-600">Action items <span className="tabular-nums text-text-soft-400">· {done} of {r.actionItems.length} done</span></p>
          <ul className="mt-1 space-y-1">
            {r.actionItems.map((item, index) => {
              const Icon = item.completed ? RiCheckboxCircleFill : RiCheckboxBlankCircleLine;
              const who = item.assigneeName || item.assigneeEmail;
              return (
                <li key={index} className="flex items-start gap-2 text-paragraph-sm">
                  <Icon className={cn("mt-0.5 size-4 shrink-0", item.completed ? "text-success-base" : "text-text-soft-400")} aria-label={item.completed ? "Done" : "Open"} />
                  <span className={cn("min-w-0 flex-1", item.completed ? "text-text-soft-400 line-through" : "text-text-strong-950")}>
                    {item.description}
                    {who && <span className="text-paragraph-xs text-text-sub-600 no-underline"> · {who}</span>}
                  </span>
                  {item.playbackUrl && (
                    <a href={item.playbackUrl} target="_blank" rel="noreferrer" className="shrink-0 text-text-soft-400 hover:text-primary-base" title="Play this moment" aria-label="Play this moment in the recording">
                      <RiPlayCircleLine className="size-4" aria-hidden="true" />
                    </a>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </li>
  );
}

function EarlierMeetings({ meetings }: { meetings: EarlierMeetingItem[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="flex w-full items-center gap-1.5 px-4 py-2.5 text-left text-label-xs text-text-sub-600 hover:bg-bg-weak-50 hover:text-text-strong-950">
        <RiArrowDownSLine className={cn("size-4 transition-transform", open && "rotate-180")} aria-hidden="true" />
        Earlier meetings <span className="tabular-nums text-text-soft-400">· {meetings.length}</span>
        <span className="ml-auto hidden font-normal text-text-soft-400 sm:inline">From before the calendar was connected</span>
      </button>
      {open && (
        <ul className="divide-y divide-stroke-soft-200 border-t border-stroke-soft-200">
          {meetings.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
              <div className="min-w-0">
                <p className="truncate text-label-sm text-text-strong-950" title={m.title ?? undefined}>{m.title || "Meeting"}</p>
                <p className="mt-0.5 text-paragraph-xs text-text-sub-600">
                  {formatMeetingRange(m.startAt, m.endAt)}
                  {m.attendees.length > 0 && <span className="text-text-soft-400"> · {m.attendees.map((a) => a.name || a.email).join(", ")}</span>}
                </p>
              </div>
              <MeetingLinks calendarUrl={m.calendarUrl} join={false} iconOnly />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
