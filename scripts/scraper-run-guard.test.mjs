import { test } from "node:test";
import assert from "node:assert/strict";
import { runGuard, shouldSkip, slotStart } from "./scraper-run-guard.mjs";

// The daily scrape is dispatched at 03:00 SGT by the Cloudflare worker
// workers/scraper-trigger. scraper.yml keeps its own schedule as a BACKUP for
// the day that worker cannot dispatch — but Actions delivers that schedule
// 5–20h late (2026-12), so on a normal day it arrives long after the worker's
// run and must skip itself, or every day scrapes twice and sends two digests.

const at = (iso) => Date.parse(iso);
const OWN = 47900000000;
const NOW = at("2026-12-08T01:12:00Z"); // a backup trigger 5h31m late (09:12 SGT)

const run = (over) => ({
  id: 47800000001,
  event: "workflow_dispatch",
  status: "completed",
  conclusion: "success",
  created_at: "2026-12-07T19:00:04Z",
  ...over,
});

test("slotStart is the latest 19:00 UTC (03:00 SGT) at or before now", () => {
  assert.equal(slotStart(at("2026-12-08T01:12:00Z")), at("2026-12-07T19:00:00Z"));
  assert.equal(slotStart(at("2026-12-07T19:00:00Z")), at("2026-12-07T19:00:00Z"));
  assert.equal(slotStart(at("2026-12-07T18:59:59Z")), at("2026-12-06T19:00:00Z"));
});

test("no other run since the slot → the backup runs the scrape", () => {
  assert.equal(shouldSkip([], { ownRunId: OWN, now: NOW }).skip, false);
});

test("the worker's dispatched run since the slot → skip", () => {
  const r = shouldSkip([run()], { ownRunId: OWN, now: NOW });
  assert.equal(r.skip, true);
  assert.match(r.reason, /47800000001/);
});

// One scheduled scrape per slot: a failed run is reported by its own digest /
// GitHub's failure mail, and re-running a deterministic failure only doubles it.
test("any state counts — a failed, cancelled or still-running run also skips", () => {
  for (const over of [
    { conclusion: "failure" },
    { conclusion: "cancelled" },
    { status: "in_progress", conclusion: null },
    { status: "queued", conclusion: null },
  ]) {
    assert.equal(shouldSkip([run(over)], { ownRunId: OWN, now: NOW }).skip, true);
  }
});

test("runs from before the slot do not count", () => {
  const yesterday = run({ created_at: "2026-12-07T01:03:04Z" });
  assert.equal(shouldSkip([yesterday], { ownRunId: OWN, now: NOW }).skip, false);
});

test("the run never counts itself", () => {
  const self = run({ id: OWN, event: "schedule", created_at: "2026-12-08T01:11:58Z" });
  assert.equal(shouldSkip([self], { ownRunId: OWN, now: NOW }).skip, false);
});

// Two backup triggers landing in one slot (yesterday's, delivered a day late,
// and today's) must not BOTH skip with nothing else running: the older one
// proceeds, the newer one skips.
test("between two scheduled runs in one slot, only the lower id proceeds", () => {
  const older = run({ id: OWN - 5, event: "schedule", status: "in_progress", conclusion: null });
  const newer = run({ id: OWN + 5, event: "schedule", status: "queued", conclusion: null });
  assert.equal(shouldSkip([older], { ownRunId: OWN, now: NOW }).skip, true);
  assert.equal(shouldSkip([newer], { ownRunId: OWN, now: NOW }).skip, false);
});

test("runGuard never skips a run that is not scheduled", async () => {
  let fetched = false;
  const r = await runGuard({
    eventName: "workflow_dispatch",
    ownRunId: OWN,
    now: NOW,
    fetchRuns: async () => {
      fetched = true;
      return [run()];
    },
  });
  assert.equal(r.skip, false);
  assert.equal(fetched, false);
});

test("runGuard asks for runs created since the slot", async () => {
  let since;
  const r = await runGuard({
    eventName: "schedule",
    ownRunId: OWN,
    now: NOW,
    fetchRuns: async (s) => {
      since = s;
      return [run()];
    },
  });
  assert.equal(since, "2026-12-07T19:00:00.000Z");
  assert.equal(r.skip, true);
});

// Fail open: a duplicate scrape is harmless (upserts are idempotent), a
// skipped one is the silent day this whole mechanism exists to prevent.
test("runGuard runs the scrape when it cannot list runs", async () => {
  const r = await runGuard({
    eventName: "schedule",
    ownRunId: OWN,
    now: NOW,
    fetchRuns: async () => {
      throw new Error("HTTP 502");
    },
  });
  assert.equal(r.skip, false);
  assert.match(r.reason, /HTTP 502/);
});
