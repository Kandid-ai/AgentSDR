import { describe, expect, test } from "bun:test";
import { referralStartFor } from "./referralTypes";

const choice = { sameMailbox: true, sameThread: true, ccReferrer: true, bccReferrer: false };
const options = { mailbox: "pulkit@kandid.ai", threadSubject: "Quick question", referrerEmail: "ref@acme.com", referrerName: "Ravi" };

describe("referralStartFor", () => {
  test("another copied-in colleague gets the same campaign and email settings", () => {
    expect(referralStartFor({ email: "b@acme.com", phone: null, linkedinUrl: null, emailOptions: options }, { email: "c1", whatsapp: "w1" }, choice))
      .toEqual({ channels: { email: "c1" }, email: choice });
  });

  test("email options the other referral does not allow are dropped", () => {
    const start = referralStartFor({ email: "b@acme.com", phone: null, linkedinUrl: null, emailOptions: { ...options, threadSubject: null, referrerEmail: null } }, { email: "c1" }, choice);
    expect(start?.email).toEqual({ sameMailbox: true, sameThread: false, ccReferrer: false, bccReferrer: false });
  });

  test("a referral none of the chosen channels can reach is left for its own details", () => {
    expect(referralStartFor({ email: null, phone: null, linkedinUrl: null }, { email: "c1" }, choice)).toBeNull();
  });

  test("without email there are no email settings", () => {
    expect(referralStartFor({ email: "b@acme.com", phone: "+919800000000", linkedinUrl: null }, { whatsapp: "w1" }, choice)).toEqual({ channels: { whatsapp: "w1" } });
  });
});
