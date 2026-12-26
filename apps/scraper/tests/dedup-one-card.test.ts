/**
 * One card for an event that is listed several times under titles that differ (#742), and
 * a card each for what two places hold, whatever the titles share: the owner decided that
 * on 2026-12-25 (#852). The rows are from the catalogue of 2026-12-23, except where a test
 * says that they are made up. Each test asserts the titles the site still shows.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("./helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../src/lib/store/supabase.js", () => ({ supabase: db.client }));

import { dedup } from "../src/dedup.js";

interface Listing {
  title: string;
  /** Singapore time, "2026-10-11 08:00". */
  from: string;
  /** Null when the source does not say when it is over. */
  to: string | null;
  source?: string;
  /** The community that runs a onePA event: its description ends with the name. */
  by?: string;
  /** What a onePA page says in front of that name. */
  text?: string;
  /** Where it is held, which stands in front of that text since #853. */
  place?: string;
  description?: string;
  /** Also how onepa.ts stores an event that was cancelled. */
  soldOut?: boolean;
  /** The day the source listed it last, when that was not today. */
  listed?: string;
  /** What the cheapest ticket costs, or 0 when it is free. */
  price?: number;
  url?: string;
}

const utc = (sgt: string) => new Date(`${sgt.replace(" ", "T")}:00+08:00`).toISOString();

const visible = () =>
  db
    .rows("events")
    .filter((row) => row.status === "active")
    .map((row) => row.title);

/** What the site shows of these listings after the daily dedup, and after the next one. */
async function shown(...listings: Listing[]) {
  db.reset({
    events: listings.map(
      (
        {
          title,
          from,
          to,
          source = "onepa",
          by,
          text,
          place,
          description,
          soldOut,
          listed,
          price,
          url,
        },
        i,
      ) => ({
        id: `id-${i}`,
        title,
        source,
        description:
          description ??
          (by ? `${place ? `📍 ${place} — ` : ""}${text ?? "Come and join us!"} (${by})` : null),
        start_time: utc(from),
        end_time: to && utc(to),
        status: "active",
        is_sold_out: soldOut ?? false,
        source_url: url ?? null,
        is_free: price === 0,
        price_min: price || null,
        currency: "SGD",
        created_at: "2026-09-01T19:00:00.000Z",
        updated_at: `${listed ?? "2026-12-23"}T19:00:00.000Z`,
      }),
    ),
  });
  await dedup();
  const titles = visible();
  await dedup();
  expect(visible()).toEqual(titles);
  return titles;
}

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

/** The same pages with the place in front of their text (#853), a room of the community. */
const withPlace = (listings: Listing[]) =>
  listings.map((page) => ({ ...page, place: page.by && `Hall 1 (${page.by})` }));

const at = (from: string, to: string, source?: string) => ({ from, to, source });

/** The text of the Family Sports & Health Fiesta, which each community's page has. */
const FIESTA =
  "Get ready for an action-packed morning at the Family Sports & Health Fiesta! 🎉 Gather your " +
  "family and join us for a fun-filled day of fitness, games and community bonding! Whether you're " +
  "looking to break a sweat, try something new, or simply spend quality time together, there's " +
  "something for everyone.🔥 Challenge yourselves with FaM³Rox – our";

describe("one event with a sign-up page in several communities", () => {
  const kksb = {
    ...at("2026-10-11 08:00", "2026-10-11 10:30"),
    text:
      "Kasih Keluarga, Sihat Bersama (KKSB) @ Marsiling-Yew Tee is a family and community health " +
      "event that brings families and seniors together to stay active, learn about healthy living " +
      "and strengthen family bonds.The event will feature health and wellness resources related to " +
      "Chronic Kidney Disease (CKD) Awareness, and other",
  };
  const fiesta = at("2026-10-11 08:00", "2026-10-11 12:30");
  const cycle =
    "As part of Joo Chiat Car-Free Day, join us for a leisurely walk or cycle around the " +
    "neighbourhood! 🚲Take a break from the usual hustle and bustle, explore Joo Chiat at a slower " +
    "pace, and enjoy the sights and sounds of our vibrant neighbourhood together with family";
  const briskwalk = {
    ...at("2026-08-09 08:00", "2026-08-09 09:30"),
    text: FIESTA.replaceAll("Fiesta", "Briskwalk"),
  };
  const sports = at("2027-01-16 08:00", "2027-01-16 12:00");

  it.each<[string, Listing[]]>([
    [
      "the community behind, in front, and in the text too",
      [
        {
          title: "Kasih Keluarga, Sihat Bersama (KKSB) @ Marsiling-Yew Tee (Woodgrove)",
          by: "Woodgrove CC",
          ...kksb,
        },
        {
          title: "Marsiling MAEC - Kasih Keluarga, Sihat Bersama (KKSB) @ Marsiling-Yew Tee",
          by: "Marsiling CC",
          ...kksb,
        },
        {
          title:
            "[Yew Tee CC MAEC] Kasih Keluarga, Sihat Bersama (KKSB) @ Marsiling-Yew Tee (11 October 2026)",
          by: "Yew Tee CC",
          ...kksb,
          text: `[Yew Tee CC MAEC] ${kksb.text.slice(0, -26)}`,
        },
      ],
    ],
    [
      "texts that are cut at another word",
      [
        {
          title: "Family Sports & Health Fiesta (Yuhua)",
          by: "Yuhua CC",
          text: `${FIESTA} very own family-friendly challenging fitness acti...`,
          ...fiesta,
        },
        {
          title: "Family Sports and Health Fiesta (Taman Jurong)",
          by: "Taman Jurong CC",
          text: `${FIESTA} family-friendly challenge designed for all ages.💃...`,
          ...fiesta,
        },
        {
          title: "Nanyang MAEC Family Sports & Health Fiesta 2026",
          by: "Nanyang CC",
          text: `${FIESTA} family-friendly challenge designed for all ages.💃...`,
          ...fiesta,
        },
      ],
    ],
    [
      "pages that start an hour apart, and a slash spelled two ways",
      [
        {
          title: "Walk/Cycle In Conjunction with Joo Chiat Car-Free Day",
          by: "Marine Parade CC",
          text: cycle,
          ...at("2026-10-03 15:00", "2026-10-03 18:00"),
        },
        {
          title: "Walk / Cycle In Conjunction with Joo Chiat Car-Free Day",
          by: "MacPherson CC",
          text: `${cycle} and friends! Participants will assemble at 3.30pm`,
          ...at("2026-10-03 16:00", "2026-10-03 18:00"),
        },
      ],
    ],
    [
      "a date in front, behind, and not at all (the text is made up)",
      [
        {
          title: "SG61 Tampines GRC Briskwalk (Tampines Boulevard)",
          by: "Block 936 Tampines Edge Park",
          ...briskwalk,
        },
        {
          title: "SG61 Tampines GRC Briskwalk (Tampines East) (9 August 2026)",
          by: "Tampines East CC",
          ...briskwalk,
        },
        {
          title: "20260809 SG61 Tampines GRC Briskwalk (Tampines North)",
          by: "Tampines North CC",
          ...briskwalk,
        },
      ],
    ],
    [
      "a month and a year, which are no 26th (the text is made up)",
      [
        {
          title: "Ang Mo Kio-Hougang Acacia RN - Singapore Food Expo (May 26)",
          by: "Ang Mo Kio-Hougang Acacia RN",
          text: FIESTA,
          ...at("2026-05-30 11:00", "2026-05-30 15:00"),
        },
        {
          title: "Singapore Food Expo (Yuhua)",
          by: "Yuhua CC",
          text: FIESTA,
          ...at("2026-05-30 11:00", "2026-05-30 15:00"),
        },
      ],
    ],
    [
      "one day written in four ways (made up)",
      [
        {
          title: "Family Sports Fiesta (Yuhua) - 16 January 2027",
          by: "Yuhua CC",
          text: FIESTA,
          ...sports,
        },
        {
          title: "20270116 Family Sports Fiesta (Pioneer)",
          by: "Pioneer CC",
          text: FIESTA,
          ...sports,
        },
        {
          title: "Family Sports Fiesta (Nanyang) 16 Jan 27",
          by: "Nanyang CC",
          text: FIESTA,
          ...sports,
        },
        {
          title: "Family Sports Fiesta (Jurong Spring) 16.1.27",
          by: "Jurong Spring CC",
          text: FIESTA,
          ...sports,
        },
      ],
    ],
  ])("%s", async (_, listings) => {
    expect(await shown(...listings)).toHaveLength(1);
    expect(await shown(...[...listings].reverse())).toHaveLength(1);
    expect(await shown(...withPlace(listings))).toHaveLength(1);
    // A page that has left the listing keeps the form it was stored in.
    expect(await shown(...withPlace(listings.slice(0, 1)), ...listings.slice(1))).toHaveLength(1);
  });
});

