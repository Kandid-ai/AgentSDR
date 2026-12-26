# CRM Lifecycle / Pipeline Design and Post-Sale Retention, Expansion and Customer Marketing for SMB Merchant SaaS

Researched 4 Dec 2026. Context for the reader: ₹5,000/month is roughly US$57-60/month (about US$700/year ACV). That puts this product in the same price band as the average Shopify app (~$58-67/month, see below), and in the "low ARPA" buckets of every benchmark cited here. Most sources below are vendors, consultants or VCs; bias is flagged inline.

## 1. Pipeline design: lifecycle stage vs deal stage, multiple pipelines, the bowtie, and how CRMs model post-sale

### Takeaway
Use one **lifecycle stage** on the account or person (where they are in the relationship, which only moves forward) and separate **pipelines** for work with a different "definition of done": new business, onboarding/activation, and renewal/expansion. The Winning by Design bowtie gives the post-sale side the same rigor as the funnel (Onboard → Impact → Expansion, with volume, conversion and time per stage). For a small team the advice is to start with a few stages, write entry/exit criteria, give each stage one owner, and wait two to three months of data before setting targets.

### Cited Findings
**Lifecycle stage vs deal stage**
- HubSpot's default Lifecycle stage property has eight options in order: Subscriber, Lead, MQL, SQL, Opportunity, Customer, Evangelist, Other. "Opportunity" = associated with a deal; "Customer" = at least one closed deal; "Evangelist" = a customer who has advocated for you. Automatic updates only move the stage forward. Sub-states of SQL live in a separate Lead Status property (New, Open, In Progress, Open Deal, Unqualified, Attempted to Contact, Connected, Bad Timing). — [HubSpot KB: Use lifecycle stages](https://knowledge.hubspot.com/records/use-lifecycle-stages); Lead/MQL definitions supplemented by [Zapier](https://zapier.com/blog/lead-lifecycle-stages/)
- Practitioner consensus: the lifecycle stage describes the *person/company* and the deal stage describes the *opportunity*. Lifecycle is linear and holds across several deals. — [HubSpot Community: Tracking customer lifecycle with deals](https://community.hubspot.com/t/tracking-customer-lifecycle-with-deals/54046); [Medium/HQdigital](https://medium.com/@HQdigital/mapping-your-sales-process-101-hubspot-lifecycle-stages-lead-statuses-and-deal-stages-cb1419df1efa)

**When to use multiple pipelines**
- Make a separate pipeline only when the "definition of done" for a stage really changes between motions. Example: a renewal 60 days out may be 90% likely while a new-logo discovery is 10%. Mixing the two breaks forecasting. — [Resonate: sales pipeline examples](https://www.resonatehq.com/blog/sales-pipeline-examples) (consultant)
- Won deals should move out of the sales pipeline into a separate onboarding, delivery or customer-success pipeline. Success owns the lifecycle milestones after closed-won and can run onboarding, adoption, renewal and expansion pipelines. — [Pedowitz Group](https://www.pedowitzgroup.com/why-align-deal-pipelines-with-customer-lifecycle-stages) (consultant)
- Practitioners disagree about where onboarding belongs. Some model it as a deal pipeline ([Arrows: HubSpot onboarding pipelines](https://arrows.to/resources/hubspot-deal-pipelines-customer-onboarding-process/); Arrows sells onboarding software). Others use a Service Hub **tickets** pipeline owned by CS ([HubSpot Community: Using HubSpot for Customer Success](https://community.hubspot.com/t5/Tips-Tricks-Best-Practices/Using-HubSpot-for-Customer-Success/td-p/368036)).
- In HubSpot, the same stage name in two pipelines becomes two separate values tagged with the pipeline name. Multiple deal pipelines need a paid Sales Hub tier. — [HubSpot Community: multiple pipelines](https://community.hubspot.com/t/multiple-process-pipeline-management/99860)

**The bowtie (Winning by Design)**
- WbD calls the bowtie "the modern data model for recurring revenue," built to replace the funnel and bring acquisition, retention and expansion into one system. Key claims: "Impact, not value promises, drives renewals"; closed-loop feedback speeds up learning. — [WbD: Bowtie Standard](https://winningbydesign.com/resources/research/bowtie-standard/) (full 46-page PDF: [The Bowtie Standard](https://winningbydesign.com/wp-content/uploads/2026/01/The-Bowtie-Standard.pdf))
- Stages: Awareness → Education → Selection → (Mutual) Commit → Onboard → Impact (the Standard calls stage 6 "Retention & Adoption") → Expansion. The Standard adds a Prioritization checkpoint between Education and Selection. — [Rework: The Bowtie Model](https://resources.rework.com/libraries/revenue-operations/bowtie-model)
- Metrics per stage from the same Rework summary. The VM/CR numbering below follows WbD's convention but was mapped by me onto Rework's per-stage table. Rework does not use the labels itself.
  - Volume/health: leads by source (Awareness); engagement per account (Education); pipeline coverage (Selection); % of deals with success criteria recorded (Commit); onboarding tasks overdue (Onboard); product usage/health score (Impact); expansion pipeline and NRR (Expansion).
  - Conversion: signal→known lead; lead→qualified opp; opp→closed-won; closed-won→complete handoff; customers reaching activation; customers hitting their stated outcome; renewal/expansion rate.
  - Time: first touch→first conversation; days in stage; sales cycle; signature→kickoff; **time to first value**; time to outcome; trigger→expansion deal. Time to first value is the right-side counterpart of sales-cycle length, and NRR is the counterpart of win rate.
  — [Rework: The Bowtie Model](https://resources.rework.com/libraries/revenue-operations/bowtie-model)
- Conversion rates are computed from adjacent volume metrics (e.g. CR1 = VM2/VM1). Time metrics measure how long volume takes to move from one stage to the next. — [Drivetrain: bowtie funnel metrics](https://www.drivetrain.ai/post/essential-saas-bowtie-funnel-metrics) (search snippet only, not fetched)
- Implementation advice (Rework):
  - Map your current CRM stages to the seven. The left side is usually detailed; the right side is often a single "customer" field.
  - Give each stage one named owner, not a committee.
  - Write entry and exit criteria (e.g. entering Onboard needs a signed contract and a named champion).
  - "Fix Commit first": closed-won requires buyer goals, contacts, promised timeline and custom commitments on the record.
  - Add right-side fields: activation date, time to first value, outcome achieved, health score, renewal date, expansion trigger.
  - Set handoff SLAs and review both sides monthly.
  - Leave targets blank for two to three months.
  - Don't add stages until the seven work. A small team can run a simple funnel with one person owning post-sale outcomes.
  — [Rework](https://resources.rework.com/libraries/revenue-operations/bowtie-model)

**How CRMs model post-sale**
- **HubSpot**:
  - The customer success workspace (Service Hub Pro/Enterprise, needs a Service seat) lets CSMs manage their book of business.
  - Health scores are built from properties and tracked events. Turning them on creates "Health score" and "Health status" properties that update automatically.
  - The workspace shows renewal and expansion context, but a renewal pipeline is usually a separate deal pipeline you build yourself.
  — [HubSpot: Customer success management](https://www.hubspot.com/products/service/customer-success-management); [HubSpot blog: customer success CRM](https://blog.hubspot.com/service/customer-success-crm). The tier split (Pro vs Enterprise for custom scoring) is inconsistent across HubSpot pages.
- **Attio**:
  - The sales-led guide describes moving deals from Sales to CS "with deal context, implementation tasks, and automated intro emails with an onboarding workflow."
  - The PLG guide describes playbooks triggered by onboarding progress, product usage and account engagement.
  — [Attio: sales-led](https://attio.com/help/reference/industry-guides/sales-led); [Attio: PLG](https://attio.com/help/reference/industry-guides/plg)
- **Pipedrive**: "When a deal closes, all sales insights transfer into customer success pipelines." — [Pipedrive: Customer success management](https://www.pipedrive.com/en/crm/solutions/customer-success-management)
- **Generic (Salesforce SMB blog)**: an onboarding template is a repeatable framework from contract signing to first win. Trigger a pre-onboarding sequence the moment a deal closes. — [Salesforce: free customer onboarding template](https://www.salesforce.com/blog/small-business/free-customer-onboarding-template/)

### Inferences
- For a small merchant-SaaS team, a workable minimum looks like this:
  - **Lifecycle on the company**: Lead → Opportunity → Onboarding → Active → At-risk → Churned, plus an Advocate flag.
  - **Three pipelines**:
    1. Sales: qualified → demo → trial/installed → won/lost.
    2. Onboarding, with exit = first value: installed → configured → first value reached.
    3. Retention/expansion, with records created by triggers (at-risk, upgrade signal, renewal for annual plans) instead of every account sitting in it.
  - Each stage has one owner and a few automatic tasks.
- At ~$60/month ARPA the Commit and Onboard stages carry most of the weight. The Selection stage is short (self-serve install), so most of the funnel's volume and leakage sits right of center.

### Gaps
- The official WbD definitions of VM1-VM7, CR and Δt, and any WbD benchmark conversion rates, are only in the PDF, which returned as images. Not verified.
- No primary documentation for Close's or Salesforce's renewal/CS objects was retrieved (Close results covered sales-team onboarding only).

## 2. Retention for SMB / merchant SaaS: churn benchmarks, signals, health scores, save plays, tech-touch vs human-touch

### Takeaway
Plan on about **2.5-5% monthly logo churn** for an app at this price. Strong sticky apps reach about 1-2%. Most Shopify categories lose 40-67 merchants for every 100 they gain each year, and NRR above 100% is rare under ~$25-50 ARPA. Churn is mostly decided in the first 7-90 days, so the best retention lever is activation (first value in week 1). Then come behavior-triggered nudges and value receipts before billing. Human outreach goes only to critical accounts. At this ACV, retention has to be tech-touch: one CSM per 100-250 accounts only pays at roughly $1M+ ARR per CSM.

### Cited Findings
**Benchmarks: SMB SaaS overall**
- **ChartMogul 2024** (2,500+ SaaS businesses, H1 2021-2024, published 3 Sep 2024; ARPA cuts exclude companies under $300K ARR):
  - For $25-500 ARPA, "reaching NRR ≥100% has become more challenging"; only top-quartile higher-ARPA segments reach ≥100%.
  - Companies with 12K+ subscribers typically had NRR of 76%; only 6% of them reach ≥100%.
  — [ChartMogul: The New Normal for SaaS](https://chartmogul.com/reports/saas-retention-the-new-normal/) (vendor, but a large anonymized dataset)
- **ChartMogul, ARPA under $10/month**: top-quartile NRR 65.1% ([TechCrunch republishing ChartMogul](https://techcrunch.com/?p=2528483)). Only 2.7% of such businesses had NRR >100%, vs 41.1% of those with ARPA >$500 ([ChartMogul SaaS Retention Report 2023](https://chartmogul.com/saas-retention-report/)). Only 5.3% of them have gross retention >85% ([ChartMogul reports index](https://www.chartmogul.com/reports)).
- **ChartMogul, annual plans**: "Retention is typically more challenging for SaaS products with a lower ARPA, but locking customers into annual deals (typically with an incentive) helps mitigate and prevent churn." Companies at ~$25 ARPA mix monthly and annual billing to stabilize churn. — [ChartMogul SaaS Billing Report 2025](https://chartmogul.com/reports/saas-billing-report/)
- **Recurly** (July 2026 network data, sample size not stated):
  - SaaS median churn 3.22% (2.16% voluntary, 1.06% involuntary).
  - By ARPC: $10-25 = 4.29% (1.30% involuntary); $25-50 = 3.84% (1.11%); $50-100 = 3.15% (2.41% voluntary / 0.74% involuntary); $100-250 = 2.87%.
  - The page labels these "annual" and its text and charts disagree (3.04% vs 3.22%).
  — [Recurly: churn rate benchmarks](https://www.recurly.com/research/churn-rate-benchmarks) (billing vendor)
- **Lenny's Newsletter (with Elena Verna)**:
  - Monthly churn for B2B SMB/mid-market: good is 2.5-5%, great is under 1.5% ([Lenny: monthly churn benchmarks, 2022](https://www.lennysnewsletter.com/p/monthly-churn-benchmarks)).
  - Land-and-expand SMB/mid-market NRR: ~90% good, ~110% great.
  - SMB/mid-market user retention: ~60% good, ~80% great.
  — [Lenny: What is good retention](https://www.lennysnewsletter.com/p/what-is-good-retention-issue-29)
- **SaaS Capital 2025** (private B2B survey, published 18 Sep 2025):
  - Median NRR 101% and GRR 91% overall.
  - ACV $25-50K: NRR median 102% (top quartile 111%, bottom quartile 97%).
  - ACV <$250K: GRR ~91% vs 95% above $250K.
  — [SaaS Capital: good retention rate](https://www.saas-capital.com/blog/good-retention-rate-for-saas-company/); [2025 research brief PDF](https://www.saas-capital.com/wp-content/uploads/2025/09/RB32WS1-2025-B2B-SaaS-Retention-Benchmarks.pdf) (the sub-$10K ACV bands are in charts I could not read)

**Benchmarks: Shopify apps specifically**
- **Barn2 / Store Leads** (814 apps in 11 categories, 1 Sep 2025-31 Aug 2026, pulled 3 Oct 2026, published 1 Dec 2026). Merchants lost per 100 gained:

  | Category | Lost per 100 gained |
  |---|---|
  | Pre-orders | 67 |
  | Checkout | 56 |
  | Wholesale/B2B | 56 |
  | Shipping | 55 |
  | Product options | 51 |
  | Returns | 50 |
  | Bundles | 49 |
  | Reviews | 49 |
  | Subscriptions | 45 |
  | Email | 44 |
  | Digital products | 42 |
  | Top-100 apps (benchmark) | 40 |

  - Size-matched check (510 apps with 200-5,000 stores): pre-orders and checkout rise to 74.
  - The author's calculation gives 27%/year ≈ 2.6%/month.
  - 23 apps listed for sale reported losing 3-5% of customers a month.
  - Store Leads only sees storefront-visible apps, not admin-only ones.
  — [Barn2: Which Shopify app categories lose customers fastest?](https://barn2.com/?p=712929) (app developer, transparent method)
- **Barn2 uninstall reasons** (427 merchants, its discount app, May-Aug 2026): testing multiple apps 49%, not using it 24%, cost 10%, not working 6%, doesn't meet needs 6%, store closing 4%. — [Barn2](https://barn2.com/?p=712929)
- **Taylor Sicard** (consultant; labelled "directional," no dataset or n given):
  - The average Shopify app loses ~30% of its revenue base a year; strong apps lose under ~8%.
  - Monthly: ~2-4% early stage, ~1-2% mature, sustained >5% = product-market-fit problem. Strong NRR is 110-130%+.
  - Measure on a trailing 12 months or the same month year over year, because of seasonality (apparel, gifting, holiday).
  — [Taylor Sicard: Shopify app churn benchmark](https://taylorsicard.com/blog/shopify-app-churn-benchmark)
- **Letsmetrix**: the share of apps removed from the store rose from ~2.3% to ~5.9% in a quarter; survival rate ~77%; median abandonment age fell from 716 to 567 days. — [Shopify dev community post citing Letsmetrix, 15 Oct 2026](https://community.shopify.dev/t/shopify-app-removals-doubled-to-5-9-of-the-store-last-quarter-but-the-survival-rate-went-up/38614) (app-level, not merchant-level)
- **Craftberry figures, cited by Sicard** (no n given):
  - ~2.8% monthly install churn across the App Store (~452,000 install/uninstall events a month, StoreLeads).
  - Average app price ~$58-67/month.
  - Funnel: ~19% of listing visits install, ~30% of installs start a trial, ~2% of visits become paid.
  - Opt-out trials convert ~48.8% vs ~18.2% opt-in (mobile app data).
  — [Taylor Sicard: 90-day save playbook](https://taylorsicard.com/blog/shopify-app-churn-90-day-save-playbook)
- **Marmeto** attributes "under 5% ideal, under 9% manageable" to Shopify, but gives no citation, and I could not verify it. Marmeto also says ~14% uninstall within 24 hours. — [Marmeto](https://marmeto.com/blogs/elevate/customer-health-score-shopify-saas-apps) (agency)
- **Billing complaints** appear in 18.7% of 1-2 star Shopify app reviews. — [Shopify Community post](https://community.shopify.com/t/billing-complaints-show-up-in-18-7-of-1-and-2-star-shopify-app-reviews/673928) (vendor author)

**Leading churn signals and timing**
- Churn timing figures (Shno 2026, SubJolt 2026; vendor data, no n):
  - 60-70% of annual SaaS churn is set in the first 90 days, and ~75% of churners go quiet in week one.
  - Reaching first value in under 7 days cuts churn ~50%.
  - Usage falls ~41% in the quarter before cancellation.
  — via [Taylor Sicard 90-day playbook](https://taylorsicard.com/blog/shopify-app-churn-90-day-save-playbook)
- Signal list (Sicard):
  - Never got past setup.
  - Used, got results, then left (price, positioning or competition).
  - About 10 days of non-use vs 90 days of genuine use.
  - Falling volume under usage-based pricing.
  - A spike off the seasonal pattern.
  - High gross churn hidden by NRR >100%.
  — [Taylor Sicard](https://taylorsicard.com/blog/shopify-app-churn-benchmark)
- Signal list (Marmeto):
  - "Net contraction is the strongest single predictor."
  - Downgrades are "churn rehearsing."
  - Failed or paused charges.
  - Plan mismatch: merchants on the wrong plan for their volume churn in both directions.
  - "An unresolved issue followed by silence is the classic pre-uninstall pattern."
  - Risk peaks in the first 30 days and again when the store's growth plateaus.
  - A score drop from 85 to 65 in two weeks "needs attention."
  — [Marmeto](https://marmeto.com/blogs/elevate/customer-health-score-shopify-saas-apps)

**Health score inputs (Shopify-app specific)**
- Suggested weights, recalculated daily: revenue movement 30%; plan behavior 20%; support activity and sentiment 20%; review status 15%; tenure/onboarding completion 15%.
- Bands and actions:
  - Critical 0-40: direct human outreach, setup help, check tickets and failed charges.
  - At-risk 41-70: automated re-engagement, feature education, in-app nudge.
  - Stable 71-79: monitor.
  - Healthy 80-100: ask for a review, flag for upsell or testimonial.
  - The article also uses a different 80/50 scheme elsewhere.
- Usage of the core value metric is absent from Marmeto's weights. Sicard's instrumentation list puts it first (core value metric per merchant, first value moment, day-7 return, Billing API charge events).
— [Marmeto](https://marmeto.com/blogs/elevate/customer-health-score-shopify-saas-apps); [Taylor Sicard](https://taylorsicard.com/blog/shopify-app-churn-90-day-save-playbook)

**Save plays (90-day playbook)**

| Window | Goal | Tech-touch | Human |
|---|---|---|---|
| Week 1 | First value | Pre-filled defaults, sample data, deep-linked setup | Offer to configure for them |
| Weeks 2-4 | Habit | Introduce one second use case | — |
| Days 30-60 | Prove ROI before the charge | In-app value summary, monthly "value receipt" near billing date | Check in on cooling accounts |
| Days 60-90 | Rescue | Behavior-triggered touchpoints | Human-sent "what changed?" on zero usage |

- Triggers: no value by day 5; silent by weeks 2-3; usage down at days 45-60; zero usage at days 60-90.
- Rules: trigger on behavior, not the calendar; "lead with usefulness, not a discount"; hold price only as a last resort.
- Sicard argues discounts, save flows and win-back emails move churn only slightly. Raising the entry price filters out low-commitment installers.
— [Taylor Sicard: 90-day save playbook](https://taylorsicard.com/blog/shopify-app-churn-90-day-save-playbook); [Taylor Sicard: churn benchmark](https://taylorsicard.com/blog/shopify-app-churn-benchmark)
- **Onboarding counter-example** (non-Shopify SaaS): Heyday cut churn from 8.5% to 3.3% by *removing* hand-holding (no demo, one education email). The baseline is quoted inconsistently (8.3% vs 8.5%). — [TechCrunch: 9 onboarding improvements that cut churn ~3x](https://techcrunch.com/2022/09/06/9-onboarding-improvements-that-cut-our-customer-churn-by-nearly-3x)

**Tech-touch vs human-touch economics**
- Gainsight: high-touch averages 22 accounts per CSM, mid-touch 49, low-touch 144 (survey year unclear). — [Gainsight: right CSM to customer ratio](https://www.gainsight.com/blog/gainsight-horizon-ai-labs-what-is-the-right-csm-to-customer-ratio/)
- Gainsight cost benchmarks: SMB median $1-2M ARR per CSM and 100-250 customers per CSM. — [Gainsight: CS team planning & cost benchmarks](https://www.gainsight.com/blog/customer-success-team-planning-cost-benchmarks/) (vendor)
- KBCM/Sapphire 2024 via a secondary analysis: SMB ~110 accounts per CSM (up from 100 in 2023), SMB book ~$1.2M ARR. The secondary source cites itself inconsistently. — [SuccessCoaching analysis](https://cfo.successcoaching.co/docs/focus-cs-coverage)

### Inferences
- At ~$700 ACV, a $1-2M ARR book means **~1,400-2,800 accounts per CSM**, roughly 10x the SMB ratios above.
  - Human touch must be reserved for exceptions: critical health, a failed charge on a large plan, an upgrade signal, or a founder's flagship accounts.
  - Everything else should be automated sequences and in-app or WhatsApp nudges. This fits a CRM with an "Action required" queue fed by health triggers.
- The minimum health score for a merchant app should combine:
  1. Activation, i.e. first value reached and when.
  2. A 7- and 30-day trend in the core usage metric.
  3. Billing state (failed charge, downgrade).
  4. Support state (open ticket plus silence).
  5. Tenure.
  Store-side signals (merchant order volume falling, theme or app changes) are plausible extras but not evidenced here.
- Benchmark against the category: a checkout or pre-order app should expect much higher turnover than an email or digital-products app (Barn2).
- Involuntary churn is ~1 point of monthly churn at $50-100 ARPC (Recurly), so dunning and failed-charge recovery is a cheap early win.
- I believe Recurly's figures are monthly despite the "annual" label: ~3% annual churn would be implausibly low for SaaS. Use them as monthly.

### Gaps
- No Shopify-published merchant churn benchmark was found; all Shopify-app figures are from consultants or developers.
- No primary, verified before/after case study of a Shopify app cutting uninstalls through onboarding was found.
- No Indian-market churn benchmark for SMB merchant SaaS (e.g. Razorpay or Shiprocket ecosystem apps) was found.
- SaaS Capital's sub-$10K ACV NRR/GRR bands sit in charts I could not read.

## 3. Expansion: upsell/cross-sell, usage-based pricing, land-and-expand, case studies with NRR

### Takeaway
SMB expansion works best when it is built into pricing, so the bill grows as the merchant grows (usage or volume tiers), and through cross-sell of a second channel or product. Klaviyo is the reference case: NRR 117% (2023) → 108% (2024), driven by profile/volume tiers and SMS attach. Freshworks sits around 104-106% NDR. For a small team, the levers are a usage-indexed tier ladder, add-ons (extra channel, extra seats or stores), and annual plans. Separately sold upsells play a minor role.

### Cited Findings
- **Klaviyo**:
  - NRR was 108% at 31 Dec 2024 and 117% at 31 Dec 2023, using a cohort as of 12 months prior. The 108% is attributed to "strong gross revenue retention rates and SMS attach rates," with 26% of SMB and mid-market customers using Klaviyo SMS. — [Klaviyo FY2024 10-K](https://www.sec.gov/Archives/edgar/data/1835830/000183583025000014/kvyo-20241231.htm)
  - Tiers are based on active consumer profiles and emails/SMS sent, so customers move up tiers as usage grows. Adding channels (SMS), use cases (reviews, CDP), brands and geographies is the "land-and-expand strategy."
  - Go-to-market is primarily product-led and self-serve, with a high-velocity inside sales team, a mid-market/enterprise team and a "customer growth team." About 167,000 customers at end of 2024 (143,000 in 2023).
  - The September 2022 price increase lifted NRR in 2023, and NRR declined after its one-year anniversary.
  — [Klaviyo FY2024 10-K](https://www.sec.gov/Archives/edgar/data/1835830/000183583025000014/kvyo-20241231.htm)
  - SMB+ customers using SMS or WhatsApp grew to 29.6% at end of FY2025 from 26.1% a year earlier; customers over $50K ARR reached 3,912 (vs 2,850). FY2025 NRR was not retrieved. — [Klaviyo FY2025 results (BusinessWire)](https://www.businesswire.com/news/home/20260210069244/en); [FY2025 10-K](https://www.sec.gov/Archives/edgar/data/1835830/000183583026000007/kvyo-20251231.htm)
- **Freshworks** (India-founded SMB/mid-market SaaS):
  - NDR was 106% reported / 104% constant currency in Q2 2025, and 105% / 104% in Q3 2025 (107% in Q3 2024). — [Freshworks Q3 2025 results](https://ir.freshworks.com/news/news-details/2025/Freshworks-Reports-Third-Quarter-2025-Results/); [Q2 2025 call (Motley Fool)](https://www.fool.com/earnings/call-transcripts/2025/08/06/freshworks-frsh-q2-2025-earnings-call-transcript)
  - A Q4 2025 summary reports 108% reported / 104% constant currency, which looks inconsistent with Q3; verify. — [Q4 2025 call (Motley Fool)](https://www.fool.com/earnings/call-transcripts/2026/02/11/freshworks-frsh-q4-2025-earnings-call-transcript/)
  - Management cites double-digit attach of AI add-ons among new SMB customers, and "churn rates steadily improving" while gross expansion stays pressured.
- **Zoho**: private; no retention metrics found.
- **Usage-based pricing (OpenView)**:
  - Top-quartile NDR is 122% for largely usage-based companies, vs 110% for usage-based subscription tiers and 109% with no usage component. This is via TechCrunch's summary; verify against the original. — [TechCrunch on OpenView data](https://techcrunch.com/2021/11/04/more-saas-companies-are-shifting-to-usage-based-pricing/)
  - OpenView warns NDR is "particularly sensitive to the type of customers you're targeting," and top-quartile expansion-stage NRR fell from 119% to 107% in 2023. — [OpenView: usage-based pricing](https://openviewpartners.com/usage-based-pricing); [OpenView 2023 SaaS benchmarks](https://openviewpartners.com/blog/2023-saas-benchmarks/)
- **SMB NRR ranges from secondary syntheses**: SMB ~90-97%, mid-market ~104-108%, enterprise ~115-118%; SMB GRR ~75-90%. These are vendor blogs and directional only. — [Orb: NRR statistics](https://www.withorb.com/blog/net-revenue-retention-statistics); [Stackmatix](https://www.stackmatix.com/blog/net-revenue-retention-benchmarks)
- **Usage-pricing caveat for Shopify apps**: falling usage under usage-based pricing can come before cancellation, and NRR >100% can hide high gross churn when a few large merchants expand. — [Taylor Sicard](https://taylorsicard.com/blog/shopify-app-churn-benchmark)
- **Billing mix**: annual plans with an incentive reduce churn at low ARPA. — [ChartMogul Billing Report 2025](https://chartmogul.com/reports/saas-billing-report/)

### Inferences
- At ₹5,000/month, expansion is most realistic through:
  1. Tiers indexed to the merchant's growth (orders, contacts, messages, stores).
  2. A second channel or module add-on, as Klaviyo did with SMS.
  3. Multi-store or brand expansion for agencies and holding companies.
  4. Annual prepay to cut churn.
- A human "customer growth" touch is justified only on usage-threshold triggers (e.g. a merchant hitting 80% of tier limits).
- Expect gross churn to dominate. A realistic SMB goal is GRR ~80-90% and NRR around 100%. NRR of 110%+ requires usage-indexed pricing *and* merchants that grow.

### Gaps
- No Shopify-ecosystem private company (e.g. Gorgias, Recharge, Judge.me, ReConvert) with disclosed NRR was found in this pass.
- Kyle Poyar's 2025 benchmarks (Growth Unhinged) are paywalled; no figures extracted.
- No Indian D2C-focused SaaS (e.g. Shiprocket, GoKwik, Limechat, Interakt) NRR disclosures were found.

## 4. Customer marketing: product updates, newsletters, communities, events, case studies, referrals, Shopify App Store reviews

### Takeaway
The best-evidenced channel for a Shopify-facing app is **App Store reviews**. Shopify weights them for recency, usefulness and reviewer trust, and positive reviews raise search and category rank. Shopify allows neutral review requests in-app (App Bridge review modal), ideally after a support win. It forbids incentives, asking for *positive* reviews, unsolicited review emails, and asking during onboarding. Community and referral programs are widely run, but hard impact evidence is mostly vendor-sourced and weak.

### Cited Findings
**Shopify App Store reviews (primary policy)**
- Allowed: neutral, non-incentivized requests (Shopify's example: "We value feedback! … Let us know how we're doing"). Best practice is in-product where it fits, after a support interaction, with an opt-out. — [Shopify.dev: Manage app reviews](https://shopify.dev/docs/apps/launch/marketing/manage-app-reviews.md)
- Prohibited: "Never explicitly ask for positive reviews, or incentivize merchants to add, edit, or remove reviews." Unsolicited review-request emails are also prohibited. "Don't ask for reviews when a merchant is onboarding or installing your app." Manipulation can bring demotion, removal from promotional surfaces, or unpublishing. — [Shopify.dev: Manage app reviews](https://shopify.dev/docs/apps/launch/marketing/manage-app-reviews.md)
- Mechanism: apps in App Home can open a review modal through the App Bridge Reviews API, or deep-link with `#modal-show=WriteReviewModal`. After fixing a bug behind a negative review you may ask the merchant to update it, but never forcefully or with an incentive. — [Shopify.dev: Manage app reviews](https://shopify.dev/docs/apps/launch/marketing/manage-app-reviews.md)
- Ranking:
  - The rating is weighted toward recent, useful and trustworthy reviews, and "positive reviews make your app appear higher in Shopify App Store search results and category pages."
  - AI review summaries need 100+ reviews with text and a rating of 4.0 or more.
  - Since June 2023 a quality-weighted review ranking system has been in place; since April 2025 ratings factor in shop trust signals, so reviews from low-trust shops carry less weight or are unpublished.
  — [Shopify.dev](https://shopify.dev/docs/apps/launch/marketing/manage-app-reviews.md); [Shopify changelog: app review ranking changes](https://shopify.dev/changelog/app-review-ranking-changes); [Shopify changelog: ratings factor in trust signals](https://shopify.dev/changelog/posts/app-ratings-now-factor-in-trust-signals.md)
- Third-party claims (directional):
  - Recent review pace correlates with visibility more than lifetime totals ([AppJubilee ranking study](https://blog.appjubilee.io/shopify-app-reviews-ranking-study-summary/)).
  - Install success drops 40-50% for apps under 4.0 stars, and the Built for Shopify badge brought ~49% more installs within two weeks (Craftberry via [Taylor Sicard](https://taylorsicard.com/blog/shopify-app-churn-90-day-save-playbook)).
  - Uninstall velocity may hurt rank, which Sicard admits is unconfirmed ([Taylor Sicard: App Store SEO 2026](https://taylorsicard.com/blog/shopify-app-store-seo-2026)).
- Marmeto's health playbook makes "ask for review if missing" the action for the Healthy band (80-100). — [Marmeto](https://marmeto.com/blogs/elevate/customer-health-score-shopify-saas-apps)

**Communities**
- Gainsight's State of Community 2024 preview (18 Nov 2024; sample size not stated):
  - 70% of organizations already have a community presence, and about two-thirds of the rest plan one.
  - Top priorities: peer-to-peer support (73%), knowledge sharing and education (74%), product feedback and ideation (54%).
  - "Customer retention was listed as the top lagging indicator of community success." No measured retention lift is given.
  - Community is run by CS, by marketing or by a dedicated team.
  — [Gainsight: State of Community 2024](https://www.gainsight.com/blog/state-of-community-in-2024-heres-everything-we-know/) (vendor)

**Referrals and advocacy**
- CustomerGauge: only ~10% of B2B companies run a formal referral program; the 9% that tied referrals to CX reported +20% revenue growth and +82% "return on retention." — [CustomerGauge: B2B referral marketing](https://customergauge.com/blog/b2b-referral-marketing) (vendor)
- An unsourced claim attributed to Gainsight says customers who use a referral program in the first 30 days show 45% higher 12-month retention; unverified. — [GrowSurf statistics](https://growsurf.com/statistics/saas-referral-statistics/)
- Cello (a referral vendor) itself says solid B2B referral KPI data is lacking. — [Cello](https://cello.so/?p=1294)
- HubSpot's lifecycle includes "Evangelist" (a customer who has advocated) as a formal stage, so advocacy can be tracked as a lifecycle state. — [HubSpot KB](https://knowledge.hubspot.com/records/use-lifecycle-stages)

### Inferences
- For a Shopify-facing app, review generation is the highest-return customer-marketing activity.
  - Fire Shopify's neutral review modal off health triggers: first value reached, or a resolved support ticket.
  - Never fire it during onboarding, never by unsolicited email, never with incentives.
  - Keep that as its own task type and keep it separate from WhatsApp/email follow-ups, since Shopify bans unsolicited review-request emails.
- For Indian D2C founders, a WhatsApp founder community and a monthly product-update digest are cheap and fit how the segment communicates. Their retention impact is unproven: treat them as experiments and measure the churn of community members vs non-members.
- Case studies and testimonials should be requested from the Healthy band, which a health score makes easy to list.

### Gaps
- No rigorous data on product-update or newsletter cadence vs retention was found.
- No evidence was found on WhatsApp or Slack founder groups as a retention lever (India-specific or otherwise).
- No measured impact of events for SMB merchant SaaS was found.
- Influitive's and Forrester's customer-marketing reports are gated.

## 5. Win/loss and lost-reason tracking; re-engaging closed-lost and churned customers

### Takeaway
Record a structured lost reason on every lost deal and every churn, from a short predefined list plus free text. Seller-entered reasons are unreliable (buyer and seller agree only ~15% of the time), so add a short buyer survey or uninstall-reason prompt. Win back selectively: re-open only accounts where the original reason no longer applies, such as a shipped feature, a price change, or a store that grew. Expect a minority to be recoverable (about 1 in 10 closed-lost deals, 10-30% of lapsed customers in vendor data).

### Cited Findings
- Pipedrive defaults to free-form lost reasons. Admins can enable a predefined list (up to 100) with optional free text alongside, and any user marking a deal lost picks a reason. Reasons are reportable in the deals list and Progress views. — [Pipedrive KB: Lost reasons](https://support.pipedrive.com/en/article/lost-reasons); [Pipedrive KB: enable predefined lost reasons](https://support.pipedrive.com/en/article/how-can-i-enable-predefined-lost-reasons)
- "Your CRM records what happened—closed-lost, it rarely records why." Buyer and seller reasons for lost deals align only 15% of the time. — [Clozd: Win-loss analysis guide](https://clozd.com/guides/win-loss-analysis) (win-loss vendor)
- Clozd estimates 1 in 10 closed-lost deals could be won back in the near future, and interviews show which ones and when. — [Clozd](https://clozd.com/guides/win-loss-analysis)
- Win-back criteria (HBR via Rework): find the root cause, do an honest cost-benefit analysis, accommodate specific requirements. — [Rework: Closed lost but saved by CS](https://resources.rework.com/libraries/sales-cs-alignment/closed-lost-but-saved-by-cs)
- BuildBetter: re-score churned accounts against what has changed since the loss and re-open only those whose reason no longer applies (illustrative, not measured). — [BuildBetter: win back closed-lost](https://blog.buildbetter.ai/how-to-win-back-closed-lost-customers/)
- Win-rate hygiene: exclude open or stalled deals from the denominator. — [SurveyMonkey: win-loss analysis](https://www.surveymonkey.com/learn/market-research/win-loss-analysis/)
- Merchant uninstall reasons are in a usable shape for a predefined list: testing multiple apps 49%, not using it 24%, cost 10%, not working 6%, doesn't meet needs 6%, store closing 4% (n=427). — [Barn2](https://barn2.com/?p=712929)
- Lapsed-customer reactivation is 10-30% with ~7:1 return on cost. This is Opensend 2025 data, mostly ecommerce consumers, labelled illustrative in places. — via [Taylor Sicard 90-day playbook](https://taylorsicard.com/blog/shopify-app-churn-90-day-save-playbook)

### Inferences
- A practical lost/churn reason list for a merchant SaaS:
  - Price
  - Evaluating others ("testing multiple apps")
  - Not using / no time to set up
  - Missing feature (name it)
  - Didn't work / integration
  - Store closed or paused
  - Seasonal pause
  - Went with a competitor (name it)
  - No response
- Each reason maps to a re-engagement trigger:
  - Missing feature → notify when it ships.
  - Seasonal → re-open before the season.
  - Price → re-open at the next promotion or new tier.
  - Not used → offer a done-for-you setup.
- "Testing multiple apps" is about half of uninstalls. A quick check-in 30-60 days after a churn from that reason (did the alternative work?) is a cheap, targeted win-back.
- Closed-lost and churned contacts should stay in the CRM with a nurture or "re-engage on date" field rather than being dropped. This fits a "never idle" long-term loop with a long gap between touches.

### Gaps
- No SMB-SaaS-specific win-back rate for churned *business* customers was found; the 10-30% figure is consumer-ecommerce.
- No data on win/loss for low-ACV self-serve installs (most win/loss research covers enterprise deals; e.g. the 17-20% win-rate figures are enterprise-skewed).
