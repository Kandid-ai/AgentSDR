import type { Kind } from "./types";
import {
  businessModels, degrees, departments, employeeRanges, executiveEvents, growthDepartments, newsCategories,
  providers, revenue, seniorities, stages, subtypes, targetDepartments, targetSizes,
} from "./values";

// Only these fields can be sent to prospeo.search.suggestions, one at a time.
export const suggestionTypes = [
  "location", "job_title", "industry", "technology", "naics", "sic", "company_operating_languages",
  "company_google_discovery", "company_key_customers", "company_integrations", "company_products_services_products",
  "company_products_services_services", "company_icp_titles", "company_icp_industries", "company_icp_geographic_markets",
  "company_icp_other_departments", "company_awards", "company_awards_compliance", "company_headcount_by_location",
  "company_funding_investors", "company_funding_accelerator", "company_website_traffic_countries",
] as const;
export type SuggestionType = typeof suggestionTypes[number];
export type Suggestion = { value: string; label: string };
export const minSuggestionLength = 2;
export const maxSuggestionLength = 200;

const requiredSuggestions = new Set<SuggestionType>([
  "location", "industry", "technology", "naics", "sic", "company_operating_languages",
  "company_headcount_by_location", "company_website_traffic_countries",
]);

export function requiresSuggestion(type?: SuggestionType): type is SuggestionType {
  return type != null && requiredSuggestions.has(type);
}

export function chooseSuggestionMessage(label: string) {
  return "Choose from the suggestions in " + label + ".";
}

export type Headcount = { name: string; min?: number; max?: number };
export type ProspectChoice = { id: string; label: string };
export type FilterValue = string | number | boolean | string[] | Headcount[] | ProspectChoice[];
export type Filters = Record<string, FilterValue | undefined>;
type Condition = (filters: Filters) => boolean;
export type FilterField = {
  key: string;
  label: string;
  type: "list" | "choice" | "number" | "text" | "expression" | "check" | "flag" | "headcount";
  end?: string;
  options?: readonly (string | number)[];
  fallback?: string | number | boolean;
  suggest?: SuggestionType;
  reference?: Kind;
  min?: number;
  max?: number;
  limit?: number;
  decimal?: boolean;
  when?: Condition;
  peopleOnly?: boolean;
};
export type FilterSection = { group: string; label: string; fields: FilterField[] };

const year = new Date().getUTCFullYear();
const days = [30, 60, 90, 180, 270, 365];
const recent = [60, 90, 180, 365];
const exact = ["EXACT", "CONTAINS"];
const logic = ["OR", "AND"];
const companyChoice = { reference: "companies" } as const;
const personChoice = { reference: "people", peopleOnly: true } as const;
const location = { suggest: "location", max: 200, limit: 100 } as const;
const any = (...keys: string[]): Condition => f => keys.some(key => f[key] != null);
const none = (...keys: string[]): Condition => f => keys.every(key => f[key] == null);
const pair = (prefix: string) => any(prefix + ".include", prefix + ".exclude");
const section = (group: string) => (label: string, ...fields: FilterField[]): FilterSection => ({ group, label, fields });