describe("what two places hold is two events (#852)", () => {
  const storytime = at("2027-01-16 11:30", "2027-01-16 12:00", "nlb");
  const telling = at("2026-07-18 11:30", "2026-07-18 12:15", "nlb");
  const kayak = {
    ...at("2026-07-01 09:00", "2026-07-31 17:00"),
    text: FIESTA.replaceAll("Family Sports & Health Fiesta", "PA Family Playground 2026"),
  };
  const halloween = at("2026-10-31 17:30", "2026-10-31 21:00");
  const outing = at("2027-01-09 07:30", "2027-01-09 20:00");
  const guitar = "This Is Home - Guitar & Cajon Playing For Beginners";

  it.each<[string, Listing[]]>([
    [
      "a storytime in several libraries",
      [
        { title: "Storytime at Bukit Batok Library", ...storytime },
        { title: "Storytime at Tampines Library", ...storytime },
        { title: "Storytime at Central Library", ...storytime },
      ],
    ],
    [
      "libraries behind a bar, in a long title",
      [
        {
          title: "[Reading Comes Alive!] National Day Storytelling | Sembawang Library",
          ...telling,
        },
        {
          title: "[Reading Comes Alive!] National Day Storytelling | Harbourfront Library",
          ...telling,
        },
      ],
    ],
    [
      "libraries behind a bar, which are two words of many (made up pair)",
      [
        {
          title: "Learn Digital Smartphone Photography Basics With Friends | Bedok Library",
          ...telling,
        },
        {
          title: "Learn Digital Smartphone Photography Basics With Friends | Bishan Library",
          ...telling,
        },
      ],
    ],
    [
      "libraries that only the text names",
      [
        {
          title: "Library Learning Journey",
          description: "📍 Serangoon Library — About the Programme",
          ...at("2027-01-08 11:30", "2027-01-08 13:00", "nlb"),
        },
        {
          title: "Library Learning Journey",
          description: "📍 Clementi Library — About the Programme",
          ...at("2027-01-08 11:30", "2027-01-08 13:00", "nlb"),
        },
      ],
    ],
    [
      "libraries that only the text names, behind a title that ends like a place",
      [
        {
          title: "Police Pals @ Libraries",
          description: "📍 Central Library — About the Event",
          ...at("2026-11-21 11:30", "2026-11-21 12:00", "nlb"),
        },
        {
          title: "Police Pals @ Libraries",
          description: "📍 Tampines Library",
          ...at("2026-11-21 11:30", "2026-11-21 12:00", "nlb"),
        },
      ],
    ],
    [
      "two libraries, one with all the words of the other (made up pair)",
      [
        { title: "Toploader Jam | Jurong Library", ...telling },
        { title: "Toploader Jam | Jurong West Library", ...telling },
      ],
    ],
    [
      "places that only the title names, while the page says Others",
      [
        {
          title: "Kelab Membaca Ilham Pustaka @ Wisma Geylang Serai",
          description: "📍 Others — About the Event",
          ...telling,
        },
        {
          title: "Kelab Membaca Ilham Pustaka @ Our Tampines Hub",
          description: "📍 Others — About the Event",
          ...telling,
        },
      ],
    ],
    [
      "libraries in front of a bar",
      [
        {
          title: "Make Inclusive Tech Sunday @ Woodlands Library | MakeIT",
          ...at("2027-01-10 12:00", "2027-01-10 17:00", "nlb"),
        },
        {
          title: "Make Inclusive Tech Sunday @ Punggol Library | MakeIT",
          ...at("2027-01-10 12:00", "2027-01-10 17:00", "nlb"),
        },
      ],
    ],
    [
      "the library bus, which is no library",
      [
        {
          title: "MOLLY Weekend Outreach @ Marine Drive View",
          ...at("2026-12-27 09:00", "2026-12-27 12:00", "nlb"),
        },
        {
          title: "MOLLY Weekend Outreach @ Whampoa CC",
          ...at("2026-12-27 13:30", "2026-12-27 16:00", "nlb"),
        },
      ],
    ],
    [
      "one course at three places",
      [
        {
          title: `${guitar} @ Novena Square`,
          ...at("2026-12-23 10:00", "2026-12-23 11:00", "sistic"),
        },
        {
          title: `${guitar} @ Tampines Plaza 2`,
          ...at("2026-12-23 11:00", "2026-12-23 12:00", "sistic"),
        },
        {
          title: `${guitar} @ One Commonwealth`,
          ...at("2026-12-23 15:00", "2026-12-23 16:00", "sistic"),
        },
      ],
    ],
    [
      "one tour in two gardens (made up pair)",
      [
        {
          title: "Edible Garden Tour @ Chinese Garden",
          ...at("2026-11-21 09:00", "2026-11-21 10:00", "nparks"),
        },
        {
          title: "Edible Garden Tour @ Pasir Panjang Park",
          ...at("2026-11-21 09:00", "2026-11-21 10:00", "nparks"),
        },
      ],
    ],
    [
      "kayaks of one campaign with one text, at two waters",
      [
        {
          title:
            "PA Family Playground 2026: TWO-FOR-ONE FAMILY KAYAK RENTAL PACKAGE AT PASSION WAVE @ SEMBAWANG",
          by: "PAssion Wave @ Sembawang",
          ...kayak,
        },
        {
          title:
            "PA Family Playground 2026: TWO-FOR-ONE FAMILY KAYAK RENTAL PACKAGE AT PASSION WAVE @ PASIR RIS",
          by: "PAssion Wave @ Pasir Ris",
          ...kayak,
        },
      ],
    ],
    [
      "the same when the titles are cut in front of the place, but the clubs are called after it",
      [
        {
          title:
            "PA-NTUC-SAFRA campaign: 1-FOR-1 KAYAK RENTAL FOR PASSION, NTUC & SAFRA CARD MEMBERS AND NSMEN AT PAS",
          by: "PAssion Wave @ Sembawang",
          ...kayak,
        },
        {
          title:
            "PA-NTUC-SAFRA campaign: 1-FOR-1 KAYAK RENTAL FOR PASSION, NTUC & SAFRA CARD MEMBERS AND NSMEN AT PAS",
          by: "PAssion Wave @ Pasir Ris",
          ...kayak,
        },
      ],
    ],
    [
      "a party of two estates, whose text names the estate",
      [
        {
          title: "Vista Oasis @ Bidadari RN - Halloween Mystery 2026: Chapter 2",
          by: "Vista Oasis @ Bidadari RN",
          text: `${FIESTA} Vista Oasis @ Bidadari RN`,
          ...halloween,
        },
        {
          title: "Woodleigh Hillside @ Bidadari RN - Halloween Mystery 2026: Chapter 2",
          by: "Woodleigh Hillside @ Bidadari RN",
          text: `${FIESTA} Woodleigh Hillside @ Bidadari RN`,
          ...halloween,
        },
      ],
    ],
    [
      "an outing with one name, whose texts begin alike and go on differently (made up)",
      [
        {
          title: "Family Night Out (Punggol West)",
          by: "Punggol West CC",
          text: `${FIESTA} two-way transport, the bus leaves from level two near main entrance at 5.15pm`,
          ...halloween,
        },
        {
          title: "Family Night Out (Sengkang East)",
          by: "Rivervale CC",
          text: `${FIESTA} tickets cost $12, children below three years enter free, bring your own food`,
          ...halloween,
        },
      ],
    ],
    [
      "a festival that each neighbourhood holds",
      [
        {
          title: "BEZ5 Mid-Autumn Festival 2026",
          by: "Bishan East Zone 5 RN",
          ...at("2026-09-19 17:00", "2026-09-19 20:00"),
        },
        {
          title: "MSRN Mid-Autumn Festival 2026",
          by: "Mount Sinai RN",
          ...at("2026-09-19 17:30", "2026-09-19 20:00"),
        },
        {
          title: "20260919 Longvale Mid-Autumn Celebration 2026",
          by: "Longvale RN",
          ...at("2026-09-19 18:00", "2026-09-19 22:00"),
        },
      ],
    ],
    [
      "a festival under one full title",
      [
        {
          title: "Christmas Carnival 2026",
          by: "Woodlands Zone 7 RN",
          ...at("2026-12-12 17:00", "2026-12-12 20:00"),
        },
        {
          title: "(TKGRN) Christmas Carnival 2026",
          by: "Tai Keng Gardens RN",
          ...at("2026-12-12 17:00", "2026-12-12 20:00"),
        },
      ],
    ],
    [
      "a class of the health board, 45 minutes later in the next estate",
      [
        {
          title: "TPE Zone 1 RN Zumba Gold 26.12.26",
          by: "Toa Payoh East Zone 1 RN",
          ...at("2026-12-26 09:30", "2026-12-26 10:30"),
        },
        {
          title: "Toa Payoh East Zone 5 RN - HPB Zumba Gold 26 Dec 26",
          by: "Toa Payoh East Zone 5 RN",
          ...at("2026-12-26 10:15", "2026-12-26 11:45"),
        },
      ],
    ],
    [
      "an outing for the residents of two divisions, whose pages have no text",
      [
        {
          title: "OCF 2027: Family Outing at Universal Studios Singapore (USS) (Yuhua Residents)",
          description: "(Yuhua CC)",
          ...outing,
        },
        {
          title:
            "OCF 2027: Family Outing at Universal Studios Singapore (USS) (Bukit Batok Residents)",
          description: "(Bukit Batok CC)",
          ...outing,
        },
      ],
    ],
    [
      "karaoke of two clubs whose pages have a place and no text",
      [
        {
          title: "LLRN Karaoke (27 Dec 2026)",
          description: "📍 RN Centre (Whampoa Lorong Limau RN)",
          ...at("2026-12-27 13:00", "2026-12-27 17:00"),
        },
        {
          title: "[Limbang - MAEC] Karaoke - 27 Dec 2026",
          description: "📍 Limbang CC MPH (Level 2)",
          ...at("2026-12-27 14:00", "2026-12-27 19:00"),
        },
      ],
    ],
  ])("%s", async (_, listings) => {
    const titles = listings.map(({ title }) => title);
    expect(await shown(...listings)).toEqual(titles);
    expect(await shown(...[...listings].reverse())).toEqual([...titles].reverse());
    expect(await shown(...withPlace(listings))).toEqual(titles);
  });

  it("but one library is one place, wherever its name stands", async () => {
    const tales = at("2027-01-16 14:00", "2027-01-16 14:45", "nlb");
    expect(
      await shown(
        {
          title: "Fantastical Tales at Bishan Library",
          description: "📍 N/A — About the Event",
          ...tales,
        },
        {
          title: "Fantastical Tales",
          description: "📍 Bishan Library — About the Event",
          ...tales,
        },
      ),
    ).toHaveLength(1);
  });

  it("but the National Library is one place, under both of its names", async () => {
    const lola = at("2026-09-06 11:00", "2026-09-06 18:00", "nlb");
    const title = "[LOLA 2026] Celebrate LOLA @ National Library";
    expect(
      await shown(
        { title, description: "📍 National Library Building — LOLA is back", ...lola },
        { title: `${title} (6 Sep)`, description: "📍 N/A — LOLA is back", ...lola },
      ),
    ).toHaveLength(1);
  });

  it("but one name of a place in the other is one place", async () => {
    const course = "This Is Home - Voice & Keyboard Playing For Beginners";
    const novena = at("2026-12-23 10:00", "2026-12-23 11:00", "sistic");
    expect(
      await shown(
        { title: `${course} @ Novena Square`, ...novena },
        { title: `${course} @ Velocity Novena Square (Level 2)`, ...novena },
      ),
    ).toHaveLength(1);
  });

  // Rows of the replay of 2026-12-25.
  it("also the barbecue pits of two blocks, whose pages have one text", async () => {
    const pit = {
      ...at("2026-01-01 10:00", "2026-12-31 22:00"),
      text:
        "Please read below before making any payment:1. Please register your booking at least 14 " +
        "days before your preferred booking slot.2. Allow up to 5 to 7 working days (Monday to " +
        "Friday, excluding PH) between 10am to 6pm for us to get back to you with regards to your " +
        "booking via email.3. Successful applicant be redirected here",
    };
    const mulberry = {
      ...pit,
      title: "[Fengshan Mulberry RN] BBQ Pit Booking - 2026",
      by: "Fengshan Mulberry RN",
      place: "BBQ Pit at Blk 75 and Blk 76 Bedok North Road (Fengshan Mulberry RN)",
    };
    const aspen = {
      ...pit,
      title: "[Fengshan Aspen RN] BBQ Pit Booking - 2026",
      by: "Fengshan Aspen RN",
      place: "BBQ Pit Between Blk 121 and 124 Bedok North Road (Fengshan Aspen RN)",
    };
    expect(await shown(mulberry, aspen)).toEqual([mulberry.title, aspen.title]);
  });

  it("also two coaches of one community that leave from two places", async () => {
    const tour = at("2027-01-16 08:00", "2027-01-16 17:00");
    const first = {
      ...tour,
      title: "Changi SCEC - CNY Local Shopping Tour 1 (16 Jan 2027)",
      description: "📍 Pick up point Bus Stop B78161 near Blk 216 Pasir Ris Drive 4 (Changi CC)",
    };
    const second = {
      ...tour,
      title: "Changi SCEC - CNY Local Shopping Tour 2 (16 Jan 2027)",
      description: "📍 Pick up point at Pasir Ris Zone 11 RN Centre (Changi CC)",
    };
    expect(await shown(first, second)).toEqual([first.title, second.title]);
  });

  it("but one block is one place, however a page writes it", async () => {
    const market = at("2026-12-27 08:30", "2026-12-27 14:00");
    const name = "Table - Nee Soon South Zone D Flea Market (27 December 2026)";
    const titles = await shown(
      {
        ...market,
        title: `(ONLY FOR BALLOTED MEMBERS IN NOVEMBER) Single ${name}`,
        description: "📍 Void Deck of Blk 841 Yishun St 81 (Nee Soon South Zone D RN)",
      },
      {
        ...market,
        title: `(ONLY FOR BALLOTED MEMBERS IN NOVEMBER) Double ${name}`,
        description: "📍 Void Deck Blk 841 Yishun St 81 (Nee Soon South Zone D RN)",
      },
    );
    expect(titles).toHaveLength(1);
  });

  // A room is no address: two pages can write the same one as a level and as a unit.
  it.each([
    ["Toa Payoh Central CC, Level 4", "Toa Payoh Central CC, #04-01", 1],
    ["Toa Payoh Central CC, Room 7", "Toa Payoh Central CC, 2nd Floor", 1],
    ["Blk 75 Bedok North Road, #01-12", "Blk 76 Bedok North Road, #01-12", 2],
  ])("and '%s' beside '%s' gives %d (made up)", async (one, other, cards) => {
    const class_ = {
      ...at("2027-01-09 10:00", "2027-01-09 12:00"),
      title: "Watercolour for Beginners",
    };
    const titles = await shown(
      { ...class_, description: `📍 ${one} (Toa Payoh Central CC)` },
      { ...class_, description: `📍 ${other} (Toa Payoh Central CC)` },
    );
    expect(titles).toHaveLength(cards);
  });
});

