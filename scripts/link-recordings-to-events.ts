/**
 * Links an organization's existing Fathom recordings to the calendar event
 * each is the call of (src/lib/meetings/recordingEventRules.ts: an event
 * with an outside attendee, not all-day or cancelled, starting within 30 min
 * of the recording's scheduled or recording start, sharing an outside email
 * or the call link). Until now only recordings that matched a CRM meeting
 * had `call_recordings.calendar_event_id`, so the meetings log showed every
 * other call twice: the event and the recording.
 *
 *   bun run --conditions=react-server scripts/link-recordings-to-events.ts --org <id>           # dry run: report only
 *   bun run --conditions=react-server scripts/link-recordings-to-events.ts --org <id> --apply   # write the links
 *
 * Writes only `calendar_event_id` (and updated_at) on recordings that have
 * neither an event nor a CRM meeting, re-checked in the UPDATE itself, so it
 * is idempotent and safe to re-run beside the app. No outcome, task, stage,
 * lead or notes column changes. Ambiguous cases (two different meetings fit
 * equally well) are listed and left alone. New recordings and synced events
 * link themselves (recordings.ts, calendarSync.ts). Bun loads .env.local
 * itself: this reads and writes the database DATABASE_URL names.
 */
import { runScriptInOrganization } from "./lib/organization";

const apply = process.argv.includes("--apply");
const orgFlag = process.argv.indexOf("--org");
const organizationId = orgFlag >= 0 ? process.argv[orgFlag + 1] : undefined;
if (!organizationId || organizationId.startsWith("--")) {
  console.error("Usage: scripts/link-recordings-to-events.ts --org <organization id> [--apply]");
  process.exit(1);
}
process.env.ORGANIZATION_ID = organizationId;

function when(recording: { recordingStartAt: Date | null; scheduledStartAt: Date | null }): string {
  return (recording.recordingStartAt ?? recording.scheduledStartAt)?.toISOString().slice(0, 16).replace("T", " ") ?? "—";
}

async function main(): Promise<void> {
  const { checkRecordingEvent, unlinkedRecordings, writeRecordingEvent } = await import("../src/lib/meetings/recordingEvents");
  const recordings = await unlinkedRecordings();
  console.log(`${recordings.length} recording(s) with someone outside the team and no calendar event or CRM meeting.\n`);

  const counts = { linked: 0, alreadyTaken: 0, none: 0, ambiguous: 0, skipped: 0 };
  const ambiguous: string[] = [];
  for (const recording of recordings) {
    const check = await checkRecordingEvent(recording);
    if (check.skipped) {
      counts.skipped++;
      continue;
    }
    if (check.kind === "none") {
      counts.none++;
      continue;
    }
    if (check.kind === "ambiguous") {
      counts.ambiguous++;
      ambiguous.push(`  ${recording.id}  ${when(recording)}  ${recording.title ?? "(untitled)"}  → events ${check.eventIds.join(", ")}`);
      continue;
    }
    const line = `${recording.id}  ${when(recording)}  ${recording.title ?? "(untitled)"}  → "${check.eventTitle ?? "(untitled)"}" (${check.eventId}, ${Math.round(check.distanceMs / 60_000)} min apart)`;
    if (!apply) {
      counts.linked++;
      console.log(`would link  ${line}`);
    } else if (await writeRecordingEvent(recording.id, check.eventId)) {
      counts.linked++;
      console.log(`linked      ${line}`);
    } else {
      counts.alreadyTaken++;
    }
  }

  if (ambiguous.length) console.log(`\nAmbiguous (left alone):\n${ambiguous.join("\n")}`);
  console.log(
    `\n${apply ? "Linked" : "Would link"} ${counts.linked}; no fitting event ${counts.none} (they stay their own row, e.g. impromptu calls); `
    + `ambiguous ${counts.ambiguous}; skipped ${counts.skipped} (no start time)`
    + `${apply ? `; linked meanwhile by the app ${counts.alreadyTaken}` : ""}.`,
  );
  if (!apply) console.log("Dry run: nothing written. Add --apply to write the links.");
}

runScriptInOrganization(main)
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
