import "server-only";

import { and, asc, eq, gte, lt, or } from "drizzle-orm";
import { db } from "@/lib/db";
import { companies, people } from "@/lib/leads/schema";
import { inOrg } from "@/lib/tenancy/scope";
import type { AgendaMeeting } from "./meetingsAgendaRules";
import { calendarEvents, callRecordings } from "@/lib/meetings/schema";
import { crmMeetings, crmPipelines, crmRecords, crmSubcategories } from "./schema";

const DAY = 86_400_000;

/** Meetings starting in [from, to) for the current organization, soonest first. Default: 14 days back to 30 days ahead. */
export async function listCrmMeetingsAgenda({ from, to }: { from?: Date; to?: Date } = {}): Promise<AgendaMeeting[]> {
  const now = Date.now();
  const start = from ?? new Date(now - 14 * DAY);
  const end = to ?? new Date(now + 30 * DAY);
  const rows = await db
    .select({
      id: crmMeetings.id,
      recordId: crmMeetings.crmRecordId,
      personId: crmMeetings.personId,
      fullName: people.fullName,
      firstName: people.firstName,
      lastName: people.lastName,
      email: people.email,
      company: companies.name,
      stage: crmSubcategories.name,
      status: crmMeetings.status,
      outcome: crmMeetings.outcome,
      startAt: crmMeetings.startAt,
      endAt: crmMeetings.endAt,
      provider: crmMeetings.provider,
      outcomeSource: crmMeetings.outcomeSource,
      recordingId: crmMeetings.recordingId,
      recordingShareUrl: callRecordings.shareUrl,
      recordingUrl: callRecordings.url,
      ownerUserId: crmRecords.ownerUserId,
      pipelineName: crmPipelines.name,
      eventId: calendarEvents.id,
      title: calendarEvents.title,
      meetingUrl: calendarEvents.meetingUrl,
      calendarUrl: calendarEvents.htmlLink,
      organizerEmail: calendarEvents.organizerEmail,
      ownEventId: crmMeetings.calendarEventId,
    })
    .from(crmMeetings)
    .innerJoin(people, and(eq(people.id, crmMeetings.personId), inOrg(people)))
    .innerJoin(crmRecords, and(eq(crmRecords.id, crmMeetings.crmRecordId), inOrg(crmRecords)))
    .leftJoin(companies, and(eq(companies.id, people.companyId), inOrg(companies)))
    .leftJoin(crmSubcategories, eq(crmSubcategories.id, crmRecords.subcategoryId))
    .leftJoin(crmPipelines, and(eq(crmPipelines.id, crmRecords.pipelineId), inOrg(crmPipelines)))
    .leftJoin(callRecordings, and(eq(callRecordings.id, crmMeetings.recordingId), inOrg(callRecordings)))
    // Its calendar event (the one it came from), or a colleague's copy that points at it.
    .leftJoin(calendarEvents, and(
      inOrg(calendarEvents),
      or(eq(calendarEvents.id, crmMeetings.calendarEventId), eq(calendarEvents.crmMeetingId, crmMeetings.id)),
    ))
    .where(and(inOrg(crmMeetings), gte(crmMeetings.startAt, start), lt(crmMeetings.startAt, end)))
    .orderBy(asc(crmMeetings.startAt));
  // A meeting on several connected calendars joins several events: keep its own event, else the first.
  const byId = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    const held = byId.get(row.id);
    if (!held || (held.eventId !== row.ownEventId && row.eventId === row.ownEventId)) byId.set(row.id, row);
  }
  return [...byId.values()].map((r) => ({
    id: r.id,
    recordId: r.recordId,
    personId: r.personId,
    personName: r.fullName?.trim() || [r.firstName, r.lastName].filter(Boolean).join(" ").trim() || r.email || "Unknown person",
    company: r.company ?? null,
    email: r.email ?? null,
    stage: r.stage ?? null,
    status: r.status,
    outcome: r.outcome ?? null,
    startAt: r.startAt.toISOString(),
    endAt: r.endAt.toISOString(),
    provider: r.provider,
    title: r.title ?? null,
    meetingUrl: r.meetingUrl ?? null,
    calendarUrl: r.calendarUrl ?? null,
    organizerEmail: r.organizerEmail ?? null,
    recordingId: r.recordingId ?? null,
    recordingUrl: r.recordingShareUrl ?? r.recordingUrl ?? null,
    outcomeSource: r.outcomeSource ?? null,
    pipelineName: r.pipelineName ?? null,
    ownerUserId: r.ownerUserId ?? null,
  }));
}
