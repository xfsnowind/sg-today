# SG Today — Singapore Legal Compliance Audit

**Date:** 2026-04-26
**Scope:** All 15 data sources scraped by the SG Today event aggregator
**Jurisdiction:** Singapore
**Status:** Research summary, NOT legal advice
**Update 2026-12-25:** the Reddit and HeritageSG sources were deleted, so what is written about them below needs no action.

---

## ⚠️ Disclaimer

This document is a research summary produced for internal risk-assessment purposes. It is **not legal advice**. Before acting on any of these recommendations — particularly written take-down responses, public commercial launch, or fundraising — engage a qualified Singapore IP/tech lawyer (e.g. Drew & Napier, Allen & Gledhill, Bird & Bird Singapore) for a formal opinion. Web-scraping case law in Singapore is sparse; many positions stated below rest on inference from foreign precedent and academic commentary.

---

## Executive Summary

### Risk tier table

| Tier | Sources | Recommended action |
|------|---------|---------------------|
| 🔴 **HIGH** | Meetup, ActiveSG, National Gallery, Mandai, NParks, SISTIC, Reddit | Stop or obtain written permission before continued use |
| 🟡 **MEDIUM** | NLB, OnePA, STB/VisitSingapore, Esplanade, Sports Hub (The Kallang), Luma | Continue with mitigation; email operators in parallel |
| 🟢 **LOW** | Eventbrite (official API), Gardens by the Bay, Sentosa, HeritageSG (heritage.sg) | Continue; minor compliance fixes |

**Evaluated and rejected:** Singapore EXPO (singaporeexpo.com.sg) — 🔴 HIGH, not onboarded. Its operator Constellar's ToS (`constellar.co/sg/terms`) explicitly bans `robot, spider, scraper`, `data mining / extraction methods`, and any commercial use of content without prior written consent. See GitHub issue #12. Yong Siew Toh Conservatory (ystmusic.nus.edu.sg) — not onboarded: Incapsula WAF hard-blocks every detail page (HTTP 200 + ~956-byte `_Incapsula_Resource` challenge); §7 forbids bypassing WAF challenges / fingerprint simulation.

### Top 5 immediate actions

1. **Drop or license Meetup** — single highest legal risk: `robots.txt` explicitly disallows `/gql*` AND ToS §5.4 explicitly prohibits commercial scraping.
2. **Pause ActiveSG** — ToS Cl. 2.3(b) explicit "robots/spiders" ban; combined with the typo'd undocumented HubSpot endpoint and anti-bot fingerprinting, this is the only configuration with credible Computer Misuse Act s.3 exposure.
3. **Stop hitting National Gallery's `.ngs.json` endpoint** — `robots.txt` explicitly disallows `/content/nationalgallerysg*`; switch to the publicly allowed `/whats-on/` HTML.
4. **Switch Reddit from `.json` scraping to authenticated free-tier OAuth API** — Reddit's `robots.txt` is now `Disallow: /` for all bots; UA prohibits scraping without consent.
5. **Eventbrite compliance pass** — implement past-event purge (their ToS §3.1 prohibits storing past-event data), audit outbound links for `rel="nofollow"`, add "not affiliated with Eventbrite" disclosure.

---

## Singapore Legal Framework

### Personal Data Protection Act 2012 (PDPA)

Event records (title, date, time, venue, price, organiser-supplied description) are **factual and not personal data** about an identifiable individual under s.2(1) PDPA. The Act is therefore **not engaged** for the bulk of what SG Today scrapes. Where listings incidentally contain organiser personal contact info, performer biographical details, or attendee/RSVP data, the **publicly-available data exception** (Second/Third/Fourth Schedules) generally permits collection without consent — but the **purpose limitation** under s.18 still applies. **Practical rule:** do not store personal email addresses or organiser phone numbers; do not republish individuals' contact details verbatim.

### Computer Misuse Act 1993 (CMA), Section 3

