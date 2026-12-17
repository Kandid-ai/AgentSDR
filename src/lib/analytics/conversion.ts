import { bucketFor, bucketStarts, ratio, type AnalyticsRange, type ConversionCohort, type ConversionReport, type ConversionStageKey } from "./contract";

/**
 * Pure half of the conversion report: stage resolution and cohort bucketing.
 * The SQL lives in conversion.server.ts; this takes its rows.
 */

export const CONVERSION_STAGES: readonly ConversionStageKey[] = ["booked", "showed", "pilot", "customer"];

/**
 * Subcategory keys that mean each stage, best match first. Organizations edit
 * their stages, so the first key that exists wins (an active stage before an
 * archived one) and an absent stage is null. "customer" is reached by being in
 * the customer category (or a stage keyed `customer`), never by rank.
 *
 * `demo_done` is Onboarding's "Meeting done" (17 Dec 2026: the meeting is the
 * demo; Pre-demo's own `meeting_done` was archived), and `plan_approved` its
 * "Plan approved (trial)", so an organization on the multi-pipeline template
 * resolves showed and pilot there.
 */
export const STAGE_KEY_CANDIDATES: Record<Exclude<ConversionStageKey, "customer">, readonly string[]> = {
  booked: ["meeting_booked", "meeting_requested"],
  showed: ["demo_done", "meeting_done"],
  pilot: ["plan_approved", "pilot", "trial_user"],
};

export type StageSubcategory = {
  key: string;
  name: string;
  stageRank: number | null;
  /** crm_pipelines.position of the stage's pipeline (records move to later pipelines). */
  pipelinePosition: number;
  active: boolean;
};

/** A stage resolved for the report: what the API shows plus where it sits. */
export type ResolvedStage = {
  label: string;
  rank: number | null;
  pipelinePosition: number | null;
  /** Holding a stage with one of these keys counts, wherever it sits (a parallel stage in another pipeline). */
  keys: readonly string[];
};
export type ResolvedStages = Record<ConversionStageKey, ResolvedStage | null>;

/** Resolves each stage to a subcategory (by key) and where it sits; customer by key `customer`, else category only. */
export function resolveStages(subcategories: readonly StageSubcategory[]): ResolvedStages {
  const find = (candidates: readonly string[]): ResolvedStage | null => {
    for (const activeOnly of [true, false]) {
      for (const key of candidates) {
        const hit = subcategories.find((s) => s.key === key && s.stageRank !== null && (!activeOnly || s.active));
        if (hit) return { label: hit.name, rank: hit.stageRank, pipelinePosition: hit.pipelinePosition, keys: candidates };
      }
    }
    return null;
  };
  const customer = subcategories.find((s) => s.key === "customer" && s.active) ?? subcategories.find((s) => s.key === "customer");
  return {
    booked: find(STAGE_KEY_CANDIDATES.booked),
    showed: find(STAGE_KEY_CANDIDATES.showed),
    pilot: find(STAGE_KEY_CANDIDATES.pilot),
    // Customer is always available: the category itself counts.
    customer: { label: customer?.name ?? "Customer", rank: customer?.stageRank ?? null, pipelinePosition: customer?.pipelinePosition ?? null, keys: ["customer"] },
  };
}

/** The API's view of the resolved stages (label and rank only). */
export function publicStages(stages: ResolvedStages): ConversionReport["stages"] {
  const view = (stage: ResolvedStage | null) => (stage ? { label: stage.label, rank: stage.rank } : null);
  return { booked: view(stages.booked), showed: view(stages.showed), pilot: view(stages.pilot), customer: view(stages.customer) };
}

/** A stage a lead has held: its pipeline's position, its rank there, its key. */
export type HeldStage = { pipelinePosition: number; rank: number | null; key: string };

/** One lead in a cohort: when it first became interested (local day) and every stage it has held. */
export type CohortRow = { cohortDay: string; held: readonly HeldStage[]; everCustomer: boolean };

const emptyCohort = (weekStart: string | null): ConversionCohort => ({
  weekStart,
  interested: 0,
  reached: { booked: 0, showed: 0, pilot: 0, customer: 0 },
  rates: { booked: null, showed: null, pilot: null, customer: null },
});

