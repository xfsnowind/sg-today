import { describe, it, expect } from "vitest";
import { categorizeEvent, isSuspiciousCategory } from "../../src/lib/category/categorize.js";

describe("categorizeEvent", () => {
  // Music
  it("categorizes concerts as music", () => {
    expect(categorizeEvent("Jazz Concert at Esplanade")).toContain("music");
  });

  it("categorizes 'world tour' as music", () => {
    expect(categorizeEvent("2026 i-dle WORLD TOUR [Syncopation]")).toContain("music");
  });

  it("categorizes orchestra as music", () => {
    expect(categorizeEvent("SSO Orchestra Gala Concert")).toContain("music");
  });

  // Food
  it("categorizes hawker events as food", () => {
    expect(categorizeEvent("Hawker Food Festival")).toContain("food");
  });

  it("categorizes food tours as food", () => {
    expect(categorizeEvent("Singapore Street Food Tour")).toContain("food");
  });

  it("categorizes cooking events as food", () => {
    expect(categorizeEvent("Thai Cooking Class")).toContain("food");
  });

  it("categorizes popiah as food", () => {
    expect(categorizeEvent("Popiah Making Workshop")).toContain("food");
  });

  // Sports
  it("categorizes yoga as sports", () => {
    expect(categorizeEvent("Morning Yoga Session")).toContain("sports");
  });

  it("categorizes HIIT as sports", () => {
    expect(categorizeEvent("Quick HIIT Workout")).toContain("sports");
  });

  it("categorizes meditation as workshops", () => {
    expect(categorizeEvent("Free Guided Meditation")).toContain("workshops");
  });

  it("categorizes fishing as sports", () => {
    expect(categorizeEvent("Catch & Cook Fishing Trip")).toContain("sports");
  });

  // Family
  it("categorizes kids events as family", () => {
    expect(categorizeEvent("Storytelling for Kids")).toContain("family");
  });

  it("categorizes Baby Shark as family", () => {
    expect(categorizeEvent("Pinkfong & Baby Shark Splash")).toContain("family");
  });

  it("categorizes Pokemon as family", () => {
    expect(categorizeEvent("Pokemon Day Adventure")).toContain("family");
  });

  // Workshops
  it("categorizes workshops", () => {
    expect(categorizeEvent("Pottery Workshop for Beginners")).toContain("workshops");
  });

  it("categorizes calligraphy as workshops", () => {
    expect(categorizeEvent("Chinese Calligraphy Session")).toContain("workshops");
  });

  it("categorizes batik as workshops", () => {
    expect(categorizeEvent("Batik Painting Experience")).toContain("workshops");
  });

  it("categorizes sketching as workshops", () => {
    expect(categorizeEvent("Urban Sketching Class")).toContain("workshops");
  });

  // Arts
  it("categorizes exhibitions as arts", () => {
    expect(categorizeEvent("Photography Exhibition")).toContain("arts");
  });

  it("categorizes museum as arts", () => {
    expect(categorizeEvent("Museum Night Tour")).toContain("arts");
  });

  // New keywords — music
  it("categorizes comedy shows as arts", () => {
    expect(categorizeEvent("Eddie Izzard Stand Up Comedy Tour")).toContain("arts");
  });

  it("categorizes musicals as music", () => {
    expect(categorizeEvent("Legally Blonde — The Musical")).toContain("music");
  });

  it("categorizes live at venues as music", () => {
    expect(categorizeEvent("Live at Cool Cats Jazz Club")).toContain("music");
  });

  it("categorizes Asia Tour as music", () => {
    expect(categorizeEvent("AVENGED SEVENFOLD ASIA TOUR 2026")).toContain("music");
  });

  // New keywords — arts
  it("categorizes Chinese book readings (导读) as arts", () => {
    expect(categorizeEvent("馆员导读：新加坡文学")).toContain("arts");
  });

  it("categorizes heritage tours as arts", () => {
    expect(categorizeEvent("Peranakan Heritage Walking Tour")).toContain("arts");
  });

  it("categorizes book clubs as arts", () => {
    expect(categorizeEvent("Monthly Book Club Meeting")).toContain("arts");
  });

  // New keywords — sports
  it("categorizes tai chi as sports", () => {
    expect(categorizeEvent("Tai Chi For Healthy Longevity")).toContain("sports");
  });

  it("categorizes pickleball as sports", () => {
    expect(categorizeEvent("Weekend Pickleball Social")).toContain("sports");
  });

  it("categorizes volleyball as sports", () => {
    expect(categorizeEvent("Beach Volleyball Clinic")).toContain("sports");
  });

  it("categorizes esports as sports", () => {
    expect(categorizeEvent("PGL Major Copenhagen Esports")).toContain("sports");
  });

  // New keywords — workshops
  it("does NOT tag conferences/summits as workshops", () => {
    const cats = categorizeEvent("Tech Summit Singapore 2026");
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
    expect(categorizeEvent("Sewing and Upcycling Craft Session")).toContain("workshops");
  });

  // New keywords — food
  it("categorizes pub crawl as food", () => {
    expect(categorizeEvent("Friday Night Pub Crawl")).toContain("food");
  });

  // New keywords — family (Chinese)
  it("categorizes Chinese children events as family", () => {
    expect(categorizeEvent("小朋友绘本故事会")).toContain("family");
  });

  it("categorizes pokémon with accent as family", () => {
    expect(categorizeEvent("Pokémon Day Adventure")).toContain("family");
  });

  // New: Fantastical Tales → family
  it("categorizes Fantastical Tales as family", () => {
    expect(categorizeEvent("Fantastical Tales | Bukit Panjang Library")).toContain("family");
  });

  // New: MakeIT → workshops
  it("categorizes MakeIT sessions as workshops", () => {
    expect(categorizeEvent("3D Starter Session @ Punggol Library | MakeIT")).toContain("workshops");
  });

  it("categorizes Get Crafty as workshops", () => {
    expect(categorizeEvent("Get Crafty! @ Woodlands Library")).toContain("workshops");
  });

  // New: Board games should NOT be food
  it("does NOT tag board game meetups as food", () => {
    const cats = categorizeEvent(
      "Weekend Card & Board Games Session",
      "Enjoy food and drinks while playing",
    );
    expect(cats).not.toContain("food");
  });

  // New: Mentor Walks should NOT be sports
  it("does NOT tag Mentor Walks as sports", () => {
    const cats = categorizeEvent("Mentor Walks Singapore: Get guidance and grow your network");
    expect(cats).not.toContain("sports");
  });

  // New: Chinese comedy → arts
  it("categorizes Chinese stand-up comedy as arts", () => {
    expect(categorizeEvent("鸭绒脱口秀")).toContain("arts");
  });

  // Multiple categories
  it("assigns multiple categories when applicable", () => {
    const cats = categorizeEvent("Kids Dance Workshop");
    expect(cats).toContain("family");
    expect(cats).toContain("workshops");
  });

  // Free detection
  it("adds free category when isFree is true", () => {
    const cats = categorizeEvent("Community Event", null, true);
    expect(cats).toContain("free");
  });

  it("does not add free when isFree is false and has price", () => {
    const cats = categorizeEvent("Community Event", null, false, undefined, 10, 20);
    expect(cats).not.toContain("free");
  });

  it("does NOT add free when isFree is explicitly false (even without prices)", () => {
    const cats = categorizeEvent("Community Event", null, false);
    expect(cats).not.toContain("free");
  });

  it("adds free when isFree is undefined and no price info", () => {
    const cats = categorizeEvent("Community Event");
    expect(cats).toContain("free");
  });

  // No keyword match defaults to "others"
  it("defaults to 'others' for sportshub source with no keywords", () => {
    const cats = categorizeEvent("Some Unknown Event", null, false, "sportshub");
    expect(cats).toContain("others");
  });

  it("defaults to 'others' for onepa source with no keywords", () => {
    const cats = categorizeEvent("Community Activity", null, false, "onepa");
    expect(cats).toContain("others");
  });

  it("defaults to 'others' for meetup source with no keywords", () => {
    const cats = categorizeEvent("Monthly Gathering", null, false, "meetup");
    expect(cats).toContain("others");
  });

  it("defaults to 'others' for unknown source", () => {
    const cats = categorizeEvent("Something Happening");
    expect(cats).toContain("others");
  });

  // False positive edge cases
  it("does NOT match 'stretch band' as music", () => {
    const cats = categorizeEvent("BGRN Health & Fitness Stretch Band");
    expect(cats).not.toContain("music");
  });

  it("does NOT match 'resistance band' as music", () => {
    const cats = categorizeEvent(
      "Resistance Band Workout",
      "Build strength with resistance band exercises",
    );
    expect(cats).not.toContain("music");
  });

  // Description-based categorization
  it("uses description for categorization", () => {
    expect(categorizeEvent("Evening Event", "live jazz performance")).toContain("music");
  });

  // Word boundary - no false positives
  it("defaults to others for unrecognized text (not a false positive)", () => {
    // "Start Your Day Right" has no keyword matches, falls back to default "others"
    // This is expected behavior — \b prevents "art" matching inside "Start"
    const cats = categorizeEvent("Start Your Day Right");
    expect(cats).toContain("others");
    expect(cats).toContain("free"); // no price info = free
  });

  it("does NOT match 'walk-in programme' as sports", () => {
    const cats = categorizeEvent("Fantastical Tales", "This is a walk-in programme.");
    expect(cats).not.toContain("sports");
  });

  it("does NOT match 'first run' as sports", () => {
    const cats = categorizeEvent("Tapestry of Sacred Music", "since its first run in 2008");
    expect(cats).not.toContain("sports");
  });

  it("still matches actual walking/running events", () => {
    expect(categorizeEvent("Nature Walking Tour")).toContain("sports");
    expect(categorizeEvent("Fun Run Marathon 2026")).toContain("sports");
    expect(categorizeEvent("Morning Walk at Botanic Gardens")).toContain("sports");
  });

  // ============================================================
  // Audit round 3 fixes (2026-04-25) — 108 issues, 5 root causes
  // ============================================================

  // --- Issue 1: Paid events incorrectly tagged "free" (21 events) ---
  describe("free category — paid event false positives", () => {
    it("does NOT tag as free when is_free=false and prices exist", () => {
      const cats = categorizeEvent("Isles in Aria", null, false, "sistic", 50, null);
      expect(cats).not.toContain("free");
    });

    it("does NOT tag as free when is_free=false even with null prices", () => {
      // Already covered above, but re-confirm for clarity
      const cats = categorizeEvent("Function Room Rental Singapore", null, false, "eventbrite");
      expect(cats).not.toContain("free");
    });

    it("does NOT tag [Paid Event] as free", () => {
      const cats = categorizeEvent(
        "[Paid Event] GopherCon Singapore 2026",
        null,
        false,
        "meetup",
        25,
        25,
      );
      expect(cats).not.toContain("free");
    });
  });

  // --- Issue 2: Music events missing "music" category (23 events) ---
  describe("music — concert/tour pattern recognition", () => {
    it("categorizes 'Live in Singapore' as music", () => {
      expect(categorizeEvent("Shaggy Live in Singapore")).toContain("music");
    });

    it("categorizes 'Live in Singapore' with prefix as music", () => {
      expect(categorizeEvent("Thee Sacred Souls Live in Singapore")).toContain("music");
    });

    it("categorizes K-pop tour as music", () => {
      expect(categorizeEvent("2025-26 TREASURE TOUR [PULSE ON] IN SINGAPORE")).toContain("music");
    });

    it("categorizes 'Tour in Singapore' as music", () => {
      expect(categorizeEvent("Daniel Caesar - Son of Spergy Tour in Singapore")).toContain("music");
    });

    it("categorizes sing-along as music", () => {
      expect(categorizeEvent("Happy Sing-Along 欢喜来唱歌 2026")).toContain("music");
    });

    it("categorizes 'Daft Funk Live' as music", () => {
      expect(categorizeEvent("LAMC Presents Daft Funk Live in Singapore")).toContain("music");
    });

    it("categorizes 'melodies' events as music", () => {
      expect(categorizeEvent("PASSIONARTS CACC - I.AM.LIVE - GOLDEN MELODIES 2026")).toContain(
        "music",
      );
    });

    it("categorizes 'Harmonies for Hope' as music", () => {
      expect(categorizeEvent("Harmonies for Hope")).toContain("music");
    });

    it("categorizes 'Tintinnabuli' choir concert as music", () => {
      expect(categorizeEvent("TPCC Presents: Tintinnabuli!")).toContain("music");
    });
  });

  // --- Issue 3: Non-sports events tagged "sports" (16 events) ---
  describe("sports — false positive prevention", () => {
    it("does NOT tag storytime as sports", () => {
      const cats = categorizeEvent("Storytime at Queenstown Library");
      expect(cats).not.toContain("sports");
    });

    // #348: the strip above ran before the family table, so an event whose
    // only family word was "storytime" fell to "others".
    it("tags a storytime-only title as family", () => {
      expect(categorizeEvent("Storytime at the Library", null, false)).toEqual(["family"]);
    });

    it("tags storytime in the description as family", () => {
      expect(categorizeEvent("Weekend Session", "Join our storytime corner", false)).toEqual([
        "family",
      ]);
    });

    it("does NOT tag book rangers club as sports", () => {
      const cats = categorizeEvent("BOOK RANGERS CLUB! / புத்தகப் படையினர்");
      expect(cats).not.toContain("sports");
    });

    it("does NOT tag tech talk as sports", () => {
      const cats = categorizeEvent(
        "[Tech Talk] First Responder: A system-aware AI agent for root cause analysis",
      );
      expect(cats).not.toContain("sports");
    });

    it("does NOT tag heritage stories as sports", () => {
      const cats = categorizeEvent("Heritage Stories At The Singapore Botanic Gardens");
      expect(cats).not.toContain("sports");
    });

    it("does NOT tag JB jalan jalan trip as sports", () => {
      const cats = categorizeEvent("Iskandar JB Jalan Jalan & Makan Makan");
      expect(cats).not.toContain("sports");
    });

    it("does NOT tag perfume workshop as sports", () => {
      const cats = categorizeEvent("Perfume Making Workshop By Scentopia");
      expect(cats).not.toContain("sports");
    });

    it("does NOT tag Once Upon a Care Journey as sports", () => {
      const cats = categorizeEvent("Once Upon a Care Journey: Healthcare Stories Brought to Life");
      expect(cats).not.toContain("sports");
    });
  });

  // --- Issue 4: Conference/summit/symposium should NOT be workshops ---
  describe("workshops — conference/summit false positives", () => {
    it("does NOT tag finance conference as workshops", () => {
      const cats = categorizeEvent("Finance Magnates Singapore");
      expect(cats).not.toContain("workshops");
    });

    it("does NOT tag REITs symposium as workshops", () => {
      const cats = categorizeEvent("REITs Symposium 2026");
      expect(cats).not.toContain("workshops");
    });

    it("does NOT tag tech conference as workshops", () => {
      const cats = categorizeEvent("Singapore Testing Conference");
      expect(cats).not.toContain("workshops");
    });

    it("does NOT tag VC summit as workshops", () => {
      const cats = categorizeEvent("Singapore 2027 Venture Capital World Summit");
      expect(cats).not.toContain("workshops");
    });

    it("does NOT tag religious conference as workshops", () => {
      const cats = categorizeEvent("ASIA PROPHETIC & REVIVAL CONFERENCE - SINGAPORE 2026");
      expect(cats).not.toContain("workshops");
    });
  });

  // #260: `\bclass\b` matched inside "world-class", so promotional praise in a
  // description filed rugby and concerts under Workshops.
  describe("workshops — '<word>-class' praise is not a class (#260)", () => {
    it("does NOT tag HSBC SVNS (stored as ['workshops'] on 2026-12-19) as workshops", () => {
      const cats = categorizeEvent(
        "Sport HSBC SVNS Singapore 2027",
        "Get ready for two days of world-class rugby action as HSBC SVNS Singapore returns to the National Stadium. (National Stadium)",
        false,
        "sportshub",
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
      const cats = categorizeEvent("Mozart by Candlelight", description, false, "sistic");
      expect(cats).not.toContain("workshops");
    });

    it.each([
      ["Pottery Workshop", "Learn from world-class ceramic artists."],
      ["Beginner Yoga", "A yoga class taught by world-class instructors."],
      ["Beginner Salsa", "Your first class is free."],
      // Spaced "top class" can be a class level, like spaced "first class"; only "top-class" is praise.
      ["Top Class Swimming", "Join our top class for advanced swimmers."],
    ])("still tags %j (%j) as workshops", (title, description) => {
      expect(categorizeEvent(title, description)).toContain("workshops");
    });
  });

  // --- Issue 5: Events missing "arts" category (11 events) ---
  describe("arts — missing category for exhibitions and art events", () => {
    it("categorizes Botero exhibition as arts (with description)", () => {
      expect(
        categorizeEvent("Botero: A Life in Fullness", "sculpture exhibition at Gardens by the Bay"),
      ).toContain("arts");
    });

    it("categorizes David Hockney exhibition as arts (with description)", () => {
      expect(
        categorizeEvent("David Hockney: Bigger & Closer", "immersive art exhibition"),
      ).toContain("arts");
    });

    it("categorizes PassionArt events as arts", () => {
      expect(categorizeEvent("SWRN PASSIONART 13 JUN 26")).toContain("arts");
    });

    it("categorizes Nagomi Arts as arts", () => {
      expect(categorizeEvent("Toa Payoh East Zone 7 RN Nagomi Arts")).toContain("arts");
    });

    it("categorizes Odissi dance festival as arts", () => {
      expect(categorizeEvent("Odissi Festival 2026")).toContain("arts");
    });

    it("categorizes stained glass as arts", () => {
      expect(categorizeEvent("Stained Glass Soldering")).toContain("arts");
    });

    it("categorizes Esplanade Tapestry Talk as arts", () => {
      expect(
        categorizeEvent("Esplanade Presents / Tapestry Talk: Introduction to Kurokawa Noh"),
      ).toContain("arts");
    });

    it("categorizes Myles show as arts", () => {
      expect(categorizeEvent("Myles – Soulmate in a Box", "A one-man show performance")).toContain(
        "arts",
      );
    });
  });

  // --- Issue 6: Other miscategorizations (15 events) ---
  describe("other miscategorizations from audit", () => {
    it("categorizes fitness club as sports", () => {
      expect(categorizeEvent("North West FitnessX Club - Limbang CSN")).toContain("sports");
    });

    it("categorizes running club as sports", () => {
      expect(categorizeEvent("Founders Running Club :: Singapore")).toContain("sports");
    });

    it("categorizes polo as sports", () => {
      expect(categorizeEvent("Cosmopolitan Polo 2026")).toContain("sports");
    });

    it("does NOT tag badminton as music", () => {
      const cats = categorizeEvent("KFF Singapore Badminton Open 2026");
      expect(cats).toContain("sports");
      expect(cats).not.toContain("music");
    });

    it("does NOT tag cardio dance fitness as arts", () => {
      const cats = categorizeEvent("BGRN - Cardio Dance Health & Fitness 25 April 2026");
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
      expect(categorizeEvent(title, description)).toContain(category);
    });

    it("reads the words on both sides of an &amp; without spaces", () => {
      expect(categorizeEvent("Open House", "art&amp;yoga for all")).toEqual(
        expect.arrayContaining(["arts", "sports"]),
      );
    });

    it("reads no category from an email address", () => {
      expect(categorizeEvent("Open House", "Write to yoga@example.com", false)).toEqual(["others"]);
    });

    it("reads no concert tour from a guided tour of a site in Singapore's history", () => {
      const text =
        "Join a guided tour of the factory, a key site in Singapore&rsquo;s WWII history.";
      expect(categorizeEvent("Former Ford Factory", text)).not.toContain("music");
      expect(categorizeEvent("Ado World Tour", "Ado's first tour, live in Singapore")).toContain(
        "music",
      );
    });

    it.each([
      "Meet the otters that live in Singapore&rsquo;s rivers",
      "Meet the otters that live in Singapore's rivers",
      "A guided tour in Singapore&rsquo;s oldest temple",
    ])("reads no music from: %s", (text) => {
      expect(categorizeEvent("Open House", text)).not.toContain("music");
    });

    it.each([
      "The tour stops in Singapore's National Stadium",
      "Catch them live in Singapore&rsquo;s Capitol Theatre",
      "The band plays live in Singapore",
    ])("still reads music from: %s", (text) => {
      expect(categorizeEvent("Ado", text)).toContain("music");
    });

    // #405 — a yoga class held in a dance studio is not a dance event.
    it("reads no category from a description that only names the venue", () => {
      expect(categorizeEvent("Yoga for Seniors", "📍 Dance Studio (Tampines CC)", false)).toEqual(
        categorizeEvent("Yoga for Seniors", null, false),
      );
      expect(categorizeEvent("Open House", "📍 Library — Dance showcase", false)).toContain("arts");
    });

    it("categorizes K!DZ Pop Con as family", () => {
      expect(categorizeEvent("K!DZ Pop Con Asia 2026")).toContain("family");
    });

    it("does NOT tag singles night as music", () => {
      const cats = categorizeEvent("Multilingual Singles Night @ Harbour Place");
      expect(cats).not.toContain("music");
    });

    it("categorizes barista workshop as food not arts", () => {
      const cats = categorizeEvent("Barista Workshop");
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
      const cats = categorizeEvent(
        "Board Games Night",
        "Entry fee: $10 per person",
        undefined,
        "meetup",
      );
      expect(cats).not.toContain("free");
    });

    it("does NOT tag as free when description mentions SGD price", () => {
      const cats = categorizeEvent("Hiking Trip", "Cost: SGD 25 per pax", undefined, "meetup");
      expect(cats).not.toContain("free");
    });

    it("does NOT tag as free when description mentions 'from $XX'", () => {
      const cats = categorizeEvent("Volleyball Clinic", "Tickets from $30", undefined, "meetup");
      expect(cats).not.toContain("free");
    });

    it("still tags as free when description has no price and isFree is null", () => {
      const cats = categorizeEvent(
        "Community Meetup",
        "Join us for a fun evening",
        undefined,
        "meetup",
      );
      expect(cats).toContain("free");
    });

    it("still tags as free when description mentions $0", () => {
      const cats = categorizeEvent("Free Workshop", "Cost: $0", undefined, "meetup");
      expect(cats).toContain("free");
    });

    it("does NOT tag as free when description mentions price range", () => {
      const cats = categorizeEvent(
        "Pickleball Social",
        "Fee: $15-$22 per session",
        undefined,
        "meetup",
      );
      expect(cats).not.toContain("free");
    });
  });

  // --- Fix 2: Source-aware gbtb/natgallery → arts ---
  describe("source-aware — gbtb/natgallery default to arts", () => {
    it("tags gbtb event as arts even without arts keywords", () => {
      const cats = categorizeEvent("Botero: A Life in Fullness", null, false, "gbtb");
      expect(cats).toContain("arts");
    });

    it("tags gbtb event as arts for Blue Beauties", () => {
      const cats = categorizeEvent("Blue Beauties", null, false, "gbtb");
      expect(cats).toContain("arts");
    });

    it("tags natgallery event as arts even without keywords", () => {
      const cats = categorizeEvent("Temple by Tuan Andrew Nguyen", null, false, "natgallery");
      expect(cats).toContain("arts");
    });

    it("does not double-add arts if already matched by keyword", () => {
      const cats = categorizeEvent("Photography Exhibition", null, false, "gbtb");
      expect(cats).toContain("arts");
      expect(cats.filter((c: string) => c === "arts").length).toBe(1);
    });
  });

  // --- Fix 3: Source-aware sistic/sportshub + tour/live → music ---
  describe("source-aware — sistic/sportshub music hinting", () => {
    it("tags sistic arts-only event with 'tour' as music", () => {
      const cats = categorizeEvent(
        'Simple Plan "The Bigger Than You Think!" Tour',
        null,
        false,
        "sportshub",
      );
      expect(cats).toContain("music");
    });

    it("tags sistic event with 'Live in Singapore' in title as music", () => {
      const cats = categorizeEvent("Mitski Live in Singapore", null, false, "sistic");
      expect(cats).toContain("music");
    });

    it("does NOT add music to sistic event without tour/live in title", () => {
      const cats = categorizeEvent("WALI x UNGU : Satu Cinta, Seribu Doa", null, false, "sistic");
      // No "tour" or "live" in title — source hinting doesn't apply
      expect(cats).not.toContain("music");
    });

    it("does NOT add music to sistic theatre shows", () => {
      const cats = categorizeEvent(
        "The Phantom of the Opera",
        "A stunning theatre production",
        false,
        "sistic",
      );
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
  // (sports-hub.ts:175, appended into `description` at :178) is CMS-authoritative
  // and only ever names its own arenas. A ticketed sportshub event at the National
  // Stadium or Singapore Indoor Stadium is a show — owner's call (2026-09-02) that
  // "Music & Nightlife" covers shows generally, comedy and theatre included.
  describe("source-aware — sportshub arena shows without music wording (#63)", () => {
    // The real Maroon 5 blurb happens to contain "band" and "tour", so it would
    // pass on the existing keyword table alone and prove nothing about the venue
    // rule. Strip both words to isolate the behaviour under test: title and
    // description carry NO music wording, only the arena.
    it("tags a stadium show whose title and description have no music wording", () => {
      const cats = categorizeEvent(
        "Entertainment Maroon 5 Asia 2027",
        "Three-time GRAMMY Award-winning multi-platinum group unveils the latest dates of their highly anticipated international run. (National Stadium)",
        false,
        "sportshub",
      );
      expect(cats).toContain("music");
    });

    // The genuine card as scraped — belt-and-braces, should stay music either way.
    it("tags the real Maroon 5 card as music", () => {
      const cats = categorizeEvent(
        "Entertainment Maroon 5 Asia 2027",
        "Three-time GRAMMY Award-winning multi-platinum band Maroon 5 unveils the latest dates of their highly anticipated international tour. (National Stadium)",
        false,
        "sportshub",
      );
      expect(cats).toContain("music");
    });

    it("tags an Indoor Stadium show as music", () => {
      const cats = categorizeEvent(
        "Entertainment Some Artist 2027",
        "An evening with the artist. (Singapore Indoor Stadium)",
        false,
        "sportshub",
      );
      expect(cats).toContain("music");
    });

    // Guard: the arena rule must not swallow the non-show events sharing the venue.
    it("does NOT tag a sports event at the National Stadium as music", () => {
      const cats = categorizeEvent(
        "Sport Singapore Tennis Open 2026",
        "The ATP tour returns. (National Stadium)",
        false,
        "sportshub",
      );
      expect(cats).toContain("sports");
      expect(cats).not.toContain("music");
    });

    it("does NOT tag a mall/community event as music", () => {
      const cats = categorizeEvent(
        "Lifestyle Fan Swap Zone at Kallang Wave Mall",
        "Trade merch with other fans. (Kallang Wave Mall)",
        false,
        "sportshub",
      );
      expect(cats).not.toContain("music");
    });

    // Guard: the venue must come from a sportshub row, not any source that
    // happens to mention a stadium in prose.
    it("does NOT apply the arena rule to other sources", () => {
      const cats = categorizeEvent(
        "Some Unknown Event",
        "Held at the National Stadium",
        false,
        "eventbrite",
      );
      expect(cats).not.toContain("music");
    });
  });

  // --- Fix 4: Meditation → workshops instead of sports ---
  describe("meditation — should be workshops not sports", () => {
    it("categorizes meditation as workshops", () => {
      const cats = categorizeEvent("Free Lunchtime Meditation: Simply Meditate");
      expect(cats).toContain("workshops");
    });

    it("does NOT tag meditation as sports", () => {
      const cats = categorizeEvent("Free Online Guided Meditation- Beginners and Above");
      expect(cats).not.toContain("sports");
    });

    it("categorizes Let's Meditate as workshops", () => {
      const cats = categorizeEvent("Let's Meditate Singapore: Free On-line Guided");
      expect(cats).toContain("workshops");
    });
  });

  // --- Fix 5: walk/run in description should NOT trigger sports ---
  describe("walk/run — title-only matching for generic sports words", () => {
    it("does NOT tag tech talk as sports when 'walk' is in description", () => {
      const cats = categorizeEvent(
        "[Tech Talk] First Responder",
        "he will walk through a live demo",
      );
      expect(cats).not.toContain("sports");
    });

    it("does NOT tag storytime as sports when 'walk' is in description", () => {
      const cats = categorizeEvent(
        "Storytime at Yishun Library",
        "This is a walk-in programme for children",
      );
      expect(cats).not.toContain("sports");
    });

    it("does NOT tag book rangers as sports when 'run' is in description", () => {
      const cats = categorizeEvent(
        "BOOK RANGERS CLUB!",
        "will commence in Feb 2026 and will run for 6 months",
      );
      expect(cats).not.toContain("sports");
    });

    it("does NOT tag Mentor Walks as sports when 'walk' is in description", () => {
      const cats = categorizeEvent(
        "Mentor Walks Singapore: Get guidance",
        "An hour walk and talk mentoring session",
      );
      expect(cats).not.toContain("sports");
    });

    it("still matches walking tour by title", () => {
      expect(categorizeEvent("Singapore Walking Tour")).toContain("sports");
    });
  });

  // #407: only the singular "sport" was a keyword, and rugby and other sports
  // were missing.
  describe("sports — the plural and the missing sports (#407)", () => {
    const SVNS =
      "Experience world-class rugby sevens at HSBC SVNS Singapore 2027, the only Southeast Asian stop on the HSBC SVNS Series, featuring two days of thrilling matches, entertainment and family-friendly festivities.";

    it("tags the HSBC SVNS rugby sevens, known only by its description, as sports", () => {
      const cats = categorizeEvent("HSBC SVNS Singapore 2027", SVNS, false, "visitsg");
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
      expect(categorizeEvent(title, null, false, "onepa")).toContain("sports");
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
      expect(categorizeEvent("Neighbours Get-Together", description, false, "onepa")).toEqual([
        "others",
      ]);
    });

    it.each([
      "Blood Donation Drive at Bukit Canberra Sports Hall",
      "Weekend Outreach @ Jurong West Sports Centre",
      "Quiz Night at the Sports Bar",
    ])("does NOT tag %j as sports for its venue", (title) => {
      expect(categorizeEvent(title, null, false, "onepa")).not.toContain("sports");
    });
  });

  // Issue #5 — DB-aware categorization (sticky learning).
  // categorizeEvent accepts an optional dbKeywords param. When at least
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
      const without = categorizeEvent("Curator Tour: Modernism", null, false, "sistic", 15, 15);
      expect(without).toContain("music"); // sanity: hardcoded miscategorizes

      const dbKeywords = [
        {
          keyword: "curator tour",
          category: "arts",
          source: null,
          match_scope: "both" as const,
          priority: 10,
        },
      ];
      const cats = categorizeEvent(
        "Curator Tour: Modernism",
        null,
        false,
        "sistic",
        15,
        15,
        dbKeywords,
      );
      expect(cats).toContain("arts");
      expect(cats).not.toContain("music");
    });

    it("DB rule promotes 'others' to a meaningful category", () => {
      // "Elevator Speech Networking" hardcoded → ["others"]. DB rule
      // "elevator speech → workshops" makes the answer "workshops".
      // (Fixture renamed 2026-08-17: the old "Tech Speech Networking" now
      // matches the new `tech` category, which is irrelevant to what this
      // test is about — DB-rule promotion of an otherwise-"others" event.)
      const without = categorizeEvent(
        "Elevator Speech Networking",
        "Casual networking",
        false,
        undefined,
        0,
        0,
      );
      expect(without).toEqual(["others"]); // sanity

      const dbKeywords = [
        {
          keyword: "elevator speech",
          category: "workshops",
          source: null,
          match_scope: "both" as const,
          priority: 5,
        },
      ];
      const cats = categorizeEvent(
        "Elevator Speech Networking",
        "Casual networking",
        false,
        undefined,
        0,
        0,
        dbKeywords,
      );
      expect(cats).toContain("workshops");
      expect(cats).not.toContain("others");
    });

    it("falls back to hardcoded when DB has no matching rule", () => {
      const dbKeywords = [
        {
          keyword: "wine tasting",
          category: "food",
          source: null,
          match_scope: "both" as const,
          priority: 5,
        },
      ];
      // "Yoga in the Park" — DB has no matching rule, hardcoded fires.
      const cats = categorizeEvent(
        "Yoga in the Park",
        null,
        true,
        undefined,
        null,
        null,
        dbKeywords,
      );
      expect(cats).toContain("sports");
    });

    it("respects source filter — rule scoped to natgallery does not fire for sistic", () => {
      const dbKeywords = [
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
      const cats = categorizeEvent(
        "Curator Tour: Modernism",
        null,
        false,
        "sistic",
        15,
        15,
        dbKeywords,
      );
      expect(cats).toContain("music"); // hardcoded fired (DB rule didn't apply)
    });

    it("respects match_scope=title — keyword in description only does not fire", () => {
      const dbKeywords = [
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
      const cats = categorizeEvent(
        "Curator Tour: Modernism",
        "A charity fundraiser supporting local arts",
        false,
        "sistic",
        15,
        15,
        dbKeywords,
      );
      expect(cats).toContain("music"); // hardcoded path
    });

    it("union of multiple DB rules for the same event", () => {
      // Hardcoded for "Kids Cooking Class" already gives ["food", "family",
      // "workshops", "free"] so this test verifies that DB rules do not
      // *narrow* the result when DB-matched categories are a subset.
      // Specifically, when DB rules add "food" and "family" via different
      // keywords, both should be in the result — not just one.
      const dbKeywords = [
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
      const cats = categorizeEvent(
        "Kids Cooking Class",
        null,
        false,
        undefined,
        20,
        20,
        dbKeywords,
      );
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
