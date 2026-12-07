/**
 * The pure half of customer WhatsApp groups (docs/crm/whatsapp-groups-plan.md):
 * request parsing, the default name, what WhatsApp's per-member codes mean,
 * and the group-job state rules. No database here, so it is unit-tested on
 * its own; groups.server.ts does the reads and writes.
 *
 * A group is created by a customer calling station (purpose 'customer') as a
 * station_group_jobs row the call worker claims and runs in WhatsApp Web.
 * Once claimed a job is never re-run blindly: a second create would make a
 * second group.
 */
import type { CrmWhatsappGroupMemberStatus, CrmWhatsappGroupStatus } from "./schema";
import type { GroupMemberResult, StationGroupAdmin, WorkerGroupResultRequest } from "./stationContract";
import { normalizePhone } from "./phone";
import { StationReportError } from "@/lib/whatsapp/stationParse";

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

export const MAX_GROUP_NAME_LENGTH = 100;
export const MAX_GROUP_OTHERS = 10;
export const MAX_GROUP_ADMINS = 5;
export const MAX_GROUP_ADMIN_NAME_LENGTH = 60;
const MAX_MEMBER_NAME_LENGTH = 100;
/** A retryable failure (nothing reached WhatsApp) goes back to the queue this many times. */
export const MAX_GROUP_JOB_RETRIES = 1;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function optionalName(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim().replace(/\s+/g, " ");
  return name ? name.slice(0, max) : null;
}

// --- a customer station's group admins ---------------------------------------

/**
 * PATCH /api/calling/stations/:id { groupAdmins }: our people added to every
 * group the number creates, as admins. Names 1–60 characters, numbers in
 * E.164 (or the default country), at most 5, no number twice.
 */
export function parseGroupAdmins(value: unknown, defaultCountry?: string): Parsed<StationGroupAdmin[]> {
  if (!Array.isArray(value)) return { ok: false, error: "groupAdmins must be a list of { name, phone }" };
  if (value.length > MAX_GROUP_ADMINS) return { ok: false, error: `At most ${MAX_GROUP_ADMINS} group admins` };
  const admins: StationGroupAdmin[] = [];
  for (const entry of value) {
    if (!isObject(entry)) return { ok: false, error: "Each group admin needs a name and a phone" };
    const name = typeof entry.name === "string" ? entry.name.trim().replace(/\s+/g, " ") : "";
    if (!name) return { ok: false, error: "Each group admin needs a name" };
    if (name.length > MAX_GROUP_ADMIN_NAME_LENGTH) return { ok: false, error: `A group admin's name is over ${MAX_GROUP_ADMIN_NAME_LENGTH} characters` };
    const phone = typeof entry.phone === "string" ? normalizePhone(entry.phone, defaultCountry) : null;
    if (!phone) return { ok: false, error: `${name}'s number is not a phone number with its country code` };
    if (admins.some((admin) => admin.phone === phone)) return { ok: false, error: `${phone} is listed twice` };
    admins.push({ name, phone });
  }
  return { ok: true, value: admins };
}

// --- the create box ------------------------------------------------------------

export type GroupPersonInput = { /** E.164. */ phone: string; name: string | null };

export type ParsedCreateGroup = {
  stationId: string;
  name: string;
  /** E.164. */
  leadPhone: string;
  /** Their colleagues, deduplicated, never the lead's number. */
  others: GroupPersonInput[];
};

export function parseGroupName(value: unknown): Parsed<string> {
  const name = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  if (!name) return { ok: false, error: "Give the group a name" };
  if (name.length > MAX_GROUP_NAME_LENGTH) return { ok: false, error: `The group name is over ${MAX_GROUP_NAME_LENGTH} characters` };
  return { ok: true, value: name };
}

/** People on their side: E.164 (or the default country), deduplicated, at most `max`. */
export function parseGroupPeople(value: unknown, defaultCountry: string | undefined, max: number, label: string): Parsed<GroupPersonInput[]> {
  if (!Array.isArray(value)) return { ok: false, error: `${label} must be a list of { phone, name? }` };
  const people: GroupPersonInput[] = [];
  for (const entry of value) {
    if (!isObject(entry)) return { ok: false, error: `Each of ${label} needs a phone` };
    const raw = typeof entry.phone === "string" ? entry.phone : "";
    const phone = normalizePhone(raw, defaultCountry);
    if (!phone) return { ok: false, error: `"${raw.trim() || "(empty)"}" is not a phone number with its country code` };
    if (people.some((person) => person.phone === phone)) continue;
    people.push({ phone, name: optionalName(entry.name, MAX_MEMBER_NAME_LENGTH) });
  }
  if (people.length > max) return { ok: false, error: `At most ${max} ${label}` };
  return { ok: true, value: people };
}

