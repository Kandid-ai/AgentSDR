/**
 * The pure half of referrals (server half: referrals.ts, referralExtract.ts):
 * when a reply is worth reading for them, the checks every contact the AI
 * read must pass before it is stored, request parsing, and row shaping.
 *
 * The AI only proposes. A contact is believed only when its email, phone or
 * profile URL is written in the reply (or its participants), exactly as the
 * CRM's draft recipients are (draftRecipients.ts).
 */
import { normalizePhone } from "@/lib/calls/phone";
import {
  CrmConfigurationValidationError,
  assertExactKeys,
  assertObject,
  parseUuid,
} from "./categories";
import type { Referral, ReferralChannel, ReferralEmailChoice, ReferralKind, ReferralUpdateRequest, ReferralCreateRequest, ReferralStartRequest } from "./referralTypes";
import { REFERRAL_CHANNELS } from "./referralTypes";

export const CONNECTED_TO_DIFFERENT_POC_KEY = "connected_to_different_poc";
/** They said they will send a contact ("Shall I share his email?", "I'll send asap") and have not yet. */
export const WILL_SHARE_CONTACT_KEY = "will_share_contact";

/**
 * Stages whose follow-ups ask the lead for a contact: starting or dismissing a
 * referral answers them, so the record stops asking. Keys must match the live
 * stage keys exactly — "did_not_connect_to_poc" was here instead of the real
 * key, and those leads were never released.
 */
export const ASK_FOR_CONTACT_STAGE_KEYS: readonly string[] = [
  CONNECTED_TO_DIFFERENT_POC_KEY,
  "did_not_connect_to_different_poc",
  WILL_SHARE_CONTACT_KEY,
  "left_company",
];

/** The classifier's out-of-office reading: a contact it names is kind "out_of_office". */
export const OUT_OF_OFFICE_KEY = "out_of_office";

/**
 * Words that point us to someone else ("speak to", "loop in", "handles
 * this", "my manager"). Cheap: they only decide whether the AI reads a reply
 * that carries no contact detail and was not classified as a referral.
 */
