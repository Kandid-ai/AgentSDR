/**
 * Deal fields and days in stage (docs/crm/deal-fields-plan.md, the contract).
 *
 * An organization defines its own fields for a record — Store URL, Plan,
 * Monthly value, Trial ends — in its own registry, `crm_record_fields`
 * (NOT the lead columns registry: these describe the deal, not the person).
 * Values live in `crm_records.custom` (jsonb) keyed by the field's immutable
 * `x_<slug>` key.
 *
 * Client-safe and pure: the shapes, validation of every request and value,
 * formatting and the stage-age wording. Database access is in
 * dealFields.server.ts.
 */

export const DEAL_FIELD_TYPES = ["text", "long_text", "number", "money", "date", "url", "select"] as const;
export type DealFieldType = typeof DEAL_FIELD_TYPES[number];

export const DEAL_FIELD_TYPE_LABELS: Readonly<Record<DealFieldType, string>> = {
  text: "Text",
  long_text: "Long text",
  number: "Number",
  money: "Money",
  date: "Date",
  url: "Link",
  select: "Choice",
};

export const DEFAULT_DEAL_CURRENCY = "INR";
export const DEAL_FIELD_NAME_MAX = 80;
export const DEAL_FIELD_OPTION_MAX = 80;
export const DEAL_FIELD_OPTIONS_MAX = 50;
export const DEAL_FIELD_TEXT_MAX = 500;
export const DEAL_FIELD_LONG_TEXT_MAX = 5_000;
export const DEAL_FIELD_URL_MAX = 2_000;
/** A stage's "Flag as stuck after N days" limit: 1 to 365. */
export const STALE_AFTER_DAYS_MAX = 365;

/** select: the choices, in order. money: an ISO 4217 code (default INR). */
export type DealFieldConfig = { options?: string[]; currency?: string };

