import "server-only";

import { z } from "zod";
import type { ServerContext } from "@modelcontextprotocol/server";
import { crmOperationErrorResponse } from "@/lib/crm/api";
import { CallApiError } from "@/lib/calls/sessions";
import { runInOrganization } from "@/lib/tenancy/scope";
import { API_SCOPES, type ApiScope } from "@/lib/publicApi/scopes";
import type { McpCaller } from "../caller";
import { errorResult, jsonResult } from "../format";

/**
 * What every MCP tool shares: the caller on the request, the scope check, the
 * organization scope, and failures turned into results the model can act on.
 */

/** A refusal raised by a tool itself; its message goes to the model as is. */
export class CrmToolError extends Error {}

export const uuid = (label: string) => z.string().uuid(`${label} must be a UUID`);

/** The caller the route put on this request (see src/app/api/mcp/route.ts). */
export function callerOf(ctx: ServerContext): McpCaller {
  const caller = ctx.http?.authInfo?.extra?.caller as McpCaller | undefined;
  if (!caller) throw new Error("MCP request reached a tool without an authenticated caller");
  return caller;
}

/**
 * Runs a tool body in the caller's organization and turns every failure into
 * an `isError` result the model can read and act on — never a protocol error.
 */
export async function run(ctx: ServerContext, scope: ApiScope, body: (caller: McpCaller) => Promise<Record<string, unknown>>) {
  const caller = callerOf(ctx);
  // Tools outside the caller's scopes are not even listed (registerCrmTools);
  // this is the backstop for a client calling one by name anyway.
  if (!caller.scopes.includes(scope)) {
    return errorResult(
      `This connection was not given permission to ${API_SCOPES[scope].label.toLowerCase()} (scope ${scope}). Reconnect AgentSDR and allow it, or use a key that has it.`,
    );
  }
  try {
    return jsonResult(await runInOrganization(caller.organizationId, () => body(caller)));
  } catch (error) {
    return errorResult(await describeError(error));
  }
}

export async function describeError(error: unknown): Promise<string> {
  if (error instanceof CrmToolError || error instanceof CallApiError) return error.message;
  if (error instanceof z.ZodError) return error.issues.map((issue) => issue.message).join("; ");
  const response = crmOperationErrorResponse(error);
  const payload = (await response.json().catch(() => ({}))) as { error?: string; code?: string };
  if (response.status >= 500) {
    console.error("[mcp] tool failed", error);
    return "AgentSDR hit an internal error doing this. Try once more; if it fails again, do it in the app.";
  }
  const message = payload.error ?? "The request was refused.";
  switch (payload.code) {
    case "STALE_CONTEXT":
      return `${message}. The record changed since you read it (a new reply, or someone else acted). Call crm_get_record again and retry with the new contextVersion.`;
    case "NOT_FOUND":
      return `${message}. Check the id — it must come from crm_list_records or crm_get_record in this organization.`;
    case "PLATFORM_NOT_CONNECTED":
      return `${message}. An admin has to connect it in AgentSDR Settings first.`;
    default:
      return message;
  }
}
