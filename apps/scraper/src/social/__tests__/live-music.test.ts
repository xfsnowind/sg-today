import { describe, it, expect, vi } from "vitest";
import { dropNonMusicShows, sisticAlias } from "../live-music.js";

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
