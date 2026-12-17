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

  test("an unresolved mention says so, with no URL", () => {
    expect(withMentionLinks("Ask @Asha Menon", [{ name: "Asha Menon", url: null }]))
      .toBe("Ask @Asha Menon\n\n[Mentioned: Asha Menon — profile not found]");
  });
});

describe("shared LinkedIn profile card (type names unverified)", () => {
  test("a profile attachment with a public slug is named with its link", () => {
    expect(inboundMessageText("", [{ attachment_type: "linkedin_profile", attachment_name: "Asha Menon", attachment_url: "https://www.linkedin.com/in/asha-menon-123/" }]))
      .toBe("[Shared a LinkedIn profile: Asha Menon — https://www.linkedin.com/in/asha-menon-123]");
  });
  test("an unknown type carrying a /in/ slug is read as a profile", () => {
    expect(inboundMessageText("fyi", [{ attachment_type: "mystery", attachment_url: "https://www.linkedin.com/in/raj-k" }]))
      .toBe("fyi\n\n[Shared a LinkedIn profile: raj-k — https://www.linkedin.com/in/raj-k]");
  });
  test("a member URN or missing link is not visible", () => {
    const hidden = "[Shared a LinkedIn profile — link not visible]";
    expect(inboundMessageText("", [{ attachment_type: "profile", attachment_url: "https://www.linkedin.com/in/ACoAAExample0Provider0Id0Only" }])).toBe(hidden);
    expect(inboundMessageText("", [{ attachment_type: "linkedin_profile" }])).toBe(hidden);
  });
  test("other types keep their labels", () => {
    expect(inboundMessageText("", [{ attachment_type: "mystery" }])).toBe("[Attachment]");
    expect(inboundMessageText("", [{ attachment_type: "linkedin_post", attachment_url: "https://www.linkedin.com/feed/update/urn:li:activity:1" }])).toBe("[Shared a LinkedIn post]");
  });
});
