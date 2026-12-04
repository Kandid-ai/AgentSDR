import { describe, expect, test } from "bun:test";
import {
  changedDealFieldValues,
  daysInStage,
  dealFieldAppliesTo,
  dealFieldColumnKey,
  dealFieldKey,
  dealFieldKeyOfColumn,
  formatDealFieldValue,
  formatMoney,
  isDealFieldColumnKey,
  isPastStaleLimit,
  normalizeUrl,
  parseCreateDealField,
  parseDateOnly,
  parseDealFieldValue,
  parseRecordFieldsRequest,
  parseStaleAfterDays,
  parseUpdateDealField,
  stageAgeLabel,
  stuckLabel,
  todayInTimeZone,
  type DealField,
} from "./dealFields";

const PIPELINE = "11111111-1111-4111-8111-111111111111";
const OTHER_PIPELINE = "22222222-2222-4222-8222-222222222222";
const STAGE = "33333333-3333-4333-8333-333333333333";

const field = (type: DealField["type"], config: DealField["config"] = {}) => ({ name: "Field", type, config });

describe("dealFieldKey", () => {
  test("x_<slug> from the name, suffixed until free", () => {
    expect(dealFieldKey("Store URL", new Set())).toBe("x_store_url");
    expect(dealFieldKey("Monthly value (₹)", new Set())).toBe("x_monthly_value");
    expect(dealFieldKey("Store URL", new Set(["x_store_url", "x_store_url_2"]))).toBe("x_store_url_3");
    expect(dealFieldKey("₹₹", new Set())).toBe("x_field");
    expect(dealFieldKey("Café plan", new Set())).toBe("x_cafe_plan");
  });
});

describe("list column keys", () => {
  test("field:<key> round-trips; anything not a registry-shaped key is refused", () => {
    expect(dealFieldColumnKey("x_plan")).toBe("field:x_plan");
    expect(dealFieldKeyOfColumn("field:x_plan")).toBe("x_plan");
    expect(isDealFieldColumnKey("field:x_plan")).toBe(true);
    expect(isDealFieldColumnKey("field:plan")).toBe(false);
    expect(isDealFieldColumnKey("field:x_Plan; drop")).toBe(false);
    expect(isDealFieldColumnKey("stage")).toBe(false);
  });
});

describe("parseCreateDealField", () => {
  test("a select needs options; duplicates refused; whitespace tidied", () => {
    expect(parseCreateDealField({ name: "Plan", type: "select" }).ok).toBe(false);
    expect(parseCreateDealField({ name: "Plan", type: "select", config: { options: ["Trial", "trial"] } }).ok).toBe(false);
    const ok = parseCreateDealField({ name: "  Plan ", type: "select", config: { options: [" Trial", "₹5,000/month", "Custom"] }, pipelineIds: [PIPELINE] });
    expect(ok).toEqual({ ok: true, value: { name: "Plan", type: "select", config: { options: ["Trial", "₹5,000/month", "Custom"] }, pipelineIds: [PIPELINE], fillOnStageId: null } });
  });

  test("money defaults to INR; only a date can fill on a stage; pipelines null or non-empty", () => {
    const money = parseCreateDealField({ name: "Monthly value", type: "money" });
    expect(money.ok && money.value.config).toEqual({ currency: "INR" });
    expect(parseCreateDealField({ name: "X", type: "money", config: { currency: "rupees" } }).ok).toBe(false);
    expect(parseCreateDealField({ name: "X", type: "text", fillOnStageId: STAGE }).ok).toBe(false);
    expect(parseCreateDealField({ name: "X", type: "date", fillOnStageId: STAGE }).ok).toBe(true);
    expect(parseCreateDealField({ name: "X", type: "text", pipelineIds: [] }).ok).toBe(false);
    expect(parseCreateDealField({ name: "X", type: "text", pipelineIds: null }).ok).toBe(true);
    expect(parseCreateDealField({ name: "X", type: "boolean" }).ok).toBe(false);
    expect(parseCreateDealField({ name: "X", type: "text", key: "x_mine" }).ok).toBe(false);
    expect(parseCreateDealField({ name: "", type: "text" }).ok).toBe(false);
  });
});