describe("the card that stays is the event, not a sign-up beside it", () => {
  it.each<[string, Listing, Listing]>([
    [
      "a flea market",
      {
        title: "Keat Hong Sunshine Pink Christmas 2026",
        by: "Keat Hong Sunshine RN",
        ...at("2026-12-26 18:30", "2026-12-26 21:30"),
      },
      {
        title: "Keat Hong Sunshine Pink Christmas - Flea Markets",
        by: "Keat Hong Sunshine RN",
        ...at("2026-12-26 18:30", "2026-12-26 21:30"),
      },
    ],
    [
      "a photobooth",
      {
        title: "Punggol Riviera RN Halloween 2026",
        by: "Punggol Riviera RN",
        ...at("2026-10-31 19:00", "2026-10-31 20:30"),
      },
      {
        title: "Punggol Riviera RN Halloween 2026 - Photobooth",
        by: "Punggol Riviera RN",
        ...at("2026-10-31 19:00", "2026-10-31 20:30"),
      },
    ],
    [
      "stalls",
      {
        title: "Woodlands Fright Night 2026",
        by: "Woodlands CC",
        ...at("2026-10-31 19:00", "2026-11-01 21:30"),
      },
      {
        title: "[For Vendors Only] HBB Booths - Woodlands Fright Night 2026",
        by: "Woodlands CC",
        ...at("2026-10-31 19:00", "2026-11-01 21:30"),
      },
    ],
  ])("%s", async (_, event, signUp) => {
    expect(await shown(event, signUp)).toEqual([event.title]);
    expect(await shown(signUp, event)).toEqual([event.title]);
    expect(await shown(...withPlace([event, signUp]))).toEqual([event.title]);
  });

  const dance: Listing = {
    title: "West Coast KpopX Fitness & Recreational Dance Party 2026",
    by: "West Coast CC",
    ...at("2026-12-26 15:00", "2026-12-26 21:30"),
  };
  const night: Listing = {
    title: "Woodlands Fright Night 2026",
    by: "Woodlands CC",
    ...at("2026-12-26 19:00", "2026-12-27 21:30"),
  };
  const signUps = [
    { event: dance, signUp: { ...dance, title: `[Registration] ${dance.title}` } },
    {
      event: night,
      signUp: { ...night, title: `[For Vendors Only] HBB Booths - ${night.title}` },
    },
  ];
  const gone = [
    ["was cancelled", { soldOut: true }],
    ["the source took off its site", { listed: "2026-12-20" }],
  ] as const;

  it.each(gone.flatMap(([how, state]) => signUps.map((pair) => ({ how, state, ...pair }))))(
    "but an event that $how never hides a sign-up that is open: $signUp.title",
    async ({ state, event, signUp }) => {
      expect(await shown({ ...event, ...state }, signUp)).toContain(signUp.title);
      expect(await shown(signUp, { ...event, ...state })).toContain(signUp.title);
      expect(await shown({ ...signUp, ...state }, event)).toEqual([event.title]);
      expect(await shown({ ...signUp, ...state }, { ...event, ...state })).toEqual([event.title]);
    },
  );
});

