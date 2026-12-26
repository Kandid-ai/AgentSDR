/**
 * Meetings, deals and referrals: what the CRM knows beyond conversations.
 *
 * - Three people's Google Calendars and two people's Fathom, connected
 *   (Settings → Meetings & calls), with credentials that open nothing.
 * - Meetings on the leads whose stage says there is one: upcoming intros and
 *   check-ins, finished demos with a recording and AI notes, a no-show, two
 *   finished ones still waiting for "What happened in the meeting?", and three
 *   nobody has linked to a lead yet, so every tab of Meetings has something.
 * - Deal fields (Settings → Deal fields) with values on leads that got that far.
 * - The rep who has the conversation owns the record.
 * - Two people a reply pointed to, waiting in Action required.
 *
 * Runs after crm.ts, which decides who is in which stage. Upcoming meetings
 * are at least 30 hours out: the demo's clock moves once a day
 * (src/lib/demo/clock.ts), so anything closer would be over before it does.
 * Links to Google, Fathom and Meet are left empty rather than dead.
 */

import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { appendCrmEvent } from "@/lib/crm/events";
import { createDealField } from "@/lib/crm/dealFields.server";
import type { MeetingAnswer } from "@/lib/crm/meetingAnswerRules";
import { withCrmTransaction } from "@/lib/crm/repository";
import { crmMeetings, crmRecords, crmReferrals, crmSettings } from "@/lib/crm/schema";
import { encryptCredentialText } from "@/lib/integrations/credential-crypto";
import { calendarEvents, callRecordings, memberConnections, type CallRecordingActionItem } from "@/lib/meetings/schema";
import type { MeetingNotes } from "@/lib/meetings/types";
import { inOrg } from "@/lib/tenancy/scope";
import { TEAM, type TeamKey } from "./content";
import { count, DAY, daysAgo, HOUR, MINUTE, type DemoContext } from "./context";

/** What a call covered; `{first}` and `{company}` are filled in per lead. */
type CallStory = Omit<MeetingNotes, "applied" | "suggestedStage" | "suggestedFields">;

const STORIES: CallStory[] = [
  {
    summary: "{first}'s team at {company} researches accounts by hand before every sequence and wants that time back. They liked the weekly ranked list and asked how it would sit beside their current sequencer.",
    needs: ["Cut account research from about 25 minutes per account", "Keep the sequencing tool the team already knows", "A shared view of who is working which account"],
    objections: ["Worried about adding another tool to the reps' day"],
    pricing: "Team plan for 12 seats, billed monthly to start.",
    promises: ["Send the Brightloop case study", "Set up a two-seat pilot workspace"],
    decisionMakers: ["{first}", "Their VP of Sales signs off above 10 seats"],
    sentiment: "positive",
    nextSteps: [
      { id: "s1", title: "Set up the two-seat pilot workspace", owner: "us", dueInDays: 1, why: "They want to start this week" },
      { id: "s2", title: "Send the Brightloop case study", owner: "us", dueInDays: 1, why: "Promised on the call" },
      { id: "s3", title: "Share the list of 200 target accounts", owner: "them", dueInDays: 3, why: "Needed to score the pilot" },
    ],
    suggestedAnswer: { answer: "undecided", why: "Interested, but wants a pilot before committing." },
  },
  {
    summary: "{company} is doubling its outbound team next quarter and needs new reps productive in weeks. {first} compared Northwind Signal with building it in-house and leans towards buying.",
    needs: ["Faster ramp for six new reps", "CRM sync both ways", "Reporting by segment"],
    objections: ["Security review takes about two weeks"],
    pricing: "Scale plan; asked for annual pricing.",
    promises: ["Send the SOC 2 report and the DPA", "Quote annual pricing for 20 seats"],
    decisionMakers: ["{first}", "Head of IT for the security review"],
    sentiment: "positive",
    nextSteps: [
      { id: "s1", title: "Send the SOC 2 report and DPA", owner: "us", dueInDays: 1, why: "Starts their security review" },
      { id: "s2", title: "Quote annual pricing for 20 seats", owner: "us", dueInDays: 2, why: "Asked for on the call" },
    ],
    suggestedAnswer: { answer: "undecided", why: "Waiting on the security review before deciding." },
  },
  {
    summary: "A check-in on the pilot. {first} said two reps book from the ranked list every day, and the only friction is duplicate accounts from an old import.",
    needs: ["Clean up duplicate accounts", "Roll out to the rest of the team"],
    objections: [],
    pricing: "Happy with the Team plan; wants one invoice for both regions.",
    promises: ["Merge the duplicate accounts", "Run a 20-minute training for the new reps"],
    decisionMakers: ["{first}"],
    sentiment: "positive",
    nextSteps: [
      { id: "s1", title: "Merge the duplicate accounts", owner: "us", dueInDays: 1, why: "The one thing slowing the reps down" },
      { id: "s2", title: "Book the training for the new reps", owner: "us", dueInDays: 4, why: "Rollout to the full team" },
    ],
    suggestedAnswer: { answer: "next_step", why: "The pilot is working and they are ready to roll out." },
  },
];