describe("parseUpdateDealField", () => {
  test("the type is the stored one; archived and position pass through", () => {
    expect(parseUpdateDealField("text", { fillOnStageId: STAGE }).ok).toBe(false);
    expect(parseUpdateDealField("date", { fillOnStageId: null, archived: false, position: 2.5 })).toEqual({
      ok: true, value: { fillOnStageId: null, archived: false, position: 2.5 },
    });
    expect(parseUpdateDealField("text", { type: "number" }).ok).toBe(false);
    expect(parseUpdateDealField("text", {}).ok).toBe(false);
  });
});

describe("parseStaleAfterDays", () => {
  test("1 to 365 whole days, or null", () => {
    expect(parseStaleAfterDays(3)).toEqual({ ok: true, value: 3 });
    expect(parseStaleAfterDays(null)).toEqual({ ok: true, value: null });
    for (const bad of [0, -1, 1.5, 366, "3"]) expect(parseStaleAfterDays(bad).ok).toBe(false);
  });
});

describe("parseRecordFieldsRequest", () => {
  test("values is an object of registry-shaped keys", () => {
    expect(parseRecordFieldsRequest({ values: { x_plan: "Trial", x_store_url: null } }).ok).toBe(true);
    expect(parseRecordFieldsRequest({ values: {} }).ok).toBe(false);
    expect(parseRecordFieldsRequest({ values: { "plan'); drop table": 1 } }).ok).toBe(false);
    expect(parseRecordFieldsRequest({ values: [] }).ok).toBe(false);
    expect(parseRecordFieldsRequest({ values: { x_plan: 1 }, extra: true }).ok).toBe(false);
  });
});

describe("parseDealFieldValue", () => {
  test("empty clears", () => {
    expect(parseDealFieldValue(field("text"), null)).toEqual({ ok: true, value: null });
    expect(parseDealFieldValue(field("money"), "  ")).toEqual({ ok: true, value: null });
  });

  test("text and long text", () => {
    expect(parseDealFieldValue(field("text"), "  a   b ")).toEqual({ ok: true, value: "a b" });
    expect(parseDealFieldValue(field("long_text"), "line 1\nline 2")).toEqual({ ok: true, value: "line 1\nline 2" });
    expect(parseDealFieldValue(field("text"), 5).ok).toBe(false);
    expect(parseDealFieldValue(field("text"), "x".repeat(501)).ok).toBe(false);
  });

  test("number and money", () => {
    expect(parseDealFieldValue(field("number"), "1,250")).toEqual({ ok: true, value: 1250 });
    expect(parseDealFieldValue(field("money", { currency: "INR" }), 5000.456)).toEqual({ ok: true, value: 5000.46 });
    expect(parseDealFieldValue(field("money"), "five").ok).toBe(false);
    expect(parseDealFieldValue(field("number"), Number.NaN).ok).toBe(false);
  });

  test("date", () => {
    expect(parseDealFieldValue(field("date"), "2026-12-31")).toEqual({ ok: true, value: "2026-12-31" });
    expect(parseDealFieldValue(field("date"), "2026-12-31T10:00:00.000Z")).toEqual({ ok: true, value: "2026-12-31" });
    expect(parseDealFieldValue(field("date"), "2026-02-30").ok).toBe(false);
    expect(parseDealFieldValue(field("date"), "31/12/2026").ok).toBe(false);
    expect(parseDateOnly("2028-02-29")).toBe("2028-02-29");
  });

  test("url: https added, only http(s) with a real host", () => {
    expect(parseDealFieldValue(field("url"), "shop.example.com")).toEqual({ ok: true, value: "https://shop.example.com/" });
    expect(parseDealFieldValue(field("url"), "http://shop.example.com/a?b=1")).toEqual({ ok: true, value: "http://shop.example.com/a?b=1" });
    expect(parseDealFieldValue(field("url"), "javascript:alert(1)").ok).toBe(false);
    expect(parseDealFieldValue(field("url"), "ftp://shop.example.com").ok).toBe(false);
    expect(parseDealFieldValue(field("url"), "not a link").ok).toBe(false);
    expect(normalizeUrl("https://user:pw@example.com")).toBeNull();
  });

  test("select: one of the options, matched case-insensitively to the stored spelling", () => {
    const plan = field("select", { options: ["Trial", "₹5,000/month", "Custom"] });
    expect(parseDealFieldValue(plan, "trial")).toEqual({ ok: true, value: "Trial" });
    const refused = parseDealFieldValue(plan, "Enterprise");
    expect(refused.ok).toBe(false);
    expect(!refused.ok && refused.error).toContain("Trial, ₹5,000/month, Custom");
  });
});

