import { describe, expect, test } from "bun:test";
import {
  GROUP_MEMBER_UNKNOWN,
  addRpcCode,
  checkedGroupResult,
  createParticipants,
  e164Digits,
  inviteCodeFrom,
  isGroupJid,
  jidPhoneDigits,
  memberResults,
  normalizeGroupJob,
  participantCode,
  phoneJid,
} from "./groups";

describe("numbers and ids", () => {
  test("E.164 to digits and back to a WhatsApp id", () => {
    expect(e164Digits("+919812345678")).toBe("919812345678");
    expect(e164Digits(" +91 98123-45678 ")).toBe("919812345678");
    expect(e164Digits("12345")).toBeNull();
    expect(e164Digits("+91abc")).toBeNull();
    expect(e164Digits(919812345678)).toBeNull();
    expect(phoneJid("919812345678")).toBe("919812345678@c.us");
  });
  test("only phone ids give digits", () => {
    expect(jidPhoneDigits("919812345678@c.us")).toBe("919812345678");
    expect(jidPhoneDigits("919812345678:12@s.whatsapp.net")).toBe("919812345678");
    expect(jidPhoneDigits("123456789012345@lid")).toBeNull();
    expect(jidPhoneDigits("120363012345678901@g.us")).toBeNull();
    expect(isGroupJid("120363012345678901@g.us")).toBe(true);
    expect(isGroupJid("919812345678-1600000000@g.us")).toBe(true);
    expect(isGroupJid("919812345678@c.us")).toBe(false);
  });
});

describe("normalizeGroupJob", () => {
  test("a create job: members deduplicated, admins kept only if members", () => {
    const out = normalizeGroupJob({
      id: "j1",
      stationId: "s1",
      kind: "create",
      title: "  Acme × Kandid ",
      members: ["+919800000001", "+91 98000 00001", "+919800000002"],
      admins: ["+919800000001", "+919800000009"],
    });
    expect(out).toEqual({
      ok: true,
      job: { id: "j1", stationId: "s1", kind: "create", title: "Acme × Kandid", members: ["+919800000001", "+919800000002"], admins: ["+919800000001"] },
    });
  });
  test("refuses what cannot be run", () => {
    expect(normalizeGroupJob(null).ok).toBe(false);
    expect(normalizeGroupJob({ id: "j", kind: "create", title: "", members: ["+919800000001"], admins: [] }).ok).toBe(false);
    expect(normalizeGroupJob({ id: "j", kind: "create", title: "T", members: [], admins: [] }).ok).toBe(false);
    expect(normalizeGroupJob({ id: "j", kind: "create", title: "T", members: ["nope"], admins: [] }).ok).toBe(false);
    expect(normalizeGroupJob({ id: "j", kind: "add", groupJid: "919800000001@c.us", members: ["+919800000001"] }).ok).toBe(false);
    expect(normalizeGroupJob({ id: "j", kind: "rename", members: ["+919800000001"] }).ok).toBe(false);
  });
  test("an add job", () => {
    expect(normalizeGroupJob({ id: "j", stationId: "s", kind: "add", groupJid: "120363000000000001@g.us", members: ["+919800000003"] })).toEqual({
      ok: true,
      job: { id: "j", stationId: "s", kind: "add", groupJid: "120363000000000001@g.us", members: ["+919800000003"] },
    });
  });
});

describe("createGroup's answer", () => {
  test("codes: absent is 200, numeric strings read, junk unknown", () => {
    expect(participantCode(undefined)).toBe(200);
    expect(participantCode(403)).toBe(403);
    expect(participantCode("408")).toBe(408);
    expect(participantCode("x")).toBe(GROUP_MEMBER_UNKNOWN);
  });

  const toDigits = (wid: unknown) => {
    const jid = (wid as { _serialized?: string })?._serialized ?? "";
    if (jid === "999@lid") return "919800000002"; // a lid WhatsApp maps to a phone
    return jidPhoneDigits(jid);
  };

  test("maps each requested member by number, lids resolved, 404s from the existence check", () => {
    const raw = [
      { wid: { _serialized: "919800000001@c.us" } },
      { wid: { _serialized: "999@lid" }, error: 403 },
      { wid: { _serialized: "910000000000@c.us" }, type: "superadmin" }, // the creator
    ];
    const answers = createParticipants(raw, toDigits);
    const results = memberResults(["+919800000001", "+919800000002", "+919800000003"], new Set(["919800000003"]), answers);
    expect(results).toEqual([
      { phone: "+919800000001", code: 200 },
      { phone: "+919800000002", code: 403 },
      { phone: "+919800000003", code: 404 },
    ]);
  });

  test("one unmatched member takes the one unresolved answer; otherwise unknown", () => {
    const one = memberResults(["+919800000001", "+919800000002"], new Set(), [
      { digits: "919800000001", code: 200 },
      { digits: null, code: 403 },
    ]);
    expect(one[1]).toEqual({ phone: "+919800000002", code: 403 });
    const two = memberResults(["+919800000001", "+919800000002"], new Set(), [
      { digits: null, code: 200 },
      { digits: null, code: 403 },
    ]);
    expect(two.map((r) => r.code)).toEqual([GROUP_MEMBER_UNKNOWN, GROUP_MEMBER_UNKNOWN]);
  });

  test("a malformed participant list or a throwing resolver does not throw", () => {
    expect(createParticipants(null, toDigits)).toEqual([]);
    expect(
      createParticipants([{ wid: {} }, null], () => {
        throw new Error("boom");
      }),
    ).toEqual([{ digits: null, code: 200 }]);
  });
});

