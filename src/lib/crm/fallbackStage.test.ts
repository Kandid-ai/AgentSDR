import { describe, expect, test } from "bun:test";
import { pickFallbackStage } from "./fallbackStage";

const stages = [
  { key: "meeting_requested", categoryKey: "interested" },
  { key: "interested_other", categoryKey: "interested" },
  { key: "not_a_fit", categoryKey: "not_interested" },
  { key: "not_interested_other", categoryKey: "not_interested" },
  { key: "left_company", categoryKey: "other" },
  { key: "uncategorised", categoryKey: "other" },
  { key: "customer", categoryKey: "customer" },
];

describe("pickFallbackStage", () => {
  test("a category alone goes to its Other sub-stage", () => {
    expect(pickFallbackStage(stages, "interested")?.key).toBe("interested_other");
    expect(pickFallbackStage(stages, "not_interested")?.key).toBe("not_interested_other");
    expect(pickFallbackStage(stages, "other")?.key).toBe("uncategorised");
  });
  test("the stock key wins over the older alias", () => {
    expect(pickFallbackStage([...stages, { key: "other", categoryKey: "other" }], "other")?.key).toBe("other");
  });
  test("a category with one sub-stage goes there", () => {
    expect(pickFallbackStage(stages, "customer")?.key).toBe("customer");
  });
  test("nothing to fall back to keeps the category alone", () => {
    const noOther = [...stages.filter((stage) => stage.key !== "interested_other"), { key: "case_study", categoryKey: "interested" }];
    expect(pickFallbackStage(noOther, "interested")).toBeNull();
    expect(pickFallbackStage([], "customer")).toBeNull();
  });
});
