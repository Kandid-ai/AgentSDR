"use client";
/* eslint-disable react-hooks/set-state-in-effect */

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  RiCalendarCheckLine,
  RiCalendarEventLine,
  RiCheckboxCircleLine,
  RiCheckLine,
  RiCloseLine,
  RiHistoryLine,
  RiQuestionLine,
  RiSearchLine,
  RiSettings3Line,
  RiUserAddLine,
  RiUserSearchLine,
} from "@remixicon/react";
import * as Button from "@/components/alignui/button";
import * as Input from "@/components/alignui/input";
import * as Select from "@/components/alignui/select";
import { Frame, FramePanel } from "@/components/analytics/kit/Frame";
import { EmptyState } from "@/components/page/EmptyState";
import { PageHeader } from "@/components/page/PageHeader";
import { PageTabs, type PageTab } from "@/components/page/PageTabs";
import { MeetingLinks, MeetingOutcomeChip, MeetingSourceIcon } from "@/components/meetings/MeetingBits";
import {
  EMPTY_MEETING_FILTERS,
  groupUpcoming,
  lacksRecording,
  matchesMeetingFilters,
  matchesUnmatchedSearch,
  meetingTitle,
  parseMeetingItems,
  parseUnmatched,
  relativeToday,
  splitMeetings,
  SOURCE_LABELS,
  UPCOMING_BUCKET_LABELS,
  type MeetingFilters,
  type MeetingItem,
  type UnmatchedMeeting,
} from "@/components/meetings/meetingView";
import { useMeetingConnections } from "@/components/meetings/useMeetingConnections";
import { dayLabel, localDayKey } from "@/lib/crm/meetingsAgendaRules";
import { cn } from "@/utils/cn";
import { MeetingOutcomeButtons } from "./ActionRowTools";
import { CompactSelect } from "./CrmActionsClient";
import { ErrorState } from "./CrmLayout";
import { RowsSkeleton } from "./CrmSkeletons";
import { crmFetch, errorMessage } from "./crm-utils";

type Tab = "upcoming" | "needs_answer" | "past" | "unmatched";

const SETTINGS_HREF = "/settings/meetings";
const DAY_MS = 86_400_000;

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" });
const timeRange = (startAt: string, endAt: string) => `${timeFormat.format(new Date(startAt))} – ${timeFormat.format(new Date(endAt))}`;

type Notice = { text: string; href?: string; linkLabel?: string };