type ListOptions = Pick<FilterField, "min" | "max" | "limit" | "suggest" | "reference" | "options" | "when" | "peopleOnly">;
function list(key: string, label: string, options: ListOptions = {}): FilterField {
  return { key, label, type: "list", ...options };
}
function includeExclude(prefix: string, options: ListOptions = {}, label = "") {
  const exclude = label ? "Exclude " + label[0].toLowerCase() + label.slice(1) : "Exclude";
  return [list(prefix + ".include", label || "Include", options), list(prefix + ".exclude", exclude, options)];
}
function exclusive(prefix: string, options: string[]) {
  return [
    list(prefix + ".include", "Include", { options, when: none(prefix + ".exclude") }),
    list(prefix + ".exclude", "Exclude", { options, when: none(prefix + ".include") }),
  ];
}
function choice(key: string, label: string, options: (number | string)[], when?: Condition, fallback?: number | string): FilterField {
  return { key, label, type: "choice", options, when, fallback };
}
function check(key: string, label: string, when?: Condition): FilterField {
  return { key, label, type: "check", when };
}
function flags(prefix: string, labels: Record<string, string>): FilterField[] {
  return Object.entries(labels).map(([key, label]) => ({ key: prefix + "." + key, label, type: "flag" }));
}
function range(prefix: string, label: string, min: number, max: number, when?: Condition, decimal = false): FilterField {
  const key = prefix.includes("*") ? prefix : prefix + ".*";
  return { key: key.replace("*", "min"), end: key.replace("*", "max"), label, type: "number", min, max, when, decimal };
}
function amount(prefix: string, label: string): FilterField {
  return { ...choice(prefix + ".min", label, revenue), end: prefix + ".max" };
}
function titles(prefix: string, hiring = false): FilterField[] {
  const standard = none(prefix + ".boolean_search");
  return [
    ...includeExclude(prefix, { suggest: "job_title", min: hiring ? 1 : 2, max: hiring ? 200 : 100, limit: hiring ? 500 : 100, when: standard }),
    hiring
      ? choice(prefix + ".match_type", "Match", ["contains", "exact"], pair(prefix), "contains")
      : choice(prefix + ".match_mode", "Match", ["CONTAINS", "EXACT", "SIMILAR"], pair(prefix), "CONTAINS"),
    ...hiring ? [] : [choice(prefix + ".smart_intensity", "Similarity", ["LOOSE", "NORMAL", "STRICT"], f => f[prefix + ".match_mode"] === "SIMILAR", "LOOSE")],
    { key: prefix + ".boolean_search", type: "expression", label: "Boolean search", max: 55000, when: f => !pair(prefix)(f) },
  ];
}

const person = section("Person");
const job = section("Background");
const company = section("Company");
const signals = section("Signals");
const profile = section("Customers & products");
const attributes = section("Company attributes");
const website = section("Website");

