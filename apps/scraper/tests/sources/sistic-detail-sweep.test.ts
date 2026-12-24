/**
 * SISTIC's detail pages are judged together, once per scrape (#601). Each
 * request used to record its own failure, so a detail API that had moved read as
 * so many withdrawn events, which need no action, while every show lost its time,
 * its sessions and its release time.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase({
    schema: {
      events: {
        unique: [["source", "source_id"]],
        children: { event_occurrences: "event_id" },
      },
    },
  });
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue({ created: 0 }),
}));

import { scrapeSistic } from "../../src/sources/sistic.js";
import {
  drainFetchFailures,
  resetFetchFailures,
} from "../../src/lib/health/fetch-failure-stats.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { renderHealthDigest } from "../lib/render-digest.js";

// Runs longer than 14 days, so the occurrence pass asks again for a detail that
// the first pass did not get.
const listed = Array.from({ length: 10 }, (_, i) => ({
  title: `Weekend Musical ${i}`,
  alias: `show-${i}`,
  event_date: "Sat, 06 Mar - Sun, 28 Mar 2027",
  start_date: "Sat, 6 Mar 2027",
  end_date: "Sun, 28 Mar 2027",
}));

/** The digest of a scrape in which the first events' details answer so. */
async function digestWhen(answers: Array<() => Response>) {
  vi.stubGlobal("fetch", async (url: string) => {
    if (!url.includes("/api/event-detail")) {
      return Response.json({ total_records: listed.length, data: listed });
    }
    const alias = new URL(url).searchParams.get("code")!;
    const answer = answers[Number(alias.replace("show-", ""))];
    return answer ? answer() : Response.json({ alias, event_date: "" });
  });
  await scrapeSistic();
  return renderHealthDigest({
    fetchFailures: drainFetchFailures(),
    structureWarnings: drainStructureWarnings(),
  });
}

const gone = () => new Response("", { status: 404 });
const withdrawn = () => Response.json({ data: [], header: [] });
const down = () => new Response("", { status: 503 });

describe("sistic detail pages answering 404 in one scrape", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-12-20T00:00:00+08:00"), toFake: ["Date"] });
    vi.stubEnv("DEEPSEEK_API_KEY", "");
    resetFetchFailures();
    resetStructureWarnings();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each([
    ["with a 404", gone],
    ["that it has no such event", withdrawn],
  ])("raises the subject when 6 of 10 answer %s", async (_, answer) => {
    const { subject, text } = await digestWhen(Array(6).fill(answer));

    expect(text).toContain("sistic: 6 of 10 pages checked answered 404");
    // The second pass asks them again, and its failures join the same count.
    expect(text).not.toContain("not live");
    expect(subject).toContain("ACTION REQUIRED");
  });

  it("lists one of 10 as a page that is not live", async () => {
    const { subject, text } = await digestWhen([gone]);

    expect(text).toContain("sistic: the listing names 1 page that is not live");
    expect(subject).not.toContain("ACTION REQUIRED");
  });

  // The other sources only watch a page or two that is down.
  it("still raises the subject for a single 503", async () => {
    const { subject } = await digestWhen([down]);

    expect(subject).toContain("ACTION REQUIRED");
  });

  it("records a page that was down when the scrape breaks off after it", async () => {
    const unreadable = () => Response.json({ alias: "show-1", event_date_notes: 5 });

    await expect(digestWhen([down, unreadable])).rejects.toThrow();

    expect(drainFetchFailures()).toMatchObject([{ source: "sistic", status: 503 }]);
  });

  it("does not count a page that is down among those that answered", async () => {
    const { text } = await digestWhen([...Array(5).fill(gone), down]);

    expect(text).toContain("sistic: 5 of 9 pages checked answered 404");
  });

  it("counts a page that answers the second pass among those that answered", async () => {
    const downOnce = () => {
      let requests = 0;
      return () => (requests++ === 0 ? down() : Response.json({ event_date: "" }));
    };
    const { text } = await digestWhen([
      ...Array(5).fill(gone),
      ...Array.from({ length: 5 }, downOnce),
    ]);

    // 5 of 10 is not most of them. Without the second answers it was 5 of 5.
    expect(text).toContain("sistic: the listing names 5 pages that are not live");
    expect(text).not.toContain("pages checked answered 404");
  });
});
