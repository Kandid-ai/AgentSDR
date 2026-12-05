import { describe, expect, test } from "bun:test";
import {
  withMentionLinks,
  inboundMentions,
  inboundMessageSentAt,
  inboundMessageText,
  linkedinProfileUrl,
} from "./inboundText";

describe("inboundMessageText", () => {
  test("plain text is unchanged apart from trimming", () => {
    expect(inboundMessageText("  Sounds good, call me Monday \n", [])).toBe("Sounds good, call me Monday");
  });

  test("an attachment-only reply is named (the payload Unipile sent on 2 Nov)", () => {
    expect(inboundMessageText("", [{
      attachment_id: "r4R26WmxWUqnHG031jUKmA",
      attachment_name: "Chandra Sekhar Sahu- Product Manager.pdf",
      attachment_size: 376642,
      attachment_type: "file",
      attachment_unavailable: false,
    }])).toBe("[File: Chandra Sekhar Sahu- Product Manager.pdf]");
  });

  test("text and attachments together", () => {
    expect(inboundMessageText("Here you go", [{ attachment_type: "img" }, { type: "audio", voice_note: true }]))
      .toBe("Here you go\n\n[Image]\n[Voice message]");
  });

  test("unknown or malformed attachments still count", () => {
    expect(inboundMessageText(null, [{ attachment_type: "sticker" }, null])).toBe("[Attachment]\n[Attachment]");
  });

  test("nothing at all is empty", () => {
    expect(inboundMessageText(undefined, undefined)).toBe("");
    expect(inboundMessageText("   ", [])).toBe("");
  });
});

describe("inboundMessageSentAt", () => {
  test("reads an ISO timestamp", () => {
    expect(inboundMessageSentAt("2026-11-02T17:11:08.450Z")).toEqual(new Date("2026-11-02T17:11:08.450Z"));
  });
  test("missing or unreadable is null", () => {
    expect(inboundMessageSentAt(undefined)).toBeNull();
    expect(inboundMessageSentAt("yesterday-ish")).toBeNull();
  });
});

describe("mentions", () => {
  // The payload Unipile sent on 4 Dec 2026.
  const raw = { "@Asha Menon": "ACoAAExample0Provider0Id0Only" };

  test("reads Unipile's mentions map", () => {
    expect(inboundMentions(raw)).toEqual([{ name: "Asha Menon", providerId: "ACoAAExample0Provider0Id0Only" }]);
  });

  test("ignores a missing or malformed map and empty entries", () => {
    expect(inboundMentions(undefined)).toEqual([]);
    expect(inboundMentions(null)).toEqual([]);
    expect(inboundMentions(["@x"])).toEqual([]);
    expect(inboundMentions({ "@": "ACo1", "@Name": "", "@Other": 5 })).toEqual([]);
  });

  test("one entry per person, at most five", () => {
    const many = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`@P${i}`, `id${i}`]));
    expect(inboundMentions({ ...many, "@Again": "id0" })).toHaveLength(5);
    expect(inboundMentions({ "@A": "same", "@B": "same" })).toEqual([{ name: "A", providerId: "same" }]);
  });

  test("the text carries each mentioned person's profile", () => {
    expect(withMentionLinks("Please connect with @Asha Menon for further discussions.", [
      { name: "Asha Menon", url: linkedinProfileUrl("asha-menon-123") },
    ])).toBe("Please connect with @Asha Menon for further discussions.\n\n[Mentioned: Asha Menon — https://www.linkedin.com/in/asha-menon-123]");
    expect(withMentionLinks("Hi", [])).toBe("Hi");
  });
});
