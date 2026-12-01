"use client";
/* eslint-disable react-hooks/set-state-in-effect */

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { RiCalendarCheckLine, RiCalendarEventLine, RiQuestionLine } from "@remixicon/react";
import { Frame, FramePanel } from "@/components/analytics/kit/Frame";
import { EmptyState } from "@/components/page/EmptyState";
import { PageHeader } from "@/components/page/PageHeader";
import { StatRow } from "@/components/page/StatRow";
import {
  agendaChip,
  countUpcomingThisWeek,
  dayLabel,
  groupByLocalDay,
  splitAgenda,
  type AgendaChip,
  type AgendaMeeting,
} from "@/lib/crm/meetingsAgendaRules";
import { Badge, ErrorState } from "./CrmLayout";
import { RowsSkeleton } from "./CrmSkeletons";
import { crmFetch, errorMessage } from "./crm-utils";

const CHIPS: Record<AgendaChip, { label: string; tone: "neutral" | "success" | "info" | "danger" | "warning" }> = {
  booked: { label: "Booked", tone: "info" },
  cancelled: { label: "Cancelled", tone: "neutral" },
  showed: { label: "Showed up", tone: "success" },
  no_show: { label: "No-show", tone: "danger" },
  needs_answer: { label: "Needs an answer", tone: "warning" },
};

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const timeRange = (m: AgendaMeeting) => `${timeFormat.format(new Date(m.startAt))} – ${timeFormat.format(new Date(m.endAt))}`;

export function CrmMeetingsClient() {
  const [meetings, setMeetings] = useState<AgendaMeeting[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());

  const load = useCallback(async () => {
    setError(null);
    try {
      const body = await crmFetch<{ meetings: AgendaMeeting[] }>("/meetings");
      setMeetings(body.meetings);
      setNow(new Date());
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const sections = useMemo(() => (meetings ? splitAgenda(meetings, now) : null), [meetings, now]);
  const upcomingDays = useMemo(() => groupByLocalDay(sections?.upcoming ?? []), [sections]);
  const needsDays = useMemo(() => groupByLocalDay(sections?.needsAnswer ?? [], true), [sections]);
  const pastDays = useMemo(() => groupByLocalDay(sections?.past ?? [], true), [sections]);

  return (
    <div className="space-y-6">
      <PageHeader title="Meetings" description="Every meeting booked with a lead, in one place." />
      {sections && meetings && (
        <StatRow
          items={[
            { label: "Upcoming this week", value: String(countUpcomingThisWeek(meetings, now)), icon: RiCalendarEventLine },
            { label: "Needs an answer", value: String(sections.needsAnswer.length), icon: RiQuestionLine, hint: "Ended, and nobody has said whether they showed up" },
          ]}
        />
      )}
      {error && <ErrorState message={error} onRetry={() => void load()} />}
      {!error && !meetings && <Frame><FramePanel><RowsSkeleton rows={6} /></FramePanel></Frame>}
      {meetings && meetings.length === 0 && (
        <Frame>
          <FramePanel>
            <EmptyState icon={RiCalendarCheckLine} title="No meetings yet" description="Meetings show up here when a lead books through your Cal.com link." />
          </FramePanel>
        </Frame>
      )}
      {sections && meetings && meetings.length > 0 && (
        <>
          <Section title="Needs an answer" detail="Did they show up?" days={needsDays} now={now} />
          <Section title="Upcoming" days={upcomingDays} now={now} empty="Nothing booked ahead." />
          <Section title="Past" days={pastDays} now={now} />
        </>
      )}
    </div>
  );
}

function Section({ title, detail, days, now, empty }: { title: string; detail?: string; days: ReturnType<typeof groupByLocalDay>; now: Date; empty?: string }) {
  if (days.length === 0 && !empty) return null;
  return (
    <section>
      <div className="mb-2 flex items-baseline gap-2 px-1">
        <h2 className="text-label-md text-text-strong-950">{title}</h2>
        {detail && <span className="text-paragraph-xs text-text-sub-600">{detail}</span>}
      </div>
      <Frame>
        <FramePanel className="divide-y divide-stroke-soft-200 p-0">
          {days.length === 0 && <p className="px-4 py-6 text-center text-paragraph-sm text-text-sub-600">{empty}</p>}
          {days.map((day) => (
            <div key={day.key}>
              <h3 className="bg-bg-weak-50 px-4 py-1.5 text-label-xs text-text-sub-600">{dayLabel(day.key, now)}</h3>
              <ul className="divide-y divide-stroke-soft-200">
                {day.meetings.map((m) => <MeetingRow key={m.id} meeting={m} now={now} />)}
              </ul>
            </div>
          ))}
        </FramePanel>
      </Frame>
    </section>
  );
}

function MeetingRow({ meeting: m, now }: { meeting: AgendaMeeting; now: Date }) {
  const chip = CHIPS[agendaChip(m, now)];
  return (
    <li>
      <Link href={`/crm/records/${m.recordId}`} className="flex flex-col gap-1.5 px-4 py-3 transition hover:bg-bg-weak-50 sm:flex-row sm:items-center sm:gap-4">
        <span className="w-44 shrink-0 text-label-sm tabular-nums text-text-strong-950">{timeRange(m)}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-label-sm text-text-strong-950">{m.personName}</span>
          {m.company && <span className="block truncate text-paragraph-xs text-text-sub-600">{m.company}</span>}
        </span>
        <span className="flex shrink-0 flex-wrap items-center gap-2">
          {m.stage && <span className="text-paragraph-xs text-text-sub-600">{m.stage}</span>}
          <Badge tone={chip.tone}>{chip.label}</Badge>
        </span>
      </Link>
    </li>
  );
}
