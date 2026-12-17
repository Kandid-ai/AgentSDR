/**
 * What an inbound LinkedIn message says, for the LinkedIn inbox and the CRM.
 *
 * A reply can be only an attachment (a CV, a photo, a voice note) with no
 * text. The CRM refuses an empty reply, so such a reply used to fail on every
 * retry and never reach anyone. Attachments are named in brackets after the
 * text instead. Pure; reads Unipile's webhook payload fields.
 */

type WebhookAttachment = {
  attachment_type?: unknown;
  attachment_name?: unknown;
  type?: unknown;
  file_name?: unknown;
  voice_note?: unknown;
  attachment_url?: unknown;
  url?: unknown;
};

/**
 * Type names a shared profile card might arrive under. UNVERIFIED: no profile
 * card was in the webhook ledger on 17 Dec 2026 (only img/file/linkedin_post
 * seen), so the type list is a guess. A /in/<slug> link on any unknown
 * attachment type is treated as a profile as well.
 */
const PROFILE_TYPES = new Set(["linkedin_profile", "profile", "user_profile", "linkedin_user", "linkedin_member"]);

/** The public vanity slug in a LinkedIn profile URL; null for member URNs (ACoAA…) and non-profile links. */
const publicProfileSlug = (url: unknown): string | null => {
  if (typeof url !== "string") return null;
  const match = /linkedin\.com\/in\/([^/?#\s]+)/i.exec(url.trim());
  if (!match) return null;
  let slug = match[1];
  try { slug = decodeURIComponent(slug); } catch { /* keep raw */ }
  return /^ACo[A-Za-z0-9_-]{6,}$/.test(slug) ? null : slug;
};

const profileLabel = (name: string, url: unknown): string => {
  const slug = publicProfileSlug(url);
  if (!slug) return "[Shared a LinkedIn profile — link not visible]";
  return `[Shared a LinkedIn profile: ${name || slug} — https://www.linkedin.com/in/${encodeURIComponent(slug)}]`;
};

const attachmentLabel = (raw: unknown): string => {
  const a = (raw && typeof raw === "object" ? raw : {}) as WebhookAttachment;
  const type = typeof a.attachment_type === "string" ? a.attachment_type : typeof a.type === "string" ? a.type : "";
  const nameValue = typeof a.attachment_name === "string" ? a.attachment_name : typeof a.file_name === "string" ? a.file_name : "";
  const name = nameValue.trim();
  switch (type) {
    case "img":
      return "[Image]";
    case "video":
      return "[Video]";
    case "audio":
      return a.voice_note === true ? "[Voice message]" : "[Audio]";
    case "file":
      return name ? `[File: ${name}]` : "[File]";
    case "linkedin_post":
      return "[Shared a LinkedIn post]";
    default: {
      const url = a.attachment_url ?? a.url;
      if (PROFILE_TYPES.has(type) || publicProfileSlug(url)) return profileLabel(name, url);
      return name ? `[Attachment: ${name}]` : "[Attachment]";
    }
  }
};

/** The message text, with any attachments named after it; "" when it has neither. */
export const inboundMessageText = (message: unknown, attachments: unknown): string => {
  const text = typeof message === "string" ? message.trim() : "";
  const labels = Array.isArray(attachments) ? attachments.map(attachmentLabel) : [];
  if (!labels.length) return text;
  return text ? `${text}\n\n${labels.join("\n")}` : labels.join("\n");
};

/** When the person sent it (the payload's `timestamp`), or null if absent or unreadable. */
export const inboundMessageSentAt = (timestamp: unknown): Date | null => {
  if (typeof timestamp !== "string" || !timestamp) return null;
  const at = new Date(timestamp);
  return Number.isNaN(at.getTime()) ? null : at;
};

/**
 * People the sender @mentioned. LinkedIn shows "@Asha Menon" in the text; the
 * person behind it reaches us only in Unipile's `mentions` map
 * (`{"@Asha Menon": "<provider id>"}`, seen on 4 Dec 2026). A hand-off ("please
 * connect with @Asha Menon") is useless without their profile, so the webhook
 * resolves each one and the text carries the link (`withMentionLinks`).
 */
export type InboundMention = { name: string; providerId: string };

const MAX_MENTIONS = 5;

export const inboundMentions = (mentions: unknown): InboundMention[] => {
  if (!mentions || typeof mentions !== "object" || Array.isArray(mentions)) return [];
  const found: InboundMention[] = [];
  const seen = new Set<string>();
  for (const [label, value] of Object.entries(mentions as Record<string, unknown>)) {
    const providerId = typeof value === "string" ? value.trim() : "";
    const name = label.replace(/^@/, "").trim();
    if (!providerId || !name || seen.has(providerId)) continue;
    seen.add(providerId);
    found.push({ name, providerId });
    if (found.length >= MAX_MENTIONS) break;
  }
  return found;
};

/** A LinkedIn profile link for a vanity slug (or any id the caller wants linked). */
export const linkedinProfileUrl = (slugOrProviderId: string): string =>
  `https://www.linkedin.com/in/${encodeURIComponent(slugOrProviderId)}`;

/** The text with one "[Mentioned: <name> — <profile>]" line per mention, after any attachment labels. */
export const withMentionLinks = (text: string, mentions: Array<{ name: string; url: string | null }>): string => {
  const lines = mentions.map((mention) => `[Mentioned: ${mention.name} — ${mention.url || "profile not found"}]`);
  if (!lines.length) return text;
  return text ? `${text}\n\n${lines.join("\n")}` : lines.join("\n");
};