describe("one event with several pages", () => {
  const congress = at("2027-03-23 08:00", "2027-03-24 18:00", "eventbrite");

  it.each([
    [
      "Clinical Trials Festival Asia 2027 (#CTFA) | Solution Provider",
      "Clinical Trials Festival Asia 2027 (#CTFA) | BioPharma | Outside Asia",
    ],
    [
      "Biopharma APAC Confex 2027 (#BiopharmaAPACConfex) | BioPharma | Non-Asia",
      "Biopharma APAC Confex (SILVER VIP Passes)",
    ],
  ])("a ticket page for each kind of visitor: %s", async (first, second) => {
    const description = "Asia’s Foremost Conference";
    expect(
      await shown(
        { title: first, description, ...congress },
        { title: second, description, ...congress },
      ),
    ).toEqual([first]);
  });

  it.each([
    ["SOLO", "Esplanade Presents | Huayi 华艺节 SOLO 一部关于自由单身的音乐剧"],
    ["Verdi's Requiem", "SSO Gala: Verdi's Requiem"],
  ])("a show of the Esplanade that SISTIC sells: %s", async (show, ticket) => {
    expect(
      await shown(
        { title: show, ...at("2027-02-19 20:00", "2027-02-20 22:20", "esplanade") },
        { title: ticket, ...at("2027-02-19 20:00", "2027-02-20 00:00", "sistic") },
      ),
    ).toEqual([ticket]);
  });
});

/** The rows of 2026-12-25, except where a test says that they are made up. */
describe("one evening of a hall that two sell at SISTIC (#896)", () => {
  const evening = {
    ...at("2026-12-26 20:00", "2027-01-30 22:30", "sistic"),
    description: "The Lobby Lounge, Frasers House, a Luxury Collection Hotel",
    price: 38,
  };
  const hotel = { title: "The Lobby Lounge: Live Jazz Night", ...evening };
  const organiser = { title: "The Jazz Social at The Lobby Lounge", ...evening };

  it("has one card", async () => {
    expect(await shown(hotel, organiser)).toEqual([hotel.title]);
  });

  it.each<[string, Partial<Listing>]>([
    ["another price", { price: 58 }],
    ["a price that is not known", { price: undefined }],
    ["another hall of that hotel", { description: "The Ballroom, Frasers House" }],
    ["another last night", { to: "2027-01-23 22:30" }],
    ["another hour", { from: "2026-12-26 18:00" }],
    ["other music", { title: "The Blues Social at The Lobby Lounge" }],
    ["a second session", { title: "The Jazz Social 2 at The Lobby Lounge" }],
    ["a name without the hall", { title: "The Jazz Social" }],
    ["a name that says nothing but the hall", { title: "A Social Night at The Lobby Lounge" }],
  ])("but two with %s have two cards (made up)", async (_what, other) => {
    const second = { ...organiser, ...other };
    expect((await shown(hotel, second)).sort()).toEqual([hotel.title, second.title].sort());
  });

  it("but two rooms of one hall have two cards (made up)", async () => {
    const hall = { ...evening, description: "Studio 1 and Studio 2, Art House" };
    const titles = ["Studio 1: Jazz Night", "Studio 2: Live Jazz"];
    expect(await shown(...titles.map((title) => ({ title, ...hall })))).toEqual(titles);
  });

  it("but two workshops of one studio have two cards", async () => {
    const workshop = {
      ...at("2026-12-26 13:00", "2027-01-31 08:00", "sistic"),
      description: "Mochiart Art Studio Prosper House",
      price: 46,
    };
    const titles = ["Mini Tingkat Painting Workshop", "Batik Painting Workshop"];
    expect(await shown(...titles.map((title) => ({ title, ...workshop })))).toEqual(titles);
  });
});

