# WhatsApp groups after the demo — plan

Status: proposal, 7 Dec 2026. Nothing built yet.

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

A new SIM, used only for customers, never for cold outreach.

- **Linked through Unipile, not a calling station.** Use the WhatsApp Business app on a
  real phone kept in the office, linked as a device in Unipile. A station is a cloud
  browser run by automation, the kind of number we expect to get banned.
  Our outreach numbers stay as they are: one Unipile number and one station number today.
- **`whatsapp_accounts.purpose`:** `outreach` (default, every number today) or
  `customer`. A customer number:
  - never appears in email, WhatsApp, calling or AI-calling campaign pickers, Call now or the dialer;
  - never starts a 1:1 chat with someone who is not a record past the demo
    (Onboarding or Customers pipeline), enforced in `sendWhatsapp`, not only in the UI;
  - is the only number allowed to create groups;
  - is never the organization's default WhatsApp number.
- **Warm-up before first use.** Set up the WhatsApp Business profile (Kandid name, logo,
  description). Chat normally with Bhavya and the team for a few days. Respect Unipile's 24 h after
  linking (the existing guardrail already blocks new chats for that time).
- **Group limits as Sending rules** (`src/lib/channels/rules.ts`, WhatsApp):
  - `groupsPerDay` (default 5);
  - `groupAddGapSeconds` (default 20) between adding each person;
  - the existing 10 s between sends.

  Groups never go out in bulk.

## How the group is created

Unipile (v1) supports this; docs read 7 Dec:

- `POST /api/v1/chats` with `account_id`, `attendees_ids` (WhatsApp ids such as
  `919876543210@s.whatsapp.net`) and `subject` (the group name) creates the group.
  The guide calls the field `title`, but the reference and its example use `subject`.
- `PATCH /api/v1/chats/{chat_id}`, `{ action: "addParticipant" | "removeParticipant", value }`,
  adds or removes a person. Our number must be admin, which the creator is.
- `PATCH … { action: "getInviteLink" }` returns `invite_link`.
- `POST /api/v1/chats/{chat_id}/messages` sends to the group.
- **Not available:** renaming, description, group picture. Set those by hand on the phone if wanted.

Order of operations, run by a job rather than the request, so a slow or refused add never
leaves things half-done:

1. Create the group with **our** people only (Bhavya). WhatsApp needs at least one member
   besides the creator, and this way creation never fails because of a lead's privacy setting.
2. Fetch and store the invite link.
3. Add their people one at a time, `groupAddGapSeconds` apart. Each member row is claimed
   before the call, so a retry never adds twice. A refusal (403) marks that member
   `invite_needed` and puts the invite-link draft in Action required.
4. Post a short welcome as the first message (a stock template, editable in the box), so
   the group does not open on silence.

## Messages in the group → the CRM

Today `parseWhatsappWebhook` (`src/lib/whatsapp/parse.ts`) ignores every group. Change:
a group chat whose id is a known `crm_whatsapp_groups.provider_chat_id` on that account
goes to a group handler. Unknown groups are still ignored. The same goes for
`stationParse.ts`, which stays ignore-only because groups are never on stations.

- Each message is stored on the record's **group conversation**: one `crm_conversations` row per group,
  channel `whatsapp`, linked by `group_id`. A new `sender_name` / `sender_phone`
  shows who wrote it.
- **Direction:** a message from our number or one of our team members is `outbound`
  (we answered); anyone else is `inbound` (their side).
- System events (Unipile `event_type` 5–7: added, removed, left) update member status.
  They are not messages. A member who leaves is shown on the card.
- **Bursts:** five quick messages make one Action required item and one draft. The draft is
  written 3 minutes after the last inbound, and each new message resets that time.
- **Classification** still runs (it writes the next action and catches "please stop").
  But Onboarding and Customers are human-run pipelines, so group chatter never moves a
  stage, and a plain "👍" or "thanks" is read as needing no reply.
- **Group drafts never send automatically** in the first version, even when the
  sequence allows it. Several people read every group message.

### The first thing to prove (phase 0)

Unipile's docs do not say how a group message identifies its sender. WhatsApp now often
uses `@lid` ids inside groups instead of phone numbers. Before building, link a test
number, create a group, add a second phone, write from both, and record the real
webhook payloads and `GET /chats/{id}/attendees`. Those become the parser's test fixtures.
If the sender arrives as `@lid` only, we match members through the attendees list,
which has a `provider_id` and a name. A half-day spike; everything below assumes it passes.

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

- `whatsapp_accounts.purpose text NOT NULL DEFAULT 'outreach'` (`'outreach' | 'customer'`).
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
- **Job** `crm-whatsapp-groups` (every minute, production only, `PAUSE_WHATSAPP_GROUPS`):
  creates `creating` groups and adds `pending` members, one action per customer number per tick.
- **MCP:** `crm_create_whatsapp_group`, a send scope, annotated destructive/open-world
  like sending. Group messages appear in `crm_get_record`.

## Build order

| Phase | What | Rough size |
|---|---|---|
| 0 | Spike: real group payloads, `@lid` question, Unipile create/add/invite on a test number | ½ day |
| 1 | Customer number (`purpose`, kept out of campaigns/calling); create group from the record and Action required; members, invite-link fallback, welcome message | 2–3 days |
| 2 | Group messages into the CRM; reply drafts to the group; send from the CRM | 2 days |
| 3 | Sequence step channel `group`; Demo done nudges move to the group; Funnel column and filter | 1–2 days |
| 4 | Weekly update drafts from deal fields | 1 day |

Each phase is usable on its own. After phase 1, groups are created and tracked. After
phase 2, the conversation lives in the CRM.

## Decisions needed

1. **Group name:** `<Company> × Kandid`, or something else?
2. **Our side of every group:** Bhavya only, or also Pulkit / Sid?
3. **The SIM:** who holds the phone with the customer number? It has to stay online for
   Unipile, like the current outreach number.
4. **Existing customers:** create groups for leads already past Demo done (an Action
   required item each, or a one-off list), or only from now on?
5. **Groups that already exist** (made by hand on someone's phone): leave them alone, or
   support "link an existing group"? Linking needs the customer number to be in it.
