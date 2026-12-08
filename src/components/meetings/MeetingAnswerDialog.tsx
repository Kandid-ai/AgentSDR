"use client";

import { useEffect, useRef, useState } from "react";
import { RiAddLine, RiCheckLine, RiLoader4Line, RiPlayCircleLine, RiQuestionAnswerLine, RiSparklingLine } from "@remixicon/react";
import * as Modal from "@/components/alignui/modal";
import { formatMeetingRange } from "@/components/crm/ActionRowTools";
import { fieldClass, primaryButtonClass, secondaryButtonClass } from "@/components/crm/CrmLayout";
import { safeUrl } from "@/components/meetings/meetingView";
import { CRM_CLOSE_REASONS } from "@/lib/crm/closeReasons";
import { toDateInputValue } from "@/lib/crm/followUpDate";
import {
  MEETING_ANSWER_CLOSE_REASON_MAX,
  MEETING_ANSWER_DEFINITIONS,
  MEETING_ANSWER_NOTES_MAX,
  MEETING_ANSWER_TASK_TITLE_MAX,
  MEETING_ANSWER_TASKS_MAX,
  MEETING_ANSWERS,
  meetingAnswerLabel,
  NOT_NOW_FOLLOW_UP_DAYS,
  type MeetingAnswer,
  type MeetingAnswerContext,
} from "@/lib/crm/meetingAnswerRules";
import type { MeetingAnswerResult } from "@/lib/crm/meetingAnswer";
import { cn } from "@/utils/cn";
import { fetchMeetingAnswerContext, postMeetingAnswer } from "./meetingLogApi";

const POLL_EVERY_MS = 5_000;
const POLL_FOR_MS = 120_000;
/** A date input holds a day; a step or follow-up due on it is due at 10:00 local time. */
const DUE_HOUR = 10;

type Step = { key: number; title: string; date: string; checked: boolean };

/** One line for what an answer did: "Moved to Onboarding → App installed · 2 tasks added". */
export function meetingAnswerSummary(result: MeetingAnswerResult): string {
  const parts: string[] = [];
  if (result.closed) parts.push("Closed as lost");
  else if (result.movedTo) parts.push(`Moved to ${result.movedTo}`);
  else if (result.stageNote) parts.push(result.stageNote);
  else parts.push(`Saved: ${meetingAnswerLabel(result.answer) ?? "answered"}`);
  const added = result.tasksCreated.length;
  if (added) parts.push(`${added} ${added === 1 ? "task" : "tasks"} added`);
  const failed = result.taskErrors.length;
  if (failed) parts.push(`${failed} ${failed === 1 ? "task" : "tasks"} could not be added`);
  return parts.join(" · ");
}

function dayFromNow(days: number): string {
  const at = new Date();
  at.setDate(at.getDate() + days);
  return toDateInputValue(at);
}

/** "YYYY-MM-DD" → that day at 10:00 in the browser's time zone, as an ISO string; null when not a day. */
function dueIso(day: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return null;
  const at = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), DUE_HOUR, 0, 0, 0);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

function stepsFromPrefill(prefill: MeetingAnswerContext["prefill"], nextKey: () => number): Step[] {
  return prefill.tasks.slice(0, MEETING_ANSWER_TASKS_MAX).map((task) => {
    const due = new Date(task.dueAt);
    return { key: nextKey(), title: task.title, date: Number.isNaN(due.getTime()) ? dayFromNow(1) : toDateInputValue(due), checked: true };
  });
}

/**
 * "What happened in the meeting?": the answer that moves the lead, closes it
 * and adds tasks (docs/crm/meeting-answers-plan.md). A Fathom recording only
 * prefills the form. The caller refreshes in `onAnswered`.
 */
export function MeetingAnswerDialog({ recordId, meetingId, leadName, open, onClose, onAnswered }: {
  recordId: string;
  meetingId: string;
  leadName?: string | null;
  open: boolean;
  onClose: () => void;
  onAnswered: (result: MeetingAnswerResult) => void;
}) {
  return (
    // Portaled, but React still bubbles clicks into a table row: swallow them.
    <div className="contents" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
      <Modal.Root open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
        <Modal.Content size="max-w-xl">
          <AnswerForm recordId={recordId} meetingId={meetingId} leadName={leadName ?? null} onClose={onClose} onAnswered={onAnswered} />
        </Modal.Content>
      </Modal.Root>
    </div>
  );
}

