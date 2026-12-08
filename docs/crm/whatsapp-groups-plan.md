# WhatsApp groups after the demo — plan

Status: agreed 7 Dec 2026 (decisions below). Nothing built yet.

## Decided (7 Dec 2026)

- **Name:** the company's (`{{company}} × Kandid` by default, editable per group).
- **Our side of every group:** Bhavya and the customer number. Bhavya is made **admin**
  right after the group is created, so she can add or remove anyone from her own phone.
- **The customer number** is a second WhatsApp on Bhavya's phone, kept online through
  **GoLogin** — i.e. a calling station (`launcher = gologin`) with purpose `customer`,
  driven by the extension's station mode, not Unipile. It never calls and never does
  outreach.
- **Trigger:** a lead in Demo done gets "Create WhatsApp group" in Action required.
  *Changed 8 Dec 2026 (docs/crm/meeting-answers-plan.md):* the trigger is now
  **App installed** (reached within 30 days), usually from the meeting's answer.
- **Backfill:** the recent Demo done leads get the same item now.
- **Later:** add the customer number to groups that already exist and mark which company
  each belongs to ("link an existing group").

## The goal

When a demo is done, the next step is a WhatsApp group with the customer:
their people, Bhavya, and Kandid's own number. Onboarding happens in that
group: updates, how the platform is doing for them, nudges on what we are
waiting for. AgentSDR should:

1. create the group for us, named after the company, with the numbers we give it;
2. show everything said in the group on the lead's record, so we know where the
   company is;
3. remind us when the group needs an answer or a follow-up, and draft it, as
   with email and LinkedIn today (one queue: Action required);
4. send our messages and updates into the group.

## What Bhavya sees

1. The demo ends and the lead enters **Onboarding → Demo done**. Today that already
   drafts the recap. Next to it, Action required shows **"Create WhatsApp group"**.
2. The box is prefilled:
   - **Name:** `Outlive × Kandid`, from the company. It can be edited.
   - **Their people:** the lead's number (`people.phone`), plus "Add number"
     for colleagues from the call (number + optional name).
   - **Our people:** the organization's default team, here Bhavya, ticked.
   - **From:** the customer number (see below). It cannot be changed to an outreach number.
3. She presses **Create group**. The record then shows a **WhatsApp group** card:
   the name, each member's status (Added / Invite sent / Couldn't add) and the invite link.