const POINTS_ELSEWHERE_PATTERN = /\b(?:(?:speak|talk|reach out|get in touch|connect|write|chat)\s+(?:to|with)|loop(?:ing|ed)?\s+in|cc(?:'?d|ed)?|copied|forward(?:ed|ing)?\s+(?:this|it|your)|handles?\s+(?:this|that|it|our|all)|in charge of|responsible for|(?:right|best|better)\s+person|point of contact|poc|my\s+(?:colleague|manager|boss|partner|founder|co-?founder|team)|our\s+(?:founder|co-?founder|ceo|cmo|coo|head|manager|marketing|growth|ecommerce|e-commerce|brand)\s*(?:team|head|manager|person)?)\b/i;

/** Labels the webhooks write for a contact the AI cannot read (inboundText.ts, gmail.ts). */
const CONTACT_LABEL_PATTERN = /\[(?:Mentioned:|Shared a LinkedIn profile|Attachment|File)/i;

/**
 * Team inboxes: an address whose local part names a function, not a person.
 * Outreach to one goes on a new thread, and the referrer is still asked for a
 * specific person (draftReferrals.ts).
 */
const SHARED_LOCAL_PARTS = new Set([
  "info", "hello", "hi", "contact", "contactus", "enquiry", "enquiries", "inquiry", "inquiries", "marketing", "sales",
  "support", "help", "helpdesk", "team", "admin", "office", "partnerships", "partnership", "partners", "partner",
  "business", "bd", "bizdev", "careers", "jobs", "hr", "media", "press", "pr", "care", "customercare", "customer",
  "cs", "service", "services", "accounts", "ops", "operations", "growth", "brand", "collab", "collabs",
  "collaborations", "collaboration", "ecommerce", "ecom", "digital", "social", "ads", "orders", "feedback", "mail",
  "connect", "founders", "management", "general", "queries", "query",
]);

export function isSharedAddress(email: string): boolean {
  const local = email.toLowerCase().split("@")[0]?.split("+")[0]?.replace(/[._-]/g, "") ?? "";
  return SHARED_LOCAL_PARTS.has(local);
}

const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}/gi;
const PHONE_PATTERN = /\+?\d[\d\s().-]{7,}\d/g;
const LINKEDIN_PATTERN = /linkedin\.com\/in\/([A-Za-z0-9\-_%]+)/gi;

const MAX_NAME = 200;
const MAX_CONTEXT = 600;

// --- finding candidates in text -------------------------------------------------

export function emailsIn(text: string): string[] {
  return [...new Set((text.match(EMAIL_PATTERN) ?? []).map((email) => email.toLowerCase().replace(/[.]+$/, "")))];
}

export function digitsOf(value: string): string {
  return value.replace(/\D/g, "");
}

/** Phone-like runs of 10 to 15 digits. */
export function phonesIn(text: string): string[] {
  return (text.match(PHONE_PATTERN) ?? []).map((run) => run.trim()).filter((run) => {
    const digits = digitsOf(run).length;
    return digits >= 10 && digits <= 15;
  });
}

/**
 * A member URN ("ACoAAD…", lowercased here) dressed as a profile link: what an
 * @mention we could not resolve carries. It opens the profile for a person but
 * is not a public identity, so a referral never keeps it (see leads/identity).
 */
export function isMemberUrnSlug(slug: string): boolean {
  return /^acoaa[a-z0-9_-]{15,}$/i.test(slug);
}

export function linkedinSlugsIn(text: string): string[] {
  const slugs: string[] = [];
  for (const match of text.matchAll(LINKEDIN_PATTERN)) slugs.push(decodeURIComponent(match[1]).toLowerCase());
  return [...new Set(slugs)];
}

/** The last ten digits: how two spellings of one number ("+91 95370 19872", "095370 19872") compare. */
function phoneTail(value: string): string {
  const digits = digitsOf(value);
  return digits.length > 10 ? digits.slice(-10) : digits;
}

export function sameDomain(email: string, domains: ReadonlySet<string>): boolean {
  const domain = email.split("@")[1]?.toLowerCase();
  return Boolean(domain) && domains.has(domain);
}

/** Who the reply is from and who we are: details that are never a referral. */
export type ReferralOwnIdentity = {
  email: string | null;
  phone: string | null;
  linkedinSlug: string | null;
  fullName: string | null;
  /** Our sending mailboxes and the addresses on the thread that are ours. */
  ourAddresses: readonly string[];
};

function ourDomains(identity: ReferralOwnIdentity): Set<string> {
  return new Set(identity.ourAddresses.map((address) => address.split("@")[1]?.toLowerCase()).filter((domain): domain is string => Boolean(domain)));
}

function isOurAddress(email: string, identity: ReferralOwnIdentity): boolean {
  return identity.ourAddresses.some((address) => address.toLowerCase() === email) || sameDomain(email, ourDomains(identity));
}

// --- when to read a reply ------------------------------------------------------

export type ReferralTriggerInput = {
  /** The classification's proposed or applied subcategory key. */
  subcategoryKey: string | null;
  /** The latest inbound text with quoted history removed. */
  text: string;
  own: ReferralOwnIdentity;
  /** Addresses copied on the reply that no earlier message of the thread carried. */
  newCc: readonly string[];
  /**
   * Addresses the reply is written TO that no earlier message carried: the
   * referrer wrote to the new contact and kept us in Bcc ("moving you to Bcc").
   */
  newTo?: readonly string[];
};

/** True when the reply is worth the AI's read. Cheap: no model call. */
export function shouldExtractReferrals(input: ReferralTriggerInput): boolean {
  if (input.subcategoryKey && ASK_FOR_CONTACT_STAGE_KEYS.includes(input.subcategoryKey)) return true;
  const own = input.own;
  if ([...input.newCc, ...(input.newTo ?? [])].some((email) => email !== own.email && !isOurAddress(email, own))) return true;
  if (CONTACT_LABEL_PATTERN.test(input.text) || POINTS_ELSEWHERE_PATTERN.test(input.text)) return true;
  if (emailsIn(input.text).some((email) => email !== own.email && !isOurAddress(email, own))) return true;
  const ownTail = own.phone ? phoneTail(own.phone) : null;
  if (phonesIn(input.text).some((phone) => phoneTail(phone) !== ownTail)) return true;
  return linkedinSlugsIn(input.text).some((slug) => slug !== own.linkedinSlug);
}

/** Addresses copied on the latest inbound that no earlier message of the thread carried (from, to or cc). */
export function newCcParticipants(
  latest: { cc: readonly string[] } | undefined,
  earlier: readonly { from: string | null; to: readonly string[]; cc: readonly string[] }[],
): string[] {
  if (!latest) return [];
  const seen = new Set<string>();
  for (const message of earlier) {
    if (message.from) seen.add(message.from.toLowerCase());
    for (const address of [...message.to, ...message.cc]) seen.add(address.toLowerCase());
  }
  return [...new Set(latest.cc.map((address) => address.toLowerCase()))].filter((address) => !seen.has(address));
}

/** Addresses the latest inbound is written to that no earlier message of the thread carried (from, to or cc). */
export function newToParticipants(
  latest: { to: readonly string[] } | undefined,
  earlier: readonly { from: string | null; to: readonly string[]; cc: readonly string[] }[],
): string[] {
  return latest ? newCcParticipants({ cc: latest.to }, earlier) : [];
}

// --- validating what the AI read -----------------------------------------------

/** One contact as the AI answers it: every field nullable. */
export type ExtractedReferral = {
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  linkedinUrl?: string | null;
  role?: string | null;
  companyName?: string | null;
  context?: string | null;
  anonymous?: boolean | null;
  kind?: string | null;
};

export type ValidReferral = {
  name: string | null;
  email: string | null;
  phone: string | null;
  linkedinUrl: string | null;
  role: string | null;
  companyName: string | null;
  context: string | null;
  anonymous: boolean;
  kind: ReferralKind;
};

export type ReferralValidationContext = {
  /** The latest inbound text with quoted history removed. */
  text: string;
  /** Emails on the message's from / to / cc. */
  participants: readonly string[];
  own: ReferralOwnIdentity;
  /** The organization's default phone country, for numbers written without a +. */
  phoneCountry?: string;
  /** The reply was read as an out-of-office notice: whoever it names is that kind of contact. */
  outOfOffice?: boolean;
};

const AI_KINDS: readonly ReferralKind[] = ["person", "team", "replacement", "out_of_office"];

const GENERIC_TEAM_WORDS = new Set(["team", "teams", "department", "dept", "folks", "people", "group", "the", "our", "and", "for", "who", "guys"]);

/** A role or team the AI read is believed when one of its telling words ("marketing", not "team") is written in the reply. */
function roleAppearsIn(role: string, text: string): boolean {
  const haystack = text.toLowerCase();
  const words = role.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length >= 2);
  const telling = words.filter((word) => !GENERIC_TEAM_WORDS.has(word));
  if (!telling.length) return haystack.includes(role.toLowerCase().trim());
  return telling.some((word) => haystack.includes(word));
}

function clip(value: string | null | undefined, max: number): string | null {
  const clean = value?.replace(/\s+/g, " ").trim();
  return clean ? clean.slice(0, max) : null;
}

function nameAppearsIn(name: string, text: string): boolean {
  const haystack = text.toLowerCase().replace(/\s+/g, " ");
  const needle = name.toLowerCase().replace(/\s+/g, " ").trim();
  if (needle.length >= 2 && haystack.includes(needle)) return true;
  const first = needle.split(" ")[0];
  return Boolean(first) && first.length >= 3 && new RegExp(`\\b${first.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(haystack);
}

function linkedinUrlFromSlug(slug: string): string {
  return `https://www.linkedin.com/in/${slug}`;
}

/**
 * Keeps the contacts the reply actually supports. An email must be written in
 * the reply or on its participants; a phone's digits and a LinkedIn profile
 * must be in its text; the sender's own and our own details drop the whole
 * entry (the model confused who was who); a name alone is believed only when
 * the reply says it.
 */
export function validateExtractedReferrals(items: readonly ExtractedReferral[], context: ReferralValidationContext): ValidReferral[] {
  const text = context.text;
  const lowerText = text.toLowerCase();
  const textDigits = digitsOf(text);
  const participants = new Set(context.participants.map((address) => address.toLowerCase()));
  const own = context.own;
  const ownTail = own.phone ? phoneTail(own.phone) : null;
  const ownName = own.fullName?.trim().toLowerCase() ?? null;
  const written = new Set(emailsIn(text));
  const slugsInText = new Set(linkedinSlugsIn(text));
  const kept: ValidReferral[] = [];
  const seen = new Set<string>();

  for (const item of items) {
    const name = clip(item.name, MAX_NAME);
    let email: string | null = null;
    let phone: string | null = null;
    let linkedinUrl: string | null = null;
    let reject = false;

    const rawEmail = item.email?.trim().toLowerCase().replace(/^mailto:/, "") || null;
    if (rawEmail) {
      const valid = emailsIn(rawEmail)[0] === rawEmail;
      if (valid && (written.has(rawEmail) || participants.has(rawEmail) || lowerText.includes(rawEmail))) {
        if (rawEmail === own.email || isOurAddress(rawEmail, own)) reject = true;
        else email = rawEmail;
      }
    }

    const rawPhone = item.phone?.trim() || null;
    if (rawPhone) {
      const digits = digitsOf(rawPhone);
      if (digits.length >= 7 && digits.length <= 15 && textDigits.includes(digits.length >= 10 ? digits.slice(-10) : digits)) {
        if (ownTail && phoneTail(rawPhone) === ownTail) reject = true;
        else phone = normalizePhone(rawPhone, context.phoneCountry) ?? rawPhone.slice(0, 40);
      }
    }

    const rawLinkedin = item.linkedinUrl?.trim() || null;
    if (rawLinkedin) {
      const slug = linkedinSlugsIn(rawLinkedin)[0];
      if (slug && slugsInText.has(slug) && !isMemberUrnSlug(slug)) {
        if (slug === own.linkedinSlug) reject = true;
        else linkedinUrl = linkedinUrlFromSlug(slug);
      }
    }

    if (reject) continue;
    const role = clip(item.role, MAX_NAME);
    let kind: ReferralKind = AI_KINDS.includes(item.kind as ReferralKind) ? item.kind as ReferralKind : "person";
    const nameBelieved = Boolean(name && nameAppearsIn(name, text) && !(ownName && name.toLowerCase() === ownName));
    if (!email && !phone && !linkedinUrl && !nameBelieved) {
      // Only a team ("speak to our marketing team"): kept without a name, so
      // the referrer is asked for a specific person.
      if (kind !== "team" || !role || !roleAppearsIn(role, text)) continue;
    }
    if (kind === "team" && (nameBelieved || email || phone || linkedinUrl)) kind = "person";
    if (context.outOfOffice) kind = "out_of_office";
    if (email && isSharedAddress(email)) kind = "shared_address";
    const keptName = email || phone || linkedinUrl ? name : nameBelieved ? name : null;

    const key = email ?? (phone ? `p:${phoneTail(phone)}` : linkedinUrl ?? (keptName ? `n:${keptName.toLowerCase()}` : `r:${role?.toLowerCase()}`));
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push({
      name: keptName,
      email,
      phone,
      linkedinUrl,
      role,
      companyName: clip(item.companyName, MAX_NAME),
      context: clip(item.context, MAX_CONTEXT),
      anonymous: item.anonymous === true,
      kind,
    });
  }
  return kept;
}

/** Parses the model's tool arguments; throws on anything that is not the schema's shape. */
export function parseExtractionOutput(text: string): ExtractedReferral[] {
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== "object" || !Array.isArray((value as { referrals?: unknown }).referrals)) {
    throw new Error("Referral extraction must return { referrals: [...] }");
  }
  return (value as { referrals: unknown[] }).referrals.flatMap((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
    const r = entry as Record<string, unknown>;
    const str = (key: string) => (typeof r[key] === "string" ? (r[key] as string) : null);
    return [{
      name: str("name"),
      email: str("email"),
      phone: str("phone"),
      linkedinUrl: str("linkedinUrl"),
      role: str("role"),
      companyName: str("companyName"),
      context: str("context"),
      anonymous: r.anonymous === true,
      kind: str("kind"),
    }];
  });
}

export function referralExtractionJsonSchema(): Record<string, unknown> {
  const nullableText = { anyOf: [{ type: "string", maxLength: 600 }, { type: "null" }] };
  return {
    type: "object",
    additionalProperties: false,
    required: ["referrals"],
    properties: {
      referrals: {
        type: "array",
        maxItems: 5,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["name", "email", "phone", "linkedinUrl", "role", "companyName", "context", "anonymous", "kind"],
          properties: {
            name: nullableText,
            email: nullableText,
            phone: nullableText,
            linkedinUrl: nullableText,
            role: nullableText,
            companyName: nullableText,
            context: nullableText,
            anonymous: { type: "boolean" },
            kind: { type: "string", enum: [...AI_KINDS] },
          },
        },
      },
    },
  };
}

