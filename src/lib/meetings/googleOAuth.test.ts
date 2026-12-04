import { describe, expect, test } from "bun:test";
import { googleCalendarAuthorizeUrl, googleCalendarRedirectUri, grantsCalendarRead, idTokenEmail } from "./googleOAuth";

const idToken = (claims: Record<string, unknown>) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;

describe("Google Calendar OAuth", () => {
  test("the authorize URL asks for read-only calendar with offline access, every time", () => {
    const url = new URL(googleCalendarAuthorizeUrl({ clientId: "cid", redirectUri: "https://app.example.com/cb", state: "st", loginHint: "a@b.com" }));
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url.searchParams.get("scope")).toBe("openid email https://www.googleapis.com/auth/calendar.readonly");
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("prompt")).toBe("select_account consent");
    expect(url.searchParams.get("include_granted_scopes")).toBe("true");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("state")).toBe("st");
    expect(url.searchParams.get("login_hint")).toBe("a@b.com");
    expect(url.searchParams.get("redirect_uri")).toBe("https://app.example.com/cb");
  });

  test("the redirect URI is the public origin's callback", () => {
    expect(googleCalendarRedirectUri("https://app.agentsdr.ai/")).toBe("https://app.agentsdr.ai/api/integrations/google-calendar/callback");
    expect(googleCalendarRedirectUri(null)).toBeNull();
  });

  test("the account email comes from a verified id_token", () => {
    expect(idTokenEmail(idToken({ email: "Pulkit@Kandid.ai", email_verified: true }))).toBe("pulkit@kandid.ai");
    expect(idTokenEmail(idToken({ email: "x@y.com", email_verified: false }))).toBeNull();
    expect(idTokenEmail(idToken({}))).toBeNull();
    expect(idTokenEmail("not-a-jwt")).toBeNull();
    expect(idTokenEmail(null)).toBeNull();
  });

  test("calendar access must have been granted", () => {
    expect(grantsCalendarRead("openid https://www.googleapis.com/auth/calendar.readonly email")).toBe(true);
    expect(grantsCalendarRead("openid email")).toBe(false);
    expect(grantsCalendarRead(null)).toBe(false);
  });
});
