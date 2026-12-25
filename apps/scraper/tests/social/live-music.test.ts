import { describe, it, expect, vi } from "vitest";
import { dropNonMusicShows, sisticAlias } from "../../src/social/live-music.js";

const sistic = (title: string, alias: string) => ({
  title,
  source: "sistic",
  source_url: `https://www.sistic.com.sg/events/${alias}?utm_source=sgtoday`,
});

// The 2026-10-01 live-music posts carried a dinosaur show and a racing talk.
// On the site both are right to sit under "music" — the owner's call
// (2026-09-02) is that the category covers shows generally — so the fix is
// the live-music THEME's, and SISTIC's own genre is the signal: dino2026 is
// "Family Entertainment", mclaren1026 is "Experience".
const GENRES: Record<string, string> = {
  dino2026: "Family Entertainment",
  mclaren1026: "Experience",
  hanszimmer1026: "Concert",
  standupcomedy1026: "Comedy",
};

describe("dropNonMusicShows", () => {
  it("drops SISTIC shows whose own genre is not music, keeps the concerts", async () => {
    const { kept, dropped } = await dropNonMusicShows(
      [
        sistic("DINO-A-LIVE PREMIUM DINOSAUR ODYSSEY", "dino2026"),
        sistic("McLaren Racing Live - In Conversation", "mclaren1026"),
        sistic("HANS ZIMMER LIVE", "hanszimmer1026"),
      ],
      async (alias) => GENRES[alias] ?? null,
    );
    expect(kept.map((e) => e.title)).toEqual(["HANS ZIMMER LIVE"]);
    expect(dropped).toEqual([
      { title: "DINO-A-LIVE PREMIUM DINOSAUR ODYSSEY", genre: "Family Entertainment" },
      { title: "McLaren Racing Live - In Conversation", genre: "Experience" },
    ]);
  });

  // The 2026-10-08 batch carried two stand-up shows: SISTIC tags
  // standupcomedy1026 "Comedy", and an Eventbrite show has no genre at all.
  it("drops SISTIC shows whose genre is Comedy", async () => {
    const { kept, dropped } = await dropNonMusicShows(
      [sistic("Stand-Up Comedy and Friends Season 3 World Tour", "standupcomedy1026")],
      async (alias) => GENRES[alias] ?? null,
    );
    expect(kept).toEqual([]);
    expect(dropped).toEqual([
      { title: "Stand-Up Comedy and Friends Season 3 World Tour", genre: "Comedy" },
    ]);
  });

  it("drops a stand-up show from a source with no genre, by its title", async () => {
    const genreOf = vi.fn(async () => null);
    const { kept, dropped } = await dropNonMusicShows(
      [
        {
          title: "East Coast Comedy Presents : Carmen Lynch (US) - Live in Singapore",
          source: "eventbrite",
          source_url: "https://www.eventbrite.sg/e/1994754262697",
        },
        { title: "脱口秀专场", source: "eventbrite", source_url: "https://www.eventbrite.sg/e/2" },
        {
          title: "Westlife 25",
          source: "sportshub",
          source_url: "https://www.thekallang.com.sg/x",
        },
      ],
      genreOf,
    );
    expect(kept.map((e) => e.title)).toEqual(["Westlife 25"]);
    expect(dropped.map((d) => d.genre)).toEqual(["comedy (title)", "comedy (title)"]);
    expect(genreOf).not.toHaveBeenCalled();
  });

  // The 2026-10-17 batch: SISTIC tags spellbound0127 (Suhani Shah, a
  // mentalist) "Family", and lite_avocadopianoseedsnov2026 (a kids' piano
  // storytelling class) "Course, Training or Workshop". Neither is a gig.
  it("drops SISTIC shows whose genre is Family or a course/workshop", async () => {
    const genres: Record<string, string> = {
      spellbound0127: "Family",
      lite_avocadopianoseedsnov2026: "Course, Training or Workshop",
      langlang0727: "Concert",
    };
    const { kept, dropped } = await dropNonMusicShows(
      [
        sistic("Spellbound - Suhani Shah Live in Singapore", "spellbound0127"),
        sistic("Mandarin Music Storytelling and Piano Adventure", "lite_avocadopianoseedsnov2026"),
        sistic("Lang Lang Piano Recital", "langlang0727"),
      ],
      async (alias) => genres[alias] ?? null,
    );
    expect(kept.map((e) => e.title)).toEqual(["Lang Lang Piano Recital"]);
    expect(dropped.map((d) => d.genre)).toEqual(["Family", "Course, Training or Workshop"]);
  });

  // 2026-10-23 batch: sons1226, a National Theatre Live screening of "All My
  // Sons", reached live-music; SISTIC primary genre "Film/Movies".
  it("drops SISTIC events whose genre is Film/Movies", async () => {
    const title = "Esplanade Presents | National Theatre Live All My Sons (Screening) – PG";
    const { kept, dropped } = await dropNonMusicShows(
      [sistic(title, "sons1226")],
      async () => "Film/Movies",
    );
    expect(kept).toEqual([]);
    expect(dropped).toEqual([{ title, genre: "Film/Movies" }]);
  });

  // Same batch: chinchilla (Chinchilla Star Jam Vol.2) is a breaking battle,
  // SISTIC primary genre "Dance".
  it("drops SISTIC shows whose genre is Dance", async () => {
    const { kept, dropped } = await dropNonMusicShows(
      [sistic("Chinchilla Star Jam Vol.2", "lite_chinchillastarjamvol2")],
      async () => "Dance",
    );
    expect(kept).toEqual([]);
    expect(dropped).toEqual([{ title: "Chinchilla Star Jam Vol.2", genre: "Dance" }]);
  });

  // Same batch: visitsg's "Des Bishop Live in Singapore" names no comedy in
  // its title — only the description says "stand-up specials".
  it("drops a genre-less stand-up show by its description", async () => {
    const { kept, dropped } = await dropNonMusicShows(
      [
        {
          title: "Des Bishop Live in Singapore",
          source: "visitsg",
          source_url: "https://ticketmaster.sg/activity/detail/26sg_desbishop",
          description:
            "Known for his acclaimed stand-up specials and sold-out shows around the world, Des delivers comedy that is smart.",
        },
        {
          title: "beabadoobee The Powerlines Tour in Singapore",
          source: "sportshub",
          source_url: "https://www.thekallang.com.sg/x",
          description: "Hot on the heels of her new album Pylon, a romantic comedy of a record.",
        },
      ],
      async () => null,
    );
    expect(kept.map((e) => e.title)).toEqual(["beabadoobee The Powerlines Tour in Singapore"]);
    expect(dropped).toEqual([
      { title: "Des Bishop Live in Singapore", genre: "comedy (description)" },
    ]);
  });

  // 2026-11-05 batch: NLB's "[PCF Parent Seminars] Peek-A-Boo, Let's Read and
  // Play!" (a parents' talk at Choa Chu Kang Library) reached live-music — NLB
  // states no genre and the category put it under music.
  it("drops a genre-less seminar or storytime by its title", async () => {
    const { kept, dropped } = await dropNonMusicShows(
      [
        {
          title: "[PCF Parent Seminars] Peek-A-Boo, Let's Read and Play!",
          source: "nlb",
          source_url: "https://nlb.libcal.com/event/5978358",
        },
        {
          title: "Storytime at Choa Chu Kang Library",
          source: "nlb",
          source_url: "https://nlb.libcal.com/event/1",
        },
        {
          title: "Toa Payoh Guitar Club SHARE Concert 2026",
          source: "nlb",
          source_url: "https://nlb.libcal.com/event/2",
        },
      ],
      async () => null,
    );
    expect(kept.map((e) => e.title)).toEqual(["Toa Payoh Guitar Club SHARE Concert 2026"]);
    expect(dropped.map((d) => d.genre)).toEqual(["talk (title)", "talk (title)"]);
  });

  // 2026-11-22 batch: NLB's "[Early READ Fiesta] Old MacDonald's Farm: An
  // Interactive Storytelling and Sing-Along" — a library session for babies
  // aged 0–2 and their parents — reached the rednote/live-music post; the
  // sing-along put it under music. A going-out live-music post is not for it.
  it("drops a genre-less Early READ / babies-and-toddlers session", async () => {
    const { kept, dropped } = await dropNonMusicShows(
      [
        {
          title:
            "[Early READ Fiesta] Old MacDonald's Farm: An Interactive Storytelling and Sing-Along",
          source: "nlb",
          source_url: "https://nlb.libcal.com/event/5979824",
        },
        {
          title: "Little Ears Sing-Along",
          source: "nlb",
          source_url: "https://nlb.libcal.com/event/3",
          description:
            "Designed for babies and toddlers aged 0–2 years, together with their parents.",
        },
        {
          title: "Toa Payoh Guitar Club SHARE Concert 2026",
          source: "nlb",
          source_url: "https://nlb.libcal.com/event/2",
          description: "An evening of guitar for all ages.",
        },
      ],
      async () => null,
    );
    expect(kept.map((e) => e.title)).toEqual(["Toa Payoh Guitar Club SHARE Concert 2026"]);
    expect(dropped.map((d) => d.genre)).toEqual(["baby programme", "baby programme"]);
  });

  // 2026-11-15 batch: Luma's "Vibe Coders Jam Session: feat. Base44" (an AI
  // coding night — "jam session" put it under music) and The Kallang's "Fan
  // Swap Zone at Kallang Wave Mall" (a fan-merch swap stall) reached the post.
  // Neither source states a genre; the title says neither is a performance.
  it("drops a genre-less coding night or fan swap by its title", async () => {
    const { kept, dropped } = await dropNonMusicShows(
      [
        {
          title: "Vibe Coders Jam Session: feat. Base44",
          source: "luma",
          source_url: "https://luma.com/base44sgnov",
        },
        {
          title: "Fan Swap Zone at Kallang Wave Mall",
          source: "sportshub",
          source_url: "https://www.thekallang.com.sg/en/things-to-do/events/kwm-fan-swap-zone.html",
        },
        {
          title: "Friday Jazz Jam Session",
          source: "luma",
          source_url: "https://luma.com/jazzjam",
        },
        {
          title: "Swapnil Live in Singapore",
          source: "luma",
          source_url: "https://luma.com/swapnil",
        },
      ],
      async () => null,
    );
    expect(kept.map((e) => e.title)).toEqual([
      "Friday Jazz Jam Session",
      "Swapnil Live in Singapore",
    ]);
    expect(dropped.map((d) => d.genre)).toEqual([
      "not a performance (title)",
      "not a performance (title)",
    ]);
  });

  // 2026-11-29 batch: Meetup's "SGLightTheSparks social event: Double the
  // Prizes + BTS Concert Perk" (icebreaker games at a food hall, tagged music)
  // reached rednote/live-music. The title says it is a social event.
  it("drops a genre-less social event, speed dating or networking night by its title", async () => {
    const { kept, dropped } = await dropNonMusicShows(
      [
        {
          title: "SGLightTheSparks social event: Double the Prizes + BTS Concert Perk",
          source: "meetup",
          source_url: "https://www.meetup.com/sg-light-the-sparks/events/316959103/",
        },
        {
          title: "Speed Dating Night @ Bugis",
          source: "meetup",
          source_url: "https://www.meetup.com/x/events/1/",
        },
        {
          title: "Tech Networking Night",
          source: "meetup",
          source_url: "https://www.meetup.com/x/events/2/",
        },
        {
          title: "Social Distortion Live in Singapore",
          source: "meetup",
          source_url: "https://www.meetup.com/x/events/3/",
        },
      ],
      async () => null,
    );
    expect(kept.map((e) => e.title)).toEqual(["Social Distortion Live in Singapore"]);
    expect(dropped.map((d) => d.genre)).toEqual([
      "not a performance (title)",
      "not a performance (title)",
      "not a performance (title)",
    ]);
  });

  // Same batch: SISTIC's "Morgan Jay: The Goofy Guy Tour" was dropped as
  // Comedy, but Esplanade's "Morgan Jay: Goofy Guy Tour" (no genre, no
  // description) reached the post. The same act is the same verdict.
  it("drops a genre-less listing of an act another source's genre dropped", async () => {
    const { kept, dropped } = await dropNonMusicShows(
      [
        {
          title: "Morgan Jay: Goofy Guy Tour",
          source: "esplanade",
          source_url: "https://www.esplanade.com/whats-on/2026/morgan-jay-goofy-guy-tour",
        },
        sistic("Morgan Jay: The Goofy Guy Tour", "morganjay1126"),
        {
          title: "Morgan Wallen Live",
          source: "sportshub",
          source_url: "https://www.thekallang.com.sg/x",
        },
      ],
      async () => "Comedy",
    );
    expect(kept.map((e) => e.title)).toEqual(["Morgan Wallen Live"]);
    expect(dropped).toEqual([
      { title: "Morgan Jay: The Goofy Guy Tour", genre: "Comedy" },
      { title: "Morgan Jay: Goofy Guy Tour", genre: "Comedy (same act)" },
    ]);
  });

  it("never asks about events from other sources", async () => {
    const genreOf = vi.fn(async () => "Family Entertainment");
    const { kept } = await dropNonMusicShows(
      [
        {
          title: "Westlife 25",
          source: "sportshub",
          source_url: "https://www.thekallang.com.sg/x",
        },
      ],
      genreOf,
    );
    expect(kept).toHaveLength(1);
    expect(genreOf).not.toHaveBeenCalled();
  });

  // A lookup failure must not silently shrink the post — keep the event and
  // say so, the caller prints it.
  it("keeps an event whose genre cannot be read, and reports it", async () => {
    const { kept, unknown } = await dropNonMusicShows([sistic("Gig", "gig1")], async () => {
      throw new Error("HTTP 503");
    });
    expect(kept).toHaveLength(1);
    expect(unknown).toEqual([{ title: "Gig", reason: "HTTP 503" }]);
  });
});

