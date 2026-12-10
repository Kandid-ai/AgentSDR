# Campaign transfers — plan

Status: proposed for issue #24 ("transfer between campaigns").

## The problem

A lead who never answers an email campaign reaches the last step and stops
there. Nothing moves them on. Today someone has to export the leads that
finished, then import them into a LinkedIn or WhatsApp campaign by hand.

## What a person sees

On an email, LinkedIn or WhatsApp campaign's page there is a new card,
**When a lead finishes**:

- **Move them to:** any email, LinkedIn or WhatsApp campaign of the
  organization, or **Nowhere**, the default.
- **After:** how long to wait after the last message before moving them
  (default 3 days, at most 90). This gives the lead time to answer the last
  message.

That is all. The lead is added to the next campaign the same way as an import
or a referral would add them. From there, that campaign's own sequence,
priority, sending hours and daily limits apply. Campaigns can chain, for
example email → LinkedIn → WhatsApp → another email campaign.

## Rules

A lead is moved **once per enrollment**, only when all of these are true:

1. **The sequence ran out.** A lead that replied, bounced, failed, was
   suppressed or was stopped by hand is never moved:
   - Email: `sequence_status = 'sequence_completed'` and `current_step` has
     reached the end of the sequence. A stop or removal sets the same status
     without moving `current_step`, so it does not count.
   - LinkedIn: `status = 'COMPLETED'`.
   - WhatsApp: `status = 'completed'`.
2. **The wait has passed.** The lead is due `delay_hours` after its last
   message (email: the last `sent` email; LinkedIn: the latest of the
   acceptance and follow-up timestamps; WhatsApp: `last_sent_at`).
3. **The lead finished after the rule was saved** (`applies_from`). Adding a
   rule to an old campaign does not suddenly move thousands of leads that
   finished months ago. Changing a rule keeps the date; turning one that was
   off back on starts it again.
4. **No reply since the enrollment began.** A reply on any channel stops open
   enrollments today, but not an enrollment that already finished. So the
   engine looks for an inbound message newer than the enrollment's
   `created_at` (`crm_conversation_messages`), including an email the lead
   wrote on someone else's thread. A lead who answered, even late, is the
   CRM's job, not a campaign's. An out-of-office notice is not an answer: the
   campaign itself carries on after one.
5. **Not Do Not Contact** (`crm_person_contact_policies`), and for email not on
   the suppression list.
6. **The person can be reached on the target channel**: an email address, a
   LinkedIn URL or a phone number. For LinkedIn, at least one of the target
   campaign's accounts must not have contacted them before, because an account
   never invites the same person twice. Otherwise the result is "skipped" with
   a reason.
7. **The target campaign exists**, belongs to the organization and is not
   archived. It may be paused: the lead waits there, as an import would.

A lead already in the target campaign is "skipped (already in this campaign)".
This comes from the existing unique `(person, campaign)` constraints. It also
stops a loop (A → B → A) from sending anything twice.

## Data

Two new snake_case tables, both scoped by `organization_id`
(`scripts/create-campaign-transfers.ts`, `src/lib/campaigns/schema.ts`). No
column is added to the three campaign tables, so the hand-maintained LinkedIn
tables stay untouched.

- **`campaign_transfers`**: the rule, at most one per source campaign
  (`UNIQUE (organization_id, source_channel, source_campaign_id)`). It holds
  `target_channel`, `target_campaign_id`, `delay_hours`, `enabled` and
  `applies_from`. Campaign ids are `text`, because LinkedIn's are cuids. They
  are polymorphic, so they have no foreign key: a rule whose source or target
  campaign is gone is simply ignored.
- **`campaign_transfer_runs`**: the ledger, one row per source enrollment moved
  or considered (`UNIQUE (organization_id, source_channel, source_lead_id)`).
  It has `status`: `pending`, `transferred`, `skipped` or `failed`, plus
  `reason` and `attempts`. The row is the claim that keeps a lead from being
  moved twice, the same idea as `whatsapp_campaign_sends`. A stale `pending`
  claim is safe to retry, because every enrollment path is idempotent on
  `(person, campaign)`.

## Engine

`src/lib/campaigns/transfers.server.ts` is a new platform job,
`campaign-transfers`, which runs every 10 minutes through the in-process
scheduler (`src/lib/scheduler/schedules.ts`). It works like this:

1. Find the organizations that have an enabled rule. Run each organization in
   `runInOrganization`.
2. For each rule, select at most 100 finished enrollments that are due and not
   yet in the ledger (the source-channel query is listed above).
3. For each one, insert the `pending` claim (`ON CONFLICT DO NOTHING`), then
   check rules 4–7 and enroll the person through the entry points behind "Add
   to campaign", which take a person's id and handle duplicates and the
   suppression list: `addPeopleToEmailCampaign`, `addPeopleToLinkedinCampaign`
   and `addPeopleToWhatsappCampaign`. Never through a spreadsheet import: that
   finds the person again by email, and a lead without one would be added as a
   second person.
4. Write the outcome on the claim.

Failed claims (after a back-off) and claims a crash left `pending` are taken
again first. If the person is already in the campaign the claim names, the
move had been made and is recorded as such. Otherwise the claim follows the
rule as it is now: its current target, and its current wait (a lead no longer
due gives its claim back, and is found again later).

The decisions are pure functions in `src/lib/campaigns/transfers.ts`, with
tests. The engine only reads, claims and calls the enrollment functions.
`PAUSE_CAMPAIGN_TRANSFERS=true` stops the job, like the other `PAUSE_*`
switches.

Merge fields come from the Person, as for a referral. A spreadsheet's extra
columns were already stored on the Person (`people.raw`) when the lead was
first imported.

## API and UI

- `GET /api/campaigns/transfers?channel=&campaignId=` returns the campaign's
  rule, or null, plus counts from the ledger (moved, skipped, failed).
- `PUT` the same path saves or replaces the rule and validates the target.
  `DELETE` removes it.
- `GET /api/campaigns/transfers/targets` returns every campaign of the
  organization, grouped by channel, for the picker.
- One shared `CampaignTransferCard` component, placed on the email, LinkedIn
  and WhatsApp campaign pages.

## Pull requests

Each PR is small and can be reviewed on its own:

1. **Schema and rules:** this plan, the migration, the Drizzle schema, the
   tenancy registry, `db/schema.sql`, and the pure rules with tests. It does
   not change behaviour.
2. **Engine:** the scheduled job that moves leads, with tests. With no rules in
   the database it does nothing.
3. **API:** read, save and delete a campaign's rule, and list the targets.
4. **UI and docs:** the card on the three campaign pages, plus the user docs.

## Later (not in this work)

- A LinkedIn invitation that was never accepted never reaches `COMPLETED`.
  "Move them if the invitation is not accepted after N days" is the obvious
  next trigger. It would fit as a second `source_event` on the same rule.
- Moving the leads that finished before the rule was saved: a "Also move the
  N leads that already finished" button that sets `applies_from` earlier.
- AI calling campaigns as a target. The referral code already enrolls in
  them.
