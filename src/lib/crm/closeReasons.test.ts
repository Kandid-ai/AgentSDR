import { describe, expect, test } from "bun:test";
import { CRM_CLOSE_OUTCOMES, CRM_CLOSE_OUTCOME_LABELS, CRM_CLOSE_REASONS, CRM_CLOSE_REASON_MAX_LENGTH, parseCrmClose } from "./closeReasons";

describe("parseCrmClose", () => {
  test("an outcome and a trimmed reason", () => {
    expect(parseCrmClose({ outcome: "lost", reason: "  Price " })).toEqual({ ok: true, outcome: "lost", reason: "Price" });
    expect(parseCrmClose({ outcome: "churned", reason: "Switched tool" }).ok).toBe(true);
  });

  test("both are required", () => {
    expect(parseCrmClose({ reason: "Spam" }).ok).toBe(false);
    expect(parseCrmClose({ outcome: "discarded" }).ok).toBe(false);
    expect(parseCrmClose({ outcome: "discarded", reason: "   " }).ok).toBe(false);
    expect(parseCrmClose({ outcome: "won", reason: "x" }).ok).toBe(false);
  });

  test("the reason is bounded", () => {
    expect(parseCrmClose({ outcome: "lost", reason: "x".repeat(CRM_CLOSE_REASON_MAX_LENGTH + 1) }).ok).toBe(false);
  });

  test("every outcome has a label and suggested reasons", () => {
    for (const outcome of CRM_CLOSE_OUTCOMES) {
      expect(CRM_CLOSE_OUTCOME_LABELS[outcome]).toBeTruthy();
      expect(CRM_CLOSE_REASONS[outcome].length).toBeGreaterThan(0);
    }
  });
});
