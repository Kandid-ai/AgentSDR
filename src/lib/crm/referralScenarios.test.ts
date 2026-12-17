/**
 * Every referral scenario we decided how to handle (Dec 2026, email and
 * LinkedIn), run end to end through the pure chain: is the reply read
 * (shouldExtractReferrals) → what the AI's answer keeps (validateExtracted
 * Referrals; the model's output is given here) → what the reply to the
 * referrer asks (draftReferralsFrom) → what the referral box offers by
 * default (Create lead, channels, same thread). The ids are the scenario
 * list's: E = arrived by email, L = arrived on LinkedIn.
 */
import { describe, expect, test } from "bun:test";
import { draftReferralsFrom, unreadableContactIn, type ReferralAsk } from "./draftReferrals";
import {
  shouldExtractReferrals,
  validateExtractedReferrals,
  type ExtractedReferral,
  type ReferralOwnIdentity,
} from "./referralRules";
import {
  referralCanCreateLead,
  referralDefaultChannels,
  referralThreadByDefault,
  type ReferralChannel,
  type ReferralKind,
} from "./referralTypes";

const own: ReferralOwnIdentity = {
  email: "rahul@brand.in",
  phone: "+919876543210",
  linkedinSlug: "rahul-k",
  fullName: "Rahul Kumar",
  ourAddresses: ["bhavya@kandid.ai"],
};

type Scenario = {
  id: string;
  channel: "email" | "linkedin";
  text: string;
  subcategoryKey?: string | null;
  newCc?: string[];
  newTo?: string[];
  /** What the AI answers when the reply is read. */
  ai: ExtractedReferral[];
  expected: {
    read: boolean;
    referrals?: Array<{
      kind: ReferralKind;
      ask: ReferralAsk;
      createLead?: boolean;
      channels?: ReferralChannel[];
      sameThread?: boolean;
      profileNotFound?: boolean;
    }>;
    unreadable?: "attachment" | "linkedin_profile_card" | null;
  };
};

