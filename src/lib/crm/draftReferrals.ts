/**
 * What the draft writer is told about the people a reply pointed us to
 * (crm_referrals, referrals.ts). Pure, client-safe; the query is in
 * drafts.ts (`withDraftReferrals`).
 *
 * A reply that refers someone still gets its own draft, to the person who
 * referred us. The referred person is reached through the referral's own
 * outreach (a campaign, or a lead with a call task), never by this draft.
 *
 * What the draft asks the referrer for is decided HERE, not by the model
 * (`referralAsk`), and asked once — the referrer's follow-ups do not chase it:
 * - a phone number: nothing (a person makes them a lead to call); only their
 *   name when we do not have it;
 * - an email: nothing on email (that thread is enough); on LinkedIn, their
 *   phone, since phone is quicker;
 * - a LinkedIn profile: their email or phone, beside the LinkedIn campaign;
 * - only a name or role: their email or phone (on LinkedIn, or their profile);
 * - only a team ("our marketing team"): a specific person, with their email
 *   or phone; a shared address (marketing@): a specific person;
 * - an out-of-office's contact, or a referral already made a lead: nothing.
 * When the contact came in a form we cannot read (a LinkedIn profile card, an
 * attachment such as a contact card, an @mention whose profile did not come
 * through), the draft says so and asks for it as text.
 */
import type { CrmReferralKind } from "./schema";

export type DraftReferralChannel = "email" | "phone" | "linkedin";

/** What the reply to the referrer asks for this referral; "nothing" means only thanks. */
export type ReferralAsk =
  | "nothing"
  | "name"
  | "phone"
  | "email_or_phone"
  | "email_phone_or_linkedin"
  | "a_specific_person"
  | "a_specific_person_with_email_or_phone";

/** A contact the referrer sent in a form the writer cannot read. */
export type UnreadableContact = "linkedin_profile_card" | "attachment";

export type DraftReferral = {
  name: string | null;
  role: string | null;
  company: string | null;
  kind: CrmReferralKind;
  /** Ways to reach them we already have: never ask for these. */
  known: DraftReferralChannel[];
  /** What this message asks the referrer for; "nothing" = thank them only. */
  ask: ReferralAsk;
  /** They @mentioned this person on LinkedIn but the profile did not come through. */
  profileNotFound: boolean;
  /** The referrer asked not to be named to them. */
  referrerAnonymous: boolean;
  /** "started": a person already put them into outreach; "lead_created": made a lead to call. */
  outreach: "not_started" | "started" | "lead_created";
};

export type DraftReferralRow = {
  name: string | null;
  email: string | null;
  phone: string | null;
  linkedinUrl: string | null;
  role: string | null;
  companyName: string | null;
  anonymous: boolean;
  status: string;
  kind?: CrmReferralKind | null;
  leadCreatedAt?: Date | string | null;
};

/** The message the draft answers: where the referral came in, and its text (with attachment labels). */
export type DraftReferralMessage = {
  channel: string | null;
  text: string | null;
};

const present = (value: string | null | undefined) => Boolean(value?.trim());

export type ReferralAskInput = {
  kind: CrmReferralKind;
  name: string | null;
  email: string | null;
  phone: string | null;
  linkedinUrl: string | null;
  leadCreated: boolean;
  /** The channel the referral came in on. */
  channel: string | null;
};

/** What to ask the referrer for one referral (see the header). */
export function referralAsk(input: ReferralAskInput): ReferralAsk {
  if (input.kind === "out_of_office" || input.leadCreated) return "nothing";
  if (input.kind === "shared_address") return "a_specific_person";
  const hasPhone = present(input.phone);
  const hasEmail = present(input.email);
  const hasLinkedin = present(input.linkedinUrl);
  if (input.kind === "team" && !present(input.name) && !hasPhone && !hasEmail && !hasLinkedin) {
    return "a_specific_person_with_email_or_phone";
  }
  if (hasPhone) return present(input.name) ? "nothing" : "name";
  if (hasEmail) return input.channel === "linkedin" ? "phone" : "nothing";
  if (hasLinkedin) return "email_or_phone";
  return input.channel === "linkedin" ? "email_phone_or_linkedin" : "email_or_phone";
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The LinkedIn webhook writes "[Mentioned: <name> — profile not found]" for an @mention it could not resolve. */
export function mentionProfileNotFound(name: string | null, text: string | null): boolean {
  if (!name?.trim() || !text) return false;
  const first = name.trim().split(/\s+/)[0];
  return new RegExp(`\\[Mentioned: ${escapeRegExp(first)}[^\\]]*— profile not found\\]`, "i").test(text);
}

/**
 * A contact sent in a form the writer cannot read, from the labels the
 * webhooks add to a message's text (inboundText.ts, gmail attachments).
 * Only asked about when the reply is about a referral (the caller decides).
 */
export function unreadableContactIn(text: string | null): UnreadableContact | null {
  if (!text) return null;
  if (/\[Shared a LinkedIn profile — link not visible\]/i.test(text)) return "linkedin_profile_card";
  if (/\[(?:Attachment|File)(?::[^\]]*)?\]/i.test(text)) return "attachment";
  return null;
}

/**
 * The referrals a draft is told about: those the message it answers named or
 * completed, not dismissed. Empty means the prompt says nothing about referrals.
 */
export function draftReferralsFrom(rows: readonly DraftReferralRow[], message: DraftReferralMessage = { channel: null, text: null }): DraftReferral[] {
  return rows
    .filter((row) => row.status === "pending" || row.status === "started")
    .map((row) => {
      const known: DraftReferralChannel[] = [];
      if (present(row.email)) known.push("email");
      if (present(row.phone)) known.push("phone");
      if (present(row.linkedinUrl)) known.push("linkedin");
      const name = row.name?.trim() || null;
      const kind = row.kind ?? "person";
      const leadCreated = Boolean(row.leadCreatedAt);
      const profileNotFound = !present(row.linkedinUrl) && mentionProfileNotFound(name, message.text);
      const ask = referralAsk({ kind, name, email: row.email, phone: row.phone, linkedinUrl: row.linkedinUrl, leadCreated, channel: message.channel });
      return {
        name,
        role: row.role?.trim() || null,
        company: row.companyName?.trim() || null,
        kind,
        known,
        // A profile that did not come through is not asked for again.
        ask: profileNotFound && ask === "email_phone_or_linkedin" ? "email_or_phone" as const : ask,
        profileNotFound,
        referrerAnonymous: row.anonymous,
        outreach: leadCreated ? "lead_created" as const : row.status === "started" ? "started" as const : "not_started" as const,
      };
    });
}