type Lead = {
  recordId: string;
  personId: string;
  pipelineId: string;
  stage: string;
  email: string;
  name: string;
  first: string;
  company: string;
  bookedByAgentAt: Date | null;
};

const BOOKING_REPS = ["alex", "priya", "jordan"] as const;
type BookingRep = (typeof BOOKING_REPS)[number];

/** `days` from now (negative = ago) at `hour`:00 UTC, moved off a weekend away from now. */
function slot(ctx: DemoContext, days: number, hour: number): Date {
  const d = new Date(ctx.now.getTime() + days * DAY);
  d.setUTCHours(hour, 0, 0, 0);
  const step = days >= 0 ? 1 : -1;
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() + step);
  if (days > 0) while (d.getTime() < ctx.now.getTime() + 30 * HOUR || d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() + 1);
  return d;
}

async function connectAccounts(ctx: DemoContext) {
  const connect = async (rep: TeamKey, provider: "google_calendar" | "fathom", credentials: object, syncState: object) => {
    const [row] = await db.insert(memberConnections).values({
      organizationId: ctx.organizationId,
      userId: ctx.users[rep].id,
      provider,
      accountEmail: repEmail(rep),
      credentials: encryptCredentialText(JSON.stringify(credentials)),
      connectedAt: daysAgo(ctx, 80),
      lastSyncedAt: new Date(ctx.now.getTime() - 4 * MINUTE),
      syncState,
      createdAt: daysAgo(ctx, 80),
      updatedAt: new Date(ctx.now.getTime() - 4 * MINUTE),
    }).returning({ id: memberConnections.id });
    return row.id;
  };
  const google = {} as Record<BookingRep, string>;
  for (const rep of BOOKING_REPS) {
    google[rep] = await connect(rep, "google_calendar", { refreshToken: "demo-refresh-token", scope: null }, { calendarId: "primary", syncToken: null, fullSyncAt: daysAgo(ctx, 80).toISOString() });
  }
  const fathom = {
    alex: await connect("alex", "fathom", { apiKey: "demo-fathom-key" }, { fathomBackfilledAt: daysAgo(ctx, 80).toISOString() }),
    jordan: await connect("jordan", "fathom", { apiKey: "demo-fathom-key" }, { fathomBackfilledAt: daysAgo(ctx, 80).toISOString() }),
  };
  count(ctx, "calendar and call-recorder connections", BOOKING_REPS.length + 2);
  return { google, fathom };
}

/** Alex signs in as demo@example.com but works from alex@. */
const repEmail = (rep: TeamKey) => (rep === "alex" ? "alex@northwind.example" : TEAM[rep].email);

async function leadsInStages(ctx: DemoContext, stages: string[]): Promise<Lead[]> {
  const rows = await db.execute<{
    record_id: string; person_id: string; pipeline_id: string; stage: string; email: string; full_name: string; first_name: string; company: string; ai_at: string | null;
  }>(sql`
    select r.id as record_id, r.person_id, r.pipeline_id, s.key as stage, p.email, p.full_name, p.first_name, c.name as company,
           (select max(cc.ai_meeting_at) from call_campaign_contacts cc join call_campaigns k on k.id = cc.campaign_id
             where k.organization_id = ${ctx.organizationId} and cc.person_id = r.person_id)::text as ai_at
      from crm_records r
      join crm_subcategories s on s.id = r.subcategory_id
      join people p on p.id = r.person_id
      join companies c on c.id = p.company_id
     where r.organization_id = ${ctx.organizationId} and r.workflow_state <> 'closed' and p.email is not null
       and s.key in (${sql.join(stages.map((stage) => sql`${stage}`), sql`, `)})
     order by r.created_at desc, p.email`);
  return [...rows].map((row) => ({
    recordId: row.record_id,
    personId: row.person_id,
    pipelineId: row.pipeline_id,
    stage: row.stage,
    email: row.email.toLowerCase(),
    name: row.full_name,
    first: row.first_name,
    company: row.company,
    bookedByAgentAt: row.ai_at ? new Date(row.ai_at) : null,
  }));
}