describe("the add-participants RPC's answer", () => {
  const success = (error?: string) => ({
    name: "AddParticipantsResponseSuccess",
    value: {
      addParticipant: [
        {
          addParticipantsParticipantAddedOrNonRegisteredWaUserParticipantErrorLidResponseMixinGroup: {
            value: { addParticipantsParticipantMixins: { name: "ParticipantRequestCodeCanBeSent", value: { error } } },
          },
        },
      ],
    },
  });
  test("success with and without a per-person error", () => {
    expect(addRpcCode(success())).toBe(200);
    expect(addRpcCode(success("403"))).toBe(403);
    expect(addRpcCode(success("408"))).toBe(408);
  });
  test("client and server errors", () => {
    expect(addRpcCode({ name: "AddParticipantsResponseClientError", value: { errorAddParticipantsClientErrors: { value: { code: "409" } } } })).toBe(409);
    expect(addRpcCode({ name: "AddParticipantsResponseServerError", value: { errorServerErrors: { value: { code: 500 } } } })).toBe(500);
  });
  test("anything else is unknown", () => {
    expect(addRpcCode(null)).toBe(GROUP_MEMBER_UNKNOWN);
    expect(addRpcCode({ name: "Something" })).toBe(GROUP_MEMBER_UNKNOWN);
    expect(addRpcCode({ name: "AddParticipantsResponseClientError", value: {} })).toBe(GROUP_MEMBER_UNKNOWN);
  });
});

describe("invite code", () => {
  test("a string, or an object with code", () => {
    expect(inviteCodeFrom("AbCdEf123456")).toBe("AbCdEf123456");
    expect(inviteCodeFrom({ code: "AbCdEf123456" })).toBe("AbCdEf123456");
    expect(inviteCodeFrom(undefined)).toBeNull();
    expect(inviteCodeFrom({ code: "" })).toBeNull();
    expect(inviteCodeFrom("https://chat.whatsapp.com/x")).toBeNull();
  });
});

describe("checkedGroupResult", () => {
  test("passes a good ok result through", () => {
    const ok = { ok: true as const, groupJid: "120363000000000001@g.us", members: [{ phone: "+919800000001", code: 200 }], promoted: ["+919800000001"], inviteCode: "Abc123xyz" };
    expect(checkedGroupResult(ok)).toEqual(ok);
  });
  test("a malformed ok result is an uncertain failure, keeping the group id", () => {
    expect(checkedGroupResult({ ok: true, groupJid: "120363000000000001@g.us", members: "x" })).toEqual({
      ok: false,
      uncertain: true,
      groupJid: "120363000000000001@g.us",
      error: "WhatsApp Web gave a malformed group result",
    });
    expect(checkedGroupResult(undefined)).toMatchObject({ ok: false, uncertain: true });
    expect(checkedGroupResult({ ok: "yes" })).toMatchObject({ ok: false, uncertain: true });
  });
  test("failures keep retryable / uncertain apart; uncertain wins", () => {
    expect(checkedGroupResult({ ok: false, retryable: true, error: "not synced" })).toEqual({ ok: false, retryable: true, error: "not synced" });
    expect(checkedGroupResult({ ok: false, retryable: true, uncertain: true, error: "e", groupJid: "1@g.us" })).toEqual({
      ok: false,
      uncertain: true,
      groupJid: "1@g.us",
      error: "e",
    });
    expect(checkedGroupResult({ ok: false, error: "" })).toEqual({ ok: false, error: "The group job failed" });
  });
});
