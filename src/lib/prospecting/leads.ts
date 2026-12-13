import "server-only";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { normalizePhone } from "@/lib/calls/phone";
import { callCampaignContacts, callCampaigns } from "@/lib/calls/schema";
import { db } from "@/lib/db";
import { TregError } from "@/lib/integrations/treg/client";
import { normalizeCompanyDomain, normalizeEmail, normalizeLinkedinSlug } from "@/lib/leads/identity";
import { campaignMemberships, upsertCompany, upsertPerson, withLeadTransaction } from "@/lib/leads/records";
import { companies, people } from "@/lib/leads/schema";
import { inOrg } from "@/lib/tenancy/scope";
import { whatsappCampaignLeads, whatsappCampaigns } from "@/lib/whatsapp/schema";
import type { Filters, Kind, Prospect, Results } from "./types";

function strings(values: (string | null)[]) {
  return values.filter((v): v is string => !!v);
}

async function campaignPeople(ids: string[]) {
  const [memberships, calls, messages] = await Promise.all([
    campaignMemberships(ids),
    db.select({ id: callCampaignContacts.personId }).from(callCampaignContacts)
      .innerJoin(callCampaigns, eq(callCampaigns.id, callCampaignContacts.campaignId))
      .where(and(inOrg(callCampaigns), inArray(callCampaignContacts.personId, ids))),
    db.select({ id: whatsappCampaignLeads.personId }).from(whatsappCampaignLeads)
      .innerJoin(whatsappCampaigns, eq(whatsappCampaigns.id, whatsappCampaignLeads.campaignId))
      .where(and(inOrg(whatsappCampaigns), inArray(whatsappCampaignLeads.personId, ids))),
  ]);
  return new Set([...memberships.keys(), ...calls.map(c => c.id), ...messages.map(c => c.id)]);
}

// Filtering stays local. Never send an organization's contacts to a search provider.
export async function excludeKnown(kind: Kind, f: Filters, results: Results): Promise<Results> {
  if (!results.rows.length || !(f.excludeLeads || (kind === "people" && f.excludeCampaigns))) return results;
  const ids = results.rows.map(r => r.id);
  let rows: Prospect[];
  if (kind === "companies") {
    const source = sql<string>`${companies.raw}->>'prospeoCompanyId'`;
    const matches = await db.select({ domain: companies.domain, source }).from(companies)
      .where(and(inOrg(companies), or(inArray(source, ids), inArray(companies.domain, strings(results.rows.map(r => normalizeCompanyDomain(r.domain)))))));
    rows = results.rows.filter(r => !matches.some(m => m.source === r.id || (r.domain && m.domain === r.domain)));
  } else {
    const source = sql<string>`${people.raw}->>'prospeoPersonId'`;
    const matches = await db.select({ id: people.id, email: people.email, linkedin: people.linkedinUrl, source }).from(people)
      .where(and(inOrg(people), or(
        inArray(source, ids),
        inArray(sql<string>`lower(${people.email})`, strings(results.rows.map(r => normalizeEmail(r.email)))),
        inArray(people.linkedinUrl, strings(results.rows.map(r => normalizeLinkedinSlug(r.linkedin)))),
      )));
    const members = f.excludeLeads || !matches.length ? null : await campaignPeople(matches.map(m => m.id));
    rows = results.rows.filter(r => !matches.some(m =>
      (!members || members.has(m.id)) && (m.source === r.id
        || (m.email && m.email.toLowerCase() === normalizeEmail(r.email))
        || (m.linkedin && m.linkedin === normalizeLinkedinSlug(r.linkedin)))));
  }
  return { ...results, rows, excluded: results.rows.length - rows.length };
}

export async function addLeads(kind: Kind, rows: Prospect[]) {
  const source = "prospeo";
  return withLeadTransaction(async tx => {
    const added = new Set<string>();
    for (const row of rows) {
      const company = {
        domain: normalizeCompanyDomain(row.domain), name: row.company,
        raw: { prospeoCompanyId: row.companyId, industry: row.industry },
      };
      if (kind === "companies") {
        const saved = await upsertCompany(tx, { ...company, linkedinUrl: row.linkedin, source });
        if (saved) added.add(saved.id);
      } else {
        if (!normalizeEmail(row.email) && !normalizeLinkedinSlug(row.linkedin)) continue;
        const person = await upsertPerson(tx, {
          firstName: row.firstName, lastName: row.lastName, fullName: row.name, title: row.title, company,
          email: row.email, linkedinUrl: row.linkedin, phone: normalizePhone(row.phone), source,
          raw: { prospeoPersonId: row.id },
        });
        added.add(person.id);
      }
    }
    if (!added.size) throw new TregError(kind === "people" ? "Select people with an email or LinkedIn profile." : "Select companies with a domain.", 400);
    return { count: added.size };
  });
}