// --- request parsing -----------------------------------------------------------

type EditableKey = "name" | "email" | "phone" | "linkedinUrl" | "role" | "companyName";
const EDITABLE_KEYS: readonly EditableKey[] = ["name", "email", "phone", "linkedinUrl", "role", "companyName"];
const KEY_LIMITS: Record<EditableKey, number> = { name: 200, email: 320, phone: 40, linkedinUrl: 500, role: 200, companyName: 200 };

function optionalField(value: unknown, key: EditableKey): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") throw new CrmConfigurationValidationError(`${key} must be a string or null`);
  const clean = value.trim();
  if (clean.length > KEY_LIMITS[key]) throw new CrmConfigurationValidationError(`${key} must be at most ${KEY_LIMITS[key]} characters`);
  if (!clean) return null;
  if (key === "email") {
    const email = clean.toLowerCase();
    if (emailsIn(email)[0] !== email) throw new CrmConfigurationValidationError("email is not a valid address");
    return email;
  }
  if (key === "linkedinUrl") {
    const slug = linkedinSlugsIn(clean)[0];
    if (!slug) throw new CrmConfigurationValidationError("linkedinUrl must be a linkedin.com/in/ profile address");
    return linkedinUrlFromSlug(slug);
  }
  if (key === "phone" && digitsOf(clean).length < 7) throw new CrmConfigurationValidationError("phone is not a valid number");
  return clean;
}

