import { and, asc, eq, inArray, isNull, lt } from "drizzle-orm";
import { db } from "@/lib/db";
import { connections, leads, messages } from "@/lib/linkedin/schema";
import type { LeadStatus, LinkedInAccount } from "@/lib/linkedin/schema";
import { findChatIdWithAttendee, listChatMessages } from "@/services/unipile.service";
import { recordLeadRetryFailure } from "@/lib/linkedin/inviteRetry.server";
import { serializeError } from "@/lib/linkedin/serializeError";
import { inOrg } from "@/lib/tenancy/scope";
import {
  UNCERTAIN_SEND_SETTLE_MS,
  UNCERTAIN_SEND_TYPES,
  findClaimedMessage,
  type ChatMessage,
  type UncertainSendType,
} from "@/lib/linkedin/uncertainSends";
import { FOLLOW_UP_STAGES } from "./sendFollowUps";

/** Claims settled per account per run; each costs one or two Unipile reads. */
const PER_RUN = 10;

export type UncertainSendDecision = {
  messageId: string;
  leadId: string;
  type: UncertainSendType;
  outcome: "sent" | "not_sent" | "unknown";
  detail: string;
};

type Advance = { fromStatus: LeadStatus; status: LeadStatus; sentAtField: "acceptMessageSentAt" | "followUp1SentAt" | "followUp2SentAt" | "followUp3SentAt" };

/** The lead's status before this send, and what a confirmed send moves it to. */
const advanceFor = (type: UncertainSendType): Advance => {
  if (type === "ACCEPTANCE") {
    return { fromStatus: "REQUEST_SENT", status: "ACCEPT_MESSAGE_SENT", sentAtField: "acceptMessageSentAt" };
  }
  const stage = FOLLOW_UP_STAGES.find((s) => s.messageType === type)!;
  return {
    fromStatus: stage.fromStatus,
    // A follow-up whose next message is missing is completed by the sender's
    // completeExhaustedLeads on its next run, as after any send.
    status: stage.nextMessageField === null ? "COMPLETED" : stage.toStatus,
    sentAtField: stage.sentAtField,
  };
};

/**
 * Settle this account's sends whose outcome is unknown (see uncertainSends.ts).
 *
 * - Our message is in the chat: record its provider id and move the lead on,
 *   exactly as a successful send would have.
 * - The chat exists without it, or there is no chat with the person at all:
 *   it was not delivered. The claim is removed, so the sender tries again; an
 *   acceptance also counts the failed attempt (a follow-up's was counted when
 *   it failed), so a send that keeps failing ends FAILED instead of looping.
 * - Unipile cannot be read: left for the next run.
 *
 * The senders skip a lead while its claim is open, so a stuck claim no longer
 * blocks the leads behind it. `dryRun` reads Unipile and reports, changing
 * nothing. Runs in the caller's organization scope.
 */
export const reconcileUncertainSends = async (
  account: Pick<LinkedInAccount, "id" | "linkedinId" | "username">,
  options: { dryRun?: boolean; limit?: number } = {},
): Promise<UncertainSendDecision[]> => {
  const claims = await db
    .select({
      messageId: messages.id,
      type: messages.type,
      text: messages.text,
      claimedAt: messages.createdAt,
      leadId: leads.id,
      leadStatus: leads.status,
      leadProviderId: leads.providerId,
      connectionId: connections.id,
      connectionProviderId: connections.providerId,
      chatId: connections.chatId,
    })
    .from(messages)
    .innerJoin(leads, and(eq(leads.id, messages.leadId), inOrg(leads)))
    .leftJoin(connections, and(eq(connections.id, messages.connectionId), inOrg(connections)))
    .where(and(
      inOrg(messages),
      eq(leads.linkedinAccountId, account.id),
      inArray(messages.type, [...UNCERTAIN_SEND_TYPES]),
      isNull(messages.linkedinMessageId),
      isNull(messages.duplicateOfMessageId),
      lt(messages.createdAt, new Date(Date.now() - UNCERTAIN_SEND_SETTLE_MS)),
    ))
    .orderBy(asc(messages.createdAt))
    .limit(options.limit ?? PER_RUN);

  const decisions: UncertainSendDecision[] = [];
  for (const claim of claims) {
    const type = claim.type as UncertainSendType;
    const decide = (outcome: UncertainSendDecision["outcome"], detail: string) => {
      decisions.push({ messageId: claim.messageId, leadId: claim.leadId, type, outcome, detail });
      console.log(`[reconcileUncertainSends] @${account.username} ${type} ${claim.messageId}: ${outcome} — ${detail}`);
    };

    let found: ReturnType<typeof findClaimedMessage> = null;
    let chatId = claim.chatId;
    try {
      const attendee = claim.connectionProviderId ?? claim.leadProviderId;
      if (!chatId && attendee) chatId = await findChatIdWithAttendee(attendee, account.linkedinId);
      if (chatId) found = findClaimedMessage((await listChatMessages(chatId)) as ChatMessage[], claim);
    } catch (err) {
      decide("unknown", `Unipile could not be read, retrying next run: ${serializeError(err)}`);
      continue;
    }

    const advance = advanceFor(type);
    if (found) {
      decide("sent", `found in chat ${chatId} as ${found.id}`);
      if (options.dryRun) continue;
      await db.transaction(async (tx) => {
        await tx.update(messages).set({ linkedinMessageId: found.id })
          .where(and(inOrg(messages), eq(messages.id, claim.messageId), isNull(messages.linkedinMessageId)));
        if (claim.connectionId && chatId && !claim.chatId) {
          await tx.update(connections).set({ chatId }).where(and(inOrg(connections), eq(connections.id, claim.connectionId)));
        }
        // Move the lead on only from the status this send left it in (or
        // FAILED, which the sender sets after repeated uncertain failures);
        // a lead that has since replied or been stopped keeps its status.
        await tx.update(leads).set({ status: advance.status, [advance.sentAtField]: found.sentAt, inviteRetryCount: 0 })
          .where(and(inOrg(leads), eq(leads.id, claim.leadId), inArray(leads.status, [advance.fromStatus, "FAILED"])));
      });
      continue;
    }

    decide("not_sent", chatId ? `not in chat ${chatId}` : "no chat with this person");
    if (options.dryRun) continue;
    await db.delete(messages)
      .where(and(inOrg(messages), eq(messages.id, claim.messageId), isNull(messages.linkedinMessageId)));
    if (type === "ACCEPTANCE" && claim.leadStatus === advance.fromStatus) {
      await recordLeadRetryFailure(claim.leadId, "sendFollowUps");
    }
  }
  return decisions;
};
