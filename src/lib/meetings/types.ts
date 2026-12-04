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
  /** Fathom connections are accepted (slice 2); until then its form answers 501. */
  fathomAvailable: boolean;
  connections: MemberConnectionView[];
};

/** POST /api/integrations/sync */
export type MeetingSyncResponse = {
  connections: number;
  synced: number;
  failed: number;
  events: number;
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