function hasContact(value: Partial<Record<EditableKey, string | null | undefined>>): boolean {
  return Boolean(value.name || value.email || value.phone || value.linkedinUrl);
}

export type ReferralFieldChanges = Partial<Record<EditableKey, string | null>> & { anonymous?: boolean };

/** PATCH body: any of the editable fields; null clears one. Whether something still identifies them is checked against the stored row. */
export function parseReferralUpdate(value: unknown): ReferralFieldChanges {
  assertObject(value);
  assertExactKeys(value, [...EDITABLE_KEYS, "anonymous"]);
  const changes: ReferralFieldChanges = {};
  for (const key of EDITABLE_KEYS) {
    const parsed = optionalField(value[key], key);
    if (parsed !== undefined) changes[key] = parsed;
  }
  if (value.anonymous !== undefined) {
    if (typeof value.anonymous !== "boolean") throw new CrmConfigurationValidationError("anonymous must be a boolean");
    changes.anonymous = value.anonymous;
  }
  if (Object.keys(changes).length === 0) throw new CrmConfigurationValidationError("Nothing to update");
  return changes satisfies ReferralUpdateRequest;
}

/** POST body of a manual add: name, email, phone and linkedinUrl (null when not known), optional role, companyName, anonymous. */
export function parseReferralCreate(value: unknown): Required<Pick<ValidReferral, "name" | "email" | "phone" | "linkedinUrl" | "anonymous">> & Pick<ValidReferral, "role" | "companyName"> {
  assertObject(value);
  assertExactKeys(value, [...EDITABLE_KEYS, "anonymous"]);
  const fields = {
    name: optionalField(value.name, "name") ?? null,
    email: optionalField(value.email, "email") ?? null,
    phone: optionalField(value.phone, "phone") ?? null,
    linkedinUrl: optionalField(value.linkedinUrl, "linkedinUrl") ?? null,
    role: optionalField(value.role, "role") ?? null,
    companyName: optionalField(value.companyName, "companyName") ?? null,
  };
  if (value.anonymous !== undefined && typeof value.anonymous !== "boolean") throw new CrmConfigurationValidationError("anonymous must be a boolean");
  if (!hasContact(fields)) throw new CrmConfigurationValidationError("Give at least a name, email, phone or LinkedIn profile");
  const request: ReferralCreateRequest = { ...fields, anonymous: value.anonymous === true };
  return { ...fields, anonymous: request.anonymous === true };
}