const SCENARIOS: Scenario[] = [
  {
    id: "E1 email written in the reply",
    channel: "email",
    text: "Not me, please reach out to priya.sharma@brand.in, she runs marketing.",
    ai: [{ name: "Priya Sharma", email: "priya.sharma@brand.in", kind: "person" }],
    expected: { read: true, referrals: [{ kind: "person", ask: "nothing", channels: ["email"], sameThread: true }] },
  },
  {
    id: "E2 copied in, no address in the text (name from the address)",
    channel: "email",
    text: "Looping in Priya who handles this.",
    newCc: ["priya.sharma@brand.in"],
    ai: [{ name: "Priya Sharma", email: "priya.sharma@brand.in", kind: "person" }],
    expected: { read: true, referrals: [{ kind: "person", ask: "nothing", channels: ["email"], sameThread: true }] },
  },
  {
    id: "E3 several people copied in",
    channel: "email",
    text: "Adding both of them.",
    newCc: ["priya@brand.in", "arjun@brand.in"],
    ai: [{ name: "Priya", email: "priya@brand.in", kind: "person" }, { name: "Arjun", email: "arjun@brand.in", kind: "person" }],
    expected: { read: true, referrals: [{ kind: "person", ask: "nothing" }, { kind: "person", ask: "nothing" }] },
  },
  {
    id: "E4 moved us to Bcc: written TO the new person",
    channel: "email",
    text: "Thanks Bhavya, moving you to bcc. Priya, over to you.",
    newTo: ["priya@brand.in"],
    ai: [{ name: "Priya", email: "priya@brand.in", kind: "person" }],
    expected: { read: true, referrals: [{ kind: "person", ask: "nothing", channels: ["email"] }] },
  },
  {
    id: "E7 a phone number: Create lead, ask nothing",
    channel: "email",
    text: "Call Arjun on +91 95370 19872, he decides this.",
    ai: [{ name: "Arjun", phone: "+91 95370 19872", kind: "person" }],
    expected: { read: true, referrals: [{ kind: "person", ask: "nothing", createLead: true, channels: [] }] },
  },
  {
    id: "E7b a phone number without a name: ask the name",
    channel: "email",
    text: "Try this number: +91 95370 19872",
    ai: [{ name: null, phone: "+91 95370 19872", kind: "person" }],
    expected: { read: true, referrals: [{ kind: "person", ask: "name", createLead: true }] },
  },
  {
    id: "E8 a LinkedIn profile in an email: LinkedIn campaign, ask email or phone",
    channel: "email",
    text: "Connect with her here https://www.linkedin.com/in/priya-sharma",
    ai: [{ name: "Priya", linkedinUrl: "https://www.linkedin.com/in/priya-sharma", kind: "person" }],
    expected: { read: true, referrals: [{ kind: "person", ask: "email_or_phone", channels: ["linkedin"] }] },
  },
  {
    id: "E9 a name and role inside an interested reply",
    channel: "email",
    text: "Sounds interesting! Please also loop in Priya, our marketing head.",
    subcategoryKey: "interested",
    ai: [{ name: "Priya", role: "marketing head", kind: "person" }],
    expected: { read: true, referrals: [{ kind: "person", ask: "email_or_phone", channels: [] }] },
  },
  {
    id: "E10 only a team",
    channel: "email",
    text: "You should speak to our marketing team about this.",
    ai: [{ name: null, role: "marketing team", kind: "team" }],
    expected: { read: true, referrals: [{ kind: "team", ask: "a_specific_person_with_email_or_phone", channels: [] }] },
  },
  {
    id: "E11 a shared inbox: new thread, still ask for a person",
    channel: "email",
    text: "Write to marketing@brand.in",
    ai: [{ name: null, email: "marketing@brand.in", kind: "person" }],
    expected: { read: true, referrals: [{ kind: "shared_address", ask: "a_specific_person", channels: ["email"], sameThread: false }] },
  },
  {
    id: "E12 left the company, names the replacement: new thread, ask nothing",
    channel: "email",
    text: "I have moved on from Brand. Neha (neha@brand.in) took over my role.",
    subcategoryKey: "left_company",
    ai: [{ name: "Neha", email: "neha@brand.in", kind: "replacement" }],
    expected: { read: true, referrals: [{ kind: "replacement", ask: "nothing", channels: ["email"], sameThread: false }] },
  },
  {
    id: "E13 an out-of-office naming someone: same thread, no ask",
    channel: "email",
    text: "I am out of office until Monday. For urgent matters contact neha@brand.in",
    subcategoryKey: "out_of_office",
    ai: [{ name: "Neha", email: "neha@brand.in", kind: "person" }],
    expected: { read: true, referrals: [{ kind: "out_of_office", ask: "nothing", channels: ["email"], sameThread: true }] },
  },
  {
    id: "E14 a contact card we cannot open",
    channel: "email",
    text: "Here is his contact\n\n[Attachment: arjun.vcf]",
    subcategoryKey: "connected_to_different_poc",
    ai: [],
    expected: { read: true, referrals: [], unreadable: "attachment" },
  },
  {
    id: "L1 a profile URL: LinkedIn campaign, ask email or phone",
    channel: "linkedin",
    text: "Talk to https://www.linkedin.com/in/priya-sharma",
    ai: [{ name: "Priya", linkedinUrl: "https://www.linkedin.com/in/priya-sharma", kind: "person" }],
    expected: { read: true, referrals: [{ kind: "person", ask: "email_or_phone", channels: ["linkedin"] }] },
  },
  {
    id: "L2 an @mention that resolved",
    channel: "linkedin",
    text: "Please connect with @Asha Menon\n\n[Mentioned: Asha Menon — https://www.linkedin.com/in/asha-menon]",
    ai: [{ name: "Asha Menon", linkedinUrl: "https://www.linkedin.com/in/asha-menon", kind: "person" }],
    expected: { read: true, referrals: [{ kind: "person", ask: "email_or_phone", channels: ["linkedin"] }] },
  },
  {
    id: "L3 an @mention whose profile did not come through",
    channel: "linkedin",
    text: "Please connect with @Asha Menon\n\n[Mentioned: Asha Menon — profile not found]",
    ai: [{ name: "Asha Menon", kind: "person" }],
    expected: { read: true, referrals: [{ kind: "person", ask: "email_or_phone", profileNotFound: true, channels: [] }] },
  },
  {
    id: "L4 a shared profile card we cannot see",
    channel: "linkedin",
    text: "[Shared a LinkedIn profile — link not visible]",
    subcategoryKey: "connected_to_different_poc",
    ai: [],
    expected: { read: true, referrals: [], unreadable: "linkedin_profile_card" },
  },
  {
    id: "L4b a shared profile card with its link",
    channel: "linkedin",
    text: "This is the person\n\n[Shared a LinkedIn profile: Asha Menon — https://www.linkedin.com/in/asha-menon]",
    ai: [{ name: "Asha Menon", linkedinUrl: "https://www.linkedin.com/in/asha-menon", kind: "person" }],
    expected: { read: true, referrals: [{ kind: "person", ask: "email_or_phone", channels: ["linkedin"] }] },
  },
  {
    id: "L6 a name only on LinkedIn: ask email, phone or profile",
    channel: "linkedin",
    text: "Asha handles this, speak to her.",
    ai: [{ name: "Asha", kind: "person" }],
    expected: { read: true, referrals: [{ kind: "person", ask: "email_phone_or_linkedin", channels: [] }] },
  },
  {
    id: "L7 an email on LinkedIn: email campaign, ask the phone",
    channel: "linkedin",
    text: "Mail asha@brand.in",
    ai: [{ name: "Asha", email: "asha@brand.in", kind: "person" }],
    expected: { read: true, referrals: [{ kind: "person", ask: "phone", channels: ["email"] }] },
  },
  {
    id: "L7b a phone on LinkedIn: Create lead, ask nothing",
    channel: "linkedin",
    text: "Asha: +91 95370 19872",
    ai: [{ name: "Asha", phone: "+91 95370 19872", kind: "person" }],
    expected: { read: true, referrals: [{ kind: "person", ask: "nothing", createLead: true }] },
  },
  {
    id: "email and phone both: email only, ask nothing",
    channel: "email",
    text: "Asha, asha@brand.in, +91 95370 19872",
    ai: [{ name: "Asha", email: "asha@brand.in", phone: "+91 95370 19872", kind: "person" }],
    expected: { read: true, referrals: [{ kind: "person", ask: "nothing", createLead: false, channels: ["email"] }] },
  },
  {
    id: "a plain reply is not read",
    channel: "email",
    text: "Thanks, not interested right now.",
    subcategoryKey: "not_interested_other",
    ai: [],
    expected: { read: false },
  },
];

