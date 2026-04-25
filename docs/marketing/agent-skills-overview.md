# Marketing Agent Skills Overview

**Location:** `.agents/skills/marketing/`
**Total:** 38 skills (organized in 7 subcategories: seo, content, conversion, strategy, analytics, email, product)

These are reusable marketing agent skills available for SG Today. Each skill is a self-contained SKILL.md with instructions, templates, and evaluation criteria.

---

## Skills by Category

### SEO & Search

| Skill | Description | SG Today Relevance |
|-------|-------------|-------------------|
| `seo-audit` | Audit and diagnose SEO issues | High — audit sgtoday.sg SEO health |
| `ai-seo` | Optimize for AI search engines, get cited by LLMs | High — appear in ChatGPT/Gemini answers for "events singapore" |
| `programmatic-seo` | Create SEO pages at scale with templates | High — already doing this with 45 SSG pages |
| `schema-markup` | Add/fix structured data (JSON-LD) | High — already have Event + WebSite schema |
| `site-architecture` | Plan URL structure, navigation, internal linking | Medium — review `/events/[date]/[category]` structure |
| `directory-submissions` | Submit to startup/SaaS/AI directories | Medium — get sgtoday.sg listed on directories |

### Content & Social

| Skill | Description | SG Today Relevance |
|-------|-------------|-------------------|
| `social-content` | Create social media content for any platform | High — use alongside our rednote/instagram skills |
| `content-strategy` | Plan what content to create and topics to cover | High — plan blog/newsletter content |
| `copywriting` | Write/improve marketing copy | High — landing page copy, CTA text |
| `copy-editing` | Edit and improve existing copy | Medium — refresh descriptions |
| `community-marketing` | Build online communities for growth | High — Reddit, Telegram community strategy |

### Conversion & Growth

| Skill | Description | SG Today Relevance |
|-------|-------------|-------------------|
| `page-cro` | Optimize marketing pages for conversion | High — optimize homepage engagement |
| `referral-program` | Create referral/word-of-mouth programs | Medium — future "share plan" feature |
| `email-sequence` | Create email drip campaigns | Medium — newsletter welcome sequence |
| `lead-magnets` | Create lead magnets for email capture | Medium — "weekly free events PDF" |
| `ab-test-setup` | Plan and design A/B tests | Medium — test different CTAs, layouts |
| `popup-cro` | Optimize popups/modals for conversion | Medium — newsletter signup modal |
| `signup-flow-cro` | Optimize signup/registration flows | Low — no signup currently |
| `form-cro` | Optimize forms for conversion | Low — only report form |

### Strategy & Research

| Skill | Description | SG Today Relevance |
|-------|-------------|-------------------|
| `competitor-profiling` | Research and analyze competitors | High — profile Fever, TimeOut, Eventbrite |
| `competitor-alternatives` | Create comparison/alternative pages | Medium — "SG Today vs TimeOut" pages |
| `customer-research` | Conduct/analyze customer research | Medium — understand user needs |
| `marketing-ideas` | Generate marketing ideas and strategies | High — brainstorm growth tactics |
| `marketing-psychology` | Apply behavioral science to marketing | Medium — engagement hooks |
| `launch-strategy` | Plan product launches/announcements | High — plan Reddit/小红书 launch |
| `pricing-strategy` | Pricing and monetization decisions | Low — free product currently |

### Analytics & Ads

| Skill | Description | SG Today Relevance |
|-------|-------------|-------------------|
| `analytics-tracking` | Set up/audit analytics tracking | High — GA4 setup, event tracking |
| `paid-ads` | Paid advertising on Google/Meta/LinkedIn | Low — organic first |
| `ad-creative` | Generate ad creative and copy | Low — not running ads yet |

### Email & Retention

| Skill | Description | SG Today Relevance |
|-------|-------------|-------------------|
| `cold-email` | Write B2B cold emails | Medium — hotel/venue partnership outreach |
| `churn-prevention` | Reduce churn, retention strategies | Low — no subscriptions |
| `sales-enablement` | Pitch decks, one-pagers | Medium — STB/hotel partnership decks |

### Product & Revenue

| Skill | Description | SG Today Relevance |
|-------|-------------|-------------------|
| `product-marketing-context` | Create foundational product marketing doc | High — set up once, used by all skills |
| `free-tool-strategy` | Build free tools for lead gen | Low |
| `aso-audit` | App Store optimization | Low — no app |
| `onboarding-cro` | Optimize user onboarding | Low — no onboarding |
| `paywall-upgrade-cro` | Optimize upgrade/paywall screens | Low — no paywall |
| `revops` | Revenue operations | Low — pre-revenue |

---

## Priority Skills for SG Today (Recommended Order)

1. **`product-marketing-context`** — Set up first. Creates `.agents/product-marketing-context.md` that all other skills read.
2. **`seo-audit`** — Run against sgtoday.sg to find quick wins
3. **`analytics-tracking`** — Verify GA4 setup is comprehensive
4. **`launch-strategy`** — Plan the Reddit + 小红书 launch
5. **`competitor-profiling`** — Profile Fever, TimeOut, Eventbrite
6. **`content-strategy`** — Plan blog + newsletter content pipeline
7. **`schema-markup`** — Audit existing JSON-LD, add BreadcrumbList
8. **`ai-seo`** — Optimize for ChatGPT/Gemini citations
9. **`community-marketing`** — Reddit + Telegram strategy
10. **`email-sequence`** — Newsletter welcome + weekly drip

---

## How to Use

```bash
# These are .agents/ skills, organized by category under .agents/skills/marketing/.
# Read the SKILL.md for instructions, then follow the workflow manually
# or use them as reference when working on marketing tasks.

# Example: read the SEO audit skill
cat .agents/skills/marketing/seo/seo-audit/SKILL.md

# Example: read the launch strategy skill
cat .agents/skills/marketing/strategy/launch-strategy/SKILL.md
```
