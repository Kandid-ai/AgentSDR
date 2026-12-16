import "server-only";

/**
 * The CRM's case study link: a message's `{{case_study_link}}` becomes the
 * organization's public case study page (crm_settings.case_study_url) with the
 * record's booking code as `?c=<code>` — the SAME code `{{booking_link}}`
 * carries. The page passes `c` into its Cal.com links as `metadata[c]`, so a
 * booking made from it is matched to the record by the existing Cal.com
 * webhook handling (src/lib/crm/meetings.ts), with no change there.
 *
 * The send resolves the token as the message goes out
 * (resolveCaseStudyLinkInTransaction) and counts it once delivered
 * (recordCaseStudyLinkSentInTransaction).
 */
import { and, eq, sql } from "drizzle-orm";
import { inOrg } from "@/lib/tenancy/scope";
import { crmBookingCodeInTransaction } from "./bookingLink";
import {
  CASE_STUDY_LINK_TOKEN,
  caseStudyLinkFor,
  codePlainCaseStudyLinks,
  hasCaseStudyLinkToken,
  hasPlainCaseStudyLink,
  replaceCaseStudyLinkToken,
  replaceCaseStudyLinkTokenInHtml,
} from "./caseStudyLinkToken";
import { loadPipelineSettingsInTransaction } from "./pipelineSettings";
import { CrmConflictError, type CrmExecutor, type CrmTransaction } from "./repository";
import { crmRecords } from "./schema";

/** The pipeline's case study page, else the default pipeline's (pipelineSettings.ts); null when neither sets one. */
export async function crmCaseStudyUrl(executor: CrmExecutor, pipelineId: string): Promise<string | null> {
  const settings = await loadPipelineSettingsInTransaction(executor, pipelineId);
  return settings?.caseStudyUrl?.trim() || null;
}

/**
 * Puts the record's case study link wherever the body says
 * `{{case_study_link}}` (in HTML, as a link), and gives the record's code to
 * any plain link to the page pasted instead. Unchanged, with `used: false`,
 * when there is neither; a conflict a person can act on when the token is
 * there and no page is set.
 */
export async function resolveCaseStudyLinkInTransaction(
  tx: CrmTransaction,
  input: { recordId: string; pipelineId: string; bodyText: string; bodyHtml: string | null },
): Promise<{ bodyText: string; bodyHtml: string | null; used: boolean }> {
  const unchanged = { bodyText: input.bodyText, bodyHtml: input.bodyHtml, used: false };
  const hasToken = hasCaseStudyLinkToken(input.bodyText, input.bodyHtml);
  const mayHaveLink = /https?:\/\//i.test(input.bodyText) || /https?:\/\//i.test(input.bodyHtml ?? "");
  if (!hasToken && !mayHaveLink) return unchanged;
  const pageUrl = await crmCaseStudyUrl(tx, input.pipelineId);
  if (!hasToken) {
    if (!pageUrl || !(hasPlainCaseStudyLink(input.bodyText, pageUrl) || hasPlainCaseStudyLink(input.bodyHtml, pageUrl))) {
      return unchanged;
    }
    const code = await crmBookingCodeInTransaction(tx, input.recordId);
    return {
      bodyText: codePlainCaseStudyLinks(input.bodyText, pageUrl, code),
      bodyHtml: input.bodyHtml === null ? null : codePlainCaseStudyLinks(input.bodyHtml, pageUrl, code),
      used: true,
    };
  }
  if (!pageUrl) {
    throw new CrmConflictError(`Set your case study link in CRM settings before sending a message with ${CASE_STUDY_LINK_TOKEN}`);
  }
  const code = await crmBookingCodeInTransaction(tx, input.recordId);
  const link = caseStudyLinkFor(pageUrl, code);
  if (!link) {
    throw new CrmConflictError(`The case study link in CRM settings is not a valid URL; fix it before sending a message with ${CASE_STUDY_LINK_TOKEN}`);
  }
  return {
    bodyText: codePlainCaseStudyLinks(replaceCaseStudyLinkToken(input.bodyText, link), pageUrl, code),
    bodyHtml: input.bodyHtml === null ? null : codePlainCaseStudyLinks(replaceCaseStudyLinkTokenInHtml(input.bodyHtml, link), pageUrl, code),
    used: true,
  };
}

/** A message carrying the record's case study link went out. */
export async function recordCaseStudyLinkSentInTransaction(tx: CrmTransaction, recordId: string, now: Date = new Date()): Promise<void> {
  await tx
    .update(crmRecords)
    .set({
      caseStudyLinkSentCount: sql`${crmRecords.caseStudyLinkSentCount} + 1`,
      caseStudyLinkFirstSentAt: sql`coalesce(${crmRecords.caseStudyLinkFirstSentAt}, ${now.toISOString()}::timestamptz)`,
    })
    .where(and(inOrg(crmRecords), eq(crmRecords.id, recordId)));
}