/** The rows of 2026-12-25, with the hour of the meetup right (#893). */
describe("a meetup whose group sells it at Eventbrite too (#896)", () => {
  const evening = (day: string, source: string) => at(`${day} 19:00`, `${day} 23:59`, source);
  const meetup = {
    title: "🍜Asian Background Social: Lounge Asia Singapore  (Easy English) @7pm",
    description:
      "**🌏 Make new international friends in Singapore. Come alone, practise your English, and " +
      "enjoy a relaxed social night. 😊**\n\n**A friendly meetup for networking, language exchange, " +
      "and real conversation — open to everyone.**\n\n**Why People Love Lounge Asia**\n**🍜** " +
      "**Asian-focused** **event**\n**🤝 Many guests come alone**\n**💬 No need for perfect " +
      "English**\n**🌏 No games or forced introductions — just enjoy the conversation**\n\n**Lounge " +
      "Asia began within the Asian community, so people from Asia ofte",
    url: "https://www.meetup.com/loungeasia/events/317808163/?utm_source=sgtoday",
    price: 0,
    ...evening("2027-01-02", "meetup"),
  };
  const page = {
    title: "Asian-Friendly International Social Meetup in Singapore Lounge Asia",
    description:
      "Meet new international friends in Singapore. Come alone, use easy English, and enjoy " +
      "relaxed conversations in an Asian-friendly community",
    price: 7,
    ...evening("2027-01-02", "eventbrite"),
  };
  /** The group's other Saturday. All 26 of its meetups have this one title. */
  const later = { ...meetup, ...evening("2027-01-09", "meetup") };

  it("has one card, and the group's other Saturdays keep theirs", async () => {
    expect(await shown(meetup, page, later)).toEqual([page.title, meetup.title]);
  });

  it.each<[string, Partial<Listing>]>([
    ["starts at another hour", { from: "2027-01-02 17:00" }],
    ["ends at another hour", { to: "2027-01-02 21:59" }],
    ["does not name the group", { title: "Asian-Friendly International Social Meetup" }],
    ["has a number", { title: "Lounge Asia Singapore: Asian Social Meetup, Table 2" }],
    ["is at a place", { title: "Asian Background Social: Lounge Asia @ Boat Quay" }],
    ["is in a town", { title: "Asian Background Social: Lounge Asia in Tampines" }],
    ["is for some", { title: "Asian Background Social: Lounge Asia for Seniors" }],
    ["is for beginners", { title: "Asian Background Social: Lounge Asia, Beginners" }],
    ["is in another language", { title: "Asian Background Social: Lounge Asia in Mandarin" }],
    ["is for something else", { title: "Lounge Asia Singapore: Karaoke Night" }],
    ["is for something else that is Asian", { title: "Lounge Asia: Asian Karaoke Night" }],
    ["is a dinner", { title: "Lounge Asia: English Dinner" }],
    [
      "has a text of its own",
      { description: "Sing the hits of the 90s with us in a private room. Two drinks included." },
    ],
    ["has no text", { description: "" }],
  ])("but a page that %s has a card of its own (made up)", async (_what, other) => {
    const all = `Table 2 at Boat Quay, Tampines. Seniors, beginners. Mandarin, karaoke, dinner. ${meetup.description}`;
    const second = { ...page, ...other };
    for (const description of [meetup.description, all]) {
      const [now, next] = [meetup, later].map((row) => ({ ...row, description }));
      expect((await shown(now, next, second)).sort()).toEqual(
        [meetup.title, meetup.title, second.title].sort(),
      );
    }
  });

  it("but not when only one meetup of the group is known: what else it holds is not", async () => {
    expect(await shown(meetup, page)).toEqual([meetup.title, page.title]);
  });

  describe("a group with several kinds of meetups, all with one text (made up)", () => {
    const text =
      "Join Salsa Social for an evening with our teachers: salsa for adults and kids, beginner and " +
      "intermediate classes with spins and turns, in Bugis, Orchard and Tampines, in English and " +
      "Mandarin, and a chess or karaoke night. No partner needed, bring comfortable shoes and water.";
    const url = "https://www.meetup.com/salsasocial/events/1/";
    const on = (day: string, title: string) => ({
      title,
      description: text,
      url,
      ...evening(day, "meetup"),
    });
    const sold = (title: string) => ({
      title: `Salsa Social: ${title}`,
      description: text,
      ...evening("2027-01-02", "eventbrite"),
    });

    it.each([
      ["Intermediate class: spins and turns", "Beginner class"],
      ["Salsa for adults", "Salsa for kids"],
      ["Class in Bugis", "Class in Tampines"],
      ["Class in Bugis", "Class in Orchard"],
      ["Class in English", "Class in Mandarin"],
      ["Chess night", "Karaoke night"],
    ])("%j does not hide behind the page of %j", async (title, other) => {
      // Known alone, known on two Saturdays, and beside the other one at the same time.
      const [first, second] = [on("2027-01-02", title), on("2027-01-09", title)];
      const page = sold(other);
      expect(await shown(first, page)).toEqual([title, page.title]);
      expect(await shown(first, second, page)).toEqual([title, title, page.title]);
      // The other one can hide behind its page: one title, one start.
      const all = await shown(first, second, on("2027-01-02", other), page);
      expect(all.filter((shows) => shows === title)).toHaveLength(2);
    });
  });

  it("but two walks of one group from one MRT station at one time have a card each", async () => {
    const at8 = (source: string) => at("2026-10-17 08:00", "2026-10-17 11:00", source);
    const url = "https://www.meetup.com/adventures-unlimited-singapore/events/316943910/";
    const steps = {
      title: "Load Up! Level Up! Steps Training with Gary!",
      description:
        "🥾 **Backpack Endurance Hike – Consistency Steps Training!!!**\n\nRoute:\nHillview MRT EXIT A " +
        "➝ Dairy Farm Nature Park ➝ Bukit Timah Summit ➝ 2-3 Staircase Loops ➝ Beauty World Shopping " +
        "Centre for lunch.\n\n**Date: 17th Oct 2026 (Sun)**\n**Meeting Time: 8 am**\n**Meeting point: " +
        "Hillview MRT Exit A**",
      url,
      ...at8("meetup"),
    };
    const workout = {
      title: "Conditioning Workout @ Bukit Timah Hill",
      description:
        "**Date:** 17 Oct 2026 (Sat)\n**Meeting Time:** 8am\n**Meeting point:** Hillview MRT Exit A\n\n" +
        "**Route:**\nHillview MRT Exit A ➝ Dairy Farm Nature Park ➝ Bukit Timah Summit ➝ 2-3 Staircase " +
        "Loops ➝ Bukit Timah Nature Reserve Visitor Centre",
      url: url.replace("316943910", "316870599"),
      ...at8("meetup"),
    };
    /** Made up: the page that the group could have for it. */
    const page = {
      ...workout,
      title: `Adventures Unlimited Singapore: ${workout.title}`,
      url: undefined,
      ...at8("eventbrite"),
    };
    const nextWeek = { ...steps, ...at("2026-10-24 08:00", "2026-10-24 11:00", "meetup") };
    expect(await shown(steps, page)).toEqual([steps.title, page.title]);
    expect(await shown(steps, nextWeek, page)).toHaveLength(3);
    expect(await shown(steps, workout, page)).toEqual([steps.title, page.title]);
  });
});

/**
 * SISTIC moves the start of a run to its next show, and the Esplanade keeps the first one. So
 * from the second day on, the two no longer start on one day.
 */
describe("a show of the Esplanade that is on for several days (#876)", () => {
  const show = (title: string, from: string, to: string): Listing => ({
    title,
    ...at(from, to, "esplanade"),
  });
  const ticket = (title: string, from: string, to: string | null = null): Listing => ({
    title,
    source: "sistic",
    from,
    to,
  });

  it.each<[string, Listing, Listing]>([
    [
      "one title",
      show("Bach Collegium Japan: Handel’s Messiah", "2026-12-26 19:30", "2026-12-27 17:30"),
      ticket("Bach Collegium Japan: Handel’s Messiah", "2026-12-27 16:00"),
    ],
    [
      "a short title that SISTIC writes behind the festival",
      show("SOLO", "2027-02-19 20:00", "2027-02-21 22:20"),
      ticket(
        "Esplanade Presents | Huayi 华艺节 SOLO 一部关于自由单身的音乐剧",
        "2027-02-20 20:00",
        "2027-02-21 00:00",
      ),
    ],
    [
      "a short title that SISTIC writes behind the orchestra",
      show("Verdi's Requiem", "2027-04-29 19:30", "2027-04-30 21:10"),
      ticket("SSO Gala: Verdi's Requiem", "2027-04-30 19:30"),
    ],
    [
      "two weeks into the run",
      show("Us", "2027-03-05 09:30", "2027-03-22 11:45"),
      ticket("Esplanade Presents | PLAYtime! Us", "2027-03-19 09:30", "2027-03-22 11:45"),
    ],
  ])("has one card from its second day on: %s", async (_, own, sold) => {
    expect(await shown(own, sold)).toEqual([sold.title]);
  });

  it.each<[string, Listing, Listing]>([
    [
      "the ticket is for a night after the run",
      show("Bach Collegium Japan: Handel’s Messiah", "2026-12-26 19:30", "2026-12-27 17:30"),
      ticket("Bach Collegium Japan: Handel’s Messiah", "2027-03-27 16:00"),
    ],
    [
      "the ticket is for a night before the run",
      show("Bach Collegium Japan: Handel’s Messiah", "2026-12-26 19:30", "2026-12-27 17:30"),
      ticket("Bach Collegium Japan: Handel’s Messiah", "2026-12-20 16:00"),
    ],
    [
      "the ticket is for another place",
      show("Mandarin Music Storytelling", "2027-01-08 19:30", "2027-01-20 21:30"),
      ticket("Mandarin Music Storytelling @ Tampines West", "2027-01-10 11:00"),
    ],
    [
      "all that the two titles share is a short word",
      show("Us", "2027-03-05 09:30", "2027-03-22 11:45"),
      ticket("Sing Along With Us", "2027-03-19 19:30"),
    ],
    [
      // The exhibitions are free and on for a week longer than the pass for the talks.
      "the ticket is for a part of a festival",
      show("Singapore International Photography Festival", "2026-10-15 08:00", "2026-12-06 23:30"),
      ticket(
        "10th Singapore International Photography Festival 2026",
        "2026-10-16 10:00",
        "2026-11-30 19:00",
      ),
    ],
    [
      // Made up.
      "the ticket has the short name of a play, and the show is an exhibition about it",
      show("Dracula in Pictures: A Foyer Exhibition", "2026-07-10 10:00", "2026-07-19 22:00"),
      ticket("Dracula", "2026-07-15 20:00", "2026-07-19 00:00"),
    ],
    [
      // The singer has two concerts, and gives a talk in the afternoon before the second one.
      "the ticket is for a talk with the artist",
      show("Gabrielle Cavassa", "2026-07-10 20:00", "2026-07-11 22:00"),
      ticket(
        "Esplanade Presents | Jazz in July Jazz Insights with Gabrielle Cavassa",
        "2026-07-11 15:00",
      ),
    ],
    [
      "they are two shows of one festival",
      show("Islands", "2027-02-26 20:00", "2027-02-28 15:55"),
      ticket("Esplanade Presents | Huayi 华艺节 puppiebelly 汉堡黄", "2027-02-27 20:00"),
    ],
  ])("has a card each when %s", async (_, own, other) => {
    expect((await shown(own, other)).sort()).toEqual([own.title, other.title].sort());
  });
});

