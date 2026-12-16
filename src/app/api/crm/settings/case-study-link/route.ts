import { type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { withOrgContext } from "@/lib/auth/context";
import { parseCaseStudyUrl } from "@/lib/crm/caseStudyLinkToken";
import { CrmConfigurationValidationError, assertExactKeys, assertObject, crmConfigurationErrorResponse, readCrmJson } from "@/lib/crm/categories";
import { ensureCrmDefaults } from "@/lib/crm/defaults";
import { requireCrmMutationContext } from "@/lib/crm/http";
import { crmSettings } from "@/lib/crm/schema";
import { runInOrganization } from "@/lib/tenancy/scope";

/**
 * The public case study page a CRM message's `{{case_study_link}}` becomes
 * (crm_settings.case_study_url of the default pipeline; src/lib/crm/caseStudyLink.ts).
 * crm_settings is reached through the organization's own pipeline.
 */
async function readCaseStudyUrl(pipelineId: string) {
  const [row] = await db.select({ caseStudyUrl: crmSettings.caseStudyUrl }).from(crmSettings).where(eq(crmSettings.pipelineId, pipelineId)).limit(1);
  return { pipelineId, caseStudyUrl: row?.caseStudyUrl ?? null };
}

export async function GET(request: NextRequest) {
  try {
    return await withOrgContext(request, async () => {
      const { pipelineId } = await ensureCrmDefaults();
      return Response.json(await readCaseStudyUrl(pipelineId));
    });
  } catch (error) {
    return crmConfigurationErrorResponse(error);
  }
}

export async function PUT(request: NextRequest) {
  try {
    const ctx = await requireCrmMutationContext(request);
    return await runInOrganization(ctx.organizationId, async () => {
      const value = await readCrmJson(request);
      assertObject(value);
      assertExactKeys(value, ["caseStudyUrl"]);
      const parsed = parseCaseStudyUrl(value.caseStudyUrl);
      if (!parsed.ok) throw new CrmConfigurationValidationError(parsed.error);
      const { pipelineId } = await ensureCrmDefaults();
      await db
        .insert(crmSettings)
        .values({ pipelineId, caseStudyUrl: parsed.value })
        .onConflictDoUpdate({ target: crmSettings.pipelineId, set: { caseStudyUrl: parsed.value, updatedAt: new Date() } });
      return Response.json(await readCaseStudyUrl(pipelineId));
    });
  } catch (error) {
    return crmConfigurationErrorResponse(error);
  }
}
