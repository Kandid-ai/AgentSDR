import { describe, expect, test } from "bun:test";
import { gologinErrorMessage, gologinProfileBody } from "./gologinProfiles";

describe("gologinProfileBody", () => {
  test("is the known-good WhatsApp profile, named after the number", () => {
    expect(gologinProfileBody("Sales 1")).toEqual({
      name: "AgentSDR - Sales 1",
      os: "lin",
      browserType: "chrome",
      navigator: { language: "en-US" },
      autoLang: false,
      proxy: { mode: "none" },
      webRTC: { mode: "real", enable: true },
      timezone: { fillBasedOnIp: true },
      geolocation: { mode: "prompt", fillBasedOnIp: true },
    });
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
  test("falls back to the trimmed text, capped, or the status", () => {
    expect(gologinErrorMessage(502, "  bad gateway \n")).toBe("GoLogin could not create the browser profile: bad gateway");
    expect(gologinErrorMessage(500, "x".repeat(1000)).length).toBeLessThan(400);
    expect(gologinErrorMessage(500, "")).toContain("HTTP 500");
  });
  test("names the action", () => {
    expect(gologinErrorMessage(404, "nope", "delete the browser profile")).toContain("could not delete the browser profile");
  });
});