function fillStory(story: CallStory, first: string, company: string): MeetingNotes {
  const text = JSON.stringify(story).replaceAll("{first}", first).replaceAll("{company}", company);
  return { ...(JSON.parse(text) as CallStory), suggestedStage: null, suggestedFields: [], applied: { tasks: [], stage: false, fields: [] } };
}

function fathomSummary(notes: MeetingNotes): string {
  const list = (items: string[]) => items.map((item) => `- ${item}`).join("\n");
  return `## Meeting purpose\n\n${notes.summary}\n\n## What they need\n\n${list(notes.needs)}\n\n## Next steps\n\n${list(notes.nextSteps.map((step) => step.title))}`;
}

type Connections = Awaited<ReturnType<typeof connectAccounts>>;

async function addCalendarEvent(ctx: DemoContext, connections: Connections, input: {
  rep: BookingRep; title: string; startAt: Date; minutes: number; attendee: { email: string; name: string | null };
  personId: string | null; bookedAt: Date; reviewState?: "none" | "pending"; responseStatus?: string;
}): Promise<string> {
  const uid = randomUUID().replaceAll("-", "").slice(0, 26);
  const [row] = await db.insert(calendarEvents).values({
    organizationId: ctx.organizationId,
    connectionId: connections.google[input.rep],
    googleEventId: uid,
    icalUid: `${uid}@google.com`,
    title: input.title,
    startAt: input.startAt,
    endAt: new Date(input.startAt.getTime() + input.minutes * MINUTE),
    organizerEmail: repEmail(input.rep),
    attendees: [
      { email: repEmail(input.rep), name: TEAM[input.rep].name, responseStatus: "accepted", organizer: true, self: true, resource: false },
      { ...input.attendee, responseStatus: input.responseStatus ?? "accepted", organizer: false, self: false, resource: false },
    ],
    externalEmails: [input.attendee.email],
    googleUpdatedAt: input.bookedAt,
    personId: input.personId,
    reviewState: input.reviewState ?? "none",
    createdAt: input.bookedAt,
    updatedAt: input.bookedAt,
  }).returning({ id: calendarEvents.id });
  return row.id;
}

async function addMeeting(ctx: DemoContext, connections: Connections, lead: Lead, input: {
  rep: BookingRep; title: string; startAt: Date; minutes: number;
  /** Absent = upcoming, or finished and still waiting for an answer. */
  result?: { outcome: "showed" | "no_show"; answer: MeetingAnswer; notes: string };
  story?: CallStory;
}): Promise<void> {
  const endAt = new Date(input.startAt.getTime() + input.minutes * MINUTE);
  const bookedAt = new Date(Math.min(input.startAt.getTime() - 3 * DAY, ctx.now.getTime() - 20 * HOUR));
  const eventId = await addCalendarEvent(ctx, connections, {
    rep: input.rep, title: input.title, startAt: input.startAt, minutes: input.minutes,
    attendee: { email: lead.email, name: lead.name }, personId: lead.personId, bookedAt,
  });
  const answeredAt = new Date(endAt.getTime() + 25 * MINUTE);
  const [meeting] = await db.insert(crmMeetings).values({
    organizationId: ctx.organizationId,
    crmRecordId: lead.recordId,
    personId: lead.personId,
    provider: lead.bookedByAgentAt ? "calcom" : "google_calendar",
    providerBookingUid: lead.bookedByAgentAt ? `demo-${lead.recordId.slice(0, 8)}` : null,
    startAt: input.startAt,
    endAt,
    bookedAt,
    calendarEventId: lead.bookedByAgentAt ? null : eventId,
    ...(input.result
      ? { outcome: input.result.outcome, outcomeAt: answeredAt, outcomeBy: TEAM[input.rep].name, outcomeSource: "person" as const, answer: input.result.answer, answerNotes: input.result.notes }
      : {}),
    createdAt: bookedAt,
    updatedAt: input.result ? answeredAt : bookedAt,
  }).returning({ id: crmMeetings.id });
  await db.update(calendarEvents).set({ crmMeetingId: meeting.id }).where(and(inOrg(calendarEvents), eq(calendarEvents.id, eventId)));

  if (input.result) {
    const { answer, notes } = input.result;
    await withCrmTransaction((tx) => appendCrmEvent(tx, {
      personId: lead.personId,
      crmRecordId: lead.recordId,
      pipelineId: lead.pipelineId,
      eventType: "meeting.answered",
      actorType: "authenticated_operator",
      actorRef: TEAM[input.rep].name,
      toData: { answer },
      meta: { meetingId: meeting.id, meetingStartAt: input.startAt.toISOString(), notes },
      createdAt: answeredAt,
    }));
  }
  if (input.story) {
    await addRecording(ctx, connections, {
      rep: input.rep === "jordan" ? "jordan" : "alex", title: input.title, startAt: input.startAt, endAt,
      invitee: { email: lead.email, name: lead.name }, notes: fillStory(input.story, lead.first, lead.company),
      lead, meetingId: meeting.id, eventId,
    });
  }
  count(ctx, "meetings", 1);
}

