/**
 * The lowest price of a SISTIC event is that of a ticket one adult can buy alone (#892). SISTIC's
 * own `min_price` is the lowest of every ticket: a child's, a dog's, one of a bundle, one whose sale
 * is over, or one that its page does not have.
 *
 * `ticket-pricing-2026-12-25.json` has the prices of the listing and the `ticket_pricing` of the page
 * as SISTIC answered on that day.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = await vi.hoisted(async () => {
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));

import { takeUpserted } from "../helpers/upsert-capture.js";
import { scrapeSistic } from "../../src/sources/sistic.js";

interface Priced {
  min_price: string | null;
  max_price: string | null;
  price?: string | null;
  ticket_pricing: string;
  promotions?: { title: string }[];
}

const RECORDED: Record<string, Priced> = JSON.parse(
  readFileSync(
    new URL("../fixtures/sistic/ticket-pricing-2026-12-25.json", import.meta.url),
    "utf8",
  ),
);

/** What a run at 3am of `day` writes of an event with these prices. */
async function priceOf(event: string | Priced, day = "2026-12-25") {
  const { ticket_pricing, promotions, ...prices } =
    typeof event === "string" ? RECORDED[event] : event;
  vi.setSystemTime(new Date(`${day}T03:00+08:00`));
  const show = { alias: "show1027", start_date: "Sat, 02 Oct 2027", end_date: "Sat, 02 Oct 2027" };
  vi.stubGlobal("fetch", async (url: string) =>
    Response.json(
      url.includes("/api/event-detail")
        ? { ...show, event_date: "Sat, 2 Oct 2027, 8pm", ticket_pricing, promotions }
        : { total_records: 1, data: [{ ...show, ...prices, title: "A show" }] },
    ),
  );
  await scrapeSistic();
  const [{ price_min, price_max, is_free }] = takeUpserted();
  return { min: price_min, max: price_max, is_free };
}

const lowest = async (event: string | Priced, day?: string) => (await priceOf(event, day)).min;

/** An event of these lines whose lowest price in the listing is `min`. */
const made = (min: number, max: number | null, ...lines: string[]): Priced => ({
  min_price: String(min),
  max_price: max === null ? null : String(max),
  ticket_pricing: `<p>${lines.join("<br>")}</p>`,
});

beforeEach(() => {
  db.reset();
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("SISTIC: the lowest price is that of a ticket one adult can buy alone (#892)", () => {
  it.each([
    ["khufu2027", "29 is for 8 to 17 years", 35],
    ["sentosa2024", "35 is a child's", 44.9],
    ["scentopia2022", "65 is a child's", 95],
    ["asmfb2026", "17 is a concession of 16.50, and a resident pays 19.50", 19.5],
    ["asmed2027", "22 is a concession of 21.50, and a resident pays 24.50", 24.5],
    ["lkc2015", "9 is a child's, and the price stands before its ticket", 17],
    ["dogcruise", "36 is a small dog's", 179.85],
    ["blast0127", "the listing has no minimum, and 13.50 is a senior's", 15],
    ["lite_ouat2027", "5 is a child's, and 18 is for four", 6],
  ])("%s: %s", async (event, _, min) => {
    expect(await lowest(event)).toBe(min);
  });

  it("is not that of a member while others can buy a ticket (made up)", async () => {
    const event = made(90, 100, "10% Member - $90", "Non-member - $100");
    expect(await lowest(event)).toBe(100);
  });

  // The listing has the 24 of the concession too, so the price goes on to the general ticket.
  it("is not that of an early bird whose day is over", async () => {
    expect(await lowest("lite_voiceofagen2026", "2026-12-20")).toBe(24);
    expect(await lowest("lite_voiceofagen2026", "2026-12-21")).toBe(30);
    expect(await lowest("lite_shalini27")).toBe(45);
    expect(await lowest("lite_ffpianosalon0204", "2027-02-28")).toBe(15);
    expect(await lowest("lite_ffpianosalon0204", "2027-03-01")).toBe(25);
  });

  it("is not that of an early bird whose days stand on a line above it (made up)", async () => {
    const event = made(
      65,
      120,
      "Early Bird",
      "- 18 Dec 2026, 10.00 am - 07 Jan 2027, 11.59 pm",
      "- VIP: S$110",
      "- General Admission: S$65",
      "",
      "Standard",
      "- 08 Jan 2027, 12.00 am onwards",
      "- VIP: S$120",
      "- General Admission: S$75",
    );
    expect(await lowest(event, "2027-01-07")).toBe(65);
    expect(await lowest(event, "2027-01-08")).toBe(75);
  });

  it.each([
    ["finalfantasy0527", "68, and its lists begin at 78", 78],
    ["lite_gregniemczuk27", "36, and it has 45 and a concession of 40", 45],
    ["xmasdinnercruise1226", "120, and it has 245 and a child's 125", 245],
  ])("%s: is the lowest of the page when that does not have %s", async (event, _, min) => {
    expect(await lowest(event)).toBe(min);
  });
});

describe("SISTIC: the lowest price of the listing stands (#892)", () => {
  // Whether such a seat counts is the owner's decision (D35 in #69).
  it.each([
    ["mothers0527", 98],
    ["chithra0127", 80],
    ["henn0127", 48],
    ["simf2027galvin", 30],
  ])("%s: for a seat with a restricted view", async (event, min) => {
    expect(await lowest(event)).toBe(min);
  });

  it.each([
    ["lite_travelsketchingworkshop01", "a member's", 90],
    ["cnyws0127a", "a bundle of two", 10],
    ["lite_avocadopianoseedsjantomarch2027", "a child and an adult", 55],
  ])("%s: when every ticket is for %s", async (event, _, min) => {
    expect(await lowest(event)).toBe(min);
  });

  it.each([
    ["lite_rewrites2", "a preview", 14],
    ["west1226", "a preview", 50],
    ["1724160", "one of its shows", 67],
  ])("%s: for %s", async (event, _, min) => {
    expect(await lowest(event)).toBe(min);
  });

  it("when the page has prices above the highest of the listing alone (nyecruise1226)", async () => {
    expect(await lowest("nyecruise1226")).toBe(295);
  });

  it.each([
    [
      "stands in one line with others",
      made(20, 80, "Standard: S$30 / Students: S$20", "VIP: S$80"),
    ],
    ["is for a child or an adult", made(20, 80, "Adult or child: S$20", "VIP: S$80")],
    ["is written without a dollar", made(20, 80, "Students: 20 dollars", "Standard: S$30")],
    ["is above a price of the page", made(20, 80, "Standard: S$30, S$15", "Students: S$20")],
    ["is the one that is for sale", made(20, 80, "Until 30 Dec 2026: S$20", "Standard: S$30")],
    ["ends in no year", made(20, 80, "Early Bird: S$20 (until 30 Nov)", "Standard: S$30")],
    ["is for sale from a day on", made(20, 80, "From 1 Dec 2026: S$20", "VIP: S$80")],
  ])("when it %s (made up)", async (_, event) => {
    expect(await lowest(event)).toBe(20);
  });
});

describe("SISTIC: an event that its page calls free (#892)", () => {
  it("is free when the listing has 0 as its highest price alone", async () => {
    const free = { min: null, max: null, is_free: true };
    expect(await priceOf("lite_chinesechoralfestival9")).toEqual(free);
    expect(await priceOf("cinema0127")).toEqual(free);
  });

  it("is not free when the page has a price too (made up)", async () => {
    const event = { ...made(0, null, "Free Entry for children", "Adults: S$20"), min_price: null };
    expect(await priceOf(event)).toEqual({ min: null, max: null, is_free: false });
  });
});
