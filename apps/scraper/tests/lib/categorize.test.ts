import { describe, it, expect } from "vitest";
import {
  categorizeEvent,
  type CategorizeInput,
  isSuspiciousCategory,
} from "../../src/lib/category/categorize.js";

/** The categories of an event. Its source has no rule of its own unless `rest` names one that has. */
const categorize = (
  title: string,
  description: string | null = null,
  rest: Partial<CategorizeInput> = {},
) => categorizeEvent({ title, description, source: "eventbrite", ...rest }).categories;

describe("categorizeEvent", () => {
  // Music
  it("categorizes concerts as music", () => {
    expect(categorize("Jazz Concert at Esplanade")).toContain("music");
  });

  it("categorizes 'world tour' as music", () => {
    expect(categorize("2026 i-dle WORLD TOUR [Syncopation]")).toContain("music");
  });

  it("categorizes orchestra as music", () => {
    expect(categorize("SSO Orchestra Gala Concert")).toContain("music");
  });

  // Food
  it("categorizes hawker events as food", () => {
    expect(categorize("Hawker Food Festival")).toContain("food");
  });

  it("categorizes food tours as food", () => {
    expect(categorize("Singapore Street Food Tour")).toContain("food");
  });

  it("categorizes cooking events as food", () => {
    expect(categorize("Thai Cooking Class")).toContain("food");
  });

  it("categorizes popiah as food", () => {
    expect(categorize("Popiah Making Workshop")).toContain("food");
  });

  // Sports
  it("categorizes yoga as sports", () => {
    expect(categorize("Morning Yoga Session")).toContain("sports");
  });

  it("categorizes HIIT as sports", () => {
    expect(categorize("Quick HIIT Workout")).toContain("sports");
  });

  it("categorizes meditation as workshops", () => {
    expect(categorize("Free Guided Meditation")).toContain("workshops");
  });

  it("categorizes fishing as sports", () => {
    expect(categorize("Catch & Cook Fishing Trip")).toContain("sports");
  });

  // Family
  it("categorizes kids events as family", () => {
    expect(categorize("Storytelling for Kids")).toContain("family");
  });

  it("categorizes Baby Shark as family", () => {
    expect(categorize("Pinkfong & Baby Shark Splash")).toContain("family");
  });

  it("categorizes Pokemon as family", () => {
    expect(categorize("Pokemon Day Adventure")).toContain("family");
  });

  // Workshops
  it("categorizes workshops", () => {
    expect(categorize("Pottery Workshop for Beginners")).toContain("workshops");
  });

  it("categorizes calligraphy as workshops", () => {
    expect(categorize("Chinese Calligraphy Session")).toContain("workshops");
  });

  it("categorizes batik as workshops", () => {
    expect(categorize("Batik Painting Experience")).toContain("workshops");
  });

  it("categorizes sketching as workshops", () => {
    expect(categorize("Urban Sketching Class")).toContain("workshops");
  });

  // Arts
  it("categorizes exhibitions as arts", () => {
    expect(categorize("Photography Exhibition")).toContain("arts");
  });

  it("categorizes museum as arts", () => {
    expect(categorize("Museum Night Tour")).toContain("arts");
  });

  // New keywords — music
  it("categorizes comedy shows as arts", () => {
    expect(categorize("Eddie Izzard Stand Up Comedy Tour")).toContain("arts");
  });

  it("categorizes musicals as music", () => {
    expect(categorize("Legally Blonde — The Musical")).toContain("music");
  });

  it("categorizes live at venues as music", () => {
    expect(categorize("Live at Cool Cats Jazz Club")).toContain("music");
  });

  it("categorizes Asia Tour as music", () => {
    expect(categorize("AVENGED SEVENFOLD ASIA TOUR 2026")).toContain("music");
  });

  // New keywords — arts
  it("categorizes Chinese book readings (导读) as arts", () => {
    expect(categorize("馆员导读：新加坡文学")).toContain("arts");
  });

  it("categorizes heritage tours as arts", () => {
    expect(categorize("Peranakan Heritage Walking Tour")).toContain("arts");
  });

  it("categorizes book clubs as arts", () => {
    expect(categorize("Monthly Book Club Meeting")).toContain("arts");
  });

  // New keywords — sports
  it("categorizes tai chi as sports", () => {
    expect(categorize("Tai Chi For Healthy Longevity")).toContain("sports");
  });

  it("categorizes pickleball as sports", () => {
    expect(categorize("Weekend Pickleball Social")).toContain("sports");
  });

  it("categorizes volleyball as sports", () => {
    expect(categorize("Beach Volleyball Clinic")).toContain("sports");
  });

  it("categorizes esports as sports", () => {
    expect(categorize("PGL Major Copenhagen Esports")).toContain("sports");
  });

  // New keywords — workshops
  it("does NOT tag conferences/summits as workshops", () => {
    const cats = categorize("Tech Summit Singapore 2026");
    expect(cats).not.toContain("workshops");
    // BEHAVIOUR CHANGE (2026-08-17, `tech` category added): this used to fall
    // through to ["others"]. The title contains "Tech", so it now matches the
    // tech title-only keyword instead — the whole point of the new category.
    // What this test still guards is the original assertion: a summit is not a
    // workshop.
    expect(cats).toContain("tech");
    expect(cats).not.toContain("others");
  });

  it("categorizes craft events as workshops", () => {
    expect(categorize("Sewing and Upcycling Craft Session")).toContain("workshops");
  });

  // New keywords — food
  it("categorizes pub crawl as food", () => {
    expect(categorize("Friday Night Pub Crawl")).toContain("food");
  });

  // New keywords — family (Chinese)
  it("categorizes Chinese children events as family", () => {
    expect(categorize("小朋友绘本故事会")).toContain("family");
  });

  it("categorizes pokémon with accent as family", () => {
    expect(categorize("Pokémon Day Adventure")).toContain("family");
  });

  // New: Fantastical Tales → family
  it("categorizes Fantastical Tales as family", () => {
    expect(categorize("Fantastical Tales | Bukit Panjang Library")).toContain("family");
  });

  // New: MakeIT → workshops
  it("categorizes MakeIT sessions as workshops", () => {
    expect(categorize("3D Starter Session @ Punggol Library | MakeIT")).toContain("workshops");
  });

  it("categorizes Get Crafty as workshops", () => {
    expect(categorize("Get Crafty! @ Woodlands Library")).toContain("workshops");
  });

  // New: Board games should NOT be food
  it("does NOT tag board game meetups as food", () => {
    const cats = categorize(
      "Weekend Card & Board Games Session",
      "Enjoy food and drinks while playing",
    );
    expect(cats).not.toContain("food");
  });

  // New: Mentor Walks should NOT be sports
  it("does NOT tag Mentor Walks as sports", () => {
    const cats = categorize("Mentor Walks Singapore: Get guidance and grow your network");
    expect(cats).not.toContain("sports");
  });

  // New: Chinese comedy → arts
  it("categorizes Chinese stand-up comedy as arts", () => {
    expect(categorize("鸭绒脱口秀")).toContain("arts");
  });

  // Multiple categories
  it("assigns multiple categories when applicable", () => {
    const cats = categorize("Kids Dance Workshop");
    expect(cats).toContain("family");
    expect(cats).toContain("workshops");
  });

  // Free detection
  it("adds free category when isFree is true", () => {
    const cats = categorize("Community Event", null, { isFree: true });
    expect(cats).toContain("free");
  });

  it("does not add free when isFree is false and has price", () => {
    const cats = categorize("Community Event", null, { isFree: false, priceMin: 10, priceMax: 20 });
    expect(cats).not.toContain("free");
  });

  it("does NOT add free when isFree is explicitly false (even without prices)", () => {
    const cats = categorize("Community Event", null, { isFree: false });
    expect(cats).not.toContain("free");
  });

  it("adds free when isFree is undefined and no price info", () => {
    const cats = categorize("Community Event");
    expect(cats).toContain("free");
  });

  // No keyword match defaults to "others"
  it("defaults to 'others' for sportshub source with no keywords", () => {
    const cats = categorize("Some Unknown Event", null, { isFree: false, source: "sportshub" });
    expect(cats).toContain("others");
  });

  it("defaults to 'others' for onepa source with no keywords", () => {
    const cats = categorize("Community Activity", null, { isFree: false, source: "onepa" });
    expect(cats).toContain("others");
  });

  it("defaults to 'others' for meetup source with no keywords", () => {
    const cats = categorize("Monthly Gathering", null, { isFree: false, source: "meetup" });
    expect(cats).toContain("others");
  });

  it("defaults to 'others' for unknown source", () => {
    const cats = categorize("Something Happening");
    expect(cats).toContain("others");
  });

  // False positive edge cases
  it("does NOT match 'stretch band' as music", () => {
    const cats = categorize("BGRN Health & Fitness Stretch Band");
    expect(cats).not.toContain("music");
  });

  it("does NOT match 'resistance band' as music", () => {
    const cats = categorize(
      "Resistance Band Workout",
      "Build strength with resistance band exercises",
    );
    expect(cats).not.toContain("music");
  });

  // Description-based categorization
  it("uses description for categorization", () => {
    expect(categorize("Evening Event", "live jazz performance")).toContain("music");
  });

  // Word boundary - no false positives
  it("defaults to others for unrecognized text (not a false positive)", () => {
    // "Start Your Day Right" has no keyword matches, falls back to default "others"
    // This is expected behavior — \b prevents "art" matching inside "Start"
    const cats = categorize("Start Your Day Right");
    expect(cats).toContain("others");
    expect(cats).toContain("free"); // no price info = free
  });

  it("does NOT match 'walk-in programme' as sports", () => {
    const cats = categorize("Fantastical Tales", "This is a walk-in programme.");
    expect(cats).not.toContain("sports");
  });

  it.each(["walk-ins", "Walk-Ins", "walk ins", "walkins", "walk-in"])(
    "a karaoke session with '%s' in its title is music only (#791)",
    (walkIns) => {
      const title = `KB Spring RN - Sun ${walkIns} (1pm - 5pm) [$8] - 27 Dec 2026`;
      const description = "Kebun Baru Spring RN Karaoke - Every Sun, 1pm - 6pm only";
      const paid = { source: "onepa", isFree: false, priceMin: 8 };
      expect(categorize(title, description, paid)).toEqual(["music"]);
    },
  );

  it("a title with walk-ins keeps the sport that another word names (#791)", () => {
    expect(categorize("Badminton Walk-ins")).toContain("sports");
    expect(categorize("Morning Walk, walk-ins welcome")).toContain("sports");
  });

  it("does NOT match 'first run' as sports", () => {
    const cats = categorize("Tapestry of Sacred Music", "since its first run in 2008");
    expect(cats).not.toContain("sports");
  });

  it("still matches actual walking/running events", () => {
    expect(categorize("Nature Walking Tour")).toContain("sports");
    expect(categorize("Fun Run Marathon 2026")).toContain("sports");
    expect(categorize("Morning Walk at Botanic Gardens")).toContain("sports");
  });

  // ============================================================
  // Audit round 3 fixes (2026-04-25) — 108 issues, 5 root causes
  // ============================================================

  // --- Issue 1: Paid events incorrectly tagged "free" (21 events) ---
  describe("free category — paid event false positives", () => {
    it("does NOT tag as free when is_free=false and prices exist", () => {
      const cats = categorize("Isles in Aria", null, {
        isFree: false,
        source: "sistic",
        priceMin: 50,
      });
      expect(cats).not.toContain("free");
    });

    it("does NOT tag as free when is_free=false even with null prices", () => {
      // Already covered above, but re-confirm for clarity
      const cats = categorize("Function Room Rental Singapore", null, {
        isFree: false,
        source: "eventbrite",
      });
      expect(cats).not.toContain("free");
    });

    it("does NOT tag [Paid Event] as free", () => {
      const cats = categorize("[Paid Event] GopherCon Singapore 2026", null, {
        isFree: false,
        source: "meetup",
        priceMin: 25,
        priceMax: 25,
      });
      expect(cats).not.toContain("free");
    });
  });

  // --- Issue 2: Music events missing "music" category (23 events) ---
  describe("music — concert/tour pattern recognition", () => {
    it("categorizes 'Live in Singapore' as music", () => {
      expect(categorize("Shaggy Live in Singapore")).toContain("music");
    });

    it("categorizes 'Live in Singapore' with prefix as music", () => {
      expect(categorize("Thee Sacred Souls Live in Singapore")).toContain("music");
    });

    it("categorizes K-pop tour as music", () => {
      expect(categorize("2025-26 TREASURE TOUR [PULSE ON] IN SINGAPORE")).toContain("music");
    });

    it("categorizes 'Tour in Singapore' as music", () => {
      expect(categorize("Daniel Caesar - Son of Spergy Tour in Singapore")).toContain("music");
    });

    it("categorizes sing-along as music", () => {
      expect(categorize("Happy Sing-Along 欢喜来唱歌 2026")).toContain("music");
    });

    it("categorizes 'Daft Funk Live' as music", () => {
      expect(categorize("LAMC Presents Daft Funk Live in Singapore")).toContain("music");
    });

    it("categorizes 'melodies' events as music", () => {
      expect(categorize("PASSIONARTS CACC - I.AM.LIVE - GOLDEN MELODIES 2026")).toContain("music");
    });

    it("categorizes 'Harmonies for Hope' as music", () => {
      expect(categorize("Harmonies for Hope")).toContain("music");
    });

    it("categorizes 'Tintinnabuli' choir concert as music", () => {
      expect(categorize("TPCC Presents: Tintinnabuli!")).toContain("music");
    });
  });

  // --- Issue 3: Non-sports events tagged "sports" (16 events) ---
  describe("sports — false positive prevention", () => {
    it("does NOT tag storytime as sports", () => {
      const cats = categorize("Storytime at Queenstown Library");
      expect(cats).not.toContain("sports");
    });

    // #348: the strip above ran before the family table, so an event whose
    // only family word was "storytime" fell to "others".
    it("tags a storytime-only title as family", () => {
      expect(categorize("Storytime at the Library", null, { isFree: false })).toEqual(["family"]);
    });

    it("tags storytime in the description as family", () => {
      expect(categorize("Weekend Session", "Join our storytime corner", { isFree: false })).toEqual(
        ["family"],
      );
    });

    it("does NOT tag book rangers club as sports", () => {
      const cats = categorize("BOOK RANGERS CLUB! / புத்தகப் படையினர்");
      expect(cats).not.toContain("sports");
    });

    it("does NOT tag tech talk as sports", () => {
      const cats = categorize(
        "[Tech Talk] First Responder: A system-aware AI agent for root cause analysis",
      );
      expect(cats).not.toContain("sports");
    });

    it("does NOT tag heritage stories as sports", () => {
      const cats = categorize("Heritage Stories At The Singapore Botanic Gardens");
      expect(cats).not.toContain("sports");
    });

    it("does NOT tag JB jalan jalan trip as sports", () => {
      const cats = categorize("Iskandar JB Jalan Jalan & Makan Makan");
      expect(cats).not.toContain("sports");
    });

    it("does NOT tag perfume workshop as sports", () => {
      const cats = categorize("Perfume Making Workshop By Scentopia");
      expect(cats).not.toContain("sports");
    });

    it("does NOT tag Once Upon a Care Journey as sports", () => {
      const cats = categorize("Once Upon a Care Journey: Healthcare Stories Brought to Life");
      expect(cats).not.toContain("sports");
    });
  });

  // --- Issue 4: Conference/summit/symposium should NOT be workshops ---
  describe("workshops — conference/summit false positives", () => {
    it("does NOT tag finance conference as workshops", () => {
      const cats = categorize("Finance Magnates Singapore");
      expect(cats).not.toContain("workshops");
    });

    it("does NOT tag REITs symposium as workshops", () => {
      const cats = categorize("REITs Symposium 2026");
      expect(cats).not.toContain("workshops");
    });

    it("does NOT tag tech conference as workshops", () => {
      const cats = categorize("Singapore Testing Conference");
      expect(cats).not.toContain("workshops");
    });

    it("does NOT tag VC summit as workshops", () => {
      const cats = categorize("Singapore 2027 Venture Capital World Summit");
      expect(cats).not.toContain("workshops");
    });

    it("does NOT tag religious conference as workshops", () => {
      const cats = categorize("ASIA PROPHETIC & REVIVAL CONFERENCE - SINGAPORE 2026");
      expect(cats).not.toContain("workshops");
    });
  });

  // #260: `\bclass\b` matched inside "world-class", so promotional praise in a
  // description filed rugby and concerts under Workshops.
  describe("workshops — '<word>-class' praise is not a class (#260)", () => {
    it("does NOT tag HSBC SVNS (stored as ['workshops'] on 2026-12-19) as workshops", () => {
      const cats = categorize(
        "Sport HSBC SVNS Singapore 2027",
        "Get ready for two days of world-class rugby action as HSBC SVNS Singapore returns to the National Stadium. (National Stadium)",
        { isFree: false, source: "sportshub" },
      );
      expect(cats).toContain("sports");
      expect(cats).not.toContain("workshops");
    });

    it.each([
      "A world class string quartet performs Mozart's best-loved works.",
      "A first-class line-up of string players performs Mozart.",
      "A top-class string quartet performs Mozart.",
      "A high-class evening of Mozart by candlelight.",
      "A high class evening of Mozart by candlelight.",
      // Separators other than one ASCII hyphen or one space, as scraped CMS text has them.
      "A world\u00a0class string quartet performs Mozart.", // no-break space
      "A world\u2011class string quartet performs Mozart.", // non-breaking hyphen
      "A world\u2013class string quartet performs Mozart.", // en dash
      "A world  class string quartet performs Mozart.", // two spaces
      "A world\nclass string quartet performs Mozart.", // line break
      "A first\u2011class line-up of string players performs Mozart.",
      "A first\u2013class line-up of string players performs Mozart.",
      "A top\u2011class string quartet performs Mozart.",
      "A high\u2013class evening of Mozart by candlelight.",
    ])("does NOT tag a concert billed %j as workshops", (description) => {
      const cats = categorize("Mozart by Candlelight", description, {
        isFree: false,
        source: "sistic",
      });
      expect(cats).not.toContain("workshops");
    });

    it.each([
      ["Pottery Workshop", "Learn from world-class ceramic artists."],
      ["Beginner Yoga", "A yoga class taught by world-class instructors."],
      ["Beginner Salsa", "Your first class is free."],
      // Spaced "top class" can be a class level, like spaced "first class"; only "top-class" is praise.
      ["Top Class Swimming", "Join our top class for advanced swimmers."],
    ])("still tags %j (%j) as workshops", (title, description) => {
      expect(categorize(title, description)).toContain("workshops");
    });
  });

  // --- Issue 5: Events missing "arts" category (11 events) ---
  describe("arts — missing category for exhibitions and art events", () => {
    it("categorizes Botero exhibition as arts (with description)", () => {
      expect(
        categorize("Botero: A Life in Fullness", "sculpture exhibition at Gardens by the Bay"),
      ).toContain("arts");
    });

    it("categorizes David Hockney exhibition as arts (with description)", () => {
      expect(categorize("David Hockney: Bigger & Closer", "immersive art exhibition")).toContain(
        "arts",
      );
    });

    it("categorizes PassionArt events as arts", () => {
      expect(categorize("SWRN PASSIONART 13 JUN 26")).toContain("arts");
    });

    it("categorizes Nagomi Arts as arts", () => {
      expect(categorize("Toa Payoh East Zone 7 RN Nagomi Arts")).toContain("arts");
    });

    it("categorizes Odissi dance festival as arts", () => {
      expect(categorize("Odissi Festival 2026")).toContain("arts");
    });

    it("categorizes stained glass as arts", () => {
      expect(categorize("Stained Glass Soldering")).toContain("arts");
    });

    it("categorizes Esplanade Tapestry Talk as arts", () => {
      expect(
        categorize("Esplanade Presents / Tapestry Talk: Introduction to Kurokawa Noh"),
      ).toContain("arts");
    });

    it("categorizes Myles show as arts", () => {
      expect(categorize("Myles – Soulmate in a Box", "A one-man show performance")).toContain(
        "arts",
      );
    });
  });

  // --- Issue 6: Other miscategorizations (15 events) ---
  describe("other miscategorizations from audit", () => {
    it("categorizes fitness club as sports", () => {
      expect(categorize("North West FitnessX Club - Limbang CSN")).toContain("sports");
    });

    it("categorizes running club as sports", () => {
      expect(categorize("Founders Running Club :: Singapore")).toContain("sports");
    });

    it("categorizes polo as sports", () => {
      expect(categorize("Cosmopolitan Polo 2026")).toContain("sports");
    });

    it("does NOT tag badminton as music", () => {
      const cats = categorize("KFF Singapore Badminton Open 2026");
      expect(cats).toContain("sports");
      expect(cats).not.toContain("music");
    });

    it("does NOT tag cardio dance fitness as arts", () => {
      const cats = categorize("BGRN - Cardio Dance Health & Fitness 25 April 2026");
      expect(cats).toContain("sports");
      expect(cats).not.toContain("arts");
    });

    // #468 — these joined the keyword to its neighbour, so no keyword matched.
    it.each([
      ["an @ without spaces", "Yoga@Bishan", null, "sports"],
      [
        "a no-break space entity",
        "Saturday Session",
        "Join our yoga&nbsp;class in the park",
        "sports",
      ],
      ["an apostrophe entity", "Story Hour", "The children&rsquo;s corner opens at ten", "family"],
      ["a dash entity", "Open House", "yoga&ndash;all levels", "sports"],
      ["an entity encoded twice", "Story Hour", "The children&amp;rsquo;s corner", "family"],
    ])("reads the word before %s", (_case, title, description, category) => {
      expect(categorize(title, description)).toContain(category);
    });

    it("reads the words on both sides of an &amp; without spaces", () => {
      expect(categorize("Open House", "art&amp;yoga for all")).toEqual(
        expect.arrayContaining(["arts", "sports"]),
      );
    });

    it("reads no category from an email address", () => {
      expect(categorize("Open House", "Write to yoga@example.com", { isFree: false })).toEqual([
        "others",
      ]);
    });

    it("reads no concert tour from a guided tour of a site in Singapore's history", () => {
      const text =
        "Join a guided tour of the factory, a key site in Singapore&rsquo;s WWII history.";
      expect(categorize("Former Ford Factory", text)).not.toContain("music");
      expect(categorize("Ado World Tour", "Ado's first tour, live in Singapore")).toContain(
        "music",
      );
    });

    it.each([
      "Meet the otters that live in Singapore&rsquo;s rivers",
      "Meet the otters that live in Singapore's rivers",
      "A guided tour in Singapore&rsquo;s oldest temple",
    ])("reads no music from: %s", (text) => {
      expect(categorize("Open House", text)).not.toContain("music");
    });

    it.each([
      "The tour stops in Singapore's National Stadium",
      "Catch them live in Singapore&rsquo;s Capitol Theatre",
      "The band plays live in Singapore",
    ])("still reads music from: %s", (text) => {
      expect(categorize("Ado", text)).toContain("music");
    });

    // #405 — a yoga class held in a dance studio is not a dance event.
    it("reads no category from a description that only names the venue", () => {
      expect(
        categorize("Yoga for Seniors", "📍 Dance Studio (Tampines CC)", { isFree: false }),
      ).toEqual(categorize("Yoga for Seniors", null, { isFree: false }));
      expect(categorize("Open House", "📍 Library — Dance showcase", { isFree: false })).toContain(
        "arts",
      );
    });

    // #853: onePA writes the place in front of its text too.
    it("reads no category from the place in front of a onePA text", () => {
      const text = "Come and meet your neighbours. (Bishan CC)";
      const paid = { source: "onepa", isFree: false };
      expect(categorize("Open House", `📍 Basketball Court (Bishan CC) — ${text}`, paid)).toEqual(
        categorize("Open House", text, paid),
      );
      expect(categorize("Open House", "📍 MPH — Dance showcase (Bishan CC)", paid)).toContain(
        "arts",
      );
    });

    it("categorizes K!DZ Pop Con as family", () => {
      expect(categorize("K!DZ Pop Con Asia 2026")).toContain("family");
    });

    it("does NOT tag singles night as music", () => {
      const cats = categorize("Multilingual Singles Night @ Harbour Place");
      expect(cats).not.toContain("music");
    });

    it("categorizes barista workshop as food not arts", () => {
      const cats = categorize("Barista Workshop");
      expect(cats).toContain("food");
      expect(cats).not.toContain("arts");
    });
  });

  // ============================================================
  // Audit round 4 fixes — 145 issues, 5 improvements
  // ============================================================

  // --- Fix 1: Description price detection prevents false "free" ---
  describe("free — description price detection", () => {
    it("does NOT tag as free when description mentions dollar price", () => {
      const cats = categorize("Board Games Night", "Entry fee: $10 per person", {
        source: "meetup",
      });
      expect(cats).not.toContain("free");
    });

    it("does NOT tag as free when description mentions SGD price", () => {
      const cats = categorize("Hiking Trip", "Cost: SGD 25 per pax", { source: "meetup" });
      expect(cats).not.toContain("free");
    });

    it("does NOT tag as free when description mentions 'from $XX'", () => {
      const cats = categorize("Volleyball Clinic", "Tickets from $30", { source: "meetup" });
      expect(cats).not.toContain("free");
    });

    it("still tags as free when description has no price and isFree is null", () => {
      const cats = categorize("Community Meetup", "Join us for a fun evening", {
        source: "meetup",
      });
      expect(cats).toContain("free");
    });

    it("still tags as free when description mentions $0", () => {
      const cats = categorize("Free Workshop", "Cost: $0", { source: "meetup" });
      expect(cats).toContain("free");
    });

    it("does NOT tag as free when description mentions price range", () => {
      const cats = categorize("Pickleball Social", "Fee: $15-$22 per session", {
        source: "meetup",
      });
      expect(cats).not.toContain("free");
    });

    // Owner, 2026-12-24 (#511). The words "free admission" are a keyword of their own.
    it.each([undefined, true, false])(
      "does NOT tag as free an event that names a donation, with isFree %s",
      (isFree) => {
        const description = "Free admission. Donation of $10 welcome.";
        expect(categorize("Choir Evening", description, { isFree })).toEqual(["music"]);
      },
    );

    // #813: in the list of free events stood a game night for $12, because of its drink.
    it.each<[string, string, { isFree: boolean; priceMin?: number; priceMax?: number }]>([
      [
        "a complimentary drink",
        "Entry: **$12/pax** Inclusive of a complimentary welcome drink",
        { isFree: false, priceMin: 12, priceMax: 12 },
      ],
      [
        "free entry for small children",
        "$8 per person. Free entry for those under 3 years old",
        { isFree: false, priceMin: 8, priceMax: 8 },
      ],
      [
        "free admission for citizens",
        "Free admission for Singapore Citizens",
        { isFree: false, priceMin: 0, priceMax: 4 },
      ],
      [
        "a zone with free entry beside a run that is not free",
        "This is a paid event, while the outdoor zone is free entry",
        { isFree: false },
      ],
    ])("does NOT tag a paid event as free for %s", (_, description, price) => {
      expect(categorize("Choir Evening", description, price)).toEqual(["music"]);
    });

    it("does NOT tag a paid event as free by a learned keyword", () => {
      const learnedRules = ["free", "arts"].map((category) => ({
        keyword: "open house",
        category,
        source: null,
        match_scope: "title" as const,
        priority: 1,
      }));
      const paid = { isFree: false, priceMin: 18, priceMax: 18, learnedRules };
      expect(categorize("Studio Open House", null, paid)).toEqual(["arts"]);
      expect(categorize("Studio Open House", null, { isFree: true, learnedRules })).toEqual([
        "free",
        "arts",
      ]);
    });

    it("still tags as free by its text when nothing is known of the price", () => {
      expect(categorize("Choir Evening", "Free admission. $5 parking.")).toEqual(["music", "free"]);
    });

    it("still tags as free when the donation has no amount", () => {
      const description = "Free admission. Donations are welcome.";
      expect(categorize("Choir Evening", description, { isFree: true })).toEqual(["music", "free"]);
    });
  });

  // --- Fix 2: Source-aware gbtb/natgallery → arts ---
  describe("source-aware — gbtb/natgallery default to arts", () => {
    it("tags gbtb event as arts even without arts keywords", () => {
      const cats = categorize("Botero: A Life in Fullness", null, {
        isFree: false,
        source: "gbtb",
      });
      expect(cats).toContain("arts");
    });

    it("tags gbtb event as arts for Blue Beauties", () => {
      const cats = categorize("Blue Beauties", null, { isFree: false, source: "gbtb" });
      expect(cats).toContain("arts");
    });

    it("tags natgallery event as arts even without keywords", () => {
      const cats = categorize("Temple by Tuan Andrew Nguyen", null, {
        isFree: false,
        source: "natgallery",
      });
      expect(cats).toContain("arts");
    });

    it("does not double-add arts if already matched by keyword", () => {
      const cats = categorize("Photography Exhibition", null, { isFree: false, source: "gbtb" });
      expect(cats).toContain("arts");
      expect(cats.filter((c: string) => c === "arts").length).toBe(1);
    });
  });

  // --- Fix 3: Source-aware sistic/sportshub + tour/live → music ---
  describe("source-aware — sistic/sportshub music hinting", () => {
    it("tags sistic arts-only event with 'tour' as music", () => {
      const cats = categorize('Simple Plan "The Bigger Than You Think!" Tour', null, {
        isFree: false,
        source: "sportshub",
      });
      expect(cats).toContain("music");
    });

    it("tags sistic event with 'Live in Singapore' in title as music", () => {
      const cats = categorize("Mitski Live in Singapore", null, {
        isFree: false,
        source: "sistic",
      });
      expect(cats).toContain("music");
    });

    it("does NOT add music to sistic event without tour/live in title", () => {
      const cats = categorize("WALI x UNGU : Satu Cinta, Seribu Doa", null, {
        isFree: false,
        source: "sistic",
      });
      // No "tour" or "live" in title — source hinting doesn't apply
      expect(cats).not.toContain("music");
    });

    it("does NOT add music to sistic theatre shows", () => {
      const cats = categorize("The Phantom of the Opera", "A stunning theatre production", {
        isFree: false,
        source: "sistic",
      });
      // Theatre shows should keep arts, not get music added
      expect(cats).toContain("arts");
      expect(cats).not.toContain("music");
    });
  });

  // --- #63: big-name tours whose titles carry no music wording at all ---
  //
  // The `tour|live` hint above reads the title's WORDING, but a stadium tour can
  // be named "<artist> <region> <year>" and match nothing: "Maroon 5 Asia 2027"
  // has no tour/live/concert/band keyword, so it landed in `others` and fell out
  // of /events/[date]/music entirely.
  //
  // The venue is the signal the wording can't hide: thekallang's `venue` field
  // (`cardToEvent` appends it to `description`) is CMS-authoritative
  // and only ever names its own arenas. A ticketed sportshub event at the National
  // Stadium or Singapore Indoor Stadium is a show — owner's call (2026-09-02) that
  // "Music & Nightlife" covers shows generally, comedy and theatre included.
  describe("source-aware — sportshub arena shows without music wording (#63)", () => {
    // The real Maroon 5 blurb happens to contain "band" and "tour", so it would
    // pass on the existing keyword table alone and prove nothing about the venue
    // rule. Strip both words to isolate the behaviour under test: title and
    // description carry NO music wording, only the arena.
    it("tags a stadium show whose title and description have no music wording", () => {
      const cats = categorize(
        "Entertainment Maroon 5 Asia 2027",
        "Three-time GRAMMY Award-winning multi-platinum group unveils the latest dates of their highly anticipated international run. (National Stadium)",
        { isFree: false, source: "sportshub" },
      );
      expect(cats).toContain("music");
    });

    // The genuine card as scraped — belt-and-braces, should stay music either way.
    it("tags the real Maroon 5 card as music", () => {
      const cats = categorize(
        "Entertainment Maroon 5 Asia 2027",
        "Three-time GRAMMY Award-winning multi-platinum band Maroon 5 unveils the latest dates of their highly anticipated international tour. (National Stadium)",
        { isFree: false, source: "sportshub" },
      );
      expect(cats).toContain("music");
    });

    it("tags an Indoor Stadium show as music", () => {
      const cats = categorize(
        "Entertainment Some Artist 2027",
        "An evening with the artist. (Singapore Indoor Stadium)",
        { isFree: false, source: "sportshub" },
      );
      expect(cats).toContain("music");
    });

    // Guard: the arena rule must not swallow the non-show events sharing the venue.
    it("does NOT tag a sports event at the National Stadium as music", () => {
      const cats = categorize(
        "Sport Singapore Tennis Open 2026",
        "The ATP tour returns. (National Stadium)",
        { isFree: false, source: "sportshub" },
      );
      expect(cats).toContain("sports");
      expect(cats).not.toContain("music");
    });

    it("does NOT tag a mall/community event as music", () => {
      const cats = categorize(
        "Lifestyle Fan Swap Zone at Kallang Wave Mall",
        "Trade merch with other fans. (Kallang Wave Mall)",
        { isFree: false, source: "sportshub" },
      );
      expect(cats).not.toContain("music");
    });

    // Guard: the venue must come from a sportshub row, not any source that
    // happens to mention a stadium in prose.
    it("does NOT apply the arena rule to other sources", () => {
      const cats = categorize("Some Unknown Event", "Held at the National Stadium", {
        isFree: false,
        source: "eventbrite",
      });
      expect(cats).not.toContain("music");
    });
  });

  // --- Fix 4: Meditation → workshops instead of sports ---
  describe("meditation — should be workshops not sports", () => {
    it("categorizes meditation as workshops", () => {
      const cats = categorize("Free Lunchtime Meditation: Simply Meditate");
      expect(cats).toContain("workshops");
    });

    it("does NOT tag meditation as sports", () => {
      const cats = categorize("Free Online Guided Meditation- Beginners and Above");
      expect(cats).not.toContain("sports");
    });

    it("categorizes Let's Meditate as workshops", () => {
      const cats = categorize("Let's Meditate Singapore: Free On-line Guided");
      expect(cats).toContain("workshops");
    });
  });

  // --- Fix 5: walk/run in description should NOT trigger sports ---
  describe("walk/run — title-only matching for generic sports words", () => {
    it("does NOT tag tech talk as sports when 'walk' is in description", () => {
      const cats = categorize("[Tech Talk] First Responder", "he will walk through a live demo");
      expect(cats).not.toContain("sports");
    });

    it("does NOT tag storytime as sports when 'walk' is in description", () => {
      const cats = categorize(
        "Storytime at Yishun Library",
        "This is a walk-in programme for children",
      );
      expect(cats).not.toContain("sports");
    });

    it("does NOT tag book rangers as sports when 'run' is in description", () => {
      const cats = categorize(
        "BOOK RANGERS CLUB!",
        "will commence in Feb 2026 and will run for 6 months",
      );
      expect(cats).not.toContain("sports");
    });

    it("does NOT tag Mentor Walks as sports when 'walk' is in description", () => {
      const cats = categorize(
        "Mentor Walks Singapore: Get guidance",
        "An hour walk and talk mentoring session",
      );
      expect(cats).not.toContain("sports");
    });

    it("still matches walking tour by title", () => {
      expect(categorize("Singapore Walking Tour")).toContain("sports");
    });
  });

  // #407: only the singular "sport" was a keyword, and rugby and other sports
  // were missing.
  describe("sports — the plural and the missing sports (#407)", () => {
    const SVNS =
      "Experience world-class rugby sevens at HSBC SVNS Singapore 2027, the only Southeast Asian stop on the HSBC SVNS Series, featuring two days of thrilling matches, entertainment and family-friendly festivities.";

    it("tags the HSBC SVNS rugby sevens, known only by its description, as sports", () => {
      const cats = categorize("HSBC SVNS Singapore 2027", SVNS, {
        isFree: false,
        source: "visitsg",
      });
      expect(cats).toEqual(["sports", "family"]);
    });

    it.each([
      "Sports Day at Bishan Park",
      "Kids Sports Carnival",
      "Rugby Clinic for Beginners",
      // visitsg's "Sports" pill, as upsertEvents puts it before the title.
      "Sports Mizuho Blue Challenge",
      "(Kidz Club) Aikido - N2 to P6",
      "Fun Games & Archery for Children",
      "Bouldering with Friends",
      "Roller Skating Workshop 2026",
      "Outpost Climbing @ Crawford 2026",
      "Colugo Trekking at Rifle Range",
    ])("tags %j as sports", (title) => {
      expect(categorize(title, null, { isFree: false, source: "onepa" })).toContain("sports");
    });

    // In a description the plural names what to wear or where to go, and
    // climbing and trekking are often prose.
    it.each([
      "Please come in comfortable sports attire and covered sports shoes.",
      "Meet at the lobby of Delta Sports Hall.",
      "Ride in a luxury sports car, then enjoy the morning.",
      "She will share trekking routes in southern Vietnam.",
      "From climbing Mount Everest to pioneering medicine.",
    ])("does NOT tag an event as sports for the description %j", (description) => {
      expect(
        categorize("Neighbours Get-Together", description, { isFree: false, source: "onepa" }),
      ).toEqual(["others"]);
    });

    it.each([
      "Blood Donation Drive at Bukit Canberra Sports Hall",
      "Weekend Outreach @ Jurong West Sports Centre",
      "Quiz Night at the Sports Bar",
    ])("does NOT tag %j as sports for its venue", (title) => {
      expect(categorize(title, null, { isFree: false, source: "onepa" })).not.toContain("sports");
    });
  });

  // Issue #5 — DB-aware categorization (sticky learning).
  // categorizeEvent takes optional learnedRules. When at least
  // one DB rule matches, the hardcoded keyword block is BYPASSED; only
  // DB-matched categories survive (plus the free/others finalization).
  // This is what lets runCategoryFix's DeepSeek corrections "stick" —
  // upsertEvents will reproduce the corrected category on every recompute.
  describe("DB-aware (issue #5)", () => {
    it("skips hardcoded patterns when at least one DB rule fires (overrides bad hardcoded)", () => {
      // "Curator Tour: Modernism" + source=sistic — sistic is in
      // MUSIC_SOURCES, so the hardcoded source-aware rule pushes "music"
      // even though it's an art-museum curator tour. The DB rule
      // "curator tour → arts" should suppress hardcoded entirely so the
      // "music" tag does NOT appear.
      const without = categorize("Curator Tour: Modernism", null, {
        isFree: false,
        source: "sistic",
        priceMin: 15,
        priceMax: 15,
      });
      expect(without).toContain("music"); // sanity: hardcoded miscategorizes

      const learnedRules = [
        {
          keyword: "curator tour",
          category: "arts",
          source: null,
          match_scope: "both" as const,
          priority: 10,
        },
      ];
      const cats = categorize("Curator Tour: Modernism", null, {
        isFree: false,
        source: "sistic",
        priceMin: 15,
        priceMax: 15,
        learnedRules,
      });
      expect(cats).toContain("arts");
      expect(cats).not.toContain("music");
    });

    it("DB rule promotes 'others' to a meaningful category", () => {
      // "Elevator Speech Networking" hardcoded → ["others"]. DB rule
      // "elevator speech → workshops" makes the answer "workshops".
      // (Fixture renamed 2026-08-17: the old "Tech Speech Networking" now
      // matches the new `tech` category, which is irrelevant to what this
      // test is about — DB-rule promotion of an otherwise-"others" event.)
      const without = categorize("Elevator Speech Networking", "Casual networking", {
        isFree: false,
        priceMin: 0,
        priceMax: 0,
      });
      expect(without).toEqual(["others"]); // sanity

      const learnedRules = [
        {
          keyword: "elevator speech",
          category: "workshops",
          source: null,
          match_scope: "both" as const,
          priority: 5,
        },
      ];
      const cats = categorize("Elevator Speech Networking", "Casual networking", {
        isFree: false,
        priceMin: 0,
        priceMax: 0,
        learnedRules,
      });
      expect(cats).toContain("workshops");
      expect(cats).not.toContain("others");
    });

    it("falls back to hardcoded when DB has no matching rule", () => {
      const learnedRules = [
        {
          keyword: "wine tasting",
          category: "food",
          source: null,
          match_scope: "both" as const,
          priority: 5,
        },
      ];
      // "Yoga in the Park" — DB has no matching rule, hardcoded fires.
      const cats = categorize("Yoga in the Park", null, { isFree: true, learnedRules });
      expect(cats).toContain("sports");
    });

    it("respects source filter — rule scoped to natgallery does not fire for sistic", () => {
      const learnedRules = [
        {
          keyword: "curator tour",
          category: "arts",
          source: "natgallery",
          match_scope: "both" as const,
          priority: 5,
        },
      ];
      // Same title + sistic source — rule should NOT fire (source mismatch).
      // Hardcoded therefore wins and pushes "music".
      const cats = categorize("Curator Tour: Modernism", null, {
        isFree: false,
        source: "sistic",
        priceMin: 15,
        priceMax: 15,
        learnedRules,
      });
      expect(cats).toContain("music"); // hardcoded fired (DB rule didn't apply)
    });

    it("respects match_scope=title — keyword in description only does not fire", () => {
      const learnedRules = [
        {
          keyword: "fundraiser",
          category: "others",
          source: null,
          match_scope: "title" as const,
          priority: 5,
        },
      ];
      // "Curator Tour" title + "fundraiser" only in description.
      // match_scope=title → no DB hit → hardcoded fires → music
      const cats = categorize(
        "Curator Tour: Modernism",
        "A charity fundraiser supporting local arts",
        { isFree: false, source: "sistic", priceMin: 15, priceMax: 15, learnedRules },
      );
      expect(cats).toContain("music"); // hardcoded path
    });

    it("union of multiple DB rules for the same event", () => {
      // Hardcoded for "Kids Cooking Class" already gives ["food", "family",
      // "workshops", "free"] so this test verifies that DB rules do not
      // *narrow* the result when DB-matched categories are a subset.
      // Specifically, when DB rules add "food" and "family" via different
      // keywords, both should be in the result — not just one.
      const learnedRules = [
        {
          keyword: "kids cooking",
          category: "food",
          source: null,
          match_scope: "both" as const,
          priority: 5,
        },
        {
          keyword: "kids cooking",
          category: "family",
          source: null,
          match_scope: "both" as const,
          priority: 5,
        },
      ];
      const cats = categorize("Kids Cooking Class", null, {
        isFree: false,
        priceMin: 20,
        priceMax: 20,
        learnedRules,
      });
      expect(cats).toContain("food");
      expect(cats).toContain("family");
      // "workshops" comes from hardcoded — should be SUPPRESSED because
      // DB rules fired (skip-hardcoded semantics)
      expect(cats).not.toContain("workshops");
    });
  });
});

