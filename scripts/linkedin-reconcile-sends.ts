/**
 * Settle LinkedIn sends whose outcome is unknown, all at once, and show what
 * the follow-up batches look like afterwards.
 *
 * Run with: bun run --conditions=react-server scripts/linkedin-reconcile-sends.ts [--org <id>] [--apply]
 * (--conditions=react-server because src/lib/tenancy/scope imports server-only.)
 *
 * The outreach job does the same work ten claims per account per run
 * (src/functions/reconcileUncertainSends.ts); this is for clearing a backlog
 * or checking it by hand. Dry run by default: it reads each chat from Unipile
 * (reads only) and reports sent / not sent / unknown per claim, writing
 * nothing. --apply records the sends found and removes the claims of those
 * that never went out, so the senders retry them.
 */
import { and, eq } from "drizzle-orm";
import { db } from "../src/lib/db";
import { linkedInAccounts } from "../src/lib/linkedin/schema";
import { unipileOrganizationIds } from "../src/lib/linkedin/organizations.server";
import { reconcileUncertainSends } from "../src/functions/reconcileUncertainSends";
import { FOLLOW_UP_STAGES, selectFollowUpCandidates } from "../src/functions/sendFollowUps";
import { inOrg, runInOrganization } from "../src/lib/tenancy/scope";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const orgFlag = args.indexOf("--org");
const onlyOrg = orgFlag >= 0 ? args[orgFlag + 1] : undefined;

console.log(apply ? "APPLY: writing." : "DRY RUN: reads Unipile, writes nothing. Add --apply to write.");

const totals = { sent: 0, not_sent: 0, unknown: 0 };
for (const organizationId of await unipileOrganizationIds()) {
  if (onlyOrg && organizationId !== onlyOrg) continue;
  await runInOrganization(organizationId, async () => {
    const accounts = await db.select().from(linkedInAccounts)
      .where(and(inOrg(linkedInAccounts), eq(linkedInAccounts.status, "CONNECTED")));
    for (const account of accounts) {
      const decisions = await reconcileUncertainSends(account, { dryRun: !apply, limit: 1000 });
      for (const d of decisions) totals[d.outcome] += 1;
      const batches: string[] = [];
      for (const stage of FOLLOW_UP_STAGES) {
        const due = await selectFollowUpCandidates(account.id, stage, 6);
        batches.push(`${stage.label}: ${due.length}`);
      }
      console.log(`@${account.username}: ${decisions.length} uncertain send(s); next batch ${batches.join(", ")}`);
    }
  });
}
console.log(`Sent ${totals.sent}, not sent ${totals.not_sent}, unknown ${totals.unknown}${apply ? "" : " (dry run)"}`);
process.exit(0);
