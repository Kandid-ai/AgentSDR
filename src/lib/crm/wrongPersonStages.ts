/**
 * The "wrong person" stages of the Other category (Dec 2026): what to do when
 * a reply says "not me". Which one a reply lands in depends on what they will
 * do about it, because each needs different follow-ups:
 *
 * - Connected to Different POC: they named someone (even a first name alone).
 *   The referral flow reaches that person; the referrer is thanked and released.
 * - Will Share Contact: they offered or promised to send someone and have not
 *   yet. Answered quickly, reminded twice, then it comes back to a person.
 * - Can't Help (key did_not_connect_to_different_poc): they don't know, can't
 *   or won't share. Asked once at most, thanked, never pushed.
 * - Left Company: its own stage and sequence (closes when done).
 *
 * Pure: stage guidance for the classifier and the Will Share Contact
 * follow-ups, shared by defaults.ts (new organizations) and
 * scripts/apply-crm-wrong-person-stages.ts (existing ones).
 */

export const CANT_HELP_GUIDANCE = [
  "Use when the recipient says they are not the right person and has neither given us another contact nor offered to send one,",
  "including when they say they don't know who handles it, are not in touch with them, or can't or won't share a contact",
  '("Sorry, no idea", "I can\'t share his number", "Not my area").',
  "If they offer or promise to send a contact, use Will Share Contact; if they name or give one, use Connected to Different POC.",
].join(" ");

export const WILL_SHARE_CONTACT_GUIDANCE = [
  "Use when the recipient is not the right person but offers or promises to send us who is, and has not sent a name or contact yet:",
  '"Shall I share our performance guy\'s email?", "Okay, I will send it asap", "Let me check who handles this and get back to you", "I\'ll ask him and share his number".',
  "Also use it when we asked them for a contact and they agree to send it.",
  "As soon as they give a name, email, phone or LinkedIn, or copy the person in, use Connected to Different POC.",
  "Not for a lead who will discuss our offer with their own team (that is interest), and not for someone who left the company (Left Company).",
].join(" ");

export const CONNECTED_TO_DIFFERENT_POC_GUIDANCE = [
  "Use when the recipient provides another person's contact information, copies them into the conversation, or makes a direct introduction to the correct point of contact.",
  'A name alone counts ("Chandan handles it", "Please connect with Divyang").',
].join(" ");

const NEVER_REPEAT = "Never ask a question the thread shows they have already answered, and never repeat the wording of an earlier message.";
const DAY = 24 * 60;

/** Marker in the sequence's description, so a re-run finds it instead of creating another. */
export const WILL_SHARE_CONTACT_SEQUENCE_MARKER = "[AgentSDR will share contact v1]";

export const WILL_SHARE_CONTACT_SEQUENCE = {
  name: "Will Share Contact",
  description: `They offered or promised to send who handles ads; answer at once, then two light reminders. ${WILL_SHARE_CONTACT_SEQUENCE_MARKER}`,
  steps: [
    {
      name: "Reply",
      delayMinutes: 0,
      aiInstructions: [
        "They are not the right person but offered or promised to send us who is.",
        "Say yes and thank them warmly in one line. Make it as easy as possible: a name is enough and we will take it from there,",
        "or on email they can simply copy the person into this thread. Two sentences at most, no pitch.",
        "If they asked a question about what we do, answer it in one line first.",
        NEVER_REPEAT,
      ].join(" "),
    },
    {
      name: "Reminder",
      delayMinutes: 2 * DAY,
      aiInstructions: [
        "They said they would send us a contact and have not yet. Remind them lightly in one or two lines, referring to what they offered in their own words.",
        "Make it tiny: just the name of whoever runs ads or performance marketing, or copy them in on email. No pitch, no pressure.",
        "If the thread shows they already sent a name or contact, only thank them and say we will take it from here.",
        NEVER_REPEAT,
      ].join(" "),
    },
    {
      name: "Last reminder",
      delayMinutes: 3 * DAY,
      aiInstructions: [
        "Last reminder, one line: if it is easier, they can simply forward our earlier message to the right person.",
        "Thank them either way and make clear no reply is needed. Do not ask a second question.",
        "If the thread shows they already sent a contact, only thank them.",
        NEVER_REPEAT,
      ].join(" "),
    },
  ],
} as const;

/**
 * Can't Help's follow-ups: one message. Its second step used to ask again (or
 * thank them again) two days after someone said "no idea" — five messages to
 * one person who could not help. With nothing to chase, the lead comes back to
 * a person after the stage's quiet days instead.
 */
export const CANT_HELP_SEQUENCE = {
  name: "Can't Help",
  steps: [
    {
      name: "Reply",
      delayMinutes: 0,
      aiInstructions: [
        "They are not the right person and have not given or offered us a contact.",
        "If they already told us they don't know who handles it, are not in touch, or can't or won't share: thank them in one warm line and close. No question, no pitch, nothing about pricing or the product.",
        "Otherwise thank them and ask once, lightly, who looks after paid ads or performance marketing there: a name is all we need and we will take it from there. Two or three sentences.",
        NEVER_REPEAT,
      ].join(" "),
    },
  ],
} as const;
