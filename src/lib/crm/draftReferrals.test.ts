import { describe, expect, test } from "bun:test";
import { draftReferralsFrom, type DraftReferralRow } from "./draftReferrals";

const row = (over: Partial<DraftReferralRow> = {}): DraftReferralRow => ({
  name: "Asha Rao", email: null, phone: null, linkedinUrl: null, role: "Head of Growth",
  companyName: "Acme", anonymous: false, status: "pending", ...over,
});

describe("draftReferralsFrom", () => {
  test("a name-only referral lacks both email and phone", () => {
    expect(draftReferralsFrom([row()])).toEqual([{
      name: "Asha Rao", role: "Head of Growth", company: "Acme",
      known: [], missing: ["email", "phone"], referrerAnonymous: false, outreach: "not_started",
    }]);
  });

  test("what we have is known and never missing", () => {
    const [referral] = draftReferralsFrom([row({ email: "asha@acme.com", linkedinUrl: "https://linkedin.com/in/asha" })]);
    expect(referral!.known).toEqual(["email", "linkedin"]);
    expect(referral!.missing).toEqual(["phone"]);
  });

  test("dismissed referrals are left out; started ones say so", () => {
    const referrals = draftReferralsFrom([row({ status: "dismissed" }), row({ status: "started", phone: "+919800000000", anonymous: true })]);
    expect(referrals).toHaveLength(1);
    expect(referrals[0]).toMatchObject({ outreach: "started", referrerAnonymous: true, missing: ["email"] });
  });

  test("blank values count as missing", () => {
    expect(draftReferralsFrom([row({ email: "  ", name: " " })])[0]).toMatchObject({ name: null, missing: ["email", "phone"] });
  });
});
