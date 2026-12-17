/**
 * What a person has to do about a record in the Action required queue, in the
 * groups the queue filters by. Each row still names its exact action
 * ("Follow-up review", "Due follow-up", …); the filter used to list all nine
 * of those, several of which never occur or repeat another filter.
 *
 * Client-safe: the SQL that assigns a record its group is the `.server`
 * sibling, so a client component can import the labels.
 */
export const CRM_ACTION_GROUPS = ["reply", "follow_up", "classification", "task", "stuck", "next_step", "meeting_outcome", "whatsapp_group", "referral", "problem"] as const;

/**
 * Days with nothing planned and nothing happening (no message either way, no
 * call, no stage change) before an open record returns to Action required as
 * "Needs a next step" (crmNoReplyNeedsNextStepSql). Each stage sets its own
 * (crm_subcategories.quiet_after_days, Settings → the stage's hand-off and
 * tasks); this is the default a stage starts with.
 */
export const NO_REPLY_NEXT_STEP_DAYS = 3;

/** Stages that start with the rule off (a template default only; nothing is exempt from the rule itself). */
export const QUIET_RULE_OFF_STAGE_KEYS: readonly string[] = ["out_of_office", "do_not_contact", "not_a_fit", "left_company"];

export type CrmActionGroup = typeof CRM_ACTION_GROUPS[number];

export const CRM_ACTION_GROUP_LABELS: Readonly<Record<CrmActionGroup, string>> = {
  reply: "Immediate reply",
  follow_up: "Follow-up due",
  classification: "Confirm classification",
  task: "Task due",
  stuck: "Stuck in stage",
  next_step: "Needs a next step",
  meeting_outcome: "What happened in the meeting?",
  whatsapp_group: "Create WhatsApp group",
  referral: "Referral to review",
  problem: "Error or failed",
};

export function isCrmActionGroup(value: string): value is CrmActionGroup {
  return (CRM_ACTION_GROUPS as readonly string[]).includes(value);
}

/** "12 Dec": day and short month, whatever the viewer's locale. */
function shortDate(d: Date): string {
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

/**
 * Why a record is in the queue as "Needs a next step" (crmNoReplyNeedsNextStepSql),
 * in plain words, first match wins: an out-of-office notice; its follow-ups ran out with no reply; they
 * wrote last and nobody answered; we wrote last with nothing following; else
 * the days of silence in the stage.
 */
export function nextStepWhyLabel(input: {
  now: Date;
  stageName: string;
  lastInboundAt: Date | null;
  lastOutboundAt: Date | null;
  /** The newest sequence run, when there is one. */
  run: { status: string; followUpsSent: number; followUpsLastSentAt: Date | null } | null;
  stageEnteredAt: Date | null;
  /** The newest reply is an out-of-office notice (an auto-reply, not a reply to answer). */
  outOfOffice?: boolean;
  /** The return day that reply named, when it named one. */
  namedDateAt?: Date | null;
}): string {
  const { lastInboundAt: inbound, lastOutboundAt: outbound, run } = input;
  if (input.outOfOffice) {
    if (input.namedDateAt) return `Out of office · back on ${shortDate(input.namedDateAt)}`;
    if (inbound) return `Out of office since ${shortDate(inbound)}`;
  }
  const theyWroteLast = Boolean(inbound && (!outbound || inbound > outbound));
  if (!theyWroteLast && run?.status === "completed" && run.followUpsSent > 0) {
    const last = run.followUpsLastSentAt ?? outbound;
    return `All ${run.followUpsSent} follow-ups sent${last ? ` · last on ${shortDate(last)}` : ""} · no reply`;
  }
  if (theyWroteLast && inbound) return `They replied on ${shortDate(inbound)} · nobody answered`;
  if (outbound) return `No follow-ups for this stage · we wrote on ${shortDate(outbound)}`;
  const since = [inbound, outbound, input.stageEnteredAt].filter((d): d is Date => Boolean(d)).sort((a, b) => b.getTime() - a.getTime())[0];
  const days = since ? Math.max(1, Math.floor((input.now.getTime() - since.getTime()) / 86_400_000)) : 0;
  return `Nothing for ${days} days in ${input.stageName}`;
}
