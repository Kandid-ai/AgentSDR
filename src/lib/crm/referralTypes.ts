/**
 * A referral: a lead's reply named someone else to talk to ("speak to Arjun,
 * arjun@brand.in, he runs our ads"). Client-safe shapes shared by the API,
 * the Action required list and the record's Referral card.
 *
 * Flow: the AI reads the contact out of the reply (only details that appear in
 * it) → the referrer's record sits in Action required, group "referral" → a
 * person checks the contact and starts outreach (the referred person becomes a
 * lead of their own and is enrolled in the chosen campaign per channel) or
 * dismisses it. Server half: referrals.ts.
 *
 * Email always runs from the chosen campaign. Three options decide how its
 * emails go out to the referred person (each offered only when possible):
 * from the mailbox that emailed the referrer, as replies on the referrer's
 * own Gmail thread (which also means that mailbox), and with the referrer in
 * Cc or Bcc. They are stored on the campaign lead (outreach_leads.reply_thread,
 * cc_emails / bcc_emails, a pinned mailbox_id) and every step honours them.
 */

export const REFERRAL_STATUSES = ["pending", "started", "dismissed"] as const;
export type ReferralStatus = (typeof REFERRAL_STATUSES)[number];

/**
 * What a reply pointed us to: a person; only a team ("speak to our marketing
 * team", no name yet); a shared inbox (marketing@, decided by the address, not
 * the AI); someone who took over from a person who left; or a contact named in
 * an out-of-office notice.
 */
export const REFERRAL_KINDS = ["person", "team", "shared_address", "replacement", "out_of_office"] as const;
export type ReferralKind = (typeof REFERRAL_KINDS)[number];

export const REFERRAL_CHANNELS = ["email", "whatsapp", "linkedin", "call"] as const;
export type ReferralChannel = (typeof REFERRAL_CHANNELS)[number];

export const REFERRAL_CHANNEL_LABELS: Record<ReferralChannel, string> = {
  email: "Email",
  whatsapp: "WhatsApp",
  linkedin: "LinkedIn",
  call: "AI call",
};

/** What a referral needs for each channel to be possible at all. */
export function referralChannelAvailable(
  referral: Pick<Referral, "email" | "phone" | "linkedinUrl">,
  channel: ReferralChannel,
): boolean {
  if (channel === "email") return Boolean(referral.email);
  if (channel === "linkedin") return Boolean(referral.linkedinUrl);
  return Boolean(referral.phone);
}

/**
 * A referral we can only phone (a number, no email, no LinkedIn): instead of a
 * campaign it becomes a lead with a "Call them" task ("Create lead",
 * POST /api/crm/referrals/:id/create-lead).
 */
export function referralCanCreateLead(referral: Pick<Referral, "email" | "phone" | "linkedinUrl">): boolean {
  return Boolean(referral.phone?.trim()) && !referral.email?.trim() && !referral.linkedinUrl?.trim();
}

/**
 * The channels the referral box ticks for a referral: email when it has an
 * email, LinkedIn when it has a profile. WhatsApp and AI call are never
 * pre-selected (a person may still pick them).
 */
export function referralDefaultChannels(referral: Pick<Referral, "email" | "phone" | "linkedinUrl">): ReferralChannel[] {
  return (["email", "linkedin"] as const).filter((channel) => referralChannelAvailable(referral, channel));
}

/**
 * Whether email to this kind of referral replies on the referrer's thread by
 * default: not for a shared inbox (marketing@) or someone who replaced the
 * person we wrote to, who get a thread of their own.
 */
export function referralThreadByDefault(kind: ReferralKind | undefined): boolean {
  return kind !== "shared_address" && kind !== "replacement";
}