describe("sisticAlias", () => {
  it("reads the alias from a SISTIC event URL, query string or not", () => {
    expect(sisticAlias("https://www.sistic.com.sg/events/dino2026?utm_source=sgtoday")).toBe(
      "dino2026",
    );
    expect(sisticAlias("https://www.sistic.com.sg/events/dino2026")).toBe("dino2026");
    expect(sisticAlias("https://example.com/x")).toBeNull();
    expect(sisticAlias(null)).toBeNull();
  });
});

// 2026-11-12 live-music (RN + IG): "Golden Memories: A Time-Travel Tour to
// 1950s Chinatown" — a guided walk sold in groups of ten, which SISTIC files
// under "Lifestyle/Leisure". Genre read from the detail API, fetched 2026-11-06.
describe("dropNonMusicShows — guided tour", () => {
  it("drops a SISTIC Lifestyle/Leisure listing", async () => {
    const { readFileSync } = await import("node:fs");
    const { join, dirname } = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const here = dirname(fileURLToPath(import.meta.url));
    const detail = JSON.parse(
      readFileSync(
        join(
          here,
          "fixtures/availability/sistic-detail-chinatown-tour-chinatown2027-2026-11-06.json",
        ),
        "utf8",
      ),
    ) as { primary_genre: string };
    const genres: Record<string, string> = {
      chinatown2027: detail.primary_genre,
      riff1126: "Concert",
    };
    const { kept, dropped } = await dropNonMusicShows(
      [
        sistic("Golden Memories: A Time-Travel Tour to 1950s Chinatown", "chinatown2027"),
        sistic("RIFF REV ROCK FESTIVAL", "riff1126"),
      ],
      async (alias) => genres[alias] ?? null,
    );
    expect(kept.map((e) => e.title)).toEqual(["RIFF REV ROCK FESTIVAL"]);
    expect(dropped).toEqual([
      {
        title: "Golden Memories: A Time-Travel Tour to 1950s Chinatown",
        genre: "Lifestyle/Leisure",
      },
    ]);
  });
});

