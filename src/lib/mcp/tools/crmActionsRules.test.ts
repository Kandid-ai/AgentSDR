import { describe, expect, test } from "bun:test";
import { definedFields, resolveOwnerInput, resolveReferralCampaigns, type ReferralTargets } from "./crmActionsRules";

const targets: ReferralTargets = {
  email: [
    { id: "e1", name: "Referral", status: "active", suggested: true },
    { id: "e2", name: "Cold", status: "active", suggested: false },
  ],
  whatsapp: [],
  linkedin: [
    { id: "l1", name: "Referral A", status: "active", suggested: true },
    { id: "l2", name: "Referral B", status: "active", suggested: true },
  ],
  call: [],
};

describe("resolveReferralCampaigns", () => {
  test("uses the single suggested campaign when none is named", () => {
    expect(resolveReferralCampaigns(["email"], {}, targets)).toEqual({ ok: true, value: { email: "e1" } });
  });
  test("a named campaign must be one of the options", () => {
    expect(resolveReferralCampaigns(["email"], { email: "e2" }, targets)).toEqual({ ok: true, value: { email: "e2" } });
    expect(resolveReferralCampaigns(["email"], { email: "zzz" }, targets).ok).toBe(false);
  });
  test("ambiguous or missing suggestions are refused with the options", () => {
    const linkedin = resolveReferralCampaigns(["linkedin"], {}, targets);
    expect(linkedin.ok).toBe(false);
    if (!linkedin.ok) expect(linkedin.error).toContain("Referral B");
    expect(resolveReferralCampaigns(["call"], {}, targets).ok).toBe(false);
  });
  test("needs a channel", () => {
    expect(resolveReferralCampaigns([], {}, targets).ok).toBe(false);
  });
});

describe("resolveOwnerInput", () => {
  test("me needs a person", () => {
    expect(resolveOwnerInput("me", "user_12345678")).toEqual({ ok: true, value: "user_12345678" });
    expect(resolveOwnerInput("me", null).ok).toBe(false);
  });
  test("none unassigns", () => {
    expect(resolveOwnerInput("none", null)).toEqual({ ok: true, value: null });
  });
  test("rejects junk", () => {
    expect(resolveOwnerInput("x y", null).ok).toBe(false);
  });
});

test("definedFields keeps null, drops undefined", () => {
  expect(definedFields({ a: undefined, b: null, c: "x" })).toEqual({ b: null, c: "x" });
});
