import { httpStatusOf, serializeError } from "@/lib/linkedin/serializeError";

/**
 * How a provider's refusal of a CRM send is read. Pure, so it is tested
 * without a database.
 *
 * The Unipile SDK throws `UnsuccessfulRequestError` with an EMPTY message and
 * the HTTP status and reason on `.body` ({ status, type, title, detail }).
 * Reading only `error.message` stored "" and, finding no status, treated
 * every Unipile refusal as delivery-uncertain (22 Nov 2026: a LinkedIn
 * follow-up Unipile refused sat as "Delivery needs confirmation" with no
 * reason).
 */

/** The HTTP status a provider error carries: Unipile's `.body.status`, axios' `.response.status`, or `.status` / `.code`. */
export function providerErrorStatus(error: unknown): number | null {
  if (!error || typeof error !== "object") return null;
  const value = error as { status?: unknown; code?: unknown };
  const status = Number(httpStatusOf(error) ?? value.status ?? value.code);
  return Number.isInteger(status) && status > 0 ? status : null;
}

/**
 * A 4xx means the provider refused the request, so nothing went out — except
 * a timeout, conflict, too-early or rate limit, which may have been submitted.
 * 5xx and network errors stay uncertain.
 */
export function providerStatusIsDefinite(error: unknown): boolean {
  const status = providerErrorStatus(error);
  return status !== null && status >= 400 && status < 500 && ![408, 409, 425, 429].includes(status);
}

/** What is stored on the attempt and draft: never empty, with the provider's status and reason. */
export function crmSendErrorMessage(error: unknown): string {
  // serializeError reads a provider's body or response; for a plain Error it
  // would fall back to the stack trace, which does not belong on the record.
  const fromProvider = error instanceof Error && ("body" in error || "response" in error);
  const message = fromProvider ? serializeError(error) : error instanceof Error ? error.message : String(error ?? "");
  return message.trim() || "The provider refused the message without a reason";
}
