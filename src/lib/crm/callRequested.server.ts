import "server-only";

/**
 * Entering the Call requested stage (callRequested.ts has the rules), called
 * from the stage hook (stageHooks.ts) on every path that changes a stage —
 * the AI's reading of a reply, a person's move, Calling, an undo, a pipeline
 * move — inside the caller's transaction, after the stage's own tasks were
 * created:
 *
 *  1. Stop the AI: the record's active and paused sequence runs are cancelled
 *     (their unsent follow-ups and drafts with them) and no open draft keeps
 *     an automatic-send time. The stage has no sequence, so nothing restarts;
 *     a reply still gets the usual draft for a person to send.
 *  2. The number: the first phone number in their latest reply (else in the
 *     conversation's earlier replies), normalised with the organization's
 *     default phone country. Saved to people.phone only when it is empty;
 *     `person.phone_found` is written either way.
 *  3. The task: the stage's "Call them" task (a crm_stage_tasks definition,
 *     created by tasks.ts like any stage task) gets the number as a tel: link
 *     and their words as notes.
 *  4. The alert: unless a person made the move themselves, one email per
 *     record per 12 hours (`alert.call_requested`) to the record's owner,
 *     else the pipeline's default owner, else the organization's owners and
 *     admins. Sent after the transaction commits, from an in-process timer;
 *     a failure is logged (and `alert.call_requested.failed` written) and
 *     never touches the stage change.
 *
 * Steps 2–4 run in a savepoint: if they fail, the stage change and step 1
 * still stand.
 */
