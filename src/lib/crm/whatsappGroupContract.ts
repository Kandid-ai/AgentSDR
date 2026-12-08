/**
 * The CRM side of customer WhatsApp groups: what the record page and Action
 * required read and send. Client-safe, no runtime imports beyond types.
 * docs/crm/whatsapp-groups-plan.md; the worker side is in
 * src/lib/calls/stationContract.ts ("WhatsApp groups created by a customer number").
 */
import type { CrmWhatsappGroupMemberStatus, CrmWhatsappGroupStatus } from "@/lib/calls/schema";
import type { StationGroupAdmin, StationStatus } from "@/lib/calls/stationContract";

/** A customer number a group can be created from. */
export type GroupStationOption = {
  id: string;
  name: string;
  /** E.164. */
  phone: string;
  status: StationStatus;
  /** Our people added to every group it creates, as admins (Bhavya). */
  groupAdmins: StationGroupAdmin[];
};

export type WhatsappGroupMemberView = {
  id: string;
  /** E.164. */
  phone: string;
  name: string | null;
  personId: string | null;
  side: "ours" | "theirs";
  admin: boolean;
  status: CrmWhatsappGroupMemberStatus;
};

export type WhatsappGroupView = {
  id: string;
  name: string;
  status: CrmWhatsappGroupStatus;
  error: string | null;
  stationId: string | null;
  stationName: string | null;
  /** https://chat.whatsapp.com/<code>, once read. */
  inviteLink: string | null;
  /** An add (or the create) is waiting for or running on the worker. */
  pending: boolean;
  members: WhatsappGroupMemberView[];
  createdAt: string;
};

/** GET /api/crm/records/:id/whatsapp-group */
export type RecordWhatsappGroupResponse = {
  /** The live group, the "no group" decision (status skipped), or the latest failed one; null if none ever. */
  group: WhatsappGroupView | null;
  /** Customer numbers that can create it (active first). Empty: the organization has none yet. */
  stations: GroupStationOption[];
  /** Prefill for the create box. */
  defaults: {
    /** "<Company> × Kandid", from the record's company, else the person's name. */
    name: string;
    /** The person's own number (people.phone), E.164, if known. */
    leadPhone: string | null;
    leadName: string | null;
  };
};

/**
 * POST /api/crm/records/:id/whatsapp-group — create it. The lead's number is
 * saved to people.phone when they have none (never overwriting a different one).
 * 409 when a live group already exists; 400 for a bad number or a station that
 * is not an active customer number.
 */
export type CreateRecordWhatsappGroupRequest = {
  stationId: string;
  /** 1–100 characters. */
  name: string;
  /** E.164 or a number in the organization's default country. */
  leadPhone: string;
  /** Their colleagues, at most 10. */
  others: { phone: string; name?: string | null }[];
};

/** POST /api/crm/records/:id/whatsapp-group/skip — this lead gets no group (clears the Action required item). */
export type SkipRecordWhatsappGroupRequest = { reason?: string | null };

/** POST /api/crm/records/:id/whatsapp-group/members — add people to the active group. */
export type AddWhatsappGroupMembersRequest = { members: { phone: string; name?: string | null }[] };

/** Every mutation answers with the fresh view. */
export type WhatsappGroupMutationResponse = { group: WhatsappGroupView };

/**
 * Timeline events (crm_events.event_type) written for a record's group; `to`
 * carries { groupId, name } plus the fields noted.
 */
export const WHATSAPP_GROUP_EVENTS = {
  requested: "whatsapp_group.requested",
  created: "whatsapp_group.created", // + added: string[], inviteNeeded: string[], notOnWhatsapp: string[]
  failed: "whatsapp_group.failed", // + error, uncertain
  skipped: "whatsapp_group.skipped", // + reason
  membersAdded: "whatsapp_group.members_added", // + added, inviteNeeded, notOnWhatsapp
} as const;

/** The Action required group that asks for a group after a demo. */
export const WHATSAPP_GROUP_ACTION_GROUP = "whatsapp_group" as const;
/** An onboarding record whose meeting took place within this many days asks for a group. */
export const WHATSAPP_GROUP_RECENT_DEMO_DAYS = 30;