async function addRecording(ctx: DemoContext, connections: Connections, input: {
  rep: "alex" | "jordan"; title: string; startAt: Date; endAt: Date; invitee: { email: string; name: string } | null;
  notes: MeetingNotes; lead: Lead | null; meetingId: string | null; eventId: string | null;
}): Promise<void> {
  const actionItems: CallRecordingActionItem[] = input.notes.nextSteps.map((step) => ({
    description: step.title,
    completed: false,
    assigneeEmail: step.owner === "us" ? repEmail(input.rep) : input.invitee?.email ?? null,
    assigneeName: step.owner === "us" ? TEAM[input.rep].name : input.invitee?.name ?? null,
    timestamp: null,
    playbackUrl: null,
  }));
  const done = new Date(input.endAt.getTime() + 6 * MINUTE);
  const [recording] = await db.insert(callRecordings).values({
    organizationId: ctx.organizationId,
    connectionId: connections.fathom[input.rep],
    providerRecordingId: `demo-${randomUUID()}`,
    title: input.title,
    scheduledStartAt: input.startAt,
    scheduledEndAt: input.endAt,
    recordingStartAt: new Date(input.startAt.getTime() + MINUTE),
    recordingEndAt: input.endAt,
    recordedByEmail: repEmail(input.rep),
    invitees: [
      { email: repEmail(input.rep), name: TEAM[input.rep].name, external: false },
      ...(input.invitee ? [{ ...input.invitee, external: true }] : []),
    ],
    externalEmails: input.invitee ? [input.invitee.email] : [],
    summaryMarkdown: fathomSummary(input.notes),
    actionItems,
    personId: input.lead?.personId ?? null,
    crmRecordId: input.lead?.recordId ?? null,
    crmMeetingId: input.meetingId,
    calendarEventId: input.eventId,
    processedAt: done,
    aiNotes: input.notes,
    aiNotesStatus: "ready",
    aiNotesAt: done,
    aiNotesModel: "anthropic/claude-haiku-4.5",
    aiNotesRecordId: input.lead?.recordId ?? null,
    createdAt: done,
    updatedAt: done,
  }).returning({ id: callRecordings.id });
  if (input.meetingId) {
    await db.update(crmMeetings).set({ recordingId: recording.id }).where(and(inOrg(crmMeetings), eq(crmMeetings.id, input.meetingId)));
  }
  if (input.lead) {
    const lead = input.lead;
    await withCrmTransaction((tx) => appendCrmEvent(tx, {
      personId: lead.personId,
      crmRecordId: lead.recordId,
      pipelineId: lead.pipelineId,
      eventType: "call.recorded",
      actorType: "integration",
      actorRef: "Fathom",
      toData: { recordingId: recording.id, title: input.title },
      createdAt: done,
    }));
  }
  count(ctx, "recorded calls with notes", 1);
}

