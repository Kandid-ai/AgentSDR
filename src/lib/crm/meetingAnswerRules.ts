/**
 * "What happened in the meeting?" — the answer a person gives once a meeting
 * is over (docs/crm/meeting-answers-plan.md). Nothing about a finished meeting
 * is assumed any more: a Fathom recording only prefills this answer. Until a
 * person answers, the meeting waits in Meetings → Needs an answer and in
 * Action required, and the lead keeps its stage.
 *
 * Client-safe and import-free: the answer form, the API route and the
 * server's answerMeeting (meetingAnswer.ts) share it.
 */

export const MEETING_ANSWERS = [
  "next_step",
  "no_show",
  "rescheduled",
  "not_interested",
  "not_now",
  "undecided",
  "will_install",
  "app_installed",
] as const;
export type MeetingAnswer = (typeof MEETING_ANSWERS)[number];

export type MeetingAnswerDefinition = {
  label: string;
  /** One line under the choice: where the lead goes. */
  hint: string;
  /**
   * What the meeting itself becomes: it took place (`showed`), they did not
   * come (`no_show`), or it moved to another time (`rescheduled`: the meeting
   * is closed as cancelled and the new time arrives as a new booking).
   */
  meeting: "showed" | "no_show" | "rescheduled";
  /** The stage (crm_subcategories.key) the lead moves to; null = closed (`closes`) or the next stage (next_step). */
  stageKey: string | null;
  /**
   * Whether the answer may take a lead back to an earlier pipeline (an
   * Onboarding lead who says "not right now" returns to Pre-demo). A no-show
   * or reschedule of a lead already further along keeps its stage.
   */
  movesBack: boolean;
  /** The task the answer always adds (besides the person's own next steps). */
  task: { title: string; dueInDays: number } | null;
  /** Closes the record as lost: a reason is required. */
  closes: boolean;
  /** Needs a follow-up date (a task "Follow up" on that day). */
  needsFollowUpDate: boolean;
};

export const MEETING_ANSWER_DEFINITIONS: Record<MeetingAnswer, MeetingAnswerDefinition> = {
  // A later call with a lead already past Pre-demo (an onboarding call): the
  // step they were on is done. The stage is the next one up in the lead's own
  // pipeline (findNextStage); its own tasks come with it. Offered only when
  // there is one (MeetingAnswerContext.nextStep).
  next_step: {
    label: "Moved to the next step",
    hint: "The next stage in their pipeline, with its task",
    meeting: "showed",
    stageKey: null,
    movesBack: false,
    task: null,
    closes: false,
    needsFollowUpDate: false,
  },
  no_show: {
    label: "No-show",
    hint: "Pre-demo → Meeting No Show, with a task to reschedule",
    meeting: "no_show",
    stageKey: "meeting_no_show",
    movesBack: false,
    task: { title: "Reschedule the meeting", dueInDays: 0 },
    closes: false,
    needsFollowUpDate: false,
  },
  rescheduled: {
    label: "Rescheduled",
    hint: "Stays at Meeting Booked; the new time comes in as a new booking",
    meeting: "rescheduled",
    stageKey: "meeting_booked",
    movesBack: false,
    task: null,
    closes: false,
    needsFollowUpDate: false,
  },
  not_interested: {
    label: "Not interested",
    hint: "The lead is closed as lost, with a reason",
    meeting: "showed",
    stageKey: null,
    movesBack: false,
    task: null,
    closes: true,
    needsFollowUpDate: false,
  },
  not_now: {
    label: "Not interested right now",
    hint: "Pre-demo → Not Required Right Now, with a follow-up on the date you pick",
    meeting: "showed",
    stageKey: "not_required_right_now",
    movesBack: true,
    task: null,
    closes: false,
    needsFollowUpDate: true,
  },
  undecided: {
    label: "Interested, not decided yet",
    hint: "Onboarding → Meeting done, waiting on the next step",
    meeting: "showed",
    stageKey: "demo_done",
    movesBack: true,
    task: null,
    closes: false,
    needsFollowUpDate: false,
  },
  will_install: {
    label: "Will install / wants a trial",
    hint: "Onboarding → Meeting done, with a task to get the app installed",
    meeting: "showed",
    stageKey: "demo_done",
    movesBack: true,
    task: { title: "Get the app installed", dueInDays: 1 },
    closes: false,
    needsFollowUpDate: false,
  },
  app_installed: {
    label: "App installed",
    hint: "Onboarding → App installed",
    meeting: "showed",
    stageKey: "app_installed",
    movesBack: true,
    task: null,
    closes: false,
    needsFollowUpDate: false,
  },
};

