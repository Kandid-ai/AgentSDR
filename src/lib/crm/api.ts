import { isPlatformNotConnectedError } from "@/lib/platform/credentials";
import { crmConfigurationErrorResponse, CrmConfigurationValidationError } from "./categories";
import { InvalidCrmTransitionError, StaleCrmContextError } from "./stateMachine";

export function crmOperationErrorResponse(error: unknown): Response {
  if (error instanceof StaleCrmContextError) {
    return Response.json({ error: error.message, code: "STALE_CONTEXT" }, { status: 409 });
  }
  if (error instanceof InvalidCrmTransitionError) {
    return Response.json({ error: error.message, code: "INVALID_TRANSITION" }, { status: 409 });
  }
  if (error instanceof SyntaxError || error instanceof CrmConfigurationValidationError) {
    return Response.json({ error: error.message, code: "VALIDATION_ERROR" }, { status: 400 });
  }
  if (isPlatformNotConnectedError(error)) {
    return Response.json({ error: error.message, code: "PLATFORM_NOT_CONNECTED" }, { status: 409 });
  }
  return crmConfigurationErrorResponse(error);
}

export function requireInteger(value: unknown, label: string): number {
  if (!Number.isSafeInteger(value) || Number(value) < 0) {
    throw new CrmConfigurationValidationError(`${label} must be a non-negative integer`);
  }
  return Number(value);
}

/** A pure parser's result, or a 400 (VALIDATION_ERROR) with its message. */
export function requireParsed<T>(result: { ok: true; value: T } | { ok: false; error: string }): T {
  if (!result.ok) throw new CrmConfigurationValidationError(result.error);
  return result.value;
}

/** How a person's action is attributed on the record timeline (crm_events.actor_ref). */
export function routeActorRef(ctx: { userName?: string | null; userEmail: string }): string {
  return ctx.userName?.trim() || ctx.userEmail;
}
