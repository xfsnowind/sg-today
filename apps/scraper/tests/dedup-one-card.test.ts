/**
 * One card for an event that is listed several times under titles that differ (#742).
 * The owner decided it on 2026-12-24: an activity that several communities hold at the
 * same time gets one card. The rows are from the catalogue of 2026-12-23, except where
 * a test says that they are made up. Each test asserts the titles the site still shows.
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
  description?: string;
  /** Also how onepa.ts stores an event that was cancelled. */
  soldOut?: boolean;
  /** The day the source listed it last, when that was not today. */
  listed?: string;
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
      ({ title, from, to, source = "onepa", by, description, soldOut, listed }, i) => ({
        id: `id-${i}`,
        title,
        source,
        description: description ?? (by ? `Come and join us! (${by})` : null),
        start_time: utc(from),
        end_time: to && utc(to),
        status: "active",
        is_sold_out: soldOut ?? false,
        source_url: null,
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

const at = (from: string, to: string, source?: string) => ({ from, to, source });

describe("one activity that several communities hold at the same time", () => {
  const kksb = at("2026-10-11 08:00", "2026-10-11 10:30");
  const fiesta = at("2026-10-11 08:00", "2026-10-11 12:30");
  const outing = at("2027-01-09 07:30", "2027-01-09 20:00");
  const tour = at("2026-12-26 19:30", "2026-12-26 21:00");
  const storytime = at("2027-01-16 11:30", "2027-01-16 12:00", "nlb");

  it.each<[string, Listing[]]>([
    [
      "one outing with a sign-up page in each community",
      [
        {
          title: "Kasih Keluarga, Sihat Bersama (KKSB) @ Marsiling-Yew Tee (Woodgrove)",
          by: "Woodgrove CC",
          ...kksb,
        },
        {
          title: "[Limbang CC MAEC] Kasih Keluarga, Sihat Bersama (KKSB) @ Marsiling-Yew Tee",
          by: "Limbang CC",
          ...kksb,
        },
        {
          title:
            "[Yew Tee CC MAEC] Kasih Keluarga, Sihat Bersama (KKSB) @ Marsiling-Yew Tee (11 October 2026)",
          by: "Yew Tee CC",
          ...kksb,
        },
      ],
    ],
    [
      "the community in brackets, or in front",
      [
        { title: "Family Sports & Health Fiesta (Yuhua)", by: "Yuhua CC", ...fiesta },
        {
          title: "Family Sports & Health Fiesta (Jurong Central)",
          by: "Jurong Green CC",
          ...fiesta,
        },
        {
          title: "Family Sports and Health Fiesta (Taman Jurong)",
          by: "Taman Jurong CC",
          ...fiesta,
        },
        { title: "Nanyang MAEC Family Sports & Health Fiesta 2026", by: "Nanyang CC", ...fiesta },
      ],
    ],
    [
      "pages that start an hour apart, and a slash spelled two ways",
      [
        {
          title: "Walk/Cycle In Conjunction with Joo Chiat Car-Free Day",
          by: "Marine Parade CC",
          ...at("2026-10-03 15:00", "2026-10-03 18:00"),
        },
        {
          title: "Walk/Cycle In Conjunction with Joo Chiat Car-Free Day",
          by: "MacPherson CC",
          ...at("2026-10-03 16:00", "2026-10-03 18:00"),
        },
        {
          title: "Walk / Cycle In Conjunction with Joo Chiat Car-Free Day",
          by: "Kampong Ubi CC",
          ...at("2026-10-03 16:00", "2026-10-03 18:00"),
        },
      ],
    ],
    [
      "a date in front, behind, and not at all",
      [
        {
          title: "(Tampines West) Tampines GRC & Changkat SMC Briskwalk in Punggol",
          by: "Tampines West CC",
          ...at("2027-01-09 07:00", "2027-01-09 10:30"),
        },
        {
          title:
            "(Tampines Changkat) Tampines GRC & Changkat SMC Briskwalk in Punggol (9 January 2027)",
          by: "Tampines Changkat CC",
          ...at("2027-01-09 07:15", "2027-01-09 10:30"),
        },
        {
          title:
            "20270109 (Tampines North) Tampines GRC & Tampines Changkat SMC Briskwalk - Punggol.",
          by: "Tampines North CC",
          ...at("2027-01-09 07:15", "2027-01-09 10:30"),
        },
      ],
    ],
    [
      "titles with one word more or less",
      [
        {
          title:
            "OCF 2027: Family Outing to Universal Studios Singapore (Bukit Batok East residents)",
          by: "Bukit Batok East CC",
          ...outing,
        },
        {
          title:
            "OCF 2027: Family Outing at Universal Studios Singapore (USS) (Hong Kah North Residents)",
          by: "Hong Kah North CC",
          ...outing,
        },
      ],
    ],
    [
      "a tour for the residents of two estates",
      [
        {
          title:
            "Arc At Tampines Big Bus Singapore Christmas Light-Up Tour - 26 Dec 2026 (Strictly for residents of Arc At Tampines)",
          by: "Arc@Tampines RN",
          ...tour,
        },
        {
          title:
            "Parc Central Big Bus Singapore Christmas Light-Up Tour - 26 Dec 2026 (Strictly for residents of Parc Central)",
          by: "Tampines West CC",
          ...tour,
        },
      ],
    ],
    [
      "a festival that each neighbourhood holds, with the community as initials or as a zone",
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
      "a karaoke session that each club calls by another name",
      [
        {
          title: "Toa Payoh View RN Karaoke IG (November 2026)",
          by: "Toa Payoh View RN",
          ...at("2026-11-01 13:00", "2026-11-30 22:00"),
        },
        {
          title: "Nee Soon South Zone C RN Karaoke Session November 2026",
          by: "Nee Soon South Zone C RN",
          ...at("2026-11-01 13:00", "2026-11-30 22:00"),
        },
      ],
    ],
    [
      "a karaoke room for hire in two clubs, one of which says it in the text only",
      [
        {
          title: "Nee Soon Central Zone 2 RN Karaoke Booking October 2026",
          description:
            "***PLEASE CALL TO CHECK ON THE AVAILABILITY BEFORE BOOKING.. (Nee Soon Central Zone 2 RN)",
          ...at("2026-10-01 09:00", "2026-10-31 22:00"),
        },
        {
          title: "Nee Soon South Zone F Karaoke October 2026",
          description: "For booking of karaoke only (Nee Soon South Zone F RN)",
          ...at("2026-10-01 09:00", "2026-10-31 22:00"),
        },
      ],
    ],
    [
      "a storytime in several libraries",
      [
        { title: "Storytime at Bukit Batok Library", ...storytime },
        { title: "Storytime at Tampines Library", ...storytime },
        { title: "Storytime at Central Library", ...storytime },
      ],
    ],
    [
      "a visit of two groups, where one title has the month and the year",
      [
        {
          title: "Ang Mo Kio-Hougang Acacia RN - Singapore Food Expo (May 26)",
          by: "Ang Mo Kio-Hougang Acacia RN",
          ...at("2026-05-29 09:00", "2026-05-29 13:00"),
        },
        {
          title: "[SS.Z1] Singapore Food Expo 2026",
          by: "Sembawang Springs Zone 1 RN",
          ...at("2026-05-29 10:00", "2026-05-29 14:00"),
        },
      ],
    ],
  ])("%s", async (_, listings) => {
    expect(await shown(...listings)).toHaveLength(1);
  });

  it("reads the community of an event without a text, which names a room too", async () => {
    // What onepa.ts writes since #405; the titles are those of 2026-12-27.
    const karaoke = at("2026-12-27 13:00", "2026-12-27 17:00");
    expect(
      await shown(
        {
          title: "LLRN Karaoke (27 Dec 2026)",
          description: "📍 RN Centre (Whampoa Lorong Limau RN)",
          ...karaoke,
        },
        {
          title: "[Limbang - MAEC] Karaoke - 27 Dec 2026",
          description: "📍 Limbang CC MPH (Level 2)",
          ...at("2026-12-27 14:00", "2026-12-27 19:00"),
        },
      ),
    ).toHaveLength(1);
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

describe("the card that stays is one that the reader can go to", () => {
  const carnival = at("2026-12-26 09:00", "2026-12-26 13:00");
  const criterion = {
    title: "Water Carnival @ The Criterion [26 December 2026, Sat] - The Criterion Residents Only",
    by: "Criterion-Signature RN",
    ...carnival,
  };
  const piermont = {
    title: "Water Carnival at Piermont Grand - 26 December 2026",
    by: "Piermont Grand RN",
    ...at("2026-12-26 10:00", "2026-12-26 12:30"),
  };

  it.each<[string, Listing, Listing]>([
    ["not the one for the residents of an estate, by its title", criterion, piermont],
    [
      "not the one for the residents of an estate, by its text",
      {
        title: "Durian Party 2026",
        description: "This event is exclusively for residents of Esparina only. (Esparina RN)",
        ...carnival,
      },
      { title: "Punggol Sunrise Durian Party", by: "Punggol Sunrise RN", ...carnival },
    ],
    [
      "not the one for some blocks of an estate",
      {
        title: "28.11.2026 - Tengah @ One: Growing Together, Thriving Together",
        description:
          "For Parc Residents of Brickland-Tengah Division residing from Blk 300A to Blk 325B only. (Brickland CC)",
        ...carnival,
      },
      {
        title: "Tengah @ One: Growing Together, Thriving Together",
        by: "Tengah CC",
        ...carnival,
      },
    ],
    [
      "not the one for members (made up)",
      { title: "Line Dance Jam (Members Only)", by: "Tanglin CC", ...carnival },
      { title: "Line Dance Jam", by: "Siglap CC", ...carnival },
    ],
    [
      "not the one that was cancelled",
      { ...piermont, title: "Water Carnival at Riversails", by: "Riversails RN", soldOut: true },
      piermont,
    ],
    [
      "not the one that the source took off its site",
      { ...piermont, listed: "2026-12-20" },
      criterion,
    ],
    [
      "before a cancelled one for all, the one for the residents of an estate",
      { ...piermont, soldOut: true },
      criterion,
    ],
  ])("%s", async (_, unfit, fit) => {
    expect(await shown(unfit, fit)).toEqual([fit.title]);
    expect(await shown(fit, unfit)).toEqual([fit.title]);
  });

  it("also of two venues of one series, which the older pass folds", async () => {
    const series = "Introduction to Urban Farming";
    const listings: Listing[] = [
      { title: `${series} @ Tampines`, by: "Tampines West CC", ...carnival, soldOut: true },
      { title: `${series} @ Novena`, by: "Novena CC", ...carnival },
    ];
    expect(await shown(...listings)).toEqual([listings[1].title]);
  });

  it("but an old page of one event does not win because it knew of no limit yet", async () => {
    const title = "*2026 Elias Green Balloon Sculpting Workshop";
    await shown(
      { title, by: "Elias Green RN", ...carnival, listed: "2026-12-22" },
      { title, description: "For Elias Green residents only. (Elias Green RN)", ...carnival },
    );
    expect(db.rows("events").map(({ id, status }) => [id, status])).toEqual([
      ["id-0", "duplicate"],
      ["id-1", "active"],
    ]);
  });
});

describe("two events that stay two", () => {
  it.each<[string, Listing[]]>([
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
      "one activity in the morning here and in the afternoon there",
      [
        {
          title: "Storytime at Toa Payoh Library",
          ...at("2027-01-02 11:00", "2027-01-02 11:30", "nlb"),
        },
        {
          title: "Storytime at Bedok Library",
          ...at("2027-01-02 15:00", "2027-01-02 15:30", "nlb"),
        },
      ],
    ],
    [
      "one activity here, and an hour later there, when it is over here",
      [
        {
          title: "Storytime at Geylang East Library",
          ...at("2027-01-23 14:00", "2027-01-23 14:30", "nlb"),
        },
        {
          title: "Storytime at Ang Mo Kio Library",
          ...at("2027-01-23 15:00", "2027-01-23 15:30", "nlb"),
        },
      ],
    ],
    [
      "two parties that start on one day in the source, and one title names the next day",
      [
        {
          title: "Marymount Christmas Party 2026",
          by: "Marymount CC",
          ...at("2026-12-18 18:00", "2026-12-18 21:30"),
        },
        {
          title: "Nee Soon East - Christmas Celebration 19 Dec 2026",
          by: "Nee Soon East CC",
          ...at("2026-12-18 18:00", "2026-12-19 21:00"),
        },
      ],
    ],
    [
      "two parties whose titles name two days (made up)",
      [
        {
          title: "Marymount Christmas Party (18.12.26)",
          by: "Marymount CC",
          ...at("2026-12-18 18:00", "2026-12-18 21:30"),
        },
        {
          title: "20261219 Nee Soon East Christmas Party",
          by: "Nee Soon East CC",
          ...at("2026-12-18 18:00", "2026-12-19 21:00"),
        },
      ],
    ],
    [
      "two weekly classes, one after the other on every Monday (made up)",
      [
        {
          title: "Bedok Zone 1 RN Zumba 2026",
          by: "Bedok Zone 1 RN",
          ...at("2026-01-05 19:00", "2026-12-28 20:00"),
        },
        {
          title: "Siglap CC Zumba 2026",
          by: "Siglap CC",
          ...at("2026-01-05 20:00", "2026-12-28 21:00"),
        },
      ],
    ],
    [
      "one activity here, and there from the minute it is over here",
      [
        {
          title: "Storytime at Woodlands Library",
          ...at("2027-01-02 15:00", "2027-01-02 15:30", "nlb"),
        },
        {
          title: "Storytime at Jurong West Library",
          ...at("2027-01-02 15:30", "2027-01-02 16:00", "nlb"),
        },
      ],
    ],
    [
      "a workshop for seniors and one for all",
      [
        {
          title: "Gen-AI workshop for Seniors - A collaboration with SDO on 30 November 2026",
          by: "Nanyang CC",
          ...at("2026-11-30 13:00", "2026-11-30 18:00"),
        },
        {
          title: "Gen-AI workshop - A collaboration with SDO on 30 November 2026",
          by: "Taman Jurong CC",
          ...at("2026-11-30 14:00", "2026-11-30 17:00"),
        },
      ],
    ],
    [
      "one talk in English and one in Mandarin (made up)",
      [
        {
          title: "Learn Digital Smartphone Photography Basics | Bedok Library",
          ...at("2027-01-16 14:00", "2027-01-16 15:00", "nlb"),
        },
        {
          title: "Learn Digital Smartphone Photography Basics (Mandarin) | Bishan Library",
          ...at("2027-01-16 14:00", "2027-01-16 15:00", "nlb"),
        },
      ],
    ],
    [
      "one talk whose title names it in Chinese too, and one without (made up)",
      [
        {
          title: "Palliative Care 101 | Bedok Library",
          ...at("2027-01-16 14:00", "2027-01-16 15:00", "nlb"),
        },
        {
          title: "Palliative Care 101 (慈怀疗护须知101) | Bishan Library",
          ...at("2027-01-16 14:00", "2027-01-16 15:00", "nlb"),
        },
      ],
    ],
    [
      "the second and the third part of a long course (made up)",
      [
        {
          title: "Learn Digital Smartphone Photography Basics With Friends Part 2 | Bedok Library",
          ...at("2027-01-16 14:00", "2027-01-16 15:00", "nlb"),
        },
        {
          title: "Learn Digital Smartphone Photography Basics With Friends Part 3 | Bishan Library",
          ...at("2027-01-16 14:15", "2027-01-16 15:15", "nlb"),
        },
      ],
    ],
    [
      "football for two age groups, by the texts",
      [
        {
          title: "Woodlands PAssion Community Football Programme 2026",
          description: "Open to Age group 5 - 12 years (Woodlands CC)",
          ...at("2026-04-05 09:00", "2027-03-28 10:30"),
        },
        {
          title: "[Yew Tee CSN] PAssion Community Football Programme 2026",
          description: "For children aged 7 to 13 years old only (Yew Tee CC)",
          ...at("2026-04-05 09:00", "2027-03-28 11:00"),
        },
      ],
    ],
    [
      "a karaoke room for hire, by its title, and a karaoke session",
      [
        {
          title: "Nee Soon Central Zone 4 RN Karaoke Booking (November 2026)",
          by: "Nee Soon Central Zone 4 RN",
          ...at("2026-11-01 13:30", "2026-11-30 22:00"),
        },
        {
          title: "Toa Payoh View RN Karaoke IG (November 2026)",
          by: "Toa Payoh View RN",
          ...at("2026-11-01 13:00", "2026-11-30 22:00"),
        },
      ],
    ],
    [
      "a karaoke room for hire, by its text, and a karaoke session",
      [
        {
          title: "Nee Soon South Zone F Karaoke October 2026",
          description: "For booking of karaoke only (Nee Soon South Zone F RN)",
          ...at("2026-10-01 09:00", "2026-10-31 22:00"),
        },
        {
          title: "Teck Ghee CC IAEC - Karaoke Session (October 2026)",
          by: "Teck Ghee CC",
          ...at("2026-10-01 09:00", "2026-10-31 18:00"),
        },
      ],
    ],
    [
      "a stall for hire at one flea market, and the visit to another",
      [
        {
          title: "Flea Market (14/6/2026) Marsiling Zone 4 RN",
          description: "Only residents may rent. Rental: $5.00 per Stall (Marsiling Zone 4 RN)",
          ...at("2026-06-14 08:00", "2026-06-14 16:00"),
        },
        {
          title: "Jurong Spring Zone E RN Flea Market",
          description: "Come and find a bargain! (Jurong Spring Zone E RN)",
          ...at("2026-06-14 09:00", "2026-06-14 13:00"),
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
      "one day of an activity that goes on for a month elsewhere",
      [
        {
          title: "Marsiling Zone 4 RN - Flea Market (5/12/2026)",
          by: "Marsiling Zone 4 RN",
          ...at("2026-12-05 08:00", "2026-12-05 16:00"),
        },
        {
          title: "Woodgrove Zone 10 RN - December 2026 Flea Market",
          by: "Woodgrove Zone 10 RN",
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
      "two parties in two communities that share a word",
      [
        {
          title: "Bukit Gombak Deepavali Light Up 2026",
          by: "Bukit Gombak CC",
          ...at("2026-10-10 18:00", "2026-10-10 21:00"),
        },
        {
          title: "TEZ4- Tampines East Dandiya Night 2026 (10 October 2026)",
          by: "Tampines East Zone 4 RN",
          ...at("2026-10-10 18:00", "2026-10-10 21:30"),
        },
      ],
    ],
    [
      "a stall sign-up of one community and the party of another",
      [
        {
          title: "(WSRN) Children's Day Flea Market",
          by: "Woodlands Spring RN",
          ...at("2026-10-10 16:00", "2026-10-10 19:00"),
        },
        {
          title: "Tapestry Children's Day - 10 Oct 26",
          by: "Tapestry RN",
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
    [
      "one series at two gardens, one of them the Chinese Garden (made up pair)",
      { title: "Edible Garden Tour @ Chinese Garden", ...orchids },
      { title: "Edible Garden Tour @ Pasir Panjang Park", ...orchids },
    ],
  ])("but one card is enough when %s", async (_, first, second) => {
    expect(await shown(first, second)).toHaveLength(1);
    expect(await shown(second, first)).toHaveLength(1);
  });
});

it("says in the log why one card is enough", async () => {
  await shown(
    {
      title: "Trip to Bird Paradise (Cascadia RN)",
      by: "Punggol Cascadia RN",
      ...at("2026-06-28 08:00", "2026-06-28 15:00"),
    },
    {
      title: "Trip to Bird Paradise 2026 (Punggol Jewel RN)",
      by: "Punggol Jewel RN",
      ...at("2026-06-28 08:00", "2026-06-28 15:00"),
    },
    { title: "SOLO", ...at("2027-02-19 20:00", "2027-02-20 22:20", "esplanade") },
    {
      title: "Esplanade Presents | Huayi 华艺节 SOLO",
      ...at("2027-02-19 20:00", "2027-02-20 00:00", "sistic"),
    },
  );
  const lines = vi.mocked(console.log).mock.calls.map(([line]) => String(line));
  expect(lines).toContainEqual(
    expect.stringMatching(/several communities.*Cascadia RN.*≈.*Jewel RN.*keeping onepa/),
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