/** A field as the API returns it (dates as ISO strings). */
export type DealField = {
  id: string;
  /** `x_<slug>`, generated from the first name and never changed. */
  key: string;
  name: string;
  type: DealFieldType;
  config: DealFieldConfig;
  /** The pipelines whose records show it; null = every pipeline. */
  pipelineIds: string[] | null;
  /** date fields: set to today when the record enters this stage and the value is empty. */
  fillOnStageId: string | null;
  position: number;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

/** A stored value: text, long_text, url, select and date ("YYYY-MM-DD") are strings; number and money are numbers. */
export type DealFieldValue = string | number;
export type DealFieldValues = Record<string, DealFieldValue>;

export type DealFieldsResponse = { fields: DealField[] };
export type DealFieldResponse = { field: DealField };
/** PATCH /api/crm/records/:id/fields → the record's values after the write. */
export type RecordFieldsResponse = { recordId: string; custom: DealFieldValues };

/** GET /api/crm/actions row additions. */
export type CrmActionRowDealFields = {
  /** The record's deal field values by key. */
  custom: DealFieldValues;
  /** When the record entered its current stage (ISO); null when unknown. */
  stageEnteredAt: string | null;
  /** The stage's "Flag as stuck after N days" limit; null = none. */
  staleAfterDays: number | null;
  /** Days in the stage when the record is stuck (Action required group `stuck`), else null. */
  stuck: number | null;
};

/** GET /api/crm/records/:id additions. */
export type CrmRecordDealFields = {
  custom: DealFieldValues;
  stageEnteredAt: string | null;
  staleAfterDays: number | null;
  /** The active fields that apply to the record's pipeline, in order. */
  fields: DealField[];
};

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A field key: what dealFieldKey generates. Checked before any key is looked up. */
export const DEAL_FIELD_KEY_PATTERN = /^x_[a-z0-9_]{1,60}$/;
const CURRENCY = /^[A-Z]{3}$/;
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isDealFieldType(value: unknown): value is DealFieldType {
  return typeof value === "string" && (DEAL_FIELD_TYPES as readonly string[]).includes(value);
}

// --- keys ---------------------------------------------------------------------------

/** "Store URL" → "x_store_url"; a numeric suffix until it is free. Never user-supplied. */
export function dealFieldKey(name: string, taken: ReadonlySet<string>): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 50)
    .replace(/_+$/g, "");
  const base = `x_${slug || "field"}`;
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}_${n}`)) n += 1;
  return `${base}_${n}`;
}

// --- list columns -------------------------------------------------------------------

/** A Funnel list column showing one deal field: `field:<key>`. */
export const DEAL_FIELD_COLUMN_PREFIX = "field:";
export type DealFieldColumnKey = `field:${string}`;

export function dealFieldColumnKey(key: string): DealFieldColumnKey {
  return `${DEAL_FIELD_COLUMN_PREFIX}${key}` as DealFieldColumnKey;
}

export function isDealFieldColumnKey(value: unknown): value is DealFieldColumnKey {
  return typeof value === "string"
    && value.startsWith(DEAL_FIELD_COLUMN_PREFIX)
    && DEAL_FIELD_KEY_PATTERN.test(value.slice(DEAL_FIELD_COLUMN_PREFIX.length));
}

/** The field key a `field:<key>` column shows. */
export function dealFieldKeyOfColumn(column: DealFieldColumnKey): string {
  return column.slice(DEAL_FIELD_COLUMN_PREFIX.length);
}

// --- which fields a record shows ----------------------------------------------------

export function dealFieldAppliesTo(field: Pick<DealField, "pipelineIds" | "archivedAt">, pipelineId: string): boolean {
  if (field.archivedAt) return false;
  return field.pipelineIds === null || field.pipelineIds.includes(pipelineId);
}

// --- field requests -----------------------------------------------------------------

export type CreateDealFieldInput = {
  name: string;
  type: DealFieldType;
  config: DealFieldConfig;
  pipelineIds: string[] | null;
  fillOnStageId: string | null;
};

export type UpdateDealFieldInput = {
  name?: string;
  config?: DealFieldConfig;
  pipelineIds?: string[] | null;
  fillOnStageId?: string | null;
  position?: number;
  /** false restores an archived field; true archives (same as DELETE). */
  archived?: boolean;
};

function requestObject(value: unknown, allowed: readonly string[]): ParseResult<Record<string, unknown>> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ok: false, error: "Request body must be a JSON object" };
  const extras = Object.keys(value).filter((key) => !allowed.includes(key));
  if (extras.length) return { ok: false, error: `Unknown field${extras.length === 1 ? "" : "s"}: ${extras.join(", ")}` };
  return { ok: true, value: value as Record<string, unknown> };
}

export function parseDealFieldName(value: unknown): ParseResult<string> {
  if (typeof value !== "string") return { ok: false, error: "name must be a string" };
  const name = value.trim().replace(/\s+/g, " ");
  if (!name) return { ok: false, error: "name is required" };
  if (name.length > DEAL_FIELD_NAME_MAX) return { ok: false, error: `name must be at most ${DEAL_FIELD_NAME_MAX} characters` };
  return { ok: true, value: name };
}

function parsePipelineIds(value: unknown): ParseResult<string[] | null> {
  if (value === null) return { ok: true, value: null };
  if (!Array.isArray(value)) return { ok: false, error: "pipelineIds must be a list of pipeline ids, or null for every pipeline" };
  if (!value.length) return { ok: false, error: "Choose at least one pipeline, or null for every pipeline" };
  if (value.some((id) => typeof id !== "string" || !UUID.test(id))) return { ok: false, error: "pipelineIds must be pipeline ids" };
  return { ok: true, value: [...new Set(value as string[])] };
}

function parseStageId(value: unknown, label: string): ParseResult<string | null> {
  if (value === null) return { ok: true, value: null };
  if (typeof value !== "string" || !UUID.test(value)) return { ok: false, error: `${label} must be a stage id or null` };
  return { ok: true, value };
}

/** The config a type keeps: select's options (required), money's currency; nothing for the rest. */
export function parseDealFieldConfig(type: DealFieldType, value: unknown): ParseResult<DealFieldConfig> {
  const raw = value === undefined || value === null ? {} : value;
  if (typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "config must be an object" };
  const config = raw as Record<string, unknown>;
  if (type === "select") {
    const options = config.options;
    if (!Array.isArray(options) || !options.length) return { ok: false, error: "A choice field needs at least one option" };
    if (options.length > DEAL_FIELD_OPTIONS_MAX) return { ok: false, error: `A choice field has at most ${DEAL_FIELD_OPTIONS_MAX} options` };
    const clean: string[] = [];
    for (const option of options) {
      if (typeof option !== "string" || !option.trim()) return { ok: false, error: "Every option must be non-empty text" };
      const text = option.trim().replace(/\s+/g, " ");
      if (text.length > DEAL_FIELD_OPTION_MAX) return { ok: false, error: `Options must be at most ${DEAL_FIELD_OPTION_MAX} characters` };
      if (clean.some((existing) => existing.toLowerCase() === text.toLowerCase())) return { ok: false, error: `"${text}" is listed twice` };
      clean.push(text);
    }
    return { ok: true, value: { options: clean } };
  }
  if (type === "money") {
    const currency = config.currency === undefined || config.currency === null ? DEFAULT_DEAL_CURRENCY : config.currency;
    if (typeof currency !== "string" || !CURRENCY.test(currency.trim().toUpperCase())) {
      return { ok: false, error: "currency must be a three-letter currency code, e.g. INR" };
    }
    return { ok: true, value: { currency: currency.trim().toUpperCase() } };
  }
  return { ok: true, value: {} };
}

/** POST /api/crm/fields { name, type, config?, pipelineIds?, fillOnStageId? } */
export function parseCreateDealField(value: unknown): ParseResult<CreateDealFieldInput> {
  const body = requestObject(value, ["name", "type", "config", "pipelineIds", "fillOnStageId"]);
  if (!body.ok) return body;
  const raw = body.value;
  const name = parseDealFieldName(raw.name);
  if (!name.ok) return name;
  if (!isDealFieldType(raw.type)) return { ok: false, error: `type must be one of ${DEAL_FIELD_TYPES.join(", ")}` };
  const config = parseDealFieldConfig(raw.type, raw.config);
  if (!config.ok) return config;
  const pipelineIds = raw.pipelineIds === undefined ? { ok: true as const, value: null } : parsePipelineIds(raw.pipelineIds);
  if (!pipelineIds.ok) return pipelineIds;
  const fillOnStageId = raw.fillOnStageId === undefined ? { ok: true as const, value: null } : parseStageId(raw.fillOnStageId, "fillOnStageId");
  if (!fillOnStageId.ok) return fillOnStageId;
  if (fillOnStageId.value && raw.type !== "date") return { ok: false, error: "Only a date field can fill itself on entering a stage" };
  return { ok: true, value: { name: name.value, type: raw.type, config: config.value, pipelineIds: pipelineIds.value, fillOnStageId: fillOnStageId.value } };
}

/** PATCH /api/crm/fields/:id { name?, config?, pipelineIds?, fillOnStageId?, position?, archived? }. The type never changes. */
export function parseUpdateDealField(type: DealFieldType, value: unknown): ParseResult<UpdateDealFieldInput> {
  const body = requestObject(value, ["name", "config", "pipelineIds", "fillOnStageId", "position", "archived"]);
  if (!body.ok) return body;
  const raw = body.value;
  const result: UpdateDealFieldInput = {};
  if (raw.name !== undefined) {
    const name = parseDealFieldName(raw.name);
    if (!name.ok) return name;
    result.name = name.value;
  }
  if (raw.config !== undefined) {
    const config = parseDealFieldConfig(type, raw.config);
    if (!config.ok) return config;
    result.config = config.value;
  }
  if (raw.pipelineIds !== undefined) {
    const pipelineIds = parsePipelineIds(raw.pipelineIds);
    if (!pipelineIds.ok) return pipelineIds;
    result.pipelineIds = pipelineIds.value;
  }
  if (raw.fillOnStageId !== undefined) {
    const stage = parseStageId(raw.fillOnStageId, "fillOnStageId");
    if (!stage.ok) return stage;
    if (stage.value && type !== "date") return { ok: false, error: "Only a date field can fill itself on entering a stage" };
    result.fillOnStageId = stage.value;
  }
  if (raw.position !== undefined) {
    if (typeof raw.position !== "number" || !Number.isFinite(raw.position)) return { ok: false, error: "position must be a number" };
    result.position = raw.position;
  }
  if (raw.archived !== undefined) {
    if (typeof raw.archived !== "boolean") return { ok: false, error: "archived must be a boolean" };
    result.archived = raw.archived;
  }
  if (!Object.keys(result).length) return { ok: false, error: "At least one field is required" };
  return { ok: true, value: result };
}

/** PATCH /api/crm/subcategories/:id staleAfterDays: a whole number of days 1–365, or null for no limit. */
export function parseStaleAfterDays(value: unknown): ParseResult<number | null> {
  if (value === null) return { ok: true, value: null };
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > STALE_AFTER_DAYS_MAX) {
    return { ok: false, error: `staleAfterDays must be a whole number of days from 1 to ${STALE_AFTER_DAYS_MAX}, or null` };
  }
  return { ok: true, value };
}

// --- values -------------------------------------------------------------------------

/** PATCH /api/crm/records/:id/fields { values: { key: value | null } } — the shape only; each value is checked against its field. */
export function parseRecordFieldsRequest(value: unknown): ParseResult<Record<string, unknown>> {
  const body = requestObject(value, ["values"]);
  if (!body.ok) return body;
  const values = body.value.values;
  if (!values || typeof values !== "object" || Array.isArray(values)) return { ok: false, error: "values must be an object of field key → value (null clears it)" };
  const entries = Object.entries(values as Record<string, unknown>);
  if (!entries.length) return { ok: false, error: "values must name at least one field" };
  if (entries.length > 100) return { ok: false, error: "values names too many fields" };
  for (const [key] of entries) {
    if (!DEAL_FIELD_KEY_PATTERN.test(key)) return { ok: false, error: `Unknown field: ${key}` };
  }
  return { ok: true, value: values as Record<string, unknown> };
}

/** A real calendar date "YYYY-MM-DD" (an ISO date-time is cut to its date). */
export function parseDateOnly(value: string): string | null {
  const text = value.trim();
  const candidate = /^\d{4}-\d{2}-\d{2}T/.test(text) ? text.slice(0, 10) : text;
  const match = DATE_ONLY.exec(candidate);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return candidate;
}

function parseNumberValue(value: unknown, label: string): ParseResult<number> {
  const number = typeof value === "number"
    ? value
    : typeof value === "string" && /^-?\d[\d,]*(\.\d+)?$/.test(value.trim())
    ? Number(value.trim().replaceAll(",", ""))
    : Number.NaN;
  if (!Number.isFinite(number)) return { ok: false, error: `${label} must be a number` };
  if (Math.abs(number) > 1e15) return { ok: false, error: `${label} is too large` };
  return { ok: true, value: number };
}

/** "shop.example.com" → "https://shop.example.com"; only http(s) links with a real host. */
export function normalizeUrl(value: string): string | null {
  const text = value.trim();
  if (!text || text.length > DEAL_FIELD_URL_MAX || /\s/.test(text)) return null;
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  try {
    const url = new URL(candidate);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    if (!url.hostname.includes(".") && url.hostname !== "localhost") return null;
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * One value checked against its field: the canonical stored form, or null to
 * clear it (null, or empty text). Refusals name the field.
 */
export function parseDealFieldValue(
  field: Pick<DealField, "name" | "type" | "config">,
  value: unknown,
): ParseResult<DealFieldValue | null> {
  if (value === null || value === undefined) return { ok: true, value: null };
  if (typeof value === "string" && !value.trim()) return { ok: true, value: null };
  const label = field.name;
  switch (field.type) {
    case "text":
    case "long_text": {
      if (typeof value !== "string") return { ok: false, error: `${label} must be text` };
      const max = field.type === "text" ? DEAL_FIELD_TEXT_MAX : DEAL_FIELD_LONG_TEXT_MAX;
      const text = field.type === "text" ? value.trim().replace(/\s+/g, " ") : value.trim();
      if (text.length > max) return { ok: false, error: `${label} must be at most ${max} characters` };
      return { ok: true, value: text };
    }
    case "number":
      return parseNumberValue(value, label);
    case "money": {
      const amount = parseNumberValue(value, label);
      if (!amount.ok) return amount;
      return { ok: true, value: Math.round(amount.value * 100) / 100 };
    }
    case "date": {
      if (typeof value !== "string") return { ok: false, error: `${label} must be a date (YYYY-MM-DD)` };
      const date = parseDateOnly(value);
      return date ? { ok: true, value: date } : { ok: false, error: `${label} must be a date (YYYY-MM-DD)` };
    }
    case "url": {
      if (typeof value !== "string") return { ok: false, error: `${label} must be a link` };
      const url = normalizeUrl(value);
      return url ? { ok: true, value: url } : { ok: false, error: `${label} must be a web link (https://…)` };
    }
    case "select": {
      if (typeof value !== "string") return { ok: false, error: `${label} must be one of its options` };
      const options = field.config.options ?? [];
      const match = options.find((option) => option.toLowerCase() === value.trim().toLowerCase());
      return match ? { ok: true, value: match } : { ok: false, error: `${label} must be one of: ${options.join(", ")}` };
    }
  }
}

