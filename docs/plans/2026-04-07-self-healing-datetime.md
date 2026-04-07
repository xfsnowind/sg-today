# Self-Healing Date/Time System — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a closed-loop system where DeepSeek LLM auto-fixes date/time extraction failures, with an admin review fallback for edge cases.

**Architecture:** Scraper extracts raw text, Rule Engine tries cached DB rules, Validator checks result, DeepSeek auto-fixes failures, Email digest reports, Admin page handles remaining edge cases.

**Tech Stack:** Next.js 15 App Router, Supabase (DB + Auth), DeepSeek API, Resend email, Tailwind CSS v4, vitest

**Spec:** docs/specs/2026-04-06-self-healing-datetime-system.md

**Status:** Tasks 1-13 COMPLETE. 136 tests passing. System operational.

---

## Completed Tasks

- [x] **Task 1:** Database Migration — `date_format_rules` table + events review columns
- [x] **Task 2:** Update Types — DateFormatRule, DeepSeekResponse, ValidationResult, EventInsert fields
- [x] **Task 3:** Validator (TDD) — 6 tests: midnight_utc, inverted_end, expired
- [x] **Task 4:** Rule Engine (TDD) — 5 tests: match by priority, skip inactive, broken rules
- [x] **Task 5:** DeepSeek Client — callDeepSeek() with extraction prompt
- [x] **Task 6:** Auto-Fix Pipeline (TDD) — 5 tests: reusable+confident, one-off, low confidence
- [x] **Task 7:** Email Service — Resend API digest (no npm dependency, uses fetch)
- [x] **Task 8:** raw_date_text in all 12 scrapers — 953/1085 events populated
- [x] **Task 9:** Runner Integration — runValidationAndAutoFix() after dedup, cron at 05:00 SGT
- [x] **Task 10:** Admin Auth — Supabase Auth, admin user created, /admin/* routes protected
- [x] **Task 11:** Admin Review Page — dashboard + detail + correction form + rule editor + API routes
- [x] **Task 12:** Admin Rules Page — grouped by source, toggle active, delete, priority display
- [x] **Task 13:** End-to-End — 136 tests passing, build succeeds, server running, 9 rules seeded

## Next Steps

See: `docs/plans/2026-04-08-handler-chain-refactor.md` — refactor to make DB rules primary and scrapers thin.