4. Anyone who could not be added (their privacy setting allows only contacts to add them)
   gets the invite link: Action required drafts a short message with the link on
   their existing thread (email, or the lead's own WhatsApp chat if there is one).
5. From then on:
   - A message from their side lands on the record's timeline, with who wrote it.
   - Action required shows **"Reply in group: Outlive"** with a draft.
   - Bhavya can send the draft from AgentSDR, or just answer from her own phone.
     She is a member, so her message counts as answered and the item clears.
   - Onboarding follow-ups (the "waiting for your top ad" nudge) go to the group
     instead of email once a group exists.
6. Later: a weekly **update** drafted for the group from the record's numbers
   (pages live, results), for a person to check and send.

A person always presses Create. The group is never created automatically. Choosing
who joins needs a human, and adding strangers by mistake is the fastest way to lose the number.

## The customer number (separate from calling)

A second WhatsApp on Bhavya's phone (WhatsApp Business as the second account), used only
for customers, never for cold outreach. It stays online as a **calling station on GoLogin**:
its WhatsApp Web lives in a GoLogin profile on the call worker, linked once with "Log in
with phone number", exactly like today's stations — so nothing depends on Bhavya's phone
being open, and the phone remains the number's primary device for her own use.

- **`calling_stations.purpose`** (and the matching `whatsapp_accounts.purpose`):
  `outreach` (default, every station today) or `customer`. A customer station:
  - is never offered in AI or rep calling campaigns, "AI call", "Call now", the dialer, or
    incoming-call answering (a customer calling it rings out to Bhavya's phone as normal);
  - is never in WhatsApp message campaigns, and its `whatsapp_accounts` row is never the
    organization's default;
  - never starts a 1:1 chat with someone who is not a record past the demo (Onboarding or
    Customers pipeline) — enforced in `sendWhatsapp`, not only in the UI;
  - is the only kind of number allowed to create groups.
- **Warm-up before first use.** Set up the Business profile (Kandid name, logo,
  description) and let it chat normally with the team for a few days; the existing
  24 h-after-linking guardrail applies.
- **Group limits as Sending rules** (`src/lib/channels/rules.ts`, WhatsApp): `groupsPerDay`
  (default 5) and `groupAddGapSeconds` (default 20) between adding each person; plus the
  existing 10 s between sends. Groups are never created in bulk — the backfill too goes
  one Action required item at a time.

## How the group is created

The station's WhatsApp Web does it, through the same internal modules whatsapp-web.js uses
(read 7 Dec 2026; internals, so each one is proven on a live session in phase 0 and
guarded by a version check like the rest of `wa-hook.ts`):

| Step | WhatsApp Web module |
|---|---|
| does the number exist | `WAWebQueryExistsJob.queryWidExists` |
| create with title + first members | `WAWebGroupCreateJob.createGroup({ title, … }, members)` |
| add a member | the add-participants RPC — per person `200` added, `403` privacy (invite only), `404` not on WhatsApp, `408` recently left, `409` already in |
| make Bhavya admin | `WAWebModifyParticipantsGroupAction.promoteParticipants` |
| invite link | `WAWebMexFetchGroupInviteCodeJob.fetchMexGroupInviteCode` → `https://chat.whatsapp.com/<code>` |
| send to the group | the station's existing send, on the group chat |

New station job kinds beside today's message job (`group_create`, `group_add`,
`group_send`), claimed the same way: only while the worker holds the station's lease and
the station has no open call, one at a time, a claim per job so a retry never acts twice,
and a claimed job with no report in 2 minutes failed as uncertain, never re-run blindly.

Order:

1. Create the group with **Bhavya** as the first member (WhatsApp needs one besides the
   creator; ours never refuses), then **promote her to admin**.
2. Fetch and store the invite link.
3. Add their people one at a time, `groupAddGapSeconds` apart. A `403` marks that member
   `invite_needed` and puts the invite-link draft in Action required (on their email
   thread, or the lead's 1:1 WhatsApp from the customer number when they are a record
   past the demo); `404` is "not on WhatsApp — check the number".
4. Post the welcome message (stock text, editable in the box).

## Messages in the group → the CRM

Today the station reader drops every group (`stationParse.ts`). Change: on a
**customer** station only, `wa-hook.ts` also reads group messages, sending the group id
and each message's author (resolved from `@lid` to a phone number the way 1:1 chats are,
`WAWebLidMigrationUtils`); the server keeps those whose group is a known
`crm_whatsapp_groups.provider_chat_id` for that station and drops the rest. Outreach
stations and a rep's own WhatsApp Web never read groups. Unipile's parser stays
ignore-only.

- Each message is stored on the record's **group conversation**: one `crm_conversations` row per group,
  channel `whatsapp`, linked by `group_id`. A new `sender_name` / `sender_phone`
  shows who wrote it.
- **Direction:** a message from our number or one of our team members is `outbound`
  (we answered); anyone else is `inbound` (their side).