/** Is there a value (not missing, not null, not empty text)? */
export function hasDealFieldValue(value: unknown): boolean {
  return value !== undefined && value !== null && !(typeof value === "string" && !value.trim());
}

/** The record's values with only the keys that changed: from → to (null = empty). */
export function changedDealFieldValues(
  current: Record<string, unknown>,
  next: Record<string, DealFieldValue | null>,
): { from: Record<string, unknown>; to: Record<string, DealFieldValue | null> } {
  const from: Record<string, unknown> = {};
  const to: Record<string, DealFieldValue | null> = {};
  for (const [key, value] of Object.entries(next)) {
    const before = hasDealFieldValue(current[key]) ? current[key] : null;
    if (before === value) continue;
    from[key] = before;
    to[key] = value;
  }
  return { from, to };
}

// --- formatting ---------------------------------------------------------------------

/** ₹5,000 · ₹1,25,000.50 (Indian grouping for INR, the currency's own symbol otherwise). */
export function formatMoney(amount: number, currency: string = DEFAULT_DEAL_CURRENCY): string {
  const whole = Number.isInteger(amount);
  try {
    return new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", {
      style: "currency",
      currency,
      minimumFractionDigits: whole ? 0 : 2,
      maximumFractionDigits: whole ? 0 : 2,
    }).format(amount);
  } catch {
    return `${currency} ${amount}`;
  }
}

