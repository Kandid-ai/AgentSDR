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
 * Days after OUR last message with no reply, no call and nothing scheduled
 * before an open record of an AI-run pipeline returns to Action required as
 * "Needs a next step" (crmNoReplyNeedsNextStepSql). Each stage sets its own
 * (crm_subcategories.quiet_after_days, Settings → the stage's hand-off and
 * tasks); this is the default a stage starts with.
 */
export const NO_REPLY_NEXT_STEP_DAYS = 3;

/** Stages that start with the rule off: nobody needs chasing there. */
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