describe("referral scenarios, end to end", () => {
  for (const scenario of SCENARIOS) {
    test(scenario.id, () => {
      const read = shouldExtractReferrals({
        subcategoryKey: scenario.subcategoryKey ?? null,
        text: scenario.text,
        own,
        newCc: scenario.newCc ?? [],
        newTo: scenario.newTo ?? [],
      });
      expect(read).toBe(scenario.expected.read);
      if (!read) return;

      const kept = validateExtractedReferrals(scenario.ai, {
        text: scenario.text,
        participants: [...(scenario.newCc ?? []), ...(scenario.newTo ?? [])],
        own,
        phoneCountry: "IN",
        outOfOffice: scenario.subcategoryKey === "out_of_office",
      });
      const drafted = draftReferralsFrom(
        kept.map((referral) => ({ ...referral, companyName: referral.companyName, status: "pending" })),
        { channel: scenario.channel, text: scenario.text },
      );
      const expected = scenario.expected.referrals ?? [];
      expect(kept).toHaveLength(expected.length);
      expected.forEach((want, index) => {
        const referral = kept[index]!;
        expect(referral.kind).toBe(want.kind);
        expect(drafted[index]!.ask).toBe(want.ask);
        if (want.profileNotFound !== undefined) expect(drafted[index]!.profileNotFound).toBe(want.profileNotFound);
        if (want.createLead !== undefined) expect(referralCanCreateLead(referral)).toBe(want.createLead);
        if (want.channels) expect(referralDefaultChannels(referral)).toEqual(want.channels);
        if (want.sameThread !== undefined) expect(referralThreadByDefault(referral.kind)).toBe(want.sameThread);
      });
      if (scenario.expected.unreadable !== undefined) {
        expect(unreadableContactIn(scenario.text)).toBe(scenario.expected.unreadable);
      }
    });
  }
});
