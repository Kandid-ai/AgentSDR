import { after, type NextRequest } from "next/server";
import { crmOperationErrorResponse } from "@/lib/crm/api";
import { requireCrmMutationContext } from "@/lib/crm/http";
import { publicAppUrl } from "@/lib/http/publicAppUrl";
import { connectionView } from "@/lib/meetings/connectionRules";
import {
  disconnectMemberConnection,
  fathomCredentialsOf,
  getMemberConnection,
  saveFathomConnection,
  updateFathomCredentials,
} from "@/lib/meetings/connections";
import { createFathomWebhook, deleteFathomWebhook, FathomApiError, listFathomMeetings } from "@/lib/meetings/fathom";
import { fathomWebhookUrl, isLocalOrigin } from "@/lib/meetings/fathomRules";
import { syncFathomConnection } from "@/lib/meetings/fathomSync";
import { normalizeMeetingEmail } from "@/lib/meetings/rules";
import type { FathomConnectResponse, FathomDisconnectResponse } from "@/lib/meetings/types";
import { runInOrganization } from "@/lib/tenancy/scope";

function fathomErrorResponse(error: FathomApiError): Response {
  const status = error.status === 401 || error.status === 403 ? 401 : error.status === 429 ? 429 : 502;
  const code = status === 401 ? "FATHOM_KEY_REJECTED" : status === 429 ? "FATHOM_RATE_LIMITED" : "FATHOM_UNAVAILABLE";
  const headers = error.retryAfterMs ? { "Retry-After": String(Math.ceil(error.retryAfterMs / 1000)) } : undefined;
  return Response.json({ error: error.message, code }, { status, headers });
}

/**
 * POST /api/integrations/fathom {apiKey} — "Connect my Fathom" for the
 * signed-in person in the current organization
 * (docs/crm/meetings-integrations-plan.md, "Fathom"). The key is verified
 * with one page of GET /meetings; the account is the recorder of a returned
 * meeting, else the person's own email. A webhook is registered for new
 * recordings (not on a localhost origin, which Fathom cannot reach), its id
 * and secret stored encrypted with the key, and the 180-day backfill starts
 * in the background. Replacing a key deletes the old key's webhook.
 */
export async function POST(request: NextRequest) {
  try {
    const ctx = await requireCrmMutationContext(request);
    const body = (await request.json().catch(() => null)) as { apiKey?: unknown } | null;
    const apiKey = typeof body?.apiKey === "string" ? body.apiKey.trim() : "";
    if (!apiKey) return Response.json({ error: "Paste your Fathom API key.", code: "VALIDATION_ERROR" }, { status: 400 });
    if (apiKey.length > 500 || /\s/.test(apiKey)) {
      return Response.json({ error: "That doesn't look like a Fathom API key.", code: "VALIDATION_ERROR" }, { status: 400 });
    }

    let accountEmail: string | null;
    try {
      const page = await listFathomMeetings(apiKey, { retry429: false });
      accountEmail = (page.items ?? []).map((meeting) => normalizeMeetingEmail(meeting.recorded_by?.email)).find(Boolean) ?? null;
    } catch (error) {
      if (error instanceof FathomApiError) return fathomErrorResponse(error);
      throw error;
    }
    accountEmail ??= normalizeMeetingEmail(ctx.userEmail);

    const organizationId = ctx.organizationId;
    return await runInOrganization(organizationId, async () => {
      const previous = await getMemberConnection(ctx.userId, "fathom");
      const previousCredentials = previous && previous.status !== "revoked" ? fathomCredentialsOf(previous) : null;
      const connection = await saveFathomConnection({ userId: ctx.userId, accountEmail, apiKey });

      // The old key's webhook would post every recording twice.
      if (previousCredentials?.webhookId) {
        await deleteFathomWebhook(previousCredentials.apiKey, previousCredentials.webhookId).catch((error) => {
          console.warn(`[fathom] connection ${connection.id}: old webhook not deleted: ${error instanceof Error ? error.message : String(error)}`);
        });
      }

      const origin = publicAppUrl();
      let webhook: FathomConnectResponse["webhook"] = "skipped_local";
      let note: string | null = null;
      let lastError: string | null = null;
      if (isLocalOrigin(origin)) {
        note = "Fathom connected. This copy runs on localhost, which Fathom can't reach, so new recordings arrive once deployed (or with Sync now). Your last 180 days are being imported.";
      } else {
        try {
          const created = await createFathomWebhook(apiKey, fathomWebhookUrl(origin!, connection.id));
          await updateFathomCredentials(connection.id, { apiKey, webhookId: created.id, webhookSecret: created.secret });
          webhook = "registered";
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          lastError = `Fathom's webhook couldn't be created (${reason}); new recordings arrive with the hourly sync instead.`;
          await updateFathomCredentials(connection.id, { apiKey, webhookId: null, webhookSecret: null }, lastError);
          note = `Fathom connected, but ${lastError.charAt(0).toLowerCase()}${lastError.slice(1)}`;
        }
      }

      after(() =>
        runInOrganization(organizationId, () => syncFathomConnection(connection.id, "backfill")).catch((error) => {
          console.warn(`[fathom] backfill of ${connection.id} failed: ${error instanceof Error ? error.message : String(error)}`);
        }),
      );

      const body: FathomConnectResponse = {
        ok: true,
        connection: connectionView({ ...connection, lastError }, { name: ctx.userName ?? null, email: ctx.userEmail }, ctx.userId),
        webhook,
        note,
      };
      return Response.json(body);
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}

/**
 * DELETE /api/integrations/fathom — the signed-in person disconnects their
 * own Fathom: its webhook is deleted (best effort) and the key wiped.
 * Recordings already imported stay on the leads.
 */
export async function DELETE(request: NextRequest) {
  try {
    const ctx = await requireCrmMutationContext(request);
    return await runInOrganization(ctx.organizationId, async () => {
      const body: FathomDisconnectResponse = { ok: true, disconnected: await disconnectMemberConnection(ctx.userId, "fathom") };
      return Response.json(body);
    });
  } catch (error) {
    return crmOperationErrorResponse(error);
  }
}