const people: FilterSection[] = [
  person("Job title", ...titles("person_job_title")),
  person("Seniority", ...exclusive("person_seniority", seniorities)),
  person("Department", ...exclusive("person_department", departments)),
  person("Location", ...includeExclude("person_location_search", location)),
  person("Contact details",
    list("person_contact_details.email", "Email", { options: ["VERIFIED"] }),
    list("person_contact_details.mobile", "Mobile", { options: ["VERIFIED", "UNAVAILABLE"] }),
    choice("person_contact_details.operator", "Match", logic, any("person_contact_details.email", "person_contact_details.mobile"), "AND"),
    check("person_contact_details.hide_people_with_details_already_revealed", "Hide revealed contacts")),
  person("Name",
    { key: "person_name_or_job_title", label: "Name or job title", type: "text", max: 500 },
    ...includeExclude("person_search", { when: none("person_name.include", "person_name.exclude", "person_name.person_oids") }, "Name or company"),
    choice("person_search.match_mode", "Match", ["SMART", "STRICT"], pair("person_search"), "SMART"),
    ...includeExclude("person_name", { when: f => !pair("person_search")(f) }, "Name only"),
    list("person_name.person_oids", "People", { ...personChoice, limit: 50, when: f => !pair("person_search")(f) })),
  person("People per company", { key: "max_person_per_company", label: "Maximum", type: "number", min: 1, max: 100 }),
  job("Experience & tenure",
    range("person_year_of_experience", "Years of experience", 0, 60),
    range("person_time_in_current_role", "Months in role", 0, 600),
    range("person_time_in_current_company", "Months at company", 0, 600)),
  job("Job change",
    choice("person_job_change.timeframe_days", "Last (days)", days),
    check("person_job_change.only_promotion", "Promotions only", f => !!f["person_job_change.timeframe_days"] && !f["person_job_change.only_new_company"]),
    check("person_job_change.only_new_company", "New company only", f => !!f["person_job_change.timeframe_days"] && !f["person_job_change.only_promotion"])),
  job("Past job title",
    list("person_past_job_title.include", "Job titles", { limit: 50, suggest: "job_title" }),
    choice("person_past_job_title.match_mode", "Match", exact, any("person_past_job_title.include"), "EXACT"),
    choice("person_past_job_title.titles_logic", "Combine titles", logic, any("person_past_job_title.include"), "OR"),
    choice("person_past_job_title.combine_with_current", "Combine with current title", logic, any("person_past_job_title.include"), "OR")),
  job("Past company",
    list("person_past_company.company_oids", "Companies", { ...companyChoice, limit: 100 }),
    choice("person_past_company.combine_with_current", "Combine with current company", logic, any("person_past_company.company_oids"), "OR")),
  job("Education",
    list("person_education.schools", "Schools", { limit: 20 }),
    list("person_education.degrees", "Degrees", { options: degrees }),
    list("person_education.fields_of_study", "Fields of study", { limit: 20 }),
    range("person_education.graduated_*", "Graduation year", 1950, year)),
  job("Awards & certifications",
    list("person_awards_certifications.certifications", "Certifications", { limit: 20 }),
    list("person_awards_certifications.certification_issuers", "Certification issuers", { limit: 20 }),
    range("person_awards_certifications.certification_year_*", "Certification year", 1950, year,
      any("person_awards_certifications.certifications", "person_awards_certifications.certification_issuers")),
    list("person_awards_certifications.awards", "Awards", { limit: 20 }),
    list("person_awards_certifications.award_issuers", "Award issuers", { limit: 20 }),
    range("person_awards_certifications.award_year_*", "Award year", 1950, year,
      any("person_awards_certifications.awards", "person_awards_certifications.award_issuers"))),
];

const sizes = "company_headcount_custom";
const keywords = "company_keywords.include";
const websiteKeywords = "company_website_search.include_keywords";
const seeds = ["company_lookalike.domain", "company_lookalike.company_oids", "company_lookalike.person_oids", "company_lookalike.icp_text"];
const onlySeed = (key: string) => none(...seeds.filter(seed => seed !== key));
const productTags = any("company_products_services.products_include", "company_products_services.service_tags_include");

