# What happened in the meeting?

Decided 8 Dec 2026. A finished meeting is never assumed to have gone anywhere: a
person says what happened, and that answer moves the lead.

## Why

Before this, a Fathom recording answered "Did they show up?" with *showed* on
its own, which moved the lead to Meeting Done and handed it off to
Onboarding → Demo done, and Fathom's action items became tasks. Onboarding
filled with leads nobody had decided about (117 in Demo done on 8 Dec, 112 of
them with an automatic "Get the app installed" task), and nothing asked the
rep what the next step was.

## The flow

1. A meeting ends (calendar event, Cal.com booking, or a recorded call with no
   meeting: that becomes a meeting of its own, `crm_meetings.provider =
   'fathom'`). The lead keeps its stage. A lead met only through a meeting is
   at Meeting Booked.
2. The meeting is in **Meetings → Needs an answer** and in Action required
   ("What happened in the meeting?"), right after its end. There is no wait
   for a recording.
3. The recording, when it arrives, only prefills the answer. AI notes are
   written automatically and include `suggestedAnswer`. Without notes, the
   form uses Fathom's summary and our open action items.
4. A person answers:

| Answer | The lead | Task |
|---|---|---|
| Moved to the next step (offered only past Pre-demo, e.g. an onboarding call) | The next stage up in its own pipeline (`findNextStage`) | That stage's own task |
| No-show | Pre-demo → Meeting No Show | Reschedule the meeting |
| Rescheduled | Meeting Booked; the meeting is closed (cancelled) and opens again when its calendar event moves | — |
| Not interested | Closed as lost, with a reason | — |
| Not interested right now | Pre-demo → Not Required Right Now | Follow up, on the date picked (default +30 days) |
| Interested, not decided yet | Onboarding → Meeting done | (their next step) |
| Will install / wants a trial | Onboarding → Meeting done | Get the app installed |
| App installed | Onboarding → App installed | — |

Every answer that puts the lead in Onboarding (Interested not decided, Will
install, App installed) also brings "Create WhatsApp group" to Action required
(`crmWhatsappGroupDueSql`), with the button that creates it. The group is
offered at every Onboarding stage until one exists.

The person's notes are kept on the meeting (`answer_notes`) and on the lead's
history (`meeting.answered`). Their next steps become tasks.

## Onboarding

The ladder (`scripts/reshape-onboarding-ladder.ts`, 8 Dec 2026). Each stage's
task is the step to the next one:

| Stage | Task on entering |
|---|---|
| Demo done | — (the answer adds "Get the app installed" for Will install) |
| App installed (Meta connected) | Create their trial page |
| Trial page created | Share the trial page with them |
| Trial page shared | Get the plan approved (trial starts) |
| Plan approved (trial) | Share the one-week results (+7 days) |
| One-week results shared | Convert them to a paid plan |
| Converted (paid plan) | — (customer; hands off to Customers → Active) |

Keys stay as they were (`trial_page_live` = Trial page shared, `first_result`
= One-week results shared, `first_charge` = Converted); only
`trial_page_created` is new. The template script gives new organizations the
same ladder.

Still open: the user wants onboarding conversation to move into the
customer's WhatsApp group. What the group does beyond being created is not
designed yet.

## Rules

- Stages are found by key, in the lead's own pipeline first
  (`findStageByKey`).
- An answer never moves a lead out of customer.
- A No-show or Rescheduled answer never moves a lead back to an earlier
  pipeline: a lead already in Onboarding keeps its stage and just gets the
  task. The other answers move it as said (`answerMovesStage`).
- The answer is saved first. A refused stage move or task is reported
  (`stageNote`, `taskErrors`) and does not undo it.

## Not linked

Every recording that no calendar event or meeting stands for is listed. This
includes calls with only our side on the invite, because a lead who joins by
link is not on it. Linking one to a lead makes its meeting, which then waits
for an answer. A team call can be ignored (`call_recordings.review_state =
'ignored'`).

## Code

| What | Where |
|---|---|
| The contract (client-safe) | `src/lib/crm/meetingAnswerRules.ts` |
| Saving an answer and the form's context | `src/lib/crm/meetingAnswer.ts` |
| Route | `GET`/`POST /api/crm/records/:id/meeting-outcome` (the old `{ outcome }` body still works) |
| Schema migration | `scripts/add-meeting-answers.ts` |
| Notes prompt | `meetings/call-notes` (`suggestedAnswer`). After deploying, push it with `bun run scripts/seed-langfuse-prompts.ts --org <id> --update` |

The 117 Demo done leads from before were left as they are (user's choice,
8 Dec).

**17 Dec 2026:** "Demo done" was renamed "Meeting done" (key `demo_done`
kept), and Pre-demo's own "Meeting Done", which only handed off to it, was
archived (`scripts/rename-demo-done-to-meeting-done.ts`). The 126 leads there
stayed where they were; nothing was sent.