/** The email options the referral box starts with: every option the referral allows, but the thread only where referralThreadByDefault. */
export function referralDefaultEmailChoice(
  referral: Pick<Referral, "kind"> & { emailOptions?: ReferralEmailOptions | null },
): ReferralEmailChoice {
  const options = referral.emailOptions ?? null;
  return {
    sameMailbox: Boolean(options?.mailbox),
    sameThread: Boolean(options?.threadSubject) && referralThreadByDefault(referral.kind),
    ccReferrer: Boolean(options?.referrerEmail),
    bccReferrer: false,
  };
}

/** A short note for the referral box about what kind of referral it is; null for a plain person. */
export function referralKindHint(kind: ReferralKind | undefined): string | null {
  if (kind === "team") return "Team only — waiting for a specific person";
  if (kind === "shared_address") return "Shared inbox";
  if (kind === "replacement") return "Replacement";
  if (kind === "out_of_office") return "From an out-of-office";
  return null;
}

/**
 * Whether starting this referral answers the referrer's "who should we talk
 * to?": a shared inbox does not (they keep being asked for a specific person).
 */
export function referralSettlesAskForContact(kind: ReferralKind | undefined): boolean {
  return kind !== "shared_address";
}

export const REFERRAL_CALL_TASK_TITLE_MAX = 200;
export const REFERRAL_CALL_TASK_NOTES_MAX = 4_000;

/**
 * The rep task "Create lead" adds on the referred person's record: who to call
 * and who sent us, the number as a tel: link (the form phoneFromTaskNotes
 * reads), and the sentence that named them. `phoneDisplay` is the number as
 * people read it ("+91 98765 43210").
 */
