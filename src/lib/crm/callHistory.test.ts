import { describe, expect, test } from "bun:test";
import type { MeetingNotes } from "@/lib/meetings/types";
import {
  plainMeetingSummary,
  RECORDED_MEETING_SUMMARY_MAX_CHARS,
  recordedMeetingContextMessage,
  type RecordedMeetingContextRow,
} from "./callHistory";

const row = (overrides: Partial<RecordedMeetingContextRow> = {}): RecordedMeetingContextRow => ({
  id: "rec-1",
  title: "Call with Bhavya (Kandid) and Varun",
  scheduledStartAt: new Date("2026-12-05T08:30:00Z"),
  recordingEndAt: new Date("2026-12-05T09:01:58Z"),
  scheduledEndAt: new Date("2026-12-05T09:00:00Z"),
  createdAt: new Date("2026-12-05T09:40:00Z"),
  summaryMarkdown: null,
  aiNotes: null,
  ...overrides,
});

const notes = (overrides: Partial<MeetingNotes> = {}): MeetingNotes => ({
  summary: "They want pages matched to each ad.",
  needs: [],
  objections: [],
  pricing: "₹5,000/month",
  promises: ["one free demo page"],
  decisionMakers: [],
  sentiment: "positive",
  nextSteps: [{ id: "s1", title: "Send the top ad", owner: "them", dueInDays: 2, why: "for the demo page" }],
  suggestedStage: null,
  suggestedFields: [],
  applied: { tasks: [], stage: false, fields: [] },
  ...overrides,
} as MeetingNotes);

describe("plainMeetingSummary", () => {
  test("drops Fathom's timestamp links and escapes, keeps the words", () => {
    const markdown = "## Next Steps\n\n  - [**Bhavya:** Email Varun the pricing.](https://fathom.video/share/x?timestamp=1461.0)   \n\n\n\n  - [CR up by \\~23%](https://fathom.video/share/x?timestamp=99.0)";
    expect(plainMeetingSummary(markdown)).toBe("## Next Steps\n\n  - **Bhavya:** Email Varun the pricing.\n\n  - CR up by ~23%");
  });
});

describe("recordedMeetingContextMessage", () => {
  test("Fathom's summary becomes a call summary message at the recording's end", () => {
    const message = recordedMeetingContextMessage(row({ summaryMarkdown: "[Varun shares his top ad.](https://fathom.video/a)" }));
    expect(message).not.toBeNull();
    expect(message!.channel).toBe("whatsapp_call");
    expect(message!.id).toBe("recording:rec-1");
    expect(message!.sentAt).toEqual(new Date("2026-12-05T09:01:58Z"));
    expect(message!.bodyText).toContain('("Call with Bhavya (Kandid) and Varun")');
    expect(message!.bodyText).toContain("Varun shares his top ad.");
    expect(message!.bodyText).not.toContain("fathom.video");
  });

  test("falls back to the AI notes when Fathom gave no summary", () => {
    const message = recordedMeetingContextMessage(row({ aiNotes: notes() }));
    expect(message!.bodyText).toContain("They want pages matched to each ad.");
    expect(message!.bodyText).toContain("We committed to: one free demo page");
    expect(message!.bodyText).toContain("Next steps: Send the top ad (them)");
  });

  test("nothing to say, no message", () => {
    expect(recordedMeetingContextMessage(row())).toBeNull();
    expect(recordedMeetingContextMessage(row({ summaryMarkdown: "   " }))).toBeNull();
  });

  test("a long summary is cut", () => {
    const message = recordedMeetingContextMessage(row({ summaryMarkdown: "x".repeat(RECORDED_MEETING_SUMMARY_MAX_CHARS + 500) }));
    expect(message!.bodyText.endsWith("[…]")).toBe(true);
    expect(message!.bodyText.length).toBeLessThan(RECORDED_MEETING_SUMMARY_MAX_CHARS + 200);
  });
});
