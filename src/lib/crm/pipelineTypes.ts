/**
 * The JSON shapes the pipelines / owners / tasks API returns and accepts.
 * Client-safe (types only) — the routes and the UI share them.
 * docs/crm/multi-pipeline-plan.md, "API".
 */

import type { CrmCloseOutcome } from "./closeReasons";

export type CrmPipelineSummary = {
  id: string;
  name: string;
  isDefault: boolean;
  active: boolean;
  position: number;
  defaultOwnerUserId: string | null;
  /** false = human-run: the AI drafts replies but never changes stages here. */
  aiMovesStages: boolean;
  stageCount: number;
  openRecordCount: number;
};

/** GET /api/crm/pipelines */
export type CrmPipelinesResponse = { pipelines: CrmPipelineSummary[] };

/** POST /api/crm/pipelines */
export type CrmCreatePipelineRequest = { name: string };

/** PATCH /api/crm/pipelines/:id */
export type CrmUpdatePipelineRequest = {
  name?: string;
  position?: number;
  defaultOwnerUserId?: string | null;
  aiMovesStages?: boolean;
  active?: boolean;
};

export type CrmMember = { userId: string; name: string; email: string; role: string };

/** GET /api/crm/members */
export type CrmMembersResponse = { members: CrmMember[] };

/** POST /api/crm/records/:id/pipeline */
export type CrmMovePipelineRequest = {
  subcategoryId: string;
  expectedContextVersion: number;
  note?: string;
};

/** PATCH /api/crm/records/:id/owner */
export type CrmSetOwnerRequest = { ownerUserId: string | null };

export type CrmTaskStatus = "open" | "done" | "cancelled";

export type CrmRecordTask = {
  id: string;
  crmRecordId: string;
  /** null = added by hand. */
  stageTaskId: string | null;
  subcategoryId: string | null;
  title: string;
  notes: string | null;
  assigneeUserId: string | null;
  dueAt: string;
  status: CrmTaskStatus;
  completedAt: string | null;
  completedBy: string | null;
  createdAt: string;
};

/** A task in the Tasks view (GET /api/crm/tasks): the task and the lead it is on. */
export type CrmTaskListItem = CrmRecordTask & {
  record: {
    id: string;
    name: string;
    company: string | null;
    companyDomain: string | null;
    stageName: string | null;
    pipelineId: string;
    pipelineName: string;
    ownerUserId: string | null;
  };
};

/** Open tasks by when they are due (overdue = before today, today, upcoming = after today), and tasks done in the last 7 days. */
export type CrmTaskCounts = { overdue: number; today: number; upcoming: number; done7d: number };

/** GET /api/crm/tasks?assignee=me|unassigned|all|<userId>&status=open|done&pipelineId=&q= */
export type CrmTasksResponse = { tasks: CrmTaskListItem[]; counts: CrmTaskCounts };

/** POST /api/crm/tasks/bulk */
export type CrmBulkTasksRequest = {
  ids: string[];
  action: "assign" | "reschedule" | "done" | "reopen";
  assigneeUserId?: string | null;
  dueAt?: string;
};
export type CrmBulkTasksResponse = { updated: number; failed: Array<{ id: string; error: string }> };

/** GET /api/crm/records/:id/tasks */
export type CrmRecordTasksResponse = { tasks: CrmRecordTask[] };

/** POST /api/crm/records/:id/tasks */
export type CrmCreateTaskRequest = {
  title: string;
  dueAt: string;
  notes?: string;
  assigneeUserId?: string | null;
};

/** PATCH /api/crm/tasks/:id */
export type CrmUpdateTaskRequest = {
  status?: "open" | "done";
  title?: string;
  dueAt?: string;
  notes?: string | null;
  assigneeUserId?: string | null;
};

export type CrmStageTask = {
  id: string;
  subcategoryId: string;
  title: string;
  dueAfterMinutes: number;
  position: number;
  active: boolean;
};

/** GET /api/crm/subcategories/:id/tasks */
export type CrmStageTasksResponse = { tasks: CrmStageTask[] };

/** POST /api/crm/subcategories/:id/tasks */
export type CrmCreateStageTaskRequest = { title: string; dueAfterMinutes: number };

/** PATCH /api/crm/stage-tasks/:id */
export type CrmUpdateStageTaskRequest = {
  title?: string;
  dueAfterMinutes?: number;
  position?: number;
  active?: boolean;
};

/** POST /api/crm/records/:id/close */
export type CrmCloseRequest = { outcome: CrmCloseOutcome; reason: string };

/** Action-required / funnel row additions (GET /api/crm/actions). */
export type CrmActionRowPipelineFields = {
  pipelineId: string;
  ownerUserId: string | null;
  openTaskCount: number;
  nextTask: { id: string; title: string; dueAt: string } | null;
};

/** Owner filter value on /api/crm/actions: "me", "unassigned" or a user id. */
export type CrmOwnerFilter = "me" | "unassigned" | (string & {});
