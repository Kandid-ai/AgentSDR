/**
 * Meetings & calls integrations (docs/crm/meetings-integrations-plan.md):
 * the shapes the API answers with and the settings page reads. Client-safe
 * and import-free.
 */

export type MemberConnectionProvider = "google_calendar" | "fathom";
export type MemberConnectionStatus = "active" | "error" | "revoked";

/** One person's connection, as Settings → Meetings & calls lists it. Never carries credentials. */
export type MemberConnectionView = {
  id: string;
  provider: MemberConnectionProvider;
  userId: string;
  /** The member's display name (name, else email). */
  userName: string;
  userEmail: string;
  /** The Google / Fathom account it reads, when known. */
  accountEmail: string | null;
  status: MemberConnectionStatus;
  lastError: string | null;
  connectedAt: string;
  lastSyncedAt: string | null;
  /** Whether it is the signed-in person's own (only they may disconnect it). */
  mine: boolean;
};

/** GET /api/meetings/connections */
export type MeetingConnectionsResponse = {
  /** GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET are set where the app runs. */
  googleConfigured: boolean;
  /** The redirect URI to register in the Google OAuth client; null without a public app URL. */
  googleRedirectUri: string | null;
  /** Fathom connections are accepted. */
  fathomAvailable: boolean;
  /**
   * The app runs on a localhost origin, which Fathom cannot reach: a Fathom
   * connection is saved and backfilled, but its webhook (new recordings as
   * they happen) starts once deployed.
   */
  fathomWebhooksLocal: boolean;
  connections: MemberConnectionView[];
};

/** POST /api/integrations/fathom */
export type FathomConnectRequest = { apiKey: string };

/** POST /api/integrations/fathom → 200 */
export type FathomConnectResponse = {
  ok: true;
  connection: MemberConnectionView;
  /** registered: Fathom posts new recordings; skipped_local: localhost, webhooks start once deployed. */
  webhook: "registered" | "skipped_local";
  /** A sentence to show beside the result, when there is one. */
  note: string | null;
};

/** DELETE /api/integrations/fathom → 200 */
export type FathomDisconnectResponse = { ok: true; disconnected: boolean };

/** One Fathom action item as a recorded call keeps it. */
export type RecordedCallActionItemView = {
  description: string;
  completed: boolean;
  assigneeEmail: string | null;
  assigneeName: string | null;
  /** Fathom's link to the moment in the recording. */
  playbackUrl: string | null;
};

/** A recorded call (Fathom) on a lead, for the record page. */
export type RecordedCallView = {
  id: string;
  title: string | null;
  /** Recording start, else the scheduled start (ISO); null when Fathom gave neither. */
  startedAt: string | null;
  endedAt: string | null;
  /** Fathom's share link ("Open recording"), else its own link. */
  shareUrl: string | null;
  recordedByEmail: string | null;
  /** Fathom's summary, markdown. */
  summaryMarkdown: string | null;
  actionItems: RecordedCallActionItemView[];
  /** Recorded before Fathom was connected: shown for reference only. */
  historical: boolean;
  /** The CRM meeting it answered, when it matched one. */
  crmMeetingId: string | null;
};

/** A calendar meeting from before the calendar was connected, shown on the lead for reference. */
export type EarlierMeetingView = {
  id: string;
  title: string | null;
  startAt: string;
  endAt: string;
  /** The Google Calendar event (htmlLink). */
  calendarUrl: string | null;
  meetingUrl: string | null;
  /** Who was on it from outside the team. */
  attendees: UnmatchedMeetingAttendee[];
  /** Whose calendar it came from. */
  connectionUserName: string;
};

/** GET /api/crm/records/:id/calls */
export type RecordCallsResponse = {
  recordings: RecordedCallView[];
  earlierMeetings: EarlierMeetingView[];
};

/** POST /api/integrations/sync */
export type MeetingSyncResponse = {
  connections: number;
  synced: number;
  failed: number;
  /** Calendar events read. */
  events: number;
  /** Fathom recordings read. */
  recordings: number;
};

export type UnmatchedMeetingAttendee = { email: string; name: string | null };

/** GET /api/meetings/unmatched → { meetings: UnmatchedMeetingView[] } */
export type UnmatchedMeetingView = {
  id: string;
  title: string | null;
  startAt: string;
  endAt: string;
  meetingUrl: string | null;
  htmlLink: string | null;
  historical: boolean;
  /** Whose calendar it came from. */
  connectionUserName: string;
  externalAttendees: UnmatchedMeetingAttendee[];
};

/** Where the Google callback sends the person back to: `?connected=google` or `?error=<code>`. */
export type GoogleConnectErrorCode =
  | "access_denied"
  | "invalid_state"
  | "not_configured"
  | "exchange_failed"
  | "no_refresh_token"
  | "no_account_email"
  | "calendar_scope_missing";

export const GOOGLE_CONNECT_ERROR_MESSAGES: Record<GoogleConnectErrorCode, string> = {
  access_denied: "Google sign-in was cancelled, so nothing was connected.",
  invalid_state: "That sign-in link expired or was opened in another browser. Try Connect again.",
  not_configured: "Google sign-in isn't set up on this deployment yet.",
  exchange_failed: "Google didn't accept the sign-in. Try Connect again.",
  no_refresh_token: "Google didn't grant offline access. Remove AgentSDR from your Google account's third-party access, then connect again.",
  no_account_email: "Google didn't share the account's email address. Try Connect again.",
  calendar_scope_missing: "Calendar access wasn't granted. Connect again and leave \"See and download any calendar\" ticked.",
};
