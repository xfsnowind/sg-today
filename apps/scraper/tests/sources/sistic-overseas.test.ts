/**
 * SISTIC also sells shows in Japan, Australia, New Zealand and Malaysia. The site lists the shows in
 * Singapore alone, and of an event in several countries its shows in Singapore (#872).
 *
 * `overseas-2026-12-25.json` is what SISTIC answered on that day. None of its 292 events is both in
 * Singapore and abroad, so the events of the last block are MADE UP. Their venue is written the way
 * SISTIC wrote that of FOO FIGHTERS.
 */
import { readFileSync } from "node:fs";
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
const askDeepSeek = vi.hoisted(() =>
  vi.fn(async (_source: string, _text: string, _opts: { title?: string }) => ({ response: null })),
);
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));
vi.mock("../../src/lib/deepseek/deepseek.js", async (original) => ({
  ...(await original<typeof import("../../src/lib/deepseek/deepseek.js")>()),
  callDeepSeekWithFailure: askDeepSeek,
}));

import { takeUpserted } from "../helpers/upsert-capture.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { scrapeSistic } from "../../src/sources/sistic.js";
import { renderHealthDigest } from "../lib/render-digest.js";

type Fields = Record<string, unknown> & { alias: string };
/** One event, by the listing and by its page. No page: the site answers with an error. */
interface Show {
  listed: Fields;
  page?: Fields;
}

const recorded: { listing: Fields[]; details: Record<string, Fields> } = JSON.parse(
  readFileSync(new URL("../fixtures/sistic/overseas-2026-12-25.json", import.meta.url), "utf8"),
);
const RECORDED: Show[] = recorded.listing.map((listed) => ({
  listed,
  page: recorded.details[listed.alias],
}));
const show = (alias: string): Show => RECORDED.find(({ listed }) => listed.alias === alias)!;

/** The rows that a run on 2026-12-25 writes, by their id. */
async function scrape(...shows: Show[]) {
  vi.stubGlobal("fetch", async (url: string) => {
    if (!url.includes("/api/event-detail")) {
      const data = shows.map(({ listed }) => listed);
      return Response.json({ total_records: data.length, data });
    }
    const alias = new URL(url).searchParams.get("code");
    const { page } = shows.find(({ listed }) => listed.alias === alias)!;
    return page ? Response.json(page) : new Response("busy", { status: 500 });
  });
  await scrapeSistic();
  return new Map(takeUpserted().map((row) => [row.source_id, row]));
}

const digest = () => renderHealthDigest({ structureWarnings: drainStructureWarnings() });

