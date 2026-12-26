# From positive reply to attended demo: best practices and benchmarks (B2B SaaS, with AI-outreach handoffs)

Scope note: most numbers in this space come from vendors that sell scheduling, routing or conversation-intelligence software (Chili Piper, RevenueHero, Calendly, Gong, Qualified, Default). They are marked [vendor]. Very few datasets disclose their samples, and none of the studies found here is specific to D2C/ecommerce buyers. Research done 4 Dec 2026.

## 1. Speed-to-lead: how fast to respond after a positive reply or inbound request

### Takeaway
Every dataset points the same way: the odds of reaching and qualifying a lead fall sharply within minutes to hours. But the famous multipliers come from phone-call datasets of inbound web leads from 2007–2012, not from replies to cold email. Most companies are still slow, so simply being fast stands out.

### Cited Findings
- **MIT / InsideSales "Lead Response Management" study (Oldroyd, 2007):** >15,000 web leads, ~100,000 dial attempts, 6 companies. Calling at 5 minutes vs 30 minutes was associated with ~100x higher odds of contact and ~21x higher odds of qualification. "Qualification" was defined by each company. The study says it "did not address close ratios." InsideSales funded it [vendor-funded]. — [ivristech review of 14 studies](https://ivristech.com/speed-to-lead-statistics/), [original PDF](https://25649.fs1.hubspotusercontent-na2.net/hub/25649/file-13535879-pdf/docs/mit_study.pdf)
- **HBR, "The Short Life of Online Sales Leads" (Oldroyd, McElheran, Elkington, March 2011):** audit of 2,241 US companies.
  - Speed: 37% responded within 1 hour, 16% in 1–24 h, 24% took >24 h, 23% never responded. Among those that answered within 30 days, the average response time was 42 hours.
  - Odds: firms that contacted a lead within an hour were ~7x as likely to qualify it (a meaningful conversation with a decision-maker) as firms that waited an hour longer, and >60x as likely as firms that waited 24 h or more.
  - Sources disagree on whether the 7x/60x figures come from the 2,241-company audit or from a separate 1.25M-lead dataset.
  - "47 hours" is a misquote with no primary source.
  - [HBR](https://hbr.org/2011/03/the-short-life-of-online-sales-leads); [BYU ScholarsArchive record](https://scholarsarchive.byu.edu/facpub/9711); [ivristech](https://ivristech.com/speed-to-lead-statistics/)
- **Velocify/Leads360 (2012):** ~3.5M leads, 400+ companies. A call within 1 minute converted 391% better than the dataset average (not "391% better than 2 minutes"; 2 minutes was itself +160% vs the same baseline) [vendor]. — [ivristech](https://ivristech.com/speed-to-lead-statistics/)
- **InsideSales/XANT (2021 infographic):** 5.7M leads, 400+ companies, 3 years. 77% of leads got no response, and conversion was 8x higher within 5 minutes than at 6+ minutes. No methodology is given [vendor]. — [infographic](https://www.insidesales.com/wp-content/uploads/2021/02/infographic_LeadRespMgmt2021.pdf) via [ivristech](https://ivristech.com/speed-to-lead-statistics/)
- **Drift (2017):** 433 B2B SaaS companies. 7% responded within 5 minutes, and 55% had not replied within 5 business days [vendor]. — [Salesloft/Drift](https://www.salesloft.com/resources/blog/lead-response-survey)
- **Chili Piper response-time tests [vendor]:**
  - 2022: only 7% of B2B software vendors answered a demo request in under 60 s, and responders averaged 4 h 50 m. Sample not disclosed. — [Chili Piper 2022](https://www.chilipiper.com/article/chili-insights-vendor-response-time)
  - 2023, top 100 B2B SaaS companies: 35% did not answer a demo request by email at all, and 97% of those had no calendar scheduler. — [Chili Piper 2023](https://www.chilipiper.com/post/b2b-buying-journey-report)
  - 2025 repeat of the same test: non-response fell to 16%. The company list changed between years, so the trend is only indicative. — [Chili Piper 2025](https://www.chilipiper.com/post/2025-b2b-buyer-first-report)
- **RevenueHero mystery shop (March 2024):** demo requests sent to 1,000 B2B SaaS sites, 365 replies.
  - 63.5% never responded, and responders averaged 1 d 5 h.
  - The spread was wide: 172 replied in <2 min, 12 took over a week.
  - 60% of replies were automated. Automated replies averaged 17 h 20 m, manual ones 2 d 3 h [vendor].
  - [RevenueHero](https://www.revenuehero.io/blog/b2b-lead-response-times); [Marqeable summary](https://www.marqeable.com/blog/demo-no-show-rate-benchmarks/)
- **Workato (published 2026):** 114 B2B companies. Personalised email replies averaged 11 h 54 m, and only one company replied within 5 minutes. Companies with a lead-routing tool averaged 3 h 32 m vs ~13 h without one (an association, not proof the tool caused it) [vendor]. — [Workato](https://www.workato.com/the-connector/lead-response-time-study/)
- **Salesloft/Drift (Jan 2024):** 41% of meetings were booked outside 9–5 [vendor]. — [Marqeable](https://www.marqeable.com/blog/demo-no-show-rate-benchmarks/)
- **Ascend2/Verse (2020, survey of 277):** respondents estimate 44% of leads arrive outside business hours. These are self-reported figures, and self-reported speed runs faster than observed speed. — [ivristech](https://ivristech.com/speed-to-lead-statistics/)
- **Replies to cold outreach specifically:** a practitioner guide sets a target of under 5 minutes from positive reply to handoff. — [explainx ai-sdr skill](https://explainx.ai/skills/tech-leads-club/agent-skills/ai-sdr)
- **ProspectAI [vendor blog, data not disclosed]:**
  - teams that answer a positive reply within minutes convert 30%+ of them into booked meetings
  - a good outcome is 15–25% of positive replies becoming booked calls, or 1–3% of delivered sends
  - [ProspectAI](https://prospectai.co/resources/insights/cold-email-meeting-booked-rate-benchmark-2026)

### Inferences
- A positive reply to cold outreach is weaker intent than a demo-form fill, so the 21x/100x multipliers should not be quoted as if they apply to it. The direction (decay within hours) is consistent enough to justify a minutes-level SLA.
- The automated vs manual gap in RevenueHero's data suggests an instant, human-sounding acknowledgement that offers times captures most of the speed benefit when a person isn't available. That is the AI-drafted-reply case.
- Out-of-hours reply handling matters: an estimated 41–44% of meetings or leads fall outside working hours.

### Gaps
- No primary study measures speed-to-response specifically for positive replies to cold email or LinkedIn outreach (as opposed to inbound forms).
- No 2021–2026 independent (non-vendor) study with a disclosed sample.

## 2. Demo booking: booking links vs proposed times, instant booking, qualification, follow-ups

### Takeaway
Weak, vendor-sourced evidence favours naming two or three specific times, or one-click times, over a bare calendar link in a cold thread. A link is fine once someone has said yes or asked for one. Instant booking at the moment of intent produces the highest booking rates. Qualify lightly before booking: heavy pre-booking qualification costs bookings, while capturing the key fields protects the AE's time.

### Cited Findings
- **Chili Piper test (published Aug 2018):** ~50 emails with a calendar link vs ~50 with suggested one-click times. The link arm produced 1 booking ("1.9%"); suggested times produced "13x" as many bookings. Tiny sample, no significance testing, the seller of the scheduling tool ran it [vendor]. — [Chili Piper](https://www.chilipiper.com/article/suggested-times-vs-link-to-calendar)
- Practitioner and vendor blogs repeat the same direction without data:
  - a bare link reads as automated
  - offering 2–3 times beats a link
  - when the prospect says "send me times", reply with the link right away
  - [Growtoro](https://growtoro.com/blog/cold-email-reply-handling-yes-to-meeting-playbook); [Schedulee](https://schedulee.com/blog/scheduling-link-cold-outreach-what-sales-reps-do-instead/); [The Outbound Game](https://theoutboundgame.com/how-to-respond-to-cold-email-replies/); [Instantly](https://instantly.ai/blog/meeting-scheduling-email-guide-for-cold-outreach-2026/)
- **Chili Piper 2025 Form Conversion Benchmark:** ~4M form submissions from its own customers. 14.1% were disqualified, and 66.7% of qualified submissions booked a meeting with instant scheduling, vs ~30% cited as the industry average for standard follow-up [vendor install-base data]. — [Chili Piper](https://www.chilipiper.com/post/form-conversion-rate-benchmark-report); [ivristech](https://ivristech.com/speed-to-lead-statistics/)
- **Qualified Piper customers [vendor case material]:**
  - Cin7: 81% of meetings offered by the AI SDR were booked, vs ~70% for the demo form
  - Demandbase: web-booked meetings roughly tripled and lead-to-meeting conversion rose 30%
  - [Qualified](https://www.qualified.com/plus/articles/how-to-integrate-piper-into-your-team)
- **Indian B2B context [vendor blog]:** a casual WhatsApp scheduling message ("does Tuesday 4pm work?") instead of a calendar link is claimed to give a "3x higher meeting confirmation rate". — [RapidSales](https://www.rapidsales.ai/blog/whatsapp-message-templates-b2b-sales-india)
- **Qualification frameworks:**
  - Winning by Design's SPICED (Situation, Pain, Impact, Critical Event, Decision) is meant to be captured as structured notes that carry through the internal handoffs. — [WbD SPICED blueprint PDF](https://winningbydesign.com/wp-content/uploads/2022/04/Winning-by-Design-Blueprint-The-SPICED-Framework.pdf); [WbD SPICED across the customer journey](https://winningbydesign.com/resources/blueprints/spiced-across-the-customer-journey/)
  - Default recommends storing qualification fields (MEDDICC, SPICED or BANT) as structured CRM fields, and making key fields mandatory before a handoff counts as complete. A community tip quoted there: making the fields mandatory "forces them to ask the right qualifying questions instead of just booking anything that breathes." — [Default](https://www.default.com/post/sdr-to-ae-handoff)
- **GitLab** separates a pre-qualified Initial Qualifying Meeting (set by an SDR/BDR) from a Sales Accepted Opportunity, which the AE confirms after discovery. — [GitLab GTM](https://handbook.gitlab.com/handbook/sales/field-operations/gtm-resources/); [GitLab Mid-Market First Order](https://handbook.gitlab.com/handbook/sales/commercial/first-order)

### Inferences
- For a founder-led team the decision is mostly one of friction:
  - "Interested, tell me more": reply fast and propose two concrete times, ideally one-click, with a link as the fallback.
  - "Send me a link": send it immediately.
- Pre-booking qualification should be one or two questions (fit and why-now). Full SPICED belongs in the call.

### Gaps
- No controlled, non-vendor study comparing a link with proposed times after a positive reply.
- No sourced data found on the number of follow-ups needed to turn a positive-but-unbooked reply into a booking. Practitioner opinion exists, but nothing with numbers turned up in the searches.

## 3. No-shows: benchmarks and tactics that reduce them

### Takeaway
The only measured B2B dataset puts no-shows at 6.5%: RevenueHero, 6,428 scheduler-booked meetings in one week of December 2024, likely biased low. Marketing software sat at 4.6%. Vendor estimates for typical or outbound-booked meetings range from 15% to 40%. The strongest levers are a short gap between booking and meeting, and reminders across channels including SMS/WhatsApp. The best causal evidence for reminders comes from healthcare trials.

### Cited Findings
- **RevenueHero No-Show Benchmark (bookings of the week of 2 Dec 2024):** 6,428 meetings across 15 industries; 4,895 completed (76.1%), 419 no-shows (6.5%) [vendor]. The page does not account for ~1,100 meetings (future or rescheduled).

  | Industry | No-show rate |
  |---|---|
  | Healthcare | 0% (0/179) |
  | Developer tools | 1.2% |
  | IT & security | 1.8% |
  | Data & analytics | 2.8% |
  | Marketing software | 4.59% (24/522) |
  | Real estate | 15.1% |
  | Education | 18.1% |

  — [RevenueHero report](https://www.revenuehero.io/reports/no-show-benchmark-december-02-2024)
- **Other vendor estimates (no disclosed samples):**
  - RevenueHero blog (Sept 2025): 20–40% industry average, <15% for high performers. — [RevenueHero](https://www.revenuehero.io/blog/what-is-a-no-show-rate)
  - Chili Piper: 20–35% of sales meetings. — [Chili Piper](https://www.chilipiper.com/article/how-to-handle-no-shows)
  - Naoma (self-described illustrative synthesis): outbound-sourced demos no-show 35–55% vs inbound 20–35%. — [Naoma](https://naoma.ai/en/blog/state-of-b2b-saas-demos-2026)
  - Leadbutton: average 15.9%, median 13.5%, 15–25% for cold-booked meetings; methodology unclear. — [Leadbutton](https://leadbutton.io/2026/10/05/sales-meeting-no-show-rate/)
  - Summary of all of the above: [Marqeable](https://www.marqeable.com/blog/demo-no-show-rate-benchmarks/)
- **Booking-to-meeting gap, show rate (GrowthSpree, June 2026; agency, method undisclosed, but the direction matches every other source):**

  | Gap | Show rate |
  |---|---|
  | Same day | 78–88% |
  | Next day | 68–78% |
  | 4–7 days | 48–58% |
  | 14+ days | 22–35% |

  Another source gives same-day bookings ~6.9% no-show vs ~23% for bookings 8+ days out. — [GrowthSpree](https://www.growthspreeofficial.com/blogs/b2b-saas-demo-show-rate-benchmarks-2026-by-source-day-of-week-time-to-demo-acv-vertical); [Marqeable](https://www.marqeable.com/blog/demo-no-show-rate-benchmarks/)
- **Reminders, independent healthcare evidence:**
  - Cochrane review (Gurol-Urganci et al., 2013; 8 RCTs, 6,615 participants): attendance rose from 67.8% with no reminder to 78.6% with text reminders, and to 80.3% with phone-call reminders, which cost more.
  - Guy et al. 2012 (18 studies): a summary effect of 1.48, and no significant difference between reminders sent 24, 48 or 72+ hours ahead.
  - [PubMed 24310741](https://pubmed.ncbi.nlm.nih.gov/24310741/); [Marqeable](https://www.marqeable.com/blog/demo-no-show-rate-benchmarks/)
- **Reminders, vendor and practitioner claims:**
  - Calendly (2020, internal): automated reminders cut no-shows 28% on average for sales users. — [Marqeable](https://www.marqeable.com/blog/demo-no-show-rate-benchmarks/)
  - Reply.io: SMS confirmations cut no-shows 30%+ vs email-only. — [via search summary; see mysterydemo compilation](https://www.mysterydemo.com/blog/saas-demo-no-show-statistics)
  - GrowthSpree: 24 h + 1 h + 15 min reminders give a 68–78% show rate vs 38–48% with none. — [GrowthSpree](https://www.growthspreeofficial.com/blogs/b2b-saas-demo-show-rate-benchmarks-2026-by-source-day-of-week-time-to-demo-acv-vertical)
  - A practitioner A/B test of 200 outbound demos reported a 38% no-show rate with one automated reminder vs 11% with a 4-touch "holding" sequence. Single, unreviewed test. — [Hyper](https://gethyper.ai/blog/reduce-demo-no-show-rate)
- **Other levers, all anecdotal or vendor-reported:**
  - Chris Walker (Refine Labs, quoted by Chili Piper): 99% first-meeting show rate with instant booking for qualified leads.
  - 30-minute slots are 12% more likely to be attended than 60-minute slots (Chris Orlob, relayed secondhand).
  - Wednesday show rate 64–74% vs Friday 42–52%.
  - 35–55% of no-shows can be recovered within 48 hours with a reschedule outreach.
  - [Marqeable](https://www.marqeable.com/blog/demo-no-show-rate-benchmarks/)
- **India / WhatsApp [vendor blogs, unverified]:**
  - An Indian B2B SaaS write-up: WhatsApp reminders at T-24 h and T-2 h lifted demo attendance from 67% to 89% (no-shows 38% to 14%). It recommends the demo-reminder workflow as the first WhatsApp use, as the "lowest risk, fastest payback." — [RichAutomate](https://richautomate.in/blog/whatsapp-for-b2b-saas-lead-nurture-india-2026)
  - Indore, 12 clinics: no-shows fell from 31% to 10% after WhatsApp Business API reminders (healthcare, vendor-cited). — [Kraya](https://blog.kraya-ai.com/whatsapp-appointment-reminder)
  - Template guidance: a day-before message, a 15-minutes-before message, and a no-show recovery message ~5 minutes after a missed start. — [Kraya](https://blog.kraya-ai.com/whatsapp-appointment-reminder)
  - [RapidSales](https://www.rapidsales.ai/blog/whatsapp-message-templates-b2b-sales-india)
- **SMS read speed:** SimpleTexting's Jan 2026 survey of 1,000 US consumers found 74% check a text within 5 minutes [vendor]. — [Marqeable](https://www.marqeable.com/blog/demo-no-show-rate-benchmarks/)

### Inferences
- For outbound-sourced demos, assume a 15–35% no-show baseline until your own data says otherwise. The 6.5% figure reflects inbound, scheduler-booked meetings.
- **Highest-leverage moves for a small team:**
  - offer slots within 24–48 hours
  - 30-minute slots
  - a personal confirmation message right after booking, ideally with one prep question or a relevant asset
  - a reminder on the channel the prospect actually uses (WhatsApp for Indian D2C founders) 24 h and ~1–2 h before
  - a reschedule message within minutes of a no-show
- Healthcare RCTs suggest reminder timing (24 h vs 48 h) matters less than sending one at all.

### Gaps
- No independent B2B SaaS no-show dataset with a disclosed method, split by source (outbound vs inbound) or lead time.
- No measured data on confirmation calls in B2B (only healthcare phone-reminder evidence).
- No data on pre-demo value content or calendar holds specifically.
- No data specific to Indian or D2C buyers beyond vendor blogs.

## 4. When the prospect asks to be called or gives a phone number

### Takeaway
No dataset was found that measures "prospect gave a number" handling or compares phone with async booking after a reply. Practice guidance treats it as the hottest signal: route it to a human immediately with a call task and an SLA measured in minutes, and send a short written follow-up after the call. The lead-response studies (questions 1 and 5) are phone-call studies, which indirectly supports calling fast.

### Cited Findings
- The MIT/InsideSales and Velocify speed-to-lead findings are about calling web leads: a call at 1–5 minutes gave much higher contact and qualification odds. — [ivristech](https://ivristech.com/speed-to-lead-statistics/)
- Routing practice:
  - auto-create the follow-up task at handoff
  - notify instantly via CRM plus Slack/email
  - an SLA measured in hours, with escalation (manager alert or reassignment) when it is missed
  - track time to first contact, since delays are linked to lower show rates and lower meeting-to-opportunity conversion
  - [Default](https://www.default.com/post/sdr-to-ae-handoff)
- Phone works best after the prospect has been warmed up by email/LinkedIn [vendor blog]. — [lemlist](https://www.lemlist.com/blog/cold-email-follow-up)
- Martal cites Gong benchmarks [secondhand, vendor]: opening with a call can double email reply rates, and a voicemail roughly doubles the chance of an email reply. — [Martal](https://martal.ca/cold-email-follow-up/)
- After a connected call, send the follow-up email within 15 minutes (Tomba) or within 2 hours (Martal). — [Tomba](https://tomba.io/blog/follow-up-email-after-cold-call); [Martal](https://martal.ca/cold-email-follow-up/)
- In Qualified's AI SDR deployments, a buyer typing "human, please" makes a human SDR step in instantly (Quickbase). — [Quickbase case via search](https://www.qualified.com/customers/quickbase)
- Demandbase alerts a human SDR when a tier-one account engages. — [Qualified](https://www.qualified.com/plus/articles/how-to-integrate-piper-into-your-team)

### Inferences
- Treat "call me" or a shared phone number as a separate hot-lead state:
  - an immediate notification to the founder
  - a call task due in minutes during the prospect's working hours, or a time proposed if outside them
  - stop automated sequences and AI auto-replies on that thread
  - a short message right away ("Calling you in 10 minutes / what time suits today?") so the prospect isn't left waiting
  - log the call outcome to keep the CRM stage accurate
- In India, a WhatsApp message to the shared number before calling (an "is now a good time?" ping) is common practice. This rests only on the vendor blogs in section 3, with no measured data.

### Gaps
- No conversion data comparing phone with async (email/link) booking after a positive reply.
- No data on Indian phone preference in B2B SaaS buying beyond vendor blogs.

## 5. SDR→AE handoff: notes, entry and exit criteria, SLAs, accepted-lead stage, ownership

### Takeaway
Mature teams define an observable acceptance moment (a Sales Accepted Lead or Opportunity) and require structured handoff fields: problem in the prospect's words, why now, stakeholders, current tools, objections, and the agreed first-call goal. They set an AE first-touch SLA in hours, with escalation when it is missed, and route by deterministic rules. In founder-led sales, the same discipline applies to the handoff from automation to founder.

### Cited Findings
- **GitLab:**
  - A Sales Accepted Opportunity is one Sales agrees to pursue after an Initial Qualifying Meeting.
  - Ownership moves to the AE once the qualification details are on the opportunity and the intro call is confirmed.
  - The AE validates the SDR's information in discovery and moves the opportunity to Stage 1 only with SAO criteria met, an Amount filled in and an agreed next step.
  - Otherwise it goes to "9-Unqualified".
  - Only activity logged in Salesforce counts.
  - [GitLab GTM resources](https://handbook.gitlab.com/handbook/sales/field-operations/gtm-resources/); [GitLab Commercial opp stages](https://handbook.gitlab.com/handbook/sales/commercial/comm-sales-opp-stages/); [GitLab SDR RoEs/KPIs](https://handbook.gitlab.com/handbook/marketing/sales-development/roe-kpis-faq/)
- **Default's handoff fields:**
  - qualification framework fields as structured data
  - business problem in 1–2 sentences in the prospect's words
  - why now / trigger
  - stakeholders (or an explicit "unknown")
  - persona and role
  - use case and desired outcome
  - objections and constraints
  - buying signals
  - current solution and timeline
  - confirmed vs open items
  - agreed next step and first-call goal

  Default's process rules:
  - the handoff stays with the SDR if required fields are missing
  - define the acceptance moment and a maximum acceptance window
  - track the acceptance rate
  - route by territory/segment, then account ownership history, then priority (intent, inbound/outbound, target accounts)

  [Default](https://www.default.com/post/sdr-to-ae-handoff)
- **Rework / SaleHive guidance:**
  - "As soon as possible" is not an SLA.
  - Tie the SLA to handoff timing, e.g. same day for morning handoffs.
  - "Accepted" should mean the AE updated the owner and made first touch within the SLA, not merely that the AE didn't reject it.
  - AEs accept or reject within the SLA, with documented reasons.
  - [Rework](https://resources.rework.com/guides/sales-process/sdr-ae-handoff); [SaleHive](https://saleshive.com/blog/sdr-to-ae-handoff-qualified-meeting-process)
- **Winning by Design:** the SPICED notes matrix (Situation, Pain, Impact, Critical Event, Decision) is the handoff artefact, reused for later handoffs to implementation and for deal inspection. — [WbD SPICED across the customer journey PDF](https://winningbydesign.com/wp-content/uploads/2022/05/Winning-by-Design_Blueprint_SPICED-Across-the-Customer-Journey.pdf)
- **Sourcegraph handbook:** the SDR sets the initial meeting, and the handoff completes when the AE follows up by email (a warm-intro pattern). — [Sourcegraph SDR team](https://handbook.sourcegraph.com/sales/sdrteam)
- **Scale Venture Partners** publishes an SDR-qualified-lead definition and handoff guide. — [Scale VP](https://www.scalevp.com/resources/sdr-qualified-lead-definition-handoff)
- **John Barrows** sets out a handoff process for each transition in B2B sales. — [jbarrows](https://blog.jbarrows.com/blog/sales-handoff/)
- **Chili Piper** has a handoff guide. — [Chili Piper handoff](https://chilipiper.com/post/handoff)

### Inferences
- For a founder-led team with AI outreach, the "SDR" is the automation and the "AE" is the founder. The useful parts are:
  - a defined "accepted" state, reached when the founder has read the brief and sent a personal touch
  - an SLA (minutes during hours, first thing next morning otherwise)
  - an auto-generated brief: the prospect's words, store context such as platform, GMV signals and current tools, the objection, and the proposed first-call goal
  - deterministic ownership, in case there is ever more than one human

### Gaps
- No benchmark values found for handoff acceptance rates or AE first-touch times.
- Pod vs round-robin vs founder-led outcomes are not quantified in any source found.

## 6. AI SDR → human handoff: vendor and practitioner guidance; failure modes

### Takeaway
Vendors and practitioners converge on human-in-the-loop: AI handles volume, research and first drafts, while humans own ambiguous or high-value replies and everything after the booking, with instant notification and a full context summary. The documented failures are poor reply handling (generic templated answers, unmonitored queues), hallucinated personalisation, and the brand and platform risk of fully autonomous sending.

### Cited Findings
- **Qualified (Piper):**
  - Handoff rules, questions, tone and allowed content are configurable. Piper uses Salesforce to find the right rep and show their live calendar. Rep notifications (e.g. Slack) carry a lead summary. — [Salesforce on Salesforce](https://www.salesforce.com/salesforce-on-salesforce/agentic-presales-qualified-piper/); [BusinessWire 2024 launch](https://www.businesswire.com/news/home/20240416299521/en)
  - Piper "loops in human SDRs for only the highest priority engagements". Humans focus on top accounts and review transcripts to improve the AI. — [Qualified](https://www.qualified.com/plus/articles/how-to-integrate-piper-into-your-team)
- **11x:** reply handling is described as the weakest link in both 11x and Artisan. 11x has added "intent detection" to send low-confidence replies to human review (secondary source). — [Agentbrisk](https://agentbrisk.com/news/11x-artisan-ai-sdr-trend-2026/)
- **Failure modes (secondary or opinion sources):**
  - Ambiguous replies get a generic template response, or go to a human queue nobody monitors consistently. — [search summary of GTMLens/Agentbrisk](https://gtmlens.com/bp-why-ai-sdrs-fail-three-patterns/)
  - "The meeting booking should be the handoff, not the endpoint. The AI should handle everything up to that moment; the human should own everything after." — [Stackswap](https://stackswap.ai/what-is-human-augmented-ai-sdr)
  - Fully autonomous sending risks "an embarrassing reply sent to a real account". — [Stackswap](https://stackswap.ai/what-is-human-augmented-ai-sdr)
  - Alice (11x) and Ava (Artisan) reportedly sent messages naming companies that didn't exist and wrong titles (secondhand). — [Death to Cold Emails](https://deathtocoldemails.com/ai-sdr-post-mortem/)
  - Churn: 11x customers reportedly churned 70–80% within three months (TechCrunch, March 2025, as cited secondhand). AI SDR tools are estimated at 50–70% annual churn ("per UserGems data", secondhand). — [LinkedCamp](https://www.linkedcamp.com/blog/ai-sdr-churn-post-mortem-50-70-percent); [Leadgen Economy](https://www.leadgen-economy.com/blog/ai-sdr-cancellation-wave-failure-forensics/)
  - LinkedIn platform risk: Artisan was reportedly removed from LinkedIn (sources disagree on dates: late 2024 with reinstatement in Jan 2025, vs Dec 2025). — [search summaries of Agentbrisk/Death to Cold Emails](https://agentbrisk.com/news/11x-artisan-ai-sdr-trend-2026/)
- Practitioner target: under 5 minutes from positive reply to human handoff. — [explainx ai-sdr skill](https://explainx.ai/skills/tech-leads-club/agent-skills/ai-sdr)
- Chili Piper [competitor claim]: most AI SDR agents can't route, so teams buy routing software alongside them. — [Chili Piper AI inbound SDR](https://www.chilipiper.com/ai-inbound-sdr)

### Inferences
- **Handoff triggers worth implementing:**
  - a positive or meeting intent above a confidence threshold
  - any question about pricing, integration specifics or a contract
  - "call me", or a phone number shared
  - a referral to another person
  - low classifier confidence
- **At handoff:**
  - pause automation on the thread
  - notify instantly with a brief
  - let the AI draft, but have a human approve, unless the case is simple scheduling
- **Keep monitoring:** measure time-to-human, and watch for replies sitting in a queue (the most cited failure).

### Gaps
- No primary handoff documentation found from 11x, Artisan, Apollo, Regie.ai or Lavender. The vendor sites weren't fetched within budget, and the search results were secondary reviews.
- No quantitative comparison of AI-autonomous vs human-handled positive replies on meeting-booked or show rates.

## 7. Demo-to-next-step conversion, and how the demo should end

### Takeaway
Gong's call data ties discussing next steps on the call to roughly 4x higher close rates (20% vs 5%). Demo-to-opportunity "benchmarks" are mostly recycled blog figures (60–80%), and new-business win rates sit around 19–25%. End every demo with a specific next step booked on the calendar, ideally a mutual plan or a trial set up live. The mutual-action-plan data is vendor self-reported.

### Cited Findings
- **Gong Labs:**
  - close rates were 5% without a next-steps discussion vs 20% with one
  - feature-dumping's link to win rates was also reported (win rate falling from 26% to 5% as feature-dump duration rose from 0 to 500 s)
  - [Gong Labs next steps](https://www.gong.io/resources/labs/driving-next-steps-isnt-enough-this-is-what-really-moves-deals-forward/)
- **Gong demo analysis (67,149 demos):**
  - successful demos ran 30.5% longer (47 vs 36 min)
  - the demo should follow the topics raised in discovery
  - don't end without discussing next steps
  - talk ratio 65:35 in a successful demo, 46:54 in discovery
  - [Gong sales demos](https://www.gong.io/resources/labs/sales-demos/) [vendor]
- **Demo-to-opportunity:** commonly cited as 60–80%, with elite teams above 90% (saashero, repeated across blogs, no disclosed sample). Walnut's appointment-to-opportunity benchmark gives ~38%. One source found no 2025–2026 public benchmark with a disclosed sample for this step. — [SaaSHero](https://www.saashero.net/strategy/b2b-saas-demo-conversion-benchmarks/); [Reactin](https://www.reactin.io/blog/b2b-saas-funnel-conversion-benchmarks-2026)
- **Win rates:** Ebsta x Pavilion 2025 new-business win rate 19%, expansion ~45%. Another source gives 21% across all opportunities and 29% for qualified ones. — [Trumpet](https://www.sendtrumpet.com/blog-posts/what-is-a-good-sales-conversion-rate-and-how-to-calculate-it); [Zenitdata](https://zenitdata.com/blog/b2b-saas-win-rate-benchmarks-by-deal-size-stage-and-segment-2026/)
- **Mutual action plans (Trumpet, vendor self-reported):**

  | MAP state | Win rate |
  |---|---|
  | No MAP | 29% |
  | 6–10 completed steps | 84% |
  | 11–15 completed steps | 92% |
  | 30+ steps | back to 29% |

  — [Trumpet](https://www.sendtrumpet.com/blog-posts/what-is-a-good-sales-conversion-rate-and-how-to-calculate-it)
- **GitLab** requires an agreed next step before an opportunity advances out of qualification. — [GitLab Commercial opp stages](https://handbook.gitlab.com/handbook/sales/commercial/comm-sales-opp-stages/)

### Inferences
- For a Shopify/D2C SaaS with low ACV and a fast cycle, the strongest demo ending is to install the app or start the trial live on the call, then book a 15-minute check-in 3–7 days later before hanging up. This is a light MAP with a handful of dated steps (install, connect data, first result, decision date), not a 30-step plan.
- The MAP and next-step figures are correlational, and winning deals naturally have next steps, so treat them as a hygiene rule, not a proven causal lift.

### Gaps
- No D2C- or Shopify-app-specific demo-to-close benchmarks found.
- No independent data on doing the trial setup during the call vs after it.
