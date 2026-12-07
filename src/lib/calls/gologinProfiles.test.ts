import { describe, expect, test } from "bun:test";
import { gologinErrorMessage, gologinProfileBody, isGologinFingerprint } from "./gologinProfiles";

const FINGERPRINT = {
  navigator: { userAgent: "Mozilla/5.0 (X11; Linux x86_64)", resolution: "1920x1080", language: "en-US,en;q=0.9", platform: "Linux x86_64", hardwareConcurrency: 8 },
  canvas: { mode: "noise" },
  webGLMetadata: { vendor: "Google Inc." },
  fonts: ["Arial"],
  os: "lin",
  autoLang: true,
  extensionsToNewProfiles: ["x"],
  userExtensionsToNewProfiles: ["y"],
};

describe("gologinProfileBody", () => {
  test("GoLogin's random browser identity with the known-good WhatsApp settings on top, named after the number", () => {
    const body = gologinProfileBody("Sales 1", FINGERPRINT);
    expect(body).toMatchObject({
      name: "AgentSDR - Sales 1",
      os: "lin",
      browserType: "chrome",
      navigator: { userAgent: "Mozilla/5.0 (X11; Linux x86_64)", resolution: "1920x1080", platform: "Linux x86_64", language: "en-US", hardwareConcurrency: 8 },
      autoLang: false,
      proxy: { mode: "none" },
      webRTC: { mode: "real", enable: true },
      timezone: { fillBasedOnIp: true },
      geolocation: { mode: "prompt", fillBasedOnIp: true },
    });
    for (const key of ["canvas", "fonts", "webGLMetadata", "extensionsToNewProfiles", "userExtensionsToNewProfiles"]) expect(body).not.toHaveProperty(key);
  });
  test("a fingerprint needs a user agent, a WxH resolution and a platform", () => {
    expect(isGologinFingerprint(FINGERPRINT)).toBe(true);
    expect(isGologinFingerprint({ navigator: { userAgent: "x", resolution: "big", platform: "p" } })).toBe(false);
    expect(isGologinFingerprint({ navigator: { resolution: "1x1", platform: "p" } })).toBe(false);
    expect(isGologinFingerprint(null)).toBe(false);
  });
});

describe("gologinErrorMessage", () => {
  test("a refused token points at the integration", () => {
    expect(gologinErrorMessage(401, "")).toContain("GoLogin refused the API token");
    expect(gologinErrorMessage(403, "{}")).toContain("Settings → WhatsApp → Integrations");
  });
  test("reads message or error from a JSON body", () => {
    expect(gologinErrorMessage(400, JSON.stringify({ message: "Profile limit reached" }))).toBe("GoLogin could not create the browser profile: Profile limit reached");
    expect(gologinErrorMessage(500, JSON.stringify({ error: "boom" }))).toContain("boom");
  });
  test("reads GoLogin's nested validation errors instead of [object Object]", () => {
    const body = JSON.stringify({ statusCode: 400, error: "Bad Request", message: [{ property: "navigator", children: [{ property: "userAgent", children: [], constraints: { isNotEmpty: "userAgent should not be empty" } }] }] });
    expect(gologinErrorMessage(400, body)).toBe("GoLogin could not create the browser profile: navigator.userAgent: userAgent should not be empty");
  });
  test("falls back to the trimmed text, capped, or the status", () => {
    expect(gologinErrorMessage(502, "  bad gateway \n")).toBe("GoLogin could not create the browser profile: bad gateway");
    expect(gologinErrorMessage(500, "x".repeat(1000)).length).toBeLessThan(400);
    expect(gologinErrorMessage(500, "")).toContain("HTTP 500");
  });
  test("names the action", () => {
    expect(gologinErrorMessage(404, "nope", "delete the browser profile")).toContain("could not delete the browser profile");
  });
});
