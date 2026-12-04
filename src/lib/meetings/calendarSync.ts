import "server-only";

/**
 * Reads each connected Google Calendar into `calendar_events` and hands
 * every changed event to matching.ts (docs/crm/meetings-integrations-plan.md,
 * "Calendar sync").
 *
 * Per connection: `events.list` on `primary` with singleEvents and
 * showDeleted. The first sync starts 180 days back and pages through to
 * Google's nextSyncToken; later syncs send only that token, so they get just
 * what changed. A 410 (token expired) drops the token and syncs in full
 * again. `invalid_grant` (access revoked or expired) puts the connection in
 * `error`: the person must reconnect.
 *
 * Called by the platform job `meeting-sync` (every 5 min, production only,
 * PAUSE_MEETING_SYNC; it also reconciles Fathom hourly, fathomSync.ts), by
 * "Sync now" and once after connecting. Each runs in
 * its connection's organization scope.
 */
import { and, eq } from "drizzle-orm";
import { google } from "googleapis";
import { db } from "@/lib/db";
import { isMigrationControlPaused } from "@/lib/migration/controls";
import { currentOrganizationId, inOrg, runInOrganization } from "@/lib/tenancy/scope";
import {
  activeConnectionsForJob,
  activeOrgConnections,
  getConnectionById,
  googleCredentialsOf,
  markConnectionError,
  markConnectionSynced,
  noteConnectionSyncFailure,
  orgInternalDomains,
  type MemberConnection,
} from "./connections";
import { googleClientForConnection, googleErrorStatus, isInvalidGrant } from "./google";
import { runFathomReconciliation, type FathomJobSummary } from "./fathomSync";
import { processCalendarEvent } from "./matching";
import { attachRecordingsToEvent } from "./recordingEvents";
import { isHistoricalEvent, parseGoogleEvent, type GoogleEventLike, type ParsedCalendarEvent } from "./rules";
import { calendarEvents, type MemberConnectionSyncState } from "./schema";
import type { MeetingSyncResponse } from "./types";

/** How far back the first sync reads: history shows on leads for reference. */
export const INITIAL_SYNC_DAYS = 180;
const PAGE_SIZE = 250;
/** A run stops paging after this many pages and picks up from the token next time. */
const MAX_PAGES_PER_RUN = 100;
const RECONNECT_MESSAGE = "Google access was revoked or has expired. Reconnect your calendar.";

export type ConnectionSyncResult = {
  connectionId: string;
  ok: boolean;
  /** Events read from Google this run. */
  events: number;
  error?: string;
};

/** Connections syncing right now in this process: Sync now and the job never overlap on one. */
const running = new Set<string>();

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Stores one event; returns its row id, or null for a deletion of an event never stored. */
async function upsertEvent(connection: MemberConnection, parsed: ParsedCalendarEvent): Promise<string | null> {
  if (!parsed.startAt || !parsed.endAt) {
    // A cancelled instance Google sends without its times: only an event we hold can be cancelled.
    const [existing] = await db
      .update(calendarEvents)
      .set({ status: "cancelled", googleUpdatedAt: parsed.googleUpdatedAt, updatedAt: new Date() })
      .where(and(inOrg(calendarEvents), eq(calendarEvents.connectionId, connection.id), eq(calendarEvents.googleEventId, parsed.googleEventId)))
      .returning({ id: calendarEvents.id });
    return existing?.id ?? null;
  }
  const values = {
    icalUid: parsed.icalUid,
    title: parsed.title,
    startAt: parsed.startAt,
    endAt: parsed.endAt,
    allDay: parsed.allDay,
    status: parsed.status,
    organizerEmail: parsed.organizerEmail,
    attendees: parsed.attendees,
    externalEmails: parsed.externalEmails,
    meetingUrl: parsed.meetingUrl,
    htmlLink: parsed.htmlLink,
    googleUpdatedAt: parsed.googleUpdatedAt,
    historical: isHistoricalEvent(parsed.endAt, connection.connectedAt),
  };
  const [row] = await db
    .insert(calendarEvents)
    .values({ organizationId: currentOrganizationId(), connectionId: connection.id, googleEventId: parsed.googleEventId, ...values })
    .onConflictDoUpdate({
      target: [calendarEvents.connectionId, calendarEvents.googleEventId],
      set: { ...values, updatedAt: new Date() },
    })
    .returning({ id: calendarEvents.id });
  return row.id;
}

/** Syncs one connection of the organization in scope. Never throws: the result says how it went. */
export async function syncGoogleConnection(connectionId: string, now: Date = new Date()): Promise<ConnectionSyncResult> {
  if (running.has(connectionId)) return { connectionId, ok: true, events: 0 };
  running.add(connectionId);
  try {
    return await syncGoogleConnectionOnce(connectionId, now);
  } finally {
    running.delete(connectionId);
  }
}

