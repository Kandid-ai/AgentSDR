# CRM: several pipelines, owners and tasks (Phase 1)

Decided 4 Dec 2026. Background: `reports/D2C Shopify app sales process.md`.
This file is the contract every part of the build follows.

## What a person sees

An organization has several **pipelines**, in order, each with its own stages.
The first one (the default) is where replies land. A record (one per person)
**moves** from pipeline to pipeline as the same row, keeping its whole
history. Example (Kandid's configuration, applied by a script, not hard-coded):

```
Pre-demo   Interested → Call requested → Meeting Booked → No-show → Meeting Done ⇒ hands off
Onboarding Demo done → App installed → Plan approved (trial) → Trial page live → First result → First charge ⇒ hands off
Customers  Active · Needs attention · Advocate · Churned
```

- Every record may have an **owner** (an organization member). A pipeline may
  have a **default owner**; a record entering that pipeline gets it.
- Every stage may define **tasks** (title + "due N after entering the stage").
  Entering the stage creates them for the record, assigned to its owner. A
  person can also add a task by hand ("next step" = a task with a due date).
- Closing a record needs an **outcome** (lost / churned / discarded) and a
  **reason**.
- Stages are marked by hand. Nothing reads Shopify (Phase 2 may add an API).

## Data model (one migration: `scripts/add-crm-multi-pipeline.ts`)

`crm_pipelines`
- `position integer NOT NULL DEFAULT 0` — order in the switcher; default first.
- `default_owner_user_id uuid NULL REFERENCES users(id) ON DELETE SET NULL`
- `ai_moves_stages boolean NOT NULL DEFAULT true` — false = a human-run
  pipeline: the AI still classifies and drafts replies, but never changes the
  record's stage there.

`crm_subcategories`
- `handoff_subcategory_id uuid NULL REFERENCES crm_subcategories(id) ON DELETE SET NULL`
  — reaching this stage moves the record into that stage of ANOTHER pipeline
  (checked in code: different pipeline, same organization, active). One hop
  only; the target stage's own handoff is not followed.

`crm_records`
- `owner_user_id uuid NULL REFERENCES users(id) ON DELETE SET NULL`
- `close_outcome text NULL CHECK (close_outcome IN ('lost','churned','discarded'))`
  — set with `closed_reason` on close; kept on reopen like `closed_reason`.

`crm_stage_tasks` (new, inherited through `crm_subcategories`; still carries
`organization_id` NOT NULL for queries) — the definitions:
`id, organization_id, subcategory_id → crm_subcategories ON DELETE CASCADE,
title text (1–200), due_after_minutes integer >= 0, position integer, active
boolean, created_at, updated_at`.

`crm_record_tasks` (new, scoped) — the instances:
`id, organization_id, crm_record_id → crm_records ON DELETE CASCADE,
stage_task_id → crm_stage_tasks ON DELETE SET NULL (null = added by hand),
subcategory_id (stage the record was in when created, nullable), title,
notes text NULL, assignee_user_id → users ON DELETE SET NULL, due_at
timestamptz NOT NULL, status text CHECK IN ('open','done','cancelled'),
completed_at, completed_by text (actor name), created_at, updated_at`.
Partial unique: one OPEN instance per (crm_record_id, stage_task_id) where
stage_task_id is not null. Index (organization_id, status, due_at).

Constraint changes so a record can change `pipeline_id`:
- DROP `crm_events_record_pipeline_fk` (events keep the pipeline they were
  written under — that is history; `crm_events_pipeline_fk` and the
  record/person FK stay). Update the expected-constraint list in
  `scripts/create-people-crm-core.ts`.
- `crm_classifications_validate_scope` and `crm_sequence_runs_validate_scope`
  validate on INSERT, and on UPDATE only when a scoped column actually changed
  (`IS DISTINCT FROM OLD`), so old rows can still be acknowledged/cancelled
  after a move.

Register both new tables in `src/lib/tenancy/registry.ts` and
`OWNED_TABLES` (`drizzle.config.ts`); Drizzle definitions in
`src/lib/crm/schema.ts`. DDL guarded with IF [NOT] EXISTS.

## Behaviour

**Finding a person's record.** Anything that looks up "the person's record"
without a pipeline (inbound ingest for email/LinkedIn/WhatsApp, WhatsApp
outbound, Cal.com attendee match, inbox CRM context and inbox status) finds
the person's record in ANY pipeline (prefer open over closed, then most
recent), and creates one in the default pipeline only when none exists.
`upsertCrmRecord` without a pipeline id is the one place to fix; the other
call sites listed in the investigation use the same helper.

