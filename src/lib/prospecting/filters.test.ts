import { describe, expect, test } from "bun:test";
import { editFilters, fieldKeys, filterSections, suggestionTypes, type Filters } from "./filters";
import { hasCriteria, prepareFilters, upgradeFilters } from "./searchFilters";
import { requestSchema, type Kind } from "./types";

// One independent example for every public filter in the Prospeo reference.
// Each example must be reachable in the sidebar and survive a saved search.
const people: Filters = {
  "person_search.include": ["Lee"],
  "person_name.person_oids": ["person-012345"],
  person_name_or_job_title: "Alex",
  "person_job_title.include": ["Founder", "Chief of Staff"],
  "person_department.include": ["Data Science & Analysis"],
  "person_seniority.include": ["Director", "Partner"],
  "person_location_search.include": ["Vienna, Austria"],
  "person_contact_details.mobile": ["UNAVAILABLE"],
  max_person_per_company: 3,
  "person_year_of_experience.max": 30,
  "person_time_in_current_role.min": 0,
  "person_time_in_current_company.min": 6,
  "person_job_change.timeframe_days": 60,
  "person_education.degrees": ["masters"],
  "person_awards_certifications.certifications": ["CPA"],
  "person_past_job_title.include": ["Account Executive"],
  "person_past_company.company_oids": ["company-01234"],
};
const companies: Filters = {
  "company.websites.include": ["example.org"],
  "company_location_search.include": ["Berlin, Germany"],
  company_headcount_range: ["11-20", "21-50"],
  "company_headcount_custom.min": 12,
  "company_industry.include": ["Software Development"],
  "company_keywords.include": ["analytics"],
  "company_attributes.has_gdpr": false,
  "company_naics.include": ["541511"],
  "company_sics.include": ["7371"],
  "company_revenue.max": "1B",
  "company_type.subtypes.include": ["SaaS"],
  "company_funding.stage": ["Series unknown", "Series A"],
  "company_technology.include": ["AWS"],
  "company_founded.max": 2020,
  "company_headcount_growth.min": -10,
  "company_job_posting_hiring_for.boolean_search": "(support OR success) AND !intern",
  "company_job_posting_quantity.max": 0,
  company_headcount_by_department: [{ name: "Marketing", min: 5 }],
  company_email_provider: ["Google", "Other"],
  "company_headcount_by_location.entries": [{ name: "Canada", max: 50 }],
  "company_news.categories": ["Expansion"],
  "company_key_execs.event_types": ["CFO Appointed"],
  "company_website_traffic.visit_change.min_change": -12.5,
  "company_key_customers.include": ["Example"],
  "company_lookalike.domain": "example.org",
  "company_website_search.page_scope": ["blog"],
  "company_icp.departments.include": ["IT"],
  "company_google_discovery.seo_keywords": ["email marketing"],
  "company_products_services.service_tags_include": ["training"],
  "company_integrations.include": ["Salesforce"],
  "company_awards.include": ["Fast 500"],
  "company_operating_languages.include": ["Spanish", "French"],
};

function build(kind: Kind, filters: Filters) {
  const result = prepareFilters(kind, filters);
  if (!result.ok) throw new Error(result.message + " " + JSON.stringify(filters));
  return result.body;
}