export function CrmMeetingsClient() {
  const connections = useMeetingConnections();
  const [meetings, setMeetings] = useState<MeetingItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [tab, setTab] = useState<Tab>("upcoming");
  const [filters, setFilters] = useState<MeetingFilters>(EMPTY_MEETING_FILTERS);
  const [past90, setPast90] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  const [unmatched, setUnmatched] = useState<UnmatchedMeeting[] | null>(null);
  const [unmatchedError, setUnmatchedError] = useState<string | null>(null);
  const [showOlder, setShowOlder] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      // The API's default window is 14 days back to 30 ahead; "Past 90 days" widens the start only.
      const query = past90 ? `?from=${encodeURIComponent(new Date(Date.now() - 90 * DAY_MS).toISOString())}` : "";
      const body = await crmFetch<unknown>(`/meetings${query}`);
      setMeetings(parseMeetingItems(body));
      setNow(new Date());
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [past90]);
  useEffect(() => { void load(); }, [load]);

  const loadUnmatched = useCallback(async () => {
    setUnmatchedError(null);
    try {
      // The contract names it includeHistorical; the first server read historical. Both are sent.
      const query = showOlder ? "?includeHistorical=1&historical=1" : "";
      const response = await fetch(`/api/meetings/unmatched${query}`);
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof body?.error === "string" ? body.error : `Request failed (${response.status})`);
      setUnmatched(parseUnmatched(body));
    } catch (e) {
      setUnmatchedError(errorMessage(e));
    }
  }, [showOlder]);
  useEffect(() => { void loadUnmatched(); }, [loadUnmatched]);

  // Today's "In 25 min" stays true while the page is open.
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const pipelineNames = useMemo(() => [...new Set((meetings ?? []).map((m) => m.pipelineName).filter((name): name is string => Boolean(name)))].sort(), [meetings]);
  const sources = useMemo(() => new Set((meetings ?? []).map((m) => m.provider)), [meetings]);
  const filtered = useMemo(() => (meetings ?? []).filter((m) => matchesMeetingFilters(m, filters)), [meetings, filters]);
  const tabs = useMemo(() => splitMeetings(filtered, now), [filtered, now]);
  const shownUnmatched = useMemo(() => (unmatched ?? []).filter((m) => matchesUnmatchedSearch(m, filters.search)), [unmatched, filters.search]);
  const filtering = Boolean(filters.search.trim() || filters.pipeline || filters.source);

  const tabList: PageTab<Tab>[] = [
    { value: "upcoming", label: "Upcoming", icon: RiCalendarEventLine, count: meetings ? tabs.upcoming.length : undefined },
    { value: "needs_answer", label: "Needs an answer", icon: RiQuestionLine, count: meetings ? tabs.needsAnswer.length : undefined },
    { value: "past", label: "Past", icon: RiHistoryLine, count: meetings ? tabs.past.length : undefined },
    { value: "unmatched", label: "Not in the CRM yet", icon: RiUserSearchLine, count: unmatched ? shownUnmatched.length : undefined },
  ];

  const answer = async (meeting: MeetingItem, outcome: "showed" | "no_show") => {
    setBusyId(meeting.id);
    setNotice(null);
    try {
      await crmFetch(`/records/${meeting.recordId}/meeting-outcome`, { method: "POST", body: JSON.stringify({ meetingId: meeting.id, outcome }) });
      setMeetings((list) => list?.map((m) => (m.id === meeting.id ? { ...m, outcome, outcomeSource: "person" } : m)) ?? list);
      setNotice({ text: `${meeting.personName}: ${outcome === "showed" ? "marked as showed up" : "marked as no-show"}.`, href: `/crm/records/${meeting.recordId}`, linkLabel: "Open lead" });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusyId(null);
    }
  };

  const review = async (meeting: UnmatchedMeeting, action: "add-lead" | "ignore") => {
    setBusyId(meeting.id);
    setNotice(null);
    setUnmatchedError(null);
    try {
      const response = await fetch(`/api/meetings/events/${meeting.id}/${action}`, { method: "POST", headers: { "Idempotency-Key": crypto.randomUUID() } });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof body?.error === "string" ? body.error : `Request failed (${response.status})`);
      setUnmatched((list) => list?.filter((m) => m.id !== meeting.id) ?? list);
      const who = meeting.externalAttendees[0]?.name || meeting.externalAttendees[0]?.email || "They";
      if (action === "add-lead") {
        const recordId = typeof body?.recordId === "string" ? body.recordId : null;
        setNotice({ text: `${who} is now a lead, with this meeting on their record.`, href: recordId ? `/crm/records/${recordId}` : undefined, linkLabel: "Open lead" });
        void load();
      } else {
        setNotice({ text: "Ignored. It won't be asked about again." });
      }
    } catch (e) {
      setUnmatchedError(errorMessage(e));
    } finally {
      setBusyId(null);
    }
  };

  const setFilter = <K extends keyof MeetingFilters>(key: K, value: MeetingFilters[K]) => setFilters((old) => ({ ...old, [key]: value }));
  const clearFilters = () => setFilters(EMPTY_MEETING_FILTERS);
  const meetingTab = tab !== "unmatched";

  return (
    <div className="space-y-5">
      <PageHeader
        title="Meetings"
        description="Every meeting with a lead: booked through Cal.com or on your team's Google Calendars."
        actions={<Button.Root variant="neutral" mode="stroke" size="xsmall" asChild><Link href={SETTINGS_HREF}><Button.Icon as={RiSettings3Line} />Meetings & calls</Link></Button.Root>}
      />

      <PageTabs tabs={tabList} value={tab} onChange={setTab} label="Meetings" />

      {notice && (
        <div role="status" className="flex flex-wrap items-center gap-2 rounded-xl bg-success-lighter px-4 py-2.5 text-paragraph-sm text-success-dark ring-1 ring-inset ring-success-light">
          <RiCheckLine className="size-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1">{notice.text}</span>
          {notice.href && <Link href={notice.href} className="text-label-sm underline underline-offset-2">{notice.linkLabel ?? "Open"}</Link>}
          <button type="button" onClick={() => setNotice(null)} className="text-label-xs opacity-70 hover:opacity-100">Dismiss</button>
        </div>
      )}

      <Frame>
        <header className="flex flex-wrap items-center gap-2 px-4 pb-3 pt-3">
          <Input.Root size="small" className="w-full sm:w-60">
            <Input.Wrapper>
              <Input.Icon as={RiSearchLine} />
              <Input.Input type="search" aria-label="Search meetings" placeholder={meetingTab ? "Search lead, company or title…" : "Search title or attendee…"} value={filters.search} onChange={(e) => setFilter("search", e.target.value)} />
            </Input.Wrapper>
          </Input.Root>
          {meetingTab && pipelineNames.length > 1 && (
            <CompactSelect label="Pipeline" placeholder="All pipelines" value={filters.pipeline} onChange={(value) => setFilter("pipeline", value)}>
              <Select.Item value="">All pipelines</Select.Item>
              {pipelineNames.map((name) => <Select.Item key={name} value={name}>{name}</Select.Item>)}
            </CompactSelect>
          )}
          {meetingTab && (sources.size > 1 || filters.source) && (
            <CompactSelect label="Source" placeholder="All sources" value={filters.source} onChange={(value) => setFilter("source", value === "calcom" || value === "google_calendar" ? value : "")}>
              <Select.Item value="">All sources</Select.Item>
              <Select.Item value="google_calendar">{SOURCE_LABELS.google_calendar}</Select.Item>
              <Select.Item value="calcom">{SOURCE_LABELS.calcom}</Select.Item>
            </CompactSelect>
          )}
          {tab === "past" && (
            <Toggle pressed={past90} onChange={setPast90} label="Past 90 days" title="Show meetings from the last 90 days instead of the last 14" />
          )}
          {tab === "unmatched" && (
            <Toggle pressed={showOlder} onChange={setShowOlder} label="Show older" title="Include meetings from before the calendar was connected" />
          )}
          {filtering && <Button.Root variant="neutral" mode="ghost" size="xsmall" onClick={clearFilters}><Button.Icon as={RiCloseLine} />Clear</Button.Root>}
        </header>
        <FramePanel className={cn("p-0 sm:p-0 transition-opacity", loading && meetings && "opacity-60")} aria-busy={loading || undefined}>
          {tab === "unmatched" ? (
            <UnmatchedPanel
              meetings={unmatched === null ? null : shownUnmatched}
              now={now}
              total={unmatched?.length ?? 0}
              error={unmatchedError}
              onRetry={() => void loadUnmatched()}
              googleConnected={connections.googleConnected}
              connectionsLoaded={connections.loaded}
              showOlder={showOlder}
              onShowOlder={() => setShowOlder(true)}
              busyId={busyId}
              onReview={(meeting, action) => void review(meeting, action)}
              onClearSearch={() => setFilter("search", "")}
            />
          ) : error && !meetings ? (
            <div className="p-4"><ErrorState message={error} onRetry={() => void load()} /></div>
          ) : !meetings ? (
            <RowsSkeleton rows={6} />
          ) : (
            <>
              {error && <div className="p-4 pb-0"><ErrorState message={error} onRetry={() => void load()} /></div>}
              <MeetingsPanel
                tab={tab}
                tabs={tabs}
                now={now}
                anyMeetings={meetings.length > 0}
                filtering={filtering}
                onClearFilters={clearFilters}
                googleConnected={connections.googleConnected}
                connectionsLoaded={connections.loaded}
                fathomConnected={connections.fathomConnected}
                past90={past90}
                onPast90={() => setPast90(true)}
                busyId={busyId}
                onAnswer={(meeting, outcome) => void answer(meeting, outcome)}
              />
            </>
          )}
        </FramePanel>
      </Frame>
    </div>
  );
}

