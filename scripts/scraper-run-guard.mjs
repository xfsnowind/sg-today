#!/usr/bin/env node
/**
 * Should this SCHEDULED scraper run skip itself?
 *
 * The daily scrape is dispatched at 03:00 SGT by the Cloudflare worker
 * workers/scraper-trigger, because Actions' own schedule started 5–20h late
 * every day in the week to 2026-12-08 and was dropped on 12-03 and 12-08.
 * scraper.yml keeps a schedule only as a BACKUP for a day the worker cannot
 * dispatch. On a normal day that backup arrives hours after the worker's run,
 * and without this check every day would scrape twice and send two digests.
 *
 * Rule: skip when any other run of scraper.yml was created since today's
 * 03:00 SGT slot, in any state (one scheduled scrape per slot; a failed run
 * reports itself). Between two scheduled runs in one slot, the lower id runs.
 * Fail OPEN: if the runs cannot be listed, scrape — a duplicate is harmless
 * (upserts are idempotent), a skipped day is the bug this exists to end.
 *
 * No dependencies, so the guard job needs no `pnpm install`.
 *
 * Usage (from scraper.yml): node scripts/scraper-run-guard.mjs
 * Env: GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_EVENT_NAME.
 * Prints skip=true|false (and appends it to $GITHUB_OUTPUT when set).
 */
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** Must match TRIGGER_CRON in workers/scraper-trigger/src/plan.ts (config-parity test). */
const SLOT_UTC_HOUR = 19;
const SLOT_UTC_MINUTE = 0;

/** The latest 19:00 UTC (03:00 SGT) at or before `now`. */
export function slotStart(now) {
  const d = new Date(now);
  const today = Date.UTC(
    d.getUTCFullYear(),
    d.getUTCMonth(),
    d.getUTCDate(),
    SLOT_UTC_HOUR,
    SLOT_UTC_MINUTE,
  );
  return today <= now ? today : today - 86_400_000;
}

/** `runs` are GitHub API workflow_run objects (id, event, status, created_at). */
export function shouldSkip(runs, { ownRunId, now }) {
  const slot = slotStart(now);
  const blocking = runs.filter(
    (r) =>
      r.id !== ownRunId &&
      Date.parse(r.created_at) >= slot &&
      (r.event !== "schedule" || r.id < ownRunId),
  );
  if (blocking.length === 0) {
    return {
      skip: false,
      reason: `no other run since ${new Date(slot).toISOString()} — this backup run scrapes`,
    };
  }
  const r = blocking[0];
  return {
    skip: true,
    reason: `run ${r.id} (${r.event}, ${r.status}${r.conclusion ? `/${r.conclusion}` : ""}) already covers the slot from ${new Date(slot).toISOString()}`,
  };
}

export async function runGuard({ eventName, ownRunId, now, fetchRuns }) {
  if (eventName !== "schedule") {
    return { skip: false, reason: `${eventName} run — only the scheduled backup can skip` };
  }
  const since = new Date(slotStart(now)).toISOString();
  try {
    return shouldSkip(await fetchRuns(since), { ownRunId, now });
  } catch (err) {
    return {
      skip: false,
      reason: `could not list runs (${err instanceof Error ? err.message : err}) — scraping rather than risking a missed day`,
    };
  }
}

async function fetchRunsFromGitHub(since) {
  const { GITHUB_TOKEN, GITHUB_REPOSITORY } = process.env;
  const url =
    `https://api.github.com/repos/${GITHUB_REPOSITORY}/actions/workflows/scraper.yml/runs?` +
    new URLSearchParams({ created: `>=${since}`, per_page: "100" });
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "sgtoday-scraper-run-guard",
    },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = await res.json();
  if (!Array.isArray(body.workflow_runs)) throw new Error("no workflow_runs in response");
  return body.workflow_runs;
}

async function main() {
  const result = await runGuard({
    eventName: process.env.GITHUB_EVENT_NAME,
    ownRunId: Number(process.env.GITHUB_RUN_ID),
    now: Date.now(),
    fetchRuns: fetchRunsFromGitHub,
  });
  console.log(`skip=${result.skip} — ${result.reason}`);
  if (!result.skip && /could not list runs/.test(result.reason)) {
    console.log(`::warning::scraper backup guard: ${result.reason}`);
  }
  if (result.skip) console.log(`::notice::Skipping the backup scrape: ${result.reason}`);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `skip=${result.skip}\n`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  await main();
}
