# AgentSDR listing kit (18 Nov 2026)

Everything below needs an account in your name, so you submit it. Drafts are starting points: rewrite them in your own voice, especially the Hacker News and Reddit posts, where communities spot and dislike generated text.

Links from GitHub READMEs, Hacker News and Reddit are "nofollow", so they bring visitors and get the site discovered, but pass little ranking credit directly. Directory listings (AlternativeTo, SaaSHub, G2, Capterra, OpenAlternative's paid tier) are where lasting links come from.

## Facts to reuse everywhere

| Field | Value |
|---|---|
| Name | AgentSDR |
| Website | https://agentsdr.ai |
| Source code | https://github.com/Kandid-ai/AgentSDR |
| Demo (no sign-up) | https://demo.agentsdr.ai |
| Docs | https://docs.agentsdr.ai |
| License | MIT |
| First release | v0.1.0, 6 Oct 2026 |
| Platforms | Self-hosted: Docker Compose, or from source with Bun/Node.js; PostgreSQL 16+ |
| Price | Free and open source. No seats or per-contact fees; you pay for your server and the accounts you connect |
| Category | Sales engagement / AI SDR / CRM / Lead generation |
| Replaces | Apollo, lemlist, Instantly, Smartlead, HeyReach, Expandi, Waalaxy, Clay, Outreach, Salesloft, 11x, Artisan |
| Third-party services it needs | Google Workspace (email), Unipile (LinkedIn, WhatsApp), OpenRouter (AI, your own key), Cloudflare R2 (recordings) |

**One line (≤ 120 chars)**
Open-source AI SDR: email, LinkedIn and WhatsApp outreach with an AI CRM that answers every reply. Self-hosted.

**Short description (≤ 250 chars)**
Open-source AI SDR you host yourself. Email sequences from Google Workspace, LinkedIn and WhatsApp outreach, AI calls over WhatsApp, enrichment tables, and an AI CRM that classifies every reply and drafts the answer.

**Long description**
AgentSDR puts outbound sales in one self-hosted app. Find and enrich leads in tables with 15 providers and AI columns, reach them with email sequences from your own Google Workspace mailboxes, LinkedIn invitations and messages across many accounts, and WhatsApp messages and calls. Every reply on every channel lands on one record per person, where AI classifies it into your pipeline stages and drafts the answer from your own knowledge base. You approve what goes out, or let a sequence send its follow-ups on its own. An AI agent can also phone leads over WhatsApp, book meetings through Cal.com and chase the ones who said yes. It is one Next.js app and one PostgreSQL database under the MIT license, using your own AI key through OpenRouter, so your leads and conversations stay on your server.

**Tags**
open-source, self-hosted, ai-sdr, sales-engagement, cold-email, linkedin-automation, whatsapp, crm, ai-crm, lead-generation, sales-automation

## 1. AlternativeTo (account needed)
1. Sign up at https://alternativeto.net, then user menu → **Suggest new application** (https://alternativeto.net/software/add/).
2. Use the short description, license **Open Source (MIT)**, platform **Self-Hosted** (+ Linux, Docker), the tags above.
3. Add it as an alternative to: Apollo.io, lemlist, Instantly, Smartlead, HeyReach, Waalaxy, Clay, Outreach, Salesloft.
4. After approval, claim the page by emailing support@alternativeto.net with your username.

## 2. OpenAlternative (account needed)
1. Sign in at https://openalternative.co/submit (email, Google or GitHub).
2. Repository: the GitHub URL. Alternative to: Apollo, lemlist, Instantly, HeyReach, Outreach.
3. **Not yet (tried 18 Nov 2026):** the form refuses repositories under 6 months old with fewer than 250 stars. Retry once the repo has 250 stars, or after 2 Apr 2027, when the bar drops to 50.
4. There is a free queue and paid fast-track tiers (third-party sources mention a dofollow link on the paid tiers; check their page for current terms before paying).

## 3. SaaSHub (account needed; their page asks a human to submit)
1. https://www.saashub.com/services/submit. Use an @agentsdr.ai or @kandid.ai email to verify the product domain, which moves it up the queue.
2. Categories: Sales Engagement, CRM, Lead Generation, Email Outreach, LinkedIn Automation. Competitors: the "Replaces" list above. Leaving competitors empty sends it to the back of the queue.

## 4. G2 (business email)
1. https://sell.g2.com → list your product. Free profile, up to 3 admins. Review takes a few business days, then they verify you work for the vendor.
2. Category suggestions: Sales Engagement, Sales Intelligence, CRM. Product name exactly "AgentSDR".
3. Ask your first users for reviews once it's live: a profile with no reviews ranks low inside G2.

## 5. Capterra, GetApp, Software Advice (one listing covers all three)
1. https://digitalmarkets.gartner.com → vendor sign-up with a business email. Verification is a few days, product review about two weeks.
2. The listing must match the product name on a site you own (agentsdr.ai). Self-hosted open-source products are accepted.

## 6. Show HN (your Hacker News account)
Rules: something people can try now, built by you, and you stay around to answer comments. No asking for upvotes. Post on a weekday morning US time and reply to every comment for the first few hours.

**Title (≤ 80 chars)**
Show HN: AgentSDR – open-source AI SDR for email, LinkedIn and WhatsApp

**Link**: https://github.com/Kandid-ai/AgentSDR (the repo, not the marketing site)

**Text — rewrite in your own words; keep it plain and specific**
> I built AgentSDR because our outbound stack was six tools (lead data, enrichment, an email sequencer, a LinkedIn tool, a dialer, a CRM), each with its own seats and its own copy of our leads, and none of them agreed on who had replied.
>
> It's one self-hosted app: email sequences from your own Google Workspace mailboxes, LinkedIn and WhatsApp outreach, enrichment tables, and a CRM where every reply on every channel is classified by AI and gets a drafted answer you approve. There's also an AI agent that calls leads over WhatsApp — [one honest sentence on how mature that part is].
>
> Stack: one Next.js app and one PostgreSQL database, no Redis or queue server; AI runs on your own OpenRouter key. MIT licensed. `docker compose up -d` to run it.
>
> Demo (no sign-up): https://demo.agentsdr.ai — Docs: https://docs.agentsdr.ai
>
> [What you'd like feedback on.]

## 7. r/selfhosted (your Reddit account)
- New-project posts now go in the **weekly new-projects megathread**; standalone posts are usually removed. Check the current rules on the subreddit before posting.
- They require you to **disclose AI involvement** in building the project. Say it plainly and truthfully (for example, how much of the code was written with an AI coding assistant).
- Lead with what self-hosters care about: one container plus Postgres, no Redis, your own keys, MIT, where data lives.
- Don't post in r/opensource: it now bans AI-related projects.

## 8. awesome-selfhosted — not yet
- Rule: "Any software project you are adding was first released more than 4 months ago." v0.1.0 shipped 6 Oct 2026, so submit **on or after 7 Feb 2027**.
- They ban LLM-written submissions, so write the entry yourself. It's a pull request adding `software/agentsdr.yml` to https://github.com/awesome-selfhosted/awesome-selfhosted-data (or an "Addition" issue), with: name, website_url, source_code_url, a description under 250 characters, licenses (MIT), platforms, and the tag **Customer Relationship Management (CRM)**. Note the third-party dependencies (Google Workspace, Unipile, OpenRouter) under `depends_3rdparty`.

## 9. GitHub itself
- README now links the comparison pages and guides on agentsdr.ai (commit 4a17e0d, not yet pushed).
- Worth adding repo topics people browse: `self-hosted`, `open-source-crm`, `ai-agent`, `cold-calling`, `whatsapp-automation`, `nextjs`.
