/**
 * The meetings log's request rules (docs/crm/meetings-log-plan.md): entry
 * ids, the paging cursor, the list's query string and the link request.
 * Pure and import-free beyond types, so they can be tested.
 */
import { MEETING_LOG_TABS, type MeetingLinkRequest, type MeetingLogTab } from "./types";

export const MEETING_LOG_PAGE_SIZE = 50;
export const MEETING_LOG_SEARCH_MAX = 200;

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

/** 'ev:' a calendar event, 'mt:' a CRM meeting without one, 'rec:' a recording without either. */
export type MeetingEntryKind = "ev" | "mt" | "rec";
export type MeetingEntryRef = { kind: MeetingEntryKind; id: string };

export function parseMeetingEntryId(value: string): MeetingEntryRef | null {
  const match = /^(ev|mt|rec):(.+)$/.exec(value.trim());
  if (!match || !isUuid(match[2])) return null;
  return { kind: match[1] as MeetingEntryKind, id: match[2]!.toLowerCase() };
}

export function meetingEntryId(ref: MeetingEntryRef): string {
  return `${ref.kind}:${ref.id}`;
}

/** Keyset position: the last entry's start (microseconds kept, as Postgres printed it) and id. */
export type MeetingLogCursor = { startAt: string; id: string };

export function encodeMeetingLogCursor(cursor: MeetingLogCursor): string {
  return Buffer.from(`${cursor.startAt}|${cursor.id}`, "utf8").toString("base64url");
}

export function decodeMeetingLogCursor(value: string | null | undefined): MeetingLogCursor | null {
  if (!value) return null;
  let decoded: string;
  try {
    decoded = Buffer.from(value, "base64url").toString("utf8");
  } catch {
    return null;
  }
  const [startAt, id, ...rest] = decoded.split("|");
  if (rest.length || !startAt || !id || Number.isNaN(Date.parse(startAt)) || !parseMeetingEntryId(id)) return null;
  return { startAt, id };
}

export type MeetingLogQuery = {
  tab: MeetingLogTab;
  q: string | null;
  pipelineId: string | null;
  hasRecording: boolean;
  /** true: only meetings with a lead; false: only without (beside the Not linked tab). */
  linked: boolean | null;
  userId: string | null;
  from: Date | null;
  to: Date | null;
  cursor: MeetingLogCursor | null;
};

function flag(value: string | null): boolean | null {
  if (value === null || value === "") return null;
  if (value === "1" || value === "true") return true;
  if (value === "0" || value === "false") return false;
  return null;
}

function dateParam(value: string | null, name: string): ParseResult<Date | null> {
  if (!value) return { ok: true, value: null };
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? { ok: false, error: `${name} must be a date` } : { ok: true, value: at };
}

/** GET /api/meetings/log?tab=&q=&pipelineId=&hasRecording=1&linked=&userId=&from=&to=&cursor= */
export function parseMeetingLogQuery(params: URLSearchParams): ParseResult<MeetingLogQuery> {
  const tabParam = params.get("tab") ?? "upcoming";
  if (!MEETING_LOG_TABS.includes(tabParam as MeetingLogTab)) {
    return { ok: false, error: `tab must be one of: ${MEETING_LOG_TABS.join(", ")}` };
  }
  const pipelineId = params.get("pipelineId") || null;
  if (pipelineId && !isUuid(pipelineId)) return { ok: false, error: "pipelineId must be an id" };
  const userId = params.get("userId") || null;
  if (userId && !isUuid(userId)) return { ok: false, error: "userId must be an id" };
  const from = dateParam(params.get("from"), "from");
  if (!from.ok) return from;
  const to = dateParam(params.get("to"), "to");
  if (!to.ok) return to;
  const cursorParam = params.get("cursor");
  const cursor = decodeMeetingLogCursor(cursorParam);
  if (cursorParam && !cursor) return { ok: false, error: "cursor is not valid" };
  const q = params.get("q")?.replace(/\s+/g, " ").trim().slice(0, MEETING_LOG_SEARCH_MAX) || null;
  return {
    ok: true,
    value: {
      tab: tabParam as MeetingLogTab,
      q,
      pipelineId: pipelineId?.toLowerCase() ?? null,
      hasRecording: flag(params.get("hasRecording")) === true,
      linked: flag(params.get("linked")),
      userId: userId?.toLowerCase() ?? null,
      from: from.value,
      to: to.value,
      cursor,
    },
  };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function optionalText(value: unknown, name: string, max: number): ParseResult<string | null> {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false, error: `${name} must be text` };
  const text = value.replace(/\s+/g, " ").trim();
  if (text.length > max) return { ok: false, error: `${name} must be at most ${max} characters` };
  return { ok: true, value: text || null };
}

/** POST /api/meetings/log/:id/link — `{ recordId }` or `{ create: { email, name?, company? } }`. */
export function parseMeetingLinkRequest(value: unknown): ParseResult<MeetingLinkRequest> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return { ok: false, error: "Request body must be a JSON object" };
  const body = value as Record<string, unknown>;
  const keys = Object.keys(body);
  if (keys.length !== 1 || (keys[0] !== "recordId" && keys[0] !== "create")) {
    return { ok: false, error: "Send either recordId or create" };
  }
  if (keys[0] === "recordId") {
    return isUuid(body.recordId) ? { ok: true, value: { recordId: body.recordId.toLowerCase() } } : { ok: false, error: "recordId must be an id" };
  }
  const create = body.create;
  if (typeof create !== "object" || create === null || Array.isArray(create)) return { ok: false, error: "create must be an object" };
  const fields = create as Record<string, unknown>;
  const extra = Object.keys(fields).filter((key) => !["email", "name", "company"].includes(key));
  if (extra.length) return { ok: false, error: `Unknown field: create.${extra[0]}` };
  const email = typeof fields.email === "string" ? fields.email.trim().toLowerCase() : "";
  if (!EMAIL.test(email) || email.length > 320) return { ok: false, error: "create.email must be an email address" };
  const name = optionalText(fields.name, "create.name", 200);
  if (!name.ok) return name;
  const company = optionalText(fields.company, "create.company", 200);
  if (!company.ok) return company;
  return { ok: true, value: { create: { email, name: name.value, company: company.value } } };
}
