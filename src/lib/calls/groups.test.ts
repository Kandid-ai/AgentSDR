import { describe, expect, test } from "bun:test";
import {
  createJobMembers,
  defaultGroupName,
  GROUP_QUEUED_EXPIRED_ERROR,
  GROUP_UNCERTAIN_ERROR,
  groupJobOutcomeForResult,
  groupJobOutcomeWhenStale,
  groupStatusAfterCreate,
  memberStatusForCode,
  ourNumberOnTheirSide,
  parseAddMembersRequest,
  parseCreateGroupRequest,
  parseGroupAdmins,
  parseGroupResult,
  parseSkipRequest,
  settleMembers,
  unpromotedNote,
  type GroupJobState,
} from "./groups";
import { StationReportError } from "@/lib/whatsapp/stationParse";

const STATION = "6f1c2c1e-1d2b-4c51-9a55-3a8d0c7b1e01";
const LEAD = "+919876543210";
const BHAVYA = "+919812345678";

describe("parseGroupAdmins", () => {
  test("normalises numbers, trims names", () => {
    const parsed = parseGroupAdmins([{ name: "  Bhavya  ", phone: "98123 45678" }], "IN");
    expect(parsed).toEqual({ ok: true, value: [{ name: "Bhavya", phone: BHAVYA }] });
  });

  test("refuses a missing or long name, a bad number, duplicates and more than 5", () => {
    expect(parseGroupAdmins([{ name: "", phone: BHAVYA }]).ok).toBe(false);
    expect(parseGroupAdmins([{ name: "x".repeat(61), phone: BHAVYA }]).ok).toBe(false);
    expect(parseGroupAdmins([{ name: "B", phone: "123" }]).ok).toBe(false);
    expect(parseGroupAdmins([{ name: "B", phone: BHAVYA }, { name: "C", phone: "+91 98123-45678" }]).ok).toBe(false);
    const six = Array.from({ length: 6 }, (_, i) => ({ name: `P${i}`, phone: `+9198765432${10 + i}` }));
    expect(parseGroupAdmins(six).ok).toBe(false);
    expect(parseGroupAdmins("nope").ok).toBe(false);
    expect(parseGroupAdmins([])).toEqual({ ok: true, value: [] });
  });
});

describe("parseCreateGroupRequest", () => {
  test("normalises the lead and others, drops duplicates and the lead among others", () => {
    const parsed = parseCreateGroupRequest(
      {
        stationId: STATION,
        name: "  Outlive   × Kandid ",
        leadPhone: "98765 43210",
        others: [{ phone: "+91 98765 43210" }, { phone: "+919800000001", name: " Ravi " }, { phone: "9800000001" }],
      },
      "IN",
    );
    expect(parsed).toEqual({
      ok: true,
      value: { stationId: STATION, name: "Outlive × Kandid", leadPhone: LEAD, others: [{ phone: "+919800000001", name: "Ravi" }] },
    });
  });

  test("others may be omitted", () => {
    const parsed = parseCreateGroupRequest({ stationId: STATION, name: "A", leadPhone: LEAD });
    expect(parsed.ok && parsed.value.others).toEqual([]);
  });

  test("refusals", () => {
    expect(parseCreateGroupRequest(null).ok).toBe(false);
    expect(parseCreateGroupRequest({ stationId: "x", name: "A", leadPhone: LEAD }).ok).toBe(false);
    expect(parseCreateGroupRequest({ stationId: STATION, name: " ", leadPhone: LEAD }).ok).toBe(false);
    expect(parseCreateGroupRequest({ stationId: STATION, name: "x".repeat(101), leadPhone: LEAD }).ok).toBe(false);
    expect(parseCreateGroupRequest({ stationId: STATION, name: "A", leadPhone: "" }).ok).toBe(false);
    expect(parseCreateGroupRequest({ stationId: STATION, name: "A", leadPhone: "98765 43210" }).ok).toBe(false); // no country
    expect(parseCreateGroupRequest({ stationId: STATION, name: "A", leadPhone: LEAD, others: [{ phone: "abc" }] }).ok).toBe(false);
    const eleven = Array.from({ length: 11 }, (_, i) => ({ phone: `+9198000000${10 + i}` }));
    expect(parseCreateGroupRequest({ stationId: STATION, name: "A", leadPhone: LEAD, others: eleven }).ok).toBe(false);
    // The lead's number among 11 others still leaves 10.
    expect(parseCreateGroupRequest({ stationId: STATION, name: "A", leadPhone: LEAD, others: [...eleven.slice(0, 10), { phone: LEAD }] }).ok).toBe(true);
  });
});