export function isMeetingAnswer(value: unknown): value is MeetingAnswer {
  return typeof value === "string" && (MEETING_ANSWERS as readonly string[]).includes(value);
}

/** The follow-up of "Not interested right now", unless the person picks a date. */
export const NOT_NOW_FOLLOW_UP_DAYS = 30;
export const MEETING_ANSWER_NOTES_MAX = 4_000;
export const MEETING_ANSWER_TASKS_MAX = 8;
export const MEETING_ANSWER_TASK_TITLE_MAX = 200;
export const MEETING_ANSWER_CLOSE_REASON_MAX = 500;
export const NOT_NOW_FOLLOW_UP_TITLE = "Follow up";

export type MeetingAnswerTaskInput = { title: string; dueAt: Date };

/** POST /api/crm/records/:id/meeting-outcome, as validated. */
export type MeetingAnswerRequest = {
  meetingId: string;
  answer: MeetingAnswer;
  /** What was said; kept on the meeting and the lead's history. */
  notes: string | null;
  /** The person's own next steps (prefilled from the recording, editable). */
  tasks: MeetingAnswerTaskInput[];
  /** Not interested right now: when to follow up. */
  followUpAt: Date | null;
  /** Not interested: why. */
  closeReason: string | null;
};

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function trimmed(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text ? text : null;
}

function dateOf(value: unknown): Date | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at;
}

/**
 * Validates the body. The older `{ meetingId, outcome: "showed" | "no_show" }`
 * is still accepted: "no_show" is a no-show, "showed" an undecided lead.
 */
export function parseMeetingAnswerRequest(value: unknown): ParseResult<MeetingAnswerRequest> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ok: false, error: "Send a JSON object" };
  const body = value as Record<string, unknown>;
  const allowed = new Set(["meetingId", "answer", "outcome", "notes", "tasks", "followUpAt", "closeReason"]);
  const unknown = Object.keys(body).filter((key) => !allowed.has(key));
  if (unknown.length) return { ok: false, error: `Unknown field${unknown.length > 1 ? "s" : ""}: ${unknown.join(", ")}` };
  if (typeof body.meetingId !== "string" || !UUID.test(body.meetingId)) return { ok: false, error: "meetingId must be a meeting id" };

  let answer: MeetingAnswer;
  if (body.answer !== undefined) {
    if (!isMeetingAnswer(body.answer)) return { ok: false, error: `answer must be one of: ${MEETING_ANSWERS.join(", ")}` };
    answer = body.answer;
  } else if (body.outcome === "showed" || body.outcome === "no_show") {
    answer = body.outcome === "no_show" ? "no_show" : "undecided";
  } else {
    return { ok: false, error: "Say what happened (answer)" };
  }
  const definition = MEETING_ANSWER_DEFINITIONS[answer];

  if (body.notes !== undefined && body.notes !== null && typeof body.notes !== "string") return { ok: false, error: "notes must be text" };
  const notes = trimmed(body.notes);
  if (notes && notes.length > MEETING_ANSWER_NOTES_MAX) return { ok: false, error: `Notes are limited to ${MEETING_ANSWER_NOTES_MAX} characters` };

  const tasks: MeetingAnswerTaskInput[] = [];
  if (body.tasks !== undefined && body.tasks !== null) {
    if (!Array.isArray(body.tasks)) return { ok: false, error: "tasks must be a list" };
    if (body.tasks.length > MEETING_ANSWER_TASKS_MAX) return { ok: false, error: `At most ${MEETING_ANSWER_TASKS_MAX} next steps` };
    for (const item of body.tasks) {
      const task = item && typeof item === "object" ? (item as Record<string, unknown>) : null;
      const title = trimmed(task?.title);
      if (!title) return { ok: false, error: "Every next step needs a title" };
      if (title.length > MEETING_ANSWER_TASK_TITLE_MAX) return { ok: false, error: `A next step is limited to ${MEETING_ANSWER_TASK_TITLE_MAX} characters` };
      const dueAt = dateOf(task?.dueAt);
      if (!dueAt) return { ok: false, error: `"${title}" needs a due date` };
      tasks.push({ title, dueAt });
    }
  }

  const followUpAt = dateOf(body.followUpAt);
  if (body.followUpAt !== undefined && body.followUpAt !== null && !followUpAt) return { ok: false, error: "followUpAt must be a date" };
  if (definition.needsFollowUpDate && !followUpAt) return { ok: false, error: "Pick when to follow up" };

  if (body.closeReason !== undefined && body.closeReason !== null && typeof body.closeReason !== "string") return { ok: false, error: "closeReason must be text" };
  const closeReason = trimmed(body.closeReason);
  if (definition.closes && !closeReason) return { ok: false, error: "Say why they are not interested" };
  if (closeReason && closeReason.length > MEETING_ANSWER_CLOSE_REASON_MAX) return { ok: false, error: `The reason is limited to ${MEETING_ANSWER_CLOSE_REASON_MAX} characters` };

  return {
    ok: true,
    value: {
      meetingId: body.meetingId,
      answer,
      notes,
      tasks: definition.closes ? [] : tasks,
      followUpAt: definition.needsFollowUpDate ? followUpAt : null,
      closeReason: definition.closes ? closeReason : null,
    },
  };
}