/** POST /api/crm/records/:id/whatsapp-group (CreateRecordWhatsappGroupRequest). */
export function parseCreateGroupRequest(value: unknown, defaultCountry?: string): Parsed<ParsedCreateGroup> {
  if (!isObject(value)) return { ok: false, error: "Expected a JSON object" };
  if (typeof value.stationId !== "string" || !UUID_PATTERN.test(value.stationId)) {
    return { ok: false, error: "Choose the customer number to create the group from" };
  }
  const name = parseGroupName(value.name);
  if (!name.ok) return name;
  const leadRaw = typeof value.leadPhone === "string" ? value.leadPhone : "";
  const leadPhone = normalizePhone(leadRaw, defaultCountry);
  if (!leadPhone) return { ok: false, error: leadRaw.trim() ? `"${leadRaw.trim()}" is not a phone number with its country code` : "Enter the lead's WhatsApp number" };
  const others = parseGroupPeople(value.others ?? [], defaultCountry, MAX_GROUP_OTHERS + 1, "others");
  if (!others.ok) return others;
  const rest = others.value.filter((person) => person.phone !== leadPhone);
  if (rest.length > MAX_GROUP_OTHERS) return { ok: false, error: `At most ${MAX_GROUP_OTHERS} others` };
  return { ok: true, value: { stationId: value.stationId, name: name.value, leadPhone, others: rest } };
}

/** POST /api/crm/records/:id/whatsapp-group/members (AddWhatsappGroupMembersRequest). */
export function parseAddMembersRequest(value: unknown, defaultCountry?: string): Parsed<GroupPersonInput[]> {
  if (!isObject(value)) return { ok: false, error: "Expected a JSON object" };
  const members = parseGroupPeople(value.members, defaultCountry, MAX_GROUP_OTHERS, "members");
  if (!members.ok) return members;
  if (members.value.length === 0) return { ok: false, error: "Add at least one number" };
  return members;
}

/** POST /api/crm/records/:id/whatsapp-group/skip (SkipRecordWhatsappGroupRequest). */
export function parseSkipRequest(value: unknown): Parsed<{ reason: string | null }> {
  if (value == null) return { ok: true, value: { reason: null } };
  if (!isObject(value)) return { ok: false, error: "Expected a JSON object" };
  if (value.reason != null && typeof value.reason !== "string") return { ok: false, error: "reason must be text" };
  return { ok: true, value: { reason: optionalName(value.reason, 500) } };
}

/**
 * A number on their side that is one of ours (the station's own number or a
 * group admin's) — refused: ours are added on our side, as admins.
 */
export function ourNumberOnTheirSide(theirs: readonly string[], ours: readonly string[]): string | null {
  const own = new Set(ours);
  return theirs.find((phone) => own.has(phone)) ?? null;
}

/** "<Company> × Kandid", from the record's company, else the person's name. */
export function defaultGroupName(company: string | null | undefined, personName: string | null | undefined): string {
  const base = company?.trim() || personName?.trim() || "Customer";
  const suffix = " × Kandid";
  return `${base.slice(0, MAX_GROUP_NAME_LENGTH - suffix.length)}${suffix}`;
}

/** The create job's member list: our admins first (WhatsApp needs one besides the creator), then theirs. */
export function createJobMembers(admins: readonly StationGroupAdmin[], theirs: readonly string[]): { members: string[]; admins: string[] } {
  const ours = [...new Set(admins.map((admin) => admin.phone))];
  const members = [...ours, ...theirs.filter((phone) => !ours.includes(phone))];
  return { members: [...new Set(members)], admins: ours };
}

// --- what WhatsApp answered -------------------------------------------------------

/** 200 added, 409 already in → added; 403 privacy → invite link; 404 not on WhatsApp; anything else (408 left recently, …) failed. */
export function memberStatusForCode(code: number): Extract<CrmWhatsappGroupMemberStatus, "added" | "invite_needed" | "not_on_whatsapp" | "failed"> {
  if (code === 200 || code === 409) return "added";
  if (code === 403) return "invite_needed";
  if (code === 404) return "not_on_whatsapp";
  return "failed";
}

export type MemberSettlement = { phone: string; status: ReturnType<typeof memberStatusForCode>; code: number | null };

/**
 * Every member a job asked for, with what WhatsApp said. A member the report
 * leaves out was not added (failed, no code). Grouped for the timeline event.
 */
export function settleMembers(asked: readonly string[], results: readonly GroupMemberResult[]): {
  members: MemberSettlement[];
  added: string[];
  inviteNeeded: string[];
  notOnWhatsapp: string[];
  failed: string[];
} {
  const byPhone = new Map(results.map((result) => [result.phone, result.code]));
  const members = asked.map((phone): MemberSettlement => {
    const code = byPhone.get(phone);
    return code === undefined ? { phone, status: "failed", code: null } : { phone, status: memberStatusForCode(code), code };
  });
  const pick = (status: MemberSettlement["status"]) => members.filter((m) => m.status === status).map((m) => m.phone);
  return { members, added: pick("added"), inviteNeeded: pick("invite_needed"), notOnWhatsapp: pick("not_on_whatsapp"), failed: pick("failed") };
}

/** Admins WhatsApp did not promote, as a note on the group (it is still active: they can be made admin by hand). */
export function unpromotedNote(admins: readonly string[], promoted: readonly string[]): string | null {
  const missing = admins.filter((phone) => !promoted.includes(phone));
  return missing.length ? `Not made admin: ${missing.join(", ")} — make them admin in WhatsApp` : null;
}

