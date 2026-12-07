import "server-only";

import { and, asc, desc, eq, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { companies, people } from "@/lib/leads/schema";
import { personCompanyName } from "@/lib/leads/companyName";
import { CrmConfigurationValidationError } from "@/lib/crm/categories";
import { appendCrmEvent } from "@/lib/crm/events";
import { CrmConflictError, CrmNotFoundError, type CrmExecutor, type CrmTransaction } from "@/lib/crm/repository";
import { crmRecords } from "@/lib/crm/schema";
import {
  WHATSAPP_GROUP_EVENTS,
  type GroupStationOption,
  type RecordWhatsappGroupResponse,
  type WhatsappGroupMutationResponse,
  type WhatsappGroupView,
} from "@/lib/crm/whatsappGroupContract";
import { currentOrganizationId, inOrg, runInOrganization } from "@/lib/tenancy/scope";
import { isUuid } from "@/lib/whatsapp/stationParse";
import {
  createJobMembers,
  defaultGroupName,
  groupJobOutcomeForResult,
  groupJobOutcomeWhenStale,
  groupStatusAfterCreate,
  ourNumberOnTheirSide,
  parseAddMembersRequest,
  parseCreateGroupRequest,
  parseSkipRequest,
  settleMembers,
  unpromotedNote,
  type GroupJobOutcome,
  type Parsed,
} from "./groups";
import { organizationPhoneCountry } from "./phone.server";
import { callingStations, crmWhatsappGroupMembers, crmWhatsappGroups, stationGroupJobs, type CrmWhatsappGroup, type StationGroupJob } from "./schema";
import { CallApiError } from "./sessions";
import { stationHasNoClaimedJob } from "./stations";
import {
  GROUP_CLAIM_STALE_MS,
  GROUP_QUEUED_EXPIRES_MS,
  groupInviteLink,
  type WorkerGroupClaimRequest,
  type WorkerGroupJob,
  type WorkerGroupResultRequest,
} from "./stationContract";

/**
 * Customer WhatsApp groups, the database half (docs/crm/whatsapp-groups-plan.md;
 * the pure rules are in groups.ts).
 *
 * The CRM side (record routes, in the organization's scope): read a record's
 * group, create it from a customer number (purpose 'customer'), say the lead
 * gets none, add people. Each queues a station_group_jobs row.
 *
 * The worker side (platform-wide, like station messages): the call worker
 * claims a job on a customer number it holds open — under the same station
 * conditions as a message (lease, active, own account, no open call, nothing
 * else claimed) — runs it in WhatsApp Web and reports. A claimed job is never
 * re-run: one whose worker went quiet fails as uncertain, and so does its
 * group (it may exist). Each job settles in its organization.
 */

type StationRow = typeof callingStations.$inferSelect;
type Actor = { userId: string | null; actorRef: string };

function validation(message: string): CrmConfigurationValidationError {
  return new CrmConfigurationValidationError(message);
}

function required<T>(result: Parsed<T>): T {
  if (!result.ok) throw validation(result.error);
  return result.value;
}

function isUniqueViolation(error: unknown): boolean {
  const e = error as { code?: string; cause?: { code?: string } } | null;
  return (e?.code ?? e?.cause?.code) === "23505";
}

// --- reads -------------------------------------------------------------------------

async function requireRecord(recordId: string, executor: CrmExecutor = db) {
  if (!isUuid(recordId)) throw new CrmNotFoundError("CRM record", recordId);
  const [record] = await executor
    .select({ id: crmRecords.id, personId: crmRecords.personId, pipelineId: crmRecords.pipelineId, contextVersion: crmRecords.contextVersion })
    .from(crmRecords)
    .where(and(inOrg(crmRecords), eq(crmRecords.id, recordId)))
    .limit(1);
  if (!record) throw new CrmNotFoundError("CRM record", recordId);
  return record;
}

async function recordPerson(personId: string) {
  const [row] = await db
    .select({ person: people, companyName: companies.name })
    .from(people)
    .leftJoin(companies, and(eq(companies.id, people.companyId), inOrg(companies)))
    .where(and(inOrg(people), eq(people.id, personId)))
    .limit(1);
  if (!row) return { name: null, phone: null, company: null };
  const { person } = row;
  const name = person.fullName?.trim() || [person.firstName, person.lastName].filter(Boolean).join(" ").trim() || null;
  return { name, phone: person.phone ?? null, company: personCompanyName(person.raw, row.companyName) };
}

/** The organization's customer numbers, active first. */
async function customerStations(): Promise<GroupStationOption[]> {
  const rows = await db
    .select()
    .from(callingStations)
    .where(and(inOrg(callingStations), eq(callingStations.purpose, "customer")))
    .orderBy(sql`(${callingStations.status} = 'active') desc`, asc(callingStations.name));
  return rows.map((row) => ({ id: row.id, name: row.name, phone: row.phone, status: row.status, groupAdmins: row.groupAdmins ?? [] }));
}

/** The live group (or the "no group"), else the latest failed one. */
async function currentGroup(recordId: string, executor: CrmExecutor = db): Promise<CrmWhatsappGroup | null> {
  const [row] = await executor
    .select()
    .from(crmWhatsappGroups)
    .where(and(inOrg(crmWhatsappGroups), eq(crmWhatsappGroups.crmRecordId, recordId)))
    .orderBy(sql`(${crmWhatsappGroups.status} = 'failed') asc`, desc(crmWhatsappGroups.createdAt))
    .limit(1);
  return row ?? null;
}

async function groupView(group: CrmWhatsappGroup): Promise<WhatsappGroupView> {
  const [members, station, pending] = await Promise.all([
    db
      .select()
      .from(crmWhatsappGroupMembers)
      .where(and(inOrg(crmWhatsappGroupMembers), eq(crmWhatsappGroupMembers.groupId, group.id)))
      .orderBy(sql`(${crmWhatsappGroupMembers.side} = 'ours') desc`, asc(crmWhatsappGroupMembers.createdAt)),
    group.stationId
      ? db
          .select({ name: callingStations.name })
          .from(callingStations)
          .where(and(inOrg(callingStations), eq(callingStations.id, group.stationId)))
          .limit(1)
      : Promise.resolve([]),
    db
      .select({ id: stationGroupJobs.id })
      .from(stationGroupJobs)
      .where(and(inOrg(stationGroupJobs), eq(stationGroupJobs.groupId, group.id), inArray(stationGroupJobs.status, ["queued", "claimed"])))
      .limit(1),
  ]);
  return {
    id: group.id,
    name: group.name,
    status: group.status,
    error: group.error,
    stationId: group.stationId,
    stationName: station[0]?.name ?? null,
    inviteLink: groupInviteLink(group.inviteCode),
    pending: pending.length > 0,
    members: members.map((member) => ({
      id: member.id,
      phone: member.phone,
      name: member.name,
      personId: member.personId,
      side: member.side,
      admin: member.admin,
      status: member.status,
    })),
    createdAt: group.createdAt.toISOString(),
  };
}

/** GET /api/crm/records/:id/whatsapp-group. */
export async function loadRecordWhatsappGroup(recordId: string): Promise<RecordWhatsappGroupResponse> {
  const record = await requireRecord(recordId);
  const [person, stations, group] = await Promise.all([recordPerson(record.personId), customerStations(), currentGroup(record.id)]);
  return {
    group: group ? await groupView(group) : null,
    stations,
    defaults: { name: defaultGroupName(person.company, person.name), leadPhone: person.phone, leadName: person.name },
  };
}

// --- writes from the CRM ---------------------------------------------------------------

/** A customer number of this organization that is active and logged in as itself; a 400 otherwise. */
async function requireCustomerStation(stationId: string): Promise<StationRow> {
  const [station] = await db
    .select()
    .from(callingStations)
    .where(and(inOrg(callingStations), eq(callingStations.id, stationId)))
    .limit(1);
  if (!station) throw validation("That customer number was not found");
  if (station.purpose !== "customer") throw validation(`${station.name} is an outreach number — groups are created from a customer number`);
  if (station.status !== "active") throw validation(`${station.name} isn't active (${station.status.replace("_", " ")})`);
  if (station.linkedPhone && station.linkedPhone !== station.phone) {
    throw validation(`${station.name}'s WhatsApp Web is logged in as ${station.linkedPhone}, not ${station.phone}`);
  }
  return station;
}

function ourNumbers(station: StationRow): string[] {
  return [station.phone, station.linkedPhone, ...(station.groupAdmins ?? []).map((admin) => admin.phone)].filter((phone): phone is string => !!phone);
}

/** The first Person of this organization with that number, to link a member to. */
async function personByPhone(phone: string, executor: CrmExecutor): Promise<string | null> {
  const [row] = await executor
    .select({ id: people.id })
    .from(people)
    .where(and(inOrg(people), eq(people.phone, phone)))
    .orderBy(asc(people.createdAt), asc(people.id))
    .limit(1);
  return row?.id ?? null;
}

/**
 * Before a new group: a queued, creating or active one is a conflict. A "no
 * group" decision or an uncertain create is retired (marked failed) instead —
 * the card offers "Create anyway" and "Try again" on those, and pressing it is
 * the person saying so (for uncertain: they checked WhatsApp and it is not there).
 */
async function retireReplaceableGroup(tx: CrmTransaction, recordId: string): Promise<void> {
  const [live] = await tx
    .select({ id: crmWhatsappGroups.id, status: crmWhatsappGroups.status })
    .from(crmWhatsappGroups)
    .where(and(inOrg(crmWhatsappGroups), eq(crmWhatsappGroups.crmRecordId, recordId), ne(crmWhatsappGroups.status, "failed")))
    .limit(1);
  if (!live) return;
  if (live.status === "skipped" || live.status === "uncertain") {
    await tx
      .update(crmWhatsappGroups)
      .set({
        status: "failed",
        error: live.status === "skipped" ? "Replaced: a group was created after all" : "Replaced: tried again after checking WhatsApp",
        updatedAt: new Date(),
      })
      .where(and(inOrg(crmWhatsappGroups), eq(crmWhatsappGroups.id, live.id)));
    return;
  }
  throw new CrmConflictError("This lead already has a WhatsApp group");
}

/** POST /api/crm/records/:id/whatsapp-group. */
export async function createRecordWhatsappGroup(recordId: string, body: unknown, actor: Actor): Promise<WhatsappGroupMutationResponse> {
  const record = await requireRecord(recordId);
  const input = required(parseCreateGroupRequest(body, await organizationPhoneCountry()));
  const station = await requireCustomerStation(input.stationId);
  const theirs = [input.leadPhone, ...input.others.map((other) => other.phone)];
  const clash = ourNumberOnTheirSide(theirs, ourNumbers(station));
  if (clash) throw validation(`${clash} is one of our own numbers — our side is added as admins on its own`);
  const admins = station.groupAdmins ?? [];
  const job = createJobMembers(admins, theirs);

  let group: CrmWhatsappGroup;
  try {
    group = await db.transaction(async (tx) => {
      await retireReplaceableGroup(tx, record.id);
      const organizationId = currentOrganizationId();
      const [created] = await tx
        .insert(crmWhatsappGroups)
        .values({ organizationId, crmRecordId: record.id, stationId: station.id, name: input.name, status: "queued", createdByUserId: actor.userId })
        .returning();
      if (!created) throw new Error("crm_whatsapp_groups insert returned no row");
      const theirRows = [
        { phone: input.leadPhone, name: null as string | null, personId: record.personId as string | null },
        ...(await Promise.all(input.others.map(async (other) => ({ phone: other.phone, name: other.name, personId: await personByPhone(other.phone, tx) })))),
      ];
      await tx.insert(crmWhatsappGroupMembers).values([
        ...admins.map((admin) => ({ organizationId, groupId: created.id, phone: admin.phone, name: admin.name, side: "ours" as const, admin: true })),
        ...theirRows.map((row) => ({ organizationId, groupId: created.id, phone: row.phone, name: row.name, personId: row.personId, side: "theirs" as const })),
      ]);
      await tx.insert(stationGroupJobs).values({
        organizationId,
        stationId: station.id,
        groupId: created.id,
        kind: "create",
        payload: { title: input.name, members: job.members, admins: job.admins },
      });
      // The number given for the lead becomes their phone when they had none (never overwriting another).
      await tx
        .update(people)
        .set({ phone: input.leadPhone })
        .where(and(inOrg(people), eq(people.id, record.personId), isNull(people.phone)));
      await appendCrmEvent(tx, {
        personId: record.personId,
        crmRecordId: record.id,
        pipelineId: record.pipelineId,
        eventType: WHATSAPP_GROUP_EVENTS.requested,
        actorType: "human",
        actorRef: actor.actorRef,
        toData: { groupId: created.id, name: created.name, stationId: station.id, members: theirs },
      });
      return created;
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new CrmConflictError("This lead already has a WhatsApp group");
    throw error;
  }
  return { group: await groupView(group) };
}

/** POST /api/crm/records/:id/whatsapp-group/skip — this lead gets no group. */
export async function skipRecordWhatsappGroup(recordId: string, body: unknown, actor: Actor): Promise<WhatsappGroupMutationResponse> {
  const record = await requireRecord(recordId);
  const { reason } = required(parseSkipRequest(body));
  const person = await recordPerson(record.personId);
  let group: CrmWhatsappGroup;
  try {
    group = await db.transaction(async (tx) => {
      await retireReplaceableGroup(tx, record.id);
      const [created] = await tx
        .insert(crmWhatsappGroups)
        .values({
          organizationId: currentOrganizationId(),
          crmRecordId: record.id,
          stationId: null,
          name: defaultGroupName(person.company, person.name),
          status: "skipped",
          error: reason,
          createdByUserId: actor.userId,
        })
        .returning();
      if (!created) throw new Error("crm_whatsapp_groups insert returned no row");
      await appendCrmEvent(tx, {
        personId: record.personId,
        crmRecordId: record.id,
        pipelineId: record.pipelineId,
        eventType: WHATSAPP_GROUP_EVENTS.skipped,
        actorType: "human",
        actorRef: actor.actorRef,
        toData: { groupId: created.id, name: created.name, reason },
      });
      return created;
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new CrmConflictError("This lead already has a WhatsApp group");
    throw error;
  }
  return { group: await groupView(group) };
}

/**
 * POST /api/crm/records/:id/whatsapp-group/members — add people to the active
 * group: new numbers become pending members (one who could not be added
 * before is tried again) and an `add` job goes to the customer number. The
 * timeline event (members_added) is written when the worker reports.
 */
export async function addWhatsappGroupMembers(recordId: string, body: unknown): Promise<WhatsappGroupMutationResponse> {
  const record = await requireRecord(recordId);
  const members = required(parseAddMembersRequest(body, await organizationPhoneCountry()));
  const group = await currentGroup(record.id);
  if (!group || group.status !== "active" || !group.providerChatId) throw new CrmConflictError("This lead has no active WhatsApp group to add people to");
  if (!group.stationId) throw new CrmConflictError("The group's customer number was removed");
  const station = await requireCustomerStation(group.stationId);
  const clash = ourNumberOnTheirSide(members.map((member) => member.phone), ourNumbers(station));
  if (clash) throw validation(`${clash} is one of our own numbers`);

  await db.transaction(async (tx) => {
    const organizationId = currentOrganizationId();
    const existing = await tx
      .select()
      .from(crmWhatsappGroupMembers)
      .where(and(inOrg(crmWhatsappGroupMembers), eq(crmWhatsappGroupMembers.groupId, group.id)));
    const byPhone = new Map(existing.map((member) => [member.phone, member]));
    const toAdd: string[] = [];
    for (const member of members) {
      const known = byPhone.get(member.phone);
      if (known && (known.status === "added" || known.status === "pending")) continue;
      toAdd.push(member.phone);
      if (known) {
        await tx
          .update(crmWhatsappGroupMembers)
          .set({ status: "pending", code: null, name: known.name ?? member.name, updatedAt: new Date() })
          .where(and(inOrg(crmWhatsappGroupMembers), eq(crmWhatsappGroupMembers.id, known.id)));
      } else {
        await tx.insert(crmWhatsappGroupMembers).values({
          organizationId,
          groupId: group.id,
          phone: member.phone,
          name: member.name,
          personId: await personByPhone(member.phone, tx),
          side: "theirs",
        });
      }
    }
    if (toAdd.length === 0) throw new CrmConflictError("Everyone listed is already in the group (or being added)");
    await tx.insert(stationGroupJobs).values({ organizationId, stationId: station.id, groupId: group.id, kind: "add", payload: { members: toAdd } });
    await tx.update(crmWhatsappGroups).set({ updatedAt: new Date() }).where(and(inOrg(crmWhatsappGroups), eq(crmWhatsappGroups.id, group.id)));
  });
  const [fresh] = await db.select().from(crmWhatsappGroups).where(and(inOrg(crmWhatsappGroups), eq(crmWhatsappGroups.id, group.id))).limit(1);
  return { group: await groupView(fresh ?? group) };
}

// --- the worker's side -------------------------------------------------------------------

let lastSweepAt = 0;
const SWEEP_EVERY_MS = 30_000;

/** No claimed cloud call on the station is still open (the same rule as the call and message claims). */
const stationHasNoOpenCall = sql`NOT EXISTS (
  SELECT 1 FROM call_sessions busy
   WHERE busy.station_id = ${callingStations.id}
     AND busy.mode = 'agent_cloud'
     AND busy.claimed_at IS NOT NULL
     AND busy.status IN ('pending', 'in_progress'))`;

/**
 * The next group job for a worker: on a customer number it holds open, that
 * is active, logged in as itself, not being relinked, free of any open call
 * and of any other claimed job. Platform-wide; each job runs in its
 * station's organization. POST /api/call-worker/groups/claim.
 */
export async function claimStationGroupJob(input: WorkerGroupClaimRequest): Promise<WorkerGroupJob | null> {
  if (Date.now() - lastSweepAt > SWEEP_EVERY_MS) {
    lastSweepAt = Date.now();
    await expireStaleGroupJobs().catch((error) => console.error("[station groups] sweep failed", error));
  }
  if (input.stations.length === 0) return null;
  const candidates = await db
    .select({ stationId: stationGroupJobs.stationId, organizationId: stationGroupJobs.organizationId })
    .from(stationGroupJobs)
    .innerJoin(callingStations, eq(callingStations.id, stationGroupJobs.stationId))
    .where(and(
      inArray(stationGroupJobs.stationId, input.stations),
      eq(stationGroupJobs.status, "queued"),
      eq(callingStations.leaseHolder, input.workerId),
    ))
    .groupBy(stationGroupJobs.stationId, stationGroupJobs.organizationId)
    .orderBy(sql`min(${stationGroupJobs.createdAt}) asc`)
    .limit(10);
  for (const candidate of candidates) {
    const job = await runInOrganization(candidate.organizationId, () => claimOnStation(candidate.stationId, input.workerId));
    if (job) return job;
  }
  return null;
}

async function claimOnStation(stationId: string, workerId: string): Promise<WorkerGroupJob | null> {
  const claimed = await db.transaction(async (tx) => {
    // The station row's lock is the one the call and message claims take.
    const [station] = await tx
      .select({ id: callingStations.id })
      .from(callingStations)
      .where(and(
        inOrg(callingStations),
        eq(callingStations.id, stationId),
        eq(callingStations.purpose, "customer"),
        eq(callingStations.status, "active"),
        or(isNull(callingStations.linkedPhone), eq(callingStations.linkedPhone, callingStations.phone)),
        isNull(callingStations.linkRequestedAt),
        eq(callingStations.leaseHolder, workerId),
        sql`${callingStations.leaseUntil} > now()`,
        stationHasNoOpenCall,
        stationHasNoClaimedJob(callingStations.id),
      ))
      .for("update", { skipLocked: true });
    if (!station) return null;

    const [row] = await tx
      .select({ job: stationGroupJobs, group: crmWhatsappGroups })
      .from(stationGroupJobs)
      .innerJoin(crmWhatsappGroups, eq(crmWhatsappGroups.id, stationGroupJobs.groupId))
      .where(and(inOrg(stationGroupJobs), eq(stationGroupJobs.stationId, stationId), eq(stationGroupJobs.status, "queued")))
      .orderBy(asc(stationGroupJobs.createdAt))
      .limit(1)
      .for("update", { of: [stationGroupJobs], skipLocked: true });
    if (!row) return null;
    const { job, group } = row;
    // An add needs the group to exist; a create must not run twice for one group.
    const unrunnable =
      job.kind === "add"
        ? !group.providerChatId || group.status !== "active"
          ? "The group is not active in WhatsApp"
          : null
        : group.status !== "queued"
          ? `The group is ${group.status}, not waiting to be created`
          : null;
    if (unrunnable) return { kind: "unrunnable" as const, job, error: unrunnable };
    const now = new Date();
    await tx
      .update(stationGroupJobs)
      .set({ status: "claimed", claimedBy: workerId, claimedAt: now })
      .where(eq(stationGroupJobs.id, job.id));
    if (job.kind === "create") {
      await tx.update(crmWhatsappGroups).set({ status: "creating", updatedAt: now }).where(eq(crmWhatsappGroups.id, group.id));
    }
    return { kind: "claimed" as const, job, groupJid: group.providerChatId };
  });
  if (!claimed) return null;
  if (claimed.kind === "unrunnable") {
    await settleGroupJob(claimed.job, { action: "fail", error: claimed.error, uncertain: false, groupJid: null }, null);
    return null;
  }
  const { job } = claimed;
  if (job.kind === "create") {
    return {
      id: job.id,
      stationId: job.stationId,
      kind: "create",
      title: job.payload.title ?? "",
      members: job.payload.members,
      admins: job.payload.admins ?? [],
    };
  }
  return { id: job.id, stationId: job.stationId, kind: "add", groupJid: claimed.groupJid ?? "", members: job.payload.members };
}

/** POST /api/call-worker/groups/:id/result. Unscoped lookup; settles in the job's organization. */
export async function reportStationGroupResult(jobId: string, result: WorkerGroupResultRequest): Promise<void> {
  if (!isUuid(jobId)) throw new CallApiError(404, "Group job not found");
  const [job] = await db.select().from(stationGroupJobs).where(eq(stationGroupJobs.id, jobId)).limit(1);
  if (!job) throw new CallApiError(404, "Group job not found");
  await runInOrganization(job.organizationId, () => settleGroupJob(job, groupJobOutcomeForResult(job, result), result.ok ? result : null));
}

/**
 * Claimed group jobs whose worker went quiet fail as uncertain (their group
 * too: it may exist); queued ones nobody claimed in GROUP_QUEUED_EXPIRES_MS
 * fail (no worker has the number open). Platform-wide; run from the group
 * and message claims.
 */
export async function expireStaleGroupJobs(): Promise<number> {
  const now = Date.now();
  const stale = await db
    .select()
    .from(stationGroupJobs)
    .where(or(
      and(eq(stationGroupJobs.status, "claimed"), lt(stationGroupJobs.claimedAt, new Date(now - GROUP_CLAIM_STALE_MS))),
      and(eq(stationGroupJobs.status, "queued"), lt(stationGroupJobs.createdAt, new Date(now - GROUP_QUEUED_EXPIRES_MS))),
    ))
    .limit(200);
  for (const job of stale) {
    await runInOrganization(job.organizationId, () => settleGroupJob(job, groupJobOutcomeWhenStale(job), null)).catch((error) => {
      console.error(`[station groups] could not settle stale job ${job.id}`, error);
    });
  }
  return stale.length;
}

type GroupDone = Extract<WorkerGroupResultRequest, { ok: true }>;

/** Applies an outcome to a job, its group and its members, with the timeline event. Runs in the job's organization. */
async function settleGroupJob(job: StationGroupJob, outcome: GroupJobOutcome, done: GroupDone | null): Promise<void> {
  if (outcome.action === "ignore") return;
  await db.transaction(async (tx) => {
    const now = new Date();
    if (outcome.action === "requeue") {
      const [requeued] = await tx
        .update(stationGroupJobs)
        .set({ status: "queued", claimedBy: null, claimedAt: null, attempts: sql`${stationGroupJobs.attempts} + 1`, error: outcome.error })
        .where(and(inOrg(stationGroupJobs), eq(stationGroupJobs.id, job.id), eq(stationGroupJobs.status, "claimed")))
        .returning({ id: stationGroupJobs.id });
      if (requeued && job.kind === "create") {
        await tx
          .update(crmWhatsappGroups)
          .set({ status: "queued", updatedAt: now })
          .where(and(inOrg(crmWhatsappGroups), eq(crmWhatsappGroups.id, job.groupId), eq(crmWhatsappGroups.status, "creating")));
      }
      return;
    }

    const [group] = await tx
      .select()
      .from(crmWhatsappGroups)
      .where(and(inOrg(crmWhatsappGroups), eq(crmWhatsappGroups.id, job.groupId)))
      .limit(1)
      .for("update");
    if (!group) return;
    const [record] = await tx
      .select({ id: crmRecords.id, personId: crmRecords.personId, pipelineId: crmRecords.pipelineId })
      .from(crmRecords)
      .where(and(inOrg(crmRecords), eq(crmRecords.id, group.crmRecordId)))
      .limit(1);

    if (outcome.action === "fail") {
      const [failed] = await tx
        .update(stationGroupJobs)
        .set({ status: "failed", error: outcome.error, doneAt: now })
        .where(and(inOrg(stationGroupJobs), eq(stationGroupJobs.id, job.id), inArray(stationGroupJobs.status, ["queued", "claimed"])))
        .returning({ id: stationGroupJobs.id });
      if (!failed) return;
      const groupJid = outcome.groupJid && (await providerChatIdIsFree(tx, outcome.groupJid, group.id)) ? outcome.groupJid : null;
      if (job.kind === "create") {
        await tx
          .update(crmWhatsappGroups)
          .set({
            status: groupStatusAfterCreate(outcome) ?? group.status,
            error: outcome.error,
            ...(groupJid && !group.providerChatId ? { providerChatId: groupJid } : {}),
            updatedAt: now,
          })
          .where(and(inOrg(crmWhatsappGroups), eq(crmWhatsappGroups.id, group.id)));
      } else {
        await tx
          .update(crmWhatsappGroups)
          .set({ error: outcome.uncertain ? `${outcome.error} — they may have been added: check WhatsApp` : outcome.error, updatedAt: now })
          .where(and(inOrg(crmWhatsappGroups), eq(crmWhatsappGroups.id, group.id)));
      }
      // The people the job was for were not added. After an uncertain failure
      // they stay pending: they may be in the group (a late report settles them).
      if (!outcome.uncertain && job.payload.members.length) {
        await tx
          .update(crmWhatsappGroupMembers)
          .set({ status: "failed", updatedAt: now })
          .where(and(
            inOrg(crmWhatsappGroupMembers),
            eq(crmWhatsappGroupMembers.groupId, group.id),
            eq(crmWhatsappGroupMembers.status, "pending"),
            inArray(crmWhatsappGroupMembers.phone, job.payload.members),
          ));
      }
      if (record) {
        await appendCrmEvent(tx, {
          personId: record.personId,
          crmRecordId: record.id,
          pipelineId: record.pipelineId,
          eventType: WHATSAPP_GROUP_EVENTS.failed,
          actorType: "system",
          toData: { groupId: group.id, name: group.name, error: outcome.error, uncertain: outcome.uncertain, kind: job.kind },
        });
      }
      return;
    }

    // done
    const [marked] = await tx
      .update(stationGroupJobs)
      .set({ status: "done", error: null, doneAt: now })
      .where(and(
        inOrg(stationGroupJobs),
        eq(stationGroupJobs.id, job.id),
        or(eq(stationGroupJobs.status, "claimed"), eq(stationGroupJobs.status, "failed")),
      ))
      .returning({ id: stationGroupJobs.id });
    if (!marked || !done) return;

    const settled = settleMembers(job.payload.members, done.members);
    for (const member of settled.members) {
      await tx
        .update(crmWhatsappGroupMembers)
        .set({ status: member.status, code: member.code, updatedAt: now })
        .where(and(inOrg(crmWhatsappGroupMembers), eq(crmWhatsappGroupMembers.groupId, group.id), eq(crmWhatsappGroupMembers.phone, member.phone)));
    }
    const ours = new Set(
      (
        await tx
          .select({ phone: crmWhatsappGroupMembers.phone })
          .from(crmWhatsappGroupMembers)
          .where(and(inOrg(crmWhatsappGroupMembers), eq(crmWhatsappGroupMembers.groupId, group.id), eq(crmWhatsappGroupMembers.side, "ours")))
      ).map((row) => row.phone),
    );
    const theirs = (phones: string[]) => phones.filter((phone) => !ours.has(phone));
    const summary = { added: theirs(settled.added), inviteNeeded: theirs(settled.inviteNeeded), notOnWhatsapp: theirs(settled.notOnWhatsapp) };

    if (job.kind === "create") {
      const groupJid = (await providerChatIdIsFree(tx, done.groupJid, group.id)) ? done.groupJid : null;
      await tx
        .update(crmWhatsappGroups)
        .set({
          status: "active",
          providerChatId: groupJid ?? group.providerChatId,
          inviteCode: done.inviteCode ?? group.inviteCode,
          error: groupJid ? unpromotedNote(job.payload.admins ?? [], done.promoted) : `WhatsApp's group id ${done.groupJid} is already another group's`,
          updatedAt: now,
        })
        .where(and(inOrg(crmWhatsappGroups), eq(crmWhatsappGroups.id, group.id)));
    } else {
      await tx
        .update(crmWhatsappGroups)
        .set({ inviteCode: done.inviteCode ?? group.inviteCode, updatedAt: now })
        .where(and(inOrg(crmWhatsappGroups), eq(crmWhatsappGroups.id, group.id)));
    }
    if (record) {
      await appendCrmEvent(tx, {
        personId: record.personId,
        crmRecordId: record.id,
        pipelineId: record.pipelineId,
        eventType: job.kind === "create" ? WHATSAPP_GROUP_EVENTS.created : WHATSAPP_GROUP_EVENTS.membersAdded,
        actorType: "system",
        toData: { groupId: group.id, name: group.name, ...summary },
      });
    }
  });
}

/** WhatsApp's group id is unique across organizations (a provider identity): checked before it is stored. */
async function providerChatIdIsFree(tx: CrmTransaction, groupJid: string, groupId: string): Promise<boolean> {
  // Deliberately unscoped: the unique index is global.
  const [other] = await tx
    .select({ id: crmWhatsappGroups.id })
    .from(crmWhatsappGroups)
    .where(and(eq(crmWhatsappGroups.providerChatId, groupJid), ne(crmWhatsappGroups.id, groupId)))
    .limit(1);
  return !other;
}
