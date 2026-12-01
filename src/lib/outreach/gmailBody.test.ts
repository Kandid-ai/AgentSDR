import { describe, expect, test } from "bun:test";
import { extractBodyText } from "./gmail";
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
