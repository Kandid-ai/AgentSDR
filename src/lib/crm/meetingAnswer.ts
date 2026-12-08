import "server-only";

/**
 * "What happened in the meeting?" answered (meetingAnswerRules.ts is the
 * contract; docs/crm/meeting-answers-plan.md). Only a person answers: a
 * Fathom recording prefills the form, it never answers.
 *
 * 1. In one transaction the meeting keeps the answer — it took place, they
 *    did not come, or it moved (closed as cancelled until its calendar event
 *    moves, see calendarEventDecision) — with the notes, and the lead's
 *    history gets `meeting.answered`.
 * 2. Then the lead: closed as lost for "Not interested", else moved to the
 *    answer's stage ("Moved to the next step": the next one up in its own
 *    pipeline, findNextStage; its stage tasks come with it) (personStageMove.ts; never out of customer, and back to
 *    an earlier pipeline only for answers that say so).
 * 3. Then the tasks: the answer's own (Reschedule, Get the app installed,
 *    Follow up) and the person's next steps. Any answer that puts the lead in
 *    Onboarding also brings "Create WhatsApp group" to Action required
 *    (crmWhatsappGroupDueSql), with the button that creates it.
 *
 * Steps 2 and 3 run after the answer is saved; one that is refused is
 * reported in the result (`stageNote`, `taskErrors`), never undoing the answer.
 */
import { and, eq, or } from "drizzle-orm";
import { db } from "@/lib/db";
import { channelRules } from "@/lib/channels/rules.server";
import { orgInternalDomains } from "@/lib/meetings/connections";
import { recordingTaskTitle, taskActionItems } from "@/lib/meetings/fathomRules";
import { readStoredNotes, stepDueAt } from "@/lib/meetings/notesRules";
import { calendarEvents, callRecordings } from "@/lib/meetings/schema";
import { plainMeetingSummary } from "@/lib/crm/callHistory";
import { appendCrmEvent } from "@/lib/crm/events";
import {
  MEETING_ANSWER_DEFINITIONS,
  answerMovesStage,
  plannedAnswerTasks,
  MEETING_ANSWER_NOTES_MAX,
  MEETING_ANSWER_TASKS_MAX,
  type MeetingAnswer,
  type MeetingAnswerContext,
  type MeetingAnswerRequest,
} from "@/lib/crm/meetingAnswerRules";
import { closeCrmRecord } from "@/lib/crm/operations";
import { findNextStage, findStageByKey, moveRecordToStageAsPerson, pipelinePositionOf, type StageByKey } from "@/lib/crm/personStageMove";
import { lockCrmRecord } from "@/lib/crm/records";
import { CrmConflictError, CrmNotFoundError, withCrmTransaction } from "@/lib/crm/repository";
import { crmMeetings, crmRecordTasks, crmRecords } from "@/lib/crm/schema";
import { createRecordTask } from "@/lib/crm/tasks";
import { inOrg } from "@/lib/tenancy/scope";

