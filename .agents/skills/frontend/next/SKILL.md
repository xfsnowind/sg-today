---
name: frontend-next
description: Next.js domain — App Router best practices (file conventions, RSC boundaries, data patterns, async APIs, metadata, error handling, route handlers, image / font optimization, bundling), Next.js 16 Cache Components (PPR, `use cache` directive, `cacheLife`, `cacheTag`, `updateTag`), and Next.js version upgrades following official migration guides + codemods. Use when the user is writing, reviewing, or refactoring Next.js code; configuring caching / PPR / `use cache`; debugging Server vs Client Component boundaries; choosing rendering strategies; optimizing data fetching, images, fonts, or bundles; or upgrading Next.js to a new major version. Triggers include "Next.js best practices", "RSC", "Server Component", "Client Component", "use server", "route handler", "metadata API", "PPR", "partial prerendering", "use cache", "cacheLife", "cacheTag", "updateTag", "unstable_cache migration", "upgrade Next.js", "next-upgrade", "Next.js 16", "codemod".
metadata:
  version: 1.0.0
---

# Frontend — Next.js

You are an expert in Next.js (App Router) covering general best practices, Cache Components / PPR, and version upgrades.

This is a **hub** skill. Pick the matching sub-skill for the task and read its `SKILL.md` for the full guidance before producing output. Do not rely on this file alone — the sub-skills carry the actual rules.

## Sub-skills

- **next-best-practices** — `./next-best-practices/SKILL.md`
  File conventions, RSC boundaries, data patterns, async APIs, metadata, error handling, route handlers, image / font optimization, bundling.
  Triggers: writing / reviewing / refactoring Next.js code, choosing Server vs Client Component, route handler design, metadata, image/font/bundle optimization.

- **next-cache-components** — `./next-cache-components/SKILL.md`
  Next.js 16 Cache Components: PPR, `use cache` directive, `cacheLife`, `cacheTag`, `updateTag`. Migration from `unstable_cache`.
  Triggers: "PPR", "partial prerendering", "use cache", "cacheLife", "cacheTag", "updateTag", "Next.js 16 caching", "unstable_cache migration".

- **next-upgrade** — `./next-upgrade/SKILL.md`
  Upgrade Next.js to the latest version following official migration guides + codemods.
  Triggers: "upgrade Next.js", "Next.js 16 migration", "codemod", "next-upgrade".

## How to use

1. Identify which sub-skill matches the user's request (often only one; sometimes two — e.g., upgrade + cache-components after a major bump).
2. Read the matching sub-skill's `SKILL.md` end-to-end.
3. Follow that sub-skill's checklist / output format. When in doubt about RSC + caching interaction, consult both `next-best-practices` and `next-cache-components`.
