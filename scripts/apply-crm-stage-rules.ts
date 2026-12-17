/**
 * Kandid's "When nothing is pending" rule for every stage, as agreed on
 * 17 Dec 2026 (crm_subcategories.when_quiet + quiet_after_days; see CLAUDE.md
 * "Each stage says what happens when nothing is left to do"):
 * warm leads are looped or brought to a person, a clear no or a dead end is
 * closed, "later" gets a slow loop, customers a monthly check-in.
 *
 * Run with:
 *   bun run --conditions=react-server scripts/apply-crm-stage-rules.ts --org <organizationId> [--apply] [--skip key,key]
 *
 * Stages are found by key across the organization's pipelines; a key the
 * organization does not have is reported and skipped. Stages not listed keep
 * what they have. Default is a DRY RUN: it only prints the changes.
 */
import { and, eq, inArray } from "drizzle-orm";
import { db } from "../src/lib/db";
import { crmPipelines, crmSubcategories } from "../src/lib/crm/schema";

type Rule = { whenQuiet: "bring_back" | "close" | "loop"; days: number };

const RULES: Record<string, Rule> = {
  // Pre-demo · Interested
  information_requested: { whenQuiet: "loop", days: 3 },
  case_study: { whenQuiet: "loop", days: 3 },
  demo_requested: { whenQuiet: "loop", days: 3 },
  meeting_requested: { whenQuiet: "bring_back", days: 2 },
  call_requested: { whenQuiet: "bring_back", days: 1 },
  meeting_booked: { whenQuiet: "bring_back", days: 1 },
  meeting_no_show: { whenQuiet: "loop", days: 5 },
  trial_requested: { whenQuiet: "bring_back", days: 2 },
  trial_user: { whenQuiet: "bring_back", days: 3 },
  pilot: { whenQuiet: "bring_back", days: 2 },
  interested_other: { whenQuiet: "bring_back", days: 2 },
  customer: { whenQuiet: "bring_back", days: 3 },
  // Pre-demo · Not interested
  do_not_contact: { whenQuiet: "close", days: 1 },
  not_required_right_now: { whenQuiet: "loop", days: 7 },
  not_a_fit: { whenQuiet: "close", days: 3 },
  already_using_a_tool_not_required: { whenQuiet: "loop", days: 7 },
  not_interested_other: { whenQuiet: "close", days: 7 },
  // Pre-demo · Other
  did_not_connect_to_different_poc: { whenQuiet: "close", days: 7 }, // "Can't Help"
  will_share_contact: { whenQuiet: "bring_back", days: 3 },
  connected_to_different_poc: { whenQuiet: "close", days: 7 },
  left_company: { whenQuiet: "close", days: 3 },
  out_of_office: { whenQuiet: "bring_back", days: 3 },
  uncategorised: { whenQuiet: "bring_back", days: 3 },
  // Onboarding
  demo_done: { whenQuiet: "bring_back", days: 3 },
  app_installed: { whenQuiet: "bring_back", days: 2 },
  trial_page_created: { whenQuiet: "bring_back", days: 2 },
  trial_page_live: { whenQuiet: "bring_back", days: 3 },
  plan_approved: { whenQuiet: "bring_back", days: 9 },
  first_result: { whenQuiet: "bring_back", days: 4 },
  first_charge: { whenQuiet: "bring_back", days: 3 },
  // Customers
  active: { whenQuiet: "bring_back", days: 30 },
  needs_attention: { whenQuiet: "bring_back", days: 2 },
  advocate: { whenQuiet: "bring_back", days: 30 },
  churned: { whenQuiet: "close", days: 7 },
};

const LABEL = { bring_back: "Bring back to me", close: "Close", loop: "Long-term loop" } as const;

const args = process.argv.slice(2);
const apply = args.includes("--apply");
/** --skip a,b: leave these stage keys as they are (e.g. until a code change they depend on is deployed). */
const skipIndex = args.indexOf("--skip");
const skip = new Set(skipIndex >= 0 ? (args[skipIndex + 1] ?? "").split(",").map((key) => key.trim()).filter(Boolean) : []);
const orgIndex = args.indexOf("--org");
const organizationId = orgIndex >= 0 ? args[orgIndex + 1] : undefined;
if (!organizationId) {
  console.error("Usage: --org <organizationId> [--apply]");
  process.exit(1);
}

async function main(orgId: string) {
  const pipelines = await db.select({ id: crmPipelines.id, name: crmPipelines.name }).from(crmPipelines)
    .where(eq(crmPipelines.organizationId, orgId));
  const pipelineName = new Map(pipelines.map((pipeline) => [pipeline.id, pipeline.name]));
  const stages = await db.select({
    id: crmSubcategories.id, key: crmSubcategories.key, name: crmSubcategories.name, pipelineId: crmSubcategories.pipelineId,
    whenQuiet: crmSubcategories.whenQuiet, days: crmSubcategories.quietAfterDays,
  }).from(crmSubcategories)
    .where(and(inArray(crmSubcategories.pipelineId, pipelines.map((pipeline) => pipeline.id)), eq(crmSubcategories.active, true)));

  let changes = 0;
  for (const [key, rule] of Object.entries(RULES)) {
    if (skip.has(key)) {
      console.log(`  held  ${key}: --skip`);
      continue;
    }
    const matches = stages.filter((stage) => stage.key === key);
    if (!matches.length) {
      console.log(`  skip  ${key}: no such stage`);
      continue;
    }
    for (const stage of matches) {
      const same = stage.whenQuiet === rule.whenQuiet && stage.days === rule.days;
      const where = `${pipelineName.get(stage.pipelineId)} › ${stage.name}`;
      if (same) {
        console.log(`  same  ${where}: ${LABEL[rule.whenQuiet]} after ${rule.days} days`);
        continue;
      }
      changes += 1;
      console.log(`  set   ${where}: ${LABEL[stage.whenQuiet]} after ${stage.days ?? "—"} → ${LABEL[rule.whenQuiet]} after ${rule.days} days`);
      if (apply) {
        await db.update(crmSubcategories).set({ whenQuiet: rule.whenQuiet, quietAfterDays: rule.days, updatedAt: new Date() })
          .where(eq(crmSubcategories.id, stage.id));
      }
    }
  }
  console.log(apply ? `Applied ${changes} change(s).` : `Dry run: ${changes} change(s). Pass --apply to write.`);
}

main(organizationId)
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