describe("the card that stays is one that the reader can go to", () => {
  const morning = at("2026-10-11 08:00", "2026-10-11 12:30");
  const open: Listing = {
    title: "Family Sports & Health Fiesta (Yuhua)",
    by: "Yuhua CC",
    text: FIESTA,
    ...morning,
  };
  const other: Listing = {
    ...open,
    title: "Family Sports & Health Fiesta (Pioneer)",
    by: "Frontier CC",
  };
  const forResidents: Listing = {
    ...other,
    title: "Family Sports & Health Fiesta - Pioneer Residents Only",
  };

  it.each<[string, Listing, Listing]>([
    ["not the one for the residents of an estate, by its title", forResidents, open],
    [
      "not the one for the residents of an estate, by its text",
      { ...other, text: `${FIESTA} This event is exclusively for residents of Pioneer only.` },
      open,
    ],
    [
      "not the one for the residents of an estate, but the one in a Residents' Network Centre",
      forResidents,
      { ...open, place: "Residents Network Centre (Yuhua CC)", text: `Only $2. ${FIESTA}` },
    ],
    [
      "not the one for members",
      { ...other, title: "Family Sports & Health Fiesta (Members Only)" },
      { ...open, title: "Family Sports & Health Fiesta" },
    ],
    ["not the one that was cancelled", { ...other, soldOut: true }, open],
    [
      "not the one that the source took off its site",
      { ...open, listed: "2026-12-20" },
      forResidents,
    ],
    [
      "before a cancelled one for all, the one for the residents of an estate",
      { ...open, soldOut: true },
      forResidents,
    ],
  ])("%s (made up)", async (_, unfit, fit) => {
    expect(await shown(unfit, fit)).toEqual([fit.title]);
    expect(await shown(fit, unfit)).toEqual([fit.title]);
  });

  it("also of one series under two names of its place, which the older pass folds", async () => {
    const series = "Introduction to Urban Farming";
    const listings: Listing[] = [
      { title: `${series} @ Tampines`, by: "Tampines West CC", ...morning, soldOut: true },
      { title: `${series} @ Tampines Plaza`, by: "Tampines West CC", ...morning },
    ];
    expect(await shown(...listings)).toEqual([listings[1].title]);
  });

  it("but an old page of one event does not win because it knew of no limit yet", async () => {
    const title = "*2026 Elias Green Balloon Sculpting Workshop";
    await shown(
      { title, by: "Elias Green RN", ...morning, listed: "2026-12-22" },
      { title, description: "For Elias Green residents only. (Elias Green RN)", ...morning },
    );
    expect(db.rows("events").map(({ id, status }) => [id, status])).toEqual([
      ["id-0", "duplicate"],
      ["id-1", "active"],
    ]);
  });
});

