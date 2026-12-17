import { describe, expect, test } from "bun:test";
import { phoneFromTaskNotes } from "./callRequested";
import { TASK_NOTES_MAX, TASK_TITLE_MAX } from "./taskRules";
import {
  referralCallTask,
  referralCanCreateLead,
  referralDefaultChannels,
  referralDefaultEmailChoice,
  referralKindHint,
  referralSettlesAskForContact,
  referralStartFor,
  REFERRAL_CALL_TASK_NOTES_MAX,
  REFERRAL_CALL_TASK_TITLE_MAX,
} from "./referralTypes";

const none = { email: null, phone: null, linkedinUrl: null };
const options = { mailbox: "pulkit@kandid.ai", threadSubject: "Re: Quick question", referrerEmail: "ref@acme.com", referrerName: "Ravi" };

describe("referralCanCreateLead", () => {
  test("only a phone number, nothing else", () => {
    expect(referralCanCreateLead({ ...none, phone: "+919800000000" })).toBe(true);
    expect(referralCanCreateLead({ ...none, phone: "+919800000000", email: "a@acme.com" })).toBe(false);
    expect(referralCanCreateLead({ ...none, phone: "+919800000000", linkedinUrl: "https://linkedin.com/in/a" })).toBe(false);
    expect(referralCanCreateLead(none)).toBe(false);
    expect(referralCanCreateLead({ ...none, phone: "   " })).toBe(false);
  });
});

describe("referralDefaultChannels", () => {
  test("email and LinkedIn when the referral has them; never WhatsApp or AI call", () => {
    expect(referralDefaultChannels({ ...none, email: "a@acme.com", phone: "+919800000000" })).toEqual(["email"]);
    expect(referralDefaultChannels({ email: "a@acme.com", phone: "+919800000000", linkedinUrl: "https://linkedin.com/in/a" })).toEqual(["email", "linkedin"]);
    expect(referralDefaultChannels({ ...none, linkedinUrl: "https://linkedin.com/in/a" })).toEqual(["linkedin"]);
    expect(referralDefaultChannels({ ...none, phone: "+919800000000" })).toEqual([]);
  });
});

describe("referralDefaultEmailChoice", () => {
  test("a person: every option the referral allows", () => {
    expect(referralDefaultEmailChoice({ kind: "person", emailOptions: options })).toEqual({ sameMailbox: true, sameThread: true, ccReferrer: true, bccReferrer: false });
  });

  test("a shared inbox or a replacement starts a new thread", () => {
    for (const kind of ["shared_address", "replacement"] as const) {
      expect(referralDefaultEmailChoice({ kind, emailOptions: options })).toEqual({ sameMailbox: true, sameThread: false, ccReferrer: true, bccReferrer: false });
    }
  });

  test("nothing that is not possible (e.g. a LinkedIn referral has no thread)", () => {
    expect(referralDefaultEmailChoice({ kind: "person", emailOptions: { mailbox: null, threadSubject: null, referrerEmail: null, referrerName: null } }))
      .toEqual({ sameMailbox: false, sameThread: false, ccReferrer: false, bccReferrer: false });
    expect(referralDefaultEmailChoice({ kind: "person", emailOptions: null }).sameThread).toBe(false);
  });
});

describe("referralStartFor with kinds and phone-only referrals", () => {
  const choice = { sameMailbox: true, sameThread: true, ccReferrer: true, bccReferrer: false };

  test("the thread is not carried over to a shared inbox", () => {
    const start = referralStartFor({ ...none, email: "marketing@acme.com", emailOptions: options, kind: "shared_address" }, { email: "c1" }, choice);
    expect(start?.email?.sameThread).toBe(false);
    expect(start?.email?.ccReferrer).toBe(true);
  });

  test("a phone-only referral is left out of email and LinkedIn starts (it gets Create lead)", () => {
    expect(referralStartFor({ ...none, phone: "+919800000000" }, { email: "c1", linkedin: "l1" }, choice)).toBeNull();
  });
});

describe("referralKindHint and referralSettlesAskForContact", () => {
  test("a hint for every kind but a plain person", () => {
    expect(referralKindHint("person")).toBeNull();
    expect(referralKindHint(undefined)).toBeNull();
    expect(referralKindHint("team")).toBe("Team only — waiting for a specific person");
    expect(referralKindHint("shared_address")).toBe("Shared inbox");
    expect(referralKindHint("replacement")).toBe("Replacement");
    expect(referralKindHint("out_of_office")).toBe("From an out-of-office");
  });

  test("a shared inbox keeps the referrer's ask-for-contact follow-ups going", () => {
    expect(referralSettlesAskForContact("shared_address")).toBe(false);
    for (const kind of ["person", "team", "replacement", "out_of_office"] as const) expect(referralSettlesAskForContact(kind)).toBe(true);
  });
});

describe("referralCallTask", () => {
  test("names who to call and who sent us, with a tel: link and the referrer's words", () => {
    const task = referralCallTask({ name: "Arjun", phone: "+919876543210", phoneDisplay: "+91 98765 43210", referrerName: "Priya Shah", context: "Speak to  Arjun,\nhe runs our ads" });
    expect(task.title).toBe("Call Arjun — referred by Priya Shah");
    expect(task.notes).toBe('Call +91 98765 43210: tel:+919876543210\n\nPriya Shah wrote: "Speak to Arjun, he runs our ads"');
    expect(phoneFromTaskNotes(task.notes)).toBe("+919876543210");
  });

  test("no name: the number; no referrer name or context: still a usable task", () => {
    const task = referralCallTask({ name: null, phone: "+919876543210", referrerName: null, context: null });
    expect(task.title).toBe("Call +919876543210 — referral");
    expect(task.notes).toBe("Call +919876543210: tel:+919876543210");
  });

  test("bounded to the task limits", () => {
    expect([REFERRAL_CALL_TASK_TITLE_MAX, REFERRAL_CALL_TASK_NOTES_MAX]).toEqual([TASK_TITLE_MAX, TASK_NOTES_MAX]);
    const task = referralCallTask({ name: "x".repeat(400), phone: "+919876543210", referrerName: "R", context: "y".repeat(5_000) });
    expect(task.title.length).toBe(REFERRAL_CALL_TASK_TITLE_MAX);
    expect(task.notes.length).toBe(REFERRAL_CALL_TASK_NOTES_MAX);
  });
});
