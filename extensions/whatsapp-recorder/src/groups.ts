/**
 * The pure half of a calling station's group jobs (create a WhatsApp group,
 * add people to one): numbers ↔ WhatsApp ids, reading WhatsApp's raw answers,
 * and putting the result together. wa-hook.ts does the WhatsApp Web calls;
 * everything here is testable without a browser (groups.test.ts).
 *
 * The raw shapes are WhatsApp Web's internals as whatsapp-web.js reads them
 * (main branch, Dec 2026): Client.js createGroup, GroupChat.js
 * addParticipants, Utils.js getAddParticipantsRpcResult.
 */

import type { GroupMemberResult, StationGroupJobResult, WorkerGroupJob } from "../../../src/lib/calls/stationContract";

/**
 * A member's code when WhatsApp's answer for them could not be read (an RPC
 * that threw, or a created group's result with no entry we could match to
 * their number). Not one of WhatsApp's: the server treats it as a failure,
 * and adding them again answers 409 if they did get in.
 */
export const GROUP_MEMBER_UNKNOWN = 0;

/** "+9198…" (or digits) → "9198…"; null when it is not a plausible phone number. */
export function e164Digits(phone: unknown): string | null {
  if (typeof phone !== "string") return null;
  const trimmed = phone.trim();
  if (!/^\+?[\d\s()-]+$/.test(trimmed)) return null;
  const digits = trimmed.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15 ? digits : null;
}

export const digitsToE164 = (digits: string): string => `+${digits}`;

/** A phone number's WhatsApp user id. */
export const phoneJid = (digits: string): string => `${digits}@c.us`;

/** The digits of a phone-number id ("<digits>@c.us" / "@s.whatsapp.net"); null for a "@lid", a group or anything else. */
export function jidPhoneDigits(jid: string | null | undefined): string | null {
  if (!jid) return null;
  const match = /^(\d{6,15})(?::\d+)?@(c\.us|s\.whatsapp\.net)$/.exec(jid);
  return match ? match[1] : null;
}

export const isGroupJid = (jid: unknown): jid is string => typeof jid === "string" && /^[\d-]+@g\.us$/.test(jid);

/** A group job as the worker passed it, checked; numbers deduplicated, admins kept only if they are members. */
export function normalizeGroupJob(raw: unknown): { ok: true; job: WorkerGroupJob } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") return { ok: false, error: "No group job given" };
  const job = raw as Record<string, unknown>;
  const id = typeof job.id === "string" ? job.id : "";
  const stationId = typeof job.stationId === "string" ? job.stationId : "";
  if (!id) return { ok: false, error: "The group job has no id" };
  const members = uniquePhones(job.members);
  if (!members.ok) return members;
  if (!members.phones.length) return { ok: false, error: "The group job has no members" };
  if (job.kind === "create") {
    const title = typeof job.title === "string" ? job.title.trim() : "";
    if (!title) return { ok: false, error: "The group has no name" };
    const admins = uniquePhones(job.admins ?? []);
    if (!admins.ok) return admins;
    const memberSet = new Set(members.phones);
    return {
      ok: true,
      job: { id, stationId, kind: "create", title, members: members.phones, admins: admins.phones.filter((phone) => memberSet.has(phone)) },
    };
  }
  if (job.kind === "add") {
    if (!isGroupJid(job.groupJid)) return { ok: false, error: `"${String(job.groupJid)}" is not a WhatsApp group id` };
    return { ok: true, job: { id, stationId, kind: "add", groupJid: job.groupJid, members: members.phones } };
  }
  return { ok: false, error: `Unknown group job kind "${String(job.kind)}"` };
}

function uniquePhones(raw: unknown): { ok: true; phones: string[] } | { ok: false; error: string } {
  if (!Array.isArray(raw)) return { ok: false, error: "Members must be a list of phone numbers" };
  const seen = new Set<string>();
  const phones: string[] = [];
  for (const value of raw) {
    const digits = e164Digits(value);
    if (!digits) return { ok: false, error: `"${String(value)}" is not a phone number` };
    if (seen.has(digits)) continue;
    seen.add(digits);
    phones.push(digitsToE164(digits));
  }
  return { ok: true, phones };
}

/** A code as WhatsApp gives it (a number, or a numeric string); an absent one is 200, as whatsapp-web.js reads it. */
export function participantCode(error: unknown): number {
  if (error === undefined || error === null || error === "" || error === 0) return 200;
  const code = typeof error === "number" ? error : Number.parseInt(String(error), 10);
  return Number.isFinite(code) && code > 0 ? code : GROUP_MEMBER_UNKNOWN;
}

/** One participant of WAWebGroupCreateJob.createGroup's answer: its id (a Wid) and error code. */
export type RawCreateParticipant = { wid?: unknown; error?: unknown; type?: unknown };

/**
 * createGroup's per-participant answers as {digits, code}. `toDigits` turns a
 * participant's Wid into its phone digits (resolving a "@lid"), or null.
 */
export function createParticipants(raw: unknown, toDigits: (wid: unknown) => string | null): { digits: string | null; code: number }[] {
  if (!Array.isArray(raw)) return [];
  const out: { digits: string | null; code: number }[] = [];
  for (const entry of raw as RawCreateParticipant[]) {
    if (!entry || typeof entry !== "object") continue;
    let digits: string | null = null;
    try {
      digits = toDigits(entry.wid);
    } catch {
      digits = null;
    }
    out.push({ digits, code: participantCode(entry.error) });
  }
  return out;
}

