---
name: sg-today-marketing-audit
description: Run a comprehensive marketing audit of the SG Today web app (apps/web/) by orchestrating multiple `.agents/skills/marketing/` skills in parallel — covering SEO, AI/LLM SEO, page CRO, copywriting, analytics, and growth strategy. Produces timestamped reports in BOTH English and Chinese under `docs/audits/marketing/` (filename includes hour-minute so re-runs never overwrite). Use this skill when the user asks for a "marketing audit", "marketing report", "marketing review", "marketing health check", "audit the website", says things like "check the whole web page using marketing skills", or wants to (re-)assess the site against the marketing skill set. Always run this skill instead of doing the audits manually one at a time.
---

# SG Today — Marketing Audit

Orchestrates **at most five** parallel marketing-audit subagents over `apps/web/` and synthesises a single timestamped report in **both English and Chinese**, saved to `docs/audits/marketing/`. Filenames include the hour-minute the audit was kicked off so re-runs the same day never overwrite each other.

## Subagent budget

**Maximum 5 parallel subagents per run.** Going beyond five rarely improves quality but reliably hits API limits. The split below combines Technical SEO and AI/LLM SEO into a single agent because their target files overlap heavily (`layout.tsx`, `page.tsx`, `robots.txt/route.ts`, `json-ld.tsx`, `faq-data.en.tsx`) — one agent saves a slot and reduces redundant file reads. The report still surfaces six lens sections (the SEO agent emits two sub-reports).

## When to use

- "run a marketing audit", "marketing report", "marketing review"
- "check the website with marketing skills"
- after major site changes (refresh strategy, new landing pages, big copy revisions)
- as a recurring health check (quarterly)

If the user only asks for one dimension (e.g. "just SEO"), invoke the relevant single skill from `.agents/skills/marketing/` directly — don't launch the whole orchestration for one lens.

## What the skill produces

Two files in `docs/audits/marketing/`, named with the date AND hour-minute the audit was kicked off (Asia/Singapore time):

- `YYYY-MM-DD-HHMM-audit.md` — English (e.g. `2026-04-28-2347-audit.md`)
- `YYYY-MM-DD-HHMM-audit-zh.md` — Chinese (e.g. `2026-04-28-2347-audit-zh.md`)

The hour-minute prefix exists so multiple audits on the same calendar day stay side-by-side — never overwrite an existing report. Legacy untimestamped files (`YYYY-MM-DD-audit.md`) in the same folder are read-only history.

Both files follow the same structure (executive summary, 6 sections, prioritised roadmap, files referenced). The Chinese version mirrors the English version — same headings, same tables, same file:line references; only natural-language prose is translated.

## Workflow

### Phase 1 — Pre-flight

Confirm `apps/web/` exists. Capture the audit timestamp once at kickoff (Asia/Singapore time) and reuse it through phases 3 and 4 so the EN and ZH files share the same suffix:

```bash
TZ=Asia/Singapore date "+%Y-%m-%d-%H%M"
# e.g. 2026-04-28-2347
```

Keep that string — call it `<STAMP>` — and use it as the filename prefix for both reports.