function Toggle({ pressed, onChange, label, title }: { pressed: boolean; onChange: (next: boolean) => void; label: string; title: string }) {
  return (
    <Button.Root variant={pressed ? "primary" : "neutral"} mode={pressed ? "lighter" : "stroke"} size="xsmall" aria-pressed={pressed} title={title} onClick={() => onChange(!pressed)}>
      {pressed && <Button.Icon as={RiCheckLine} />}{label}
    </Button.Root>
  );
}

function ConnectCalendarAction() {
  return <Button.Root variant="neutral" mode="stroke" size="xsmall" asChild><Link href={SETTINGS_HREF}><Button.Icon as={RiSettings3Line} />Open Meetings & calls</Link></Button.Root>;
}

function MeetingsPanel({ tab, tabs, now, anyMeetings, filtering, onClearFilters, googleConnected, connectionsLoaded, fathomConnected, past90, onPast90, busyId, onAnswer }: {
  tab: Exclude<Tab, "unmatched">;
  tabs: ReturnType<typeof splitMeetings>;
  now: Date;
  anyMeetings: boolean;
  filtering: boolean;
  onClearFilters: () => void;
  googleConnected: boolean;
  connectionsLoaded: boolean;
  fathomConnected: boolean;
  past90: boolean;
  onPast90: () => void;
  busyId: string | null;
  onAnswer: (meeting: MeetingItem, outcome: "showed" | "no_show") => void;
}) {
  const list = tab === "upcoming" ? tabs.upcoming : tab === "needs_answer" ? tabs.needsAnswer : tabs.past;
  if (!list.length) {
    if (filtering) return <EmptyState compact icon={RiSearchLine} title="No meetings match" description="Try another search, or clear the filters." action={<Button.Root variant="neutral" mode="stroke" size="xsmall" onClick={onClearFilters}>Clear filters</Button.Root>} />;
    const connectHint = connectionsLoaded && !googleConnected;
    if (!anyMeetings && connectHint) {
      return <EmptyState icon={RiCalendarCheckLine} title="No meetings yet" description="Meetings appear here when a lead books through your Cal.com link, or when you connect your Google Calendar in Settings → Meetings & calls." action={<ConnectCalendarAction />} />;
    }
    if (tab === "upcoming") {
      return <EmptyState compact icon={RiCalendarEventLine} title="Nothing booked ahead" description={connectHint ? "Connect your Google Calendar in Settings → Meetings & calls, so meetings you book yourself show up here too." : "New bookings and calendar meetings with leads show up here."} action={connectHint ? <ConnectCalendarAction /> : undefined} />;
    }
    if (tab === "needs_answer") {
      return <EmptyState compact icon={RiCheckboxCircleLine} title="All caught up" description="Every meeting that has ended has an answer." />;
    }
    return <EmptyState compact icon={RiHistoryLine} title={past90 ? "No meetings in the last 90 days" : "No meetings in the last 14 days"} description={past90 ? undefined : "Look further back to see older meetings."} action={past90 ? undefined : <Button.Root variant="neutral" mode="stroke" size="xsmall" onClick={onPast90}>Show the past 90 days</Button.Root>} />;
  }

  const row = (meeting: MeetingItem, showDay: boolean) => (
    <MeetingRow key={meeting.id} meeting={meeting} now={now} tab={tab} showDay={showDay} fathomConnected={fathomConnected} busy={busyId === meeting.id} onAnswer={onAnswer} />
  );

  if (tab === "upcoming") {
    return (
      <div className="divide-y divide-stroke-soft-200">
        {groupUpcoming(list, now).map((group) => (
          <section key={group.bucket} aria-label={UPCOMING_BUCKET_LABELS[group.bucket]}>
            <h3 className="bg-bg-weak-50 px-4 py-1.5 text-label-xs text-text-sub-600">{UPCOMING_BUCKET_LABELS[group.bucket]}</h3>
            <ul className="divide-y divide-stroke-soft-200">{group.meetings.map((m) => row(m, group.bucket === "this_week" || group.bucket === "later"))}</ul>
          </section>
        ))}
      </div>
    );
  }

  // Needs an answer and Past: by day, newest first.
  const days: Array<{ key: string; meetings: MeetingItem[] }> = [];
  for (const meeting of list) {
    const key = localDayKey(meeting.startAt);
    const last = days[days.length - 1];
    if (last?.key === key) last.meetings.push(meeting);
    else days.push({ key, meetings: [meeting] });
  }
  return (
    <div className="divide-y divide-stroke-soft-200">
      {days.map((day) => (
        <section key={day.key} aria-label={dayLabel(day.key, now)}>
          <h3 className="bg-bg-weak-50 px-4 py-1.5 text-label-xs text-text-sub-600">{dayLabel(day.key, now)}</h3>
          <ul className="divide-y divide-stroke-soft-200">{day.meetings.map((m) => row(m, false))}</ul>
        </section>
      ))}
    </div>
  );
}

