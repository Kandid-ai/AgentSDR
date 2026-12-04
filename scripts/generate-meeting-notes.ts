/**
 * Writes AI notes (docs/crm/meetings-log-plan.md) for an organization's
 * existing Fathom recordings — those with someone outside the team whose
 * notes are not ready yet (never written, failed, skipped or left pending).
 * New recordings get theirs by themselves (src/lib/meetings/notes.ts).
 *
 *   bun run --conditions=react-server scripts/generate-meeting-notes.ts --org <id>                 # dry run: what it would do
 *   bun run --conditions=react-server scripts/generate-meeting-notes.ts --org <id> --apply         # write them
 *   … --limit 20                                                                                    # at most 20 recordings (oldest first)
 *
 * Sequential, one recording at a time: Fathom's transcript is read once per
 * recording, spaced to its 30-a-minute heavy-request limit (notes.ts), and
 * one model call follows through the organization's OpenRouter connection
 * (its default model), with a pause between calls. Resumable: a recording
 * whose notes are ready is skipped, so re-running continues where it
 * stopped. Bun loads .env.local itself (DATABASE_URL,
 * INTEGRATION_CREDENTIALS_KEY): this reads and writes the database it names.
 */
import { runScriptInOrganization } from "./lib/organization";

const apply = process.argv.includes("--apply");
const orgFlag = process.argv.indexOf("--org");
const organizationId = orgFlag >= 0 ? process.argv[orgFlag + 1] : undefined;
if (!organizationId || organizationId.startsWith("--")) {
  console.error("Usage: scripts/generate-meeting-notes.ts --org <organization id> [--limit n] [--apply]");
  process.exit(1);
}
process.env.ORGANIZATION_ID = organizationId;
const limitFlag = process.argv.indexOf("--limit");
const limit = limitFlag >= 0 ? Number(process.argv[limitFlag + 1]) : 10_000;
if (!Number.isInteger(limit) || limit < 1) {
  console.error("--limit needs a positive whole number");
  process.exit(1);
}

/** Between model calls, so a long backfill does not crowd the organization's OpenRouter rate. */
const PAUSE_BETWEEN_CALLS_MS = 1_000;
const TRANSCRIPT_SPACING_MS = 2_100;

async function main(): Promise<void> {
  const { recordingsNeedingNotes, generateRecordingNotes } = await import("../src/lib/meetings/notes");
  const recordings = await recordingsNeedingNotes(limit);
  const transcripts = recordings.filter((recording) => !recording.transcriptFetched).length;
  const withLead = recordings.filter((recording) => recording.crmRecordId || recording.personId).length;
  console.log(`${recordings.length} recording(s) without ready notes${limit < 10_000 ? ` (limit ${limit})` : ""}: ${withLead} with a lead, ${recordings.length - withLead} without.`);
  console.log(`Estimate: up to ${recordings.length} model call(s) and ${transcripts} Fathom transcript request(s) (≥ ${Math.ceil((transcripts * TRANSCRIPT_SPACING_MS) / 60_000)} min of spacing).`);

  if (!apply) {
    for (const recording of recordings) {
      const at = recording.recordingStartAt ?? recording.scheduledStartAt;
      console.log(`  ${recording.id}  ${at?.toISOString().slice(0, 16) ?? "—"}  ${recording.aiNotesStatus ?? "never"}  ${recording.historical ? "history" : "live"}  ${recording.title ?? "(untitled)"}`);
    }
    console.log("\nDry run: nothing written. Add --apply to write the notes.");
    return;
  }

  const counts = { ready: 0, failed: 0, skipped: 0, pending: 0 };
  for (const [index, recording] of recordings.entries()) {
    const status = await generateRecordingNotes(recording.id);
    counts[status] += 1;
    console.log(`[${index + 1}/${recordings.length}] ${recording.id} ${status}  ${recording.title ?? "(untitled)"}`);
    if (index < recordings.length - 1) await new Promise((resolve) => setTimeout(resolve, PAUSE_BETWEEN_CALLS_MS));
  }
  console.log(`\nDone: ${counts.ready} ready, ${counts.skipped} skipped (nothing to read), ${counts.failed} failed (re-run to retry).`);
}

runScriptInOrganization(main)
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