/**
 * The tasks an answer creates: its own task (due `dueInDays` from now), the
 * follow-up of "not right now", then the person's next steps — without
 * repeating a title (case-insensitive). None for a closed lead.
 */
export function plannedAnswerTasks(request: Pick<MeetingAnswerRequest, "answer" | "tasks" | "followUpAt">, now: Date): MeetingAnswerTaskInput[] {
  const definition = MEETING_ANSWER_DEFINITIONS[request.answer];
  if (definition.closes) return [];
  const out: MeetingAnswerTaskInput[] = [];
  const seen = new Set<string>();
  const add = (task: MeetingAnswerTaskInput) => {
    const key = task.title.trim().toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(task);
  };
  if (definition.task) add({ title: definition.task.title, dueAt: new Date(now.getTime() + definition.task.dueInDays * 86_400_000) });
  if (definition.needsFollowUpDate && request.followUpAt) add({ title: NOT_NOW_FOLLOW_UP_TITLE, dueAt: request.followUpAt });
  for (const task of request.tasks) add(task);
  return out;
}

/** Where the lead is, for deciding whether an answer may move it. */
export type AnswerStagePosition = { pipelinePosition: number; categoryKey: string | null };

/**
 * Whether the answer moves the lead to `target`: never out of customer;
 * back to an earlier pipeline only for answers that say so (a no-show of a
 * lead already in Onboarding keeps its stage and just gets the task).
 */
export function answerMovesStage(answer: MeetingAnswer, current: AnswerStagePosition, target: AnswerStagePosition): boolean {
  if (current.categoryKey === "customer" && target.categoryKey !== "customer") return false;
  if (target.pipelinePosition < current.pipelinePosition) return MEETING_ANSWER_DEFINITIONS[answer].movesBack;
  return true;
}

/** GET /api/crm/records/:id/meeting-outcome?meetingId= — what the answer form shows and starts from. */
export type MeetingAnswerContext = {
  meeting: {
    id: string;
    recordId: string;
    title: string | null;
    startAt: string;
    endAt: string;
    /** Answered already (or cancelled): the form shows the answer instead. */
    answered: boolean;
    answer: MeetingAnswer | null;
    answerNotes: string | null;
  };
  /**
   * The stage "Moved to the next step" would take the lead to: the next one up
   * in its own pipeline, when that pipeline is not the default (Pre-demo) one.
   * Null = that answer is not offered.
   */
  nextStep: { stageName: string; pipelineName: string } | null;
  /** The recorded call of this meeting (Fathom), when there is one. */
  recording: {
    id: string;
    title: string | null;
    shareUrl: string | null;
    /** The AI notes: null = never written, 'pending' = being written (poll), 'ready', 'failed', 'skipped'. */
    notesStatus: string | null;
  } | null;
  /** What the form starts with; every part editable. */
  prefill: {
    answer: MeetingAnswer | null;
    /** Why the AI suggests it (from the recording). */
    answerWhy: string | null;
    notes: string;
    tasks: Array<{ title: string; dueAt: string; source: "ai" | "fathom" }>;
  };
};

/** How a meeting's answer reads in lists ("No-show", "App installed", …). */
export function meetingAnswerLabel(answer: string | null | undefined): string | null {
  return isMeetingAnswer(answer) ? MEETING_ANSWER_DEFINITIONS[answer].label : null;
}
