import { describe, expect, test } from "bun:test";
import { failedMailboxError, MAILBOX_REFUSALS_BEFORE_FAILED, mailboxAlertRecipients, refusalVerdict } from "./mailboxHealth";

describe("mailbox health", () => {
  test("a refusal rests the mailbox until enough come in a row", () => {
    expect(refusalVerdict(1)).toBe("rest");
    expect(refusalVerdict(MAILBOX_REFUSALS_BEFORE_FAILED - 1)).toBe("rest");
    expect(refusalVerdict(MAILBOX_REFUSALS_BEFORE_FAILED)).toBe("mark_failed");
    expect(refusalVerdict(MAILBOX_REFUSALS_BEFORE_FAILED + 4)).toBe("mark_failed");
  });

  test("the stored error says what happened and what to do", () => {
    const message = failedMailboxError(3, "unauthorized_client");
    expect(message).toContain("3 times in a row");
    expect(message).toContain("Test connection");
    expect(message).toContain("unauthorized_client");
  });

  test("owners and admins are told, each once; members and people without an email are not", () => {
    expect(mailboxAlertRecipients([
      { email: "owner@acme.test", role: "owner" },
      { email: "Owner@acme.test", role: "admin" },
      { email: "admin@acme.test", role: "member,admin" },
      { email: "rep@acme.test", role: "member" },
      { email: null, role: "admin" },
      { email: "  ", role: "owner" },
    ])).toEqual(["owner@acme.test", "admin@acme.test"]);
  });
});
