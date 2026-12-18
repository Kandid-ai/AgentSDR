import { z } from "zod";
import { normalizeDomainForTargeting } from "@/lib/leads/domain";
import { fieldKeys, filterSections, type FilterField, type Filters, type Headcount, type ProspectChoice } from "./filters";
import type { Kind } from "./types";

// Search rows created before the filter sidebar used single values. Upgrade on
// read so opening an old search doesn't write, charge or drop a criterion.
const previous: Record<string, string> = {
  title: "person_job_title.include", location: "person_location_search.include", seniority: "person_seniority.include",
  email: "person_contact_details.email", mobile: "person_contact_details.mobile",
  company: "company.names.include", domains: "company.websites.include", headquarters: "company_location_search.include",
  industry: "company_industry.include", technology: "company_technology.include", stage: "company_funding.stage",
  minEmployees: "company_headcount_custom.min", maxEmployees: "company_headcount_custom.max",
  minRevenue: "company_revenue.min", maxRevenue: "company_revenue.max",
};

export function upgradeFilters(input: Filters): Filters {
  const filters = { ...input };
  for (const [old, key] of Object.entries(previous)) {
    if (!(old in filters) || key in filters) continue;
    const value = filters[old];
    if (old === "email" || old === "mobile") {
      if (typeof value !== "boolean") continue;
      if (value) filters[key] = ["VERIFIED"];
    } else if (old === "domains" && typeof value === "string") {
      filters[key] = value.split(/[\s,;]+/).filter(Boolean);
    } else if (old.startsWith("min") || old.startsWith("max")) {
      filters[key] = value;
    } else if (typeof value === "string") {
      filters[key] = [value];
    } else continue;
    delete filters[old];
  }
  for (const key of ["excludeLeads", "excludeCampaigns"]) if (filters[key] === false) delete filters[key];
  return filters;
}

const domain = z.string().trim().max(2048).transform(normalizeDomainForTargeting)
  .pipe(z.string().max(253).regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/));
const all = filterSections("people");
const companyKeys = new Set(filterSections("companies").flatMap(section => section.fields.flatMap(fieldKeys)));
const local = new Set(["excludeLeads", "excludeCampaigns"]);
const code = (field: FilterField) => field.suggest === "naics" || field.suggest === "sic";

