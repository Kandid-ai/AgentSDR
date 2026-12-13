import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { uniqueRows } from "./tables";
import { prospectChoices, requestSchema, spreadsheet } from "./types";
import { parseResults, parseSuggestions, reveal, search, searchFilters, suggest, validateSuggestions } from "./prospeo";

const signal = new AbortController().signal;
const fixture = {
  person: {
    person_id: "test-person", first_name: "Robin", last_name: "Test", current_job_title: "Director",
    linkedin_url: "https://www.linkedin.com/in/robin-test",
    email: { status: "VERIFIED", revealed: false, email: "hidden@example.test" },
    mobile: { status: "VERIFIED", revealed: false, mobile: "+1 555-***-****" },
    extra: "not for export",
  },
  company: { company_id: "test-company", name: "Example", domain: "example.test", employee_count: 40 },
};

const original = globalThis.fetch;
afterEach(() => { globalThis.fetch = original; });

describe("Prospeo", () => {
  test("search uses a bounded, typed request and refuses arbitrary endpoints and filters", () => {
    const body = { action: "search", kind: "people", filters: { title: "CEO" }, page: 1 };
    expect(requestSchema.safeParse(body).success).toBe(true);
    for (const extra of [{ endpoint: "/another" }, { page: 1001 }, { filters: { arbitrary: true } }, { kind: "other" }]) {
      expect(requestSchema.safeParse({ ...body, ...extra }).success).toBe(false);
    }
    expect(() => searchFilters("people", { excludeLeads: true })).toThrow();
    expect(() => searchFilters("companies", { minEmployees: 10, maxEmployees: 5 })).toThrow();
  });

  test("local exclusions stay local, domains normalize, locations retain commas", () => {
    expect(searchFilters("people", {
      domains: "https://www.example.test, example.test", title: "CEO", email: true, mobile: true,
      location: "Vienna, Austria", excludeLeads: true, excludeCampaigns: true,
    }).body).toEqual({
      company: { websites: { include: ["example.test"] } },
      person_job_title: { include: ["CEO"], match_mode: "CONTAINS" },
      person_location_search: { include: ["Vienna, Austria"] },
      person_contact_details: { email: ["VERIFIED"], mobile: ["VERIFIED"], operator: "AND" },
    });
    expect(searchFilters("companies", { stage: "Seed", industry: "Software Development", minEmployees: 20 }).body).toEqual({
      company_headcount_custom: { min: 20, max: 999999 },
      company_funding: { stage: ["Seed"] }, company_industry: { include: ["Software Development"] },
    });
  });

  test("results and exports omit masked contact details, extra fields and duplicate IDs", () => {
    const data = { results: [fixture, fixture], pagination: { total_count: 80, total_page: 4 } };
    const result = parseResults("people", data, 2);
    expect(result.rows).toHaveLength(1);
    expect(result).toMatchObject({ page: 2, pages: 4, total: 80 });
    expect(result.rows[0]).toMatchObject({ hasPhone: true, hasEmail: true, email: "", phone: "" });
    const exported = JSON.stringify(spreadsheet("people", result.rows));
    expect(exported).not.toContain("hidden");
    expect(exported).not.toContain("***");
    expect(exported).not.toContain("not for export");
    expect(exported).not.toContain("test-person");
    expect(exported).not.toContain("test-company");
    expect(JSON.stringify(spreadsheet("companies", result.rows))).not.toContain("test-company");
    expect(parseResults("companies", data, 1).rows[0]).toMatchObject({ id: "test-company", name: "Example", employees: "40", linkedin: "" });
  });

  test("saved selections retain names and only send the matching references", () => {
    const { rows } = parseResults("people", { results: [fixture] }, 1);
    const companies = prospectChoices("companies", rows);
    const people = prospectChoices("people", rows);
    expect(companies[0].label).toBe("Example · example.test");
    expect(people[0].label).toBe("Robin Test · Example");
    const filters = { "person_past_company.company_oids": companies, "person_name.person_oids": people };
    const saved = requestSchema.parse({ action: "save", name: "Former employees", kind: "people", filters });
    if (saved.action !== "save") throw new Error("Expected saved search");
    expect(saved.filters).toEqual(filters);
    expect(searchFilters("people", saved.filters).body).toEqual({
      person_past_company: { company_oids: ["test-company"], combine_with_current: "OR" },
      person_name: { person_oids: ["test-person"] },
    });
  });

  test("deduplicates without collapsing colleagues at the same employer", () => {
    const [one] = parseResults("people", { results: [fixture] }, 1).rows;
    const two = { ...one, id: "two", linkedin: "https://linkedin.com/in/different-person" };
    expect(uniqueRows("people", [one, two, two], [{ linkedin: "robin-test" }])).toEqual([two]);
    expect(uniqueRows("people", [one, two], [{ id: one.id }])).toEqual([two]);
    expect(uniqueRows("people", [{ ...one, email: "Test@example.org" }], [{ email: "test@example.org" }])).toEqual([]);
    expect(uniqueRows("companies", [one], [{ domain: "https://www.EXAMPLE.test/about" }])).toEqual([]);
  });

  test("searching and suggesting do not reveal contact details", async () => {
    const fetch = spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ location_suggestions: [{ value: "Vienna, Austria" }] }))
      .mockResolvedValueOnce(Response.json({ results: [fixture] }));
    expect(await suggest("fixture", { action: "suggest", type: "location", term: "Vi" }, signal)).toEqual([{ value: "Vienna, Austria", label: "Vienna, Austria" }]);
    const result = await search("fixture", { action: "search", kind: "people", filters: { title: "VP" }, page: 1 }, signal);
    expect(result.rows[0].phone).toBe("");
    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([
      "https://treg.to/call/prospeo.search.suggestions", "https://treg.to/call/prospeo.people.search",
    ]);
    fetch.mockRestore();
  });

  test("reads both location formats and sends the code, not its description", async () => {
    expect(parseSuggestions("location", [{ name: "Vienna, Austria", type: "CITY" }, { value: "United States" }]))
      .toEqual([{ value: "Vienna, Austria", label: "Vienna, Austria" }, { value: "United States", label: "United States" }]);
    expect(parseSuggestions("company_integrations", ["Example", "Example"])).toEqual([{ value: "Example", label: "Example" }]);
    expect(parseSuggestions("sic", [{ code: 7371, label: "Programming" }])).toEqual([{ value: "7371", label: "Programming" }]);
    const fetch = spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ naics_suggestions: [{ code: "5132", label: "Software" }] }))
      .mockResolvedValueOnce(Response.json({ results: [] }));
    const [option] = await suggest("fixture", { action: "suggest", type: "naics", term: "soft" }, signal);
    await search("fixture", { action: "search", kind: "companies", filters: { "company_naics.include": [option.value] }, page: 2 }, signal);
    expect(fetch.mock.calls.map(([url, init]) => [String(url), JSON.parse(String(init?.body))])).toEqual([
      ["https://treg.to/call/prospeo.search.suggestions", { naics_search: "soft" }],
      ["https://treg.to/call/prospeo.companies.search", { page: 2, filters: { company_naics: { include: [5132] } } }],
    ]);
    fetch.mockRestore();
  });

  test("rejects unrecognized catalog values before searching or saving", async () => {
    const fetch = spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json({ location_suggestions: [{ name: "New York, United States", type: "CITY" }] }))
      .mockResolvedValueOnce(Response.json({ industry_suggestions: ["Accounting"] }))
      .mockResolvedValueOnce(Response.json({ technology_suggestions: ["HubSpot"] }))
      .mockResolvedValueOnce(Response.json({ naics_suggestions: [{ code: "5412", label: "Accounting Services" }] }))
      .mockResolvedValueOnce(Response.json({ company_headcount_by_location_suggestions: ["Canada"] }));
    const q = { action: "search", kind: "people", page: 1 } as const;
    await expect(search("fixture", { ...q, filters: { "person_location_search.include": ["nyc"] } }, signal))
      .rejects.toThrow("Choose from the suggestions in Location.");
    await expect(search("fixture", { ...q, filters: { "company_industry.include": ["Accountingg"] } }, signal))
      .rejects.toThrow("Choose from the suggestions in Industry.");
    await expect(search("fixture", { ...q, filters: { "company_technology.include": ["HubSpo"] } }, signal))
      .rejects.toThrow("Choose from the suggestions in Technology.");
    await expect(search("fixture", { ...q, filters: { "company_naics.include": ["999999"] } }, signal))
      .rejects.toThrow("Choose from the suggestions in NAICS codes.");
    const { filters } = searchFilters("companies", { "company_headcount_by_location.entries": [{ name: "Nowhere", min: 10 }] });
    await expect(validateSuggestions("companies", filters, (type, term) =>
      suggest("fixture", { action: "suggest", type, term }, signal)))
      .rejects.toThrow("Choose from the suggestions in Employees by location.");
    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual(Array(5).fill("https://treg.to/call/prospeo.search.suggestions"));
  });

  test("checks older saved values on demand and reuses them on later pages", async () => {
    const fetch = spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json({ location_suggestions: [{ name: "Oslo, Norway", type: "CITY" }] }))
      .mockResolvedValueOnce(Response.json({ results: [fixture] }))
      .mockResolvedValueOnce(Response.json({ results: [fixture] }));
    const q = { action: "search", kind: "people", filters: { location: "Oslo, Norway", title: "chief of staff" }, page: 1 } as const;
    await search("fixture", q, signal);
    await search("fixture", { ...q, page: 2 }, signal);
    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([
      "https://treg.to/call/prospeo.search.suggestions", "https://treg.to/call/prospeo.people.search",
      "https://treg.to/call/prospeo.people.search",
    ]);
    expect(JSON.parse(String(fetch.mock.calls[1][1]?.body)).filters).toEqual({
      person_location_search: { include: ["Oslo, Norway"] },
      person_job_title: { include: ["chief of staff"], match_mode: "CONTAINS" },
    });
  });

  test("never sends invalid filters and never retries a restricted filter as a broader search", async () => {
    const fetch = spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ error_code: "PLAN_REQUIRED" }, { status: 400 }));
    const q = { action: "search", kind: "companies", page: 1 } as const;
    await expect(search("fixture", { ...q, filters: { "person_job_title.include": ["CEO"] } }, signal)).rejects.toThrow("company");
    expect(fetch).not.toHaveBeenCalled();
    await expect(search("fixture", { ...q, filters: { "company_website_traffic.min_monthly_visits": 10 } }, signal))
      .rejects.toThrow("Try a different filter.");
    expect(fetch).toHaveBeenCalledTimes(1);
    fetch.mockRestore();
  });

  test("mobile reveal uses a single person ID, includes verified email and checks identity", async () => {
    const person = {
      person_id: "person-1", mobile: { revealed: true, status: "VERIFIED", mobile: "+15555550100" },
      email: { revealed: true, status: "VERIFIED", email: "robin@example.test" },
    };
    const fetch = spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ person })).mockResolvedValueOnce(Response.json({ person }));
    expect(await reveal("fixture", "person-1", "phone", signal)).toEqual({ email: "robin@example.test", phone: "+15555550100" });
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toEqual({
      data: { person_id: "person-1" }, only_verified_email: false, only_verified_mobile: true, enrich_mobile: true,
    });
    await expect(reveal("fixture", "person-2", "email", signal)).rejects.toThrow("verify");
    fetch.mockRestore();
  });
});