describe("other requests", () => {
  test("add members", () => {
    expect(parseAddMembersRequest({ members: [{ phone: "+919800000001" }, { phone: "+91 98000 00001" }] })).toEqual({
      ok: true,
      value: [{ phone: "+919800000001", name: null }],
    });
    expect(parseAddMembersRequest({ members: [] }).ok).toBe(false);
    expect(parseAddMembersRequest({}).ok).toBe(false);
  });

  test("skip", () => {
    expect(parseSkipRequest(null)).toEqual({ ok: true, value: { reason: null } });
    expect(parseSkipRequest({ reason: "  they use Slack " })).toEqual({ ok: true, value: { reason: "they use Slack" } });
    expect(parseSkipRequest({ reason: 5 }).ok).toBe(false);
  });

  test("our own numbers never go on their side", () => {
    expect(ourNumberOnTheirSide([LEAD, BHAVYA], [BHAVYA])).toBe(BHAVYA);
    expect(ourNumberOnTheirSide([LEAD], [BHAVYA])).toBeNull();
  });
});

describe("names and members", () => {
  test("default name from the company, else the person", () => {
    expect(defaultGroupName("Outlive", "Asha")).toBe("Outlive × Kandid");
    expect(defaultGroupName("  ", "Asha Rao")).toBe("Asha Rao × Kandid");
    expect(defaultGroupName(null, null)).toBe("Customer × Kandid");
    expect(defaultGroupName("x".repeat(200), null).length).toBe(100);
  });

  test("create job: admins first, then theirs, no repeats", () => {
    expect(createJobMembers([{ name: "Bhavya", phone: BHAVYA }], [LEAD, "+919800000001"])).toEqual({
      members: [BHAVYA, LEAD, "+919800000001"],
      admins: [BHAVYA],
    });
    expect(createJobMembers([], [LEAD])).toEqual({ members: [LEAD], admins: [] });
  });

  test("WhatsApp's codes", () => {
    expect(memberStatusForCode(200)).toBe("added");
    expect(memberStatusForCode(409)).toBe("added");
    expect(memberStatusForCode(403)).toBe("invite_needed");
    expect(memberStatusForCode(404)).toBe("not_on_whatsapp");
    expect(memberStatusForCode(408)).toBe("failed");
    expect(memberStatusForCode(500)).toBe("failed");
  });

  test("settling members: a member left out of the report failed", () => {
    const settled = settleMembers([BHAVYA, LEAD, "+919800000001", "+919800000002"], [
      { phone: BHAVYA, code: 200 },
      { phone: LEAD, code: 403 },
      { phone: "+919800000001", code: 404 },
    ]);
    expect(settled.added).toEqual([BHAVYA]);
    expect(settled.inviteNeeded).toEqual([LEAD]);
    expect(settled.notOnWhatsapp).toEqual(["+919800000001"]);
    expect(settled.failed).toEqual(["+919800000002"]);
    expect(settled.members.find((m) => m.phone === "+919800000002")).toEqual({ phone: "+919800000002", status: "failed", code: null });
  });

  test("an admin not promoted is a note", () => {
    expect(unpromotedNote([BHAVYA], [BHAVYA])).toBeNull();
    expect(unpromotedNote([BHAVYA], [])).toContain(BHAVYA);
  });
});