describe("two events that stay two", () => {
  const christmas = at("2026-12-18 19:00", "2026-12-19 22:00");
  it.each<[string, Listing[]]>([
    [
      "two lessons of one club that only their Chinese names tell apart (made up)",
      [
        {
          title: "Digital Club @ Ayer Rajah - 加入数码益终身: 数码俱乐部",
          by: "Ayer Rajah CC",
          ...at("2027-01-12 10:00", "2027-01-12 12:00"),
        },
        {
          title: "Digital Club @ Ayer Rajah - 设置和使用智能设备",
          by: "Ayer Rajah CC",
          ...at("2027-01-12 10:00", "2027-01-12 12:00"),
        },
      ],
    ],
    [
      "a party of one club, and the one whose title names the next day (made up)",
      [
        { title: "Christmas Party", by: "Yuhua CC", ...christmas },
        { title: "Christmas Party (19 Dec)", by: "Yuhua CC", ...christmas },
      ],
    ],
    [
      "two runs of one class of a club, each with its days in the title (made up)",
      [
        {
          title: "Line Dance (5, 12 Jan 2027)",
          by: "Yuhua CC",
          ...at("2027-01-05 10:00", "2027-01-12 12:00"),
        },
        {
          title: "Line Dance (6, 13 Jan 2027)",
          by: "Yuhua CC",
          ...at("2027-01-05 10:00", "2027-01-13 12:00"),
        },
      ],
    ],
    [
      "the afternoon and the evening of one club",
      [
        {
          title: "[Limbang - SMV] 753 Karaoke (5 - 26 September 2026 Saturday PM)",
          by: "Stagmont View RN",
          ...at("2026-09-05 13:00", "2026-09-26 17:00"),
        },
        {
          title: "[Limbang - SMV] 753 Karaoke (5 - 26 September 2026, Saturday Nite)",
          by: "Stagmont View RN",
          ...at("2026-09-05 18:00", "2026-09-26 22:00"),
        },
      ],
    ],
    [
      "two classes of one club, one after the other (made up)",
      [
        {
          title: "Yoga for Beginners (30 August 2026)",
          by: "Tampines Vista RN",
          ...at("2026-08-30 09:30", "2026-08-30 10:30"),
        },
        {
          title: "Yoga for Beginners [30 Aug 2026]",
          by: "Tampines Vista RN",
          ...at("2026-08-30 10:30", "2026-08-30 11:30"),
        },
      ],
    ],
    [
      "two parties with one text, whose titles name two days (made up)",
      [
        {
          title: "Marymount Christmas Party (18.12.26)",
          by: "Marymount CC",
          text: FIESTA,
          ...at("2026-12-18 18:00", "2026-12-18 21:30"),
        },
        {
          title: "20261219 Nee Soon East Christmas Party",
          by: "Nee Soon East CC",
          text: FIESTA,
          ...at("2026-12-18 18:00", "2026-12-19 21:00"),
        },
      ],
    ],
    [
      "two weekly classes with one text, one after the other on every Monday (made up)",
      [
        {
          title: "Bedok Zone 1 RN Zumba 2026",
          by: "Bedok Zone 1 RN",
          text: FIESTA,
          ...at("2026-01-05 19:00", "2026-12-28 20:00"),
        },
        {
          title: "Siglap CC Zumba 2026",
          by: "Siglap CC",
          text: FIESTA,
          ...at("2026-01-05 20:00", "2026-12-28 21:00"),
        },
      ],
    ],
    [
      "a workshop for seniors and one for all, if they had one text",
      [
        {
          title: "Gen-AI workshop for Seniors - A collaboration with SDO on 30 November 2026",
          by: "Nanyang CC",
          text: FIESTA,
          ...at("2026-11-30 13:00", "2026-11-30 18:00"),
        },
        {
          title: "Gen-AI workshop - A collaboration with SDO on 30 November 2026",
          by: "Taman Jurong CC",
          text: FIESTA,
          ...at("2026-11-30 14:00", "2026-11-30 17:00"),
        },
      ],
    ],
    [
      "one talk in English and one in Mandarin, with one text (made up)",
      [
        {
          title: "Learn Digital Smartphone Photography Basics",
          by: "Bedok CC",
          text: FIESTA,
          ...at("2027-01-16 14:00", "2027-01-16 15:00"),
        },
        {
          title: "Learn Digital Smartphone Photography Basics (Mandarin)",
          by: "Bishan CC",
          text: FIESTA,
          ...at("2027-01-16 14:15", "2027-01-16 15:15"),
        },
      ],
    ],
    [
      "the second and the third part of a long course, with one text (made up)",
      [
        {
          title: "Learn Digital Smartphone Photography Basics With Friends Part 2",
          by: "Bedok CC",
          text: FIESTA,
          ...at("2027-01-16 14:00", "2027-01-16 15:00"),
        },
        {
          title: "Learn Digital Smartphone Photography Basics With Friends Part 3",
          by: "Bishan CC",
          text: FIESTA,
          ...at("2027-01-16 14:15", "2027-01-16 15:15"),
        },
      ],
    ],
    [
      "the decorations of two zones with one text",
      [
        {
          title: "Z1 National Day Decoration 2026",
          by: "Hong Kah North Zone 1 RN",
          text: FIESTA,
          ...at("2026-07-11 09:00", "2026-07-11 12:00"),
        },
        {
          title: "Z4 National Day Decoration 2026",
          by: "Hong Kah North Zone 4 RN",
          text: FIESTA,
          ...at("2026-07-11 09:00", "2026-07-11 12:00"),
        },
      ],
    ],
    [
      "a karaoke room for hire and a karaoke session of one club",
      [
        {
          title: "Toa Payoh View RN Karaoke Booking (November 2026)",
          by: "Toa Payoh View RN",
          ...at("2026-11-01 13:00", "2026-11-30 22:00"),
        },
        {
          title: "Toa Payoh View RN Karaoke IG (November 2026)",
          by: "Toa Payoh View RN",
          ...at("2026-11-01 13:00", "2026-11-30 22:00"),
        },
      ],
    ],
    [
      "two sessions whose titles name two days, stored with one start",
      [
        {
          title: "Kebun Baru CC MAEC P. RAMLEE CLUB KARAOKE SESSION (11 SEPTEMBER 2026)",
          by: "Kebun Baru CC",
          ...at("2026-09-11 17:00", "2026-09-11 21:30"),
        },
        {
          title: "Kebun Baru CC MAEC P. RAMLEE CLUB KARAOKE SESSION (19 AUGUST 2026)",
          by: "Kebun Baru CC",
          ...at("2026-09-11 17:00", "2026-09-11 21:30"),
        },
      ],
    ],
    [
      "two classes of one club, the second before the first is over (made up)",
      [
        {
          title: "Parent-Child Swim (30 August 2026)",
          by: "Tampines Vista RN",
          ...at("2026-08-30 09:30", "2026-08-30 10:30"),
        },
        {
          title: "Parent-Child Swim [30 Aug 2026]",
          by: "Tampines Vista RN",
          ...at("2026-08-30 10:00", "2026-08-30 11:00"),
        },
      ],
    ],
    [
      "one day of a market that is open for a month elsewhere, with one text (made up)",
      [
        {
          title: "Marsiling Flea Market",
          by: "Marsiling CC",
          text: FIESTA,
          ...at("2026-12-05 09:00", "2026-12-05 16:00"),
        },
        {
          title: "Woodgrove Flea Market",
          by: "Woodgrove CC",
          text: FIESTA,
          ...at("2026-12-05 09:00", "2026-12-27 17:00"),
        },
      ],
    ],
    [
      "two sports of one club at one time",
      [
        {
          title: "(August 2026) Badminton Basics",
          by: "Eunos CC",
          ...at("2026-08-30 09:00", "2026-08-30 11:00"),
        },
        {
          title: "(August 2026) Table Tennis Basics",
          by: "Eunos CC",
          ...at("2026-08-30 09:00", "2026-08-30 11:00"),
        },
      ],
    ],
    [
      "two parties in two communities that share a word, if they had one text",
      [
        {
          title: "Bukit Gombak Deepavali Light Up 2026",
          by: "Bukit Gombak CC",
          text: FIESTA,
          ...at("2026-10-10 18:00", "2026-10-10 21:00"),
        },
        {
          title: "TEZ4- Tampines East Dandiya Night 2026 (10 October 2026)",
          by: "Tampines East Zone 4 RN",
          text: FIESTA,
          ...at("2026-10-10 18:00", "2026-10-10 21:30"),
        },
      ],
    ],
    [
      "a stall sign-up of one community and the party of another, if they had one text",
      [
        {
          title: "(WSRN) Children's Day Flea Market",
          by: "Woodlands Spring RN",
          text: FIESTA,
          ...at("2026-10-10 16:00", "2026-10-10 19:00"),
        },
        {
          title: "Tapestry Children's Day - 10 Oct 26",
          by: "Tapestry RN",
          text: FIESTA,
          ...at("2026-10-10 16:00", "2026-10-10 20:30"),
        },
      ],
    ],
    [
      "two workshops of the libraries",
      [
        {
          title: "3D Starter Session @ Woodlands Library | MakeIT",
          ...at("2027-01-09 15:00", "2027-01-09 17:30", "nlb"),
        },
        {
          title: "Sewing Starter Session @ Punggol Library | MakeIT",
          ...at("2027-01-09 15:00", "2027-01-09 17:30", "nlb"),
        },
      ],
    ],
    [
      "two talks in two libraries that share an English label",
      [
        {
          title: "《从典籍到生活》新书发布会 | Read Chinese",
          ...at("2027-01-10 14:30", "2027-01-10 16:30", "nlb"),
        },
        {
          title: "《故事探险家》儿童读书会@ 蔡厝港 | Read Chinese",
          ...at("2027-01-10 14:30", "2027-01-10 15:45", "nlb"),
        },
      ],
    ],
    [
      "two bus tours of one organiser",
      [
        {
          title: "Stories of the West: A Senior-Friendly Heritage Bus Tour",
          ...at("2026-12-31 14:00", "2026-12-31 17:00", "sistic"),
        },
        {
          title: "Stories of the East: A Senior-Friendly Heritage Bus Tour",
          ...at("2026-12-31 14:00", "2026-12-31 17:00", "sistic"),
        },
      ],
    ],
    // Both rows showed before #742, and nothing but the text tells that they are one.
    ...(
      [
        ["meetup", "Botanical Gardens Night Walk!", "eventbrite", "Botanic Gardens Night Walk"],
        ["luma", "AI Founders Networking Night", "meetup", "Crypto Founders Networking Night"],
        ["meetup", "Sunday Hike MacRitchie", "meetup", "Sunday Hike Bukit Timah"],
        ["eventbrite", "Salsa Class Beginners", "eventbrite", "Salsa Class Intermediate"],
      ] as const
    ).map(([a, first, b, second]): [string, Listing[]] => [
      `two postings at one time without one text: ${first}`,
      [
        { title: first, ...at("2027-01-14 19:00", "2027-01-14 21:00", a) },
        { title: second, ...at("2027-01-14 19:00", "2027-01-14 21:00", b) },
      ],
    ]),
    // One organiser can write one text for all that it holds. These are made up.
    ...[
      ["Speed Dating Singapore | Ages 25-35", "Speed Dating Singapore | Ages 40-55"],
      ["Salsa Dance Class (Beginners)", "Salsa Dance Class (Intermediate)"],
      ["PMP Certification Training in Singapore", "Six Sigma Certification Training in Singapore"],
      ["Investor Connect: Pitch & Deal Flow Night", "Startup Pitch & Networking"],
    ].map((titles): [string, Listing[]] => [
      `two events of one organiser with one text: ${titles[0]}`,
      titles.map((title) => ({
        title,
        description: "Join us for an evening to remember.",
        ...at("2027-02-11 19:00", "2027-02-11 22:00", "eventbrite"),
      })),
    ]),
    [
      "two shows of the Esplanade that start at one time",
      [
        { title: "Islands", ...at("2027-02-27 20:00", "2027-02-28 15:55", "esplanade") },
        {
          title: "Esplanade Presents | Huayi 华艺节 puppiebelly 汉堡黄",
          ...at("2027-02-27 20:00", "2027-02-28 00:00", "sistic"),
        },
      ],
    ],
  ])("%s", async (_, listings) => {
    expect(await shown(...listings)).toEqual(listings.map(({ title }) => title));
  });
});

