"use client";

import { useEffect, useRef, useState } from "react";
import {
  RiCheckboxCircleFill,
  RiErrorWarningLine,
  RiLoader4Line,
  RiRefreshLine,
  RiSparklingLine,
  RiTaskLine,
  RiTimeLine,
} from "@remixicon/react";
import * as Badge from "@/components/alignui/badge";
import * as Button from "@/components/alignui/button";
import * as Checkbox from "@/components/alignui/checkbox";
import { cn } from "@/utils/cn";
import {
  dueLabel,
  formatFieldValue,
  notesStateOf,
  openOwnSteps,
  SENTIMENT_LABELS,
  type MeetingLogEntry,
  type MeetingNotes,
  type NotesState,
} from "./meetingLog";
import { applyRecordingNotes, writeRecordingNotes, type ApplyBody } from "./meetingLogApi";

const POLL_MS = 5_000;
/** Five minutes of "Writing notes…" is long enough; past that the person reopens it later. */
const MAX_POLLS = 60;

/**
 * A recorded call's AI notes (docs/crm/meetings-log-plan.md): the summary,
 * what they need and object to, pricing, our promises, decision makers and
 * sentiment; Recommended next steps that become tasks; and Suggestions (stage,
 * deal fields) with Apply. Shared by the meeting panel and the record's
 * Meetings & calls card. While notes are being written it polls every 5 s
 * through `poll`.
 */