s.3(1) criminalises causing a computer to perform any function for the purpose of securing access "without authority" — penalty up to S$5,000 / 2 years' imprisonment (first offence). **There is no published Singapore appellate decision squarely on civil web-scraping of public pages.** Reported CMA prosecutions (*PP v James Raj* [2015] SGDC 36; *Lim Siong Khee v PP* [2001] SGHC 69) all involved bypassing authentication or attacking non-public systems. Singapore commentators (Singapore Law Review 2022; SingaporeLegalAdvice.com) take the view that scraping a publicly-served URL without circumventing technical barriers is **unlikely** to amount to s.3 unauthorised access — but several warn that **breaching express ToS prohibitions on automated access may convert otherwise-authorised access into "unauthorised access"** for s.3 purposes. This point is **not yet judicially resolved in Singapore**. Risk increases when scrapers (a) circumvent rate limits, CAPTCHAs, or anti-bot fingerprinting; (b) hit undocumented internal endpoints; (c) reuse extracted credentials.

### Copyright Act 2021

- **Facts** (date, time, venue address, ticket price): **not copyrightable**. Singapore follows the "creativity" rather than "sweat of the brow" approach; pure factual re-listing is safe.
- **Event descriptions / blurbs**: copyrightable literary works. Verbatim full-length reproduction is prima facie infringement; brief excerpts may be **fair use** under ss.190–194 (purpose, nature, amount, market effect).
- **Images / photographs**: copyrightable. **Hotlinking** (the source CDN delivers the image) is lower risk than caching/rehosting because no copy is made by the aggregator.
- **Database/compilation rights**: Singapore has **no sui generis database right** like the EU. Compilations are protected only insofar as the *selection or arrangement* is creative.
- **Computational data analysis exception (s.244)**: permits making copies for computational analysis where the user has lawful access; **cannot be overridden by browsewrap ToS** (only individually negotiated contracts can override). Useful for internal categorisation/AI processing but does **not** authorise public re-display.

### Contract law — browse-wrap vs click-wrap

- **Click-wrap** (user clicks "I agree"): routinely enforceable per *Chwee Kin Keong v Digilandmall.com Pte Ltd* [2005] SGCA 2 and the Electronic Transactions Act 2010.
- **Browse-wrap** (footer link only): enforceable only with sufficient actual or constructive notice. None of the 15 sources use clickwrap for read-only event browsing — their ToS function as browsewrap.
- **Once a takedown / cease-and-desist is sent, actual notice is established** and continued scraping becomes much harder to defend.
- ***PropertyGuru Pte Ltd v 99 Pte Ltd* [2018] SGHC 52** — the only verified Singapore civil scraping case; turned on copyright and a settlement agreement, not on CMA s.3. Confirms ToS can ground a breach-of-contract claim.

### Tort of trespass to chattels

