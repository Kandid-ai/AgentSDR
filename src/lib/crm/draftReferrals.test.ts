import { describe, expect, test } from "bun:test";
import {
  draftReferralsFrom,
  mentionProfileNotFound,
  referralAsk,
  unreadableContactIn,
  type DraftReferralRow,
  type ReferralAskInput,
} from "./draftReferrals";

const row = (over: Partial<DraftReferralRow> = {}): DraftReferralRow => ({
  name: "Asha Rao", email: null, phone: null, linkedinUrl: null, role: "Head of Growth",
  companyName: "Acme", anonymous: false, status: "pending", ...over,
});

const ask = (over: Partial<ReferralAskInput>) => referralAsk({
  kind: "person", name: "Priya", email: null, phone: null, linkedinUrl: null, leadCreated: false, channel: "email", ...over,
});

describe("referralAsk: what the reply to the referrer asks for", () => {
  test("an email: nothing on email, their phone on LinkedIn", () => {
    expect(ask({ email: "priya@acme.com" })).toBe("nothing");
    expect(ask({ email: "priya@acme.com", name: null })).toBe("nothing");
    expect(ask({ email: "priya@acme.com", channel: "linkedin" })).toBe("phone");
  });
  test("a phone: nothing, or their name when we lack it", () => {
    expect(ask({ phone: "+919800000000" })).toBe("nothing");
    expect(ask({ phone: "+919800000000", channel: "linkedin" })).toBe("nothing");
    expect(ask({ phone: "+919800000000", name: null })).toBe("name");
    expect(ask({ phone: "+919800000000", email: "priya@acme.com", channel: "linkedin" })).toBe("nothing");
  });
  test("a LinkedIn profile: their email or phone", () => {
    expect(ask({ linkedinUrl: "https://www.linkedin.com/in/priya" })).toBe("email_or_phone");
    expect(ask({ linkedinUrl: "https://www.linkedin.com/in/priya", channel: "linkedin" })).toBe("email_or_phone");
  });
  test("a name only: email or phone, or also their profile on LinkedIn", () => {
    expect(ask({})).toBe("email_or_phone");
    expect(ask({ channel: "linkedin" })).toBe("email_phone_or_linkedin");
  });
  test("a team, a shared inbox, an out-of-office contact and a lead already made", () => {
    expect(ask({ kind: "team", name: null })).toBe("a_specific_person_with_email_or_phone");
    expect(ask({ kind: "shared_address", name: null, email: "marketing@acme.com" })).toBe("a_specific_person");
    expect(ask({ kind: "out_of_office", email: "neha@acme.com" })).toBe("nothing");
    expect(ask({ kind: "out_of_office" })).toBe("nothing");
    expect(ask({ leadCreated: true })).toBe("nothing");
  });
  test("a replacement with an email asks nothing", () => {
    expect(ask({ kind: "replacement", email: "neha@acme.com" })).toBe("nothing");
  });
});

describe("draftReferralsFrom", () => {
  test("a name-only referral on email asks for an email or phone", () => {
    expect(draftReferralsFrom([row()], { channel: "email", text: "Speak to Asha Rao" })).toEqual([{
      name: "Asha Rao", role: "Head of Growth", company: "Acme", kind: "person",
      known: [], ask: "email_or_phone", profileNotFound: false, referrerAnonymous: false, outreach: "not_started",
    }]);
  });

  test("what we have is known", () => {
    const [referral] = draftReferralsFrom([row({ email: "asha@acme.com", linkedinUrl: "https://linkedin.com/in/asha" })]);
    expect(referral!.known).toEqual(["email", "linkedin"]);
  });

  test("dismissed referrals are left out; started ones and leads say so", () => {
    const referrals = draftReferralsFrom([
      row({ status: "dismissed" }),
      row({ status: "started", phone: "+919800000000", anonymous: true }),
      row({ status: "started", phone: "+919800000001", leadCreatedAt: new Date() }),
    ]);
    expect(referrals).toHaveLength(2);
    expect(referrals[0]).toMatchObject({ outreach: "started", referrerAnonymous: true, ask: "nothing" });
    expect(referrals[1]).toMatchObject({ outreach: "lead_created", ask: "nothing" });
  });

  test("blank values are not known", () => {
    expect(draftReferralsFrom([row({ email: "  ", name: " " })])[0]).toMatchObject({ name: null, known: [], ask: "email_or_phone" });
  });

  test("a tagged profile that did not come through is said, and not asked for again", () => {
    const text = "Please connect with @Asha Rao\n\n[Mentioned: Asha Rao — profile not found]";
    const [referral] = draftReferralsFrom([row()], { channel: "linkedin", text });
    expect(referral).toMatchObject({ profileNotFound: true, ask: "email_or_phone" });
    expect(mentionProfileNotFound("Asha Rao", "[Mentioned: Asha Rao — https://www.linkedin.com/in/asha]")).toBe(false);
  });
});

describe("unreadableContactIn", () => {
  test("a profile card or an attachment", () => {
    expect(unreadableContactIn("[Shared a LinkedIn profile — link not visible]")).toBe("linkedin_profile_card");
    expect(unreadableContactIn("Here is his contact\n\n[Attachment: rahul.vcf]")).toBe("attachment");
    expect(unreadableContactIn("[File: contacts.pdf]")).toBe("attachment");
    expect(unreadableContactIn("[Attachment]")).toBe("attachment");
    expect(unreadableContactIn("[Shared a LinkedIn profile: Asha — https://www.linkedin.com/in/asha]")).toBeNull();
    expect(unreadableContactIn("Speak to Asha")).toBeNull();
    expect(unreadableContactIn(null)).toBeNull();
  });
});