function MeetingRow({ meeting: m, now, tab, showDay, fathomConnected, busy, onAnswer }: {
  meeting: MeetingItem;
  now: Date;
  tab: Exclude<Tab, "unmatched">;
  showDay: boolean;
  fathomConnected: boolean;
  busy: boolean;
  onAnswer: (meeting: MeetingItem, outcome: "showed" | "no_show") => void;
}) {
  const href = `/crm/records/${m.recordId}`;
  const relative = tab === "upcoming" ? relativeToday(m.startAt, m.endAt, now) : null;
  const live = relative === "Now" || relative?.startsWith("Started");
  const cancelled = m.status === "cancelled";
  const context = [m.stage, m.pipelineName].filter(Boolean).join(" · ");
  return (
    <li className={cn("flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-4", busy && "pointer-events-none opacity-60")} aria-busy={busy || undefined}>
      <div className="flex shrink-0 items-baseline gap-2 sm:w-40 sm:flex-col sm:gap-0.5">
        {showDay && <span className="text-label-xs text-text-sub-600">{dayFormat.format(new Date(m.startAt))}</span>}
        <span className="text-label-sm tabular-nums text-text-strong-950">{timeRange(m.startAt, m.endAt)}</span>
        {relative && <span className={cn("text-paragraph-xs", live ? "text-success-base" : "text-text-sub-600")}>{relative}</span>}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <MeetingSourceIcon provider={m.provider} />
          <Link href={href} className={cn("truncate text-label-sm text-text-strong-950 hover:text-primary-base", cancelled && "text-text-sub-600 line-through")} title={meetingTitle(m)}>{meetingTitle(m)}</Link>
        </div>
        <p className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1.5 text-paragraph-xs text-text-sub-600">
          <Link href={href} className="truncate text-text-strong-950 hover:text-primary-base">{m.personName}</Link>
          {m.company && <><span aria-hidden="true">·</span><span className="truncate">{m.company}</span></>}
          {context && <><span aria-hidden="true" className="text-text-disabled-300">|</span><span className="truncate text-text-soft-400">{context}</span></>}
        </p>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
        {tab === "needs_answer" ? (
          <>
            <span className="text-paragraph-xs text-text-sub-600">Did they show up?{lacksRecording(m, fathomConnected) && <span className="text-text-soft-400"> (no recording)</span>}</span>
            <MeetingOutcomeButtons busy={busy} onAnswer={(outcome) => onAnswer(m, outcome)} />
          </>
        ) : tab === "past" ? (
          <MeetingOutcomeChip outcome={m.outcome} cancelled={cancelled} byFathom={m.outcomeSource === "fathom"} />
        ) : cancelled ? (
          <MeetingOutcomeChip outcome={null} cancelled />
        ) : null}
        <MeetingLinks meetingUrl={m.meetingUrl} calendarUrl={m.calendarUrl} recordingUrl={m.recordingUrl} join={tab === "upcoming" && !cancelled} iconOnly={tab !== "upcoming"} />
      </div>
    </li>
  );
}