// 2026-11-19 live-music (RN + IG): "BTS THE CITY – Dinner on Deck" — a dockside
// buffet on a ship, no performance — reached both posts. SISTIC files it under
// "Services"; its siblings (Cocktail Party on Deck, Ride the Wave, Onboard the
// Tall Ship) under "Leisure". Detail API fetched 2026-11-13.
describe("dropNonMusicShows — BTS THE CITY experiences", () => {
  it("drops SISTIC Services and Leisure listings", async () => {
    const { readFileSync } = await import("node:fs");
    const { join, dirname } = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const here = dirname(fileURLToPath(import.meta.url));
    const detail = JSON.parse(
      readFileSync(
        join(here, "fixtures/availability/sistic-detail-services-btsdinner1226-2026-11-13.json"),
        "utf8",
      ),
    ) as { primary_genre: string };
    const genres: Record<string, string> = {
      btsdinner1226: detail.primary_genre,
      btscocktailparty1226: "Leisure",
      kenshi1226: "Concert",
    };
    const { kept, dropped } = await dropNonMusicShows(
      [
        sistic("BTS THE CITY – Dinner on Deck", "btsdinner1226"),
        sistic("BTS THE CITY – Cocktail Party on Deck", "btscocktailparty1226"),
        sistic("KENSHI YONEZU 2026-2027 WORLD TOUR / GHOST in Singapore", "kenshi1226"),
      ],
      async (alias) => genres[alias] ?? null,
    );
    expect(kept.map((e) => e.title)).toEqual([
      "KENSHI YONEZU 2026-2027 WORLD TOUR / GHOST in Singapore",
    ]);
    expect(dropped.map((d) => d.genre)).toEqual(["Services", "Leisure"]);
  });
});

