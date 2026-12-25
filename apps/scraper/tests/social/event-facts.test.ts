import { describe, it, expect } from "vitest";
import {
  priceFact,
  isNonSingapore,
  localizeVenueZh,
  VENUE_ZH,
} from "../../src/social/event-facts.js";

// ─────────────────────────────────────────────────────────────────────────────
// priceFact — a free claim requires BOTH fields to agree.
//
// The defect this closes: a stadium tour arrived with price "Free" and
// is_free false, and a slide printed 免费 on it. Either field alone is
// untrustworthy, so only agreement licenses the claim; anything else
// degrades to "unknown" and the renderer prints 详情见官网.
// ─────────────────────────────────────────────────────────────────────────────
describe("priceFact", () => {
  it("claims free only when both fields agree", () => {
    expect(priceFact({ price: "Free", is_free: true }).kind).toBe("free");
    expect(priceFact({ price: "免费", is_free: true }).kind).toBe("free");
    expect(priceFact({ price: "$0", is_free: true }).kind).toBe("free");
  });

  it("refuses the free claim when price says free but is_free is false", () => {
    const f = priceFact({ price: "Free", is_free: false });
    expect(f.kind).toBe("unknown");
    expect(f.text).toBe("");
  });

  it("refuses the free claim when is_free is true but a price is quoted", () => {
    expect(priceFact({ price: "$188 - $288", is_free: true }).kind).toBe("unknown");
  });

  it("passes a paid price through verbatim", () => {
    const f = priceFact({ price: "$188 - $288", is_free: false });
    expect(f.kind).toBe("paid");
    expect(f.text).toBe("$188 - $288");
  });

  // #869: the event has both tickets, so the text says both and it is no free event.
  it("passes a price from free on as a paid one", () => {
    expect(priceFact({ price: "Free – $19", is_free: false })).toEqual({
      kind: "paid",
      text: "Free – $19",
    });
  });

  it("writes the text in Chinese for a Chinese post", () => {
    const zh = (price: string, is_free: boolean) => priceFact({ price, is_free }, "zh").text;
    expect(zh("Free – $19", false)).toBe("免费 – $19");
    expect(zh("Free", true)).toBe("免费");
    expect(zh("Up to $12", false)).toBe("不超过 $12");
    expect(zh("$20–$80", false)).toBe("$20–$80");
    expect(zh("Free", false)).toBe("");
  });

  it("treats a missing or blank price as unknown, never as free", () => {
    expect(priceFact({ price: "", is_free: false }).kind).toBe("unknown");
    expect(priceFact({ price: null, is_free: false }).kind).toBe("unknown");
    expect(priceFact({}).kind).toBe("unknown");
  });

  // "TBC" / "See website" are not amounts; quoting them as a price reads as a
  // number that isn't there.
  it("treats a non-numeric placeholder price as unknown", () => {
    expect(priceFact({ price: "TBC", is_free: false }).kind).toBe("unknown");
    expect(priceFact({ price: "See website", is_free: false }).kind).toBe("unknown");
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// isNonSingapore — matches on VENUE only, deliberately.
//
// Two SISTIC resale listings for Yokohama and Tokyo shows reached the render
// stage. A title match would be wrong: Japanese and Korean acts playing
// Singapore are the norm for the live-music theme, and matching their names
// or nationalities would drop real events.
// ─────────────────────────────────────────────────────────────────────────────
describe("isNonSingapore", () => {
  it("drops an event whose venue is in another country", () => {
    expect(isNonSingapore({ venue: "Yokohama Arena", title: "Mone Kamishiraishi Live" })).toBe(
      true,
    );
    expect(isNonSingapore({ venue: "Tokyo Dome City Hall", title: "AKIBA BOYZ" })).toBe(true);
    expect(isNonSingapore({ venue: "Kuala Lumpur Convention Centre", title: "Expo" })).toBe(true);
  });

  // PR #889 review: "paris" is in "Parish", and Singapore has a Penang Road.
  it("keeps a hall in Singapore whose name only holds that of a city abroad", () => {
    for (const venue of ["Parish Hall, Church of the Holy Family", "111 Penang Road, #02-01"]) {
      expect(isNonSingapore({ venue }), venue).toBe(false);
    }
  });

  it("keeps a Singapore show by a foreign act — the title is NOT a signal", () => {
    expect(isNonSingapore({ venue: "Singapore Indoor Stadium", title: "YOASOBI Asia Tour" })).toBe(
      false,
    );
    expect(isNonSingapore({ venue: "Esplanade Concert Hall", title: "Tokyo Ska Paradise" })).toBe(
      false,
    );
    // The trap in full: a Tokyo-named act at a Singapore venue.
    expect(
      isNonSingapore({ venue: "The Star Theatre", title: "Live in Yokohama — Tour Film" }),
    ).toBe(false);
  });

  // 2026-09-28 batch: "UNDERTALE: The Determination Symphony World Tour -
  // Jakarta" reached Phase A for live-music. SISTIC carried its real venue,
  // "Ciputra Artpreneur Theater" — a Jakarta hall whose name holds no city.
  it("drops a foreign venue whose name carries no city token", () => {
    expect(
      isNonSingapore({
        venue: "Ciputra Artpreneur Theater",
        title: "UNDERTALE: The Determination Symphony World Tour - Jakarta",
      }),
    ).toBe(true);
  });

  // Same batch: "AI Startup Pitch & Investor Networking I Seattle" (Eventbrite,
  // no venue) reached both tech posts. With the venue unknown, a title that
  // ENDS in a separator + foreign city is a location label, not an act name.
  // Only fires when the venue is unknown — a Tokyo act at a Singapore room
  // still wins on the venue branch above.
  it("drops a venue-less event whose title ends in a foreign-city label", () => {
    for (const title of [
      "AI Startup Pitch & Investor Networking I Seattle",
      "Founders Mixer | Jakarta",
      "Product Meetup - Kuala Lumpur",
      "Dev Night @ Bangkok",
    ]) {
      expect(isNonSingapore({ venue: null, title }), title).toBe(true);
    }
  });

  it("keeps a venue-less event whose foreign city is NOT a trailing label", () => {
    for (const title of [
      "Tokyo Ska Paradise Orchestra",
      "Live in Yokohama — Tour Film",
      "Seattle Coffee Tasting Night",
      "YOASOBI Asia Tour",
    ]) {
      expect(isNonSingapore({ venue: null, title }), title).toBe(false);
    }
  });

  it("keeps a Singapore-venue show even with a trailing foreign-city title", () => {
    expect(isNonSingapore({ venue: "Esplanade Concert Hall", title: "Encore Tour - Tokyo" })).toBe(
      false,
    );
  });

  it("keeps an event with no venue rather than guessing", () => {
    expect(isNonSingapore({ venue: "", title: "Something" })).toBe(false);
    expect(isNonSingapore({ title: "Something" })).toBe(false);
    expect(isNonSingapore({ venue: null })).toBe(false);
  });

  // Two call sites, two shapes. `narrowCandidates` runs on the raw `Event`,
  // where `venue` is the joined `venues` row; anything downstream of
  // `toSelectedEvent` has a flat string. Both must work or the filter silently
  // reads "[object Object]" and never matches.
  it("accepts the joined venue row as well as a flat string", () => {
    expect(isNonSingapore({ venue: { name: "Yokohama Arena" } })).toBe(true);
    expect(isNonSingapore({ venue: { name: "Singapore Indoor Stadium" } })).toBe(false);
    expect(isNonSingapore({ venue: { name: null } })).toBe(false);
    expect(isNonSingapore({ venue: {} })).toBe(false);
  });

  // The venues-table join is null on plenty of SISTIC rows, and the real venue
  // only reappears further downstream, where `toSelectedEvent` recovers it from
  // the description. Checking the join alone therefore read "no venue → keep"
  // and shipped a Japan-domestic show: on 2026-09-24 "Mone Kamishiraishi 10th
  // Live《bouquet》for ALL" at "Yokohama Red Brick Park – Special Outdoor Stage"
  // reached slide 12 of instagram/live-music with venue_id null.
  //
  // Still VENUE-only: the fallback runs the same venue EXTRACTOR, never a
  // free-text scan of the description — otherwise "Tokyo Ska Paradise plays
  // Singapore" would drop a real Singapore gig.
  it("falls back to the description-derived venue when the join is null", () => {
    const yokohama = {
      venue: null,
      source: "sistic",
      description: "Yokohama Red Brick Park – Special Outdoor Stage",
      title: "Mone Kamishiraishi 10th Live《bouquet》for ALL",
    };
    expect(isNonSingapore(yokohama)).toBe(true);
  });

  it("keeps a Singapore show whose description-derived venue is local", () => {
    expect(
      isNonSingapore({
        venue: null,
        source: "sistic",
        description: "Singapore Indoor Stadium",
        title: "Stray Kids World Tour <RUN IT SINGAPORE>",
      }),
    ).toBe(false);
  });

  it("does not scan the description as free text for a foreign city", () => {
    // A foreign city in prose is not a foreign venue. The extractor returns
    // null here (the first line ends a sentence), so the event is KEPT.
    expect(
      isNonSingapore({
        venue: null,
        source: "sistic",
        description:
          "Fresh from sold-out nights in Tokyo and Osaka, the band lands here. Doors open at 7pm.",
        title: "WINGS Live",
      }),
    ).toBe(false);
  });

  // The case the sentence-punctuation guard above does NOT cover, and the
  // reason the fallback needs more than "the extractor returned something".
  // `extractVenueFromDescription` treats ANY sistic first line of ≤120 chars
  // with no sentence-ending punctuation as a venue — which a one-line marketing
  // blurb is. So a LOCAL gig whose blurb opens "Direct from Hong Kong" had a
  // "venue" of that blurb, matched `hong kong`, and was dropped. A venue string
  // has to look like a place before a foreign token in it means anything.
  it("keeps a local gig whose one-line blurb names a foreign city", () => {
    for (const description of [
      "Direct from Hong Kong, a one-night-only show",
      "Straight from Tokyo - an unmissable night",
      "Live from Seoul, for two nights only",
    ]) {
      expect(isNonSingapore({ venue: null, source: "sistic", description }), description).toBe(
        false,
      );
    }
  });

  it("still drops a real foreign venue line, which reads as a place", () => {
    for (const description of [
      "Yokohama Red Brick Park – Special Outdoor Stage",
      "Tokyo Dome City Hall",
      "Kuala Lumpur Convention Centre",
      "Hong Kong Coliseum",
    ]) {
      expect(isNonSingapore({ venue: null, source: "sistic", description }), description).toBe(
        true,
      );
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// localizeVenueZh — a lookup, because free-hand translation got it wrong three
// times in one run (Geylang East → 后港东 then 加冷东; Pasir Ris → 白沙浮 then
// 白沙; Woodlands → 伍德兰). A fixer's own "correction" was also wrong.
// ─────────────────────────────────────────────────────────────────────────────
describe("localizeVenueZh", () => {
  it("translates the three names that shipped wrong", () => {
    expect(localizeVenueZh("Geylang East Public Library")).toBe("芽笼东公共图书馆");
    expect(localizeVenueZh("Pasir Ris Public Library")).toBe("巴西立公共图书馆");
    expect(localizeVenueZh("Woodlands Regional Library")).toBe("兀兰区域图书馆");
  });

  it("prefers the longer town name when one is a prefix of another", () => {
    // "Geylang" is a prefix of "Geylang East"; the longer match must win or
    // the result reads 芽笼东 as "芽笼 East".
    expect(localizeVenueZh("Geylang East")).toBe("芽笼东");
    expect(localizeVenueZh("Geylang Serai")).toBe("芽笼士乃");
  });

  it("leaves an unknown venue untouched rather than inventing a translation", () => {
    expect(localizeVenueZh("The Projector at Golden Mile")).toBe("The Projector at Golden Mile");
  });

  it("handles a blank venue", () => {
    expect(localizeVenueZh("")).toBe("");
  });

  // Translations the 2026-11-15..21 batch's RedNote designers recorded as
  // `translation` facts and the independent audits passed: "Capitol 剧院"
  // shipped from the token pass on friday-night; the others stayed English.
  it("translates the venues audited in the 2026-11-15 batch", () => {
    expect(localizeVenueZh("Capitol Theatre")).toBe("首都戏院");
    expect(localizeVenueZh("LASALLE College of the Arts")).toBe("拉萨尔艺术学院");
    expect(localizeVenueZh("University Cultural Centre")).toBe("大学文化中心");
    expect(localizeVenueZh("Singapore Expo")).toBe("新加坡博览中心");
  });

  it("exposes the table so an auditor can check a rendered string against it", () => {
    expect(VENUE_ZH["Pasir Ris"]).toBe("巴西立");
    expect(VENUE_ZH["Geylang East"]).toBe("芽笼东");
  });

  // The 2026-10-02 weekend-essentials slides shipped "Singapore 室内体育馆" and
  // "National 图书馆 Building": the token pass translated the venue-type word
  // and left the proper-name words around it. A whole-name entry is longer than
  // any token inside it, so it wins the longest-key-first scan.
  it("translates a whole venue name instead of half of it", () => {
    expect(localizeVenueZh("Singapore Indoor Stadium")).toBe("新加坡室内体育馆");
    expect(localizeVenueZh("National Library Building")).toBe("国家图书馆大厦");
    expect(localizeVenueZh("Victoria Theatre")).toBe("维多利亚剧院");
    expect(localizeVenueZh("Victoria Concert Hall")).toBe("维多利亚音乐厅");
    expect(localizeVenueZh("Central Library")).toBe("中央图书馆");
    expect(localizeVenueZh("Singapore Botanic Gardens")).toBe("新加坡植物园");
    expect(localizeVenueZh("National Stadium")).toBe("国家体育场");
  });

  // Translations the 2026-12-13..19 batch's RedNote designers recorded as
  // `translation` facts and the independent audits passed. Without the whole
  // name, "Lee Kong Chian Reference Library" came out half-translated.
  it("translates the venues audited in the 2026-12-13 batch", () => {
    expect(localizeVenueZh("Lee Kong Chian Reference Library")).toBe("李光前参考图书馆");
    expect(localizeVenueZh("Plaza Singapura")).toBe("狮城大厦");
    expect(localizeVenueZh("Raffles Place")).toBe("莱佛士坊");
    expect(localizeVenueZh("Asian Civilisations Museum")).toBe("亚洲文明博物馆");
    expect(localizeVenueZh("The Star Performing Arts Centre")).toBe("星宇表演艺术中心");
    expect(localizeVenueZh("Shaw Centre")).toBe("邵氏中心");
    expect(localizeVenueZh("Resorts World Sentosa")).toBe("圣淘沙名胜世界");
    expect(localizeVenueZh("Resorts World Convention Centre")).toBe("名胜世界会议中心");
    expect(localizeVenueZh("Palawan Beach")).toBe("巴拉湾海滩");
    expect(localizeVenueZh("Nanyang Neighbourhood Police Centre")).toBe("南洋邻里警署");
  });

  // The 2026-12-13..19 next-week and friday-night rows carried venue_zh
  // "Central Arts 图书馆" — the Library token translated, the proper name left.
  // No audited Chinese name exists, so the whole name stays English.
  it("keeps Central Arts Library whole instead of half-translating it", () => {
    expect(localizeVenueZh("Central Arts Library")).toBe("Central Arts Library");
    expect(localizeVenueZh("Central Library")).toBe("中央图书馆");
  });

  // Translations the 2026-12-06..12 batch's RedNote designers recorded as
  // `translation` facts and the independent audits passed. Without the whole
  // name, "National Gallery Singapore" came out as "国家美术馆 Singapore".
  it("translates the venues audited in the 2026-12-06 batch", () => {
    expect(localizeVenueZh("National Gallery Singapore")).toBe("新加坡国家美术馆");
    expect(localizeVenueZh("Marina Bay Sands")).toBe("滨海湾金沙");
    expect(localizeVenueZh("Hard Rock Cafe Singapore")).toBe("新加坡硬石餐厅");
    expect(localizeVenueZh("Clarke Quay")).toBe("克拉码头");
    expect(localizeVenueZh("Flower Dome")).toBe("花穹");
  });

  it("keeps the room after a whole-name match", () => {
    expect(localizeVenueZh("Singapore Chinese Cultural Centre Auditorium")).toBe(
      "新加坡华族文化中心 Auditorium",
    );
    expect(localizeVenueZh("Esplanade Recital Studio")).toBe("滨海艺术中心 Recital Studio");
    expect(localizeVenueZh("Marina Bay Sands, Expo & Convention, Level 5, Sands Ballroom")).toBe(
      "滨海湾金沙, Expo & Convention, Level 5, Sands Ballroom",
    );
  });

  // #897, 2026-12-27..2027-01-02 batch: these came out as "体育场 Roar",
  // "The 加冷 Beach Volleyball Court" and "Star 剧院". A town or a type word is
  // translated only as part of a name that is translated to its end.
  it("keeps a name in English when only a town or a type word in it is known", () => {
    for (const name of [
      "Stadium Roar",
      "The Kallang Beach Volleyball Court",
      "Star Theatre",
      "Kreta Ayer People's Theatre",
      "Drama Centre Theatre, National Library 100 Victoria St, #03-01, Singapore 188064",
      "SOTA Concert Hall",
      "National Museum of Singapore",
      "Singtel Waterfront Theatre at Esplanade",
    ]) {
      expect(localizeVenueZh(name)).toBe(name);
    }
  });

  it("does not translate a type word in the room after a whole name", () => {
    expect(localizeVenueZh("Esplanade Theatre Studio (Level 4)")).toBe(
      "滨海艺术中心 Theatre Studio (Level 4)",
    );
    expect(localizeVenueZh("Esplanade Theatre")).toBe("滨海艺术中心剧院");
  });
});
