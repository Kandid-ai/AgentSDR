import { describe, expect, test } from "bun:test";
import {
  CALL_ALERT_WINDOW_MS,
  callAlertRecipients,
  callRequestedActionLabel,
  callRequestedAlertEmail,
  callTaskNotes,
  extractPhoneNumbers,
  isCallAlertDue,
  phoneFromTaskNotes,
  pickCallbackPhone,
  replyExcerpt,
} from "./callRequested";

const numbers = (text: string, country = "IN") => extractPhoneNumbers(text, country).map((phone) => phone.e164);

describe("extractPhoneNumbers", () => {
  test("Indian mobile formats", () => {
    expect(numbers("call me on +91 98765 43210")).toEqual(["+919876543210"]);
    expect(numbers("my number is 098765-43210")).toEqual(["+919876543210"]);
    expect(numbers("9876543210")).toEqual(["+919876543210"]);
    expect(numbers("ring me: 98765.43210 after 6")).toEqual(["+919876543210"]);
    expect(numbers("+91-98765-43210 please")).toEqual(["+919876543210"]);
    expect(numbers("whatsapp 91 98765 43210")).toEqual(["+919876543210"]);
    expect(numbers("0091 98765 43210")).toEqual(["+919876543210"]);
  });

  test("international numbers carry their own country", () => {
    expect(numbers("I'm in London, +44 20 7946 0958")).toEqual(["+442079460958"]);
    expect(numbers("US cell +1 (415) 555-2671")).toEqual(["+14155552671"]);
    expect(numbers("dial 0044 20 7946 0958")).toEqual(["+442079460958"]);
  });

  test("a number run together with the words after it still reads", () => {
    expect(numbers("call 98765 43210 2 pm works")).toEqual(["+919876543210"]);
  });

  test("several numbers, in order, without repeats", () => {
    expect(numbers("9876543210 or 91234 56789, office 9876543210")).toEqual(["+919876543210", "+919123456789"]);
  });

  test("ignores dates", () => {
    expect(numbers("let's talk on 04-12-2026")).toEqual([]);
    expect(numbers("by 2026.12.04 or 4/12/2026")).toEqual([]);
    expect(numbers("our plan for 2025-2026")).toEqual([]);
  });

  test("ignores amounts", () => {
    expect(numbers("budget is ₹ 9876543210")).toEqual([]);
    expect(numbers("Rs. 9876543210/- per year")).toEqual([]);
    expect(numbers("we did 9876543210 rupees")).toEqual([]);
    expect(numbers("revenue 98765432.50")).toEqual([]);
    expect(numbers("$ 4155552671")).toEqual([]);
  });

  test("ignores order and reference ids", () => {
    expect(numbers("Order #9876543210 never arrived")).toEqual([]);
    expect(numbers("order id: 9876543210")).toEqual([]);
    expect(numbers("invoice no. 9876543210")).toEqual([]);
    expect(numbers("AWB 9876543210")).toEqual([]);
    expect(numbers("OD9876543210 and #9123456789")).toEqual([]);
    expect(numbers("see example.com/9876543210")).toEqual([]);
  });

  test("bare Indian numbers must look like a mobile", () => {
    expect(numbers("ref 1234567890")).toEqual([]);
    expect(numbers("we sold 5000000000 units")).toEqual([]);
    expect(numbers("1234567890")).toEqual([]);
    // A trunk 0 marks a landline someone wrote as a phone.
    expect(numbers("office 011-2345 6789")).toEqual(["+911123456789"]);
  });

  test("without a default country only + numbers parse", () => {
    expect(extractPhoneNumbers("9876543210 or +91 98765 43211").map((phone) => phone.e164)).toEqual(["+919876543211"]);
  });
});

describe("pickCallbackPhone", () => {
  test("the latest inbound first, then earlier inbound ones", () => {
    expect(pickCallbackPhone([
      { direction: "inbound", text: "Sure, call me" },
      { direction: "outbound", text: "Can we talk?" },
      { direction: "inbound", text: "I'm on 9876543210" },
    ], "IN")?.e164).toBe("+919876543210");
    expect(pickCallbackPhone([
      { direction: "inbound", text: "call me on 9123456789" },
      { direction: "inbound", text: "I'm on 9876543210" },
    ], "IN")?.e164).toBe("+919123456789");
  });

  test("never our own number from a signature or quoted history", () => {
    expect(pickCallbackPhone([
      { direction: "inbound", text: "Call me please\n\nOn Mon, Dec 1, 2026 at 10:00 Pulkit wrote:\n> Pulkit | +91 99999 88888" },
      { direction: "outbound", text: "Hi\nPulkit | +91 99999 88888" },
    ], "IN")).toBeNull();
    expect(pickCallbackPhone([
      { direction: "inbound", text: "Reach me at 99999 88888 or 9876543210" },
      { direction: "outbound", text: "Pulkit | +91 99999 88888" },
    ], "IN")?.e164).toBe("+919876543210");
  });

  test("none found", () => {
    expect(pickCallbackPhone([{ direction: "inbound", text: "Let's talk on the phone" }], "IN")).toBeNull();
  });
});