beforeEach(() => {
  db.reset();
  resetStructureWarnings();
  askDeepSeek.mockClear();
  vi.stubEnv("DEEPSEEK_API_KEY", "test-key");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-25T03:00:00+08:00"));
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("SISTIC: a show outside Singapore (#872)", () => {
  it.each([
    ["axs-rockinon-sonic", "in Tokyo, tagged Japan"],
    ["axs-naruto-2027", "in Kyoto, tagged Japan"],
    ["axs-jp-kooza", "in Tokyo, without a tag"],
    [
      "axs-foofighters-2026",
      "in Australia and New Zealand, by a venue that has the country of Singapore",
    ],
    ["lite_dfeimmersive26", "in Johor Bahru, with an id like any other"],
  ])("%s gets no row: %s", async (alias) => {
    expect([...(await scrape(show(alias))).keys()]).toEqual([]);
  });

  it.each([
    ["yoko0227", "a composer from Japan at the Esplanade, sold by AXS"],
    ["makoto0227", "films from Japan at The Star"],
    ["SOT2708-1a", "two halls in Singapore, as Various Venues"],
    ["ssost2627", "Various Venues, and no word on which"],
    ["letsgoeast", "a venue without a point on the map"],
    ["yuja0127", "no venue at all"],
  ])("%s keeps its row: %s", async (alias) => {
    expect([...(await scrape(show(alias))).keys()]).toEqual([alias]);
  });

  // The tag can also stand for where an act is from. No recorded show in Singapore has one.
  it("keeps a show that is tagged Japan and at a hall in Singapore", async () => {
    const { listed, page } = show("makoto0227");
    const rows = await scrape({ listed: { ...listed, tag_name: "Japan" }, page });
    expect([...rows.keys()]).toEqual(["makoto0227"]);
  });

  it("keeps a show at a hall in Singapore whatever its id is", async () => {
    const alias = "axs-yoko-2027";
    const { listed, page } = show("yoko0227");
    const rows = await scrape({ listed: { ...listed, alias }, page: { ...page, alias } });
    expect([...rows.keys()]).toEqual([alias]);
  });

  it.each(["axs-jp-kooza", "axs-foofighters-2026"])(
    "gives %s no row either when its page was not read",
    async (alias) => {
      const rows = await scrape(
        { listed: show(alias).listed },
        { listed: show("yoko0227").listed },
      );
      expect([...rows.keys()]).toEqual(["yoko0227"]);
    },
  );

  it("asks DeepSeek nothing about it", async () => {
    // Notes that no parser of ours reads, so a show in Singapore is asked about.
    const event_date_notes =
      "<p>Doors open one hour before each show. From 9 Jan 2027 the evening begins at 7pm on some days</p>";
    const at = (alias: string): Show => ({
      listed: show(alias).listed,
      page: { ...show(alias).page!, event_date_notes },
    });
    await scrape(at("axs-rockinon-sonic"), at("makoto0227"));
    expect(askDeepSeek.mock.calls.map(([, , { title }]) => title)).toEqual(["makoto0227"]);
  });
});

describe("SISTIC: the digest on the shows outside Singapore (#872)", () => {
  it("says how many there are and which, and that nobody has to act", async () => {
    await scrape(...RECORDED);
    const { subject, text } = await digest();
    expect(text).toContain(
      "✅ No action needed (1):\n" +
        "  - sistic: 7 shows outside Singapore are not on the site, by choice: " +
        "ROCKIN'ON SONIC 2027 (SGC Hall Ariake, Japan); " +
        "忍劇「NARUTO-ナルト-」 (Kyoto Minamiza Theatre, Japan); " +
        "Earth Corporation KOOZA Tokyo (Odaiba Big Top); " +
        "Pretty Guardian Sailor Moon -Shining Theater Shinagawa Tokyo- " +
        "(Shinagawa Prince Hotel Club eX, Japan); " +
        "Summer Sonic 2026 (Various Venues, Japan); " +
        "FOO FIGHTERS | TAKE COVER TOUR (AUSTRALIA & NEW ZEALAND) (Various Venues, AUS & NZ); " +
        "Cinematic VR Walkthrough Experience (DFE Immersive Experience, Lotus's Bukit Indah).\n",
    );
    expect(text).not.toContain("Watch");
    expect(subject).not.toContain("ACTION REQUIRED");
  });

  it("says nothing on a day without any", async () => {
    await scrape(show("yoko0227"));
    expect(drainStructureWarnings()).toEqual([]);
  });

  const stored = (status: string) =>
    db.reset({
      events: [
        {
          id: "k",
          source: "sistic",
          source_id: "axs-jp-kooza",
          title: "Earth Corporation KOOZA Tokyo",
          status,
          is_recurring: false,
          start_time: "2027-02-23T16:00:00+00:00",
          end_time: "2027-04-02T16:00:00+00:00",
          updated_at: "2026-12-23T02:05:00+00:00",
        },
      ],
    });

  it("names one that the site still lists by its stored row", async () => {
    stored("active");
    await scrape(show("axs-jp-kooza"), show("yoko0227"));
    const { subject, text } = await digest();
    expect(text).toContain(
      "⚠️ Watch (1):\n" +
        "  - sistic: 1 active rows are of events that this run leaves out by choice, so nothing " +
        "updates them and the site still lists them: axs-jp-kooza (stored 2027-02-24).\n",
    );
    expect(subject).not.toContain("ACTION REQUIRED");
  });

  it("does not name its stored row once that is off the site", async () => {
    stored("cancelled");
    await scrape(show("axs-jp-kooza"), show("yoko0227"));
    const { text } = await digest();
    expect(text).not.toContain("Watch");
    expect(text).not.toContain("Needs action");
  });
});

describe("SISTIC: an event in Singapore and abroad (#872, made up)", () => {
  /** A tour whose stops are written like those of FOO FIGHTERS, with one in Singapore. */
  function tour(alias: string, inSingapore: string, abroad: string[], page: object = {}): Show {
    const { listed, page: foo } = show("axs-foofighters-2026");
    const stops = [...abroad.slice(0, 1), inSingapore, ...abroad.slice(1)];
    const description = `<ul>${stops
      .map(
        (stop) =>
          `<li>${stop.replace(/^[^–]+/, (place) => `<strong>${place.trim()}</strong> `)}</li>`,
      )
      .join("")}</ul>`;
    return {
      listed: { ...listed, alias, title: "MADE UP: World Tour", tag_name: null },
      page: {
        ...foo,
        alias,
        tag_name: null,
        venue_name: { ...(foo!.venue_name as object), description },
        ...page,
      },
    };
  }
  const JAPAN = ["Osaka – Kyocera Dome | Tue 17 Nov 2026", "Tokyo – Tokyo Dome | Fri 22 Jan 2027"];
  const MALAYSIA = ["Kuala Lumpur – Axiata Arena | Thu 5 Nov 2026"];

  it.each([
    ["axs-made-up-2027", JAPAN],
    ["madeup1127", MALAYSIA],
  ])("%s is listed with its shows in Singapore alone", async (alias, abroad) => {
    const row = (
      await scrape(
        tour(
          alias,
          "Singapore – Singapore Indoor Stadium | Sat 20 & Sun 21 Nov 2027, 8pm",
          abroad,
          {
            event_date_notes: "<p>Doors open at 5pm in every city</p>",
            ticket_pricing:
              "<p>Kuala Lumpur: S$60, S$90<br>Singapore: S$128, S$228 &amp; S$388<br>Tokyo: ¥19,500</p>",
          },
        ),
      )
    ).get(alias)!;
    expect(row).toMatchObject({
      start_time: "2027-11-20T20:00:00+08:00",
      description: "Singapore Indoor Stadium",
      price_min: 128,
      price_max: 388,
    });
    expect(row.end_time).toContain("2027-11-21");
    expect(row._pendingOccurrences!.map((o) => `${o.date} ${o.start_time}`)).toEqual([
      "2027-11-20 20:00",
      "2027-11-21 20:00",
    ]);
    expect(drainStructureWarnings()).toEqual([]);
  });

  it("has the one night in Singapore, and no time when SISTIC gives none", async () => {
    const alias = "axs-made-up-2027";
    const singapore = "Singapore – National Stadium | Sat 20 Nov 2027";
    const row = (await scrape(tour(alias, singapore, JAPAN))).get(alias)!;
    expect(row).toMatchObject({
      start_time: "2027-11-20T00:00:00+08:00",
      description: "National Stadium",
    });
    expect(row.is_recurring ?? false).toBe(false);
  });

  it("has no price when SISTIC does not say what the tickets in Singapore cost", async () => {
    const { listed, page } = tour(
      "madeup1127",
      "Singapore – National Stadium | Sat 20 Nov 2027",
      MALAYSIA,
      { ticket_pricing: "<p>Cat 1: S$90<br>Cat 2: S$60</p>" },
    );
    const priced = { ...listed, min_price: "60", max_price: "90", price: "S$60 - S$90" };
    const row = (await scrape({ listed: priced, page })).get("madeup1127")!;
    expect([row.price_min, row.price_max, row.is_free]).toEqual([null, null, false]);
  });

  it("is not listed when no day in Singapore can be read, and the digest names it", async () => {
    const alias = "axs-made-up-2027";
    const singapore = "Singapore – Singapore Indoor Stadium | date to be announced";
    expect(await scrape(tour(alias, singapore, JAPAN))).toEqual(new Map());
    const { subject, text } = await digest();
    expect(text).toContain(
      "⚠️ Watch (1):\n" +
        `  - sistic: ${alias} is in Singapore and abroad, but no day in Singapore could be read, ` +
        "so it is not on the site: ",
    );
    expect(subject).not.toContain("ACTION REQUIRED");
  });
});
