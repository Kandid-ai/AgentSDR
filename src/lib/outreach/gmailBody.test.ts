import { describe, expect, test } from "bun:test";
import { attachmentLabels, extractBodyText } from "./gmail";
import { crmReplyText, EMPTY_REPLY_TEXT } from "./replyBridge";

const b64 = (text: string) => Buffer.from(text, "utf-8").toString("base64");

describe("extractBodyText", () => {
  test("prefers text/plain", () => {
    expect(extractBodyText({
      mimeType: "multipart/alternative",
      parts: [
        { mimeType: "text/plain", body: { data: b64("Hello there") } },
        { mimeType: "text/html", body: { data: b64("<p>Hello there</p>") } },
      ],
    })).toBe("Hello there");
  });

  test("a blank text/plain part falls through to the HTML (Outlook auto-replies)", () => {
    expect(extractBodyText({
      mimeType: "multipart/alternative",
      parts: [
        { mimeType: "text/plain", body: { data: b64("\r\n") } },
        { mimeType: "text/html", body: { data: b64("<p>I am out of office until Monday.</p>") } },
      ],
    })).toBe("<p>I am out of office until Monday.</p>");
  });

  test("finds text nested inside multipart/mixed", () => {
    expect(extractBodyText({
      mimeType: "multipart/mixed",
      parts: [
        { mimeType: "multipart/alternative", parts: [{ mimeType: "text/plain", body: { data: b64("Nested") } }] },
        { mimeType: "application/pdf", body: { attachmentId: "x" } },
      ],
    })).toBe("Nested");
  });

  test("nothing readable is null", () => {
    expect(extractBodyText({ mimeType: "multipart/mixed", parts: [{ mimeType: "image/png", body: { attachmentId: "x" } }] })).toBeNull();
    expect(extractBodyText(undefined)).toBeNull();
  });
});

describe("crmReplyText", () => {
  test("a reply with no text still reaches the CRM", () => {
    expect(crmReplyText(null)).toBe(EMPTY_REPLY_TEXT);
    expect(crmReplyText("\r\n")).toBe(EMPTY_REPLY_TEXT);
    expect(crmReplyText("Thanks!")).toBe("Thanks!");
  });
});

describe("attachment labels", () => {
  const pdf = { mimeType: "application/pdf", filename: "CV.pdf", body: { attachmentId: "a" }, headers: [{ name: "Content-Disposition", value: 'attachment; filename="CV.pdf"' }] };
  const logo = { mimeType: "image/png", filename: "logo.png", body: { attachmentId: "b" }, headers: [{ name: "Content-ID", value: "<logo@x>" }, { name: "Content-Disposition", value: "inline" }] };
  const cidOnly = { mimeType: "image/png", filename: "image001.png", body: { attachmentId: "c" }, headers: [{ name: "Content-ID", value: "<i1>" }] };

  test("text is followed by one line per real attachment; inline images are skipped", () => {
    expect(extractBodyText({
      mimeType: "multipart/mixed",
      parts: [{ mimeType: "text/plain", body: { data: b64("See attached.\n") } }, pdf, logo, cidOnly],
    })).toBe("See attached.\n\n[Attachment: CV.pdf]");
  });

  test("an attachment-only email stores the labels, so it is not empty", () => {
    const text = extractBodyText({ mimeType: "multipart/mixed", parts: [pdf] });
    expect(text).toBe("[Attachment: CV.pdf]");
    expect(crmReplyText(text)).toBe("[Attachment: CV.pdf]");
    expect(crmReplyText(extractBodyText({ mimeType: "multipart/mixed", parts: [logo] }))).toBe(EMPTY_REPLY_TEXT);
  });

  test("an HTML body stays HTML with the labels as paragraphs", () => {
    expect(extractBodyText({
      mimeType: "multipart/mixed",
      parts: [{ mimeType: "text/html", body: { data: b64("<p>Hi</p>") } }, { ...pdf, filename: "A&B.pdf" }],
    })).toBe("<p>Hi</p><p>[Attachment: A&amp;B.pdf]</p>");
  });

  test("at most five labels, nested parts included", () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ ...pdf, filename: `f${i}.pdf` }));
    expect(attachmentLabels({ mimeType: "multipart/mixed", parts: [{ mimeType: "multipart/mixed", parts: many }] })).toHaveLength(5);
  });
});