// 2026-12-06..12 batch: the live-music post carried "Esplanade Presents |
// Huayi 华艺节 She Says, She Says 孃孃狂言" (a play; SISTIC primary_genre
// "Theatre" — so are nanyang0127, a Spring Festival variety gala, and
// kiki1226, a children's drama) and NLB's "Children Write | An Interactive
// Sensory Storytelling Adventure: Grandfather Ali and the Magic Fish", a
// children's session the sing-along put under music. Musicals are SISTIC's
// separate "Musical" genre and stay.
describe("dropNonMusicShows — 2026-12-06 batch", () => {
  it("drops SISTIC 'Theatre', keeps 'Musical'", async () => {
    const genres: Record<string, string> = { shesays0227: "Theatre", aot0527: "Musical" };
    const { kept, dropped } = await dropNonMusicShows(
      [
        sistic("Esplanade Presents | Huayi 华艺节 She Says, She Says 孃孃狂言", "shesays0227"),
        sistic("Attack on Titan: The Musical", "aot0527"),
      ],
      async (alias) => genres[alias] ?? null,
    );
    expect(kept.map((e) => e.title)).toEqual(["Attack on Titan: The Musical"]);
    expect(dropped).toEqual([
      { title: "Esplanade Presents | Huayi 华艺节 She Says, She Says 孃孃狂言", genre: "Theatre" },
    ]);
  });

  it("drops a genre-less storytelling session by its title", async () => {
    const title =
      "Children Write | An Interactive Sensory Storytelling Adventure: Grandfather Ali and the Magic Fish";
    const { kept, dropped } = await dropNonMusicShows(
      [{ title, source: "nlb", source_url: "https://nlb.libcal.com/event/5979398" }],
      async () => null,
    );
    expect(kept).toEqual([]);
    expect(dropped[0]?.title).toBe(title);
  });
});