No published Singapore case applying it to web crawling. Foreign cases (*eBay v Bidder's Edge*, *hiQ v LinkedIn*) require **demonstrable harm** to the server. Politely rate-limited scraping almost certainly does not meet the harm threshold. CMA s.7 (unauthorised obstruction) is the more likely statutory analogue if load is excessive.

### robots.txt status

robots.txt is **not legally binding** in Singapore — it is a voluntary protocol. But **compliance is strong evidence of good faith** and reduces the risk of a CMA "without authority" argument. Conversely, ignoring an explicit `Disallow` directive is the strongest available evidence of unauthorised access.

---

## Source-by-Source Risk Detail

### 🟢 LOW RISK

#### 1. Eventbrite (official API)
- **Access**: sanctioned API with key, governed by [Eventbrite API Terms of Use](https://www.eventbrite.com/help/en-us/articles/833731/).
- **Compliance gaps to fix**:
  - §3.1 — store only future events; **past events MUST be purged**. Add cron job: `DELETE WHERE end_time < now()`.
  - §3.2 — every event must show a direct, **non-`nofollow`**, crawlable link to its Eventbrite page.
  - §3.3 — Application must clearly disclose it is not owned by Eventbrite. Add footer: *"Event data via Eventbrite API. SG Today is not affiliated with Eventbrite."*
  - §3.5 — stay below 1,000 calls/hour per OAuth token.
  - §3.6 — do not add competing ticketing functionality.
- **Risk**: LOW once compliance pass complete.

#### 2. Gardens by the Bay
- **robots.txt**: fully permissive — no `Disallow` rules.
- **[ToS](https://www.gardensbythebay.com.sg/en/terms-of-use.html)**: generic IP ownership only; **no anti-scraping or "robot/spider" clause** found.
- **Risk**: LOW. Continue at low rate. Use only factual metadata; paraphrase/truncate descriptions; do not rehost images (link to GBTB CDN with attribution).

#### 3. Sentosa
- **Operator**: Sentosa Development Corporation (statutory board).
- **[Consumer ToS](https://www.sentosa.com.sg/en/terms-and-conditions/)**: live page is a **placeholder** — literally renders only "This section contains the description of the terms and conditions." No published anti-scraping language on `sentosa.com.sg`.
- **robots.txt**: `/en/things-to-do/events/` is **not** disallowed.
- **APIM key (`26789059376f45f887c4ecea04fab146`)**: this is the public/anonymous tier subscription key for the Azure APIM gateway that backs the public events listing. It is **intentionally public** (visible in any browser's DevTools network tab; the same XHR powers the consumer site). It is an **anti-abuse rate-limit token, not an authentication credential**. Reusing it for the same read purpose does not amount to "unauthorised access" under CMA s.3.
- **Risk**: LOW. Action: send identifying `User-Agent`, rate-limit ≤ 1 req/sec, refresh key from frontend if rotated, optionally email `webmaster@sentosa.com.sg` disclosing usage.

#### 3a. HeritageSG (heritage.sg) — `heritage-museum` + `heritage-fest`
- **Operator**: HeritageSG Pte Ltd (subsidiary of the National Heritage Board).
- **robots.txt**: `User-agent: *` with **zero `Disallow`** — fully permissive.
- **ToS**: **none published** — the site has no terms-of-use page (`/terms*` all 404); only a `/privacy-statement` personal-data notice with no acceptable-use / anti-scraping / commercial / copyright-reuse clauses.
- **Contrast with NParks / National Gallery (both 🔴)**: those sit at HIGH *solely* because their ToS carry an explicit "robots/spiders … without prior written consent" clause. HeritageSG has no such ToS, so the contract risk that drives the NHB-sibling 🔴 ratings is absent here.
- **Tech**: Next.js SSR (server HTML emits all detail links — no JS/WAF). No sitemap.xml. CloudFront + S3, no WAF challenge.
- **Risk**: LOW. Action: identifying `User-Agent`, rate-limit, factual metadata + paraphrased/truncated descriptions, link-back, hotlink images (`www.heritage.sg`), no rehost. Copyright in content still subsists (default) — standard mitigation applies.

### 🟡 MEDIUM RISK

#### 4. NLB (National Library Board)
- **[ToS](https://www.nlb.gov.sg/main/Terms-of-Use)** (paraphrased — page renders client-side, not directly fetchable): broad copyright/no-reuse clauses including "hyperlinked" and "framed". **No explicit "robot/automated access" clause confirmed.**
- **Public APIs**: Library API and Catalogue Search API on data.gov.sg under Open Data Licence — but **NOT for events** (the `/main/api/Event/EventFilter` endpoint is undocumented internal).
- **Risk**: MEDIUM. Continue with caution; throttle; email NLB Digital Library to request a formal events dataset under Open Data Licence.

#### 5. OnePA (People's Association)
- **robots.txt**: `User-agent: */ Allow: /` — `/pacesapi/eventsearch/searchjson` is **not disallowed**.
- **ToS**: page renders client-side; could not be verified verbatim. PA boilerplate **likely** contains the standard "robot, spider, automatic device" clause used across SG government sites.
- **Risk**: MEDIUM-HIGH. Action: manually verify ToS in a browser; if it contains the standard clause, request written permission from PA corporate communications. Continue rate-limited in the meantime.

#### 6. STB / VisitSingapore
- **[ToS](https://www.visitsingapore.com/terms-of-use/)** (verified verbatim): "you will not … use any **robot, spider, other automatic device**, or manual process to monitor or copy any pages." **But also**: "**You may cache, hyperlink to, and frame the websites or any of the Content**" — and explicitly contemplates **developer use via APIs**.
- **robots.txt**: `/whats-happening/all-happenings/` is **not** disallowed (only admin/api/json paths are).
- **STB Tourism Information Hub (TIH)** — was a public Open-Data-as-a-Service API including Events, **scheduled to be discontinued 31 July 2025**. **Verify current status.** If still operational or replaced, switch to API immediately.
- **Risk**: HIGH (HTML scrape) → LOW (if TIH or successor API is operational).
- **Action**: email STB to confirm successor API. Until clarified, keep HTML scrape rate-limited and use only factual metadata + link-back.

#### 7. Esplanade
- **No standalone Terms of Use page**. Anti-scraping language sits in the [Data Protection Policy](https://www.esplanade.com/the-esplanade-co-ltd/data-protection-policy).
- **Anti-scraping clauses (verbatim, strongest of all 15 sources)**:
  - "shall not use any **'robot,' 'spider', 'crawler' or other automated device**"
  - "shall not transmit … any web pages, data or content … for mass distribution or for use in any commercial enterprise"
- **robots.txt**: contradicts the policy — `/whats-on` and `/whats-on/*` are **explicitly Allow-listed** for `User-agent: *`.
- The two signals are in direct conflict. The robots.txt whitelist is strong evidence of intent to permit aggregator access to the events area; the ToU is strong evidence to the contrary.
- **Action**: Email `corporate@esplanade.com` requesting explicit written permission citing the robots.txt whitelist + non-commercial public-interest mission. Until then: stay only on `/whats-on`, store only factual metadata, link back, do not rehost images.
- **Risk**: HIGH (ToS) / LOW (robots.txt). Treat as MEDIUM; the email is essential.

#### 8. Sports Hub / The Kallang
- **Operator**: The Kallang Group Pte. Ltd. (private PPP — **not** a statutory board, no public-sector data argument).
- **[ToS](https://www.thekallang.com.sg/terms-use)** (verbatim): content "shall not be reproduced, republished, uploaded, posted, transmitted or otherwise distributed in any way, without the prior permission of the Company"; "**caching and links to, and the framing of this Website or any of the Contents are prohibited**". **No "robots/spiders" clause** — exposure is copyright/contract, not CMA.
- **robots.txt**: `/events` is implicitly allowed.
- **Action**: email Marketing Department, The Kallang Group Pte. Ltd., 1 Stadium Drive Singapore 397629 requesting permission. Restrict to titles/dates/venue/short-description + deep link; do not rehost images (fetch via hotlink or omit).
- **Risk**: MEDIUM-HIGH (copyright/contract). LOW CMA risk.

#### 8a. Luma (lu.ma / luma.com)
- **Operator**: Luma Labs, Inc. (California, US; ToS governed by California law / San Francisco courts).
- **[ToS](https://luma.com/terms)** (re-verified verbatim 2026-12-05): **no** robot / spider / scraper / crawler / data-mining clause. **Correction (2026-12-05):** the original 2026-06-19 entry said there was no restriction beyond "must not use the Service in any unlawful or fraudulent manner". That was wrong. Two clauses have been present since at least the 2025-08-04 Wayback snapshot, and also appear in the 2026-06-08 snapshot:
  - *Acceptable Use*: "you must not access the Service by any means other than our **publicly supported interfaces**."
  - *Copyright, Trademarks*: Site Content (text, images, look and feel) may not be reproduced, republished or displayed "without our express written permission, except when such actions occur in connection with bona fide uses of the Service through our publicly supported interfaces". It also prohibits "downloading, republication … of any image … as a stand-alone file".
- **Publicly supported interfaces**: the website, plus the documented API at `public-api.luma.com` ([docs.luma.com](https://docs.luma.com/reference/getting-started-with-your-api.md)). That API needs a Luma Plus key scoped to one calendar, has no discover or search endpoint, and is limited to 200 req/min per calendar. **`api.lu.ma/discover/get-paginated-events` is not documented**. It is the website's internal backend. The scraper paged it from 2026-10-20 to 2026-12-05 and **no longer calls it**; it now reads HTML pages only.
- **robots.txt**: `luma.com` has only a `User-agent: Googlebot` block (Disallow `/social-share /in/ /company/ /session-*`), so event and `/discover/` pages are allowed. `api.lu.ma` / `api.luma.com` disallow only `/insights/`. What the scraper reads: `luma.com/singapore`, the curated "Popular events" (first 20 in SSR), plus the 12 category pages `luma.com/discover/singapore/<category>` (first 25 each in SSR). That is 13 HTML requests a run.
- **Open**: request written permission from Luma (support@luma.com), covering both the discover feed (to lift the 20/25 truncation) and the display of event text and images. The Copyright clause applies to the source as a whole, not only to the API.
- **Overlap**: heavy AI/tech/startup meetup overlap with Eventbrite + Meetup → dedup priority `luma > eventbrite > meetup`.
- **Risk**: LOW-MEDIUM. Action: identifying `User-Agent`, factual metadata + link-back, hotlink images (`images.lumacdn.com`), no rehost.

### 🔴 HIGH RISK

#### 9. NParks
- **robots.txt**: `Allow: /` — fully permissive.
- **[ToS](https://www.nparks.gov.sg/terms-of-use)** (verbatim): "Use or attempt to use any engine, software, tool, agent or other device or mechanism (including without limitation **browsers, robots, spiders, other automatic devices**) to navigate, search, monitor or copy any pages within the Website … **without the National Parks Board's prior written consent**."
- **Public API**: NParks publishes geospatial datasets on data.gov.sg under SG Open Data Licence — but **no public events-calendar API**.
- **Risk**: HIGH. Action: get **written permission** from NParks digital/comms team citing non-commercial public-interest aggregation. Alternative: display facts + link-back only, no descriptions/images.

#### 10. National Gallery Singapore
- **robots.txt**: `User-agent: *` permits `/` but **explicitly disallows `/content/nationalgallerysg*`** — which is the path the SG Today scraper uses (`listing.ngs.json`). Also blocks LLM bots (`anthropic-ai`, `ClaudeBot`, `GPTBot`).
- **[ToS](https://www.nationalgallery.sg/terms-of-use)** (verbatim): "No part of the Content shall be reproduced, copied, published, adapted, uploaded, posted, transmitted or otherwise distributed in any way, **without the prior written permission of the Gallery**."
- **Risk**: HIGH. **Stop hitting `.ngs.json` immediately** — it is explicitly disallowed. Switch to the publicly allowed `/whats-on/` HTML. Email `content@nationalgallery.sg` for written permission.

#### 11. Mandai
- **robots.txt**: blocks `*.json`, `/api/`, `/services/`, etc. The events page at `/en/discover-mandai/events.html` is **not** disallowed.
- **[ToS](https://www.mandai.com/en/terms-of-use.html)** §5.3 (verbatim): "No part … may be reproduced, reverse engineered, decompiled, disassembled, separated, altered, distributed, republished, displayed, broadcast, **hyperlinked, mirrored, framed, transferred or transmitted**". This is the only ToS among the 15 sources that bars even hyperlinking.
- **Risk**: HIGH. Action: continue HTML scraping of the events page only (avoid `*.json` and `/api/`); restrict to factual metadata; throttle; email Mandai's communications team via Media Centre for written aggregation permission. Do not rehost images.

#### 12. SISTIC
- **Operator**: SISTIC.com Pte Ltd (Singapore-incorporated → SG governing law applies directly).
- **Access pattern**: undocumented internal CMS API (`cms.sistic.com.sg/sistic/docroot/api/events`) — no auth, no published rate limits, no developer terms.
- **robots.txt**: 404 (not published).
- **ToS**: dynamically rendered, not directly fetchable; **likely contains anti-scraping clauses** consistent with industry pattern. Verify manually.
- **Risk**: HIGH. SG-domiciled rights-holder + internal API + copyrightable descriptions/images + competitive ticketing relationship = highest contract/copyright exposure of the commercial sources.
- **Action**: pursue formal partnership / data-licensing conversation. Until then: every event must show "Buy on SISTIC" CTA linking to SISTIC product page; do not rehost full descriptions; hotlink images via SISTIC CDN; honour any takedown immediately.

#### 13. ActiveSG
- **Operator**: Sport Singapore (SportSG) — statutory board.
- **[ToS PDF](https://file.go.gov.sg/activesg-terms-of-use.pdf)** Cl. 2.3(b) (verbatim): "not to use or launch any automated system, entry devices, programmes and/or bot script, including without limitation, **'robots,' 'spiders,' or 'offline readers'**"; "if the use of Automated Devices … is detected, you may be required to complete certain measures … including but not limited to fulfilling certain challenge-response authentication tests."
- **Endpoint**: `/_hcms/api/evnetsCalendarData` — typo'd, undocumented HubSpot Serverless Functions / HubDB endpoint, requires browser fingerprint context.
- **CMA s.3 exposure**: this is **the only configuration** in the codebase where a credible CMA s.3 argument exists. Explicit "robots/spiders" prohibition + undocumented endpoint + browser-fingerprint requirement combines all the risk factors flagged in the Singapore Law Review article.
- **Risk**: HIGH (CMA + ToS). Action: **stop scraping until SportSG grants permission**. Email `enquiry@sportsingapore.gov.sg` requesting a non-commercial events feed. **Do NOT simulate browser fingerprints to evade HubSpot bot challenges** — this is the conduct most likely to trigger CMA s.3.

#### 14. Meetup
- **robots.txt** (verbatim, the most explicit of all 15 sources): **`Disallow: /gql*`** — directly blocks the GraphQL endpoint SG Today uses. `User-agent: GPTBot / Disallow: /` for AI crawlers.
- **[ToS](https://help.meetup.com/hc/en-us/articles/360027447252-Terms-of-Service) §5.4** (verbatim): "you agree you will not, either directly or indirectly, **extract data from the Platform for a commercial purpose** not permitted by these Terms, whether through use of an automated system or software ('screen scraping,' 'data scraping,' or 'web scraping')".
- **API**: Meetup's open API was deprecated in 2019; commercial access requires Meetup Pro (~USD 200+/month) and approval.
- **Risk**: HIGH — **three independent violations** (robots.txt, ToS §5.4, bypass of paid API gate).
- **Action**: **drop Meetup as a source.** This is the single highest legal risk in the codebase. Alternatives: evaluate Meetup Pro pricing if SG meetup volume justifies; or curate manually via partnership.

#### 15. Reddit
- **robots.txt** (verbatim, fetched 2026-04-26): `User-agent: * / Disallow: /` — **blanket disallow for all bots**.
- **[User Agreement](https://www.redditinc.com/policies/user-agreement)** (verbatim): "Access, search, or collect data from the Services by any means (automated or otherwise) **except as permitted in these Terms or in a separate agreement with Reddit** (we conditionally grant permission to crawl the Services in accordance with the parameters set forth in our robots.txt file, but **scraping the Services without Reddit's prior written consent is prohibited**)".
- **API policy (post-July 2023)**: free tier ~100 QPM with OAuth, non-commercial only; commercial tier from ~USD 12,000/year. Reddit has filed lawsuits against Anthropic, Perplexity, SerpApi (2024–2025).
- **Risk**: MEDIUM-HIGH. SG Today's volume is small but Reddit's enforcement posture is active.
- **Action**: switch from `.json` scraping to **authenticated free-tier OAuth Data API** with descriptive User-Agent (`SGToday/1.0 by u/<username>`) + 1 req/sec cap. Keep usage strictly non-commercial. Re-evaluate before any monetisation.

---

## Practical Risk-Mitigation Checklist (apply across all sources)

1. **Identify yourself** — every scraper request must send `User-Agent: SGToday/1.0 (+https://sgtoday.sg/about; ops@sgtoday.sg)`. This is the single highest-leverage good-faith signal.
2. **Rate-limit per host** — target ≤ 1 req / 2 sec per host; exponential back-off on 4xx/5xx.
3. **Honour robots.txt** — if a path is `Disallow`-ed, do not scrape it. (Currently violated for Reddit, NatGallery `.ngs.json`, Meetup `/gql*`.)
4. **Prefer official APIs / RSS / sitemaps** — switch to TIH if STB restores it; switch to Reddit OAuth API; investigate Meetup Pro pricing.
5. **Store only facts + short paraphrased descriptions** — never republish source blurbs verbatim. Cap stored descriptions at ~200 chars.
6. **Hotlink images** with referrer intact rather than rehosting; degrade gracefully if the source blocks hotlinking.
7. **Attribute every event** with a visible `Source: <site>` link — supports fair-use arguments and good will.
8. **Publish a contact / takedown page** at `/about` or `/contact`; respond to removal requests within 48 hours.
9. **Do not bypass technical measures** — no CAPTCHA solving, no rotating residential proxies, no fake-account login, no browser-fingerprint simulation. These convert grey areas into clear CMA s.3 / ToS breaches.
10. **Audit per-source legal status quarterly** — record `robots.txt` + ToS at scrape time (already partly done via `scraper_runs` table); re-evaluate when commercialising.

---

## Migration validation checklist (data-source switches)

When this audit forces a switch to a new fetch path for an existing source, the implementer MUST do all of the following before retiring the old path:

1. **Sample ≥ 10 events through both old and new paths in parallel.** Diff the `(start_time, end_time, raw_date_text)` triple per event; require zero semantic regressions before cut-over. Don't trust commit-message claims of "better data".
2. **Audit structured-data sources for placeholder patterns.** schema.org / JSON-LD / API responses often contain placeholder timestamps when the CMS has no concrete time:
   - `T00:00:00` start in the source timezone (commonly used as "all-day"/"unknown time")
   - `endDate` year ≥ 2099 (e.g. `3000-04-02`) for long-running content
   - `startDate ≈ endDate` (≤ 1 minute apart) for non-instant events
   These signals mean the *real* schedule lives elsewhere on the page (a "When:" prose block, a separate tab, an API metadata field). Recover that prose, don't paper over the placeholder.
3. **Land a one-shot data audit script** under `apps/scraper/scripts/audit-<source>.ts` that quantifies the placeholder share before and after cut-over. Archive both reports under `docs/audits/<source>-<date>-{before,after}.md`.
4. **Only retire the old path after the after-report passes** the acceptance criteria the migration plan defines (typically: zero year-≥2099 ends, placeholder share at most halved, no surprise duplication of UI rows).
5. **Treat any `is_recurring=true` event whose JSON-LD end is a placeholder as needing an explicit cap** on occurrence generation (e.g. one year out from today), so a placeholder doesn't mint thousands of speculative occurrences.

Added 2026-04-28 after the NatGallery cut-over (commit 5ca44b6) silently regressed event times to "12:00 am" because the schema.org JSON-LD pipeline carried placeholder timestamps for events whose real schedule lived only in the visible "When:" prose block. The old `listing.ngs.json` endpoint had returned that prose directly. See `docs/superpowers/plans/2026-04-28-natgallery-fix.md` and `docs/audits/natgallery-2026-04-28-{before,after}.md`.

---

## Letter Templates (recommended outreach)

Draft permission emails to send to:
- NParks digital/comms team
- NLB Digital Library
- People's Association corporate communications
- STB (re: TIH successor API)
- `corporate@esplanade.com`
- `content@nationalgallery.sg`
- Mandai Communications (via Media Centre form)
- The Kallang Group Marketing Department, 1 Stadium Drive Singapore 397629
- SISTIC partnerships
- SportSG (`enquiry@sportsingapore.gov.sg`)
- `webmaster@sentosa.com.sg` (FYI/courtesy)

Standard structure: identify SG Today; confirm non-commercial public-interest aggregation; describe data scope (factual metadata only); offer attribution + click-through; commit to robots.txt compliance and rate limits; provide takedown contact.

Even **one** written "no objection" creates a complete defence against both CMA s.3 and ToS contract claims for that source.

---

## Verification & sources

- [Computer Misuse Act 1993 (Singapore Statutes Online)](https://sso.agc.gov.sg/Act/CMA1993)
- [Personal Data Protection Act 2012](https://sso.agc.gov.sg/Act/PDPA2012)
- [Copyright Act 2021](https://sso.agc.gov.sg/Act/CA2021) — ss.190–194 (fair use), s.244 (computational data analysis)
- [Electronic Transactions Act 2010](https://sso.agc.gov.sg/Act/ETA2010)
- [Chwee Kin Keong v Digilandmall.com Pte Ltd [2005] SGCA 2](https://www.elitigation.sg/gd/s/2005_SGCA_2)
- [PropertyGuru Pte Ltd v 99 Pte Ltd [2018] SGHC 52](https://www.elitigation.sg/gd/s/2018_SGHC_52)
- [Lim Siong Khee v PP [2001] SGHC 69](https://www.elitigation.sg/gd/s/2001_SGHC_69)
- [Singapore Law Review — *The Web Scraper's World of Copyright Exceptions and Contractual Overrides* (2022)](https://www.singaporelawreview.com/juris-illuminae-entries/2022/the-web-scrapers-world-of-copyright-exceptions-and-contractual-overrides)
- [SingaporeLegalAdvice.com — *Is Web Scraping or Crawling Legal in Singapore?*](https://singaporelegaladvice.com/law-articles/legal-scrape-crawl-websites-data-singapore/)
- [Singapore Open Data Licence v1.0](https://data.gov.sg/open-data-licence)

Cases mentioned in foreign analyses for context only (not binding in SG): *hiQ Labs v LinkedIn* (9th Cir. 2022); *Ryanair v PR Aviation* (CJEU 2015); *eBay v Bidder's Edge* (N.D. Cal. 2000).
