/**
 * Why a record was closed: an outcome plus a reason. Client-safe (no imports
 * beyond types) — the close dialog, the API and the MCP tool share it.
 * docs/crm/multi-pipeline-plan.md, "Closing".
 */

export const CRM_CLOSE_OUTCOMES = ["lost", "churned", "discarded"] as const;
export type CrmCloseOutcome = (typeof CRM_CLOSE_OUTCOMES)[number];

export const CRM_CLOSE_OUTCOME_LABELS: Record<CrmCloseOutcome, string> = {
  lost: "Lost",
  churned: "Churned",
  discarded: "Not a lead",
};

/** Suggested reasons per outcome; the person may also type their own. */
export const CRM_CLOSE_REASONS: Record<CrmCloseOutcome, readonly string[]> = {
  lost: [
    "Not a fit",
    "No response",
    "Not now",
    "Chose another tool",
    "Price",
    "Didn't install",
    "Trial lapsed",
    "Uninstalled",
    // The lead pointed us to a colleague (a referral); the conversation goes on with them, on their own record.
    "Referred us to someone else",
  ],
  churned: ["Not using it", "Price", "Missing feature", "Switched tool", "Business closed"],
  discarded: ["Not a lead", "Duplicate", "Spam"],
};

export const CRM_CLOSE_REASON_MAX_LENGTH = 500;

export function isCrmCloseOutcome(value: unknown): value is CrmCloseOutcome {
  return typeof value === "string" && (CRM_CLOSE_OUTCOMES as readonly string[]).includes(value);
}

/** Validates a close request; returns the cleaned values or an error message. */
export function parseCrmClose(input: { outcome?: unknown; reason?: unknown }):
  | { ok: true; outcome: CrmCloseOutcome; reason: string }
  | { ok: false; error: string } {
  if (!isCrmCloseOutcome(input.outcome)) {
    return { ok: false, error: `outcome must be one of ${CRM_CLOSE_OUTCOMES.join(", ")}` };
  }
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (!reason) return { ok: false, error: "A reason is required" };
  if (reason.length > CRM_CLOSE_REASON_MAX_LENGTH) {
    return { ok: false, error: `reason must be at most ${CRM_CLOSE_REASON_MAX_LENGTH} characters` };
  }
  return { ok: true, outcome: input.outcome, reason };
}

/**
 * "Send and close": the optional `close` of a draft send. Absent means a plain
 * send (follow-ups start as usual); present, it must be a valid close.
 */
export function parseSendClose(value: unknown):
  | { ok: true; close: { outcome: CrmCloseOutcome; reason: string } | null }
  | { ok: false; error: string } {
  if (value === undefined || value === null) return { ok: true, close: null };
  if (typeof value !== "object" || Array.isArray(value)) return { ok: false, error: "close must be an object with outcome and reason" };
  const parsed = parseCrmClose(value as { outcome?: unknown; reason?: unknown });
  if (!parsed.ok) return { ok: false, error: `close: ${parsed.error}` };
  return { ok: true, close: { outcome: parsed.outcome, reason: parsed.reason } };
}
