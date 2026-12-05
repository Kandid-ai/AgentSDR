import { describe, expect, test } from "bun:test";
import { UnsuccessfulRequestError } from "unipile-node-sdk";
import { crmSendErrorMessage, providerErrorStatus, providerStatusIsDefinite } from "./sendErrors";

function unipileRefusal(status: number, detail = "Recipient cannot be reached.") {
  return new UnsuccessfulRequestError({ status, type: "errors/test", title: "Refused", detail } as never);
}

describe("CRM send errors", () => {
  test("reads the status Unipile's SDK keeps on .body", () => {
    const error = unipileRefusal(422);
    expect(error.message).toBe("");
    expect(providerErrorStatus(error)).toBe(422);
  });

  test("a Unipile 4xx refusal is definite: nothing went out", () => {
    expect(providerStatusIsDefinite(unipileRefusal(422))).toBe(true);
    expect(providerStatusIsDefinite(unipileRefusal(404))).toBe(true);
  });

  test("rate limits, timeouts, conflicts and 5xx stay uncertain", () => {
    for (const status of [408, 409, 425, 429, 500, 503]) expect(providerStatusIsDefinite(unipileRefusal(status))).toBe(false);
    expect(providerStatusIsDefinite(new Error("getaddrinfo EAI_AGAIN api19.unipile.com"))).toBe(false);
  });

  test("still reads axios-style and plain status fields", () => {
    expect(providerStatusIsDefinite(Object.assign(new Error("bad"), { response: { status: 400 } }))).toBe(true);
    expect(providerStatusIsDefinite(Object.assign(new Error("bad"), { status: 403 }))).toBe(true);
    expect(providerStatusIsDefinite(Object.assign(new Error("bad"), { code: 429 }))).toBe(false);
  });

  test("the stored message carries the status and reason, never empty", () => {
    expect(crmSendErrorMessage(unipileRefusal(422))).toBe("HTTP 422 — Recipient cannot be reached.");
    expect(crmSendErrorMessage(new Error("getaddrinfo EAI_AGAIN api19.unipile.com"))).toBe("getaddrinfo EAI_AGAIN api19.unipile.com");
    expect(crmSendErrorMessage(new Error(""))).toBe("The provider refused the message without a reason");
  });
});