// --- the job's state rules -----------------------------------------------------------

export type GroupJobState = { status: "queued" | "claimed" | "done" | "failed"; attempts: number; error: string | null };

export type GroupJobOutcome =
  | { action: "done" }
  | { action: "requeue"; error: string }
  /** `uncertain`: the group may exist — never re-run; `groupJid` when the worker read it. */
  | { action: "fail"; error: string; uncertain: boolean; groupJid: string | null }
  | { action: "ignore" };

/** The error of a claimed group job whose worker never reported. */
export const GROUP_UNCERTAIN_ERROR = "Uncertain: the worker did not report — check WhatsApp before creating it again";
export const GROUP_QUEUED_EXPIRED_ERROR = "No call worker had the customer number's WhatsApp Web open to do this in time";

/**
 * What a worker's report does to a group job. Success is taken from the
 * claim, or late, after the job was failed as uncertain (it did happen); a
 * failure only from the claim it answers. A failure after the group may exist
 * (`uncertain`, or a `groupJid`) is uncertain and never re-run; a retryable
 * one (nothing reached WhatsApp) goes back to the queue once.
 */
export function groupJobOutcomeForResult(job: GroupJobState, result: WorkerGroupResultRequest): GroupJobOutcome {
  if (result.ok && job.status === "failed" && job.error === GROUP_UNCERTAIN_ERROR) return { action: "done" };
  if (job.status !== "claimed") return { action: "ignore" };
  if (result.ok) return { action: "done" };
  const error = result.error.trim().slice(0, 500) || "The call worker could not do this in WhatsApp";
  const groupJid = result.groupJid?.trim() || null;
  if (result.uncertain || groupJid) return { action: "fail", error, uncertain: true, groupJid };
  if (result.retryable && job.attempts < MAX_GROUP_JOB_RETRIES) return { action: "requeue", error };
  return { action: "fail", error, uncertain: false, groupJid: null };
}

/** A claimed job whose worker went quiet: uncertain (it may have run), never re-run. A queued one that waited too long: failed. */
export function groupJobOutcomeWhenStale(job: GroupJobState): GroupJobOutcome {
  if (job.status === "claimed") return { action: "fail", error: GROUP_UNCERTAIN_ERROR, uncertain: true, groupJid: null };
  if (job.status === "queued") return { action: "fail", error: GROUP_QUEUED_EXPIRED_ERROR, uncertain: false, groupJid: null };
  return { action: "ignore" };
}

/** What a create job's outcome makes of its group (an add job leaves the group's status alone). */
export function groupStatusAfterCreate(outcome: GroupJobOutcome): CrmWhatsappGroupStatus | null {
  switch (outcome.action) {
    case "done":
      return "active";
    case "requeue":
      return "queued";
    case "fail":
      return outcome.uncertain ? "uncertain" : "failed";
    case "ignore":
      return null;
  }
}

// --- the worker's report ----------------------------------------------------------------

function phoneList(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || value.length > 50) throw new StationReportError(`${label} must be a list of numbers`);
  return value.flatMap((entry) => {
    const phone = typeof entry === "string" ? normalizePhone(entry) : null;
    return phone ? [phone] : [];
  });
}

/** POST /api/call-worker/groups/:id/result (WorkerGroupResultRequest). */
export function parseGroupResult(value: unknown): WorkerGroupResultRequest {
  if (!isObject(value)) throw new StationReportError("Expected a JSON object");
  if (value.ok === true) {
    const groupJid = typeof value.groupJid === "string" ? value.groupJid.trim().slice(0, 200) : "";
    if (!/@g\.us$/.test(groupJid)) throw new StationReportError("groupJid must be the group's \"<id>@g.us\"");
    if (!Array.isArray(value.members) || value.members.length > 50) throw new StationReportError("members must be a list");
    const members: GroupMemberResult[] = value.members.flatMap((entry) => {
      if (!isObject(entry) || typeof entry.code !== "number" || !Number.isInteger(entry.code)) return [];
      const phone = typeof entry.phone === "string" ? normalizePhone(entry.phone) : null;
      return phone ? [{ phone, code: entry.code }] : [];
    });
    const inviteCode = typeof value.inviteCode === "string" && /^[A-Za-z0-9_-]{6,64}$/.test(value.inviteCode.trim()) ? value.inviteCode.trim() : null;
    return { ok: true, groupJid, members, promoted: value.promoted === undefined ? [] : phoneList(value.promoted, "promoted"), inviteCode };
  }
  if (value.ok === false) {
    const error = typeof value.error === "string" ? value.error.slice(0, 500) : "The call worker could not do this in WhatsApp";
    const groupJid = typeof value.groupJid === "string" && /@g\.us$/.test(value.groupJid.trim()) ? value.groupJid.trim().slice(0, 200) : null;
    return { ok: false, error, retryable: value.retryable === true, uncertain: value.uncertain === true, groupJid };
  }
  throw new StationReportError("ok must be true or false");
}
