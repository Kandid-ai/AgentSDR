# Deal fields and days in stage

Decided 4 Dec 2026 (Phase 2 item 5). The contract for the build.

## What a person sees

- A lead in Onboarding or Customers shows a **Deal** card on its record page:
  the organization's fields (e.g. Store URL, Plan, Monthly value, Trial ends,
  App installed on, What we promised), edited inline.
- Every record shows **how long it has been in its stage** ("In Demo done · 4
  days"). A stage may have a **"stuck after N days"** limit; past it, the
  record is in Action required as "Stuck in <stage> for N days" (group
  `stuck`), until it moves, gets a newer due task, or is closed.
- Funnel list views can show any deal field and "In stage" as columns.
- Settings → Lead categories → a stage's "Hand-off and tasks" dialog also sets
  "Flag as stuck after N days". Settings → **Deal fields** (new page, CRM &
  leads, with its `@modal/(.)settings` twin) lists, adds, renames, reorders,
  archives fields and chooses their pipelines.

## Data (one migration: `scripts/add-crm-deal-fields.ts`)

- `crm_records.custom jsonb NOT NULL DEFAULT '{}'` — values by field key.
- `crm_records.stage_entered_at timestamptz` — set to now whenever
  `subcategory_id` changes (every stage write: AI, person, meeting outcome,
  calls/stageSet, pipeline move, hand-off). Backfill: the newest of the
  record's stage events (`stage.moved`, `classification.*` that changed the
  stage, `record.pipeline_moved`), else `updated_at`.
- `crm_subcategories.stale_after_days integer NULL CHECK (> 0)`.
- `crm_record_fields` (scoped): `id, organization_id, key text` (`x_<slug>`,
  immutable, unique per org), `name`, `type` ('text' | 'long_text' |
  'number' | 'money' | 'date' | 'url' | 'select'), `config jsonb` (select:
  `options[]`; money: `currency`, default INR), `pipeline_ids uuid[] NULL`
  (null = every pipeline), `fill_on_stage_id uuid NULL` (date fields: set to
  today when the record enters that stage and the value is empty),
  `position double precision`, `archived_at`, timestamps. Register in the
  tenancy registry and OWNED_TABLES.

Values are validated against the field's type on write (`PATCH
/api/crm/records/:id/fields {values: {key: value|null}}`, event
`record.fields_changed` with from/to). A key reaches SQL only as a bound
parameter after matching the registry (same rule as lead custom fields).

## API

- `GET/POST /api/crm/fields`, `PATCH/DELETE(archive) /api/crm/fields/:id`.
- `PATCH /api/crm/records/:id/fields`.
- Record workspace gains `custom`, `stageEnteredAt`, `staleAfterDays`,
  `fields` (the fields that apply to the record's pipeline).
- `/api/crm/actions` rows gain `custom`, `stageEnteredAt`, `stuck`
  (days, or null). List columns: `inStage`, and `field:<key>` per field.
- `PATCH /api/crm/subcategories/:id` accepts `staleAfterDays`.

## Kandid setup (script, dry run unless --apply)

`scripts/apply-crm-deal-fields-template.ts --org <id>`: fields for Onboarding
and Customers — Store URL (url), Plan (select: Trial, ₹5,000/month, Custom),
Monthly value (money, INR), Trial ends (date), App installed on (date, fills
on entering App installed), First charge on (date, fills on entering First
charge collected), What we promised (long_text). Stuck limits: Demo done 3,
App installed 2, Plan approved 3, Trial page live 4, First result 7, Needs
attention 2 days. Onboarding and Customers list views get the In stage column.
