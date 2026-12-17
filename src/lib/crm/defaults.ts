import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { currentOrganizationId, inOrg } from "@/lib/tenancy/scope";
import { slugifySubcategoryKey } from "./categories";
import {
  CALL_REQUESTED_DESCRIPTION,
  CALL_REQUESTED_GUIDANCE,
  CALL_REQUESTED_STAGE_KEY,
  CALL_TASK_DUE_MINUTES,
  CALL_TASK_TITLE,
  MEETING_REQUESTED_GUIDANCE,
} from "./callRequested";
import { seedFollowUpTemplateInTransaction } from "./followUpTemplate";
import { CANT_HELP_GUIDANCE, CONNECTED_TO_DIFFERENT_POC_GUIDANCE, WILL_SHARE_CONTACT_GUIDANCE } from "./wrongPersonStages";
import { NO_REPLY_NEXT_STEP_DAYS } from "./actionGroups";
import { crmPipelines, crmSettings, crmStageTasks, crmSubcategories, type CrmCategoryKey } from "./schema";

/**
 * The CRM an organization starts with: one default pipeline, its settings row
 * the reply taxonomy, its stage tasks (DEFAULT_STAGE_TASKS) and the follow-up
 * template (src/lib/crm/followUpTemplate.ts: a sequence per stage plus a
 * long-term loop; the organization edits them freely).
 *
 * Created lazily, on the first thing that needs "the default pipeline", so
 * nothing depends on a sign-up hook having run. Idempotent and race-safe: the
 * per-organization unique index crm_pipelines_org_one_default_uq arbitrates,
 * and the pipeline, settings and taxonomy commit together, so a caller that
 * loses the race sees the finished set. Subcategories are seeded only by the
 * call that creates the pipeline, so ones an operator later deletes stay gone.
 */
export const DEFAULT_PIPELINE_NAME = "Default";

export type DefaultSubcategory = {
  categoryKey: CrmCategoryKey;
  /** Defaults to slugifySubcategoryKey(name); set when two stages share a name ("Other"). */
  key?: string;
  name: string;
  description: string;
  classificationGuidance: string;
  sortOrder: number;
  stageRank: number | null;
  /** A person confirms the AI's reading before it applies (crm_subcategories.review_required). */
  reviewRequired?: boolean;
};

/** Stages handled automatically (out-of-office resumes outreach; Do Not Contact is never contacted): no reminder rule. */
export const AUTOMATIC_STAGE_KEYS: readonly string[] = ["out_of_office", "do_not_contact"];
/** Stages whose leads are closed once nothing is left to do. */
const CLOSE_WHEN_QUIET_STAGE_KEYS: readonly string[] = ["left_company", "not_a_fit"];

/** A default stage's "After N days": none for the stages handled automatically. */
export function defaultQuietAfterDays(entry: Pick<DefaultSubcategory, "key" | "name">): number | null {
  return AUTOMATIC_STAGE_KEYS.includes(defaultSubcategoryKey(entry)) ? null : NO_REPLY_NEXT_STEP_DAYS;
}

/** A default stage's "Then": close for Left Company and Not a Fit, else bring back (the template sets "loop" where its sequence continues into the Long-term loop). */
export function defaultWhenQuiet(entry: Pick<DefaultSubcategory, "key" | "name">): "bring_back" | "close" {
  return CLOSE_WHEN_QUIET_STAGE_KEYS.includes(defaultSubcategoryKey(entry)) ? "close" : "bring_back";
}

/**
 * Stage tasks a new organization's stages start with (crm_stage_tasks), by
 * stage key: entering Call Requested creates "Call them", due 15 minutes later
 * (callRequested.ts). The organization edits or removes them in Settings.
 */
export const DEFAULT_STAGE_TASKS: Readonly<Record<string, ReadonlyArray<{ title: string; dueAfterMinutes: number }>>> = {
  [CALL_REQUESTED_STAGE_KEY]: [{ title: CALL_TASK_TITLE, dueAfterMinutes: CALL_TASK_DUE_MINUTES }],
};

/** A default stage's key: its own, else slugified from its name. */
export function defaultSubcategoryKey(entry: Pick<DefaultSubcategory, "key" | "name">): string {
  return entry.key ?? slugifySubcategoryKey(entry.name);
}