// Same batch: Sentosa's "K-POP Random Play Dance" at Glow Garden — a dance
// game to recorded K-pop tracks, not a gig — reached live-music under music.
describe("dropNonMusicShows — random play dance", () => {
  it("drops a genre-less random play dance by its title", async () => {
    const { kept, dropped } = await dropNonMusicShows(
      [
        { title: "K-POP Random Play Dance", source: "sentosa", source_url: "https://x/1" },
        { title: "Random Dance Night", source: "eventbrite", source_url: "https://x/2" },
        { title: "Afgan Rossa: The Two of Us", source: "eventbrite", source_url: "https://x/3" },
      ],
      async () => null,
    );
    expect(kept.map((e) => e.title)).toEqual(["Afgan Rossa: The Two of Us"]);
    expect(dropped.map((d) => d.genre)).toEqual([
      "not a performance (random dance)",
      "not a performance (random dance)",
    ]);
  });
});

// 2026-12-20..26 batch: "Sauce Discovery Tour" (sd0227) — a one-hour guided
// tour of a soy-sauce factory — reached live-music under category music. SISTIC
// files it under "Seminar/Workshop" (secondary "Family"). Detail API fetched
// 2026-12-19.
describe("dropNonMusicShows — 2026-12-20 batch", () => {
  it("drops a SISTIC Seminar/Workshop listing", async () => {
    const genres: Record<string, string> = { sd0227: "Seminar/Workshop", bastille0127: "Concert" };
    const { kept, dropped } = await dropNonMusicShows(
      [
        sistic("Sauce Discovery Tour", "sd0227"),
        sistic("Bastille Live in Singapore", "bastille0127"),
      ],
      async (alias) => genres[alias] ?? null,
    );
    expect(kept.map((e) => e.title)).toEqual(["Bastille Live in Singapore"]);
    expect(dropped).toEqual([{ title: "Sauce Discovery Tour", genre: "Seminar/Workshop" }]);
  });
});

