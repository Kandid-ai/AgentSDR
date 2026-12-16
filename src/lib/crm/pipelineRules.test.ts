import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  handoffTargetIssue,
  mergePipelineSettings,
  parseCreatePipeline,
  parseUpdatePipeline,
  pipelineUpdateIssue,
  pickPersonRecord,
  type HandoffTarget,
  type PipelineSettingsFields,
} from "./pipelineRules";
import { replyClassificationDecision } from "./stateMachine";

const at = (iso: string) => new Date(iso);

describe("pickPersonRecord", () => {
  it("returns null for no records", () => {
    assert.equal(pickPersonRecord([]), null);
  });

  it("prefers an open record over a more recent closed one", () => {
    const picked = pickPersonRecord([
      { id: "b", workflowState: "closed", updatedAt: at("2026-12-03T00:00:00Z") },
      { id: "a", workflowState: "idle", updatedAt: at("2026-11-01T00:00:00Z") },
    ]);
    assert.equal(picked?.id, "a");
  });

  it("among open records, takes the most recently updated", () => {
    const picked = pickPersonRecord([
      { id: "a", workflowState: "waiting", updatedAt: at("2026-11-01T00:00:00Z") },
      { id: "b", workflowState: "action_required", updatedAt: at("2026-12-01T00:00:00Z") },
      { id: "c", workflowState: "idle", updatedAt: at("2026-10-01T00:00:00Z") },
    ]);
    assert.equal(picked?.id, "b");
  });

  it("among closed records only, takes the most recently updated", () => {
    const picked = pickPersonRecord([
      { id: "a", workflowState: "closed", updatedAt: at("2026-11-01T00:00:00Z") },
      { id: "b", workflowState: "closed", updatedAt: at("2026-12-01T00:00:00Z") },
    ]);
    assert.equal(picked?.id, "b");
  });

  it("breaks a tie on the lowest id, whatever the input order", () => {
    const same = at("2026-12-01T00:00:00Z");
    const records = [
      { id: "b", workflowState: "idle", updatedAt: same },
      { id: "a", workflowState: "idle", updatedAt: same },
    ];
    assert.equal(pickPersonRecord(records)?.id, "a");
    assert.equal(pickPersonRecord([...records].reverse())?.id, "a");
  });
});

describe("handoffTargetIssue", () => {
  const target: HandoffTarget = {
    subcategoryId: "s-onboarding",
    subcategoryActive: true,
    pipelineId: "p-onboarding",
    pipelineActive: true,
  };

  it("accepts an active stage of another active pipeline", () => {
    assert.equal(handoffTargetIssue({ sourcePipelineId: "p-predemo", target }), null);
  });

  it("refuses a target that is not in the organization", () => {
    assert.match(handoffTargetIssue({ sourcePipelineId: "p-predemo", target: null })!, /does not exist/);
  });

  it("refuses a target in the same pipeline", () => {
    assert.match(handoffTargetIssue({ sourcePipelineId: "p-onboarding", target })!, /another pipeline/);
  });

  it("refuses an archived stage", () => {
    assert.match(
      handoffTargetIssue({ sourcePipelineId: "p-predemo", target: { ...target, subcategoryActive: false } })!,
      /archived/,
    );
  });

  it("refuses an inactive pipeline", () => {
    assert.match(
      handoffTargetIssue({ sourcePipelineId: "p-predemo", target: { ...target, pipelineActive: false } })!,
      /inactive/,
    );
  });
});