export const DEFAULT_SUBCATEGORIES: readonly DefaultSubcategory[] = [
  {
    categoryKey: "not_interested",
    name: "Do Not Contact",
    description: "The person explicitly asked not to be contacted again or requested removal from outreach.",
    classificationGuidance: "Use only for an explicit unsubscribe, stop-contact, removal, or do-not-contact request. This must suppress outreach; no reply sequence is assigned and no message of any kind is sent.",
    sortOrder: 10,
    stageRank: null,
  },
  {
    categoryKey: "not_interested",
    name: "Not Required Right Now",
    description: "The person does not need the offering at present but may be open to a future conversation.",
    classificationGuidance: "Use when the person says the offering is not needed now, timing is not right, priorities are elsewhere, or asks to reconnect later without rejecting future contact.",
    sortOrder: 20,
    stageRank: null,
  },
  {
    categoryKey: "not_interested",
    name: "Already Using a Tool — Not Required",
    description: "The person already uses another tool or process and does not currently see a need to change.",
    classificationGuidance: "Use when the person says an existing vendor, product, agency, or internal process already covers the need and our tool is therefore not required.",
    sortOrder: 30,
    stageRank: null,
  },
  {
    categoryKey: "interested",
    name: "Information Requested",
    description: "The person asked for product, pricing, feature, implementation, or company information.",
    classificationGuidance: "Use when the primary request is for more information or answers, and the person has not specifically requested a case study, meeting, demo, or trial.",
    sortOrder: 10,
    stageRank: 1,
  },
  {
    categoryKey: "interested",
    name: "Case Study",
    description: "The person asked for a case study, customer example, proof point, or relevant results.",
    classificationGuidance: "Use when the person explicitly requests a case study, reference, customer story, proof of results, or an example from a similar company or use case.",
    sortOrder: 20,
    stageRank: 1,
  },
  {
    categoryKey: "interested",
    name: "Meeting Requested",
    description: "The person wants to schedule a call or meeting and needs a calendar link or available times.",
    classificationGuidance: MEETING_REQUESTED_GUIDANCE,
    sortOrder: 30,
    stageRank: 2,
  },
  {
    categoryKey: "interested",
    name: "Call Requested",
    description: CALL_REQUESTED_DESCRIPTION,
    classificationGuidance: CALL_REQUESTED_GUIDANCE,
    sortOrder: 32,
    stageRank: 2,
  },
  {
    categoryKey: "interested",
    name: "Meeting Booked",
    description: "The person booked a meeting through the booking link (set automatically from Cal.com) or confirmed a time.",
    classificationGuidance: "Use when the reply confirms a booked or agreed meeting time, for example accepting a proposed slot or saying they have booked through the link. A request to be sent a link or times is Meeting Requested instead.",
    sortOrder: 35,
    stageRank: 3,
  },
  {
    categoryKey: "interested",
    name: "Meeting No Show",
    description: "A scheduled meeting did not happen because the prospect did not attend.",
    classificationGuidance: "Use after a confirmed meeting time passes and the external participant did not attend or explicitly says they missed the meeting.",
    sortOrder: 40,
    stageRank: 3,
  },
  {
    categoryKey: "interested",
    name: "Meeting Done",
    description: "The meeting or demo happened and the person should receive a recap and agreed next steps.",
    classificationGuidance: "Use when the meeting has taken place and the next response should recap discussion, decisions, responsibilities, or follow-up actions.",
    sortOrder: 50,
    stageRank: 4,
  },
  {
    categoryKey: "interested",
    name: "Demo Request",
    description: "The person asked to see a product demonstration or receive demo material.",
    classificationGuidance: "Use when the person explicitly asks for a demo, walkthrough, product tour, recording, or demonstration call.",
    sortOrder: 60,
    stageRank: 1,
  },
  {
    categoryKey: "interested",
    name: "Trial Requested",
    description: "The person wants to begin a trial or asks how to get trial access.",
    classificationGuidance: "Use when the person asks to start, activate, access, or learn the next steps for a product trial.",
    sortOrder: 70,
    stageRank: 4,
  },
  {
    categoryKey: "interested",
    name: "Trial User",
    description: "The person is actively using the trial and needs help progressing through setup or integration.",
    classificationGuidance: "Use for an active trial user discussing setup, activation, usage, onboarding, or integration rather than requesting initial trial access.",
    sortOrder: 80,
    stageRank: 5,
  },
  {
    categoryKey: "interested",
    name: "Pilot",
    description: "A guided pilot is running: we set it up for them and convert to a paid plan at the end.",
    classificationGuidance: "Use when a pilot is under way and the conversation concerns its setup, progress, results or conversion to a paid plan.",
    sortOrder: 85,
    stageRank: 5,
  },
  {
    // The fallback when no other Interested sub-stage fits (fallbackStage.ts).
    // Held for review: a person picks the real stage, whose sequence then
    // runs; left here, the lead comes back to Action required after a few
    // quiet days (actionGroups.server.ts crmNoReplyNeedsNextStepSql).
    categoryKey: "interested",
    key: "interested_other",
    name: "Other",
    description: "Interested, but no other Interested sub-stage fits yet; a person decides the next step.",
    classificationGuidance: "Use only when the reply shows interest and no other Interested subcategory fits. Prefer a specific subcategory whenever the intent is reasonably clear.",
    sortOrder: 95,
    stageRank: null,
    reviewRequired: true,
  },
  {
    categoryKey: "not_interested",
    key: "not_interested_other",
    name: "Other",
    description: "Not interested, and no other Not interested sub-stage fits.",
    classificationGuidance: "Use only when the reply declines and no other Not interested subcategory fits. Prefer a specific subcategory whenever the intent is reasonably clear.",
    sortOrder: 95,
    stageRank: null,
  },
  {
    categoryKey: "customer",
    name: "Customer",
    description: "The person represents an active customer relationship and is requesting billing or account follow-up.",
    classificationGuidance: "Use when the person is an existing customer and the conversation concerns an active account, especially invoices, billing, renewal, or ongoing service.",
    sortOrder: 10,
    stageRank: 6,
  },
  {
    // Was "Did Not Connect to Different POC"; the key stays.
    categoryKey: "other",
    key: "did_not_connect_to_different_poc",
    name: "Can't Help",
    description: "Not the right person, and they have not given or offered a contact: they don't know who it is, or can't or won't share.",
    classificationGuidance: CANT_HELP_GUIDANCE,
    sortOrder: 10,
    stageRank: null,
  },
  {
    categoryKey: "other",
    key: "will_share_contact",
    name: "Will Share Contact",
    description: "Not the right person, but they offered or promised to send who is, and have not sent it yet.",
    classificationGuidance: WILL_SHARE_CONTACT_GUIDANCE,
    sortOrder: 15,
    stageRank: null,
  },
  {
    categoryKey: "other",
    name: "Connected to Different POC",
    description: "A contact has referred us to or shared details for a different person who is the appropriate point of contact.",
    classificationGuidance: CONNECTED_TO_DIFFERENT_POC_GUIDANCE,
    sortOrder: 20,
    stageRank: null,
  },
  {
    categoryKey: "other",
    name: "Left Company",
    description: "The person is no longer employed by the target company.",
    classificationGuidance: "Use when an auto-response, colleague, or other reliable message states that the person has left the company.",
    sortOrder: 30,
    stageRank: null,
  },
  {
    categoryKey: "other",
    name: "Out of Office",
    description: "The person is temporarily unavailable and an out-of-office or leave message was received.",
    classificationGuidance: "Use for temporary out-of-office, vacation, leave, or unavailable notices. Do not use when the message says the person permanently left the company.",
    sortOrder: 40,
    stageRank: null,
  },
  {
    categoryKey: "other",
    name: "Other",
    description: "The reply does not fit any other subcategory and needs a context-specific response.",
    classificationGuidance: "Use only when no other subcategory fits the latest message. Prefer a specific subcategory whenever the intent is reasonably clear.",
    sortOrder: 50,
    stageRank: null,
  },
];

