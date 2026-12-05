/**
 * What the draft writer is told about the people a reply pointed us to
 * (crm_referrals, referrals.ts). Pure, client-safe; the query is in
 * drafts.ts (`withDraftReferrals`).
 *
 * A reply that refers someone still gets its own draft, to the person who
 * referred us: thank them, and ask for what we still need to reach the new
 * contact (an email, a phone number). The referred person is reached through
 * the referral's own outreach (a campaign), never by this draft. So the writer
 * sees who was referred, which ways to reach them we already have (never ask
 * for those again) and which we lack.
 */

export type DraftReferralChannel = "email" | "phone" | "linkedin";

export type DraftReferral = {
  name: string | null;
  role: string | null;
  company: string | null;
  /** Ways to reach them we already have: never ask for these. */
  known: DraftReferralChannel[];
  /** Email and phone we still lack: what the draft may ask for. */
  missing: Array<"email" | "phone">;
  /** The referrer asked not to be named to them. */
  referrerAnonymous: boolean;
  /** "started": a person already put them into outreach. */
  outreach: "not_started" | "started";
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
};

const present = (value: string | null | undefined) => Boolean(value?.trim());

/**
 * The referrals a draft is told about: those read from the message it answers,
 * not dismissed. Empty means the prompt says nothing about referrals.
 */
export function draftReferralsFrom(rows: readonly DraftReferralRow[]): DraftReferral[] {
  return rows
    .filter((row) => row.status === "pending" || row.status === "started")
    .map((row) => {
      const known: DraftReferralChannel[] = [];
      if (present(row.email)) known.push("email");
      if (present(row.phone)) known.push("phone");
      if (present(row.linkedinUrl)) known.push("linkedin");
      const missing: Array<"email" | "phone"> = [];
      if (!present(row.email)) missing.push("email");
      if (!present(row.phone)) missing.push("phone");
      return {
        name: row.name?.trim() || null,
        role: row.role?.trim() || null,
        company: row.companyName?.trim() || null,
        known,
        missing,
        referrerAnonymous: row.anonymous,
        outreach: row.status === "started" ? "started" as const : "not_started" as const,
      };
    });
}