const companies: FilterSection[] = [
  company("Company name & domain",
    ...includeExclude("company.names", {}, "Names"),
    ...includeExclude("company.websites", { max: 253 }, "Domains"),
    ...includeExclude("company.company_oids", { ...companyChoice, limit: 5000, peopleOnly: true }, "Companies")),
  company("Headquarters", ...includeExclude("company_location_search", location)),
  company("Industry", ...includeExclude("company_industry", { suggest: "industry", max: 200 })),
  company("Employees",
    list("company_headcount_range", "Ranges", { options: employeeRanges, when: none(sizes + ".min", sizes + ".max") }),
    range(sizes, "Employees", 1, 999999, none("company_headcount_range"))),
  company("Revenue", amount("company_revenue", "Revenue ($)"),
    check("company_revenue.include_unknown_revenue", "Include unknown revenue", any("company_revenue.min", "company_revenue.max"))),
  company("Technology", ...includeExclude("company_technology", { suggest: "technology", max: 200, limit: 20 })),
  company("Keywords",
    list(keywords, "Include", { limit: 20, min: 3 }),
    list("company_keywords.exclude", "Exclude", { limit: 20, min: 3, when: any(keywords) }),
    check("company_keywords.include_all", "Match all keywords", any(keywords)),
    list("company_keywords.sources", "Sources", { when: any(keywords), options: [
      "specialties", "social_media_description", "seo_description", "ai_description", "products_services", "website_pages",
    ] })),
  company("Company type",
    choice("company_type.status", "Status", ["Private", "Public", "Non Profit", "Other"]),
    ...includeExclude("company_type.subtypes", { options: subtypes }, "Subtypes"),
    list("company_type.business_model", "Business models", { options: businessModels })),
  company("Founded", range("company_founded", "Year", 1900, year),
    check("company_founded.include_unknown_founded", "Include unknown year", any("company_founded.min", "company_founded.max"))),
  company("NAICS codes", ...includeExclude("company_naics", { suggest: "naics", limit: 100 })),
  company("SIC codes", ...includeExclude("company_sics", { suggest: "sic", limit: 100 })),
  company("Email provider", list("company_email_provider", "Providers", { options: providers })),
  company("Operating languages", list("company_operating_languages.include", "Languages", { suggest: "company_operating_languages", limit: 10, max: 50 })),
  company("Employees by department", { key: "company_headcount_by_department", type: "headcount", label: "Department", options: departments, max: 100000 }),
  company("Employees by location", { key: "company_headcount_by_location.entries", type: "headcount", label: "Country", suggest: "company_headcount_by_location", max: 1000000 }),

  signals("Funding",
    list("company_funding.stage", "Funding stages", { options: stages }),
    choice("company_funding.funding_date", "Last funding (days)", days),
    amount("company_funding.last_funding", "Last funding ($)"), amount("company_funding.total_funding", "Total funding ($)"),
    list("company_funding.investors", "Investors", { suggest: "company_funding_investors", limit: 10 }),
    ...flags("company_funding", { was_in_accelerator: "Accelerator" }),
    { key: "company_funding.accelerator_name", label: "Accelerator name", type: "text", suggest: "company_funding_accelerator", when: f => f["company_funding.was_in_accelerator"] === true }),
  signals("Headcount growth",
    range("company_headcount_growth", "Growth (%)", -100, 10000),
    choice("company_headcount_growth.timeframe_month", "Period (months)", [3, 6, 12, 24], any("company_headcount_growth.min", "company_headcount_growth.max"), 12),
    list("company_headcount_growth.departments", "Departments", { options: growthDepartments, limit: 10, when: any("company_headcount_growth.min", "company_headcount_growth.max") })),
  signals("Hiring", ...titles("company_job_posting_hiring_for", true), range("company_job_posting_quantity", "Open positions", 0, 5000)),
  signals("News",
    list("company_news.keywords", "Keywords", { limit: 20 }),
    list("company_news.categories", "Categories", { options: newsCategories, limit: 10 }),
    choice("company_news.timeframe_days", "Last (days)", recent, any("company_news.keywords", "company_news.categories"), 90)),
  signals("Leadership changes",
    list("company_key_execs.event_types", "Events", { options: executiveEvents, limit: 10 }),
    choice("company_key_execs.timeframe_days", "Last (days)", recent, any("company_key_execs.event_types"), 90)),
  signals("Website traffic",
    range("company_website_traffic.*_monthly_visits", "Monthly visits", 0, 100000000),
    range("company_website_traffic.visit_change.*_change", "Visit change (%)", -100, 10000, undefined, true),
    choice("company_website_traffic.visit_change.period", "Period", ["monthly", "quarterly", "yearly"],
      any("company_website_traffic.visit_change.min_change", "company_website_traffic.visit_change.max_change"), "monthly"),
    list("company_website_traffic.top_countries", "Top countries", { limit: 5, suggest: "company_website_traffic_countries" }),
    range("company_website_traffic.*_country_pct", "Traffic share (%)", 0, 100, any("company_website_traffic.top_countries"), true)),

  profile("Lookalikes",
    { key: seeds[0], label: "Domain", type: "text", max: 253, when: onlySeed(seeds[0]) },
    list(seeds[1], "Companies", { ...companyChoice, limit: 10, when: onlySeed(seeds[1]) }),
    list(seeds[2], "People", { ...personChoice, limit: 10, when: onlySeed(seeds[2]) }),
    { key: seeds[3], label: "Ideal customer profile", type: "expression", max: 5000, when: onlySeed(seeds[3]) },
    check("company_lookalike.match_all", "Match all", any(seeds[1], seeds[2])),
    check("company_lookalike.same_language", "Same language", any(...seeds)),
    choice("company_lookalike.minimum_tier", "Similarity", ["T1", "T2", "T3"], any(...seeds), "T3")),
  profile("Key customers", list("company_key_customers.include", "Customers", { limit: 100, suggest: "company_key_customers" })),
  profile("Ideal customer profile",
    list("company_icp.titles_include", "Job titles", { limit: 20, suggest: "company_icp_titles" }),
    list("company_icp.titles_exclude", "Exclude titles", { limit: 20, suggest: "company_icp_titles", when: any("company_icp.titles_include") }),
    list("company_icp.company_sizes", "Company sizes", { options: targetSizes }),
    list("company_icp.industries", "Industries", { limit: 10, suggest: "company_icp_industries" }),
    list("company_icp.geographic_markets", "Markets", { limit: 10, suggest: "company_icp_geographic_markets" }),
    choice("company_icp.geographic_scope", "Coverage", ["single_country", "multi_country"]),
    list("company_icp.departments.include", "Departments", { options: targetDepartments }),
    list("company_icp.departments.other", "Other departments", { limit: 5, suggest: "company_icp_other_departments" }),
    choice("company_icp.departments.match_mode", "Match departments", ["any", "all"], any("company_icp.departments.include", "company_icp.departments.other"), "any")),
  profile("Products & services",
    list("company_products_services.products_include", "Products", { limit: 20, suggest: "company_products_services_products" }),
    list("company_products_services.products_exclude", "Exclude products", { limit: 10, suggest: "company_products_services_products", when: productTags }),
    check("company_products_services.products_match_all", "Match all products", any("company_products_services.products_include")),
    list("company_products_services.service_tags_include", "Services", { limit: 20, suggest: "company_products_services_services" }),
    list("company_products_services.service_tags_exclude", "Exclude services", { limit: 10, suggest: "company_products_services_services", when: productTags }),
    check("company_products_services.service_tags_match_all", "Match all services", any("company_products_services.service_tags_include"))),
  profile("Integrations",
    list("company_integrations.include", "Include", { limit: 20, suggest: "company_integrations" }),
    list("company_integrations.exclude", "Exclude", { limit: 10, suggest: "company_integrations", when: any("company_integrations.include") })),

  attributes("Business",
    ...flags("company_attributes", { b2b: "B2B", uses_ai: "Uses AI", has_physical_offices: "Physical offices", is_venture_backed: "Venture backed", is_publicly_traded: "Publicly traded" }),
    ...flags("company_type", { is_retail: "Retail", is_marketplace: "Marketplace", is_mainly_ai: "AI company", is_mainly_crypto: "Crypto company", multi_product: "Multiple products" })),
  attributes("Pricing & sales",
    ...flags("company_attributes", { demo: "Demo", freetrial: "Free trial", pricing: "Website pricing" }),
    ...flags("company_type", {
      has_free_tier: "Free tier", is_self_serve: "Self-service", is_sales_led: "Sales-led", has_usage_pricing: "Usage pricing",
      has_subscription: "Subscription", has_enterprise_plan: "Enterprise plan", has_public_pricing: "Public pricing",
    })),
  attributes("Platform features", ...flags("company_attributes", {
    downloadable: "Downloadable product", mobileapps: "Mobile apps", has_api: "Public API", has_chrome_extension: "Chrome extension",
    has_sso: "SSO", has_uptime_guarantee: "Uptime guarantee", has_open_source: "Open source", has_marketplace: "App marketplace",
  })),
  attributes("Content & marketing", ...flags("company_attributes", {
    onlinereviews: "Online reviews", has_blog: "Blog", has_podcast: "Podcast", has_community_forum: "Community forum",
    has_knowledge_base: "Knowledge base", has_academy: "Academy", has_affiliate_program: "Affiliate program",
    has_case_studies: "Case studies", has_testimonials: "Testimonials",
  })),
  attributes("Support", ...flags("company_attributes", {
    has_phone_support: "Phone", has_email_support: "Email", has_chat_support: "Live chat", has_ticket_support: "Tickets", has_social_support: "Social media",
  })),
  attributes("Compliance",
    ...flags("company_attributes", {
      has_soc2: "SOC 2", has_iso27001: "ISO 27001", has_gdpr: "GDPR", has_hipaa: "HIPAA", has_ccpa: "CCPA",
      has_pci_dss: "PCI DSS", has_esg_reports: "ESG reports",
    }),
    { key: "company_attributes.data_residency", label: "Data residency", type: "text", max: 50 },
    list("company_attributes.other_compliance", "Other certifications", { limit: 50, max: 50, suggest: "company_awards_compliance" }),
    choice("company_attributes.compliance_match_mode", "Match", exact, any("company_attributes.other_compliance"), "EXACT")),
  attributes("Company awards",
    list("company_awards.include", "Awards", { limit: 50, suggest: "company_awards" }),
    choice("company_awards.match_mode", "Match", exact, any("company_awards.include"), "EXACT")),

  website("Website content",
    list(websiteKeywords, "Keywords", { limit: 10, max: 200 }),
    list("company_website_search.exclude_keywords", "Exclude keywords", { limit: 10, max: 200, when: any(websiteKeywords) }),
    choice("company_website_search.match_mode", "Match", ["any", "all"], any(websiteKeywords), "any"),
    ...Object.entries({ page_body: "Page body", page_titles: "Page titles", urls_only: "URLs", headings_only: "Headings", seo_description: "SEO description" })
      .map(([key, label]): FilterField => ({
        key: "company_website_search.search_in." + key, label, type: "check", when: any(websiteKeywords),
        fallback: key === "page_body" || key === "page_titles",
      })),
    list("company_website_search.page_scope", "Page types", { options: ["homepage", "product", "blog", "careers", "about"] }),
    { key: "company_website_search.url_contains", label: "URL contains", type: "text", max: 200 }),
  website("Website pages", ...flags("company_website_search", {
    has_persona_pages: "Use cases", has_industry_pages: "Industries", has_solution_pages: "Solutions",
    has_careers_page: "Careers", has_status_page: "Status", has_sla_page: "SLA", has_developer_docs_page: "Developer docs",
    has_investor_page: "Investors", has_security_page: "Security", has_comparison_pages: "Comparisons",
  })),
  website("Google discovery", list("company_google_discovery.seo_keywords", "SEO keywords", { limit: 100, suggest: "company_google_discovery" })),
];

export function filterSections(kind: Kind): FilterSection[] {
  const person = kind === "people";
  return [
    ...person ? people : [],
    ...person ? companies : companies.map(s => ({ ...s, fields: s.fields.filter(field => !field.peopleOnly) })),
    section("")("Exclusions",
      check("excludeLeads", person ? "Exclude existing leads" : "Exclude existing companies"),
      ...person ? [check("excludeCampaigns", "Exclude campaign members")] : []),
  ];
}

export function fieldKeys(field: FilterField) {
  return field.end ? [field.key, field.end] : [field.key];
}

// Child options (e.g. a match mode) should never survive the last removed parent value.
export function editFilters(current: Filters, fields: FilterField[], patch: Filters) {
  const next = { ...current, ...patch };
  for (const field of fields) {
    if (field.when && !field.when(next)) for (const key of fieldKeys(field)) delete next[key];
  }
  return Object.fromEntries(Object.entries(next).filter(([, value]) => value != null));
}