describe("job outcomes", () => {
  const claimed: GroupJobState = { status: "claimed", attempts: 0, error: null };
  const ok = { ok: true as const, groupJid: "123@g.us", members: [], promoted: [], inviteCode: null };

  test("success from the claim, or late after an uncertain failure", () => {
    expect(groupJobOutcomeForResult(claimed, ok)).toEqual({ action: "done" });
    expect(groupJobOutcomeForResult({ status: "failed", attempts: 0, error: GROUP_UNCERTAIN_ERROR }, ok)).toEqual({ action: "done" });
    expect(groupJobOutcomeForResult({ status: "failed", attempts: 0, error: "boom" }, ok)).toEqual({ action: "ignore" });
    expect(groupJobOutcomeForResult({ status: "done", attempts: 0, error: null }, ok)).toEqual({ action: "ignore" });
    expect(groupJobOutcomeForResult({ status: "queued", attempts: 0, error: null }, ok)).toEqual({ action: "ignore" });
  });

  test("retryable requeues once, then fails", () => {
    const failure = { ok: false as const, error: "not ready", retryable: true };
    expect(groupJobOutcomeForResult(claimed, failure)).toEqual({ action: "requeue", error: "not ready" });
    expect(groupJobOutcomeForResult({ ...claimed, attempts: 1 }, failure)).toEqual({ action: "fail", error: "not ready", uncertain: false, groupJid: null });
  });

  test("uncertain or a group id: uncertain, never re-run", () => {
    expect(groupJobOutcomeForResult(claimed, { ok: false, error: "timed out", uncertain: true, retryable: true })).toEqual({
      action: "fail",
      error: "timed out",
      uncertain: true,
      groupJid: null,
    });
    expect(groupJobOutcomeForResult(claimed, { ok: false, error: "promote failed", retryable: true, groupJid: "9@g.us" })).toEqual({
      action: "fail",
      error: "promote failed",
      uncertain: true,
      groupJid: "9@g.us",
    });
  });

  test("a failure is only taken from the claim", () => {
    expect(groupJobOutcomeForResult({ status: "queued", attempts: 0, error: null }, { ok: false, error: "x" })).toEqual({ action: "ignore" });
  });

  test("stale jobs", () => {
    expect(groupJobOutcomeWhenStale(claimed)).toEqual({ action: "fail", error: GROUP_UNCERTAIN_ERROR, uncertain: true, groupJid: null });
    expect(groupJobOutcomeWhenStale({ status: "queued", attempts: 0, error: null })).toEqual({
      action: "fail",
      error: GROUP_QUEUED_EXPIRED_ERROR,
      uncertain: false,
      groupJid: null,
    });
    expect(groupJobOutcomeWhenStale({ status: "done", attempts: 0, error: null })).toEqual({ action: "ignore" });
  });

  test("the group after a create job", () => {
    expect(groupStatusAfterCreate({ action: "done" })).toBe("active");
    expect(groupStatusAfterCreate({ action: "requeue", error: "x" })).toBe("queued");
    expect(groupStatusAfterCreate({ action: "fail", error: "x", uncertain: true, groupJid: null })).toBe("uncertain");
    expect(groupStatusAfterCreate({ action: "fail", error: "x", uncertain: false, groupJid: null })).toBe("failed");
    expect(groupStatusAfterCreate({ action: "ignore" })).toBeNull();
  });
});

describe("parseGroupResult", () => {
  test("a success", () => {
    expect(
      parseGroupResult({
        ok: true,
        groupJid: "120363@g.us",
        members: [{ phone: "+91 98765 43210", code: 200 }, { phone: "junk", code: 200 }, { phone: BHAVYA }],
        promoted: [BHAVYA],
        inviteCode: "AbCdEf123",
      }),
    ).toEqual({ ok: true, groupJid: "120363@g.us", members: [{ phone: LEAD, code: 200 }], promoted: [BHAVYA], inviteCode: "AbCdEf123" });
  });

  test("a bad invite code is dropped; a missing group id is refused", () => {
    const parsed = parseGroupResult({ ok: true, groupJid: "1@g.us", members: [], inviteCode: "https://evil" });
    expect(parsed.ok && parsed.inviteCode).toBeNull();
    expect(() => parseGroupResult({ ok: true, groupJid: "1@s.whatsapp.net", members: [] })).toThrow(StationReportError);
  });

  test("a failure", () => {
    expect(parseGroupResult({ ok: false, error: "x", retryable: true, groupJid: "nope" })).toEqual({
      ok: false,
      error: "x",
      retryable: true,
      uncertain: false,
      groupJid: null,
    });
    expect(() => parseGroupResult({})).toThrow(StationReportError);
  });
});
