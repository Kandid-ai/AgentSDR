import { describe, expect, test } from "bun:test";
import { classifySendError, EmailSendError } from "./sendErrors";

function systemError(code: string, message: string) {
  return Object.assign(new Error(message), { code });
}

function httpError(status: number, message: string) {
  return Object.assign(new Error(message), { response: { status } });
}

describe("classifySendError", () => {
  test("a DNS failure signing in to Google never sent anything", () => {
    const err = new EmailSendError(
      "auth",
      systemError("EAI_AGAIN", "request to https://oauth2.googleapis.com/token failed, reason: getaddrinfo EAI_AGAIN oauth2.googleapis.com"),
    );
    expect(classifySendError(err).kind).toBe("not_sent");
  });

  test("the DNS code is found through a wrapped cause too", () => {
    const inner = systemError("EAI_AGAIN", "getaddrinfo EAI_AGAIN gmail.googleapis.com");
    const outer = Object.assign(new Error("request failed"), { cause: inner });
    expect(classifySendError(new EmailSendError("send", outer)).kind).toBe("not_sent");
  });

  test("delegation refused is the mailbox's problem, not the lead's", () => {
    const err = new EmailSendError(
      "auth",
      httpError(401, "unauthorized_client: Client is unauthorized to retrieve access tokens using this method"),
    );
    expect(classifySendError(err).kind).toBe("mailbox");
    expect(classifySendError(new EmailSendError("auth", new Error("invalid_grant: No valid verifier for issuer"))).kind).toBe("mailbox");
  });

  test("Gmail answering with an error means it did not take the message", () => {
    expect(classifySendError(new EmailSendError("send", httpError(500, "Error 500 (Server Error)"))).kind).toBe("not_sent");
    expect(classifySendError(new EmailSendError("send", httpError(429, "Too many requests"))).kind).toBe("not_sent");
    expect(classifySendError(new EmailSendError("send", httpError(400, "Invalid To header"))).kind).toBe("not_sent");
    expect(classifySendError(new EmailSendError("send", httpError(403, "User-rate limit exceeded"))).kind).toBe("not_sent");
    expect(classifySendError(new EmailSendError("send", httpError(403, "Delegation denied for x@y.com"))).kind).toBe("mailbox");
  });

  test("a connection that dropped mid-send may have reached Gmail", () => {
    expect(classifySendError(new EmailSendError("send", systemError("ECONNRESET", "socket hang up"))).kind).toBe("uncertain");
    expect(classifySendError(new EmailSendError("send", systemError("ETIMEDOUT", "timed out"))).kind).toBe("uncertain");
  });

  test("an error that did not come from sendEmail is never assumed unsent", () => {
    expect(classifySendError(new Error("boom")).kind).toBe("uncertain");
  });

  test("building the message failed before anything was sent", () => {
    expect(classifySendError(new EmailSendError("prepare", new Error("bad address"))).kind).toBe("not_sent");
  });
});