describe("alert window", () => {
  const now = new Date("2026-12-04T12:00:00Z");
  test("first alert goes out", () => expect(isCallAlertDue(null, now)).toBe(true));
  test("within 12 hours it does not", () => {
    expect(isCallAlertDue(new Date(now.getTime() - 60_000), now)).toBe(false);
    expect(isCallAlertDue(new Date(now.getTime() - CALL_ALERT_WINDOW_MS + 1), now)).toBe(false);
  });
  test("after 12 hours it does", () => expect(isCallAlertDue(new Date(now.getTime() - CALL_ALERT_WINDOW_MS), now)).toBe(true));
});

describe("callAlertRecipients", () => {
  const members = [
    { userId: "owner", email: "owner@x.com", role: "owner" },
    { userId: "admin", email: "admin@x.com", role: "member,admin" },
    { userId: "rep", email: "rep@x.com", role: "member" },
    { userId: "boss", email: "OWNER@x.com", role: "admin" },
  ];
  test("the record's owner", () => {
    expect(callAlertRecipients({ recordOwnerUserId: "rep", pipelineDefaultOwnerUserId: "admin", members }))
      .toEqual({ reason: "owner", emails: ["rep@x.com"] });
  });
  test("else the pipeline's default owner", () => {
    expect(callAlertRecipients({ recordOwnerUserId: null, pipelineDefaultOwnerUserId: "rep", members }))
      .toEqual({ reason: "pipeline_owner", emails: ["rep@x.com"] });
  });
  test("an owner who left falls through", () => {
    expect(callAlertRecipients({ recordOwnerUserId: "gone", pipelineDefaultOwnerUserId: "rep", members }).reason).toBe("pipeline_owner");
  });
  test("else every owner and admin, once each", () => {
    expect(callAlertRecipients({ recordOwnerUserId: null, pipelineDefaultOwnerUserId: null, members }))
      .toEqual({ reason: "admins", emails: ["owner@x.com", "admin@x.com"] });
  });
  test("nobody", () => {
    expect(callAlertRecipients({ recordOwnerUserId: null, pipelineDefaultOwnerUserId: null, members: [{ userId: "rep", email: "rep@x.com", role: "member" }] }))
      .toEqual({ reason: "none", emails: [] });
  });
});

describe("task notes and label", () => {
  test("notes carry a tel: link the label reads back", () => {
    const notes = callTaskNotes({ phone: "+919876543210", excerpt: "Call me" });
    expect(notes).toContain("tel:+919876543210");
    expect(notes).toContain("They wrote: \"Call me\"");
    expect(phoneFromTaskNotes(notes)).toBe("+919876543210");
    expect(callRequestedActionLabel({ taskNotes: notes, personPhone: "+919123456789" })).toBe("Call requested — call +91 98765 43210");
  });
  test("label falls back to the person's phone, then to no number", () => {
    expect(callRequestedActionLabel({ taskNotes: null, personPhone: "+919123456789" })).toBe("Call requested — call +91 91234 56789");
    expect(callRequestedActionLabel({ taskNotes: callTaskNotes({ phone: null, excerpt: "x" }), personPhone: null })).toBe("Call requested — call them");
  });
});

describe("alert email", () => {
  test("subject, words, tel link and record link; HTML escaped", () => {
    const email = callRequestedAlertEmail({
      to: "rep@x.com",
      personName: "Asha <Rao>",
      companyName: "Brand & Co",
      excerpt: "Call me on +91 98765 43210",
      phone: "+919876543210",
      recordUrl: "https://app.example.com/crm/records/abc",
    });
    expect(email.subject).toBe("Asha <Rao> asked for a call");
    expect(email.text).toContain("Asha <Rao> (Brand & Co) asked for a call.");
    expect(email.text).toContain("tel:+919876543210");
    expect(email.html).toContain("href=\"tel:+919876543210\"");
    expect(email.html).toContain("https://app.example.com/crm/records/abc");
    expect(email.html).toContain("Asha &lt;Rao&gt; (Brand &amp; Co)");
    expect(email.html).not.toContain("<Rao>");
  });
});

describe("replyExcerpt", () => {
  test("cuts quoted history and long text", () => {
    expect(replyExcerpt("Call me\n\nOn Mon wrote:\n> earlier")).toBe("Call me");
    const long = replyExcerpt("a ".repeat(400));
    expect(long.length).toBeLessThanOrEqual(500);
    expect(long.endsWith("…")).toBe(true);
  });
});