export function referralStillIdentified(row: Pick<Referral, "name" | "email" | "phone" | "linkedinUrl">, changes: ReferralFieldChanges): boolean {
  return hasContact({
    name: "name" in changes ? changes.name : row.name,
    email: "email" in changes ? changes.email : row.email,
    phone: "phone" in changes ? changes.phone : row.phone,
    linkedinUrl: "linkedinUrl" in changes ? changes.linkedinUrl : row.linkedinUrl,
  });
}

/** POST /start body: { channels: { email?: campaignId, … } }; at least one. */
export function parseReferralStart(value: unknown): { channels: Partial<Record<ReferralChannel, string>>; email: ReferralEmailChoice } {
  assertObject(value);
  assertExactKeys(value, ["channels", "email"]);
  assertObject(value.channels, "channels");
  assertExactKeys(value.channels, REFERRAL_CHANNELS);
  const channels: Partial<Record<ReferralChannel, string>> = {};
  for (const channel of REFERRAL_CHANNELS) {
    const campaignId = value.channels[channel];
    if (campaignId === undefined || campaignId === null) continue;
    channels[channel] = parseUuidOrId(campaignId, `channels.${channel}`, channel);
  }
  if (Object.keys(channels).length === 0) throw new CrmConfigurationValidationError("Choose a campaign for at least one channel");
  const email: ReferralEmailChoice = { sameMailbox: false, sameThread: false, ccReferrer: false, bccReferrer: false };
  if (value.email !== undefined) {
    assertObject(value.email, "email");
    assertExactKeys(value.email, ["sameMailbox", "sameThread", "ccReferrer", "bccReferrer"]);
    for (const key of ["sameMailbox", "sameThread", "ccReferrer", "bccReferrer"] as const) {
      const flag = value.email[key];
      if (flag === undefined) continue;
      if (typeof flag !== "boolean") throw new CrmConfigurationValidationError(`email.${key} must be true or false`);
      email[key] = flag;
    }
  }
  // A Gmail thread lives in one mailbox: replying on it means sending from it.
  if (email.sameThread) email.sameMailbox = true;
  if (email.ccReferrer && email.bccReferrer) throw new CrmConfigurationValidationError("Copy the referrer in Cc or in Bcc, not both");
  return { channels: channels satisfies ReferralStartRequest["channels"], email };
}