/**
 * Every requested member's result, by number: 404 for those the existence
 * check refused (never sent to WhatsApp), else what WhatsApp answered for
 * them. A member with no matching answer gets the one answer we could not tell
 * the number of when exactly one is left over each side, else
 * GROUP_MEMBER_UNKNOWN.
 */
export function memberResults(
  requested: string[],
  notOnWhatsapp: ReadonlySet<string>,
  answers: { digits: string | null; code: number }[],
): GroupMemberResult[] {
  const byDigits = new Map<string, number>();
  for (const answer of answers) if (answer.digits && !byDigits.has(answer.digits)) byDigits.set(answer.digits, answer.code);
  const unresolved = answers.filter((answer) => !answer.digits);
  const results = requested.map((phone) => {
    const digits = e164Digits(phone) ?? "";
    if (notOnWhatsapp.has(digits)) return { phone, code: 404, matched: true };
    const code = byDigits.get(digits);
    return code === undefined ? { phone, code: GROUP_MEMBER_UNKNOWN, matched: false } : { phone, code, matched: true };
  });
  const unmatched = results.filter((result) => !result.matched);
  if (unmatched.length === 1 && unresolved.length === 1) unmatched[0].code = unresolved[0].code;
  return results.map(({ phone, code }) => ({ phone, code }));
}

/**
 * The code in WASmaxGroupsAddParticipantsRPC.sendAddParticipantsRPC's answer
 * for one participant, read as whatsapp-web.js's getAddParticipantsRpcResult
 * does. GROUP_MEMBER_UNKNOWN when the answer has no code we can read.
 */
export function addRpcCode(rpcResult: unknown): number {
  const result = rpcResult as {
    name?: unknown;
    value?: {
      addParticipant?: {
        addParticipantsParticipantAddedOrNonRegisteredWaUserParticipantErrorLidResponseMixinGroup?: {
          value?: { addParticipantsParticipantMixins?: { value?: { error?: unknown } } };
        };
      }[];
      errorAddParticipantsClientErrors?: { value?: { code?: unknown } };
      errorServerErrors?: { value?: { code?: unknown } };
    };
  } | null;
  try {
    if (!result || typeof result !== "object") return GROUP_MEMBER_UNKNOWN;
    if (result.name === "AddParticipantsResponseSuccess") {
      const mixins =
        result.value?.addParticipant?.[0]?.addParticipantsParticipantAddedOrNonRegisteredWaUserParticipantErrorLidResponseMixinGroup?.value
          ?.addParticipantsParticipantMixins;
      return participantCode(mixins?.value?.error);
    }
    if (result.name === "AddParticipantsResponseClientError") return strictCode(result.value?.errorAddParticipantsClientErrors?.value?.code);
    if (result.name === "AddParticipantsResponseServerError") return strictCode(result.value?.errorServerErrors?.value?.code);
  } catch {
    // unreadable
  }
  return GROUP_MEMBER_UNKNOWN;
}

function strictCode(value: unknown): number {
  const code = typeof value === "number" ? value : Number.parseInt(String(value), 10);
  return Number.isFinite(code) && code > 0 ? code : GROUP_MEMBER_UNKNOWN;
}

/** WAWebMexFetchGroupInviteCodeJob.fetchMexGroupInviteCode's answer: the code, or null. */
export function inviteCodeFrom(raw: unknown): string | null {
  const code = typeof raw === "string" ? raw : raw && typeof raw === "object" ? (raw as { code?: unknown }).code : null;
  return typeof code === "string" && /^[A-Za-z0-9_-]{6,64}$/.test(code.trim()) ? code.trim() : null;
}

/** A result the station is about to report, checked: anything malformed becomes an uncertain failure (never re-run). */
export function checkedGroupResult(raw: unknown): StationGroupJobResult {
  if (!raw || typeof raw !== "object") return { ok: false, uncertain: true, error: "WhatsApp Web gave no group result" };
  const result = raw as Record<string, unknown>;
  if (result.ok === true) {
    const members = Array.isArray(result.members)
      ? (result.members as unknown[]).filter(
          (m): m is GroupMemberResult =>
            !!m && typeof m === "object" && typeof (m as GroupMemberResult).phone === "string" && typeof (m as GroupMemberResult).code === "number",
        )
      : null;
    if (!isGroupJid(result.groupJid) || !members) {
      return { ok: false, uncertain: true, groupJid: isGroupJid(result.groupJid) ? result.groupJid : null, error: "WhatsApp Web gave a malformed group result" };
    }
    return {
      ok: true,
      groupJid: result.groupJid,
      members,
      promoted: Array.isArray(result.promoted) ? (result.promoted as unknown[]).filter((p): p is string => typeof p === "string") : [],
      inviteCode: typeof result.inviteCode === "string" && result.inviteCode ? result.inviteCode : null,
    };
  }
  if (result.ok === false) {
    const error = typeof result.error === "string" && result.error ? result.error : "The group job failed";
    const groupJid = isGroupJid(result.groupJid) ? result.groupJid : null;
    if (result.uncertain === true) return { ok: false, uncertain: true, groupJid, error };
    return { ok: false, error, ...(result.retryable === true ? { retryable: true } : {}), ...(groupJid ? { groupJid } : {}) };
  }
  return { ok: false, uncertain: true, error: "WhatsApp Web gave an unexpected group result" };
}