Quick-read for context (don't dump the whole tree — these few files are usually enough to brief the subagents):

- `apps/web/app/[locale]/layout.tsx` (metadata; `apps/web/app/layout.tsx` has only `<html>`, fonts and consent)
- `apps/web/app/[locale]/page.tsx`
- `apps/web/app/[locale]/home-client.tsx`
- `apps/web/app/robots.txt/route.ts`
- `apps/web/app/sitemap.ts`
- `apps/web/components/json-ld.tsx`

The site has two languages (English at `/`, Chinese at `/zh`): the pages are under `app/[locale]/`, most of their texts in `apps/web/messages/en.json` and `zh.json`.

### Phase 2 — Spawn five parallel subagents (single message, all at once)

Each subagent reads the methodology from its assigned skill(s) under `.agents/skills/marketing/` and audits a slice of `apps/web/`. **Spawn all five in one message** so they run concurrently. Use `general-purpose` subagents (they need to read files; `Explore` works too if read-only is desired).

Keep each subagent's prompt under ~200 words to avoid the "Prompt is too long" error — be terse, list specific files, demand file:line references in output. The pattern that works:

```
Audit <DIMENSION> for sgtoday.sg. Code at apps/web/.
Methodology from <SKILL_PATH(s)>. Read <FILE LIST>. Report <=NNN words:
(1) ... (2) ... (3) ... with file:line refs. Be specific.
```

The mapping from agent to report section is:

| Agent | Report sections produced |
|---|---|
| A | Section 1 (SEO Audit) + Section 2 (AI / LLM SEO) |
| B | Section 3 (Page CRO) |
| C | Section 4 (Copywriting) |
| D | Section 5 (Analytics) |
| E | Section 6 (Strategy & Growth) |

#### Agent A — SEO + Schema + AI/LLM SEO (produces sections 1 and 2)

- **Methodology**: `.agents/skills/marketing/seo/seo-audit/SKILL.md`, `seo/schema-markup/SKILL.md`, `seo/site-architecture/SKILL.md`, `seo/ai-seo/SKILL.md`
- **Files**: in `app/[locale]/`: `layout.tsx`, `page.tsx`, `home-client.tsx`, `events/[date]/page.tsx`, `events/[date]/[category]/page.tsx`, `exhibitions/page.tsx`, `concerts/page.tsx`, `about/page.tsx`, `faq/page.tsx`, `faq/faq-data.en.tsx`, `faq/faq-data.zh.tsx`, `contact/page.tsx`, `privacy/page.tsx`; in `app/`: `sitemap.ts`, `robots.txt/route.ts`, `llms.txt/route.ts`, `feed.xml/route.ts`, `manifest.ts`, `opengraph-image.tsx`; `components/json-ld.tsx`, `event-card/`, `related-links.tsx`, `static-events.tsx`, `lib/page-metadata.ts`, `lib/seo/event-schema.ts`, `next.config.ts`
- **Output — split into TWO clearly-labelled sub-reports** so synthesis can drop them straight into report sections 1 and 2:
  - **Sub-report 1 (Technical SEO + Schema)**: critical issues; top 5 opportunities w/ file:line; Schema.org coverage table (WebSite / BreadcrumbList / Event / FAQ / ItemList / Organization; no SearchAction on purpose, Google retired it, see the comment in `json-ld.tsx`); SSG quality (every public page is `force-static` and rebuilt by the daily deploy, no `revalidate`; canonicals, hreflang, internal linking).
  - **Sub-report 2 (AI / LLM SEO)**: LLM crawler access in `robots.txt/route.ts` (GPTBot, ClaudeBot, PerplexityBot, Google-Extended, etc.); citability gaps (does the homepage emit static answer-shaped text?); E-E-A-T entity signals (Organization JSON-LD, sameAs, author/publisher); top 3 file-specific opportunities; review of the existing `/llms.txt`; FAQ structure-as-schema assessment (`FAQPageJsonLd` exists).

#### Agent B — Page CRO (produces section 3)

- **Methodology**: `.agents/skills/marketing/conversion/page-cro/SKILL.md`, `conversion/form-cro/SKILL.md`
- **Files**: in `app/[locale]/`: `home-client.tsx`, `_home/home-filter-bar.tsx`, `_home/home-empty-state.tsx`, `exhibitions/exhibitions-client.tsx`, `concerts/concerts-client.tsx`, `contact/contact-form.tsx`, `feedback/feedback-form.tsx`; in `components/`: `event-card/`, `nav.tsx`, `hero-summary.tsx`, `search-bar.tsx`, `mobile-filters.tsx`, `date-pills.tsx`, `date-range-picker/`, `category-tabs.tsx`, `time-section.tsx`, `exhibition-rail.tsx`, `concert-rail.tsx`, `load-more.tsx`, `footer.tsx`, `report-modal.tsx`, `scroll-to-top.tsx`
- **Note for the agent**: SG Today has NO signup, NO paywall — conversion = event clickthrough, return visit, share, save, calendar export. Don't suggest signup flows.
- **Reports**: hero/ATF; event card gaps; filter UX; empty states; engagement loops (save, share, calendar export and RSS exist; email digest and push do not); top 5 changes w/ file:line

#### Agent C — Copywriting (produces section 4)

- **Methodology**: `.agents/skills/marketing/content/copy-editing/SKILL.md`, `content/copywriting/SKILL.md`, `content/content-strategy/SKILL.md`
- **Files**: `messages/en.json` and `messages/zh.json` (nearly all page texts), in `app/[locale]/`: `layout.tsx` (metadata), `page.tsx`, `home-client.tsx`, `_home/home-empty-state.tsx`, `loading.tsx`, `error.tsx`, `about/page.tsx`, `faq/faq-data.en.tsx`, `faq/faq-data.zh.tsx`, `contact/page.tsx`, `contact/issue-categories.ts`; in `components/`: `nav.tsx`, `footer.tsx`, `event-card/`, `report-modal.tsx`
- **Reports**: voice/tone consistency; hero rating + 2-3 alternatives that preserve "things to do in Singapore today" SEO; meta title/description rewrites; microcopy gaps (empty/error/loading states); trust signals; top 8 specific edits as a `file:line | current | suggested` table

#### Agent D — Analytics tracking (produces section 5)

- **Methodology**: `.agents/skills/marketing/analytics/analytics-tracking/SKILL.md`
- **Files**: `apps/web/components/ga4-script.tsx`, `analytics-init.tsx`, `packages/analytics/`, every `trackEvent(` call site, `app/[locale]/home-client.tsx`, `app/[locale]/_home/`, `event-card/`, `search-bar.tsx`, `report-modal.tsx`, `cookie-notice.tsx`, `app/[locale]/contact/contact-form.tsx`, `app/[locale]/feedback/feedback-form.tsx`, `lib/consent-state.ts`, `lib/url-utils.ts`
- **Reports**: tracked events list (event name + file:line + params); critical gaps (event-card outbound, search submit, share, save, scroll-depth, contact_submit, faq_expand and SPA page_view are tracked: check that they still fire, do not report them as missing); GA4 quality (consent, PII, env-gated load); UTM/attribution; top 5 events to add w/ file:line + exact `trackEvent(...)` call; PDPA/GDPR/cookie banner status

#### Agent E — Strategy & Growth (produces section 6)

- **Methodology**: `.agents/skills/marketing/strategy/marketing-ideas/SKILL.md`, `strategy/competitor-profiling/SKILL.md`, `strategy/marketing-psychology/SKILL.md`, `seo/programmatic-seo/SKILL.md`
- **Context**: free site, 15 sources scraped daily, currently ~106 prerendered pages (53 each in English and Chinese), no monetisation, Singapore-only audience, deployed on Cloudflare Pages
- **Reports**: positioning recommendation; top 3 SG event-discovery competitors and SG Today's wedge; programmatic SEO expansion plan (extra page templates beyond `[date]/[category]`, `/exhibitions` and `/concerts`); ranked distribution channels (organic / Telegram / Reddit r/singapore / Xiaohongshu / Instagram / email digest / partnerships); year-1 monetisation paths; 5 growth experiments for the next 90 days (hypothesis / build / success metric)

### Phase 3 — Synthesise into the English report

Save to `docs/audits/marketing/<STAMP>-audit.md` (where `<STAMP>` is the `YYYY-MM-DD-HHMM` value captured in Phase 1) using exactly this structure:

```markdown
# SG Today — Marketing Audit Report

**Date:** YYYY-MM-DD HH:MM SGT
**Scope:** `apps/web/` (sgtoday.sg)
**Methodology:** Five parallel subagents covering six lenses (SEO, AI SEO, Page CRO, Copywriting, Analytics, Strategy) under `.agents/skills/marketing/`.

---

## Executive Summary

(3 compounding opportunities + severity tier table: Critical / High / Medium with counts and examples.)

---

## 1) SEO Audit
(Critical issues / Schema.org table / Top SEO opportunities)

## 2) AI / LLM SEO Audit
(LLM crawler access / Citability / E-E-A-T / Top 3 wins)

## 3) Page CRO Audit
(Hero / Event card / Filter UX / Empty states / Engagement loops / Top 5 changes)

## 4) Copywriting Review
(Voice / Hero alternatives / Meta rewrites table / Top 8 edits table / Trust signals)

## 5) Analytics Audit
(Tracked events table / Critical gaps / GA4 quality / UTM / Top 5 to add / PDPA/GDPR)

## 6) Strategy & Growth
(Positioning / Wedge / Programmatic SEO expansion table / Distribution ranked / Monetisation / Top 5 experiments table)

---

## Prioritized Roadmap (Ship Order)

### Week 1 — Quick Wins
1. ...
### Week 2-3 — Engagement & Trust
8. ...
### Week 4-6 — Programmatic SEO Expansion
### Week 7-12 — Distribution & Monetization

---

## Files Referenced
(Comma-separated list of every apps/web/ file the subagents touched.)
```

Numbering rules for the roadmap:

- Use a **stable global counter** (1, 2, 3, …) so users can refer to "implement points 1, 2, 5".
- Each item ends with a status marker that defaults to "pending". When the audit is re-run, preserve previously completed items as "✅ Done — <one-line>" if still applicable; mark new items "Pending"; mark deferred items "⏸ Deferred — <reason>".

### Phase 4 — Synthesise the Chinese report

Save to `docs/audits/marketing/<STAMP>-audit-zh.md` (same `<STAMP>` as the English file). Mirror the English file exactly:

- Same heading order, same number of sections, same tables.
- Translate prose to Simplified Chinese; **keep technical terms in English** (SEO, CRO, JSON-LD, canonical, schema, robots, GA4, SSG, ISR, Telegram, Reddit, etc.).
- **Keep all file paths, line numbers, and code snippets unchanged**.
- Status markers: `✅ 完成 — <一句话>`, `⏸ 暂缓 — <原因>`, `待办`.

Do not paraphrase facts away — same numbers, same file:line, same recommendations.

### Phase 5 — Verify and announce

After both files are written:

```bash
ls -la docs/audits/marketing/
```

Confirm both `<STAMP>-audit.md` and `<STAMP>-audit-zh.md` are present (and that no existing file was overwritten). Tell the user where the reports live (full filenames including the timestamp) and what the top 3 priorities are (1-line each).

## Implementation status convention

When the user later asks to **implement specific roadmap items**, this skill's report uses a stable status marker so re-runs can show progress:

- `Pending` — not started
- `✅ Done — <commit-ish summary>` — shipped
- `⏸ Deferred — <reason>` — explicitly skipped (e.g. platform incompatibility)

Re-running the skill should preserve "Done" / "Deferred" markers when the underlying problem still exists in the code. Re-check each previously-Done item against the prior report (whichever timestamped report is most recent, or the legacy untimestamped one): if the fix is still in place, keep the marker; if the fix regressed, downgrade to "Pending".

Each new run writes to a fresh `<STAMP>` filename, so prior reports are preserved as-is — no overwrite. Use `ls docs/audits/marketing/` sorted by name to see the full audit history.

## Bilingual consistency rules

The two reports MUST stay structurally identical. A reader who reads the English version then opens the Chinese version expects:

- The same section numbering
- The same tables in the same positions
- The same priority items numbered the same way
- The same file:line references
- The same severity tiers

If the Chinese version drifts from the English version, the audit document loses its value. Treat this as a hard correctness requirement — easier to write the English version first, then translate section-by-section.

## Anti-patterns to avoid

- **Don't sample.** Every relevant file in `apps/web/` should be inspected at least once across the five agents.
- **Don't add a sixth agent.** If a new dimension surfaces, fold it into the closest existing agent — never exceed five parallel subagents per run.
- **Don't make recommendations the codebase doesn't need.** SG Today has no signup, no paywall, no mobile app — don't fall back on generic SaaS playbook items. Re-read the project context before suggesting.
- **Don't write generic SEO/CRO advice.** Every recommendation must point at a specific file:line and propose a specific change.
- **Don't bloat the report.** Cap each section at ~700 words. The report is a working document, not a dissertation.
- **Don't skip the Chinese version.** Both files always ship together.
- **Don't deviate from the file naming pattern.** `YYYY-MM-DD-HHMM-audit.md` and `YYYY-MM-DD-HHMM-audit-zh.md` — historical audits live alongside in the same folder, never overwritten. Older legacy files without the HHMM suffix are preserved read-only history.

## Past report exemplar

`docs/audits/marketing/2026-04-28-2347-audit.md` is a canonical example produced by this skill. Read it once to internalise the tone, table density, section pacing, and Done/Pending/Deferred status convention before launching subagents on a fresh audit.