describe("mergePipelineSettings", () => {
  type Row = PipelineSettingsFields & { pipelineId: string; autoApplyConfidence: string };
  const block = (id: string) => ({ id, title: id, content: `${id} content` });
  const defaults: Row = {
    pipelineId: "p-default",
    autoApplyConfidence: "0.85",
    draftInstructions: [block("draft")],
    classificationInstructions: [block("classify")],
    callingInstructions: [block("call")],
    bookingUrl: "https://cal.com/team/demo",
    caseStudyUrl: "https://kandid.ai/dynamic-storefront",
  };

  it("fills each unset field from the default pipeline", () => {
    const own: Row = {
      pipelineId: "p-onboarding",
      autoApplyConfidence: "0.5",
      draftInstructions: null,
      classificationInstructions: [],
      callingInstructions: [block("own-call")],
      bookingUrl: "  ",
      caseStudyUrl: null,
    };
    const merged = mergePipelineSettings(own, defaults)!;
    assert.deepEqual(merged.draftInstructions, defaults.draftInstructions);
    assert.deepEqual(merged.classificationInstructions, defaults.classificationInstructions);
    assert.deepEqual(merged.callingInstructions, [block("own-call")]);
    assert.equal(merged.bookingUrl, defaults.bookingUrl);
    assert.equal(merged.caseStudyUrl, defaults.caseStudyUrl);
  });

  it("keeps the pipeline's own value for every field that is not inherited", () => {
    const own: Row = { ...defaults, pipelineId: "p-onboarding", autoApplyConfidence: "0.5", bookingUrl: null };
    const merged = mergePipelineSettings(own, defaults)!;
    assert.equal(merged.pipelineId, "p-onboarding");
    assert.equal(merged.autoApplyConfidence, "0.5");
  });

  it("uses the default pipeline's row whole when the pipeline has none", () => {
    assert.equal(mergePipelineSettings(null, defaults), defaults);
  });

  it("returns the pipeline's own row when there is no default row (or it is the default)", () => {
    const own: Row = { ...defaults, bookingUrl: null };
    assert.equal(mergePipelineSettings(own, null), own);
    assert.equal(mergePipelineSettings(null, null), null);
  });

  it("does not change the rows it was given", () => {
    const own: Row = { ...defaults, draftInstructions: null };
    mergePipelineSettings(own, defaults);
    assert.equal(own.draftInstructions, null);
  });
});

describe("replyClassificationDecision in a human-run pipeline", () => {
  const base = {
    currentCategoryKey: "interested" as const,
    currentCategoryLocked: false,
    proposedCategoryKey: "not_interested" as const,
    subcategoryReviewRequired: false,
    currentStageRank: 1,
    proposedStageRank: null,
  };

  it("keeps the current stage whatever the reading", () => {
    assert.equal(replyClassificationDecision({ ...base, aiMovesStages: false }), "keep_current");
    assert.equal(
      replyClassificationDecision({ ...base, proposedCategoryKey: "interested", proposedStageRank: 3, aiMovesStages: false }),
      "keep_current",
    );
  });

  it("keeps the stage for out of office and Do Not Contact readings too", () => {
    assert.equal(
      replyClassificationDecision({ ...base, proposedSubcategoryKey: "out_of_office", aiMovesStages: false }),
      "keep_current",
    );
    assert.equal(
      replyClassificationDecision({ ...base, proposedSubcategoryKey: "do_not_contact", aiMovesStages: false }),
      "keep_current",
    );
  });

  it("never waits on a review there either", () => {
    assert.equal(
      replyClassificationDecision({ ...base, subcategoryReviewRequired: true, aiMovesStages: false }),
      "keep_current",
    );
  });

  it("behaves as before when the AI moves stages (or the flag is absent)", () => {
    assert.equal(replyClassificationDecision({ ...base, aiMovesStages: true }), "auto_apply");
    assert.equal(replyClassificationDecision(base), "auto_apply");
  });
});

describe("pipeline requests", () => {
  it("create needs a name, trimmed and collapsed", () => {
    assert.deepEqual(parseCreatePipeline({ name: "  Onboarding   flow " }), { ok: true, value: { name: "Onboarding flow" } });
    assert.equal(parseCreatePipeline({ name: " " }).ok, false);
    assert.equal(parseCreatePipeline({ name: "x".repeat(81) }).ok, false);
    assert.equal(parseCreatePipeline({ name: "A", extra: 1 }).ok, false);
  });

  it("update takes any of the editable fields, validated", () => {
    assert.deepEqual(parseUpdatePipeline({ aiMovesStages: false, defaultOwnerUserId: null }), {
      ok: true,
      value: { aiMovesStages: false, defaultOwnerUserId: null },
    });
    assert.equal(parseUpdatePipeline({ position: -1 }).ok, false);
    assert.equal(parseUpdatePipeline({ defaultOwnerUserId: "bob" }).ok, false);
    assert.equal(parseUpdatePipeline({ active: "yes" }).ok, false);
    assert.equal(parseUpdatePipeline({}).ok, false);
  });

  it("the default pipeline cannot be deactivated", () => {
    assert.equal(pipelineUpdateIssue({ isDefault: true }, { active: false }), "The default pipeline cannot be deactivated");
    assert.equal(pipelineUpdateIssue({ isDefault: true }, { name: "Pre-demo" }), null);
    assert.equal(pipelineUpdateIssue({ isDefault: false }, { active: false }), null);
  });
});
