import { describe, expect, test } from "bun:test";
import {
  boardFilterParams,
  CARD_FIELDS,
  DEFAULT_ACTIONS_COLUMNS,
  DEFAULT_LIST_COLUMNS,
  DEFAULT_VIEW_CONFIG,
  defaultViewConfigs,
  LIST_COLUMNS,
  normalizeListColumns,
  normalizeViewConfig,
  normalizeViewName,
  parseBoardFilterParams,
  resolveOwnerFilter,
} from "./boardViews";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

describe("normalizeViewConfig", () => {
  test("drops junk and keeps valid entries", () => {
    const config = normalizeViewConfig({
      layout: "list",
      groupBy: "nonsense",
      filters: {
        stages: [A, "none:interested", "none:bogus", "x", 5, A],
        statuses: ["waiting", "done"],
        channels: ["email", "fax"],
        search: "acme",
        lastContact: "7d",
      },
      columnOrder: [B, "junk"],
      hiddenFields: ["draft", "nope", "nextStep"],
      listColumns: ["owner", "bogus", "reply", "owner", 3],
      showEmptyColumns: true,
    });
    expect(config.layout).toBe("list");
    expect(config.groupBy).toBe("stage");
    expect(config.filters).toEqual({ stages: [A, "none:interested"], statuses: ["waiting"], channels: ["email"], search: "acme", lastContact: "7d", pipelineId: null, owner: "" });
    expect(config.columnOrder).toEqual([B]);
    expect(config.hiddenFields).toEqual(["draft", "nextStep"]);
    expect(config.listColumns).toEqual(["owner", "reply"]);
    expect(config.showEmptyColumns).toBe(true);
  });

  test("garbage input gives the defaults", () => {
    expect(normalizeViewConfig(null).filters.lastContact).toBe("any");
    expect(normalizeViewConfig("x").layout).toBe("board");
  });

  test("a view saved before list columns gets the default columns and every card field", () => {
    const config = normalizeViewConfig({ layout: "list", hiddenFields: ["company"] });
    expect(config.listColumns).toEqual([...DEFAULT_LIST_COLUMNS]);
    expect(config.listColumns).toEqual(["stage", "nextStep", "nextStepDue", "reply", "draft", "status"]);
    expect(config.hiddenFields).toEqual(["company"]);
  });

  test("names are trimmed, collapsed and required", () => {
    expect(normalizeViewName("  A   B ")).toBe("A B");
    expect(normalizeViewName("   ")).toBeNull();
    expect(normalizeViewName(3)).toBeNull();
  });
});

describe("filter params", () => {
  test("round trip", () => {
    const filters = { stages: [A, "none:customer"], statuses: ["needs_action" as const], channels: ["email" as const, "whatsapp" as const], search: "jo", lastContact: "over_30d" as const, pipelineId: B, owner: "me" };
    expect(parseBoardFilterParams(boardFilterParams(filters))).toEqual(filters);
  });

  test("pipeline and owner: a uuid, me or unassigned survive; junk is dropped", () => {
    const parsed = parseBoardFilterParams(new URLSearchParams({ pipelineId: "nope", owner: "someone" }));
    expect(parsed.pipelineId).toBeNull();
    expect(parsed.owner).toBe("");
    expect(parseBoardFilterParams(new URLSearchParams({ owner: "unassigned" })).owner).toBe("unassigned");
    expect(parseBoardFilterParams(new URLSearchParams({ owner: A.toUpperCase(), pipelineId: B.toUpperCase() }))).toMatchObject({ owner: A, pipelineId: B });
    expect(normalizeViewConfig({ filters: { pipelineId: A, owner: "me" } }).filters).toMatchObject({ pipelineId: A, owner: "me" });
  });

  test("empty filters leave no params and parse back empty", () => {
    const params = boardFilterParams(parseBoardFilterParams(new URLSearchParams()));
    expect([...params.keys()]).toEqual([]);
  });
});

describe("resolveOwnerFilter", () => {
  test("everyone, unassigned, me and a user id", () => {
    expect(resolveOwnerFilter("", A)).toBeNull();
    expect(resolveOwnerFilter("junk", A)).toBeNull();
    expect(resolveOwnerFilter("unassigned", A)).toEqual({ kind: "unassigned" });
    expect(resolveOwnerFilter("me", A)).toEqual({ kind: "user", userId: A });
    expect(resolveOwnerFilter("me", null)).toBeNull();
    expect(resolveOwnerFilter(B, A)).toEqual({ kind: "user", userId: B });
  });
});

describe("defaultViewConfigs", () => {
  test("skips missing keys and appends the no-sub-stage columns", () => {
    const views = defaultViewConfigs(new Map([["demo_requested", A], ["customer", B]]));
    expect(views).toHaveLength(2);
    expect(views[0].config.filters.stages).toEqual([A, "none:interested"]);
    expect(views[1].config.filters.stages).toEqual([B, "none:customer"]);
  });

  test("a view with no matching key is not created", () => {
    const views = defaultViewConfigs(new Map([["demo_requested", A]]));
    expect(views.map((view) => view.name)).toEqual(["Interested – not booked"]);
    expect(defaultViewConfigs(new Map())).toEqual([]);
  });
});

describe("normalizeListColumns", () => {
  test("keeps order, drops unknown and repeated keys", () => {
    expect(normalizeListColumns(["draft", "stage", "draft", "junk", null, "channel"])).toEqual(["draft", "stage", "channel"]);
  });

  test("not a list falls back; an empty list stays empty", () => {
    expect(normalizeListColumns(undefined)).toEqual([...DEFAULT_LIST_COLUMNS]);
    expect(normalizeListColumns("stage", DEFAULT_ACTIONS_COLUMNS)).toEqual(["stage", "nextStep", "reply", "draft"]);
    expect(normalizeListColumns([])).toEqual([]);
  });
});

describe("deal field and in-stage columns", () => {
  test("inStage is a fixed column, field:<key> columns survive normalizing, junk field keys do not", () => {
    expect(LIST_COLUMNS.map((column) => column.key)).toContain("inStage");
    expect(normalizeListColumns(["stage", "inStage", "field:x_store_url", "field:x_plan", "field:x_plan", "field:DROP TABLE", "field:", "field:y_bad"]))
      .toEqual(["stage", "inStage", "field:x_store_url", "field:x_plan"]);
  });
});

describe("meeting columns and card field", () => {
  test("next and last meeting are list columns a person can pick, not shown by default", () => {
    const keys = LIST_COLUMNS.map((column) => column.key);
    expect(keys).toContain("nextMeeting");
    expect(keys).toContain("lastMeeting");
    expect(DEFAULT_LIST_COLUMNS).not.toContain("nextMeeting");
    expect(DEFAULT_ACTIONS_COLUMNS).not.toContain("lastMeeting");
    expect(normalizeListColumns(["lastMeeting", "stage", "nextMeeting"])).toEqual(["lastMeeting", "stage", "nextMeeting"]);
  });

  test("the meeting card field shows unless a view hides it", () => {
    expect(CARD_FIELDS.map((field) => field.key)).toContain("meeting");
    expect(DEFAULT_VIEW_CONFIG.hiddenFields).not.toContain("meeting");
    expect(normalizeViewConfig({ hiddenFields: ["company"] }).hiddenFields).not.toContain("meeting");
    expect(normalizeViewConfig({ hiddenFields: ["meeting", "bogus"] }).hiddenFields).toEqual(["meeting"]);
  });
});