async function seedMeetingLog(ctx: DemoContext): Promise<void> {
  const connections = await connectAccounts(ctx);
  const rep = (i: number) => BOOKING_REPS[i % BOOKING_REPS.length];
  const hours = [15, 16, 18, 19, 14];

  // Upcoming: whoever is at Meeting Booked, at the time the agent agreed when it booked it.
  const booked = await leadsInStages(ctx, ["meeting_booked"]);
  for (const [i, lead] of booked.entries()) {
    await addMeeting(ctx, connections, lead, {
      rep: rep(i), title: `Northwind × ${lead.company}: intro`, minutes: 30,
      startAt: lead.bookedByAgentAt && lead.bookedByAgentAt.getTime() > ctx.now.getTime() + 30 * HOUR ? lead.bookedByAgentAt : slot(ctx, 2 + i, hours[i % hours.length]),
    });
  }

  // Finished demos, answered.
  const done = await leadsInStages(ctx, ["meeting_done"]);
  for (const [i, lead] of done.entries()) {
    await addMeeting(ctx, connections, lead, {
      rep: rep(i), title: `Northwind demo for ${lead.company}`, minutes: 45, startAt: slot(ctx, -(4 + i * 3), hours[i % hours.length]),
      result: { outcome: "showed", answer: "undecided", notes: i % 2 ? "Good fit. Security review first, then pricing." : "Wants a two-seat pilot before deciding." },
      story: STORIES[i % 2],
    });
  }
  for (const [i, lead] of (await leadsInStages(ctx, ["meeting_no_show"])).entries()) {
    await addMeeting(ctx, connections, lead, {
      rep: rep(i + 1), title: `Northwind × ${lead.company}: intro`, minutes: 30, startAt: slot(ctx, -(5 + i), 17),
      result: { outcome: "no_show", answer: "no_show", notes: "Waited ten minutes, then sent a note to find a new time." },
    });
  }

  // Trials and customers: two check-ins nobody has answered yet, two ahead, the rest their demo from before.
  const active = await leadsInStages(ctx, ["trial_user", "customer"]);
  for (const [i, lead] of active.entries()) {
    if (i < 2) {
      await addMeeting(ctx, connections, lead, { rep: i ? "jordan" : "alex", title: `${lead.company} check-in`, minutes: 30, startAt: slot(ctx, -1 - i, hours[i]), story: STORIES[2] });
    } else if (i < 4) {
      await addMeeting(ctx, connections, lead, { rep: rep(i), title: `${lead.company} rollout planning`, minutes: 30, startAt: slot(ctx, 3 + i, hours[i]) });
    } else {
      await addMeeting(ctx, connections, lead, {
        rep: rep(i), title: `Northwind demo for ${lead.company}`, minutes: 45, startAt: slot(ctx, -(12 + i * 4), hours[i % hours.length]),
        result: { outcome: "showed", answer: "next_step", notes: "Agreed to start with the Team plan." },
        story: i % 2 ? STORIES[1] : undefined,
      });
    }
  }

  // Not linked: people the CRM does not know yet, and a call a lead joined by link.
  await addCalendarEvent(ctx, connections, {
    rep: "priya", title: "Intro: outbound tooling", startAt: slot(ctx, 3, 20), minutes: 30, attendee: { email: "dana.whitfield@fernhill.example", name: "Dana Whitfield" },
    personId: null, bookedAt: daysAgo(ctx, 1), reviewState: "pending",
  });
  await addCalendarEvent(ctx, connections, {
    rep: "alex", title: "RevOps Summit follow-up", startAt: slot(ctx, -3, 20), minutes: 30, attendee: { email: "omar@tidewater.example", name: "Omar Haddad" },
    personId: null, bookedAt: daysAgo(ctx, 8), reviewState: "pending",
  });
  const start = slot(ctx, -6, 20);
  await addRecording(ctx, connections, {
    rep: "jordan", title: "Quick product walkthrough", startAt: start, endAt: new Date(start.getTime() + 24 * MINUTE), invitee: null,
    notes: fillStory(STORIES[0], "The caller", "a logistics company"), lead: null, meetingId: null, eventId: null,
  });
  count(ctx, "meetings not linked to a lead", 3);
}

