/**
 * Every classified record has a sub-stage. When a stage is set with only a
 * category — the classifier found no sub-stage that fits, a person or an MCP
 * client picked just "Interested" — the record goes to that category's
 * fallback sub-stage instead: "Interested › Other", "Not interested › Other",
 * the Other category's own "Other". A category-only record has no sequence
 * and nothing to bring it back, which is how leads went quiet (Dec 2026).
 *
 * Client-safe and pure: the server halves (records.ts, ai/classify.ts) pass
 * the pipeline's active sub-stages in.
 */
import type { CrmCategoryKey } from "./schema";

/** The fallback sub-stage keys per category, in order of preference. */
export const FALLBACK_STAGE_KEYS: Readonly<Record<CrmCategoryKey, readonly string[]>> = {
  interested: ["interested_other"],
  not_interested: ["not_interested_other"],
  // "other" in the stock template; Kandid's live pipeline calls it "uncategorised".
  other: ["other", "uncategorised"],
  customer: ["customer_other"],
};

/** The sub-stage an explicit "stop contacting me" lands in. */
export const DO_NOT_CONTACT_STAGE_KEY = "do_not_contact";

/**
 * The sub-stage a category-only stage write goes to: the category's fallback
 * key, else the category's only sub-stage in the pipeline (a category with
 * one stage, like Pre-demo's Customer), else null (nothing to choose from —
 * the write keeps the category alone, as before).
 */
export function pickFallbackStage<T extends { key: string; categoryKey: string }>(
  stages: readonly T[],
  categoryKey: CrmCategoryKey,
): T | null {
  const inCategory = stages.filter((stage) => stage.categoryKey === categoryKey);
  for (const key of FALLBACK_STAGE_KEYS[categoryKey] ?? []) {
    const match = inCategory.find((stage) => stage.key === key);
    if (match) return match;
  }
  return inCategory.length === 1 ? inCategory[0]! : null;
}
