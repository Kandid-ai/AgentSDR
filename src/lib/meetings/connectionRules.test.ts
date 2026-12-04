import { describe, expect, test } from "bun:test";
import { connectionView, parseGoogleCredentials } from "./connectionRules";

describe("member connections", () => {
  test("Google credentials need a refresh token", () => {
    expect(parseGoogleCredentials(JSON.stringify({ refreshToken: "rt", scope: "openid" }))).toEqual({ refreshToken: "rt", scope: "openid" });
    expect(parseGoogleCredentials(JSON.stringify({ refreshToken: "rt" }))).toEqual({ refreshToken: "rt", scope: null });
    expect(parseGoogleCredentials("{}")).toBeNull();
    expect(parseGoogleCredentials("not json")).toBeNull();
  });

  test("a connection is shown with whose it is, never its credentials", () => {
    const view = connectionView(
      {
        id: "c1",
        provider: "google_calendar",
        userId: "u1",
        accountEmail: "pulkit@kandid.ai",
        status: "active",
        lastError: null,
        connectedAt: new Date("2026-12-04T10:00:00Z"),
        lastSyncedAt: null,
        // @ts-expect-error a stray field must not reach the view
        credentials: "v1.secret",
      },
      { name: "  ", email: "pulkit@kandid.ai" },
      "u1",
    );
    expect(view).toEqual({
      id: "c1",
      provider: "google_calendar",
      userId: "u1",
      userName: "pulkit@kandid.ai",
      userEmail: "pulkit@kandid.ai",
      accountEmail: "pulkit@kandid.ai",
      status: "active",
      lastError: null,
      connectedAt: "2026-12-04T10:00:00.000Z",
      lastSyncedAt: null,
      mine: true,
    });
  });
});