function UnmatchedPanel({ meetings, now, total, error, onRetry, googleConnected, connectionsLoaded, showOlder, onShowOlder, busyId, onReview, onClearSearch }: {
  meetings: UnmatchedMeeting[] | null;
  now: Date;
  total: number;
  error: string | null;
  onRetry: () => void;
  googleConnected: boolean;
  connectionsLoaded: boolean;
  showOlder: boolean;
  onShowOlder: () => void;
  busyId: string | null;
  onReview: (meeting: UnmatchedMeeting, action: "add-lead" | "ignore") => void;
  onClearSearch: () => void;
}) {
  if (error && !meetings) return <div className="p-4"><ErrorState message={error} onRetry={onRetry} /></div>;
  if (!meetings) return <RowsSkeleton rows={4} />;
  if (!meetings.length) {
    if (total > 0) return <EmptyState compact icon={RiSearchLine} title="No meetings match" description="Try another search." action={<Button.Root variant="neutral" mode="stroke" size="xsmall" onClick={onClearSearch}>Clear search</Button.Root>} />;
    if (connectionsLoaded && !googleConnected) {
      return <EmptyState icon={RiUserSearchLine} title="No calendar connected" description="Connect your Google Calendar in Settings → Meetings & calls. Meetings with people who aren't in AgentSDR yet wait here for you to add them." action={<ConnectCalendarAction />} />;
    }
    return <EmptyState compact icon={RiCheckboxCircleLine} title="Everyone you met is in the CRM" description={showOlder ? "Meetings with someone outside the team who isn't a lead yet show up here." : "Meetings from before your calendar was connected are hidden."} action={showOlder ? undefined : <Button.Root variant="neutral" mode="stroke" size="xsmall" onClick={onShowOlder}>Show older</Button.Root>} />;
  }
  return (
    <>
      {error && <div className="p-4 pb-0"><ErrorState message={error} onRetry={onRetry} /></div>}
      <p className="border-b border-stroke-soft-200 px-4 py-2 text-paragraph-xs text-text-sub-600">Meetings with someone outside the team who isn&apos;t in AgentSDR. Add them as a lead to put the meeting on their record, or ignore it.</p>
      <ul className="divide-y divide-stroke-soft-200">
        {meetings.map((m) => <UnmatchedRow key={m.id} meeting={m} now={now} busy={busyId === m.id} onReview={onReview} />)}
      </ul>
    </>
  );
}