describe("isSuspiciousCategory (PR 5)", () => {
  it("returns true when 'others' is the only non-free category", () => {
    expect(isSuspiciousCategory(["others"], "meetup")).toBe(true);
    expect(isSuspiciousCategory(["others", "free"], "meetup")).toBe(true);
  });

  it("returns true for sistic/sportshub with only 'arts'", () => {
    expect(isSuspiciousCategory(["arts"], "sistic")).toBe(true);
    expect(isSuspiciousCategory(["arts", "free"], "sportshub")).toBe(true);
  });

  it("returns false for healthy multi-category events", () => {
    expect(isSuspiciousCategory(["music", "arts"], "sistic")).toBe(false);
    expect(isSuspiciousCategory(["family", "workshops"], "nparks")).toBe(false);
    expect(isSuspiciousCategory(["arts", "workshops"], "sistic")).toBe(false);
    expect(isSuspiciousCategory(["others", "family"], "meetup")).toBe(false);
  });

  it("returns false for non-sistic/sportshub sources with only 'arts'", () => {
    // 'arts' alone is the legitimate categorization for esplanade /
    // natgallery / nlb art programmes — not suspicious there.
    expect(isSuspiciousCategory(["arts"], "esplanade")).toBe(false);
    expect(isSuspiciousCategory(["arts"], "natgallery")).toBe(false);
    expect(isSuspiciousCategory(["arts"], "nlb")).toBe(false);
  });

  it("returns false for empty / free-only category arrays", () => {
    expect(isSuspiciousCategory([], "sistic")).toBe(false);
    expect(isSuspiciousCategory(["free"], "sistic")).toBe(false);
  });
});
