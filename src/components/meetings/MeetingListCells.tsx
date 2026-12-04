"use client";

import { RiCalendarEventLine, RiHistoryLine, RiPlayCircleLine, RiVideoOnLine } from "@remixicon/react";
import { cn } from "@/utils/cn";
import type { RowLastMeeting, RowNextMeeting } from "./meetingView";

const dayTime = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const dayOnly = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const fullFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

const fmt = (format: Intl.DateTimeFormat, iso: string) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : format.format(date);
};

function IconLink({ href, title, icon: Icon }: { href: string; title: string; icon: typeof RiVideoOnLine }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      title={title}
      aria-label={title}
      data-row-tools
      onClick={(event) => event.stopPropagation()}
      className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-text-sub-600 ring-1 ring-inset ring-stroke-soft-200 transition hover:bg-bg-weak-50 hover:text-primary-base"
    >
      <Icon className="size-3.5" aria-hidden="true" />
    </a>
  );
}

function OutcomePill({ outcome }: { outcome: RowLastMeeting["outcome"] }) {
  if (!outcome) return null;
  const showed = outcome === "showed";
  return (
    <span className={cn("inline-flex h-5 shrink-0 items-center rounded-md px-1.5 text-label-xs", showed ? "bg-success-lighter text-success-base" : "bg-error-lighter text-error-base")}>
      {showed ? "Showed up" : "No-show"}
    </span>
  );
}

/** "Next meeting" column: day and time, with Join when the meeting has a video link. */
export function NextMeetingCell({ meeting }: { meeting: RowNextMeeting | null }) {
  if (!meeting) return <span className="text-paragraph-sm text-text-soft-400">—</span>;
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <span className="truncate text-paragraph-sm tabular-nums text-text-strong-950" title={`Meeting ${fmt(fullFormat, meeting.startAt)}`}>{fmt(dayTime, meeting.startAt)}</span>
      {meeting.meetingUrl && <IconLink href={meeting.meetingUrl} title="Join the meeting" icon={RiVideoOnLine} />}
    </div>
  );
}

/** "Last meeting" column: the date, whether they showed up, and the recording when there is one. */
export function LastMeetingCell({ meeting }: { meeting: RowLastMeeting | null }) {
  if (!meeting) return <span className="text-paragraph-sm text-text-soft-400">—</span>;
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <span className="shrink-0 text-paragraph-sm tabular-nums text-text-sub-600" title={fmt(fullFormat, meeting.startAt)}>{fmt(dayOnly, meeting.startAt)}</span>
      <OutcomePill outcome={meeting.outcome} />
      {meeting.recordingUrl && <IconLink href={meeting.recordingUrl} title="Open the recording" icon={RiPlayCircleLine} />}
    </div>
  );
}

/** The card's meeting line: the next meeting (with Join), else the last one and how it went. Nothing when neither. */
export function CardMeetingLine({ next, last, className }: { next: RowNextMeeting | null; last: RowLastMeeting | null; className?: string }) {
  if (next) {
    return (
      <div className={cn("flex min-w-0 items-center gap-1.5", className)}>
        <span className="inline-flex min-w-0 items-center gap-1 rounded-md bg-bg-weak-50 px-1.5 py-0.5 text-label-xs text-text-sub-600 ring-1 ring-inset ring-stroke-soft-200" title={`Meeting ${fmt(fullFormat, next.startAt)}`}>
          <RiCalendarEventLine className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">Meeting {fmt(dayTime, next.startAt)}</span>
        </span>
        {next.meetingUrl && <IconLink href={next.meetingUrl} title="Join the meeting" icon={RiVideoOnLine} />}
      </div>
    );
  }
  if (!last) return null;
  return (
    <div className={cn("flex min-w-0 items-center gap-1.5 text-paragraph-xs text-text-sub-600", className)}>
      <RiHistoryLine className="size-3.5 shrink-0 text-text-soft-400" aria-hidden="true" />
      <span className="shrink-0" title={fmt(fullFormat, last.startAt)}>Met {fmt(dayOnly, last.startAt)}</span>
      <OutcomePill outcome={last.outcome} />
      {last.recordingUrl && <IconLink href={last.recordingUrl} title="Open the recording" icon={RiPlayCircleLine} />}
    </div>
  );
}
