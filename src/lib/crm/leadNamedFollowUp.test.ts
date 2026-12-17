import { describe, expect, test } from "bun:test";
import { leadNamedFollowUpAt, LEAD_NAMED_FOLLOW_UP_MAX_DAYS } from "./leadNamedFollowUp";

const now = new Date("2026-12-11T08:48:58Z");

describe("leadNamedFollowUpAt", () => {
  test("keeps a future day the lead named", () => {
    const at = new Date("2026-12-16T00:00:00+05:30");
    expect(leadNamedFollowUpAt(at, now)).toEqual(at);
  });
  test("drops none, a past day, or now", () => {
    expect(leadNamedFollowUpAt(null, now)).toBeNull();
    expect(leadNamedFollowUpAt(new Date("2026-12-01T00:00:00Z"), now)).toBeNull();
    expect(leadNamedFollowUpAt(now, now)).toBeNull();
    expect(leadNamedFollowUpAt(new Date("nope"), now)).toBeNull();
  });
  test("drops a day further out than the limit", () => {
    const far = new Date(now.getTime() + (LEAD_NAMED_FOLLOW_UP_MAX_DAYS + 1) * 86_400_000);
    expect(leadNamedFollowUpAt(far, now)).toBeNull();
  });
});
