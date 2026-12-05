import { and, desc, eq, isNotNull, or } from "drizzle-orm";
import type { CallTranscript } from "@/lib/calls/contract";
import { callSessions } from "@/lib/calls/schema";
import { callRecordings } from "@/lib/meetings/schema";
import type { MeetingNotes } from "@/lib/meetings/types";
import type { ClassificationMessage } from "./ai/types";
import type { CrmExecutor } from "./repository";
import { inOrg } from "@/lib/tenancy/scope";

/**
 * The lead's recent WhatsApp calls, as prompt context for a WhatsApp
 * conversation: a reply in the chat often follows a call ("as discussed…"),
 * and neither the classifier nor the drafter would otherwise know the call
 * happened.
 *
 * Deliberately not stored as crm_conversation_messages: a call is not a
 * message either side sent, and the thread would show its summary as one.
 * It is added to recentConversation when a prompt is built, with the
 * "whatsapp_call" channel the call classifier already uses
 * (calls/leadStageRules.ts); both prompts explain that channel.
 */

/** How many of the latest transcribed calls a prompt gets. */
export const CALL_CONTEXT_LIMIT = 3;

export type CallContextRow = {
  id: string;
  startedAt: Date | null;
  endedAt: Date | null;
  createdAt: Date;
  disposition: string | null;
  transcript: Pick<CallTranscript, "summary"> | null;
};

/** One call as a context message, or null when it has no summary. Pure. */
export function callContextMessage(row: CallContextRow): ClassificationMessage | null {
  const summary = row.transcript?.summary?.trim();
  if (!summary) return null;
  const outcome = row.disposition ? ` (the rep marked the outcome "${row.disposition}")` : "";
  return {
    id: `call:${row.id}`,
    channel: "whatsapp_call",
    // The rep placed it; the summary covers both sides.
    direction: "outbound",
    sentAt: row.endedAt ?? row.startedAt ?? row.createdAt,
    subject: "WhatsApp call summary",
    bodyText: `Summary of a WhatsApp voice call between the rep and this person${outcome}: ${summary}`,
  };
}

export async function loadCallContextMessages(
  executor: CrmExecutor,
  personId: string,
): Promise<ClassificationMessage[]> {
  const rows = await executor
    .select({
      id: callSessions.id,
      startedAt: callSessions.startedAt,
      endedAt: callSessions.endedAt,
      createdAt: callSessions.createdAt,
      disposition: callSessions.disposition,
      transcript: callSessions.transcript,
    })
    .from(callSessions)
    .where(and(inOrg(callSessions), eq(callSessions.personId, personId), eq(callSessions.transcriptStatus, "done")))
    .orderBy(desc(callSessions.createdAt))
    .limit(CALL_CONTEXT_LIMIT);
  return rows.flatMap((row) => {
    const message = callContextMessage(row);
    return message ? [message] : [];
  });
}

// --- recorded meetings (Fathom) ------------------------------------------------------

/** How many of the latest recorded meetings a draft gets. */
export const RECORDED_MEETING_CONTEXT_LIMIT = 3;
/** A summary longer than this is cut: a draft needs what was agreed, not every topic. */
export const RECORDED_MEETING_SUMMARY_MAX_CHARS = 4_000;

export type RecordedMeetingContextRow = {
  id: string;
  title: string | null;
  scheduledStartAt: Date | null;
  recordingEndAt: Date | null;
  scheduledEndAt: Date | null;
  createdAt: Date;
  summaryMarkdown: string | null;
  aiNotes: MeetingNotes | null;
};

/** Fathom's summary links every line to a timestamp; the model needs the words only. Pure. */
export function plainMeetingSummary(markdown: string): string {
  return markdown
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\\([~*_#>-])/g, "$1")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function notesText(notes: MeetingNotes): string {
  const lines = [notes.summary.trim()];
  if (notes.promises.length) lines.push(`We committed to: ${notes.promises.join("; ")}`);
  if (notes.pricing) lines.push(`Pricing discussed: ${notes.pricing}`);
  if (notes.nextSteps.length) lines.push(`Next steps: ${notes.nextSteps.map((step) => `${step.title} (${step.owner === "us" ? "us" : "them"})`).join("; ")}`);
  return lines.filter(Boolean).join("\n");
}

/**
 * One recorded meeting (a demo or call held on Google Meet / Zoom and recorded
 * by Fathom) as a context message, so a draft written after it can recap what
 * was said and agreed. Fathom's own summary first (it carries the agreed next
 * steps), else the AI notes; null when there is neither. Same "whatsapp_call"
 * channel as a WhatsApp call: the draft prompt reads it as a call summary.
 * Pure.
 */
export function recordedMeetingContextMessage(row: RecordedMeetingContextRow): ClassificationMessage | null {
  const summary = row.summaryMarkdown?.trim()
    ? plainMeetingSummary(row.summaryMarkdown)
    : row.aiNotes?.summary?.trim() ? notesText(row.aiNotes) : "";
  if (!summary) return null;
  const text = summary.length > RECORDED_MEETING_SUMMARY_MAX_CHARS
    ? `${summary.slice(0, RECORDED_MEETING_SUMMARY_MAX_CHARS).trimEnd()} […]`
    : summary;
  const title = row.title?.trim() ? ` ("${row.title.trim()}")` : "";
  return {
    id: `recording:${row.id}`,
    channel: "whatsapp_call",
    direction: "outbound",
    sentAt: row.recordingEndAt ?? row.scheduledEndAt ?? row.scheduledStartAt ?? row.createdAt,
    subject: "Recorded meeting summary",
    bodyText: `Summary of a recorded video meeting between our team and this person${title}:\n${text}`,
  };
}

/** The record's (or person's) latest recorded meetings with a summary, as context messages. */
export async function loadRecordedMeetingMessages(
  executor: CrmExecutor,
  input: { recordId: string; personId: string },
): Promise<ClassificationMessage[]> {
  const rows = await executor
    .select({
      id: callRecordings.id,
      title: callRecordings.title,
      scheduledStartAt: callRecordings.scheduledStartAt,
      recordingEndAt: callRecordings.recordingEndAt,
      scheduledEndAt: callRecordings.scheduledEndAt,
      createdAt: callRecordings.createdAt,
      summaryMarkdown: callRecordings.summaryMarkdown,
      aiNotes: callRecordings.aiNotes,
    })
    .from(callRecordings)
    .where(and(
      inOrg(callRecordings),
      or(eq(callRecordings.crmRecordId, input.recordId), eq(callRecordings.personId, input.personId)),
      or(isNotNull(callRecordings.summaryMarkdown), isNotNull(callRecordings.aiNotes)),
    ))
    .orderBy(desc(callRecordings.scheduledStartAt))
    .limit(RECORDED_MEETING_CONTEXT_LIMIT);
  return rows.flatMap((row) => {
    const message = recordedMeetingContextMessage(row);
    return message ? [message] : [];
  });
}