async function syncGoogleConnectionOnce(connectionId: string, now: Date): Promise<ConnectionSyncResult> {
  const connection = await getConnectionById(connectionId);
  if (!connection || connection.provider !== "google_calendar" || connection.status !== "active") {
    return { connectionId, ok: false, events: 0, error: "Not an active Google Calendar connection" };
  }
  const credentials = googleCredentialsOf(connection);
  if (!credentials) {
    await markConnectionError(connection.id, "The stored Google access can't be read. Reconnect your calendar.");
    return { connectionId, ok: false, events: 0, error: "Unreadable credentials" };
  }

  const calendar = google.calendar({ version: "v3", auth: googleClientForConnection(connection.id, credentials.refreshToken) });
  const internalDomains = await orgInternalDomains();
  const calendarId = connection.syncState.calendarId || "primary";
  let syncToken = connection.syncState.syncToken ?? null;
  let fullSyncAt = connection.syncState.fullSyncAt ?? null;
  let pageToken: string | undefined;
  let events = 0;
  let failedEvents = 0;
  let restarted = false;

  try {
    for (let page = 0; page < MAX_PAGES_PER_RUN; page++) {
      let response;
      try {
        response = await calendar.events.list({
          calendarId,
          singleEvents: true,
          showDeleted: true,
          maxResults: PAGE_SIZE,
          pageToken,
          ...(syncToken
            ? { syncToken }
            : { timeMin: new Date(now.getTime() - INITIAL_SYNC_DAYS * 86_400_000).toISOString() }),
        });
      } catch (error) {
        if (googleErrorStatus(error) === 410 && !restarted) {
          // The sync token expired: start over with a full sync.
          console.info(`[meetings] connection ${connection.id}: sync token expired, full sync`);
          restarted = true;
          syncToken = null;
          pageToken = undefined;
          page = -1;
          continue;
        }
        throw error;
      }
      if (!syncToken && !pageToken) fullSyncAt = now.toISOString();

      for (const item of response.data.items ?? []) {
        const parsed = parseGoogleEvent(item as GoogleEventLike, { internalDomains, ownEmail: connection.accountEmail });
        if (!parsed) continue;
        events++;
        try {
          const eventId = await upsertEvent(connection, parsed);
          if (eventId) {
            await processCalendarEvent(eventId);
            // A Fathom recording of this meeting that has no event yet (recordingEvents.ts): the log shows it once.
            await attachRecordingsToEvent(eventId).catch((error) => {
              console.warn(`[meetings] event ${eventId}: recordings not linked: ${errorMessage(error)}`);
            });
          }
        } catch (error) {
          // One event that cannot be applied must not hold up the calendar.
          failedEvents++;
          console.warn(`[meetings] connection ${connection.id}: event ${parsed.googleEventId} failed: ${errorMessage(error)}`);
        }
      }

      if (response.data.nextPageToken) {
        pageToken = response.data.nextPageToken;
        continue;
      }
      const state: MemberConnectionSyncState = { calendarId, syncToken: response.data.nextSyncToken ?? syncToken, fullSyncAt };
      await markConnectionSynced(connection.id, state);
      if (failedEvents) console.warn(`[meetings] connection ${connection.id}: ${failedEvents} event(s) could not be applied`);
      return { connectionId, ok: true, events };
    }
    // Paged as far as one run may; the next run carries on (a first sync of a busy calendar).
    console.info(`[meetings] connection ${connection.id}: stopped after ${MAX_PAGES_PER_RUN} pages`);
    return { connectionId, ok: true, events };
  } catch (error) {
    if (isInvalidGrant(error)) {
      await markConnectionError(connection.id, RECONNECT_MESSAGE);
      return { connectionId, ok: false, events, error: RECONNECT_MESSAGE };
    }
    const status = googleErrorStatus(error);
    const message = status === 403
      ? `Google refused to read the calendar (403): ${errorMessage(error)}. Check that the Google Calendar API is enabled for the app's Google project.`
      : `Calendar sync failed: ${errorMessage(error)}`;
    console.warn(`[meetings] connection ${connection.id}: ${message}`);
    await noteConnectionSyncFailure(connection.id, message);
    return { connectionId, ok: false, events, error: message };
  }
}

/** "Sync now": every active Google Calendar connection of the organization in scope. */
export async function syncOrganizationCalendars(): Promise<MeetingSyncResponse> {
  const connections = await activeOrgConnections("google_calendar");
  const summary: MeetingSyncResponse = { connections: connections.length, synced: 0, failed: 0, events: 0, recordings: 0 };
  for (const connection of connections) {
    const result = await syncGoogleConnection(connection.id);
    summary.events += result.events;
    if (result.ok) summary.synced++;
    else summary.failed++;
  }
  return summary;
}

export type MeetingSyncJobSummary = MeetingSyncResponse & { organizations: number; paused: boolean; fathom?: FathomJobSummary };

/**
 * The platform job `meeting-sync`: every active Google Calendar connection
 * in every organization, each in its own organization's scope.
 */
export async function runMeetingSync(): Promise<MeetingSyncJobSummary> {
  const summary: MeetingSyncJobSummary = { organizations: 0, connections: 0, synced: 0, failed: 0, events: 0, recordings: 0, paused: false };
  if (isMigrationControlPaused("meetingSync")) return { ...summary, paused: true };
  const connections = await activeConnectionsForJob("google_calendar");
  summary.connections = connections.length;
  summary.organizations = new Set(connections.map((connection) => connection.organizationId)).size;
  for (const connection of connections) {
    try {
      const result = await runInOrganization(connection.organizationId, () => syncGoogleConnection(connection.id));
      summary.events += result.events;
      if (result.ok) summary.synced++;
      else summary.failed++;
    } catch (error) {
      summary.failed++;
      console.warn(`[meetings] connection ${connection.id}: sync crashed: ${errorMessage(error)}`);
    }
  }
  // Fathom: each connection reconciled at most hourly, to catch a webhook that never arrived.
  try {
    summary.fathom = await runFathomReconciliation();
    summary.recordings = summary.fathom.recordings;
  } catch (error) {
    console.warn(`[fathom] reconciliation crashed: ${errorMessage(error)}`);
  }
  return summary;
}
