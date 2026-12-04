# Meetings log: every meeting, linked to a lead, with AI notes

Decided 4 Dec 2026. Contract for the server slice and the UI slice, built in
parallel. Builds on docs/crm/meetings-integrations-plan.md.

## What a person sees

- **Meetings** lists every meeting with someone outside the team — past and
  upcoming, all history — not only the ones that became a `crm_meetings` row:
  calendar events (deduped across teammates' calendars by iCalUID + start),
  Cal.com bookings without a calendar event, and Fathom recordings without a
  calendar event (impromptu calls). One row per meeting, its recording and
  booking folded in.
- Tabs: Upcoming · Needs an answer · Past · Not linked. Search (title, people,
  company), filters: pipeline, has recording, linked/unlinked, who (team
  member whose calendar/Fathom it came from), date range (default: all).
  Paged (50).
- Opening a row shows a **meeting panel**: when, title, attendees (ours /
  theirs), the lead (or **Link to lead**: search existing leads/companies, or
  create a new lead from an attendee), Join / Calendar / Recording links,
  outcome ("Did they show up?" when due), Fathom summary, action items, and
  **AI notes** with **Recommended next steps** and **Suggestions** (stage,
  deal fields), each with Apply.
- The record's Meetings & calls card shows the same AI notes and Apply buttons
  for its recordings.

## Server: data

Migration `scripts/add-meeting-notes.ts`: on `call_recordings` add
`ai_notes jsonb`, `ai_notes_status text` ('pending' | 'ready' | 'failed' |
'skipped'), `ai_notes_error text`, `ai_notes_at timestamptz`,
`ai_notes_model text`, `transcript_fetched boolean default false`.

AI notes JSON (`MeetingNotes`, client-safe type in src/lib/meetings/types.ts):
```
{ summary: string,                       // 2–4 sentences, plain
  needs: string[], objections: string[], pricing: string | null,
  promises: string[],                    // what we committed to
  decisionMakers: string[], sentiment: 'positive'|'neutral'|'negative'|null,
  nextSteps: [{ id: string, title: string, owner: 'us'|'them', dueInDays: number|null, why: string }],
  suggestedStage: { subcategoryId: string, name: string, pipelineName: string, why: string } | null,
  suggestedFields: [{ key: string, name: string, value: string|number, why: string }],
  applied: { tasks: string[] /* nextStep ids */, stage: boolean, fields: string[] } }
```

## Server: API (all withOrgContext / runInOrganization)

- `GET /api/meetings/log?tab=upcoming|needs_answer|past|unlinked&q=&pipelineId=&hasRecording=1&userId=&from=&to=&cursor=`
  → `{ entries: MeetingLogEntry[], nextCursor: string|null, counts: { upcoming, needsAnswer, past, unlinked } }`
  ```
  MeetingLogEntry = { id: string /* 'ev:<uuid>' | 'mt:<uuid>' | 'rec:<uuid>' */,
    startAt, endAt, title: string|null, source: 'google_calendar'|'calcom'|'fathom',
    status: 'booked'|'cancelled', historical: boolean,
    attendees: [{ email, name: string|null, external: boolean }],
    connectionUser: { userId, name } | null,
    lead: { recordId, personId, name, company, companyDomain, stageName, pipelineName, ownerUserId } | null,
    meetingId: string|null /* crm_meetings */, outcome: 'showed'|'no_show'|null, outcomeSource: 'person'|'fathom'|null,
    meetingUrl: string|null, calendarUrl: string|null,
    recording: { id, shareUrl, summaryMarkdown: string|null, actionItems: [...], notesStatus, notes: MeetingNotes|null } | null }
  ```
  Ordered: upcoming soonest first; others newest first. Needs an answer =
  crm_meetings ended, booked, no outcome (as today, incl. the Fathom wait).
- `GET /api/meetings/log/:id` → one `MeetingLogEntry` (full notes).
- `POST /api/meetings/log/:id/link` `{ recordId } | { create: { email, name?, company? } }`
  → links the event (person_id, review_state 'added') and every recording of
  that meeting (person/record; `call.recorded` written if missing); not
  historical → creates/links the crm_meeting like matching does. Returns the entry.
- `POST /api/meetings/log/:id/unlink` → clears the link (review_state 'pending').
- `POST /api/meetings/recordings/:id/notes` → (re)generate now; returns the entry.
- `POST /api/meetings/recordings/:id/apply` `{ tasks?: string[], stage?: boolean, fields?: string[] }`
  → tasks via createRecordTask (owner 'us' steps only; due today+dueInDays at
  10:00 org time, default 2), stage via the human stage-change path (or the
  pipeline move when the stage is in another pipeline), fields via the deal
  fields writer; records what was applied in `ai_notes.applied`; returns the entry.
- `GET /api/crm/records/search?q=` (if no lead search exists) → `[{ recordId, name, company, stageName, pipelineName }]` (≤ 20).

## Server: generating notes

- Prompt `meetings/call-notes` in `src/lib/prompts/registry.ts` (copy in code,
  Langfuse when connected); one structured call through
  `completeStructuredWithOpenRouter`, traced with `traceGeneration`; model =
  the organization's draft model. Input: the lead (name, company, stage,
  pipeline, the pipeline's stages with ids, deal fields with types/options and
  current values, the last ~10 messages excerpted), the recording (title,
  when, attendees, Fathom summary markdown, action items) and the transcript
  (fetched once via `GET /recordings/{id}/transcript`, trimmed to ~40k chars
  keeping start and end). Output validated: suggestedStage must be one of the
  given stage ids and only forward/sideways; suggestedFields only known keys
  with valid values; at most 6 next steps.
- Runs after a recording is processed (new ones), in the background, never
  blocking the webhook; recordings without a linked lead get notes too (lead
  context empty). On link, notes are regenerated with the lead's context if
  they were written without one.
- Backfill: `scripts/generate-meeting-notes.ts --org <id> [--limit n] [--apply]`
  for existing recordings, sequential, respecting Fathom's 30/min heavy limit
  for transcripts and the model's rate; resumable (skips 'ready').

## UI

- `src/components/crm/CrmMeetingsClient.tsx` rewritten on `/api/meetings/log`
  (keeps today's look): tabs with counts, filters, infinite scroll, rows showing
  time, title, lead or "Link to lead", source icon, recording + notes badges.
- `src/components/meetings/MeetingPanel.tsx` (side panel / drawer on row click,
  URL `?m=<id>`), `LinkLeadDialog.tsx`, `MeetingNotesView.tsx` (notes, next
  steps with checkboxes + Apply selected, suggestions with Apply), reused by
  the record card `RecordMeetingsCard.tsx`.
