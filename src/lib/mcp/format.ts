/**
 * Pure shaping for the MCP tools: turn the CRM's wide rows into the compact,
 * self-explaining JSON an AI assistant reads well. No database, no I/O — the
 * tests run against plain objects.
 *
 * Rules the shapes follow:
 * - ids the assistant needs for a next call sit beside the thing they act on
 *   (`draft.id` + `draft.revision`, `record.contextVersion`);
 * - long text is cut at a stated limit and says so (`…[truncated N chars]`),
 *   never silently;
 * - dates are ISO strings; absent values are null, not missing.
 */

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** Cut `text` to `max` characters, saying how much was dropped. */
export function truncate(text: string | null | undefined, max: number): string | null {
  if (text == null) return null;
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, max).trimEnd()}…[truncated ${trimmed.length - max} chars]`;
}

export function iso(value: Date | string | null | undefined): string | null {
  if (value == null) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

type PersonLike = {
  id?: string;
  fullName?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  title?: string | null;
  phone?: string | null;
  linkedinUrl?: string | null;
  raw?: Record<string, unknown> | null;
};

function rawString(raw: Record<string, unknown> | null | undefined, ...keys: string[]): string | null {
  for (const key of keys) {
    const value = raw?.[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

/** The name a person goes by: full name, else first + last, else the import's name, else the email. */
export function personName(person: PersonLike | null | undefined): string {
  if (!person) return "Unknown person";
  const full = person.fullName?.trim();
  if (full) return full;
  const joined = [person.firstName, person.lastName].map((part) => part?.trim()).filter(Boolean).join(" ");
  if (joined) return joined;
  return rawString(person.raw, "name", "fullName", "full_name") ?? person.email ?? "Unknown person";
}

/** Labels for the Action required groups, as the app's queue filter names them. */
export const ACTION_GROUP_LABELS = {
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
} as const;

const CATEGORY_LABELS: Record<string, string> = {
  customer: "Customer",
  interested: "Interested",
  not_interested: "Not interested",
  other: "Other",
};

export function stageLabel(categoryKey: string | null | undefined, subcategory: string | null | undefined): string {
  if (!categoryKey) return "Unclassified";
  const category = CATEGORY_LABELS[categoryKey] ?? categoryKey;
  return subcategory ? `${category} › ${subcategory}` : category;
}

/** The text a draft would send: the rep's edit if there is one, else the AI's. */
export function draftBody(draft: { editedBodyText?: string | null; aiBodyText?: string | null; body?: string | null }): string {
  return (draft.editedBodyText ?? draft.body ?? draft.aiBodyText ?? "").trim();
}

/** What the assistant can do with a draft in its current status. */
export function draftNextSteps(status: string): string {
  switch (status) {
    case "awaiting_review":
      return "Ready to review: edit with crm_update_draft, send with crm_send_draft, rewrite with crm_regenerate_draft, or crm_discard_draft.";
    case "failed":
      return "Generation or sending failed (see error): crm_regenerate_draft, edit then crm_send_draft, or crm_discard_draft.";
    case "generating":
      return "The AI is still writing this draft; read the record again in a few seconds.";
    case "delivery_uncertain":
      return "A send may or may not have gone out. Check in the app before sending anything else to this person.";
    default:
      return `Draft is ${status}; nothing to do.`;
  }
}

export function recordUrl(baseUrl: string, recordId: string): string {
  return `${baseUrl}/crm/records/${recordId}`;
}

/** A tool result: JSON for the model, the same object as structured content. */
export function jsonResult(value: Record<string, unknown>) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
    structuredContent: value,
  };
}

/** A tool-level failure the model can read and act on (not a protocol error). */
export function errorResult(message: string) {
  return { content: [{ type: "text" as const, text: message }], isError: true as const };
}

/** Drop keys whose value is null, undefined, "" or []: the model pays per token, and absent reads the same as empty. */
export function compact<T extends Record<string, unknown>>(value: T): Partial<T> {
  const out: Partial<T> = {};
  for (const key of Object.keys(value) as Array<keyof T>) {
    const item = value[key];
    if (item === null || item === undefined || item === "") continue;
    if (Array.isArray(item) && item.length === 0) continue;
    out[key] = item;
  }
  return out;
}

const GROUP_EXPLANATIONS: Record<string, string> = {
  reply: "an AI reply is drafted; a person approves and sends it",
  follow_up: "a follow-up is drafted or due",
  classification: "the AI's reading of their reply needs confirming",
  task: "a task on the record is past due",
  stuck: "it has sat in its stage past the stage's limit with nothing scheduled",
  meeting_outcome: "the meeting is over and nobody has said what happened",
  whatsapp_group: "the customer's WhatsApp group has not been created yet",
  referral: "the lead named someone else to contact; a person decides",
  problem: "a send failed or delivery is uncertain",
};

/**
 * Why a row is in the queue, in plain words: the row's own label plus, for the
 * groups whose label is only a name, what the group means. next_step labels
 * already say it all ("All 3 follow-ups sent · last on 12 Dec"). `namedDate` is
 * the day the lead named ("mid next week"), when they named one.
 */
export function whyInQueueText(input: { group: string | null | undefined; actionType: string; namedDate?: string | null }): string {
  const explanation = input.group ? GROUP_EXPLANATIONS[input.group] : undefined;
  const base = explanation ? `${input.actionType} — ${explanation}` : input.actionType;
  return input.namedDate ? `${base} · they named ${input.namedDate.slice(0, 10)}` : base;
}

type MeetingTimes = { status?: string | null; outcome?: string | null; answer?: string | null; endAt: Date | string };

/** A booked meeting whose end has passed with no answer: what the person has to answer. */
export function meetingNeedsAnswer(meeting: MeetingTimes, now: Date = new Date()): boolean {
  if (meeting.status !== "booked" || meeting.outcome != null || meeting.answer != null) return false;
  return new Date(meeting.endAt).getTime() <= now.getTime();
}

/**
 * The meetings worth showing: every upcoming one (soonest first), then the
 * newest past ones, up to `max`. `meetings` may come in any order.
 */
export function pickMeetings<T extends { startAt: Date | string; endAt: Date | string; status?: string | null }>(
  meetings: readonly T[],
  now: Date = new Date(),
  max = 5,
): T[] {
  const time = (value: Date | string) => new Date(value).getTime();
  const upcoming = meetings
    .filter((meeting) => meeting.status === "booked" && time(meeting.endAt) > now.getTime())
    .sort((a, b) => time(a.startAt) - time(b.startAt));
  const past = meetings
    .filter((meeting) => !upcoming.includes(meeting))
    .sort((a, b) => time(b.startAt) - time(a.startAt));
  return [...upcoming, ...past].slice(0, max);
}

/** What we still lack to reach a referred person by email / phone. */
export function referralMissing(referral: { email?: string | null; phone?: string | null }): Array<"email" | "phone"> {
  const missing: Array<"email" | "phone"> = [];
  if (!referral.email?.trim()) missing.push("email");
  if (!referral.phone?.trim()) missing.push("phone");
  return missing;
}

/** Pending referrals first, then started, then dismissed; the input's order (newest first) otherwise kept. */
export function sortReferrals<T extends { status: string }>(referrals: readonly T[]): T[] {
  const rank = (status: string) => (status === "pending" ? 0 : status === "started" ? 1 : 2);
  return referrals.map((item, index) => ({ item, index })).sort((a, b) => rank(a.item.status) - rank(b.item.status) || a.index - b.index).map((entry) => entry.item);
}