// 2026-12-27..2027-01-02 batch (#897): a port-management course from Eventbrite
// reached live-music under music. The titles are the ones stored under music
// from sources that state no genre.
describe("dropNonMusicShows — courses, trainings and conferences", () => {
  const listing = (title: string, source = "eventbrite") => ({
    title,
    source,
    source_url: `https://x/${title}`,
  });
  const run = (titles: string[]) =>
    dropNonMusicShows(
      titles.map((t) => listing(t)),
      async () => null,
    );

  it("drops them by title", async () => {
    const titles = [
      "6th GPF Executive Prog on Global Ports Mgt, 4-8 Jan 2027,  Singapore",
      "2nd Executive Workshop on Advanced Shipping Business, 2-3 Mar 27, SPR",
      "Hip Hop Workshop with Shahrin Salleh",
      "🌟 FREE TRIAL: Kids K-Pop Dance Class (Ages 5-7)",
      "Madah & Melodi: Song Creation Masterclass by Zainal Ismail",
      "Certificate Course in Audio Engineering",
      "Fingerstyle Guitar Level 1 Course",
      "Asia Music Business Conference 2027",
    ];
    const { kept, dropped } = await run(titles);
    expect(kept).toEqual([]);
    expect(dropped.map((d) => d.title)).toEqual(titles);
  });

  it("keeps a performance whose title holds one of the words in another sense", async () => {
    const titles = [
      "Piano Masterclass in Concert | UWCSEA",
      "The Four Great Classics: Iconic Screen Music Concert",
      "World Class Jazz Night",
      "Jazz Night with 5-Course Dinner",
      "Jazz Night with 5 Course Dinner",
      "Candlelight Strings & Four-Course Tasting Menu",
      "THE BLOOMING CHAPTER FAN MEETING CONCERT - SINGAPORE",
      "Mandopop Live Music & Social Meetup",
    ];
    const { kept } = await run(titles);
    expect(kept.map((e) => e.title)).toEqual(titles);
  });

  // A workshop beside a festival's concerts is not evidence against the concerts.
  it("does not drop the concert of an act that also gives a workshop", async () => {
    const { kept } = await run([
      "Guitar Festival at the Library: Day 1 | Masterclass with Dr. Stephen Mattingly",
      "Guitar Festival at the Library: Day 1 | Evening Recital",
    ]);
    expect(kept.map((e) => e.title)).toEqual([
      "Guitar Festival at the Library: Day 1 | Evening Recital",
    ]);
  });
});