/**
 * Whether a held stage is at or past a resolved one. Ranks restart in every
 * pipeline, so a stage in a later pipeline is past it whatever its rank, one
 * in an earlier pipeline never is, and only within the same pipeline do ranks
 * compare. Holding one of the stage's own keys counts anywhere.
 */
function atOrPast(held: HeldStage, stage: ResolvedStage): boolean {
  if (stage.keys.includes(held.key)) return true;
  if (stage.rank === null || stage.pipelinePosition === null || held.rank === null) return false;
  if (held.pipelinePosition !== stage.pipelinePosition) return held.pipelinePosition > stage.pipelinePosition;
  return held.rank >= stage.rank;
}

/** Whether a row has reached `stage` on its own (no later stage implied); null when the stage is absent. */
function reachedDirectly(row: CohortRow, stage: ConversionStageKey, stages: ResolvedStages): boolean | null {
  const resolved = stages[stage];
  if (stage === "customer") return row.everCustomer || row.held.some((held) => held.key === "customer");
  if (!resolved || resolved.rank === null) return null;
  return row.held.some((held) => atOrPast(held, resolved));
}

/**
 * Which stages a row has reached. Rank-based, so skipping a stage still
 * counts, and a funnel: reaching a later stage means every earlier one was
 * reached too (a customer was booked and showed). Absent stages are null.
 */
export function reachedStages(row: CohortRow, stages: ResolvedStages): Record<ConversionStageKey, boolean | null> {
  const reached = {} as Record<ConversionStageKey, boolean | null>;
  let later = false;
  for (const stage of [...CONVERSION_STAGES].reverse()) {
    const direct = reachedDirectly(row, stage, stages);
    if (direct === null) { reached[stage] = null; continue; }
    later = later || direct;
    reached[stage] = later;
  }
  return reached;
}

/** Whether a row has reached `stage` (see reachedStages). */
export function reachedStage(row: CohortRow, stage: ConversionStageKey, stages: ResolvedStages): boolean | null {
  return reachedStages(row, stages)[stage];
}

function finish(cohort: ConversionCohort): ConversionCohort {
  for (const stage of CONVERSION_STAGES) {
    if (cohort.reached[stage] === null) continue;
    cohort.rates[stage] = ratio(cohort.reached[stage] as number, cohort.interested);
  }
  return cohort;
}

/** Buckets cohort rows into weekly cohorts (weeks start on the range's first day) plus a total. */
export function buildConversion(
  rows: readonly CohortRow[],
  stages: ResolvedStages,
  range: Pick<AnalyticsRange, "from" | "to">,
  bookingFunnel: ConversionReport["bookingFunnel"],
): ConversionReport {
  const weekly = { from: range.from, to: range.to, bucket: "week" as const };
  const byWeek = new Map(bucketStarts(weekly).map((start) => [start, emptyCohort(start)]));
  const total = emptyCohort(null);
  for (const stage of CONVERSION_STAGES) {
    if (stages[stage] === null) {
      for (const c of [total, ...byWeek.values()]) c.reached[stage] = null;
    }
  }
  for (const row of rows) {
    if (row.cohortDay < range.from || row.cohortDay > range.to) continue;
    const week = byWeek.get(bucketFor(row.cohortDay, weekly));
    const reached = reachedStages(row, stages);
    for (const cohort of week ? [total, week] : [total]) {
      cohort.interested += 1;
      for (const stage of CONVERSION_STAGES) {
        if (reached[stage] && cohort.reached[stage] !== null) cohort.reached[stage] = (cohort.reached[stage] as number) + 1;
      }
    }
  }
  return {
    stages: publicStages(stages),
    total: finish(total),
    weeks: [...byWeek.values()].map((c) => finish(c)),
    bookingFunnel,
  };
}

/** The booking-link funnel from its three counts. */
export function bookingFunnel(linksSent: number, booked: number, showed: number): ConversionReport["bookingFunnel"] {
  return { linksSent, booked, showed, bookedRate: ratio(booked, linksSent), showedRate: ratio(showed, booked) };
}
