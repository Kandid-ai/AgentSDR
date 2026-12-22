import "server-only";
import { normalizeCompanyDomain, normalizeEmail } from "@/lib/leads/identity";
import { prospeoInput } from "@/lib/integrations/treg/actions";
import { tregRequest, TregError } from "@/lib/integrations/treg/client";
import {
  chooseSuggestionMessage, filterSections, minSuggestionLength, requiresSuggestion, type Headcount, type Suggestion, type SuggestionType,
} from "./filters";
import { prepareFilters } from "./searchFilters";
import { rowSchema, type Filters, type Kind, type Prospect, type ProspectRequest, type Reveal } from "./types";

export function searchFilters(kind: Kind, filters: Filters) {
  const result = prepareFilters(kind, filters);
  if (!result.ok) throw new TregError(result.message, 400);
  return result;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function text(value: unknown) {
  return typeof value === "string" ? value.replaceAll("\0", "").trim().slice(0, 500) : "";
}
export function contact(person: Record<string, unknown>) {
  const email = record(person.email);
  const phone = record(person.mobile);
  const verified = (v: Record<string, unknown>) => v.status === "VERIFIED";
  const number = text(phone.mobile);
  return {
    hasEmail: verified(email), hasPhone: verified(phone),
    email: verified(email) && email.revealed === true && !text(email.email).includes("*") ? normalizeEmail(text(email.email)) ?? "" : "",
    phone: verified(phone) && phone.revealed === true && /^\+\d{7,15}$/.test(number) ? number : "",
  };
}
export function parseResults(kind: Kind, data: Record<string, unknown>, page: number) {
  if (!Array.isArray(data.results)) throw new TregError("Could not read search results.");
  const results = new Map<string, Prospect>();
  for (const item of data.results.slice(0, 25)) {
    const company = record(record(item).company);
    const person = kind === "people" ? record(record(item).person) : {};
    const entity = kind === "people" ? person : company;
    const location = record(entity.location);
    const firstName = text(person.first_name);
    const lastName = text(person.last_name);
    const linkedin = text(entity.linkedin_url);
    const parsed = rowSchema.safeParse({
      id: text(kind === "people" ? person.person_id : company.company_id),
      companyId: text(company.company_id),
      name: kind === "companies" ? text(company.name) : text(person.full_name) || [firstName, lastName].filter(Boolean).join(" "),
      firstName, lastName, title: text(person.current_job_title),
      company: text(company.name), industry: text(company.industry),
      domain: normalizeCompanyDomain(text(company.domain) || text(company.website)) ?? "",
      employees: typeof company.employee_count === "number" ? String(company.employee_count) : "",
      location: [text(location.city), text(location.country)].filter(Boolean).join(", "),
      linkedin: /^https?:\/\/([\w-]+\.)?linkedin\.com\//i.test(linkedin) ? linkedin : "",
      ...contact(person),
    });
    if (parsed.success) results.set(parsed.data.id, parsed.data);
  }
  if (data.results.length && !results.size) throw new TregError("Could not read search results.");
  const pagination = record(data.pagination);
  return {
    rows: [...results.values()], page,
    pages: Math.min(1000, Number(pagination.total_page) || page),
    total: Number(pagination.total_count) || results.size,
    excluded: 0,
  };
}

type Query<A> = Extract<ProspectRequest, { action: A }>;

export async function search(key: string, q: Query<"search">, signal: AbortSignal) {
  const checked = searchFilters(q.kind, q.filters);
  await validateSuggestions(q.kind, checked.filters, (type, term) => suggest(key, { action: "suggest", type, term }, signal));
  const body = { page: q.page, filters: checked.body };
  const { data, empty } = await tregRequest(key, "/call/prospeo." + q.kind + ".search", { body }, signal);
  return parseResults(q.kind, empty ? { results: [] } : data, q.page);
}

// Remember provider-returned values so selecting one does not repeat the same
// lookup at save time or on every page. Older saved searches and cold caches
// use the same suggestions endpoint to verify the value before proceeding.
const knownSuggestions = new Map<string, number>();
const suggestionCacheLimit = 10_000;
const suggestionCacheTtl = 60 * 60 * 1_000;

function suggestionKey(type: SuggestionType, value: string) {
  return type + ":" + (type === "naics" || type === "sic" ? Number(value) : value);
}

export async function validateSuggestions(
  kind: Kind, filters: Filters, lookup: (type: SuggestionType, term: string) => Promise<Suggestion[]>,
) {
  for (const section of filterSections(kind)) {
    for (const field of section.fields) {
      const type = field.suggest;
      const selected = filters[field.key];
      if (!requiresSuggestion(type) || selected == null) continue;
      const values = field.type === "headcount" ? (selected as Headcount[]).map(row => row.name) : selected as string[];
      for (const value of values) {
        const expected = suggestionKey(type, value);
        if ((knownSuggestions.get(expected) ?? 0) > Date.now()) continue;
        const matches = (option: Suggestion) => suggestionKey(type, option.value) === expected;
        if (value.length >= minSuggestionLength && (await lookup(type, value)).some(matches)) continue;
        // Saved SIC filters can contain an integer written without its leading zero.
        if (type === "sic" && value.length < 4 && (await lookup(type, value.padStart(4, "0"))).some(matches)) continue;
        throw new TregError(chooseSuggestionMessage(section.label), 400);
      }
    }
  }
}

export async function suggest(key: string, q: Query<"suggest">, signal: AbortSignal) {
  const body = { [q.type + "_search"]: q.term };
  const { data } = await tregRequest(key, "/call/prospeo.search.suggestions", { body }, signal);
  const options = parseSuggestions(q.type, data[q.type + "_suggestions"]);
  if (requiresSuggestion(q.type)) {
    const expires = Date.now() + suggestionCacheTtl;
    for (const option of options) {
      const entry = suggestionKey(q.type, option.value);
      knownSuggestions.delete(entry);
      knownSuggestions.set(entry, expires);
    }
    while (knownSuggestions.size > suggestionCacheLimit) knownSuggestions.delete(knownSuggestions.keys().next().value!);
  }
  return options;
}

export function parseSuggestions(type: SuggestionType, options: unknown): Suggestion[] {
  if (!Array.isArray(options)) return [];
  const values = new Map<string, Suggestion>();
  for (const option of options) {
    const { code, name, value, label } = record(option);
    const numeric = type === "naics" || type === "sic";
    const raw = numeric ? code ?? value ?? option : value ?? name ?? label ?? option;
    const key = typeof raw === "number" ? String(raw) : text(raw);
    if (!key || (numeric && !/^\d+$/.test(key))) continue;
    values.set(key, { value: key, label: text(label) || key });
    if (values.size === 25) break;
  }
  return [...values.values()];
}

export async function reveal(key: string, id: string, field: Reveal, signal: AbortSignal) {
  const endpoint = "prospeo.people." + field + ".find";
  const body = prospeoInput(endpoint, { person_id: id });
  const { data, empty } = await tregRequest(key, "/call/" + endpoint, { body }, signal);
  const person = record(data.person);
  if (!empty && person.person_id !== id) throw new TregError("Could not verify this contact.");
  const { email, phone } = contact(empty ? {} : person);
  return { email, phone };
}
