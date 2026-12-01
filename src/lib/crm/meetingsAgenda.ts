import "server-only";

import { and, asc, eq, gte, lt } from "drizzle-orm";
import { db } from "@/lib/db";
import { companies, people } from "@/lib/leads/schema";
import { inOrg } from "@/lib/tenancy/scope";
import type { AgendaMeeting } from "./meetingsAgendaRules";
import { crmMeetings, crmRecords, crmSubcategories } from "./schema";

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
    })
    .from(crmMeetings)
    .innerJoin(people, and(eq(people.id, crmMeetings.personId), inOrg(people)))
    .innerJoin(crmRecords, and(eq(crmRecords.id, crmMeetings.crmRecordId), inOrg(crmRecords)))
    .leftJoin(companies, and(eq(companies.id, people.companyId), inOrg(companies)))
    .leftJoin(crmSubcategories, eq(crmSubcategories.id, crmRecords.subcategoryId))
    .where(and(inOrg(crmMeetings), gte(crmMeetings.startAt, start), lt(crmMeetings.startAt, end)))
    .orderBy(asc(crmMeetings.startAt));
  return rows.map((r) => ({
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
  }));
}
