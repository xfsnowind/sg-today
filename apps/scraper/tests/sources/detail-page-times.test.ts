/**
 * luma and meetup take the start and the end of an event from the schema.org Event on its own
 * page, when that starts half an hour or more away from what the listing says. What a page that
 * fails does is in `detail-page-fetch-failures.test.ts`.
 */
import { describe, expect, it, vi } from "vitest";
import type { ScraperEvent } from "@sg-today/types";

vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/store/upsert.js", () => ({}));

import { enrichFromDetailJsonLd } from "../../src/sources/luma.js";
import { enrichOnlineEventTimezones } from "../../src/sources/meetup.js";
import { jsonLd } from "../helpers/source-pages.js";

const LISTED = { start_time: "2027-01-05T19:00:00+08:00", end_time: "2027-01-05T21:00:00+08:00" };
const listed = (id: string) =>
  ({ ...LISTED, source_url: `https://x/${id}`, _meetupOnline: true }) as unknown as ScraperEvent;
const timesOf = ({ start_time, end_time }: ScraperEvent) => ({ start_time, end_time });
/** String() throws on it. */
const noText = { toString: null, valueOf: null };

const PAGES: [string, object | null, typeof LISTED][] = [
  ["29 minutes later", { startDate: "2027-01-05T19:29:00+08:00" }, LISTED],
  [
    "30 minutes later",
    { startDate: "2027-01-05T19:30:00+08:00", endDate: "2027-01-05T21:30:00+08:00" },
    { start_time: "2027-01-05T11:30:00.000Z", end_time: "2027-01-05T13:30:00.000Z" },
  ],
  [
    "30 minutes earlier",
    { startDate: "2027-01-05T18:30:00+08:00", endDate: "2027-01-05T20:30:00+08:00" },
    { start_time: "2027-01-05T10:30:00.000Z", end_time: "2027-01-05T12:30:00.000Z" },
  ],
  [
    "another start without an end",
    { startDate: "2027-01-05T19:00:00+07:00" },
    { ...LISTED, start_time: "2027-01-05T12:00:00.000Z" },
  ],
  [
    "another start with an end that is no date",
    { startDate: "2027-01-05T19:00:00+07:00", endDate: "late" },
    { ...LISTED, start_time: "2027-01-05T12:00:00.000Z" },
  ],
  [
    "only the end differs",
    { startDate: LISTED.start_time, endDate: "2027-01-05T23:00:00+08:00" },
    LISTED,
  ],
  ["a start that is no date", { startDate: "soon", endDate: LISTED.end_time }, LISTED],
  ["no start", { endDate: "2027-01-05T23:00:00+08:00" }, LISTED],
  ["a start that is no text", { startDate: noText }, LISTED],
  ["no Event", null, LISTED],
];

describe.each([
  ["luma", enrichFromDetailJsonLd],
  ["meetup", enrichOnlineEventTimezones],
])("%s: the times of an event's own page", (_source, read) => {
  it.each(PAGES)("%s", async (_name, event, times) => {
    // The second page is another hour off, so a page that throws must not end the reading.
    const answers = [
      event ? jsonLd(event) : "<html></html>",
      jsonLd({ startDate: "2027-01-05T20:00:00+08:00" }),
    ];
    const rows = [listed("a"), listed("b")];

    const corrected = await read(rows, async () => new Response(answers.shift()));

    expect(rows.map(timesOf)).toEqual([
      times,
      { ...LISTED, start_time: "2027-01-05T12:00:00.000Z" },
    ]);
    expect(corrected).toBe(times === LISTED ? 1 : 2);
  });

  it("does not stand in for a listed start that is no date", async () => {
    const row = { ...listed("a"), start_time: "soon" };
    const page = async () => new Response(jsonLd({ startDate: "2027-01-05T20:00:00+08:00" }));

    expect(await read([row], page)).toBe(0);
    expect(row.start_time).toBe("soon");
  });
});