/** LinkedIn campaign ids are cuids (text), the others UUIDs. */
function parseUuidOrId(value: unknown, label: string, channel: ReferralChannel): string {
  if (channel === "linkedin") {
    if (typeof value !== "string" || !/^[A-Za-z0-9_-]{8,64}$/.test(value)) throw new CrmConfigurationValidationError(`${label} must be a campaign id`);
    return value;
  }
  return parseUuid(value, label);
}

// --- shaping -------------------------------------------------------------------

/**
 * Merge fields every channel's templates can use for a referred lead
 * (people.raw): {{referrerName}}, {{referrerFirstName}} (left out when the
 * referrer asked not to be named, so a template's fallback shows instead:
 * `{{referrerFirstName|A colleague}}`), {{referrerCompany}} and
 * {{referrerBrand}}: the brand our outreach to the referrer was about (their
 * own `emailName`, the brand column this organization's imports carry), else
 * their company's name.
 */
export function referralMergeFields(input: {
  referrerName: string | null;
  referrerFirstName: string | null;
  referrerCompany: string | null;
  referrerBrand?: string | null;
  referrerPersonId: string;
  anonymous: boolean;
}): Record<string, string> {
  const fields: Record<string, string> = { referredByPersonId: input.referrerPersonId };
  if (!input.anonymous) {
    if (input.referrerName) fields.referrerName = input.referrerName;
    if (input.referrerFirstName) fields.referrerFirstName = input.referrerFirstName;
  }
  if (input.referrerCompany) fields.referrerCompany = input.referrerCompany;
  const brand = input.referrerBrand?.trim() || input.referrerCompany;
  if (brand) fields.referrerBrand = brand;
  return fields;
}