describe("Prospecting sidebar", () => {
  for (const kind of ["companies", "people"] as const) {
    test(kind + " exposes exactly the supported filters and can save and restore each one", () => {
      const fields = filterSections(kind).flatMap(s => s.fields);
      const paths = fields.flatMap(fieldKeys);
      const examples = kind === "people" ? { ...people, ...companies } : companies;
      const root = (key: string) => key.split(".")[0];
      const roots = paths.filter(path => !path.startsWith("exclude")).map(root);
      expect(new Set(roots)).toEqual(new Set(Object.keys(examples).map(root)));
      expect(new Set(paths).size).toBe(paths.length);
      for (const [key, value] of Object.entries(examples)) {
        const field = fields.find(field => fieldKeys(field).includes(key));
        expect(field && (!field.when || field.when({}))).toBe(true);
        const filters = editFilters({}, fields, { [key]: value });
        const saved = requestSchema.parse({ action: "save", name: "Search", kind, filters });
        if (saved.action !== "save") throw new Error("Expected saved search");
        const restored = upgradeFilters(JSON.parse(JSON.stringify(saved.filters)));
        expect(restored).toEqual(filters);
        expect(Object.keys(build(kind, restored))).toEqual([root(key)]);
      }
    });
  }

  test("all suggestion types have a control and an allowlisted request", () => {
    const fields = filterSections("people").flatMap(s => s.fields);
    const used = new Set(fields.map(field => field.suggest).filter(Boolean));
    expect(used.size).toBe(22);
    expect(used).toEqual(new Set(suggestionTypes));
    for (const type of used) expect(requestSchema.safeParse({ action: "suggest", type, term: "ex" }).success).toBe(true);
    expect(requestSchema.safeParse({ action: "suggest", type: "unknown", term: "ex" }).success).toBe(false);
  });

  test("preserves old searches, company selections and local exclusions", () => {
    const before = {
      title: "Chief", email: true, mobile: false, industry: "Education", stage: "Seed", seniority: "Manager",
      domains: "one.test, two.test", minEmployees: 15, maxRevenue: "5M", excludeLeads: true, excludeCampaigns: true,
    };
    const filters = upgradeFilters(before);
    expect(upgradeFilters(filters)).toEqual(filters);
    expect(build("people", filters)).toEqual({
      company: { websites: { include: ["one.test", "two.test"] } },
      person_job_title: { include: ["Chief"], match_mode: "CONTAINS" },
      person_seniority: { include: ["Manager"] }, person_contact_details: { email: ["VERIFIED"], operator: "AND" },
      company_funding: { stage: ["Seed"] }, company_headcount_custom: { min: 15, max: 999999 },
      company_industry: { include: ["Education"] }, company_revenue: { max: "5M" },
    });
  });

  test("combines independent filters and distinguishes zero, false and missing", () => {
    expect(build("people", {
      "person_job_title.include": ["VP", "Head"], "person_job_title.exclude": ["Sales"],
      "person_job_title.match_mode": "SIMILAR", "person_job_title.smart_intensity": "STRICT",
      "person_contact_details.email": ["VERIFIED"], "person_contact_details.mobile": ["UNAVAILABLE"],
      "person_contact_details.operator": "OR", "person_contact_details.hide_people_with_details_already_revealed": true,
      "person_job_change.timeframe_days": 180, "person_job_change.only_promotion": true,
      "company.company_oids.exclude": ["company-abcde"], "company_attributes.has_sso": false,
      "company_lookalike.person_oids": ["person-abcde"], "company_job_posting_quantity.max": 0,
    })).toEqual({
      person_job_title: { include: ["VP", "Head"], exclude: ["Sales"], match_mode: "SIMILAR", smart_intensity: "STRICT" },
      person_contact_details: { email: ["VERIFIED"], mobile: ["UNAVAILABLE"], operator: "OR", hide_people_with_details_already_revealed: true },
      person_job_change: { timeframe_days: 180, only_promotion: true },
      company: { company_oids: { exclude: ["company-abcde"] } }, company_attributes: { has_sso: false },
      company_lookalike: { person_oids: ["person-abcde"], minimum_tier: "T3" }, company_job_posting_quantity: { max: 0 },
    });
  });

  test("encodes numeric codes, repeated employee counts, nested ranges and keyword sources", () => {
    const filters = {
      "company_naics.include": ["5132", "5132"], "company_sics.exclude": ["7371"],
      company_headcount_by_department: [{ name: "Sales", min: 0, max: 25 }, { name: "Engineering & Technical", min: 5 }],
      "company_headcount_by_location.entries": [{ name: "Spain", min: 15 }, { name: "Germany", max: 20 }],
      "company_website_traffic.visit_change.min_change": -0.5, "company_website_traffic.visit_change.period": "yearly",
      "company_keywords.include": ["Logistics"], "company_keywords.sources": ["website_pages"],
      "company_funding.last_funding.min": "500K", "company_funding.last_funding.max": "5M",
    };
    expect(JSON.parse(JSON.stringify(build("companies", filters)))).toEqual({
      company_naics: { include: [5132] }, company_sics: { exclude: [7371] },
      company_headcount_by_department: [{ department: "Sales", min: 0, max: 25 }, { department: "Engineering & Technical", min: 5 }],
      company_headcount_by_location: { entries: [{ country: "Spain", min_headcount: 15 }, { country: "Germany", max_headcount: 20 }] },
      company_website_traffic: { visit_change: { min_change: -0.5, period: "yearly" } },
      company_keywords: { include: ["Logistics"], sources: ["website_pages"], search_everywhere: false },
      company_funding: { last_funding: { min: "500K", max: "5M" } },
    });
    expect(build("companies", { "company_keywords.include": ["analytics"] }).company_keywords)
      .toEqual({ include: ["analytics"], search_everywhere: true });
  });

  test("checks Boolean title syntax and sends only the chosen website scopes", () => {
    const key = "person_job_title.boolean_search";
    const expression = "(CEO OR 'vice president') AND !intern";
    expect(build("people", { [key]: expression })).toEqual({ person_job_title: { boolean_search: expression } });
    for (const invalid of ["CEO OR sales AND founder", "(manager", "sales OR", "((((((sales))))))", "sales AND x", Array(501).fill("CEO").join(" OR ")]) {
      expect(prepareFilters("people", { [key]: invalid }).ok).toBe(false);
    }
    expect(build("companies", {
      "company_website_search.include_keywords": ["software"],
      "company_website_search.search_in.page_body": false, "company_website_search.search_in.headings_only": true,
    })).toEqual({ company_website_search: {
      include_keywords: ["software"], match_mode: "any",
      search_in: { page_body: false, page_titles: true, headings_only: true, urls_only: false, seo_description: false },
    } });
  });

  test("removing a criterion clears its dependent controls", () => {
    const fields = filterSections("people").flatMap(section => section.fields);
    const start = {
      "person_job_title.include": ["Manager"], "person_job_title.match_mode": "SIMILAR", "person_job_title.smart_intensity": "NORMAL",
      "company_website_traffic.top_countries": ["Italy"], "company_website_traffic.max_country_pct": 80, excludeCampaigns: true,
    };
    const after = editFilters(start, fields, { "person_job_title.include": undefined, "company_website_traffic.top_countries": undefined });
    expect(after).toEqual({ excludeCampaigns: true });
    expect(hasCriteria(after)).toBe(false);
    expect(hasCriteria({ "company_industry.exclude": ["Finance"] })).toBe(false);
    expect(hasCriteria({ "company_attributes.has_sso": false })).toBe(true);
  });

  test("blocks conflicting, malformed, out-of-scope and dashboard-only filters before a search", () => {
    const invalid: Filters[] = [
      { "person_department.include": ["Sales"], "person_department.exclude": ["Marketing"] },
      { "person_seniority.include": ["Director"], "person_seniority.exclude": ["Partner"] },
      { "person_job_title.include": ["VP"], "person_job_title.boolean_search": "CEO OR CTO" },
      { "person_name.include": ["Amy"], "person_search.include": ["Kim"] },
      { "person_job_change.timeframe_days": 90, "person_job_change.only_promotion": true, "person_job_change.only_new_company": true },
      { "person_education.graduated_max": 1949 }, { "person_awards_certifications.award_year_min": 2020 },
      { company_headcount_range: ["1-10"], "company_headcount_custom.max": 40 },
      { "company_lookalike.domain": "test.org", "company_lookalike.icp_text": "Retail" },
      { "company_funding.total_funding.max": "1M", "company_funding.total_funding.min": "10M" },
      { "company_headcount_by_location.entries": [{ name: "France" }] },
      { "company_news.timeframe_days": 30 }, { "company_website_traffic.min_country_pct": 20 },
      { "company_keywords.exclude": ["Retail"] }, { "company_integrations.exclude": ["Slack"] },
      { "company_naics.include": ["ABC"] },
      { "company_technology.include": Array.from({ length: 21 }, (_, i) => "Tool " + i) },
      { "company_website_search.include_keywords": ["sales"], "company_website_search.search_in.page_body": false,
        "company_website_search.search_in.page_titles": false },
      { persona_ids: ["stored"] }, { person_saved_at_list: ["test"] }, { company_duplicate_control: true },
      { "company.__proto__.test": true }, { max_person_per_company: 101 },
    ];
    for (const bad of invalid) expect(prepareFilters("people", { "company.names.include": ["Example"], ...bad }).ok).toBe(false);
    for (const bad of [{ ...people }, { "company.company_oids.include": ["company-12345"] }, { "company_lookalike.person_oids": ["person-12345"] }]) {
      expect(prepareFilters("companies", bad).ok).toBe(false);
    }
  });
});
