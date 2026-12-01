import { describe, expect, test } from "bun:test";
import { findClaimedMessage, isSameText } from "./uncertainSends";

const claimedAt = new Date("2026-11-20T10:00:00.000Z");
const text = "Hi Asha, following up on my note about the Meta ads. Worth a 15-minute chat this week?";

describe("isSameText", () => {
  test("ignores whitespace differences", () => {
    expect(isSameText(text, `  ${text.replace(/ /g, "  ")}\n`)).toBe(true);
  });
  test("matches when LinkedIn trims the tail", () => {
    expect(isSameText(text, text.slice(0, 85))).toBe(true);
  });
  test("different messages do not match", () => {
    expect(isSameText(text, "Hi Asha, thanks for connecting!")).toBe(false);
  });
  test("short or empty texts need an exact match", () => {
    expect(isSameText("Thanks!", "Thanks! See you")).toBe(false);
    expect(isSameText("", "")).toBe(false);
  });
});

describe("findClaimedMessage", () => {
  test("finds our message sent after the claim", () => {
    const found = findClaimedMessage([
      { id: "m3", text: "Sounds good", is_sender: 0, timestamp: "2026-11-20T11:00:00.000Z" },
      { id: "m2", text, is_sender: 1, timestamp: "2026-11-20T10:00:04.000Z" },
    ], { text, claimedAt });
    expect(found).toEqual({ id: "m2", sentAt: new Date("2026-11-20T10:00:04.000Z") });
  });

  test("the person's message with the same text is not ours", () => {
    expect(findClaimedMessage([{ id: "m1", text, is_sender: 0, timestamp: "2026-11-20T10:00:04.000Z" }], { text, claimedAt })).toBeNull();
  });

  test("an older identical message is an earlier send, not this claim", () => {
    expect(findClaimedMessage([{ id: "m0", text, is_sender: true, timestamp: "2026-11-01T10:00:00.000Z" }], { text, claimedAt })).toBeNull();
  });

  test("a message without a timestamp still counts, dated at the claim", () => {
    expect(findClaimedMessage([{ id: "m2", text, is_sender: true }], { text, claimedAt })).toEqual({ id: "m2", sentAt: claimedAt });
  });

  test("empty chat: not sent", () => {
    expect(findClaimedMessage([], { text, claimedAt })).toBeNull();
  });
});
