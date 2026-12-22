import { z } from "zod";
import { maxSuggestionLength, minSuggestionLength, suggestionTypes, type Filters, type ProspectChoice } from "./filters";
import { filterSchema } from "./searchFilters";

export type { Filters } from "./filters";

export const kinds = ["people", "companies"] as const;
export type Kind = (typeof kinds)[number];
export const labels = { people: "People", companies: "Companies", saved: "Saved searches" };
export const searchPrice = 0.0245;

const term = z.string().trim().min(minSuggestionLength).max(maxSuggestionLength);
export type SavedSearch = { id: string; name: string; kind: Kind; filters: Filters };
export type Destination = { id: string; workbook: string; name: string };

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
const field = z.string().max(500);
export const rowSchema = z.strictObject({
  id, companyId: field, name: field, firstName: field, lastName: field, title: field,
  company: field, domain: field, industry: field, employees: field, location: field,
  linkedin: field, email: field, phone: field, hasEmail: z.boolean(), hasPhone: z.boolean(),
});
export type Prospect = z.infer<typeof rowSchema>;
export type Results = { rows: Prospect[]; total: number; pages: number; page: number; excluded: number };
export function prospectChoices(kind: Kind, rows: Prospect[]): ProspectChoice[] {
  const choices = new Map<string, ProspectChoice>();
  for (const row of rows) {
    const person = kind === "people";
    const id = person ? row.id : row.companyId;
    const name = person ? row.name : row.company || row.domain;
    const detail = person ? row.company || row.title : row.domain;
    if (!name || !id) continue;
    choices.set(id, { id, label: detail && detail !== name ? name + " · " + detail : name });
  }
  return [...choices.values()];
}

export type Contact = Pick<Prospect, "email" | "phone">;
export type Reveal = keyof Contact;

const kind = z.enum(kinds);
const name = z.string().trim().min(1).max(100);
const rows = z.array(rowSchema).min(1).max(25);
export const requestSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("suggest"), type: z.enum(suggestionTypes), term }),
  z.strictObject({ action: z.literal("search"), kind, filters: filterSchema, page: z.number().int().min(1).max(1000) }),
  z.strictObject({ action: z.literal("reveal"), id, field: z.enum(["email", "phone"]) }),
  z.strictObject({ action: z.literal("save"), id: z.uuid().optional(), kind, name, filters: filterSchema }),
  z.strictObject({ action: z.literal("delete"), id: z.uuid() }),
  z.strictObject({ action: z.literal("destinations") }),
  z.strictObject({ action: z.literal("table"), kind, rows, destination: z.union([z.strictObject({ id: z.uuid() }), z.strictObject({ name })]) }),
  z.strictObject({ action: z.literal("leads"), kind, rows }),
]);
export type ProspectRequest = z.infer<typeof requestSchema>;

type Field = [keyof Prospect, string];
const shared: Field[] = [
  ["company", "Company"], ["domain", "Domain"], ["industry", "Industry"],
  ["employees", "Employees"], ["location", "Location"], ["linkedin", "LinkedIn URL"],
];
export const fields: Record<Kind, Field[]> = {
  companies: shared,
  people: [
    ["name", "Full name"], ["firstName", "First name"], ["lastName", "Last name"], ["title", "Job title"],
    ...shared, ["email", "Email"], ["phone", "Phone"],
  ],
};

export function spreadsheet(kind: Kind, rows: Prospect[]) {
  return {
    headers: fields[kind].map(([, label]) => label),
    rows: rows.map(row => fields[kind].map(([key]) => String(row[key]))),
    totalRows: rows.length, truncated: false,
  };
}