function AnswerForm({ recordId, meetingId, leadName, onClose, onAnswered }: {
  recordId: string;
  meetingId: string;
  leadName: string | null;
  onClose: () => void;
  onAnswered: (result: MeetingAnswerResult) => void;
}) {
  const [context, setContext] = useState<MeetingAnswerContext | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [answer, setAnswer] = useState<MeetingAnswer | null>(null);
  const [why, setWhy] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [steps, setSteps] = useState<Step[]>([]);
  const [followUp, setFollowUp] = useState(() => dayFromNow(NOT_NOW_FOLLOW_UP_DAYS));
  const [closeReason, setCloseReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const touched = useRef({ answer: false, notes: false, steps: false });
  const keyCounter = useRef(0);
  const nextKey = () => (keyCounter.current += 1);

  const applyPrefill = (next: MeetingAnswerContext) => {
    const { prefill } = next;
    if (!touched.current.answer && prefill.answer) { setAnswer(prefill.answer); setWhy(prefill.answerWhy); }
    if (!touched.current.notes) setNotes(prefill.notes.slice(0, MEETING_ANSWER_NOTES_MAX));
    if (!touched.current.steps) setSteps(stepsFromPrefill(prefill, nextKey));
  };

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const startedAt = Date.now();
    let first = true;
    const load = async () => {
      try {
        const next = await fetchMeetingAnswerContext(recordId, meetingId, controller.signal);
        if (controller.signal.aborted) return;
        setContext(next);
        setLoadError(null);
        applyPrefill(next);
        first = false;
        if (next.recording?.notesStatus === "pending" && Date.now() - startedAt < POLL_FOR_MS) timer = setTimeout(() => void load(), POLL_EVERY_MS);
      } catch (e) {
        if (controller.signal.aborted) return;
        // A failed refresh keeps what is on screen; only the first read is an error.
        if (first) setLoadError(e instanceof Error ? e.message : "Could not load the meeting.");
      }
    };
    void load();
    return () => { controller.abort(); if (timer) clearTimeout(timer); };
    // The form starts over only for another meeting; applyPrefill reads refs and setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recordId, meetingId]);

  const definition = answer ? MEETING_ANSWER_DEFINITIONS[answer] : null;
  const meeting = context?.meeting ?? null;
  const recording = context?.recording ?? null;
  const recordingUrl = safeUrl(recording?.shareUrl);
  const writing = recording?.notesStatus === "pending";

  const pick = (next: MeetingAnswer) => { touched.current.answer = true; setAnswer(next); setWhy(next === context?.prefill.answer ? context.prefill.answerWhy : null); setFailure(null); };
  const editStep = (key: number, patch: Partial<Step>) => { touched.current.steps = true; setSteps((list) => list.map((step) => (step.key === key ? { ...step, ...patch } : step))); };
  const addStep = () => { touched.current.steps = true; setSteps((list) => (list.length >= MEETING_ANSWER_TASKS_MAX ? list : [...list, { key: nextKey(), title: "", date: dayFromNow(1), checked: true }])); };

  const sent = steps.filter((step) => step.checked && step.title.trim());
  const reasonOk = !definition?.closes || (closeReason.trim().length > 0 && closeReason.trim().length <= MEETING_ANSWER_CLOSE_REASON_MAX);
  const followUpOk = !definition?.needsFollowUpDate || dueIso(followUp) !== null;
  const stepsOk = Boolean(definition?.closes) || sent.every((step) => dueIso(step.date) !== null);
  const canSave = Boolean(answer) && reasonOk && followUpOk && stepsOk && !saving;

  const save = async () => {
    if (!answer || !definition || !canSave) return;
    setSaving(true);
    setFailure(null);
    try {
      const result = await postMeetingAnswer(recordId, {
        meetingId,
        answer,
        notes: notes.trim() || null,
        tasks: definition.closes ? [] : sent.map((step) => ({ title: step.title.trim(), dueAt: dueIso(step.date) as string })),
        followUpAt: definition.needsFollowUpDate ? dueIso(followUp) : null,
        closeReason: definition.closes ? closeReason.trim() : null,
      });
      setDone(meetingAnswerSummary(result));
      onAnswered(result);
    } catch (e) {
      setFailure(e instanceof Error ? e.message : "Could not save the answer.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Modal.Header icon={RiQuestionAnswerLine}>
        <Modal.Title>What happened in the meeting?</Modal.Title>
        <Modal.Description className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-paragraph-xs">
          {meeting ? (
            <>
              <span className="min-w-0 truncate text-text-strong-950">{meeting.title || (leadName ? `Meeting with ${leadName}` : "Meeting")}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{formatMeetingRange(meeting.startAt, meeting.endAt)}</span>
            </>
          ) : leadName ? <span>{leadName}</span> : <span>Loading…</span>}
          {recordingUrl && (
            <a href={recordingUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-label-xs text-primary-base underline-offset-2 hover:underline">
              <RiPlayCircleLine className="size-3.5" aria-hidden="true" />Recording
            </a>
          )}
        </Modal.Description>
      </Modal.Header>

      <Modal.Body className="space-y-4">
        {loadError ? (
          <p role="alert" className="rounded-lg bg-error-lighter px-3 py-2 text-paragraph-xs text-error-dark ring-1 ring-inset ring-error-light">{loadError}</p>
        ) : !context ? (
          <div aria-busy="true" className="space-y-2"><div className="h-10 animate-pulse rounded-lg bg-bg-weak-50" /><div className="h-10 animate-pulse rounded-lg bg-bg-weak-50" /><div className="h-10 animate-pulse rounded-lg bg-bg-weak-50" /></div>
        ) : done ? (
          <p role="status" className="flex items-start gap-2 rounded-lg bg-success-lighter px-3 py-2 text-paragraph-sm text-success-dark ring-1 ring-inset ring-success-light">
            <RiCheckLine className="mt-0.5 size-4 shrink-0" aria-hidden="true" /><span className="min-w-0">{done}</span>
          </p>
        ) : context.meeting.answered ? (
          <div className="space-y-1.5">
            <p className="text-paragraph-sm text-text-sub-600">This meeting already has an answer.</p>
            <p className="text-label-sm text-text-strong-950">{meetingAnswerLabel(context.meeting.answer) ?? "Answered before these choices existed"}</p>
            {context.meeting.answerNotes && <p className="whitespace-pre-wrap break-words text-paragraph-sm text-text-sub-600">{context.meeting.answerNotes}</p>}
          </div>
        ) : (
          <>
            {writing && (
              <p role="status" className="flex items-center gap-1.5 text-paragraph-xs text-text-sub-600">
                <RiLoader4Line className="size-3.5 animate-spin" aria-hidden="true" />AI notes are being written…
              </p>
            )}

            <fieldset className="space-y-1.5">
              <legend className="text-label-xs text-text-sub-600">What happened?</legend>
              <div role="radiogroup" aria-label="What happened?" className="space-y-1.5">
                {MEETING_ANSWERS.filter((key) => key !== "next_step" || context.nextStep).map((key) => {
                  const item = MEETING_ANSWER_DEFINITIONS[key];
                  const hint = key === "next_step" && context.nextStep ? `${context.nextStep.pipelineName} → ${context.nextStep.stageName}, with its task` : item.hint;
                  const selected = answer === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={saving}
                      onClick={() => pick(key)}
                      className={cn("flex w-full items-start gap-2.5 rounded-lg px-3 py-2 text-left ring-1 ring-inset transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stroke-strong-950 disabled:opacity-60", selected ? "bg-bg-soft-200 ring-stroke-sub-300" : "bg-bg-white-0 ring-stroke-soft-200 hover:bg-bg-weak-50")}
                    >
                      <span aria-hidden="true" className={cn("mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full ring-1 ring-inset", selected ? "bg-primary-base ring-primary-base" : "ring-stroke-sub-300")}>{selected && <span className="size-1.5 rounded-full bg-static-white" />}</span>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="text-label-sm text-text-strong-950">{item.label}</span>
                          {selected && why && <span title={why} className="inline-flex items-center gap-1 rounded-md bg-primary-alpha-10 px-1.5 py-0.5 text-label-xs text-primary-base"><RiSparklingLine className="size-3" aria-hidden="true" />Suggested from the recording</span>}
                        </span>
                        <span className="block text-paragraph-xs text-text-sub-600">{hint}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
              {why && answer === context.prefill.answer && <p className="text-paragraph-xs text-text-soft-400">{why}</p>}
            </fieldset>

            {definition?.closes && (
              <div>
                <label htmlFor="answer-close-reason" className="text-label-xs text-text-sub-600">Why are they not interested?</label>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {CRM_CLOSE_REASONS.lost.map((chip) => (
                    <button key={chip} type="button" disabled={saving} onClick={() => setCloseReason(chip)} className={cn("rounded-full px-2.5 py-1 text-label-xs ring-1 ring-inset transition disabled:opacity-60", closeReason === chip ? "bg-bg-soft-200 text-text-strong-950 ring-stroke-sub-300" : "bg-bg-weak-50 text-text-sub-600 ring-stroke-soft-200 hover:bg-bg-soft-200 hover:text-text-strong-950")}>{chip}</button>
                  ))}
                </div>
                <input id="answer-close-reason" value={closeReason} maxLength={MEETING_ANSWER_CLOSE_REASON_MAX} disabled={saving} onChange={(event) => setCloseReason(event.target.value)} placeholder="Or write your own" className={cn(fieldClass, "mt-2")} />
              </div>
            )}

            {definition?.needsFollowUpDate && (
              <div>
                <label htmlFor="answer-follow-up" className="text-label-xs text-text-sub-600">Follow up on</label>
                <input id="answer-follow-up" type="date" value={followUp} min={toDateInputValue(new Date())} disabled={saving} onChange={(event) => setFollowUp(event.target.value)} className={cn(fieldClass, "mt-1.5 sm:w-48")} />
              </div>
            )}

            {definition?.task && (
              <p className="rounded-lg bg-bg-weak-50 px-3 py-2 text-paragraph-xs text-text-sub-600 ring-1 ring-inset ring-stroke-soft-200">Also adds the task: <span className="text-label-xs text-text-strong-950">{definition.task.title}</span></p>
            )}

            <div>
              <label htmlFor="answer-notes" className="text-label-xs text-text-sub-600">Notes</label>
              <textarea id="answer-notes" rows={4} value={notes} maxLength={MEETING_ANSWER_NOTES_MAX} disabled={saving} onChange={(event) => { touched.current.notes = true; setNotes(event.target.value); }} placeholder="What was said or agreed" className={cn(fieldClass, "mt-1.5 resize-y")} />
            </div>

            {!definition?.closes && (
              <div>
                <span className="text-label-xs text-text-sub-600">Next steps</span>
                <ul className="mt-1.5 space-y-1.5">
                  {steps.map((step) => (
                    <li key={step.key} className="flex items-center gap-2">
                      <input type="checkbox" checked={step.checked} disabled={saving} onChange={(event) => editStep(step.key, { checked: event.target.checked })} aria-label={`Include "${step.title || "this step"}"`} className="size-4 shrink-0 rounded" />
                      <input value={step.title} maxLength={MEETING_ANSWER_TASK_TITLE_MAX} disabled={saving} onChange={(event) => editStep(step.key, { title: event.target.value })} placeholder="What to do" aria-label="Next step" className={cn(fieldClass, "min-w-0 flex-1 py-1.5", !step.checked && "opacity-60")} />
                      <input type="date" value={step.date} disabled={saving} onChange={(event) => editStep(step.key, { date: event.target.value })} aria-label="Due date" className={cn(fieldClass, "w-36 shrink-0 py-1.5", !step.checked && "opacity-60")} />
                    </li>
                  ))}
                </ul>
                <button type="button" disabled={saving || steps.length >= MEETING_ANSWER_TASKS_MAX} onClick={addStep} className="mt-2 inline-flex items-center gap-1 text-label-xs text-primary-base underline-offset-2 hover:underline disabled:pointer-events-none disabled:text-text-disabled-300">
                  <RiAddLine className="size-3.5" aria-hidden="true" />Add a step
                </button>
              </div>
            )}

            {failure && <p role="alert" className="rounded-lg bg-error-lighter px-3 py-2 text-paragraph-xs text-error-dark ring-1 ring-inset ring-error-light">{failure}</p>}
          </>
        )}
      </Modal.Body>

      <Modal.Footer>
        {context && !context.meeting.answered && !done ? (
          <>
            <button type="button" className={secondaryButtonClass} disabled={saving} onClick={onClose}>Cancel</button>
            <button type="button" className={primaryButtonClass} disabled={!canSave} onClick={() => void save()}>
              {saving ? <RiLoader4Line className="size-4 animate-spin" aria-hidden="true" /> : <RiCheckLine className="size-4" aria-hidden="true" />}{saving ? "Saving…" : "Save"}
            </button>
          </>
        ) : (
          <button type="button" className={secondaryButtonClass} onClick={onClose}>{done ? "Done" : "Close"}</button>
        )}
      </Modal.Footer>
    </>
  );
}
