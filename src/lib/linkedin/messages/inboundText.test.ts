import { describe, expect, test } from "bun:test";
import { inboundMessageSentAt, inboundMessageText } from "./inboundText";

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