/** "2026-12-04" → "4 Dec 2026". */
export function formatDateOnly(value: string): string {
  const date = parseDateOnly(value);
  if (!date) return value;
  const [year, month, day] = date.split("-").map(Number);
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
    .format(new Date(Date.UTC(year!, month! - 1, day!)));
}

/** "https://shop.example.com/" → "shop.example.com". */
export function formatUrl(value: string): string {
  return value.replace(/^https?:\/\//i, "").replace(/\/$/, "");
}

/** A value as a person reads it; "" when empty. */
export function formatDealFieldValue(field: Pick<DealField, "type" | "config">, value: unknown): string {
  if (!hasDealFieldValue(value)) return "";
  switch (field.type) {
    case "money":
      return typeof value === "number" ? formatMoney(value, field.config.currency ?? DEFAULT_DEAL_CURRENCY) : String(value);
    case "number":
      return typeof value === "number" ? new Intl.NumberFormat("en-IN").format(value) : String(value);
    case "date":
      return typeof value === "string" ? formatDateOnly(value) : String(value);
    case "url":
      return typeof value === "string" ? formatUrl(value) : String(value);
    default:
      return String(value);
  }
}

/** Today's date "YYYY-MM-DD" in a time zone (a date field's stage fill). */
export function todayInTimeZone(timeZone: string, now: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
    const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
    return `${part("year")}-${part("month")}-${part("day")}`;
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

// --- days in stage ------------------------------------------------------------------

const DAY_MS = 86_400_000;

/** Whole days since the record entered its stage; null when unknown. */
export function daysInStage(stageEnteredAt: string | Date | null | undefined, now: Date = new Date()): number | null {
  if (!stageEnteredAt) return null;
  const entered = stageEnteredAt instanceof Date ? stageEnteredAt : new Date(stageEnteredAt);
  if (Number.isNaN(entered.getTime())) return null;
  return Math.max(0, Math.floor((now.getTime() - entered.getTime()) / DAY_MS));
}

/** "today", "1 day", "4 days". */
export function formatStageDays(days: number): string {
  if (days <= 0) return "today";
  return days === 1 ? "1 day" : `${days} days`;
}

/** "In Meeting done · 4 days". */
export function stageAgeLabel(stageName: string, days: number): string {
  return `In ${stageName} · ${formatStageDays(days)}`;
}

/** The Action required label of group `stuck`: "Stuck in Meeting done for 4 days". */
export function stuckLabel(stageName: string, days: number): string {
  return `Stuck in ${stageName} for ${days === 1 ? "1 day" : `${days} days`}`;
}

/** Past its stage's limit (the same rule as actionGroups.server.ts crmStuckSql, minus the task check). */
export function isPastStaleLimit(days: number | null, staleAfterDays: number | null | undefined): boolean {
  return days !== null && staleAfterDays != null && staleAfterDays > 0 && days >= staleAfterDays;
}