// Title and hiring expressions share Prospeo's grammar. The operator at each
// nesting depth must be consistent. Quoted phrases count as a single term.
function validExpression(value: string) {
  const operators = [""];
  let terms = 0;
  let needsTerm = true;
  for (const token of value.match(/"[^"]*"|'[^']*'|[()!]|[^!()\s]+/g) ?? []) {
    if (token === "(") {
      if (!needsTerm || operators.length > 5) return false;
      operators.push("");
    } else if (token === ")") {
      if (needsTerm || operators.length === 1) return false;
      operators.pop();
    } else if (token === "!") {
      if (!needsTerm) return false;
    } else if (token === "AND" || token === "OR") {
      if (needsTerm || (operators.at(-1) && operators.at(-1) !== token)) return false;
      operators[operators.length - 1] = token;
      needsTerm = true;
    } else {
      const quote = /^['"]/.test(token);
      if (quote && token.at(-1) !== token[0]) return false;
      const term = quote ? token.slice(1, -1).trim() : token;
      if (!needsTerm || term.length < 2 || term.length > 100 || ++terms > 500) return false;
      needsTerm = false;
    }
  }
  return !needsTerm && operators.length === 1;
}

function schemaFor(field: FilterField, key: string): z.ZodType {
  const { min, max, options } = field;
  const term = z.string().trim().min(min ?? 1).max(max ?? 100).refine(value => !value.includes("\0"));
  switch (field.type) {
    case "flag": return z.boolean();
    case "check": return field.fallback == null ? z.literal(true) : z.boolean();
    case "text": return key === "company_lookalike.domain" ? domain : term;
    case "expression": return key.endsWith(".boolean_search") ? term.refine(validExpression) : term;
    case "number": {
      const number = field.decimal ? z.number() : z.number().int();
      return number.min(key === "person_year_of_experience.max" ? 1 : min!)
        .max(key === "company_headcount_custom.min" ? 999998 : max!);
    }
    case "choice": return z.union([z.string(), z.number()]).refine(value => options!.includes(value));
    case "list": {
      if (field.reference) {
        const id = z.string().trim().regex(/^[a-zA-Z0-9_-]{10,50}$/);
        const choice = z.strictObject({ id, label: z.string().trim().min(1).max(1100).refine(v => !v.includes("\0")) });
        // Older searches stored only the selected keys.
        return z.union([z.array(choice).min(1).max(field.limit!), z.array(id).min(1).max(field.limit!)]);
      }
      let item: z.ZodType<string> = term;
      if (key.startsWith("company.websites.")) item = domain;
      if (options) item = term.refine(value => options.includes(value));
      if (code(field)) item = z.string().trim().regex(/^\d{1,7}$/).refine(v => +v >= 1 && +v <= 1000000);
      return z.array(item).min(1).max(field.limit ?? 500).transform(values => [...new Set(values)]);
    }
    case "headcount": {
      const bound = z.number().int().min(0).max(max!).optional();
      return z.array(z.strictObject({
        name: z.string().trim().min(1).max(100).refine(name => !options || options.includes(name)),
        min: bound, max: bound,
      }).refine(row => (row.min != null || row.max != null) && (row.min ?? 0) <= (row.max ?? max!))).min(1).max(10);
    }
  }
}

const shape = Object.fromEntries(all.flatMap(section => section.fields.flatMap(field =>
  fieldKeys(field).map(key => [key, schemaFor(field, key).optional()] as const))));

export const filterSchema = z.preprocess(
  input => input && typeof input === "object" && !Array.isArray(input) ? upgradeFilters(input as Filters) : input,
  z.strictObject(shape).transform(value => value as Filters),
);

export function hasCriteria(filters: Filters) {
  return Object.entries(filters).some(([key, value]) =>
    value != null && !local.has(key) && !/(?:\.exclude$|_exclude$|\.exclude_keywords$)/.test(key) &&
    key !== "person_contact_details.hide_people_with_details_already_revealed" &&
    !key.endsWith(".match_mode") && !key.endsWith(".match_type") && !key.endsWith(".smart_intensity"));
}

// Use paths from the allowlist only. Neither the posted keys nor local
// suppression flags can introduce fields in a provider request.
function assign(body: Record<string, unknown>, path: string, value: unknown) {
  const keys = path.split(".");
  const last = keys.pop()!;
  let node = body;
  for (const key of keys) node = (node[key] ??= {}) as Record<string, unknown>;
  node[last] = value;
}

function invalid(message: string) {
  return { ok: false as const, message };
}

export function filterError(key: PropertyKey | undefined) {
  const section = all.find(s => s.fields.some(field => field.key === key || (field.end != null && field.end === key)));
  return section ? "Check the " + section.label.toLowerCase() + " filter." : "Check the selected fields and values.";
}

export function prepareFilters(kind: Kind, input: Filters) {
  const parsed = filterSchema.safeParse(input);
  if (!parsed.success) return invalid(filterError(parsed.error.issues[0].path[0]));
  const filters = parsed.data;
  if (kind === "companies" && Object.keys(filters).some(key => !companyKeys.has(key))) return invalid("Choose company filters.");
  if (!hasCriteria(filters)) return invalid("Choose at least one search filter.");

  let count = 0;
  let namesAndSites = 0;
  let companyIds = 0;
  const body: Record<string, unknown> = {};
  for (const section of all) {
    for (const field of section.fields) {
      const { key, end, options } = field;
      if (local.has(key) || (kind === "companies" && !companyKeys.has(key))) continue;
      const start = filters[key];
      const finish = end && filters[end];
      if (field.when && !field.when(filters)) {
        if (start != null || finish != null) return invalid("Check the " + section.label.toLowerCase() + " filter.");
        continue;
      }
      if (start != null && finish != null) {
        const reversed = options ? options.indexOf(String(start)) > options.indexOf(String(finish)) : Number(start) > Number(finish);
        if (reversed) return invalid("Check the " + field.label.toLowerCase() + " range.");
      }
      if (end && finish != null) {
        assign(body, end, finish);
        count++;
      }
      const value = start ?? field.fallback;
      if (value == null) continue;
      count += Array.isArray(value) ? value.length : 1;
      if (Array.isArray(value)) {
        if (key.startsWith("company.company_oids.")) companyIds += value.length;
        else if (key.startsWith("company.")) namesAndSites += value.length;
      }
      if (field.reference && Array.isArray(value)) {
        const ids = (value as (string | ProspectChoice)[]).map(item => typeof item === "string" ? item : item.id);
        assign(body, key, [...new Set(ids)]);
      } else if (field.type === "headcount" && Array.isArray(value)) {
        assign(body, key, (value as Headcount[]).map(row => field.options
          ? { department: row.name, min: row.min, max: row.max }
          : { country: row.name, min_headcount: row.min, max_headcount: row.max }));
      } else {
        assign(body, key, code(field) && Array.isArray(value) ? value.map(Number) : value);
      }
    }
  }
  if (count > 20000 || namesAndSites > 500 || companyIds > 5000) return invalid("Choose fewer filter values.");
  if (body.company_headcount_custom) {
    body.company_headcount_custom = { min: 1, max: 999999, ...body.company_headcount_custom as object };
  }
  if (body.company_keywords) assign(body, "company_keywords.search_everywhere", !filters["company_keywords.sources"]);
  if (filters["company_website_search.include_keywords"]) {
    const scope = "company_website_search.search_in.";
    if (filters[scope + "page_body"] === false && filters[scope + "page_titles"] === false &&
        !["urls_only", "headings_only", "seo_description"].some(key => filters[scope + key])) {
      return invalid("Choose where to search for website keywords.");
    }
  }
  return { ok: true as const, body, filters };
}