type ReferralRowShape = {
  id: string;
  crmRecordId: string;
  referrerPersonId: string;
  sourceMessageId: string | null;
  name: string | null;
  email: string | null;
  phone: string | null;
  linkedinUrl: string | null;
  role: string | null;
  companyName: string | null;
  context: string | null;
  anonymous: boolean;
  kind?: Referral["kind"] | null;
  status: Referral["status"];
  source: Referral["source"];
  referredPersonId: string | null;
  channels: Record<string, unknown> | null;
  decidedBy: string | null;
  decidedAt: Date | null;
  leadCreatedAt?: Date | null;
  createdAt: Date;
};

export function referralFromRow(row: ReferralRowShape): Referral {
  return {
    id: row.id,
    crmRecordId: row.crmRecordId,
    referrerPersonId: row.referrerPersonId,
    sourceMessageId: row.sourceMessageId,
    name: row.name,
    email: row.email,
    phone: row.phone,
    linkedinUrl: row.linkedinUrl,
    role: row.role,
    companyName: row.companyName,
    context: row.context,
    anonymous: row.anonymous,
    kind: row.kind ?? "person",
    status: row.status,
    source: row.source,
    referredPersonId: row.referredPersonId,
    channels: row.channels as Referral["channels"],
    decidedBy: row.decidedBy,
    decidedAt: row.decidedAt?.toISOString() ?? null,
    leadCreatedAt: row.leadCreatedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

/** A campaign is pre-selected for a referral when its name says so. */
export function isSuggestedReferralCampaign(name: string): boolean {
  return /referr/i.test(name);
}

// --- one referral per person ---------------------------------------------------

/** What an earlier referral on the same record holds, for matching a newly read one. */
export type ExistingReferral = {
  id: string;
  status: Referral["status"];
  name: string | null;
  email: string | null;
  phone: string | null;
  linkedinUrl: string | null;
  role: string | null;
  companyName: string | null;
  context: string | null;
  kind?: ReferralKind | null;
};

export type ReferralMatch =
  /** Not seen before on this record: store it. */
  | { kind: "new" }
  /** Already decided (started or dismissed): store nothing, ask nothing. */
  | { kind: "decided"; id: string }
  /** Still pending: fill in what it lacks (empty when it adds nothing). */
  | { kind: "pending"; id: string; fill: Partial<Pick<ValidReferral, "name" | "email" | "phone" | "linkedinUrl" | "role" | "companyName" | "context" | "kind">> };

function nameTokens(name: string | null): string[] {
  return (name ?? "").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
}

/** "Akib" and "Akib Malik" are one person; "Akib Malik" and "Akib Khan" are not. */
function namesAgree(a: string | null, b: string | null): boolean {
  const left = nameTokens(a);
  const right = nameTokens(b);
  if (!left.length || !right.length) return false;
  if (left.join(" ") === right.join(" ")) return true;
  const [shorter, longer] = left.length <= right.length ? [left, right] : [right, left];
  return shorter.length === 1 && shorter[0].length >= 3 && longer[0] === shorter[0];
}

function slugOf(url: string | null): string | null {
  return url ? linkedinSlugsIn(url)[0] ?? null : null;
}

/** Two contacts that carry the same kind of detail with different values are different people. */
function detailsConflict(a: ValidReferral | ExistingReferral, b: ValidReferral | ExistingReferral): boolean {
  if (a.email && b.email && a.email.toLowerCase() !== b.email.toLowerCase()) return true;
  if (a.phone && b.phone && phoneTail(a.phone) !== phoneTail(b.phone)) return true;
  const slugA = slugOf(a.linkedinUrl);
  const slugB = slugOf(b.linkedinUrl);
  return Boolean(slugA && slugB && slugA !== slugB);
}

function sameContact(item: ValidReferral, row: ExistingReferral): boolean {
  if (item.email && row.email && item.email.toLowerCase() === row.email.toLowerCase()) return true;
  if (item.phone && row.phone && phoneTail(item.phone) === phoneTail(row.phone)) return true;
  const slug = slugOf(item.linkedinUrl);
  if (slug && slug === slugOf(row.linkedinUrl)) return true;
  return namesAgree(item.name, row.name) && !detailsConflict(item, row);
}

function hasDetail(row: ValidReferral | ExistingReferral): boolean {
  return Boolean(row.email || row.phone || row.linkedinUrl);
}

/**
 * Whether a contact read from a new reply is someone this record already has a
 * referral for. People send a name in one message and the number in the next;
 * each used to become its own referral, so half of all dismissals were copies.
 * Matches on the same email, phone or LinkedIn profile, or an agreeing name
 * with no conflicting detail. A detail sent with no name ("+91 98201 13368")
 * joins the record's one pending referral that has a name and no details yet.
 */
export function matchExistingReferral(item: ValidReferral, existing: readonly ExistingReferral[]): ReferralMatch {
  const matches = existing.filter((row) => sameContact(item, row));
  let row = matches.find((candidate) => candidate.status === "pending") ?? matches[0];
  if (!row && !item.name && hasDetail(item)) {
    const waiting = existing.filter((candidate) => candidate.status === "pending" && candidate.name && !hasDetail(candidate));
    if (waiting.length === 1) row = waiting[0];
  }
  // "Speak to our marketing team" then "it's Priya, priya@…": the person
  // answers the record's one pending team referral instead of adding another.
  let upgradesTeam = false;
  if (!row && item.kind !== "team" && (item.name || hasDetail(item))) {
    const teams = existing.filter((candidate) => candidate.status === "pending" && candidate.kind === "team" && !candidate.name && !hasDetail(candidate));
    if (teams.length === 1) {
      row = teams[0];
      upgradesTeam = true;
    }
  }
  if (!row) return { kind: "new" };
  if (row.status !== "pending") return { kind: "decided", id: row.id };

  const fill: Extract<ReferralMatch, { kind: "pending" }>["fill"] = {};
  if (item.name && (!row.name || (nameTokens(item.name).length > nameTokens(row.name).length && namesAgree(item.name, row.name)))) fill.name = item.name;
  if (item.email && !row.email) fill.email = item.email;
  if (item.phone && !row.phone) fill.phone = item.phone;
  if (item.linkedinUrl && !row.linkedinUrl) fill.linkedinUrl = item.linkedinUrl;
  if (item.role && !row.role) fill.role = item.role;
  if (item.companyName && !row.companyName) fill.companyName = item.companyName;
  if (item.context && !row.context) fill.context = item.context;
  if (upgradesTeam) {
    fill.kind = item.kind;
    if (item.context) fill.context = item.context;
  }
  return { kind: "pending", id: row.id, fill };
}
