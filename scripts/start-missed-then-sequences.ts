/**
 * Leads whose follow-ups ran out on a sequence that continues with another
 * (crm_sequences.then_sequence_id, usually the Long-term loop) but that never
 * moved on — they finished before the "then" sequence was set, or the
 * chaining failed. This starts that sequence for them now, the way a send
 * would have (continueWithThenSequenceInTransaction), so they keep getting a
 * light touch instead of sitting idle.
 *
 * Run with:
 *   bun run --conditions=react-server scripts/start-missed-then-sequences.ts [--apply]
 *
 * Only open records (idle or waiting with nothing due), whose newest run is
 * completed, on a sequence with a "then", where we wrote last, with no open
 * draft, task or upcoming meeting, and not Do Not Contact. Every organization.
 *
 * Default is a DRY RUN: it only prints what it would do.
 */
import { sql } from "drizzle-orm";
import { db } from "../src/lib/db";
import { lockCrmRecord } from "../src/lib/crm/records";
import { withCrmTransaction } from "../src/lib/crm/repository";
import { crmRecords } from "../src/lib/crm/schema";
import { continueWithThenSequenceInTransaction } from "../src/lib/crm/sequences";
import { runInOrganization } from "../src/lib/tenancy/scope";
import { eq } from "drizzle-orm";

const apply = process.argv.includes("--apply");

type Row = { record_id: string; organization_id: string; run_id: string; sequence_id: string; conversation_id: string; sequence: string; then_name: string };

async function main() {
  // A sweep across organizations: each record brings its own into its scope.
  const rows = await db.execute(sql`
    select r.id record_id, r.organization_id, run.id run_id, run.sequence_id, run.conversation_id, q.name sequence, t.name then_name
      from crm_records r
      join lateral (select * from crm_sequence_runs sr where sr.crm_record_id = r.id order by sr.created_at desc limit 1) run on true
      join crm_sequences q on q.id = run.sequence_id
      join crm_sequences t on t.id = q.then_sequence_id
     where run.status = 'completed'
       and t.status = 'active'
       and r.workflow_state in ('idle', 'waiting') and r.next_action_at is null
       and r.last_outbound_at > coalesce(r.last_inbound_at, '-infinity'::timestamptz)
       and not exists (select 1 from crm_drafts d where d.crm_record_id = r.id and d.status in ('generating', 'awaiting_review', 'failed', 'delivery_uncertain'))
       and not exists (select 1 from crm_record_tasks k where k.crm_record_id = r.id and k.status = 'open')
       and not exists (select 1 from crm_meetings m where m.crm_record_id = r.id and m.status = 'booked' and m.start_at > now())
       and not exists (select 1 from crm_person_contact_policies p where p.person_id = r.person_id and p.do_not_contact)
  `) as unknown as Row[];

  const counts = new Map<string, number>();
  for (const row of rows) counts.set(`${row.sequence} → ${row.then_name}`, (counts.get(`${row.sequence} → ${row.then_name}`) ?? 0) + 1);
  for (const [label, count] of [...counts].sort((a, b) => b[1] - a[1])) console.log(`  ${count}  ${label}`);
  if (!apply) {
    console.log(`Dry run: ${rows.length} to start. Pass --apply to write.`);
    return;
  }

  let started = 0;
  for (const row of rows) {
    await runInOrganization(row.organization_id, () => withCrmTransaction(async (tx) => {
      const record = await lockCrmRecord(tx, row.record_id);
      if (record.nextActionAt || !["idle", "waiting"].includes(record.workflowState)) return;
      const continued = await continueWithThenSequenceInTransaction(tx, {
        recordId: record.id,
        sequenceId: row.sequence_id,
        conversationId: row.conversation_id,
        completedRunId: row.run_id,
      });
      if (!continued) return;
      await tx.update(crmRecords).set({ workflowState: "waiting", nextActionAt: continued.nextActionAt, updatedAt: new Date() })
        .where(eq(crmRecords.id, record.id));
      started += 1;
    }));
  }
  console.log(`Started ${started} of ${rows.length}.`);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