import { and, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { sendAuthEmail } from "@/lib/auth/email";
import { listOrgMembers } from "@/lib/auth/members";
import { organizationPhoneCountry } from "@/lib/calls/phone.server";
import { publicAppUrl } from "@/lib/http/publicAppUrl";
import { companies, people } from "@/lib/leads/schema";
import { currentOrganizationId, inOrg, runInOrganization } from "@/lib/tenancy/scope";
import {
  CALL_ALERT_EVENT,
  CALL_ALERT_FAILED_EVENT,
  CALL_ALERT_SENT_EVENT,
  PHONE_FOUND_EVENT,
  callAlertRecipients,
  callRequestedAlertEmail,
  callTaskNotes,
  isCallAlertDue,
  pickCallbackPhone,
  replyExcerpt,
} from "./callRequested";
import { appendCrmEvent, type CrmEventActor } from "./events";
import { lockCrmRecord } from "./records";
import { withCrmTransaction, type CrmTransaction } from "./repository";
import {
  crmConversationMessages,
  crmConversations,
  crmDrafts,
  crmEvents,
  crmPipelines,
  crmRecordTasks,
  crmRecords,
} from "./schema";
import { cancelRecordSequenceRunsInTransaction } from "./sequences";

/** Earlier messages of the conversation read for a number when the latest reply has none. */
const CONVERSATION_MESSAGES_READ = 40;

export async function onCallRequestedInTransaction(
  tx: CrmTransaction,
  input: { recordId: string; actorType?: CrmEventActor; actorRef?: string | null },
): Promise<void> {
  const record = await lockCrmRecord(tx, input.recordId);
  const now = new Date();

  // 1. The AI stops messaging them.
  await cancelRecordSequenceRunsInTransaction(tx, {
    recordId: record.id,
    reason: "call_requested",
    contextVersion: record.contextVersion,
  });
  await tx.update(crmDrafts).set({ autoSendAt: null, updatedAt: now }).where(and(
    eq(crmDrafts.crmRecordId, record.id),
    isNotNull(crmDrafts.autoSendAt),
    inArray(crmDrafts.status, ["generating", "awaiting_review"]),
  ));

  try {
    await tx.transaction((savepoint) => noteCallRequestInTransaction(savepoint, record, input, now));
  } catch (error) {
    console.error(`[crm/callRequested] record ${record.id}: phone, task notes or alert failed; the stage change stands:`, error);
  }
}

async function noteCallRequestInTransaction(
  tx: CrmTransaction,
  record: Awaited<ReturnType<typeof lockCrmRecord>>,
  input: { actorType?: CrmEventActor; actorRef?: string | null },
  now: Date,
): Promise<void> {
  // Their messages: the latest inbound one's conversation, newest first.
  const latest = record.latestInboundMessageId
    ? (await tx.select({ id: crmConversationMessages.id, conversationId: crmConversationMessages.conversationId, bodyText: crmConversationMessages.bodyText })
      .from(crmConversationMessages)
      .innerJoin(crmConversations, eq(crmConversations.id, crmConversationMessages.conversationId))
      .where(and(inOrg(crmConversations), eq(crmConversations.crmRecordId, record.id), eq(crmConversationMessages.id, record.latestInboundMessageId)))
      .limit(1))[0] ?? null
    : null;
  const conversation = latest
    ? await tx.select({ direction: crmConversationMessages.direction, bodyText: crmConversationMessages.bodyText, id: crmConversationMessages.id })
      .from(crmConversationMessages)
      .where(eq(crmConversationMessages.conversationId, latest.conversationId))
      .orderBy(desc(crmConversationMessages.sentAt), desc(crmConversationMessages.id))
      .limit(CONVERSATION_MESSAGES_READ)
    : [];
  // The latest reply first, whatever its timestamp says.
  const messages = latest
    ? [
      { direction: "inbound" as const, text: latest.bodyText },
      ...conversation.filter((message) => message.id !== latest.id).map((message) => ({ direction: message.direction, text: message.bodyText })),
    ]
    : [];
  const excerpt = latest ? replyExcerpt(latest.bodyText) || null : null;

  // 2. The number.
  const country = await organizationPhoneCountry();
  const found = pickCallbackPhone(messages, country);
  const [person] = await tx.select({ phone: people.phone }).from(people)
    .where(and(inOrg(people), eq(people.id, record.personId))).limit(1);
  const existingPhone = person?.phone ?? null;
  if (found) {
    const saved = !existingPhone;
    if (saved) {
      await tx.update(people).set({ phone: found.e164, updatedAt: now })
        .where(and(inOrg(people), eq(people.id, record.personId)));
    }
    await appendCrmEvent(tx, {
      personId: record.personId,
      crmRecordId: record.id,
      pipelineId: record.pipelineId,
      eventType: PHONE_FOUND_EVENT,
      actorType: "system",
      fromData: { phone: existingPhone },
      toData: { phone: found.e164 },
      meta: {
        saved,
        written: found.raw,
        messageId: latest?.id ?? null,
        ...(existingPhone && existingPhone !== found.e164 ? { kept: "the record already had a different phone; it was not overwritten" } : {}),
      },
      contextVersion: record.contextVersion,
    });
  }
  const phone = found?.e164 ?? existingPhone;

  // 3. The stage's call task(s), just created by the stage hook: number and words.
  if (record.subcategoryId) {
    await tx.update(crmRecordTasks).set({
      notes: callTaskNotes({ phone, excerpt, phoneSource: found ? "reply" : "record" }),
      updatedAt: now,
    }).where(and(
      inOrg(crmRecordTasks),
      eq(crmRecordTasks.crmRecordId, record.id),
      eq(crmRecordTasks.status, "open"),
      eq(crmRecordTasks.subcategoryId, record.subcategoryId),
      isNotNull(crmRecordTasks.stageTaskId),
      isNull(crmRecordTasks.notes),
    ));
  }

  // 4. The alert. A person who moved the record there is already on it.
  if (input.actorType === "authenticated_operator") return;
  const [last] = await tx.select({ createdAt: crmEvents.createdAt }).from(crmEvents)
    .where(and(inOrg(crmEvents), eq(crmEvents.crmRecordId, record.id), eq(crmEvents.eventType, CALL_ALERT_EVENT)))
    .orderBy(desc(crmEvents.createdAt)).limit(1);
  if (!isCallAlertDue(last?.createdAt ?? null, now)) return;
  const enabled = callAlertsEnabled();
  const event = await appendCrmEvent(tx, {
    personId: record.personId,
    crmRecordId: record.id,
    pipelineId: record.pipelineId,
    eventType: CALL_ALERT_EVENT,
    actorType: "system",
    actorRef: input.actorRef ?? null,
    toData: { phone, messageId: latest?.id ?? null },
    meta: { excerpt, delivery: enabled ? "scheduled" : "disabled" },
    contextVersion: record.contextVersion,
  });
  if (enabled) scheduleCallRequestedAlert(currentOrganizationId(), event.id);
}

// --- delivery -----------------------------------------------------------------------

/**
 * Production only by default: the dev server shares the production database
 * (CLAUDE.md), so a local run must not email the team. CRM_CALL_ALERTS=off
 * stops alerts anywhere; =on sends them outside production too.
 */
function callAlertsEnabled(): boolean {
  const flag = process.env.CRM_CALL_ALERTS?.trim().toLowerCase();
  if (flag === "off") return false;
  if (flag === "on") return true;
  return process.env.NODE_ENV === "production";
}

/**
 * The event is written inside the stage change's transaction, which may not
 * have committed when the timer first fires: until it is visible the timer
 * tries again, and gives up (a rolled-back change) after the last delay.
 */
const DELIVERY_DELAYS_MS = [1_000, 4_000, 15_000, 45_000];

function scheduleCallRequestedAlert(organizationId: string, eventId: string, attempt = 0): void {
  const delay = DELIVERY_DELAYS_MS[attempt];
  if (delay === undefined) {
    console.warn(`[crm/callRequested] alert event ${eventId} never became visible; its stage change was rolled back`);
    return;
  }
  const timer = setTimeout(() => {
    void runInOrganization(organizationId, () => deliverCallRequestedAlert(organizationId, eventId, attempt))
      .catch((error) => console.error(`[crm/callRequested] alert ${eventId} failed:`, error));
  }, delay);
  timer.unref?.();
}

async function deliverCallRequestedAlert(organizationId: string, eventId: string, attempt: number): Promise<void> {
  const [event] = await db.select().from(crmEvents)
    .where(and(inOrg(crmEvents), eq(crmEvents.id, eventId))).limit(1);
  if (!event) {
    scheduleCallRequestedAlert(organizationId, eventId, attempt + 1);
    return;
  }
  if (!event.crmRecordId) return;
  const [row] = await db.select({
    recordId: crmRecords.id,
    ownerUserId: crmRecords.ownerUserId,
    pipelineDefaultOwnerUserId: crmPipelines.defaultOwnerUserId,
    fullName: people.fullName,
    firstName: people.firstName,
    lastName: people.lastName,
    email: people.email,
    companyName: companies.name,
  })
    .from(crmRecords)
    .innerJoin(people, eq(people.id, crmRecords.personId))
    .innerJoin(crmPipelines, eq(crmPipelines.id, crmRecords.pipelineId))
    .leftJoin(companies, eq(companies.id, people.companyId))
    .where(and(inOrg(crmRecords), eq(crmRecords.id, event.crmRecordId)))
    .limit(1);
  if (!row) return;

  const members = await listOrgMembers();
  const recipients = callAlertRecipients({
    recordOwnerUserId: row.ownerUserId,
    pipelineDefaultOwnerUserId: row.pipelineDefaultOwnerUserId,
    members,
  });
  const personName = row.fullName?.trim()
    || [row.firstName, row.lastName].filter(Boolean).join(" ").trim()
    || row.email
    || "A lead";
  const base = publicAppUrl() ?? "";
  const recordUrl = `${base}/crm/records/${row.recordId}`;
  const toData = event.toData ?? {};
  const meta = event.meta ?? {};
  const phone = typeof toData.phone === "string" ? toData.phone : null;
  const excerpt = typeof meta.excerpt === "string" ? meta.excerpt : null;

  const sent: string[] = [];
  const failures: string[] = [];
  for (const to of recipients.emails) {
    try {
      await sendAuthEmail(callRequestedAlertEmail({ to, personName, companyName: row.companyName ?? null, excerpt, phone, recordUrl }));
      sent.push(to);
    } catch (error) {
      failures.push(`${to}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (!recipients.emails.length) failures.push("no organization member to alert (no owner, pipeline owner, or owner/admin with an email)");
  if (failures.length) console.error(`[crm/callRequested] alert ${eventId} for record ${row.recordId}:`, failures);

  await withCrmTransaction(async (tx) => {
    const [current] = await tx.select({ personId: crmRecords.personId, pipelineId: crmRecords.pipelineId, contextVersion: crmRecords.contextVersion })
      .from(crmRecords).where(and(inOrg(crmRecords), eq(crmRecords.id, row.recordId))).limit(1);
    if (!current) return;
    await appendCrmEvent(tx, {
      personId: current.personId,
      crmRecordId: row.recordId,
      pipelineId: current.pipelineId,
      eventType: sent.length ? CALL_ALERT_SENT_EVENT : CALL_ALERT_FAILED_EVENT,
      actorType: "system",
      toData: { alertEventId: eventId, recipients: sent, reason: recipients.reason },
      meta: failures.length ? { errors: failures } : null,
      contextVersion: current.contextVersion,
    });
  }).catch((error) => console.error(`[crm/callRequested] could not record alert ${eventId}'s delivery:`, error));
}