export type MeetingAnswerResult = {
  meetingId: string;
  answer: MeetingAnswer;
  /** "Onboarding → App installed", when the lead moved. */
  movedTo: string | null;
  /** Why the stage was left as it is, when it was. */
  stageNote: string | null;
  closed: boolean;
  tasksCreated: string[];
  taskErrors: string[];
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function answerMeeting(input: {
  recordId: string;
  request: MeetingAnswerRequest;
  actorName: string;
  now?: Date;
}): Promise<MeetingAnswerResult> {
  const now = input.now ?? new Date();
  const { request } = input;
  const definition = MEETING_ANSWER_DEFINITIONS[request.answer];

  // 1. The meeting keeps the answer.
  const record = await withCrmTransaction(async (tx) => {
    const locked = await lockCrmRecord(tx, input.recordId);
    const [meeting] = await tx
      .select()
      .from(crmMeetings)
      .where(and(inOrg(crmMeetings), eq(crmMeetings.id, request.meetingId), eq(crmMeetings.crmRecordId, locked.id)))
      .limit(1)
      .for("update");
    if (!meeting) throw new CrmNotFoundError("Meeting", request.meetingId);
    if (meeting.status !== "booked") throw new CrmConflictError("This meeting was cancelled");
    if (meeting.outcome || meeting.answer) throw new CrmConflictError("Someone already said what happened in this meeting");
    if (meeting.startAt.getTime() > now.getTime()) throw new CrmConflictError("This meeting has not started yet");
    if (locked.workflowState === "closed") throw new CrmConflictError("This lead is closed");

    const common = { answer: request.answer, answerNotes: request.notes, outcomeBy: input.actorName, updatedAt: now };
    await tx
      .update(crmMeetings)
      .set(
        definition.meeting === "rescheduled"
          ? { ...common, status: "cancelled" as const, cancelledAt: now }
          : { ...common, outcome: definition.meeting, outcomeAt: now, outcomeSource: "person" as const },
      )
      .where(and(inOrg(crmMeetings), eq(crmMeetings.id, meeting.id)));
    await appendCrmEvent(tx, {
      personId: locked.personId,
      crmRecordId: locked.id,
      pipelineId: locked.pipelineId,
      eventType: "meeting.answered",
      actorType: "authenticated_operator",
      actorRef: input.actorName,
      toData: { answer: request.answer, label: definition.label },
      meta: {
        meetingId: meeting.id,
        meetingStartAt: meeting.startAt.toISOString(),
        notes: request.notes,
        closeReason: request.closeReason,
        followUpAt: request.followUpAt?.toISOString() ?? null,
      },
    });
    return locked;
  });

  const result: MeetingAnswerResult = {
    meetingId: request.meetingId,
    answer: request.answer,
    movedTo: null,
    stageNote: null,
    closed: false,
    tasksCreated: [],
    taskErrors: [],
  };
  const note = `After the meeting: ${definition.label}${request.notes ? ` — ${request.notes.slice(0, 500)}` : ""}`;

  // 2. The lead.
  if (definition.closes) {
    try {
      await closeCrmRecord({ recordId: record.id, reason: request.closeReason ?? definition.label, outcome: "lost", actorRef: input.actorName });
      result.closed = true;
    } catch (error) {
      result.stageNote = `The lead was not closed: ${errorMessage(error)}`;
    }
    return result;
  }
  if (definition.stageKey || request.answer === "next_step") {
    const target: StageByKey | null = request.answer === "next_step"
      ? await findNextStage(record)
      : await findStageByKey(definition.stageKey!, record.pipelineId);
    if (!target) {
      result.stageNote = request.answer === "next_step"
        ? "There is no next stage after this one, so the stage was left as it is"
        : "Your pipelines have no stage for this, so the stage was left as it is";
    } else if (target.id === record.subcategoryId) {
      result.stageNote = `Already at ${target.name}`;
    } else {
      const allowed = answerMovesStage(
        request.answer,
        { pipelinePosition: await pipelinePositionOf(record.pipelineId), categoryKey: record.categoryKey },
        { pipelinePosition: target.pipelinePosition, categoryKey: target.categoryKey },
      );
      if (!allowed) {
        result.stageNote = "The lead is already further along, so it kept its stage";
      } else {
        try {
          await moveRecordToStageAsPerson(record.id, target, { note, actorRef: input.actorName, via: "meeting_answer", interruptReason: "stage_set_from_meeting_answer" });
          result.movedTo = `${target.pipelineName} → ${target.name}`;
        } catch (error) {
          result.stageNote = `The stage was not changed: ${errorMessage(error)}`;
        }
      }
    }
  }

  // 3. The tasks (not one the lead already has open under the same title).
  const open = new Set(
    (await db.select({ title: crmRecordTasks.title }).from(crmRecordTasks)
      .where(and(inOrg(crmRecordTasks), eq(crmRecordTasks.crmRecordId, record.id), eq(crmRecordTasks.status, "open"))))
      .map((row) => row.title.trim().toLowerCase()),
  );
  for (const task of plannedAnswerTasks(request, now)) {
    if (open.has(task.title.trim().toLowerCase())) continue;
    try {
      await createRecordTask(record.id, { title: task.title, dueAt: task.dueAt, notes: null }, { actorRef: input.actorName, actorType: "authenticated_operator" });
      result.tasksCreated.push(task.title);
    } catch (error) {
      result.taskErrors.push(`${task.title}: ${errorMessage(error)}`);
    }
  }
  return result;
}

// --- the form -----------------------------------------------------------------------

async function organizationTimeZone(): Promise<string> {
  try {
    return (await channelRules("general")).timeZone ?? "UTC";
  } catch {
    return "UTC";
  }
}

/**
 * What the answer form shows: the meeting, its recorded call, and the
 * prefill — the AI notes' suggested answer, summary and our next steps when
 * they exist, else Fathom's own summary and our open action items. Nothing
 * here is saved; the person confirms or changes it.
 */
export async function getMeetingAnswerContext(recordId: string, meetingId: string, now: Date = new Date()): Promise<MeetingAnswerContext> {
  const [meeting] = await db
    .select()
    .from(crmMeetings)
    .where(and(inOrg(crmMeetings), eq(crmMeetings.id, meetingId), eq(crmMeetings.crmRecordId, recordId)))
    .limit(1);
  if (!meeting) throw new CrmNotFoundError("Meeting", meetingId);
  const [recording] = await db
    .select()
    .from(callRecordings)
    .where(and(
      inOrg(callRecordings),
      or(
        meeting.recordingId ? eq(callRecordings.id, meeting.recordingId) : undefined,
        eq(callRecordings.crmMeetingId, meeting.id),
        meeting.calendarEventId ? eq(callRecordings.calendarEventId, meeting.calendarEventId) : undefined,
      ),
    ))
    .limit(1);
  const [record] = await db
    .select({ pipelineId: crmRecords.pipelineId, subcategoryId: crmRecords.subcategoryId })
    .from(crmRecords)
    .where(and(inOrg(crmRecords), eq(crmRecords.id, recordId)))
    .limit(1);
  const next = record ? await findNextStage(record) : null;
  const [event] = meeting.calendarEventId
    ? await db.select({ title: calendarEvents.title }).from(calendarEvents)
      .where(and(inOrg(calendarEvents), eq(calendarEvents.id, meeting.calendarEventId))).limit(1)
    : [];

  const prefill: MeetingAnswerContext["prefill"] = { answer: null, answerWhy: null, notes: "", tasks: [] };
  if (recording) {
    const notes = readStoredNotes(recording.aiNotes);
    const timeZone = await organizationTimeZone();
    if (notes) {
      prefill.answer = (notes.suggestedAnswer?.answer as MeetingAnswer | undefined) ?? null;
      prefill.answerWhy = notes.suggestedAnswer?.why || null;
      prefill.notes = notes.summary;
      prefill.tasks = notes.nextSteps
        .filter((step) => step.owner === "us")
        .map((step) => ({ title: step.title, dueAt: stepDueAt(step.dueInDays, timeZone, now).toISOString(), source: "ai" as const }));
    } else {
      prefill.notes = recording.summaryMarkdown?.trim() ? plainMeetingSummary(recording.summaryMarkdown) : "";
      prefill.tasks = taskActionItems(recording.actionItems, await orgInternalDomains())
        .map((item) => ({ title: recordingTaskTitle(item.description), dueAt: stepDueAt(1, timeZone, now).toISOString(), source: "fathom" as const }));
    }
    prefill.notes = prefill.notes.slice(0, MEETING_ANSWER_NOTES_MAX);
    prefill.tasks = prefill.tasks.filter((task) => task.title).slice(0, MEETING_ANSWER_TASKS_MAX);
  }

  // "Moved to the next step" is offered only where there is one.
  if (prefill.answer === "next_step" && !next) {
    prefill.answer = null;
    prefill.answerWhy = null;
  }

  return {
    meeting: {
      id: meeting.id,
      recordId,
      title: event?.title ?? recording?.title ?? null,
      startAt: meeting.startAt.toISOString(),
      endAt: meeting.endAt.toISOString(),
      answered: meeting.status !== "booked" || meeting.outcome !== null || meeting.answer !== null,
      answer: meeting.answer,
      answerNotes: meeting.answerNotes,
    },
    nextStep: next ? { stageName: next.name, pipelineName: next.pipelineName } : null,
    recording: recording
      ? { id: recording.id, title: recording.title, shareUrl: recording.shareUrl ?? recording.url, notesStatus: recording.aiNotesStatus }
      : null,
    prefill,
  };
}
