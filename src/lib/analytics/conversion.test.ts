import { describe, expect, test } from "bun:test";
import { bookingFunnel, buildConversion, reachedStages, resolveStages, type CohortRow } from "./conversion";

const stage = (key: string, name: string, stageRank: number | null, pipelinePosition = 0, active = true) => ({ key, name, stageRank, pipelinePosition, active });
const live = [
  stage("meeting_requested", "Meeting Requested", 2),
  stage("meeting_done", "Meeting Done", 3),
  stage("trial_user", "Trial User", 5),
  stage("customer", "Customer", 6),
];
const full = [
  stage("meeting_booked", "Meeting Booked", 3),
  stage("meeting_done", "Meeting Done", 4),
  stage("pilot", "Pilot", 5),
  stage("customer", "Customer", 6),
];
// The multi-pipeline template as AgentSDR runs it (17 Dec 2026): Pre-demo's
// Meeting Done archived, Onboarding's "Meeting done" (key demo_done) is the step.
const multi = [
  stage("meeting_requested", "Meeting Requested", 2),
  stage("meeting_booked", "Meeting Booked", 3),
  stage("meeting_done", "Meeting Done", 4, 0, false),
  stage("pilot", "Pilot", 5),
  stage("customer", "Customer", 6),
  stage("demo_done", "Meeting done", 1, 1),
  stage("app_installed", "App installed (Meta connected)", 2, 1),
  stage("plan_approved", "Plan approved (trial)", 5, 1),
  stage("first_result", "One-week results shared", 6, 1),
  stage("first_charge", "Converted (paid plan)", 7, 1),
  stage("active", "Active", 1, 2),
];
/** A row that held these stages (by key, looked up in `stages`). */
const heldRow = (stages: typeof multi, keys: string[], everCustomer = false, cohortDay = "2026-11-02"): CohortRow => ({
  cohortDay,
  everCustomer,
  held: keys.map((key) => {
    const hit = stages.find((s) => s.key === key)!;
    return { key, rank: hit.stageRank, pipelinePosition: hit.pipelinePosition };
  }),
});
const atRank = (cohortDay: string, rank: number | null, everCustomer = false): CohortRow => ({
  cohortDay,
  everCustomer,
  held: rank === null ? [] : [{ key: `rank_${rank}`, rank, pipelinePosition: 0 }],
});
const range = { from: "2026-11-01", to: "2026-11-14" };
const funnel = bookingFunnel(0, 0, 0);

describe("resolveStages", () => {
  test("prefers the exact key and falls back by candidate order", () => {
    expect(resolveStages(full).booked?.rank).toBe(3);
    expect(resolveStages(live).booked?.rank).toBe(2);
    expect(resolveStages(live).pilot?.label).toBe("Trial User");
  });
  test("absent stages are null, customer is always present", () => {
    const s = resolveStages([]);
    expect(s.booked).toBeNull();
    expect(s.showed).toBeNull();
    expect(s.customer?.rank).toBeNull();
  });
  test("an active stage wins over an archived one: Onboarding's Meeting done is showed", () => {
    const s = resolveStages(multi);
    expect(s.showed).toMatchObject({ label: "Meeting done", rank: 1, pipelinePosition: 1 });
    expect(s.pilot?.label).toBe("Plan approved (trial)");
  });
  test("an archived stage is still used when it is the only match", () => {
    expect(resolveStages([stage("meeting_done", "Meeting Done", 4, 0, false)]).showed?.label).toBe("Meeting Done");
  });
});

describe("reachedStages across pipelines", () => {
  const s = resolveStages(multi);
  test("a lead in Onboarding's Meeting done showed, though its rank there is 1", () => {
    expect(reachedStages(heldRow(multi, ["meeting_booked", "demo_done"]), s)).toEqual({ booked: true, showed: true, pilot: false, customer: false });
  });
  test("a lead that went straight from Meeting Requested to Onboarding was booked too", () => {
    expect(reachedStages(heldRow(multi, ["meeting_requested", "app_installed"]), s)).toMatchObject({ booked: true, showed: true, pilot: false });
  });
  test("a high Onboarding rank is not a customer; the customer category is", () => {
    expect(reachedStages(heldRow(multi, ["first_result"]), s)).toEqual({ booked: true, showed: true, pilot: true, customer: false });
    expect(reachedStages(heldRow(multi, ["first_charge"], true), s).customer).toBe(true);
  });
  test("a Pre-demo stage never reaches an Onboarding one by rank", () => {
    expect(reachedStages(heldRow(multi, ["meeting_booked"]), s)).toEqual({ booked: true, showed: false, pilot: false, customer: false });
  });
  test("a parallel stage counts by its key, and implies the earlier stages", () => {
    expect(reachedStages(heldRow(multi, ["pilot"]), s)).toEqual({ booked: true, showed: true, pilot: true, customer: false });
  });
  test("a later pipeline is past everything in an earlier one", () => {
    expect(reachedStages(heldRow(multi, ["active"]), s)).toMatchObject({ booked: true, showed: true, pilot: true });
  });
});

describe("buildConversion", () => {
  const rows: CohortRow[] = [
    atRank("2026-11-02", 1),
    atRank("2026-11-03", 4), // skipped booked, showed counts for booked too
    atRank("2026-11-09", 6, true),
    atRank("2026-11-10", null),
    atRank("2026-10-30", 6, true), // outside range
  ];
  const report = buildConversion(rows, resolveStages(full), range, funnel);

  test("buckets into weeks starting on the range's first day", () => {
    expect(report.weeks.map((w) => [w.weekStart, w.interested])).toEqual([["2026-11-01", 2], ["2026-11-08", 2]]);
    expect(report.total.interested).toBe(4);
  });
  test("is rank-based", () => {
    expect(report.total.reached).toEqual({ booked: 2, showed: 2, pilot: 1, customer: 1 });
    expect(report.total.rates.booked).toBe(0.5);
    expect(report.weeks[0].reached.booked).toBe(1);
  });
  test("reports only label and rank for each stage", () => {
    expect(report.stages.showed).toEqual({ label: "Meeting Done", rank: 4 });
  });
  test("an absent stage is null with no rate; others still count", () => {
    const r = buildConversion(rows, resolveStages([stage("customer", "Customer", 6)]), range, funnel);
    expect(r.total.reached.booked).toBeNull();
    expect(r.total.rates.booked).toBeNull();
    expect(r.total.reached.customer).toBe(1);
  });
  test("an empty cohort has no rates", () => {
    const r = buildConversion([], resolveStages(full), range, funnel);
    expect(r.total.interested).toBe(0);
    expect(r.total.rates.customer).toBeNull();
  });
});

describe("bookingFunnel", () => {
  test("rates are null at zero, showed is of booked", () => {
    expect(bookingFunnel(0, 0, 0).bookedRate).toBeNull();
    expect(bookingFunnel(10, 4, 3)).toMatchObject({ bookedRate: 0.4, showedRate: 0.75 });
  });
});
