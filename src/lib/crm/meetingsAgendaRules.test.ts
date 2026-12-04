import { describe, expect, test } from "bun:test";
import { agendaChip, agendaSection, countUpcomingThisWeek, groupByLocalDay, splitAgenda, type AgendaMeeting } from "./meetingsAgendaRules";

const NOW = new Date(2026, 11, 3, 12, 0, 0);
const H = 3_600_000;
const at = (hours: number) => new Date(NOW.getTime() + hours * H).toISOString();
const m = (id: string, startH: number, over: Partial<AgendaMeeting> = {}): AgendaMeeting => ({
  id, recordId: `r${id}`, personId: `p${id}`, personName: id, company: null, email: null, stage: null,
  status: "booked", outcome: null, startAt: at(startH), endAt: at(startH + 0.5),
  provider: "calcom", title: null, meetingUrl: null, calendarUrl: null, organizerEmail: null,
  recordingId: null, recordingUrl: null, outcomeSource: null, pipelineName: null, ownerUserId: null, ...over,
});

describe("meetings agenda", () => {
  test("sections", () => {
    expect(agendaSection(m("a", 2), NOW)).toBe("upcoming");
    expect(agendaSection(m("b", -2), NOW)).toBe("needs_answer");
    expect(agendaSection(m("c", -2, { outcome: "showed" }), NOW)).toBe("past");
    expect(agendaSection(m("d", 2, { status: "cancelled" }), NOW)).toBe("past");
    expect(agendaSection(m("e", -0.25), NOW)).toBe("upcoming"); // in progress
  });
  test("chips", () => {
    expect(agendaChip(m("a", -2), NOW)).toBe("needs_answer");
    expect(agendaChip(m("b", -2, { outcome: "no_show" }), NOW)).toBe("no_show");
    expect(agendaChip(m("c", 2), NOW)).toBe("booked");
    expect(agendaChip(m("d", 2, { status: "cancelled" }), NOW)).toBe("cancelled");
  });
  test("splits and counts", () => {
    const list = [m("a", 2), m("b", -2), m("c", -2, { outcome: "showed" }), m("d", 24 * 10)];
    const s = splitAgenda(list, NOW);
    expect([s.upcoming.length, s.needsAnswer.length, s.past.length]).toEqual([2, 1, 1]);
    expect(countUpcomingThisWeek(list, NOW)).toBe(1);
  });
  test("groups by local day, ordered", () => {
    const days = groupByLocalDay([m("late", 30), m("early", 1), m("same", 2)]);
    expect(days.map((d) => d.meetings.map((x) => x.id))).toEqual([["early", "same"], ["late"]]);
    expect(groupByLocalDay([m("a", 1), m("b", 30)], true)[0].meetings[0].id).toBe("b");
  });
});