- Group system messages (WhatsApp's `gp2`: add, remove, leave, promote) update member
  status.
  They are not messages. A member who leaves is shown on the card.
- **Bursts:** five quick messages make one Action required item and one draft. The draft is
  written 3 minutes after the last inbound, and each new message resets that time.
- **Classification** still runs (it writes the next action and catches "please stop").
  But Onboarding and Customers are human-run pipelines, so group chatter never moves a
  stage, and a plain "👍" or "thanks" is read as needing no reply.
- **Group drafts never send automatically** in the first version, even when the
  sequence allows it. Several people read every group message.

### The first thing to prove (phase 0)

On the customer number's station, from the browser console of its WhatsApp Web: create a
test group with Bhavya and a second phone, promote Bhavya, fetch the invite code, add a
third number whose privacy blocks it (expect `403`), send, and capture what the message
store holds for group messages (`author`, `@lid` or phone, `gp2` events). Those payloads
become the parser's test fixtures. Half a day once the number is linked.

## Follow-ups and updates in the group

- **Sequence step channel `group`** (`CrmSequenceStepChannel`, beside `same` / `other`):
  the step goes to the record's active group. With no group, it falls back to the run's
  own conversation, with the reason `no_whatsapp_group`, as `stepChannel.ts` does today.
- The **Demo done** sequence keeps the recap on the email thread where the lead already
  is. Its nudges become `group` steps, so they move to the group once it exists.
- **Per-lead channel switch** (the next item already agreed): "WhatsApp group" is one of the
  choices, so a lead's drafts and follow-ups can move to the group by hand too.
- **Weekly update** (phase 4): a Customers-pipeline step that drafts an update from
  the record's deal fields (for example `x_pages_live`, `x_conversion_lift`, filled
  by the rep or later by Kandid's own app). It never invents a number. With empty fields
  the item asks the rep to fill them first.

## Tracking where the company is

- **Record:**
  - the WhatsApp group card (members, statuses, invite link, last message, "Open in WhatsApp");
  - the group's messages in the timeline, each with its sender.
- **Action required groups:**
  - "Create WhatsApp group" (record in Demo done with no group, dismissable: "No group for this lead");
  - "Reply in group: <company>";
  - "<name> couldn't be added: send invite link";
  - the usual follow-up drafts.
- **Funnel:** a "WhatsApp group" column (none / active + last message time) and a filter
  "Has group".
- **Stage:** still moved by a person (Onboarding is human-run). The existing "Stuck in
  <stage> for N days" covers a group that went quiet.

## Data model

Migration `scripts/create-crm-whatsapp-groups.ts`. The tables go in `OWNED_TABLES`, are
classified in the tenancy registry, and get Drizzle in `src/lib/crm/schema.ts`.

- `calling_stations.purpose` and `whatsapp_accounts.purpose`, `text NOT NULL DEFAULT 'outreach'`
  (`'outreach' | 'customer'`).
- `crm_whatsapp_groups` (scoped):
  - `id`, `organization_id`, `crm_record_id`, `whatsapp_account_id`;
  - `provider_chat_id` (unique **globally**: a provider identity, so the inbound webhook
    finds the organization through it);
  - `name`, `invite_link`;
  - `status` (`creating` | `active` | `failed` | `archived`), `error`;
  - `created_by_user_id`, timestamps.
  - One active group per record.
- `crm_whatsapp_group_members` (scoped):
  - `id`, `organization_id`, `group_id`, `phone` (E.164), `provider_id`, `name`;
  - `person_id` (nullable: a colleague becomes a Person under the same company when added);
  - `side` (`ours` | `theirs`);
  - `status` (`pending` | `adding` | `added` | `invite_needed` | `invite_sent` | `failed` | `left` | `removed`);
  - `error`, `added_at`;
  - unique (`group_id`, `phone`).
- `crm_conversations.group_id` (nullable FK). `crm_conversation_messages.sender_name`,
  `sender_phone` (nullable).
- `crm_settings.whatsapp_group_defaults` jsonb: `{ nameTemplate: "{{company}} × Kandid",
  team: [{ userId?, name, phone }], welcomeMessage }`, edited on Settings → WhatsApp → Customer groups.
- **Station jobs** `group_create` / `group_add` / `group_send` (beside today's message
  jobs; `PAUSE_WHATSAPP_GROUPS` stops queuing them); members are added by the job runner one
  per `groupAddGapSeconds`. Needs a new extension version (station mode gains the group
  calls); the server refuses group jobs for an older one.
- **MCP:** `crm_create_whatsapp_group`, a send scope, annotated destructive/open-world
  like sending. Group messages appear in `crm_get_record`.

## Build order

| Phase | What | Rough size |
|---|---|---|
| 0 | Customer number linked on a GoLogin station; spike the WhatsApp Web group calls and capture real group messages | ½ day (after the number exists) |
| 1 | `purpose` (kept out of campaigns/calling); station group jobs + extension; create group from the record and Action required (Bhavya admin, invite-link fallback, welcome); backfill for recent Demo done leads | 3–4 days |
| 2 | Group messages into the CRM; reply drafts to the group; send from the CRM | 2 days |
| 3 | Sequence step channel `group`; Demo done nudges move to the group; Funnel column and filter | 1–2 days |
| 4 | Weekly update drafts from deal fields | 1 day |

Each phase is usable on its own. After phase 1, groups are created and tracked. After
phase 2, the conversation lives in the CRM.

## What has to happen first (outside the code)

1. Bhavya installs the second WhatsApp (WhatsApp Business) on her phone with the new SIM.
2. In AgentSDR, Settings → WhatsApp → Calling numbers: add a station on **GoLogin** and link
   it with the phone-number code — then mark it **Customer** (phase 1 adds the switch).
3. A few days of normal use before the first customer group.
