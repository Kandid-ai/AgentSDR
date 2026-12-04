import "server-only";

/**
 * "Not in the CRM yet" (docs/crm/meetings-integrations-plan.md): calendar
 * meetings with someone outside the team whom AgentSDR does not know, for
 * "Add as lead" / "Ignore" (matching.ts). Scoped to the organization in scope.
 */
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { users } from "@/lib/auth/schema";
import { inOrg } from "@/lib/tenancy/scope";
import { calendarEvents, memberConnections } from "./schema";
import type { UnmatchedMeetingView } from "./types";

const LIMIT = 200;

export async function listUnmatchedMeetings(options: { includeHistorical?: boolean } = {}): Promise<UnmatchedMeetingView[]> {
  const rows = await db
    .select({ event: calendarEvents, userName: users.name, userEmail: users.email })
    .from(calendarEvents)
    .innerJoin(memberConnections, and(eq(memberConnections.id, calendarEvents.connectionId), inOrg(memberConnections)))
    .innerJoin(users, eq(users.id, memberConnections.userId))
    .where(and(
      inOrg(calendarEvents),
      eq(calendarEvents.reviewState, "pending"),
      options.includeHistorical ? undefined : eq(calendarEvents.historical, false),
    ))
    .orderBy(desc(calendarEvents.startAt))
    .limit(LIMIT);
  return rows.map(({ event, userName, userEmail }) => {
    const external = new Set(event.externalEmails);
    const attendees = event.attendees.filter((attendee) => external.has(attendee.email.toLowerCase()));
    const known = new Set(attendees.map((attendee) => attendee.email.toLowerCase()));
    return {
      id: event.id,
      title: event.title,
      startAt: event.startAt.toISOString(),
      endAt: event.endAt.toISOString(),
      meetingUrl: event.meetingUrl,
      htmlLink: event.htmlLink,
      historical: event.historical,
      connectionUserName: userName?.trim() || userEmail,
      externalAttendees: [
        ...attendees.map((attendee) => ({ email: attendee.email.toLowerCase(), name: attendee.name })),
        ...event.externalEmails.filter((email) => !known.has(email)).map((email) => ({ email, name: null })),
      ],
    };
  });
}
