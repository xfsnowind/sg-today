# Chinese (zh-Hans) Internationalization — Design

**Status:** Approved (brainstorming complete) — pending implementation plan
**Issue:** [#23 Chinese version](https://github.com/xfsnowind/sg-today/issues/23)
**Author:** xfsnowind (with Claude)
**Date:** 2026-05-06

## 1. Goal

Ship a Chinese (Simplified, `zh-Hans`) version of sg-today.sg alongside the existing English site. All chrome (navigation, footer, filters, page titles, CTAs, error pages, FAQ, About, Privacy, Contact, Feedback) must be available in both languages. Users can switch between the two with a single click. Event content scraped from sources stays in its original English; only the UI / chrome around events is translated.

## 2. Decisions Locked During Brainstorming

| # | Question | Decision |
|---|---|---|
| 1 | URL strategy | Path prefix. English at `/...`, Chinese at `/zh/...` (next-intl `localePrefix: 'as-needed'`) |
| 2 | First-visit behavior | No automatic redirect. `/` always serves English regardless of `Accept-Language`. Cookie remembers user choice for in-site navigation only |
| 3a | Translation scope: long pages (FAQ, About, Privacy, Contact, Feedback) | All translated |
| 3b | Translation scope: admin (`/admin/...`) | Not translated; `/zh/admin` redirects to `/admin` |
| 3c | Translation scope: SEO surfaces | hreflang tags + sitemap entries for both locales; `llms.txt` stays English-only |
| 3d | Translation scope: dynamic strings (dates, numbers) | `Intl.DateTimeFormat('zh-Hans-SG' \| 'en-SG')` and `Intl.NumberFormat` |
| 4 | Tech stack | `next-intl` with `app/[locale]/...` layout |
| 5a | Translation source | Hand-translated by author into `messages/zh.json` |
| 5b | Switcher placement | Both nav (top-right) and footer |

## 3. Architecture

### 3.1 Directory Layout

All non-admin / non-api / non-special-root files move under a new `app/[locale]/` segment:

```
apps/web/app/
├── [locale]/                       (new locale segment, locale ∈ {en, zh})
│   ├── layout.tsx                  (sets <html lang>, NextIntlClientProvider)
│   ├── page.tsx                    (was app/page.tsx)
│   ├── home-client.tsx
│   ├── about/
│   ├── contact/
│   ├── faq/
│   ├── privacy/
│   ├── feedback/
│   ├── exhibitions/
│   └── events/[date]/[category]/
├── admin/                          (untouched, no i18n)
├── api/                            (untouched)
├── layout.tsx                      (root <html><body> shell only)
├── globals.css
├── icon.tsx / opengraph-image.tsx / manifest.ts
├── sitemap.ts / robots.ts
├── llms.txt / data-sources.txt / feed.xml
├── error.tsx / global-error.tsx / not-found.tsx
└── loading.tsx
```

### 3.2 Locale Routing

- Default locale: `en`. URL pattern: bare path (no `/en/` prefix). Example: `/`, `/about`, `/exhibitions`.
- Secondary locale: `zh`. URL pattern: `/zh/...`. Example: `/zh`, `/zh/about`, `/zh/exhibitions`.
- `next-intl` config: `localePrefix: 'as-needed'`.
- `/zh/admin/...` → 308 redirect → `/admin/...` (admin not translated; redirect handled by middleware).

### 3.3 Middleware

Single `apps/web/middleware.ts` chains two responsibilities:

```
1. createIntlMiddleware({
     locales: ['en','zh'],
     defaultLocale: 'en',
     localePrefix: 'as-needed',
     localeDetection: false,    // CRITICAL: enforces Decision 2 (no auto-redirect).
                                // Without this, next-intl reads Accept-Language and
                                // redirects /  → /zh for Chinese browsers.
   })
2. Existing consent middleware (read cf-ipcountry, write sg-consent-default cookie)
```

Matcher excludes: `/admin/.*`, `/api/.*`, `/_next/.*`, and all root-level static files (`/sitemap.xml`, `/robots.txt`, `/llms.txt`, `/feed.xml`, `/data-sources.txt`, `/opengraph-image.*`, `/manifest.webmanifest`, `/icon.*`, `/apple-icon.*`, `/twitter-image.*`).

### 3.4 SSG Impact

Currently 35 SSG pages from `/events/[date]/[category]` (5 dates × 7 categories) plus `/`, `/exhibitions`, `/about`, `/faq`, `/privacy`, `/contact`, `/feedback`. After migration each SSG page is generated for both locales:

- `generateStaticParams()` returns `params × [{ locale: 'en' }, { locale: 'zh' }]`.
- Total static pages roughly doubles (35 → 70 for events; ~6 long-form pages × 2 = 12).
- Cloudflare Pages bundle stays under 10 MB of HTML.

## 4. Translation Files

```
apps/web/messages/
├── en.json
└── zh.json
```

### 4.1 Namespace Layout

Single-level namespaces (one per UI region) to keep keys discoverable and avoid deep nesting:

```jsonc
{
  "common":          { "loading", "errorTitle", "errorBody", "retry", … },
  "nav":             { "home", "exhibitions", "about", "faq", "switchToZh", "switchToEn", … },
  "footer":          { "tagline", "copyright", "dataSources", … },
  "hero":            { "title", "city", "venuesStat", … },
  "filters":         { "today", "tomorrow", "weekend", "thisWeek", "categoryAll", "categoryMusic", "categoryArts", … },
  "eventCard":       { "free", "soldOut", "ended", "openingSoon", "lastChance", "openedDaysAgo", "openedToday", "openedYesterday", … },
  "exhibitionRail":  { "title", "seeAll", "browseAll", "openFullGuide", … },
  "exhibitions":     { "pageTitle", "backToAll", "typeArt", "typePerformance", "typeGardens", "typeWildlife", "typeHeritage", "typeImmersive", "typeFamily", "typeOther", … },
  "report":          { "trigger", "modalTitle", "wrongDate", "wrongTime", "wrongVenue", "wrongPrice", "cancelled", "soldOutOption", "other", "submit", … },
  "cookie":          { "message", "accept", "learnMore", … },
  "about":           { "h1", "missionPara", "dataSourceNote", … },
  "faq":             { "visitorsHeading", "publishersHeading", "partnersHeading", "items": [ { "id", "q", "a" } ] },
  "privacy":         { … },
  "contact":         { "h1", "intro", "form": { "category", "name", "email", "message", "submit" }, "categories": { "general", "bug", "dataSource", "takedown", "partnership", "press", "other" } },
  "feedback":        { … },
  "metadata":        { "siteTitle", "siteDescription", "homeTitle", "homeDescription", "exhibitionsTitle", "exhibitionsDescription", … }
}
```

ICU MessageFormat is used for placeholders: `{count}`, `{days}`, `{when}`, `{year}`. Plurals where needed: `"venuesStat": "{count, plural, =0 {No venues} one {# venue} other {# venues}}"` (English) / `"venuesStat": "{count} 个场馆"` (Chinese; Mandarin has no plural inflection).

### 4.2 Long-form Content Strategy

`/about`, `/faq`, `/privacy`, `/contact`, `/feedback` may run several hundred words each. Storage rule (binding, not deferred):

- **Default**: store all content in `messages/{en,zh}.json` as keyed strings, even paragraphs. Anchor links inside FAQ (`/faq#takedown`) work because FAQ uses an array of `{ id, q, a }` objects.
- **Escape hatch**: a single page may switch to per-locale MDX (`apps/web/content/{locale}/<page>.mdx`) only if it satisfies BOTH (a) any single section exceeds ~500 words AND (b) it contains repeated rich markup (lists, headings, links nested inside paragraphs) that would be awkward as JSON strings. The implementation plan must justify any MDX adoption against this gate, not flip to MDX by default.
- The Privacy page is the most likely MDX candidate based on length; About/FAQ/Contact/Feedback should stay JSON.

### 4.3 JSON Key-Parity Test

A vitest test (`apps/web/tests/i18n/messages-parity.test.ts`) recursively walks both JSON trees and asserts the key sets are identical. Any mismatch (missing key on either side, extra key on either side, type mismatch) fails CI. This guards against future drift when new strings are added.

## 5. Component Layer

### 5.1 Server vs Client Translation Hooks

| Context | Hook |
|---|---|
| Server Component (page.tsx, layout.tsx, server children) | `await getTranslations('namespace')` from `next-intl/server` |
| Client Component (`'use client'`) | `useTranslations('namespace')` from `next-intl` |

Messages are loaded once in `app/[locale]/layout.tsx` via `getMessages()` and provided to the client tree via `<NextIntlClientProvider locale={locale} messages={messages}>`.

### 5.2 Components Touched

Must be modified to use translation hooks (every hard-coded English string is replaced by `t('key')`):

- `nav.tsx`, `footer.tsx`, `cookie-notice.tsx`
- `home-client.tsx`, `hero-summary.tsx`
- `category-tabs.tsx`, `date-pills.tsx`, `mobile-filters.tsx`
- `event-card.tsx`, `event-grid.tsx`, `time-section.tsx`, `load-more.tsx`
- `exhibition-card.tsx`, `exhibition-rail.tsx`, `exhibition-end-card.tsx`, `exhibition-time-line.tsx`
- `exhibition-filters.tsx` (in `app/[locale]/exhibitions/`), `visit-date-picker.tsx`, `last-chance-rail.tsx`, `recently-ended.tsx`
- `report-modal.tsx`, `search-bar.tsx`, `static-events.tsx`, `scroll-to-top.tsx`
- `browse-all-nav.tsx`, `related-links.tsx`, `faq-details.tsx`
- `error.tsx`, `not-found.tsx`, `loading.tsx` — both root copies (English fallback) and `[locale]/` copies (translated)
- `app/[locale]/about/page.tsx`, `faq/*`, `privacy/*`, `contact/*`, `feedback/*` — including `app/[locale]/faq/faq-data.tsx` data file

Untouched:

- `analytics-init.tsx`, `ga4-script.tsx`
- `json-ld.tsx` — schema structure unchanged; `WebsiteJsonLd` / `CollectionPageJsonLd` `name`/`description` translated; `Event` `name`/`description` stay English
- All `app/admin/*`, `app/api/*`

### 5.3 Locale Switcher Component

New file: `apps/web/components/locale-switcher.tsx`

```tsx
'use client';
import { useLocale } from 'next-intl';
import { usePathname, useRouter } from '@/i18n/navigation';

export function LocaleSwitcher({ variant }: { variant: 'nav' | 'footer' }) {
  const locale = useLocale();
  const pathname = usePathname();   // locale prefix already stripped
  const router = useRouter();
  const target = locale === 'en' ? 'zh' : 'en';
  const onClick = () => {
    document.cookie = `sg-locale=${target};path=/;max-age=31536000;SameSite=Lax`;
    router.replace(pathname, { locale: target, scroll: false });
  };
  return (
    <button onClick={onClick} aria-label={target === 'zh' ? '切换到中文' : 'Switch to English'}>
      {locale === 'en' ? '中' : 'EN'}
    </button>
  );
}
```

- **Nav variant**: rendered inside `nav.tsx` next to the search icon. Visible on both desktop and mobile (mobile uses the same compact button; nav layout already accommodates one extra ~30 px element).
- **Footer variant**: rendered inside `footer.tsx` as inline text link "中文 / English".
- Switching preserves the current path and query string (search, mockDate, filter all retained) — `usePathname()` from `@/i18n/navigation` returns the path without the locale prefix; `router.replace(pathname, { locale: target })` re-attaches the new prefix.
- The cookie `sg-locale` lives 1 year and is consulted only by `<Link>` navigation inside the site (so links in the footer and content cards default to the user's preferred locale once they have made a choice). It is **not** used for automatic redirects — direct visits to `/` always render English.

### 5.4 Internal `<Link>` Replacement

All site-internal `<Link>` imports change from `next/link` to a wrapper exported from `@/i18n/navigation` (configured per the next-intl App Router docs). The wrapper auto-prefixes the active locale so authoring `<Link href="/about">` from a `/zh/...` page renders `/zh/about`. External links (`https://...`) are unaffected.

This replacement is the single largest mechanical diff in the PR. A grep + codemod gets ~95 % of cases; the rest are reviewed by hand.

## 6. Data Flow

```
Request /zh/exhibitions
  │
  ▼
middleware.ts
  ├─ next-intl middleware:    detects 'zh' prefix, stamps request locale
  └─ consent middleware:      writes sg-consent-default cookie
  │
  ▼
app/[locale]/layout.tsx (Server Component)
  ├─ const locale = (await params).locale
  ├─ if (!['en','zh'].includes(locale)) notFound()
  ├─ const messages = await getMessages()
  └─ <html lang={locale === 'zh' ? 'zh-Hans-SG' : 'en'}>
       <body>
         <NextIntlClientProvider locale={locale} messages={messages}>
           {children}
         </NextIntlClientProvider>
       </body>
     </html>
  │
  ▼
app/[locale]/exhibitions/page.tsx (Server Component)
  ├─ const t = await getTranslations('exhibitions')
  ├─ const events = await getEvents(...)         // English content unchanged
  └─ Renders translated chrome around English event data
  │
  ▼
Client Components (filters, modal, popover, card)
  └─ const t = useTranslations('eventCard') — pulls from NextIntlClientProvider
```

### 6.1 Date / Number Formatting

Existing helpers that produce user-visible text move locale-aware:

| Helper | Change |
|---|---|
| `lib/exhibition-time.ts` | Accepts `locale: 'en' \| 'zh'` parameter; routes to `Intl.DateTimeFormat(locale === 'zh' ? 'zh-Hans-SG' : 'en-SG', ...)`; emoji + numeric counts unchanged; English label `Until DD MMM · Nd left` becomes Chinese `截止 6月23日 · 剩 7 天` |
| `lib/event-utils.ts` (any user-facing strings) | Same locale parameter pattern |
| Any `toLocaleDateString` / `toLocaleString` call | Audit every call site; pass `locale` explicitly instead of relying on browser default |

A new tiny module `lib/format-date.ts` (or extension of an existing helper) wraps `Intl.DateTimeFormat` so call sites need only pass `(date, locale)`.

## 7. SEO / Metadata

### 7.1 hreflang

Every page emits, in `<head>`:

```html
<link rel="alternate" hreflang="en" href="https://sgtoday.sg/<path>" />
<link rel="alternate" hreflang="zh-Hans" href="https://sgtoday.sg/zh/<path>" />
<link rel="alternate" hreflang="x-default" href="https://sgtoday.sg/<path>" />
```

Implemented via `generateMetadata` returning `alternates: { canonical, languages: { en, 'zh-Hans' } }`.

### 7.2 Sitemap

`app/sitemap.ts` (root, NOT inside `[locale]/`) iterates each route × each locale and emits one sitemap entry per (route, locale), each entry annotated with `alternates.languages`. `lastModified` and `changeFrequency` carry over unchanged. Total entries roughly doubles.

### 7.3 `llms.txt`

Stays English-only. The English content is sufficient for LLM citation; keeping a single source avoids drift between two `llms.txt` versions.

### 7.4 JSON-LD Structured Data (`json-ld.tsx`)

- `Event.name` / `Event.description` — always English (mirrors event data)
- `Event.inLanguage` — `'en'` regardless of page locale
- `WebsiteJsonLd.name` / `description`, `CollectionPageJsonLd.name` / `description` — translated per locale
- `WebsiteJsonLd.SearchAction.urlTemplate` — points to the locale-correct search path (`/zh/?search=...` for Chinese)
- `StaticEventsForCrawlers` (`static-events.tsx`) — emits English event titles/venues regardless of page locale, since LLM crawlers index original English event content

## 8. Error Handling & Edge Cases

| Edge | Behavior |
|---|---|
| Unknown locale segment (e.g., `/fr/about`) | `notFound()` in `[locale]/layout.tsx` |
| Missing translation key | next-intl falls back to English value + `console.warn`; configured via `getMessages` fallback option. Production never shows raw `key.path` strings |
| `/zh/admin` (or any deeper) | middleware issues 308 redirect to `/admin/...` (admin not localized) |
| Cookie-only contradicts URL (cookie says `zh`, user opens `/about`) | URL wins. `/about` renders English. Decision 2 ("no auto-redirect") |
| `app/not-found.tsx` (root-level) | English fallback, fires when locale segment is missing entirely |
| `app/[locale]/not-found.tsx` | Translated fallback for known locale |
| `app/[locale]/error.tsx` | Translated error UI using `useTranslations('common')` |
| Cloudflare edge cache returning wrong-locale HTML | Path prefix isolates cache keys: `/about` and `/zh/about` are different cache entries — no risk of mix |

## 9. Testing Strategy (TDD-first)

### 9.1 Unit (vitest)

- `apps/web/tests/i18n/messages-parity.test.ts` — recursive key-set diff between `en.json` and `zh.json`; both must match exactly
- `apps/web/tests/i18n/format-date.test.ts` — snapshot per locale for the existing helpers (`exhibition-time.ts`, etc.)
- `apps/web/tests/components/locale-switcher.test.ts` — RTL test: clicking the switcher writes the cookie and calls `router.replace` with `{ locale: target }`
- All existing component tests wrap rendered tree in `<NextIntlClientProvider locale="en" messages={enMessages}>` so `useTranslations` resolves

### 9.2 E2E (Playwright)

New file: `apps/web/e2e/test10-i18n.spec.ts`

Coverage:

1. `/` renders English content; nav-switcher button shows `中`
2. Click switcher → URL becomes `/zh`; Chinese content renders; cookie `sg-locale=zh` set
3. From `/zh/`, navigating via `<Link href="/about">` lands on `/zh/about` (locale prefix preserved)
4. Direct visit to `/` after cookie is set still renders English (no auto-redirect)
5. `/zh/admin` redirects to `/admin`
6. Footer switcher works identically
7. Switching preserves query string (`?search=foo` stays after switch)
8. Mobile project (375×812) — switcher button reachable on `/zh/exhibitions` and bottom-sheet popover renders Chinese labels

### 9.3 Existing E2E Migration

Existing `e2e/test{1-9}-*.spec.ts` predominantly test the English site under `/`. Decision: **do not parametrize them across locales**. Existing tests stay as-is (asserting English content under `/`); the new `test10-i18n.spec.ts` covers all locale-specific behavior. This avoids doubling test runtime and keeps the existing suite legible.

Where existing tests break (e.g., a test that hard-codes a CSS selector relying on a specific text value) — fix in place. Anywhere that breaks because of route shape change (e.g., now `app/[locale]/...`) — adjust path expectations.

### 9.4 Pre-commit Gate

`/sg-today-precommit-checks` skill is run before every commit and PR — runs tsc, oxlint, vitest, and Playwright. CI must be green to merge.

## 10. Risks & Mitigations

| Risk | Likelihood | Mitigation |
|---|---|---|
| `@cloudflare/next-on-pages` mis-handles `next-intl` middleware on Edge | Medium | Verify with `pnpm --filter @sg-today/web build:cf && pnpm preview:cf` early in implementation. Fallback: switch to `localePrefix: 'always'` (English at `/en/...`) — uglier URLs but simpler routing |
| `<Link>` import migration misses one site-internal link | Medium | Add an oxlint rule (or grep-based pre-commit check) that fails when `next/link` is imported anywhere outside `lib/` and `admin/` |
| Edge runtime middleware exceeds 1 MB | Low | Messages are loaded only in layout, never in middleware |
| Long-form translation quality | Medium | Author hand-translates; ship UI + short copy first, long pages can land in a follow-up PR (incremental ship inside the same epic). Glossary maintained in `docs/i18n-glossary.md` |
| Existing 53 E2E tests break unexpectedly | High | Run pre-commit gate after every step of the implementation plan; do not batch fixes |
| SEO regression on `/` (Google sees redirect or different content) | Low | Decision 2 explicitly chose "no redirect"; `/` always renders English. hreflang tells crawlers about `/zh/...` as a sibling, not a replacement |

## 11. Out of Scope (Explicit Non-Goals)

- Translating event content (titles, descriptions, venues, prices) — events stay English by design
- Translating admin (`/admin/*`) — single-user surface
- Maintaining a Chinese `llms.txt` — single English file is sufficient
- Auto-detecting browser language to redirect — Decision 2 rules this out
- Adding more than two locales (e.g., Malay, Tamil) — the architecture supports it (next-intl is locale-array-driven), but this spec ships English + Chinese only

## 12. Implementation Phasing (Suggested)

The implementation plan (next step, written by the writing-plans skill) will likely break into these chunks. Recorded here as a hint, not a binding sequence:

1. Install `next-intl`, configure `i18n/navigation`, scaffold empty `messages/{en,zh}.json`
2. Migrate `app/` → `app/[locale]/` (mechanical move + import-fix), update `middleware.ts`, root `layout.tsx`
3. Add `LocaleSwitcher`, wire into `nav.tsx` and `footer.tsx`
4. Migrate components from English literals to `t('key')` (one component cluster per commit per CLAUDE.md atomic-commit rule)
5. Translate UI strings (short namespaces) into `messages/zh.json`
6. Translate long-form content (`about`, `faq`, `privacy`, `contact`, `feedback`)
7. Update `sitemap.ts`, `generateMetadata` across all routes for hreflang
8. Add E2E `test10-i18n.spec.ts` (or earlier in TDD style)
9. Verify `build:cf` + `preview:cf` work on Cloudflare; run full pre-commit gate
10. Update `CLAUDE.md` with i18n notes; update `apps/web/e2e/README.md` with locale conventions

Each chunk is a separate atomic commit per the project's commit discipline.
