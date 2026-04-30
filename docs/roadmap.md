# Roadmap

Future features the user has flagged for upcoming work. Captured 2026-04-30.
Each item is a directional intent, not a committed spec — refine before
implementation.

## 1. Chinese language support

Add Chinese (中文) UI to the web app alongside English. Open questions to
resolve before building:

- Locale routing strategy: subpath (`/zh/...`) vs cookie vs `Accept-Language`?
  Subpath plays best with the existing SSG dynamic routes (`/events/[date]/[category]`).
- Translation surface: static UI strings only, or also event titles /
  descriptions? Auto-translating user-visible event copy means a DeepSeek /
  Claude pipeline in the scraper similar to `runCategoryFix` rather than a
  pure web change.
- Source events are mostly English; some sistic / sportshub / nlb listings
  include CJK characters — verify the existing categorisation regexes still
  work once we mix locales in a single index.
- Sitemaps + `hreflang` tags for SEO parity.

## 2. More night-life data sources

Goal: improve coverage of bars, clubs, late-night gigs, ticketed nightlife
events. Current sources skew toward family / arts / exhibitions. Candidates
to evaluate (each needs a feasibility check on robots.txt, ToS, and whether
they expose a clean JSON API or require HTML scraping):

- Resident Advisor (ra.co) — clubbing / electronic
- Bandsintown / Songkick — gig listings
- TimeOut Singapore nightlife section
- HoneyKids / SG Magazine event feeds (some overlap with existing sources)
- Boiler Room SG, Dance Music SG community calendars
- Venue-direct: Zouk, Headquarters, Marquee, Cé La Vi event pages

Things to keep in mind:

- Nightlife events shift the time-bucket distribution heavily toward 20:00+
  — confirm the existing `TIME_SECTIONS` split still feels right after these
  sources land.
- Many nightlife venues don't publish ticket prices openly; the
  `categorizeEvent` price detection will need to handle "from $40 cover" /
  "members free" shapes.

## 3. Google Ads + Google Tag

Beyond the existing GA4 (`@sg-today/analytics` `trackEvent`), add:

- **Google Tag Manager** as the single deployment surface so future tags
  (Meta Pixel, TikTok, conversion pixels) don't each need a code change.
  Replace the direct gtag injection in `apps/web/app/layout.tsx` with GTM,
  keeping `trackEvent` as the abstraction that pushes to `dataLayer`.
- **Google Ads conversion tracking** — at minimum tag `event_card_click` and
  `share_event` as conversions. Decide whether outbound source clicks count
  as a conversion (likely yes for ticketed events with affiliate codes).
- **Consent Mode v2** if we're going to run Ads in EU traffic; not strictly
  needed for SG-only targeting but cheap to set up early.
- Monitor LCP after GTM lands — third-party tag scripts are a frequent
  source of CLS / TBT regressions. The recent perf work that split
  supabase-js off the main bundle would be wasted if GTM injects 200 KB of
  marketing scripts into the critical path. Use a `defer` or post-load
  injection pattern.
