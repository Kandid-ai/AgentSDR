import "server-only";

/**
 * Fathom's public API (https://api.fathom.ai/external/v1, `X-Api-Key`): the
 * few calls a connection makes — list meetings, read a transcript, create
 * and delete its webhook. Rate limits are 60 requests a minute, and as few as 5–30 for the
 * heavy ones (summaries, action items); a 429 is retried after its
 * Retry-After, a bounded number of times.
 */
import { FATHOM_API_BASE, retryAfterMs, type FathomMeetingsPage } from "./fathomRules";
import type { FathomTranscriptItem } from "./notesRules";

export class FathomApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryAfterMs: number | null = null,
  ) {
    super(message);
    this.name = "FathomApiError";
  }
}

const TIMEOUT_MS = 30_000;
const MAX_429_RETRIES = 3;
const DEFAULT_RETRY_MS = 20_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function messageFor(status: number, detail: string): string {
  if (status === 401 || status === 403) return "Fathom didn't accept that API key. Create a new one in Fathom → Settings → API Access and paste it again.";
  if (status === 429) return "Fathom is rate-limiting requests right now. Try again in a minute.";
  return `Fathom answered ${status}${detail ? `: ${detail.slice(0, 300)}` : ""}`;
}

async function fathomRequest<T>(
  apiKey: string,
  path: string,
  init: { method?: string; body?: unknown; query?: Record<string, string | string[] | boolean | undefined>; retry429?: boolean } = {},
): Promise<T> {
  const url = new URL(`${FATHOM_API_BASE}${path}`);
  for (const [key, value] of Object.entries(init.query ?? {})) {
    if (value === undefined) continue;
    if (Array.isArray(value)) for (const item of value) url.searchParams.append(key, item);
    else url.searchParams.set(key, String(value));
  }
  for (let attempt = 0; ; attempt++) {
    let response: Response;
    try {
      response = await fetch(url, {
        method: init.method ?? "GET",
        headers: { "X-Api-Key": apiKey, Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}) },
        body: init.body ? JSON.stringify(init.body) : undefined,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new FathomApiError(`Couldn't reach Fathom: ${error instanceof Error ? error.message : String(error)}`, 502);
    }
    if (response.status === 429) {
      const wait = retryAfterMs(response.headers.get("retry-after"), DEFAULT_RETRY_MS);
      if (init.retry429 !== false && attempt < MAX_429_RETRIES) {
        await sleep(wait);
        continue;
      }
      throw new FathomApiError(messageFor(429, ""), 429, wait);
    }
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new FathomApiError(messageFor(response.status, detail), response.status);
    }
    if (response.status === 204) return undefined as T;
    const text = await response.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }
}

export type ListFathomMeetingsInput = {
  createdAfter?: Date;
  createdBefore?: Date;
  cursor?: string | null;
  includeSummary?: boolean;
  includeActionItems?: boolean;
  /** Retry a 429 after Retry-After (default); false surfaces it at once (verifying a key). */
  retry429?: boolean;
};

/** One page of `GET /meetings`. */
export async function listFathomMeetings(apiKey: string, input: ListFathomMeetingsInput = {}): Promise<FathomMeetingsPage> {
  return fathomRequest<FathomMeetingsPage>(apiKey, "/meetings", {
    query: {
      created_after: input.createdAfter?.toISOString(),
      created_before: input.createdBefore?.toISOString(),
      cursor: input.cursor ?? undefined,
      include_summary: input.includeSummary ? true : undefined,
      include_action_items: input.includeActionItems ? true : undefined,
    },
    retry429: input.retry429,
  });
}

export type FathomWebhook = { id: string; secret: string; url: string | null };

/** `POST /webhooks`: new recordings (ours, shared with us, our team's) are posted to `destinationUrl`. */
export async function createFathomWebhook(apiKey: string, destinationUrl: string): Promise<FathomWebhook> {
  const body = await fathomRequest<{ id?: string | number; secret?: string; url?: string }>(apiKey, "/webhooks", {
    method: "POST",
    body: {
      destination_url: destinationUrl,
      triggered_for: ["my_recordings", "shared_external_recordings", "my_shared_with_team_recordings", "shared_team_recordings"],
      include_summary: true,
      include_action_items: true,
      include_transcript: false,
      include_crm_matches: false,
    },
  });
  if (body?.id === undefined || body.id === null || !body.secret) {
    throw new FathomApiError("Fathom created the webhook but did not return its id and secret", 502);
  }
  return { id: String(body.id), secret: body.secret, url: body.url ?? null };
}

/** `DELETE /webhooks/{id}`; a webhook already gone counts as deleted. */
export async function deleteFathomWebhook(apiKey: string, webhookId: string): Promise<void> {
  try {
    await fathomRequest<void>(apiKey, `/webhooks/${encodeURIComponent(webhookId)}`, { method: "DELETE" });
  } catch (error) {
    if (error instanceof FathomApiError && error.status === 404) return;
    throw error;
  }
}

/**
 * `GET /recordings/{id}/transcript` (synchronous: no destination_url). A
 * heavy request (as few as 30 a minute): the caller spaces them
 * (notes.ts). A 429 is retried after its Retry-After like every call here.
 */
export async function getFathomTranscript(apiKey: string, recordingId: string): Promise<FathomTranscriptItem[]> {
  const body = await fathomRequest<{ transcript?: FathomTranscriptItem[] | null }>(apiKey, `/recordings/${encodeURIComponent(recordingId)}/transcript`);
  return Array.isArray(body?.transcript) ? body.transcript : [];
}
