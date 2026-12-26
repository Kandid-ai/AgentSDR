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
  /** AI notes (docs/crm/meetings-log-plan.md); null status = never generated. */
  notesStatus: MeetingNotesStatus | null;
  notes: MeetingNotes | null;
  /** Why the notes failed or were skipped. */
  notesError: string | null;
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
  | "calendar_scope_missing"
  | "demo_read_only";

export const GOOGLE_CONNECT_ERROR_MESSAGES: Record<GoogleConnectErrorCode, string> = {
  access_denied: "Google sign-in was cancelled, so nothing was connected.",
  invalid_state: "That sign-in link expired or was opened in another browser. Try Connect again.",
  not_configured: "Google sign-in isn't set up on this deployment yet.",
  exchange_failed: "Google didn't accept the sign-in. Try Connect again.",
  no_refresh_token: "Google didn't grant offline access. Remove AgentSDR from your Google account's third-party access, then connect again.",
  no_account_email: "Google didn't share the account's email address. Try Connect again.",
  calendar_scope_missing: "Calendar access wasn't granted. Connect again and leave \"See and download any calendar\" ticked.",
  demo_read_only: "This is a read-only demo, so accounts can't be connected here.",
};

// --- meetings log and AI notes (docs/crm/meetings-log-plan.md) ------------------------

export type MeetingNotesStatus = "pending" | "ready" | "failed" | "skipped";

export type MeetingNoteNextStep = {
  /** Stable within the notes ("s1"…): what Apply names. */
  id: string;
  title: string;
  owner: "us" | "them";
  dueInDays: number | null;
  why: string;
};

export type MeetingNotesSuggestedStage = { subcategoryId: string; name: string; pipelineName: string; why: string };
export type MeetingNotesSuggestedField = { key: string; name: string; value: string | number; why: string };

/** What has been applied from the notes: next-step ids, the stage, deal field keys. */
export type MeetingNotesApplied = { tasks: string[]; stage: boolean; fields: string[] };

/**
 * The model's guess at "What happened in the meeting?" (one of
 * MEETING_ANSWERS, src/lib/crm/meetingAnswerRules.ts): it preselects the
 * answer form; a person confirms it. Never applied on its own.
 */
export type MeetingNotesSuggestedAnswer = { answer: string; why: string };

/** call_recordings.ai_notes */
export type MeetingNotes = {
  /** 2–4 sentences, plain. */
  summary: string;
  needs: string[];
  objections: string[];
  pricing: string | null;
  /** What we committed to. */
  promises: string[];
  decisionMakers: string[];
  sentiment: "positive" | "neutral" | "negative" | null;
  nextSteps: MeetingNoteNextStep[];
  suggestedStage: MeetingNotesSuggestedStage | null;
  suggestedFields: MeetingNotesSuggestedField[];
  /** Absent in notes written before answers existed. */
  suggestedAnswer?: MeetingNotesSuggestedAnswer | null;
  applied: MeetingNotesApplied;
};

export const MEETING_LOG_TABS = ["upcoming", "needs_answer", "past", "unlinked"] as const;
export type MeetingLogTab = (typeof MEETING_LOG_TABS)[number];

export type MeetingLogSource = "google_calendar" | "calcom" | "fathom";

export type MeetingLogAttendee = { email: string; name: string | null; external: boolean };

export type MeetingLogLead = {
  recordId: string;
  personId: string;
  name: string;
  company: string | null;
  companyDomain: string | null;
  stageName: string | null;
  pipelineName: string | null;
  ownerUserId: string | null;
};

export type MeetingLogRecording = {
  id: string;
  shareUrl: string | null;
  summaryMarkdown: string | null;
  actionItems: RecordedCallActionItemView[];
  /** null = never generated. */
  notesStatus: MeetingNotesStatus | null;
  notes: MeetingNotes | null;
  /** Why the notes failed or were skipped. */
  notesError: string | null;
};

/** One meeting in the log: a calendar event (deduped across calendars), a booking without one, or a recording without either. */
export type MeetingLogEntry = {
  /** 'ev:<uuid>' | 'mt:<uuid>' | 'rec:<uuid>' */
  id: string;
  startAt: string;
  endAt: string;
  title: string | null;
  source: MeetingLogSource;
  status: "booked" | "cancelled";
  /** Before the calendar / Fathom was connected: reference only. */
  historical: boolean;
  attendees: MeetingLogAttendee[];
  /** Whose calendar or Fathom it came from. */
  connectionUser: { userId: string; name: string } | null;
  lead: MeetingLogLead | null;
  /** crm_meetings */
  meetingId: string | null;
  outcome: "showed" | "no_show" | null;
  outcomeSource: "person" | "fathom" | null;
  /** What a person said happened (MEETING_ANSWERS, src/lib/crm/meetingAnswerRules.ts); null before answers existed. */
  answer: string | null;
  answerNotes: string | null;
  /** calendar 'ev:' and 'rec:' rows: whether it was ignored (Not linked). */
  reviewState: string;
  meetingUrl: string | null;
  calendarUrl: string | null;
  recording: MeetingLogRecording | null;
};

/** GET /api/meetings/log */
export type MeetingLogResponse = {
  entries: MeetingLogEntry[];
  nextCursor: string | null;
  counts: { upcoming: number; needsAnswer: number; past: number; unlinked: number };
};

/** POST /api/meetings/log/:id/link */
export type MeetingLinkRequest = { recordId: string } | { create: { email: string; name?: string | null; company?: string | null } };

/** POST /api/meetings/recordings/:id/apply */
export type MeetingNotesApplyRequest = { tasks?: string[]; stage?: boolean; fields?: string[] };

/** GET /api/crm/records/search?q= */
export type CrmRecordSearchResult = {
  recordId: string;
  name: string;
  company: string | null;
  stageName: string | null;
  pipelineName: string | null;
};
