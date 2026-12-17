/**
 * Pure rules for the action tools in crmActions.ts: no database, no I/O, so
 * they are tested on plain objects (crmActionsRules.test.ts).
 */

export const REFERRAL_CHANNEL_KEYS = ["email", "whatsapp", "linkedin", "call"] as const;
export type ReferralChannelKey = (typeof REFERRAL_CHANNEL_KEYS)[number];

type Target = { id: string; name: string; status: string; suggested: boolean };
export type ReferralTargets = Record<ReferralChannelKey, Target[]>;

export type Resolved<T> = { ok: true; value: T } | { ok: false; error: string };

/**
 * One campaign per chosen channel: the id the caller named, else the channel's
 * single `suggested` ("Referral") campaign. Anything ambiguous is refused with
 * the options, so the model asks the person instead of guessing.
 */
export function resolveReferralCampaigns(
  channels: readonly ReferralChannelKey[],
  named: Partial<Record<ReferralChannelKey, string | undefined>>,
  targets: ReferralTargets,
): Resolved<Partial<Record<ReferralChannelKey, string>>> {
  if (channels.length === 0) return { ok: false, error: "Choose at least one channel." };
  const chosen: Partial<Record<ReferralChannelKey, string>> = {};
  for (const channel of channels) {
    const options = targets[channel] ?? [];
    const id = named[channel];
    if (id) {
      if (!options.some((option) => option.id === id)) {
        return { ok: false, error: `${id} is not a ${channel} campaign you can enroll a referral in. Options: ${describeOptions(options)}.` };
      }
      chosen[channel] = id;
      continue;
    }
    const suggested = options.filter((option) => option.suggested);
    if (suggested.length === 1) {
      chosen[channel] = suggested[0]!.id;
    } else {
      const why = suggested.length === 0 ? `no ${channel} campaign is marked as the referral one` : `more than one ${channel} campaign looks like the referral one`;
      return { ok: false, error: `Pick the ${channel} campaign with the person (${why}). Pass it in \`campaigns.${channel}\`. Options: ${describeOptions(options)}.` };
    }
  }
  return { ok: true, value: chosen };
}

function describeOptions(options: readonly Target[]): string {
  if (options.length === 0) return "none exist";
  return options.map((option) => `${option.name} (${option.id}, ${option.status}${option.suggested ? ", suggested" : ""})`).join("; ");
}

/** `owner` input of crm_set_owner: "me" (OAuth only), "none", or a user id. Returns the user id or null to unassign. */
export function resolveOwnerInput(owner: string, callerUserId: string | null): Resolved<string | null> {
  const value = owner.trim();
  if (value === "none" || value === "unassigned") return { ok: true, value: null };
  if (value === "me") {
    if (!callerUserId) return { ok: false, error: "`me` needs a signed-in person; this connection is an API key. Use crm_list_members for a user id." };
    return { ok: true, value: callerUserId };
  }
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(value) && !/^[0-9a-f-]{36}$/i.test(value)) {
    return { ok: false, error: "`owner` must be `me`, `none` or a member's user id from crm_list_members." };
  }
  return { ok: true, value };
}

/** Keeps only the fields the caller sent (null stays: it clears the field). */
export function definedFields<T extends Record<string, unknown>>(fields: T): Partial<T> {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as Partial<T>;
}