function UnmatchedRow({ meeting: m, now, busy, onReview }: { meeting: UnmatchedMeeting; now: Date; busy: boolean; onReview: (meeting: UnmatchedMeeting, action: "add-lead" | "ignore") => void }) {
  const first = m.externalAttendees[0];
  const title = m.title || `Meeting with ${first?.name || first?.email || "someone outside the team"}`;
  const upcoming = new Date(m.endAt).getTime() > now.getTime();
  return (
    <li className={cn("flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-4", busy && "pointer-events-none opacity-60")} aria-busy={busy || undefined}>
      <div className="flex shrink-0 items-baseline gap-2 sm:w-40 sm:flex-col sm:gap-0.5">
        <span className="text-label-xs text-text-sub-600">{dayFormat.format(new Date(m.startAt))}</span>
        <span className="text-label-sm tabular-nums text-text-strong-950">{timeRange(m.startAt, m.endAt)}</span>
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <MeetingSourceIcon provider="google_calendar" />
          <p className="truncate text-label-sm text-text-strong-950" title={title}>{title}</p>
          {m.historical && <span className="shrink-0 rounded-md bg-bg-weak-50 px-1.5 py-0.5 text-label-xs text-text-sub-600 ring-1 ring-inset ring-stroke-soft-200" title="From before the calendar was connected">Earlier</span>}
        </div>
        <p className="mt-0.5 text-paragraph-xs text-text-sub-600">
          {m.externalAttendees.length
            ? m.externalAttendees.map((a, index) => <span key={a.email}>{index > 0 && ", "}{a.name ? <>{a.name} <span className="text-text-soft-400">{a.email}</span></> : a.email}</span>)
            : "No outside attendees"}
        </p>
        {m.connectionUserName && <p className="mt-0.5 text-paragraph-xs text-text-soft-400">On {m.connectionUserName}&apos;s calendar</p>}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
        <MeetingLinks meetingUrl={m.meetingUrl} calendarUrl={m.htmlLink} join={upcoming} iconOnly />
        <Button.Root variant="neutral" mode="ghost" size="xxsmall" disabled={busy} onClick={() => onReview(m, "ignore")}>Ignore</Button.Root>
        <Button.Root variant="primary" mode="filled" size="xxsmall" disabled={busy || !first} onClick={() => onReview(m, "add-lead")} title={first ? `Add ${first.name || first.email} as a lead` : undefined}><Button.Icon as={RiUserAddLine} />Add as lead</Button.Root>
      </div>
    </li>
  );
}