describe("changedDealFieldValues", () => {
  test("only what changed, empty as null", () => {
    expect(changedDealFieldValues({ x_plan: "Trial", x_url: "https://a.com/" }, { x_plan: "Trial", x_url: null, x_value: 5000 })).toEqual({
      from: { x_url: "https://a.com/", x_value: null },
      to: { x_url: null, x_value: 5000 },
    });
    expect(changedDealFieldValues({}, { x_plan: null })).toEqual({ from: {}, to: {} });
  });
});

describe("dealFieldAppliesTo", () => {
  test("null = every pipeline; archived never", () => {
    expect(dealFieldAppliesTo({ pipelineIds: null, archivedAt: null }, PIPELINE)).toBe(true);
    expect(dealFieldAppliesTo({ pipelineIds: [PIPELINE], archivedAt: null }, OTHER_PIPELINE)).toBe(false);
    expect(dealFieldAppliesTo({ pipelineIds: null, archivedAt: "2026-12-01T00:00:00.000Z" }, PIPELINE)).toBe(false);
  });
});

describe("formatting", () => {
  test("money in rupees with Indian grouping", () => {
    expect(formatMoney(5000)).toBe("₹5,000");
    expect(formatMoney(125000.5)).toBe("₹1,25,000.50");
    expect(formatDealFieldValue(field("money", { currency: "INR" }), 5000)).toBe("₹5,000");
  });

  test("date, url, empty", () => {
    expect(formatDealFieldValue(field("date"), "2026-12-04")).toBe("4 Dec 2026");
    expect(formatDealFieldValue(field("url"), "https://shop.example.com/")).toBe("shop.example.com");
    expect(formatDealFieldValue(field("text"), undefined)).toBe("");
  });

  test("today in a time zone", () => {
    const at = new Date("2026-12-04T20:00:00.000Z");
    expect(todayInTimeZone("Asia/Kolkata", at)).toBe("2026-12-05");
    expect(todayInTimeZone("UTC", at)).toBe("2026-12-04");
  });
});

describe("days in stage", () => {
  const now = new Date("2026-12-04T12:00:00.000Z");
  test("whole days, labels, the stuck limit", () => {
    expect(daysInStage("2026-11-30T13:00:00.000Z", now)).toBe(3);
    expect(daysInStage(null, now)).toBeNull();
    expect(daysInStage("2026-12-05T00:00:00.000Z", now)).toBe(0);
    expect(stageAgeLabel("Demo done", 4)).toBe("In Demo done · 4 days");
    expect(stageAgeLabel("Demo done", 0)).toBe("In Demo done · today");
    expect(stuckLabel("Demo done", 4)).toBe("Stuck in Demo done for 4 days");
    expect(stuckLabel("App installed", 1)).toBe("Stuck in App installed for 1 day");
    expect(isPastStaleLimit(3, 3)).toBe(true);
    expect(isPastStaleLimit(2, 3)).toBe(false);
    expect(isPastStaleLimit(9, null)).toBe(false);
  });
});
