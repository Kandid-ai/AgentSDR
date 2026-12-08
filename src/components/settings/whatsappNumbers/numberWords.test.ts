import { describe, expect, test } from "bun:test";
import { launcherForChoice, numberStatus } from "./numberWords";

const base = { status: "active" as const, link: null, openOn: "worker-1", phone: "+919800000000", linkedPhone: "+919800000000" };
const link = { requestedAt: "2026-12-07T10:00:00Z", code: "ABCD1234", screenshot: null, updatedAt: null, qr: false };

describe("numberStatus", () => {
  test("online when a worker holds it open", () => {
    expect(numberStatus(base).label).toBe("Online on the worker");
  });
  test("linked but no worker has it open", () => {
    expect(numberStatus({ ...base, openOn: null }).label).toBe("Linked — worker offline");
  });
  test("linking, with and without the code yet", () => {
    expect(numberStatus({ ...base, status: "onboarding", link }).label).toBe("Linking — type the code");
    expect(numberStatus({ ...base, status: "onboarding", link: { ...link, code: null } }).label).toBe("Linking — waiting for the code");
    expect(numberStatus({ ...base, status: "onboarding", link: { ...link, qr: true, code: null, screenshot: null } }).label).toBe("Linking — opening WhatsApp");
    expect(numberStatus({ ...base, status: "onboarding", link: { ...link, qr: true, code: null, screenshot: "data:image/jpeg;base64,x" } }).label).toBe("Linking — scan the QR code");
  });
  test("needs linking, logged out, paused, banned", () => {
    expect(numberStatus({ ...base, status: "onboarding", linkedPhone: null }).label).toBe("Needs linking");
    expect(numberStatus({ ...base, status: "logged_out" }).label).toBe("Logged out");
    expect(numberStatus({ ...base, status: "paused" }).label).toBe("Paused");
    expect(numberStatus({ ...base, status: "banned", link }).label).toBe("Banned");
  });
  test("logged in as another number", () => {
    const status = numberStatus({ ...base, linkedPhone: "+919811111111" });
    expect(status.label).toBe("Linked to another number");
    expect(status.tone).toBe("red");
  });
});

describe("launcherForChoice", () => {
  test("automatic GoLogin sends no profile id, so the server creates one", () => {
    expect(launcherForChoice("gologin_auto", "ignored")).toEqual({ launcher: "gologin_sdk", gologinProfileId: null });
  });
  test("an existing profile carries its id", () => {
    expect(launcherForChoice("gologin_existing", " abc ")).toEqual({ launcher: "gologin_sdk", gologinProfileId: "abc" });
  });
  test("other browsers carry none", () => {
    expect(launcherForChoice("cloak", "abc")).toEqual({ launcher: "cloak", gologinProfileId: null });
  });
});