export function referralCallTask(input: {
  name: string | null;
  phone: string;
  phoneDisplay?: string | null;
  referrerName: string | null;
  context: string | null;
}): { title: string; notes: string } {
  const shown = input.phoneDisplay?.trim() || input.phone;
  const who = input.name?.trim() || shown;
  const title = `Call ${who}${input.referrerName?.trim() ? ` — referred by ${input.referrerName.trim()}` : " — referral"}`;
  const lines = [`Call ${shown}: tel:${input.phone.replace(/[^\d+]/g, "")}`];
  const context = input.context?.replace(/\s+/g, " ").trim();
  if (context) lines.push(`${input.referrerName?.trim() ? `${input.referrerName.trim()} wrote` : "The referral"}: "${context}"`);
  return { title: clip(title, REFERRAL_CALL_TASK_TITLE_MAX), notes: clip(lines.join("\n\n"), REFERRAL_CALL_TASK_NOTES_MAX) };
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

/** How the referred person's campaign emails may go out, as far as the referral allows (null = not possible). */
export type ReferralEmailOptions = {
  /** The mailbox that last emailed the referrer (connected). */
  mailbox: string | null;
  /** The referrer's own email thread, in that mailbox: its subject. Null for anonymous referrals and when there is none. */
  threadSubject: string | null;
  /** The referrer's address to Cc or Bcc. Null for anonymous referrals. */
  referrerEmail: string | null;
  referrerName: string | null;
};

/** What the person chose in the referral box for email. Same thread implies same mailbox; Cc and Bcc exclude each other. */
export type ReferralEmailChoice = { sameMailbox: boolean; sameThread: boolean; ccReferrer: boolean; bccReferrer: boolean };

export type ReferralChannelResult = {
  campaignId: string;
  campaignName: string;
  /** "enrolled", or why not ("already in this campaign", "suppressed", …). */
  outcome: "enrolled" | "skipped" | "failed";
  message: string | null;
};

export type Referral = {
  id: string;
  /** The referrer's CRM record. */
  crmRecordId: string;
  referrerPersonId: string;
  sourceMessageId: string | null;
  name: string | null;
  email: string | null;
  /** E.164 once normalized; as written when it could not be. */
  phone: string | null;
  linkedinUrl: string | null;
  role: string | null;
  companyName: string | null;
  /** The sentence of the reply that names them, for the person checking it. */
  context: string | null;
  /** The referrer asked not to be named to them. */
  anonymous: boolean;
  kind: ReferralKind;
  status: ReferralStatus;
  source: "ai" | "human";
  /** The lead created for them once outreach started. */
  referredPersonId: string | null;
  channels: Partial<Record<ReferralChannel, ReferralChannelResult>> | null;
  decidedBy: string | null;
  decidedAt: string | null;
  /** Started as a lead with a "Call them" task instead of a campaign (phone-only referrals). */
  leadCreatedAt: string | null;
  createdAt: string;
  /** For a pending referral: which email options are possible (see the header). */
  emailOptions?: ReferralEmailOptions | null;
};

/** PATCH /api/crm/referrals/:id — edit a pending referral. */
export type ReferralUpdateRequest = Partial<Pick<Referral, "name" | "email" | "phone" | "linkedinUrl" | "role" | "companyName" | "anonymous">>;

/** POST /api/crm/records/:id/referrals — a person adds one the AI missed. */
export type ReferralCreateRequest = Pick<Referral, "name" | "email" | "phone" | "linkedinUrl"> & Partial<Pick<Referral, "role" | "companyName" | "anonymous">>;

/** POST /api/crm/referrals/:id/start — campaign per channel; omitted channels are not used. `email`: how its emails go out (default: none of the options). */
export type ReferralStartRequest = { channels: Partial<Record<ReferralChannel, string>>; email?: Partial<ReferralEmailChoice> };
export type ReferralStartResponse = {
  referral: Referral;
  person: { id: string; name: string | null };
  results: Partial<Record<ReferralChannel, ReferralChannelResult>>;
};

/** POST /api/crm/referrals/:id/create-lead (no body) — a phone-only referral becomes a lead with a "Call them" task on its record. */
export type ReferralCreateLeadResponse = {
  referral: Referral;
  person: { id: string; name: string | null };
  /** The referred person's CRM record (found in any pipeline, else new in the default one). */
  recordId: string;
  taskId: string;
};

/** GET /api/crm/referrals/targets — campaigns a referral can be enrolled in, per channel. */
export type ReferralTarget = { id: string; name: string; status: string; suggested: boolean };
export type ReferralTargetsResponse = Record<ReferralChannel, ReferralTarget[]>;

/** On an Action required row (`referral` field) and in the record workspace (`referrals`). */
export type ReferralSummary = Pick<Referral, "id" | "name" | "email" | "phone" | "linkedinUrl" | "role" | "status"> & Partial<Pick<Referral, "kind">> & {
  /** On an Action required row: how many referrals on the record are pending, this one included (a reply may copy in several people). */
  pendingCount?: number;
};

/**
 * Starting several referrals at once ("Start outreach to all"): the channels
 * and email options chosen for one, cut down to what another referral allows.
 * Null when none of the chosen channels can reach it (a name-only referral
 * stays pending for its own details).
 */
export function referralStartFor(
  referral: Pick<Referral, "email" | "phone" | "linkedinUrl" | "emailOptions"> & Partial<Pick<Referral, "kind">>,
  channels: Partial<Record<ReferralChannel, string>>,
  email: ReferralEmailChoice | undefined,
): ReferralStartRequest | null {
  const usable: Partial<Record<ReferralChannel, string>> = {};
  for (const channel of REFERRAL_CHANNELS) {
    const campaignId = channels[channel];
    if (campaignId && referralChannelAvailable(referral, channel)) usable[channel] = campaignId;
  }
  if (!Object.keys(usable).length) return null;
  if (!usable.email || !email) return { channels: usable };
  const options = referral.emailOptions ?? null;
  return {
    channels: usable,
    email: {
      sameMailbox: email.sameMailbox && Boolean(options?.mailbox),
      // The thread is never carried over to a shared inbox or a replacement, who get their own.
      sameThread: email.sameThread && Boolean(options?.threadSubject) && referralThreadByDefault(referral.kind),
      ccReferrer: email.ccReferrer && Boolean(options?.referrerEmail),
      bccReferrer: email.bccReferrer && Boolean(options?.referrerEmail),
    },
  };
}