export function MeetingNotesView({ recordingId, state, onState, onEntry, onApplied, poll, canApply, applyHint, currentPipelineName }: {
  recordingId: string;
  state: NotesState;
  onState: (next: NotesState) => void;
  /** The entry the server answered an action with, for the caller's list. */
  onEntry?: (entry: MeetingLogEntry) => void;
  /** After an Apply worked: a sentence to show, and the cue to reload the lead. */
  onApplied?: (message: string) => void;
  /** Reads the notes again while they are pending; null keeps what is shown. */
  poll?: () => Promise<NotesState | null>;
  /** Apply needs a lead; without one the buttons are off and `applyHint` says why. */
  canApply: boolean;
  applyHint?: string;
  /** The lead's pipeline, so a stage in another one says so. */
  currentPipelineName?: string | null;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deselected, setDeselected] = useState<ReadonlySet<string>>(() => new Set());
  const [pollingStopped, setPollingStopped] = useState(false);

  const latest = useRef({ state, onState, poll });
  useEffect(() => { latest.current = { state, onState, poll }; });

  const pending = state.status === "pending";
  useEffect(() => {
    if (!pending || !latest.current.poll) return;
    let polls = 0;
    let live = true;
    const timer = setInterval(() => {
      polls += 1;
      if (polls > MAX_POLLS) {
        clearInterval(timer);
        setPollingStopped(true);
        return;
      }
      void latest.current.poll?.().then((next) => {
        if (live && next && next.status) latest.current.onState(next);
      }).catch(() => { /* the next tick tries again */ });
    }, POLL_MS);
    return () => { live = false; clearInterval(timer); };
  }, [pending, recordingId]);

  const take = (entry: MeetingLogEntry) => {
    const next = notesStateOf(entry, recordingId);
    if (next) onState(next);
    onEntry?.(entry);
  };

  const rewrite = async () => {
    setBusy("notes");
    setError(null);
    setPollingStopped(false);
    const before = state;
    onState({ ...state, status: "pending", error: null });
    try {
      take(await writeRecordingNotes(recordingId));
    } catch (e) {
      onState(before);
      setError(e instanceof Error ? e.message : "Notes couldn't be written.");
    } finally {
      setBusy(null);
    }
  };

  const apply = async (key: string, body: ApplyBody, success: string) => {
    setBusy(key);
    setError(null);
    try {
      take(await applyRecordingNotes(recordingId, body));
      onApplied?.(success);
    } catch (e) {
      setError(e instanceof Error ? e.message : "That couldn't be applied.");
    } finally {
      setBusy(null);
    }
  };

  const notes = state.notes;
  const errorLine = error && <p role="alert" className="rounded-lg bg-error-lighter px-3 py-2 text-paragraph-xs text-error-dark ring-1 ring-inset ring-error-light">{error}</p>;

  if (pending) {
    return (
      <div className="space-y-3" aria-busy="true">
        <p role="status" className="flex items-center gap-2 text-paragraph-sm text-text-sub-600">
          <RiLoader4Line className="size-4 animate-spin text-primary-base" aria-hidden="true" />
          {pollingStopped ? "Still writing notes. Check back in a minute." : "Writing notes… they appear here when ready."}
        </p>
        {notes && <div className="pointer-events-none opacity-50"><NotesBody notes={notes} /></div>}
        {errorLine}
      </div>
    );
  }

  if (state.status === "failed" || state.status === "skipped" || !notes) {
    const failed = state.status === "failed";
    const skipped = state.status === "skipped";
    return (
      <div className="space-y-2">
        <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg px-3 py-2 text-paragraph-sm ring-1 ring-inset", failed ? "bg-error-lighter text-error-dark ring-error-light" : "bg-bg-weak-50 text-text-sub-600 ring-stroke-soft-200")}>
          {failed ? <RiErrorWarningLine className="size-4 shrink-0" aria-hidden="true" /> : <RiSparklingLine className="size-4 shrink-0 text-text-soft-400" aria-hidden="true" />}
          <span className="min-w-0 flex-1">
            {failed
              ? `Notes couldn't be written${state.error ? `: ${state.error}` : "."}`
              : skipped
                ? `No notes for this call${state.error ? `: ${state.error}` : " — it was too short, or Fathom had no transcript."}`
                : "No AI notes for this call yet."}
          </span>
          <Button.Root variant="neutral" mode="stroke" size="xxsmall" disabled={busy !== null} onClick={() => void rewrite()}>
            <Button.Icon as={failed ? RiRefreshLine : RiSparklingLine} />{failed ? "Retry" : skipped ? "Write notes anyway" : "Write notes"}
          </Button.Root>
        </div>
        {errorLine}
      </div>
    );
  }

  const ownOpen = openOwnSteps(notes);
  const chosen = ownOpen.filter((step) => !deselected.has(step.id));
  const toggle = (id: string, checked: boolean) => setDeselected((current) => {
    const next = new Set(current);
    if (checked) next.delete(id); else next.add(id);
    return next;
  });
  const stage = notes.suggestedStage;
  const otherPipeline = stage?.pipelineName && currentPipelineName && stage.pipelineName !== currentPipelineName ? stage.pipelineName : null;
  const disabledTitle = canApply ? undefined : applyHint;
  const anySuggestion = Boolean(stage) || notes.suggestedFields.length > 0;

  return (
    <div className="space-y-4">
      <NotesBody notes={notes} />

      {notes.nextSteps.length > 0 && (
        <section aria-label="Recommended next steps" className="space-y-2">
          <h4 className="text-label-xs text-text-sub-600">Recommended next steps</h4>
          <ul className="space-y-1.5">
            {notes.nextSteps.map((step) => {
              const done = notes.applied.tasks.includes(step.id);
              const theirs = step.owner === "them";
              const due = dueLabel(step.dueInDays);
              const inputId = `step-${recordingId}-${step.id}`;
              return (
                <li key={step.id} className="flex items-start gap-2.5">
                  <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center">
                    {done
                      ? <RiCheckboxCircleFill className="size-4 text-success-base" aria-label="Task created" />
                      : theirs
                        ? <RiTimeLine className="size-4 text-text-soft-400" aria-label="Waiting on them" />
                        : <Checkbox.Root id={inputId} checked={!deselected.has(step.id)} disabled={!canApply || busy !== null} onCheckedChange={(value) => toggle(step.id, value === true)} />}
                  </span>
                  <label htmlFor={!done && !theirs ? inputId : undefined} className="min-w-0 flex-1">
                    <span className={cn("block text-paragraph-sm", done ? "text-text-soft-400" : "text-text-strong-950")}>{step.title}</span>
                    <span className="block text-paragraph-xs text-text-sub-600">
                      {[done ? "Task created" : theirs ? "Waiting on them" : due, step.why].filter(Boolean).join(" · ")}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          {ownOpen.length > 0 && (
            <Button.Root variant="primary" mode="lighter" size="xxsmall" disabled={!canApply || !chosen.length || busy !== null} title={disabledTitle}
              onClick={() => void apply("tasks", { tasks: chosen.map((step) => step.id) }, chosen.length === 1 ? "Task created" : `${chosen.length} tasks created`)}>
              <Button.Icon as={busy === "tasks" ? RiLoader4Line : RiTaskLine} className={busy === "tasks" ? "animate-spin" : undefined} />
              {chosen.length > 1 ? `Create ${chosen.length} tasks` : "Create task"}
            </Button.Root>
          )}
        </section>
      )}

      {anySuggestion && (
        <section aria-label="Suggestions" className="space-y-2">
          <h4 className="text-label-xs text-text-sub-600">Suggestions</h4>
          <ul className="divide-y divide-stroke-soft-200 rounded-lg ring-1 ring-inset ring-stroke-soft-200">
            {stage && (
              <SuggestionRow
                text={<>Move to <strong className="font-medium text-text-strong-950">{stage.name}</strong>{otherPipeline && <> in {otherPipeline}</>}</>}
                why={stage.why}
                applied={notes.applied.stage}
                busy={busy === "stage"}
                disabled={!canApply || busy !== null}
                title={disabledTitle}
                onApply={() => void apply("stage", { stage: true }, `Moved to ${stage.name}`)}
              />
            )}
            {notes.suggestedFields.map((field) => (
              <SuggestionRow
                key={field.key}
                text={<>{field.name}: <strong className="font-medium text-text-strong-950">{formatFieldValue(field.value)}</strong></>}
                why={field.why}
                applied={notes.applied.fields.includes(field.key)}
                busy={busy === `field:${field.key}`}
                disabled={!canApply || busy !== null}
                title={disabledTitle}
                onApply={() => void apply(`field:${field.key}`, { fields: [field.key] }, `${field.name} set`)}
              />
            ))}
          </ul>
        </section>
      )}

      {!canApply && applyHint && (notes.nextSteps.length > 0 || anySuggestion) && <p className="text-paragraph-xs text-text-soft-400">{applyHint}</p>}
      {errorLine}

      <div className="flex justify-end">
        <Button.Root variant="neutral" mode="ghost" size="xxsmall" disabled={busy !== null} onClick={() => void rewrite()} title="Write the notes again from the recording">
          <Button.Icon as={RiRefreshLine} />Rewrite notes
        </Button.Root>
      </div>
    </div>
  );
}

function SuggestionRow({ text, why, applied, busy, disabled, title, onApply }: {
  text: React.ReactNode;
  why: string;
  applied: boolean;
  busy: boolean;
  disabled: boolean;
  title?: string;
  onApply: () => void;
}) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2">
      <p className="min-w-0 flex-1 text-paragraph-sm text-text-sub-600">
        {text}
        {why && <span className="text-paragraph-xs text-text-soft-400"> · {why}</span>}
      </p>
      {applied ? (
        <span className="inline-flex shrink-0 items-center gap-1 text-label-xs text-success-base"><RiCheckboxCircleFill className="size-4" aria-hidden="true" />Applied</span>
      ) : (
        <Button.Root variant="neutral" mode="stroke" size="xxsmall" disabled={disabled} title={title} onClick={onApply}>
          {busy && <Button.Icon as={RiLoader4Line} className="animate-spin" />}Apply
        </Button.Root>
      )}
    </li>
  );
}

/** The read-only part: summary, sentiment and the compact sections. */
function NotesBody({ notes }: { notes: MeetingNotes }) {
  const sections: Array<{ title: string; items: string[] }> = [
    { title: "What they need", items: notes.needs },
    { title: "Objections", items: notes.objections },
    { title: "Pricing", items: notes.pricing ? [notes.pricing] : [] },
    { title: "We promised", items: notes.promises },
    { title: "Decision makers", items: notes.decisionMakers },
  ].filter((section) => section.items.length > 0);
  const sentimentColor = notes.sentiment === "positive" ? "green" : notes.sentiment === "negative" ? "red" : "gray";
  return (
    <div className="space-y-3">
      {(notes.summary || notes.sentiment) && (
        <div className="space-y-1.5">
          {notes.sentiment && <Badge.Root variant="lighter" size="medium" color={sentimentColor}><Badge.Dot />{SENTIMENT_LABELS[notes.sentiment]}</Badge.Root>}
          {notes.summary && <p className="text-paragraph-sm leading-6 text-text-strong-950">{notes.summary}</p>}
        </div>
      )}
      {sections.length > 0 && (
        <dl className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          {sections.map((section) => (
            <div key={section.title} className="min-w-0">
              <dt className="text-label-xs text-text-sub-600">{section.title}</dt>
              <dd className="mt-0.5">
                {section.items.length === 1
                  ? <p className="text-paragraph-sm text-text-strong-950">{section.items[0]}</p>
                  : <ul className="list-disc space-y-0.5 pl-4 text-paragraph-sm text-text-strong-950">{section.items.map((item, index) => <li key={index}>{item}</li>)}</ul>}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