async function seedDeals(ctx: DemoContext): Promise<void> {
  const field = (name: string, type: string, config: object = {}) => createDealField({ name, type, config });
  const plan = await field("Plan", "select", { options: ["Starter", "Team", "Scale"] });
  const seats = await field("Seats", "number");
  const value = await field("Monthly value", "money", { currency: "USD" });
  const crm = await field("CRM they use", "select", { options: ["HubSpot", "Salesforce", "Pipedrive", "Other"] });
  const promised = await field("What we promised", "long_text");
  count(ctx, "deal fields", 5);

  const PLANS = [{ plan: "Team", price: 129, seats: [8, 12, 18] }, { plan: "Starter", price: 49, seats: [4, 6, 9] }, { plan: "Scale", price: 159, seats: [25, 40, 60] }];
  const PROMISES = ["Two-seat pilot, 14 days, no card.", "Annual pricing held until the end of the quarter.", "SOC 2 report and DPA before the security review."];
  const CRMS = ["HubSpot", "Salesforce", "HubSpot", "Pipedrive"];
  const leads = await leadsInStages(ctx, ["meeting_booked", "meeting_done", "trial_requested", "trial_user", "customer"]);
  for (const [i, lead] of leads.entries()) {
    const deal = PLANS[i % PLANS.length];
    const n = deal.seats[i % deal.seats.length];
    const custom = { [plan.key]: deal.plan, [seats.key]: n, [value.key]: n * deal.price, [crm.key]: CRMS[i % CRMS.length], ...(i % 2 ? {} : { [promised.key]: PROMISES[i % PROMISES.length] }) };
    await db.update(crmRecords).set({ custom }).where(and(inOrg(crmRecords), eq(crmRecords.id, lead.recordId)));
  }
  await db.update(crmSettings).set({ caseStudyUrl: "https://northwind.example/customers/brightloop" }).where(eq(crmSettings.pipelineId, ctx.pipelineId));
}

async function assignOwners(ctx: DemoContext): Promise<void> {
  for (const reply of ctx.replies) {
    await db.update(crmRecords).set({ ownerUserId: ctx.users[reply.rep].id }).where(and(inOrg(crmRecords), eq(crmRecords.id, reply.recordId)));
  }
  // Records that came from a call campaign have no reply: Jordan, the account executive, has them.
  await db.execute(sql`update crm_records set owner_user_id = ${ctx.users.jordan.id} where organization_id = ${ctx.organizationId} and owner_user_id is null`);
}

/** The people two "not me" replies name, as the reader would have found them. */
async function seedReferrals(ctx: DemoContext): Promise<void> {
  const rows = await db.execute<{ record_id: string; person_id: string; message_id: string; body: string; domain: string; company: string; sent_at: string }>(sql`
    select distinct on (r.id) r.id as record_id, r.person_id, m.id as message_id, m.body_text as body, c.domain, c.name as company, m.sent_at::text as sent_at
      from crm_records r
      join crm_subcategories s on s.id = r.subcategory_id and s.key = 'connected_to_different_poc'
      join people p on p.id = r.person_id
      join companies c on c.id = p.company_id
      join crm_conversations v on v.crm_record_id = r.id
      join crm_conversation_messages m on m.conversation_id = v.id and m.direction = 'inbound'
     where r.organization_id = ${ctx.organizationId} and r.workflow_state <> 'closed' and m.body_text ~ '(Marcus|Elena)'
     order by r.id, m.sent_at desc`);
  const newest = [...rows].sort((a, b) => Date.parse(b.sent_at) - Date.parse(a.sent_at)).slice(0, 2);
  for (const row of newest) {
    const marcus = row.body.includes("Marcus");
    const at = new Date(Date.parse(row.sent_at) + 3 * MINUTE);
    await db.insert(crmReferrals).values({
      organizationId: ctx.organizationId,
      crmRecordId: row.record_id,
      referrerPersonId: row.person_id,
      sourceMessageId: row.message_id,
      lastMessageId: row.message_id,
      name: marcus ? "Marcus Bell" : "Elena Ruiz",
      email: `${marcus ? "marcus.bell" : "elena.ruiz"}@${row.domain}`,
      role: marcus ? "Head of Sales Ops" : "Growth",
      companyName: row.company,
      context: marcus ? "Owns tooling decisions; copied in on the reply." : "Has been looking at outbound tooling.",
      source: "ai",
      createdAt: at,
      updatedAt: at,
    });
  }
  count(ctx, "referrals to review", newest.length);
}

export async function seedMeetings(ctx: DemoContext): Promise<void> {
  await assignOwners(ctx);
  await seedMeetingLog(ctx);
  await seedDeals(ctx);
  await seedReferrals(ctx);
}