describe("a tour in another language is another event (#837)", () => {
  const orchids = at("2026-11-21 09:00", "2026-11-21 10:00", "nparks");
  const heritage = at("2026-09-05 10:00", "2026-09-05 11:00", "nparks");
  const screening = {
    by: "Bishan CC",
    ...at("2026-08-31 19:00", "2026-08-31 21:00"),
  };
  const club = ["2026-11-28 14:00", "2026-11-28 18:00"] as const;

  it.each<[string, Listing[]]>([
    [
      "one title names the language",
      [
        { title: "National Orchid Garden Japanese Tour", ...orchids },
        { title: "National Orchid Garden Tour", ...orchids },
      ],
    ],
    [
      "three tours at one time",
      [
        { title: "Rain Forest Tour (Heritage Festival 2026)", ...heritage },
        { title: "Rain Forest Tour (Japanese) (Heritage Festival 2026)", ...heritage },
        { title: "Rain Forest Tour (Mandarin) (Heritage Festival 2026)", ...heritage },
      ],
    ],
    [
      "one film in two languages",
      [
        { title: "Bishan East-Sin Ming Community Screening 2026 (Mandarin Ver)", ...screening },
        { title: "Bishan East-Sin Ming Community Screening 2026 (Teochew Ver)", ...screening },
      ],
    ],
    [
      "a garden that is called after the language of one tour (made up)",
      [
        { title: "Japanese Garden Guided Tour", ...orchids },
        { title: "Japanese Garden Guided Tour (Japanese)", ...orchids },
      ],
    ],
  ])("%s", async (_, listings) => {
    const titles = listings.map(({ title }) => title);
    expect(await shown(...listings)).toEqual(titles);
    expect(await shown(...[...listings].reverse())).toEqual([...titles].reverse());
  });

  it.each<[string, Listing, Listing]>([
    [
      "another source has the event in its own series",
      { title: "PlayNow Tabletop Games Club", ...at(...club, "meetup") },
      { title: "PlayNow Tabletop Games Club 桌游活动 | Read Chinese", ...at(...club, "nlb") },
    ],
    [
      "both titles name one language (made up pair)",
      { title: "Guided Walk in Japanese", ...orchids },
      { title: "Guided Walk in Japanese: Discover Sungei Buloh", ...orchids },
    ],
    ...[
      "Japanese Garden Guided Tour",
      "Korean BBQ Night Market",
      "Full English Breakfast Workshop",
      "Malay Heritage Centre Open House",
      "Chinese New Year Light-Up",
    ].map((title): [string, Listing, Listing] => [
      `${title}, published twice (made up)`,
      { title, ...orchids },
      { title: `${title} 2026`, ...orchids },
    ]),
    ...["Chinese New Year", "Chinese Lunar New Year"].map((name): [string, Listing, Listing] => [
      `one title says ${name} and the other leaves out Chinese (made up pair)`,
      { title: `${name} Bazaar at Bukit Panjang Plaza 2027`, ...orchids },
      { title: `${name.replace("Chinese ", "")} Bazaar at Bukit Panjang Plaza 2027`, ...orchids },
    ]),
  ])("but one card is enough when %s", async (_, first, second) => {
    expect(await shown(first, second)).toHaveLength(1);
    expect(await shown(second, first)).toHaveLength(1);
  });
});

it("says in the log why one card is enough", async () => {
  await shown(
    {
      title: "Merku Udayam (Gek Poh)",
      by: "Jurong Spring CC",
      text: FIESTA,
      ...at("2026-10-03 14:00", "2026-10-03 18:00"),
    },
    {
      title: "Merku Udayam (The Frontier CC)",
      by: "The Frontier CC",
      text: FIESTA,
      ...at("2026-10-03 14:00", "2026-10-03 18:00"),
    },
    { title: "SOLO", ...at("2027-02-19 20:00", "2027-02-20 22:20", "esplanade") },
    {
      title: "Esplanade Presents | Huayi 华艺节 SOLO",
      ...at("2027-02-19 20:00", "2027-02-20 00:00", "sistic"),
    },
  );
  const lines = vi.mocked(console.log).mock.calls.map(([line]) => String(line));
  expect(lines).toContainEqual(
    expect.stringMatching(/several sign-up pages.*Gek Poh.*≈.*Frontier.*keeping onepa/),
  );
  expect(lines).toContainEqual(
    expect.stringMatching(/ticket for a show.*SOLO.*≈.*SOLO.*marking esplanade/),
  );
});

it("leaves every status as it was when the descriptions cannot be read", async () => {
  db.reset({
    events: ["a", "b"].map((id) => ({
      id,
      title: "Jazz Night in Town",
      source: "sistic",
      start_time: "2026-12-31T11:00:00.000Z",
      status: "active",
    })),
  });
  const READ_TIMEOUT = { message: "canceling statement due to statement timeout" };
  // The first request reads the rows, and the second one the descriptions.
  db.fault = ({ n, table }) =>
    n === 2 && table === "events" ? { error: READ_TIMEOUT } : undefined;
  await expect(dedup()).rejects.toThrow(READ_TIMEOUT.message);
  expect(visible()).toHaveLength(2);
});

// SISTIC sells each exhibition of ArtScience Museum, and tickets for several of them. A page that
// says "Daily" starts on the day that it is read (#849). The rows are those of 2026-12-24.
describe("the tickets of ArtScience Museum", () => {
  const MUSEUM = "ArtScience Museum at Marina Bay Sands ®";
  const ticket = (names: string, from: string, to: string | null): Listing => ({
    title: `${MUSEUM} ${names}`,
    ...at(from, to!, "sistic"),
  });
  const HUMAN = "More than Human: Making With the Living World";
  const DEVLIN = "Es Devlin: A Memory Palace";
  const today = "2026-12-24 09:00";
  const futureWorld = ticket("teamLab Future World", "2021-06-07 09:00", "2030-12-31 18:00");
  const flesh = ticket(
    "Flesh and Bones: The Art of Anatomy",
    "2026-12-24 10:00",
    "2026-12-31 21:00",
  );
  const human = ticket(`- ${HUMAN}`, today, null);
  const devlin = ticket(`- ${DEVLIN}`, "2027-02-28 09:00", null);
  const two = ticket(`- teamLab Future World + ${HUMAN}`, today, null);
  const three = ticket(`- teamLab Future World + ${HUMAN} + ${DEVLIN}`, "2027-02-26 09:00", null);
  const humanByVisitSg: Listing = {
    title: HUMAN,
    ...at("2026-11-28 00:00", "2027-05-16 00:00", "visitsg"),
  };
  const titles = (...listings: Listing[]) => listings.map(({ title }) => title);

  it("shows every exhibition, also when two of them start on one day", async () => {
    const all = [futureWorld, flesh, human, devlin];
    expect(await shown(...all)).toEqual(titles(...all));
  });

  it("shows no ticket for several of them when each has a card", async () => {
    const all = [futureWorld, human, devlin];
    expect(await shown(two, three, ...all)).toEqual(titles(...all));
  });

  it("shows a ticket for several of them when one has no card", async () => {
    expect(await shown(three, futureWorld, human)).toEqual(titles(three, futureWorld, human));
  });

  // It has the first and the last day of the exhibition, and the ticket page has neither.
  it("shows the card of VisitSG and not the ticket page", async () => {
    const rows = [two, human, futureWorld, humanByVisitSg];
    expect(await shown(...rows)).toEqual(titles(futureWorld, humanByVisitSg));
  });

  it("shows the ticket page when VisitSG has the exhibition closed", async () => {
    const name = "Into the Ocean: Journey Beneath";
    const ocean = ticket(name, "2026-05-26 09:00", "2026-12-31 18:00");
    const closed = { title: name, ...at("2026-06-06 00:00", "2026-11-01 00:00", "visitsg") };
    expect(await shown(ocean, closed)).toEqual(titles(ocean, closed));
  });

  // A trip there of a residents' network is a day of its own, and has its own card.
  it("shows the ticket page beside an event of another source that has its name", async () => {
    const trip = { title: HUMAN, ...at("2027-01-09 15:00", "2027-01-09 18:00", "onepa") };
    expect(await shown(human, trip)).toEqual(titles(human, trip));
  });
});