**Moving pipelines** — `moveRecordToPipelineInTransaction(tx, {recordId,
targetSubcategoryId, actorRef, expectedContextVersion?, note?})`:
lock the record; target stage active and in an active pipeline of this
organization, different from the current one; cancel active/paused sequence
runs and unsent step runs; mark open drafts stale; acknowledge open
classifications; cancel the record's open stage tasks; ONE update of
`pipeline_id, category_key, subcategory_id, category_source='human'`, bump
`context_version`; owner := target pipeline's default owner when it has one;
append `record.pipeline_moved` (from/to pipeline + stage) under the NEW
pipeline; create the target stage's tasks; then restart work for the target
stage with next = follow_up (its sequence's follow-ups, if any).
`undoClassification` refuses when the previous stage is in another pipeline.

**Handoff.** Wherever a stage is written (`setRecordClassificationInTransaction`
— human moves, the meeting outcome "showed up", AI), if the new stage has a
`handoff_subcategory_id`, the record then moves to that stage
(`record.pipeline_moved`, actor = the same actor).

**Human-run pipelines (`ai_moves_stages = false`).** An inbound reply is still
classified (stored for context) and a reply is drafted from the record's
CURRENT stage sequence, but the applied stage stays the current one. No
automatic DNC/out-of-office stage moves there; the reply reaches Action
required for a person.

**Settings per pipeline.** Draft and classification instructions, calling
instructions and the booking URL are read from the record's pipeline row and
fall back, field by field, to the default pipeline's value when null. A new
pipeline gets a `crm_settings` row with nulls (it inherits).

**Tasks.** Entering a stage (any path, including the handoff) cancels the
record's open tasks that came from the previous stage's definitions (hand-made
tasks stay) and creates one per active definition of the new stage: due =
now + due_after_minutes, assignee = record owner. Close and Do Not Contact
cancel every open task. Done / reopen / reschedule / edit title / delete are
person actions, each writes a `task.*` event.

**Action required.**
- New group `task` ("Task due"): an open task with `due_at <= now()`. CASE
  order: error → meeting outcome → referral → classification → open draft
  (reply/follow-up) → **task** → next_action past due → next_step.
- `next_step` ("Needs a next step") also catches an open record in a
  human-run pipeline with no open task, no open draft and no scheduled
  `next_action_at`.
- Filters: `pipelineId` (default: all) and `owner` (`me` | user id |
  `unassigned`). Counts honour them.

**Closing.** `closeCrmRecord` takes `{outcome, reason}`; both required from the
UI and MCP (MCP defaults outcome to `discarded`). Suggested reasons
(client-safe constant `CRM_CLOSE_REASONS` in `src/lib/crm/closeReasons.ts`):
lost — Not a fit, No response, Not now, Chose another tool, Price, Didn't
install, Trial lapsed, Uninstalled; churned — Not using it, Price, Missing
feature, Switched tool, Business closed; discarded — Not a lead, Duplicate,
Spam. Free text allowed.

## API (all under `withOrgContext`)

- `GET /api/crm/pipelines` → `[{id,name,isDefault,active,position,defaultOwnerUserId,aiMovesStages,stageCount,openRecordCount}]`
- `POST /api/crm/pipelines` `{name}`; `PATCH /api/crm/pipelines/:id`
  `{name?,position?,defaultOwnerUserId?,aiMovesStages?,active?}` (admin:
  `requirePermission` like stage settings). The default pipeline cannot be
  deactivated.
- `GET /api/crm/members` → `[{userId,name,email,role}]` (any member).
- `POST /api/crm/records/:id/pipeline` `{subcategoryId, expectedContextVersion, note?}`
- `PATCH /api/crm/records/:id/owner` `{ownerUserId|null}`
- `GET|POST /api/crm/records/:id/tasks` (`{title, dueAt, notes?, assigneeUserId?}`)
- `PATCH|DELETE /api/crm/tasks/:id` (`{status?:'open'|'done', title?, dueAt?, notes?, assigneeUserId?}`)
- `GET|POST /api/crm/subcategories/:id/tasks`, `PATCH|DELETE /api/crm/stage-tasks/:id`
- `PATCH /api/crm/subcategories/:id` also accepts `handoffSubcategoryId`.
- `POST /api/crm/records/:id/close` `{outcome, reason}`.
- `/api/crm/actions` accepts `pipelineId`, `owner`; rows carry `pipelineId`,
  `ownerUserId`, `openTaskCount`, `nextTask {title,dueAt}`.
- `/api/crm/categories?pipelineId=` already exists; callers that show a
  record's stages pass the record's pipeline.

## UI

- Funnel and Action required: a pipeline switcher (All + each pipeline) and an
  owner filter (Everyone / Mine / Unassigned). Saved views store `pipelineId`
  (add it to `normalizeFilters` / `boardFilterParams`). A pipeline's board
  shows that pipeline's stages.
- Record: pipeline name beside the stage; the stage picker lists the record's
  pipeline stages plus a "Move to pipeline" section (other pipelines' stages);
  owner picker; a Tasks card (open tasks with due chips, Done, reschedule,
  add task); the close dialog asks outcome + reason (replaces Discard).
- Settings → Lead categories: pipeline tabs, add/rename pipeline, default
  owner, "AI moves stages" switch, per stage: hand-off target and its tasks.

## MCP

`crm_list_stages` takes `pipelineId` or `recordId` (default: every pipeline,
grouped); `crm_list_records` takes `pipeline`, `owner`; `crm_move_stage`
accepts a stage of another pipeline (moves pipelines); `crm_close_record`
takes `outcome`; new `crm_list_tasks` / `crm_complete_task` / `crm_add_task`
(scope `crm:write` for writes).

## Template

`scripts/apply-crm-pipeline-template.ts --org <id> [--onboarding-owner <email>] [--apply]`
(dry run by default): renames the default pipeline to "Pre-demo" if it still
has the stock name, adds "Call requested", creates Onboarding and Customers
with the stages above (human-run), sets the hand-offs (Meeting Done → Demo
done, First charge → Active) and the onboarding tasks. Reports — never moves
— records already sitting in Pilot / Customer.

## Not in Phase 1

Signals API from the Shopify app, handoff brief, reminder template, health
score, stage metrics, per-pipeline instructions UI.

"Call requested" auto-detection was built after Phase 1 (4 Dec 2026):
`src/lib/crm/callRequested.ts`, docs/crm/action-required.mdx "Call requested",
`scripts/set-call-requested-guidance.ts` for an existing organization.