/** The id of the organization in scope's default pipeline, creating the defaults if it has none. */
export async function ensureCrmDefaults(): Promise<{ pipelineId: string; created: boolean }> {
  const findDefault = async () => {
    const [pipeline] = await db
      .select({ id: crmPipelines.id })
      .from(crmPipelines)
      .where(and(inOrg(crmPipelines), eq(crmPipelines.isDefault, true)))
      .limit(1);
    return pipeline?.id ?? null;
  };
  const existing = await findDefault();
  if (existing) return { pipelineId: existing, created: false };

  const organizationId = currentOrganizationId();
  const created = await db.transaction(async (tx) => {
    const [pipeline] = await tx
      .insert(crmPipelines)
      .values({ organizationId, name: DEFAULT_PIPELINE_NAME, isDefault: true, active: true })
      .onConflictDoNothing()
      .returning({ id: crmPipelines.id });
    if (!pipeline) return null;
    await tx.insert(crmSettings).values({ pipelineId: pipeline.id }).onConflictDoNothing();
    const stages = await tx
      .insert(crmSubcategories)
      .values(DEFAULT_SUBCATEGORIES.map((entry) => ({
        pipelineId: pipeline.id,
        categoryKey: entry.categoryKey,
        key: defaultSubcategoryKey(entry),
        name: entry.name,
        description: entry.description,
        classificationGuidance: entry.classificationGuidance,
        sortOrder: entry.sortOrder,
        stageRank: entry.stageRank,
        reviewRequired: entry.reviewRequired ?? false,
        quietAfterDays: defaultQuietAfterDays(entry),
        whenQuiet: defaultWhenQuiet(entry),
      })))
      .onConflictDoNothing()
      .returning({ id: crmSubcategories.id, key: crmSubcategories.key });
    const stageTasks = stages.flatMap((stage) => (DEFAULT_STAGE_TASKS[stage.key] ?? []).map((task, position) => ({
      organizationId,
      subcategoryId: stage.id,
      title: task.title,
      dueAfterMinutes: task.dueAfterMinutes,
      position,
    })));
    if (stageTasks.length) await tx.insert(crmStageTasks).values(stageTasks);
    await seedFollowUpTemplateInTransaction(tx, { organizationId, pipelineId: pipeline.id, mode: "new_organization" });
    return pipeline.id;
  });
  if (created) return { pipelineId: created, created: true };

  // Lost the race (or the name is taken by a non-default pipeline): the
  // winner's transaction has committed by the time the insert gave up.
  const winner = await findDefault();
  if (!winner) throw new Error("The organization's default CRM pipeline could not be created");
  return { pipelineId: winner, created: false };
}
