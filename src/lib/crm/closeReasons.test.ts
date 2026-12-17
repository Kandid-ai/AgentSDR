import { describe, expect, test } from "bun:test";
import { CRM_CLOSE_OUTCOMES, CRM_CLOSE_OUTCOME_LABELS, CRM_CLOSE_REASONS, CRM_CLOSE_REASON_MAX_LENGTH, parseCrmClose, parseSendClose } from "./closeReasons";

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

  test("a lead who referred us elsewhere can be closed as lost, and no reason is offered under two outcomes", () => {
    expect(CRM_CLOSE_REASONS.lost).toContain("Referred us to someone else");
    expect(parseCrmClose({ outcome: "lost", reason: "Referred us to someone else" }).ok).toBe(true);
    const all = CRM_CLOSE_OUTCOMES.flatMap((outcome) => CRM_CLOSE_REASONS[outcome].filter((reason) => reason !== "Price"));
    expect(new Set(all).size).toBe(all.length);
  });
});

describe("parseSendClose", () => {
  test("absent is a plain send", () => {
    expect(parseSendClose(undefined)).toEqual({ ok: true, close: null });
    expect(parseSendClose(null)).toEqual({ ok: true, close: null });
  });

  test("present, it must be a whole close", () => {
    expect(parseSendClose({ outcome: "lost", reason: " Not a fit " })).toEqual({ ok: true, close: { outcome: "lost", reason: "Not a fit" } });
    expect(parseSendClose({ outcome: "lost" }).ok).toBe(false);
    expect(parseSendClose({ reason: "Spam" }).ok).toBe(false);
    expect(parseSendClose("lost").ok).toBe(false);
    expect(parseSendClose(["lost", "x"]).ok).toBe(false);
  });
});
