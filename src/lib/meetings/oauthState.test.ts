import { describe, expect, test } from "bun:test";
import { OAUTH_STATE_TTL_MS, signOAuthState, verifyOAuthState } from "./oauthState";

const SECRET = "test-secret";
const NOW = new Date("2026-12-04T10:00:00Z");
const ORG = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";

function state(nonce = "nonce-123") {
  return signOAuthState({ organizationId: ORG, userId: USER, nonce }, SECRET, NOW);
}
const check = (value: string, overrides: Partial<Parameters<typeof verifyOAuthState>[1]> = {}) =>
  verifyOAuthState(value, { secret: SECRET, cookieNonce: "nonce-123", organizationId: ORG, userId: USER, now: NOW, ...overrides });

describe("Google OAuth state", () => {
  test("a fresh state with its cookie verifies", () => {
    expect(check(state())).toMatchObject({ o: ORG, u: USER, n: "nonce-123" });
  });

  test("a tampered state, another secret or another browser's cookie is refused", () => {
    const value = state();
    const [body, signature] = value.split(".");
    const forged = Buffer.from(JSON.stringify({ o: "other", u: USER, n: "nonce-123", e: NOW.getTime() + 1000 })).toString("base64url");
    expect(check(`${forged}.${signature}`)).toBeNull();
    expect(check(`${body}.${signature}x`)).toBeNull();
    expect(check(value, { secret: "other" })).toBeNull();
    expect(check(value, { cookieNonce: "nonce-999" })).toBeNull();
    expect(check(value, { cookieNonce: null })).toBeNull();
    expect(check("garbage")).toBeNull();
  });

  test("it expires, and it belongs to the person and organization that started it", () => {
    expect(check(state(), { now: new Date(NOW.getTime() + OAUTH_STATE_TTL_MS + 1) })).toBeNull();
    expect(check(state(), { organizationId: "33333333-3333-4333-8333-333333333333" })).toBeNull();
    expect(check(state(), { userId: "44444444-4444-4444-8444-444444444444" })).toBeNull();
  });
});
