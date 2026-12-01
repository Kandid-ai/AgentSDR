/**
 * A LinkedIn send whose outcome is unknown.
 *
 * The senders insert a Message row (the "claim") before calling Unipile, so a
 * message can never go out twice. When the call fails, the claim stays with
 * no provider id: the request may have reached LinkedIn before the failure.
 * `reconcileUncertainSends` settles each one by reading the chat: our message
 * is there (sent: record it and move the lead on) or it is not (not sent:
 * remove the claim so the normal sender tries again).
 *
 * This file is the pure half: which Unipile message, if any, is the claimed
 * one. Client-safe, no database.
 */

/** Sends worth checking: only those the senders claim before delivery. */
export const UNCERTAIN_SEND_TYPES = ["ACCEPTANCE", "FOLLOW_UP_1", "FOLLOW_UP_2", "FOLLOW_UP_3"] as const;
export type UncertainSendType = (typeof UNCERTAIN_SEND_TYPES)[number];

/**
 * A claim younger than this may still be in flight (a send takes seconds; a
 * run sleeps between sends), so it is left alone.
 */
export const UNCERTAIN_SEND_SETTLE_MS = 10 * 60 * 1000;

/** A message LinkedIn accepted is in the chat no earlier than this before its claim. */
const CLOCK_SKEW_MS = 5 * 60 * 1000;

/** Enough of a message to tell two of our templates apart, even if LinkedIn trims the tail. */
const PREFIX_CHARS = 80;

/** One message as Unipile lists a chat's messages (only the fields read here). */
export type ChatMessage = {
  id?: unknown;
  text?: unknown;
  is_sender?: unknown;
  timestamp?: unknown;
};

const normalizeText = (text: string): string => text.replace(/\s+/g, " ").trim();

/** Whether a chat message's text is the text we claimed (whitespace-insensitive). */
export const isSameText = (claimed: string, listed: string): boolean => {
  const a = normalizeText(claimed);
  const b = normalizeText(listed);
  if (!a || !b) return false;
  if (a === b) return true;
  const n = Math.min(PREFIX_CHARS, a.length, b.length);
  return n >= 20 && a.slice(0, n) === b.slice(0, n);
};

/**
 * The listed message that is our claimed send, or null when the chat has
 * none: sent by us, the same text, and not from before the claim.
 */
export const findClaimedMessage = (
  items: ChatMessage[],
  claim: { text: string; claimedAt: Date },
): { id: string; sentAt: Date } | null => {
  const earliest = claim.claimedAt.getTime() - CLOCK_SKEW_MS;
  for (const item of items) {
    if (item.is_sender !== 1 && item.is_sender !== true) continue;
    if (typeof item.id !== "string" || !item.id) continue;
    if (typeof item.text !== "string" || !isSameText(claim.text, item.text)) continue;
    const at = typeof item.timestamp === "string" ? new Date(item.timestamp) : null;
    if (at && !Number.isNaN(at.getTime()) && at.getTime() < earliest) continue;
    return { id: item.id, sentAt: at && !Number.isNaN(at.getTime()) ? at : claim.claimedAt };
  }
  return null;
};
