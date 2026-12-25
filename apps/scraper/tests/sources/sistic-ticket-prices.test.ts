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
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { scrapeSistic } from "../../src/sources/sistic.js";
import { renderHealthDigest } from "../lib/render-digest.js";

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
  resetStructureWarnings();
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

  // SISTIC puts each paragraph on a line of its own.
  it("is not that of an early bird whose days and prices have an empty line between (made up)", async () => {
    const event = made(60, 108, "Early Bird");
    event.ticket_pricing =
      "<p>Early Bird</p>\n<p>- 2 Nov 2026 - 22 Nov 2026</p>\n<p>- S$98, S$60</p>\n" +
      "<p>Standard</p>\n<p>- S$108, S$70</p>";
    expect(await lowest(event)).toBe(70);
  });

  it.each(["Promotion", "Promo price", "Super Saver", "Introductory price"])(
    "is not that of a '%s' whose day is over (made up)",
    async (name) => {
      const event = made(65, 120, `${name} (until 20 Dec 2026): S$65`, "Standard: S$75");
      expect(await lowest(event)).toBe(75);
    },
  );

  it.each([
    ["a child's in brackets", ["Standard (Child): S$20", "Standard (Adult): S$30"], 30],
    [
      "a child's on a public holiday",
      [
        "Child (Weekday): S$20",
        "Child (Weekend & Public Holiday): S$25",
        "Adult (Weekday): S$30",
        "Adult (Weekend & Public Holiday): S$35",
      ],
      30,
    ],
    [
      "a child's behind its price",
      [
        "S$293.76 - (Adult age 13 years old and above)",
        "S$20 (Child - 4 to 12 years old)",
        "$35.97 (Small dog &lt;10kg, minimum of 2 adults or an adult with a child)",
      ],
      293.76,
    ],
    ["a child's below that of one adult", ["1 Adult: S$35", "1 Child: S$20", "VIP: S$80"], 35],
    ["a child's or a student's", ["Child / Student: S$20", "Adult or student: S$25"], 25],
    ["a group's", ["Group of 4 adults: S$20", "Under 16s: S$22", "Adult: S$30"], 30],
    ["a toddler's or a teenager's", ["Toddler: S$20", "Teen (13 to 17): S$25", "Adult: S$30"], 30],
    [
      "a child's that includes a fee",
      ["Child (incl. booking fee): S$20", "Adult (incl. booking fee): S$30", "VIP: S$45"],
      30,
    ],
    ["a child's beside a charge", ["Child: S$20", "Booking fee: S$4 a ticket", "Adult: S$30"], 30],
  ] as [string, string[], number][])("is not %s (made up)", async (_, lines, min) => {
    expect(await lowest(made(20, 400, ...lines))).toBe(min);
  });

  // The listing has the prices without the service charge of 10% and the GST of 9%: 295 is the
  // child's S$353.71 of the page, and 315 the adult's S$377.69.
  it("has the charges that the page has and the listing leaves out (nyecruise1226)", async () => {
    expect(await priceOf("nyecruise1226")).toEqual({ min: 377.69, max: 377.69, is_free: false });
  });

  it("has these charges in the highest price too (made up)", async () => {
    const both = made(80, 100, "Cat 2: $95.92", "Cat 1: $119.90");
    expect(await priceOf(both)).toMatchObject({ min: 95.92, max: 119.9 });
    const ofThree = made(80, 200, "Child: $95.92", "Adult: $119.90", "VIP: $239.80");
    expect(await priceOf(ofThree)).toMatchObject({ min: 119.9, max: 239.8 });
  });

  it.each([
    [
      "has the highest price of the listing",
      ["Child: $80", "Adult: $95", "VIP: $100 ($119.90 nett)"],
    ],
    ["has no such price", ["Child: $80", "Adult: $95", "Dinner with a show: $120"]],
  ])("keeps the highest price of the listing when the page %s (made up)", async (_, lines) => {
    expect(await priceOf(made(80, 100, ...lines))).toMatchObject({ min: 95, max: 100 });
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

  it("when the page has prices above the highest of the listing alone (made up)", async () => {
    expect(await lowest(made(295, 315, "Adult: $378.69", "Child: $353.71"))).toBe(295);
  });

  it.each([
    ["one adult", ["1 Adult: S$20", "2 Adults: S$35", "VIP: S$80"]],
    ["one adult, before a dash", ["1 Adult - $20", "2 Adults - $35", "Premium Kit - $80"]],
    ["all, with a note on children", ["Cat 1: S$48", "Cat 2: S$20 (children below 2 are free)"]],
    ["all, with a note on a bundle", ["Cat 1: S$48", "Cat 2: S$20 (bundle of 4: S$70)"]],
    ["families", ["Family show, children welcome: S$20", "Show with dinner: S$35"]],
    ["a class for children", ["Kids Trial Class - $20", "Term of 10 sessions - $80"]],
    ["a concert of the young", ["Youth Orchestra: S$20", "Gala Dinner: S$35"]],
    ["others, on a line with that of all", ["S$25 (Standard) / S$20 (Concession)", "VIP: S$80"]],
    ["a child, and no other is an adult's", ["Child: S$20", "Family Room: S$45"]],
    ["a child, and an adult comes with one", ["Child: S$20", "Adult & Child Bundle: S$35"]],
    ["a child, and an adult pays for both", ["Child: S$20", "Adult & Child: S$35"]],
    ["children and their parents", ["Kids & Parents: S$20 each", "VIP: S$35"]],
    ["teenagers and all above", ["Teens & above: S$20", "Premium: S$35"]],
    ["all, and the page has a VIP's alone", ["General Admission: see below", "VIP: S$35"]],
  ])("when it is that of a ticket for %s (made up)", async (_, lines) => {
    expect(await lowest(made(20, 80, ...lines))).toBe(20);
  });

  // A fee, a voucher and a deposit are what a price includes, and say nothing of who can buy it.
  it.each([
    [["General Admission (incl. booking fee): S$25", "VIP: S$45"]],
    [["Advance (incl. booking fee): S$25", "At the door: S$30"]],
    [["General Admission (includes 1 drink voucher): S$25", "VIP (includes a bottle): S$48"]],
    [["Standard (deposit payable on site): S$25", "Premium: S$45"]],
    [["Entry with drink voucher - $25", "Dinner set - $48"]],
    [["Registration fee: S$25", "With event T-shirt: S$45"]],
    [["S$25 (excludes booking fee)", "S$45 (VIP)"]],
  ])("when it is that of %s (made up)", async (lines) => {
    expect(await lowest(made(25, 48, ...lines))).toBe(25);
  });

  // The next ticket for one adult is that of S$25.
  it("when the next ticket has a word for a charge in its name (made up)", async () => {
    const event = made(20, 38, "Child: S$20", "Standard with a drink voucher: S$25", "VIP: S$38");
    expect(await lowest(event)).toBe(20);
  });

  it.each([
    ["children and teenagers", ["Child (4 to 6): S$20", "Teen (13 to 17): S$30"]],
    ["toddlers and juniors", ["Toddler: S$20", "Junior: S$30"]],
  ])("when every ticket is for %s (made up)", async (_, lines) => {
    expect(await lowest(made(20, 30, ...lines))).toBe(20);
  });

  // One person comes to all of them.
  it("when it is that of a package of sessions (made up)", async () => {
    const event = made(120, 200, "Package of 4 sessions: S$120", "Unlimited pass: S$200");
    expect(await lowest(event)).toBe(120);
    const next = made(20, 38, "Child: S$20", "Package of 4 lessons: S$35", "Adult: S$38");
    expect(await lowest(next)).toBe(20);
  });

  // Only the price of an early bird ends: after a sale for a few the tickets are on sale to all.
  it.each([
    [["Priority Sale: 1 Dec 2026 - 3 Dec 2026", "Cat 2: S$98", "", "VIP Package", "S$188"]],
    [["Priority booking until 3 Dec 2026", "Cat 2: S$98", "", "Suites: S$188"]],
    [["Promoter Presale: 1 Dec 2026 - 3 Dec 2026", "Cat 2: S$98", "", "Suites: S$188"]],
    [["Promoter's sale: 1 Dec 2026 - 3 Dec 2026", "Cat 2: S$98", "", "Suites: S$188"]],
    [["Promotional presale until 3 Dec 2026: S$98", "Suites: S$188"]],
    [["UOB Cardmembers: 1 Dec 2026 - 3 Dec 2026", "Cat 2: S$98", "", "Suites: S$188"]],
    [["Early access: 1 Dec 2026 - 3 Dec 2026", "Cat 2: S$98", "", "Suites: S$188"]],
    [["Standard: S$98 (exchange until 20 Dec 2026)", "Suites: S$188"]],
    [["Presale: 1 Dec 2026 - 3 Dec 2026", "Cat 2: S$98", "", "VIP: S$188"]],
    [["Pre-sale", "1 Dec 2026, 10am - 3 Dec 2026, 10am", "Cat 2: S$98", "", "VIP: S$188"]],
    [
      [
        "General sale: from 4 Dec 2026",
        "Presale: 1 Dec 2026 - 3 Dec 2026",
        "Cat 2: S$98",
        "",
        "Lounge: S$150",
      ],
    ],
  ])("when it stands beside the days of a sale that is over: %s (made up)", async (lines) => {
    expect(await lowest(made(98, 188, ...lines))).toBe(98);
  });

  it.each([
    ["a family room", ["Child: S$20", "Family Room: S$45"]],
    ["a ticket with a voucher", ["Child: S$20", "Standard with a drink voucher: S$25"]],
    ["lessons", ["Child: S$20", "Package of 4 lessons: S$35"]],
    ["a price above the highest", ["Child: S$20", "Adult: S$90"]],
    ["a family of 4", ["Child: S$20", "Family of 4: S$38"]],
    ["a couple", ["Child: S$20", "Couple: S$38"]],
    ["a table", ["Child: S$20", "Table for 4: S$38"]],
    ["a class for six", ["Child: S$20", "Adult (private class for 6): S$80"]],
  ])(
    "and the digest says so, when it is a child's and the next is that of %s (made up)",
    async (_, lines) => {
      await priceOf(made(20, 80, ...lines));
      const { text } = await renderHealthDigest({ structureWarnings: drainStructureWarnings() });
      expect(text).toContain(
        "⚠️ Watch (1):\n  - sistic: show1027: its page does not say that one adult can buy a ticket for its " +
          "lowest price, S$20, nor what one costs, so the site keeps that price.",
      );
    },
  );

  it.each([
    ["is raised", ["Child: S$20", "Adult: S$30"]],
    ["is raised past that of a sale that is over", ["Early Bird until 20 Dec 2026: S$20", "S$30"]],
    ["is that of every ticket", ["Child: S$20", "Student: S$30"]],
    ["is that of a senior", ["Seniors 60 & above: S$20", "Standard: S$30"]],
    ["is that of anyone", ["Standard: S$20", "Family Room: S$45"]],
  ])("and the digest says nothing, when it %s (made up)", async (_, lines) => {
    await priceOf(made(20, 80, ...lines));
    expect(drainStructureWarnings()).toEqual([]);
  });

  it("when the next price is that of a voucher (made up)", async () => {
    const event = made(20, 60, "Adult: S$60", "Child: S$20", "Includes a S$25 F&B voucher");
    expect(await lowest(event)).toBe(20);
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

  const isFree = async (...lines: string[]) =>
    (await priceOf({ ...made(0, null, ...lines), min_price: null })).is_free;

  it.each([
    "Free Admission",
    "<strong>Free entry.</strong>",
    "Free, by registration",
    "Admission: Free",
  ])("is free when '%s' is all that its page has (made up)", async (pricing) => {
    expect(await isFree(pricing)).toBe(true);
  });

  it.each([
    ["has a price too", ["Free Entry for children", "Adults: S$20"]],
    ["is free for some", ["Free entry for children", "Adult prices to be announced"]],
    [
      "has a drink",
      ["Ticket prices will be announced soon", "Each comes with a complimentary drink"],
    ],
    ["has seats", ["Free Seating"]],
    ["says nothing", [""]],
  ])("is not free when the page %s (made up)", async (_, lines) => {
    expect(await isFree(...lines)).toBe(false);
  });
});
